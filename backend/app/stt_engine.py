import httpx
from app.config import config_manager, is_key_set


class CloudSTTEngine:
    """
    Universal Cloud STT engine (Groq Whisper, OpenAI Whisper, or Sarvam AI STT).
    Never downloads local HuggingFace models or runs local Whisper/LLM weights.
    """

    def __init__(self):
        self.status = "api_only"
        self.error_message = ""

    def status_banner(self) -> str:
        if config_manager.has_stt_key:
            return "Cloud STT API Active"
        return "STT key not set — lightweight workaround active"

    def _transcribe_openai_compat(
        self,
        url: str,
        api_key: str,
        model: str,
        source_tag: str,
        audio_bytes: bytes,
        language_hint: str | None,
    ) -> dict:
        data = {"model": model}
        if language_hint in {"en", "hi", "mr", "ta", "es"}:
            data["language"] = language_hint
        files = {"file": ("capture.wav", audio_bytes, "audio/wav")}
        headers = {"Authorization": f"Bearer {api_key}"}

        try:
            with httpx.Client(timeout=25.0) as client:
                resp = client.post(url, headers=headers, data=data, files=files)
                resp.raise_for_status()
                body = resp.json()
            text = (body.get("text") or "").strip()
            return {
                "text": text,
                "language": language_hint or "en",
                "confidence": 0.94 if text else 0.35,
                "noisy_guardrail_triggered": not bool(text),
                "guardrail_message": "" if text else "Audio wasn't clear—could you repeat that?",
                "stt_source": source_tag,
            }
        except Exception as exc:
            self.error_message = str(exc)
            return {
                "text": "",
                "language": language_hint or "en",
                "confidence": 0.0,
                "noisy_guardrail_triggered": True,
                "guardrail_message": f"STT API request failed ({source_tag}): {exc}",
                "stt_source": f"{source_tag}_error",
            }

    def _transcribe_sarvam_api(self, audio_bytes: bytes, language_hint: str | None) -> dict:
        api_key = config_manager.settings.sarvam_api_key
        lang_map = {
            "en": "en-IN",
            "hi": "hi-IN",
            "mr": "mr-IN",
            "ta": "ta-IN",
        }
        try:
            files = {"file": ("capture.wav", audio_bytes, "audio/wav")}
            data = {"language_code": lang_map.get(language_hint or "en", "unknown")}
            headers = {"api-subscription-key": api_key}
            with httpx.Client(timeout=25.0) as client:
                resp = client.post(
                    "https://api.sarvam.ai/speech-to-text",
                    headers=headers,
                    data=data,
                    files=files,
                )
                resp.raise_for_status()
                body = resp.json()
            text = (body.get("transcript") or "").strip()
            return {
                "text": text,
                "language": language_hint or "en",
                "confidence": 0.92 if text else 0.35,
                "noisy_guardrail_triggered": not bool(text),
                "guardrail_message": "" if text else "Audio wasn't clear—could you repeat that?",
                "stt_source": "sarvam_stt_api",
            }
        except Exception as exc:
            self.error_message = str(exc)
            return {
                "text": "",
                "language": language_hint or "en",
                "confidence": 0.0,
                "noisy_guardrail_triggered": True,
                "guardrail_message": f"Sarvam STT API failed: {exc}",
                "stt_source": "sarvam_error",
            }

    def transcribe_bytes(
        self,
        audio_bytes: bytes,
        language_hint: str | None = None,
        simulate_noisy_floor: bool = False,
    ) -> dict:
        if simulate_noisy_floor:
            return {
                "text": "",
                "language": language_hint or "en",
                "confidence": 0.42,
                "noisy_guardrail_triggered": True,
                "guardrail_message": "Audio wasn't clear—could you repeat that?",
                "stt_source": "guardrail",
            }

        s = config_manager.settings
        groq_key = s.groq_api_key.strip() if is_key_set(s.groq_api_key) else (
            s.llm_api_key.strip() if is_key_set(s.llm_api_key) and s.llm_api_key.strip().startswith("gsk_") else ""
        )
        if groq_key:
            return self._transcribe_openai_compat(
                url="https://api.groq.com/openai/v1/audio/transcriptions",
                api_key=groq_key,
                model="whisper-large-v3-turbo",
                source_tag="groq_whisper_api",
                audio_bytes=audio_bytes,
                language_hint=language_hint,
            )

        if is_key_set(s.openai_api_key):
            return self._transcribe_openai_compat(
                url="https://api.openai.com/v1/audio/transcriptions",
                api_key=s.openai_api_key.strip(),
                model="whisper-1",
                source_tag="openai_whisper_api",
                audio_bytes=audio_bytes,
                language_hint=language_hint,
            )

        if is_key_set(s.sarvam_api_key):
            return self._transcribe_sarvam_api(audio_bytes, language_hint)

        return {
            "text": "",
            "language": language_hint or "en",
            "confidence": 0.0,
            "noisy_guardrail_triggered": True,
            "guardrail_message": "STT API key not set in .env — add GROQ_API_KEY, OPENAI_API_KEY, or SARVAM_API_KEY.",
            "stt_source": "key_not_set",
        }


stt_engine = CloudSTTEngine()
