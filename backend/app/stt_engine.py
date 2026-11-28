import io
import os
import tempfile
import numpy as np
import soundfile as sf
from faster_whisper import WhisperModel
from app.config import config_manager


NOISY_MESSAGES = {
    "hi": "Audio wasn't clear—could you repeat that? (आवाज़ साफ़ नहीं आई, कृपया दोबारा बोलें)",
    "mr": "Audio wasn't clear—could you repeat that? (आवाज स्पष्ट आली नाही, पुन्हा सांगा)",
    "ta": "Audio wasn't clear—could you repeat that? (ஆடியோ தெளிவாக இல்லை, மீண்டும் சொல்லவும்)",
    "es": "Audio wasn't clear—could you repeat that? (El audio no fue claro, ¿puedes repetirlo?)",
    "en": "Audio wasn't clear—could you repeat that?",
}


class LocalSTTEngine:
    def __init__(self):
        self.model = None
        self.status = "idle"  # idle | downloading | ready | error
        self.error_message = ""

    def status_banner(self) -> str:
        if self.status == "downloading":
            return "Downloading local STT/translation model..."
        if self.status == "ready":
            return "Local Voice Engine Ready"
        if self.status == "error":
            return f"Local STT warning (fallback active): {self.error_message}"
        return "Local Voice Engine Ready (lazy init)"

    def ensure_loaded(self) -> WhisperModel | None:
        if self.model is not None:
            return self.model

        self.status = "downloading"
        try:
            model_size = config_manager.settings.whisper_model_size
            compute_type = config_manager.settings.whisper_compute_type
            os.makedirs("/root/.cache/huggingface", exist_ok=True)
            self.model = WhisperModel(
                model_size,
                device="cpu",
                compute_type=compute_type,
            )
            self.status = "ready"
            self.error_message = ""
            return self.model
        except Exception as exc:
            self.status = "error"
            self.error_message = str(exc)
            return None

    def _estimate_audio_snr_confidence(self, audio_bytes: bytes) -> float:
        try:
            data, _ = sf.read(io.BytesIO(audio_bytes), dtype="float32")
            if data.size == 0:
                return 0.25
            rms = float(np.sqrt(np.mean(np.square(data))))
            # Map very low RMS energy to low confidence (< 0.65)
            score = min(0.96, max(0.35, rms * 14.0))
            return round(score, 2)
        except Exception:
            return 0.78

    def transcribe_bytes(
        self,
        audio_bytes: bytes,
        language_hint: str | None = None,
        simulate_noisy_floor: bool = False,
    ) -> dict:
        threshold = config_manager.settings.confidence_threshold
        audio_conf = self._estimate_audio_snr_confidence(audio_bytes)

        if simulate_noisy_floor:
            effective_conf = 0.42
            return {
                "text": "",
                "language": language_hint or "en",
                "confidence": effective_conf,
                "noisy_guardrail_triggered": True,
                "guardrail_message": NOISY_MESSAGES.get(
                    language_hint or "en", NOISY_MESSAGES["en"]
                ),
            }

        model = self.ensure_loaded()
        if model is None:
            return {
                "text": "",
                "language": language_hint or "en",
                "confidence": 0.40,
                "noisy_guardrail_triggered": True,
                "guardrail_message": NOISY_MESSAGES["en"],
            }

        with tempfile.NamedTemporaryFile(suffix=".wav", delete=True) as tmp:
            tmp.write(audio_bytes)
            tmp.flush()
            segments, info = model.transcribe(
                tmp.name,
                language=language_hint if language_hint in {"en", "hi", "ta", "es"} else None,
                beam_size=3,
                vad_filter=True,
            )
            seg_list = list(segments)

        text = " ".join(seg.text.strip() for seg in seg_list if seg.text.strip()).strip()
        detected_lang = getattr(info, "language", None) or (language_hint or "en")

        if seg_list:
            avg_logprob = sum(s.avg_logprob for s in seg_list) / len(seg_list)
            # avg_logprob near 0 is high confidence; <= -1.0 is low
            prob_score = min(0.98, max(0.20, 1.0 + avg_logprob))
            confidence = round(min(audio_conf, prob_score) if audio_conf < 0.65 else prob_score, 2)
        else:
            confidence = 0.30

        triggered = (confidence < threshold) or (not text)
        return {
            "text": text,
            "language": detected_lang,
            "confidence": confidence,
            "noisy_guardrail_triggered": triggered,
            "guardrail_message": NOISY_MESSAGES.get(detected_lang, NOISY_MESSAGES["en"])
            if triggered
            else "",
        }


stt_engine = LocalSTTEngine()