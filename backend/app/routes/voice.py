from datetime import datetime
from typing import Optional
import uuid
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
import aiosqlite
from app.config import config_manager
from app.database import get_db
from app.graph import PENDING_SESSIONS, _is_completion_intent, run_task_graph
from app.llm_client import format_voice_turn_json
from app.models import ConfirmDraftRequest, JsonFormatRequest, JsonFormatResponse, VoiceProcessResponse
from app.stt_engine import stt_engine
from app.translator import translate_two_way

router = APIRouter(prefix="/api/voice", tags=["voice"])


@router.post("/format-json", response_model=JsonFormatResponse)
async def format_transcript_json(
    payload: JsonFormatRequest,
    db: aiosqlite.Connection = Depends(get_db),
):
    alias_cursor = await db.execute("SELECT DISTINCT alias FROM aliases")
    alias_rows = await alias_cursor.fetchall()
    roster_aliases = [r["alias"] for r in alias_rows]
    return await format_voice_turn_json(
        transcript=payload.transcript,
        language_hint=payload.language_hint,
        roster_context=roster_aliases,
    )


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
        stt_source = stt_result.get("stt_source", "local_workaround (key not set)")
    else:
        spoken_text = (transcript or "").strip()
        lang = language_hint or "en"
        stt_source = "text_input" if config_manager.has_stt_key else "text_input (STT key not set)"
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
            stt_source=stt_source,
        )

    # Check if worker is speaking a completion phrase like "Pallet audit is done" or "task jhala"
    is_completion = _is_completion_intent(spoken_text)
    if not noisy and spoken_text and not is_completion and config_manager.has_openrouter_key:
        speaker_cur = await db.execute("SELECT role FROM users WHERE id = ?", (speaker_id,))
        sp = await speaker_cur.fetchone()
        if sp and sp["role"] == "worker":
            fmt = await format_voice_turn_json(transcript=spoken_text, language_hint=lang)
            if fmt.formatted.intent == "complete_task":
                is_completion = True

    if not noisy and spoken_text and is_completion:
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
                stt_source=stt_source,
            )

    # Restrict task creation to managers; employees can complete/update their own tasks
    speaker_cur = await db.execute("SELECT role FROM users WHERE id = ?", (speaker_id,))
    speaker_row = await speaker_cur.fetchone()
    if speaker_row and speaker_row["role"] == "worker":
        return VoiceProcessResponse(
            session_id=session_id or str(uuid.uuid4()),
            stage="IDLE",
            transcript=spoken_text,
            detected_lang=lang,
            confidence=conf,
            noisy_guardrail_triggered=False,
            tts_message="To update a task, say the task name with 'done' (e.g. 'Pallet audit is done'). Only managers can assign new tasks.",
            draft=None,
            stt_source=stt_source,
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
    res.stt_source = stt_source
    if noisy and tts_override:
        res.tts_message = tts_override
    return res