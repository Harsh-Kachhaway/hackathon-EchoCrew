from datetime import datetime
from typing import Optional
import uuid
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
import aiosqlite
from app.database import get_db
from app.graph import PENDING_SESSIONS, _is_completion_intent, run_task_graph
from app.models import ConfirmDraftRequest, VoiceProcessResponse
from app.stt_engine import stt_engine
from app.translator import translate_two_way

router = APIRouter(prefix="/api/voice", tags=["voice"])


@router.post("/process", response_model=VoiceProcessResponse)
async def process_voice_turn(
    speaker_id: str = Form("manager"),
    transcript: Optional[str] = Form(None),
    language_hint: Optional[str] = Form(None),
    simulate_noisy_floor: bool = Form(False),
    session_id: Optional[str] = Form(None),
    audio: Optional[UploadFile] = File(None),
    db: aiosqlite.Connection = Depends(get_db),
):
    if audio is not None:
        audio_bytes = await audio.read()
        stt_result = stt_engine.transcribe_bytes(
            audio_bytes=audio_bytes,
            language_hint=language_hint,
            simulate_noisy_floor=simulate_noisy_floor,
        )
        spoken_text = stt_result["text"]
        lang = stt_result["language"]
        conf = stt_result["confidence"]
        noisy = stt_result["noisy_guardrail_triggered"]
        tts_override = stt_result["guardrail_message"]
    else:
        spoken_text = (transcript or "").strip()
        lang = language_hint or "en"
        if simulate_noisy_floor:
            conf = 0.42
            noisy = True
            tts_override = "Audio wasn't clear—could you repeat that?"
        else:
            conf = 0.92 if spoken_text else 0.35
            noisy = not bool(spoken_text)
            tts_override = "Audio wasn't clear—could you repeat that?" if noisy else ""

    # Check if this is a spoken confirmation ("confirm" / "sahi hai") on an active session
    if session_id and session_id in PENDING_SESSIONS and spoken_text.lower().strip() in {"confirm", "sahi hai", "yes", "haan"}:
        from app.routes.tasks import commit_session_draft
        committed_task = await commit_session_draft(
            db=db,
            payload=ConfirmDraftRequest(session_id=session_id, action="confirm"),
        )
        return VoiceProcessResponse(
            session_id=session_id,
            stage="COMMITTED",
            transcript=spoken_text,
            detected_lang=lang,
            confidence=conf,
            noisy_guardrail_triggered=False,
            tts_message="Task confirmed and saved.",
            draft=None,
        )

    # Check if worker is speaking a completion phrase like "Pallet audit is done"
    if not noisy and spoken_text and _is_completion_intent(spoken_text):
        from app.routes.tasks import complete_task_by_voice
        matched = await complete_task_by_voice(db=db, speaker_id=speaker_id, spoken_text=spoken_text)
        if matched:
            return VoiceProcessResponse(
                session_id=session_id or str(uuid.uuid4()),
                stage="COMMITTED",
                transcript=spoken_text,
                detected_lang=lang,
                confidence=conf,
                noisy_guardrail_triggered=False,
                tts_message=f"Marked '{matched['title_en']}' as completed.",
                draft=None,
            )

    res = await run_task_graph(
        db=db,
        speaker_id=speaker_id,
        transcript=spoken_text,
        detected_lang=lang,
        confidence=conf,
        noisy_guardrail_triggered=noisy,
        session_id=session_id,
    )
    if noisy and tts_override:
        res.tts_message = tts_override
    return res