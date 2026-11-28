from datetime import datetime
import re
from typing import Optional, TypedDict
import uuid
import aiosqlite
from langgraph.graph import END, StateGraph
from app.models import CandidateUser, GraphStage, TaskDraft, VoiceProcessResponse
from app.resolver import find_assignee_candidates
from app.translator import (
    build_collision_tts,
    build_confirm_tts,
    build_missing_assignee_tts,
    detect_language_and_clean_task,
    translate_two_way,
)


class TaskGraphState(TypedDict):
    session_id: str
    speaker_id: str
    transcript: str
    detected_lang: str
    confidence: float
    noisy_guardrail_triggered: bool
    stage: GraphStage
    candidates: list[CandidateUser]
    clarification_type: Optional[str]
    clarification_prompt: Optional[str]
    draft: Optional[TaskDraft]
    tts_message: str


# In-memory pending drafts keyed by session_id for confirmation/clarification turns
PENDING_SESSIONS: dict[str, dict] = {}


def _extract_deadline(text: str) -> tuple[str, bool]:
    now = datetime.now()
    default_6pm = now.replace(hour=18, minute=0, second=0, microsecond=0).strftime("%Y-%m-%d %H:%M")

    match_time = re.search(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b", text.lower())
    if match_time:
        hour = int(match_time.group(1))
        minute = int(match_time.group(2) or 0)
        meridiem = match_time.group(3)
        if meridiem == "pm" and hour != 12:
            hour += 12
        elif meridiem == "am" and hour == 12:
            hour = 0
        if 0 <= hour <= 23 and 0 <= minute <= 59:
            custom_dt = now.replace(hour=hour, minute=minute, second=0, microsecond=0).strftime("%Y-%m-%d %H:%M")
            return custom_dt, False

    return default_6pm, True


def _is_completion_intent(text: str) -> bool:
    lowered = text.lower()
    keywords = ["is done", "done hai", "ho gaya", "complete", "completed", "finished", "khatam"]
    return any(k in lowered for k in keywords)


async def run_task_graph(
    db: aiosqlite.Connection,
    speaker_id: str,
    transcript: str,
    detected_lang: str,
    confidence: float,
    noisy_guardrail_triggered: bool,
    session_id: Optional[str] = None,
) -> VoiceProcessResponse:
    sid = session_id or str(uuid.uuid4())

    workflow = StateGraph(TaskGraphState)

    async def guard_or_parse_node(state: TaskGraphState) -> dict:
        if state["noisy_guardrail_triggered"] or not state["transcript"].strip():
            msg = state["tts_message"] or "Audio wasn't clear—could you repeat that?"
            return {
                "stage": "LISTENING",
                "tts_message": msg,
                "clarification_type": None,
                "clarification_prompt": None,
                "draft": None,
            }
        return {"stage": "PARSING"}

    async def resolve_entities_node(state: TaskGraphState) -> dict:
        lang, title_en = detect_language_and_clean_task(state["transcript"], state["detected_lang"])
        deadline_str, is_default_deadline = _extract_deadline(state["transcript"])
        candidates, has_collision = await find_assignee_candidates(db, state["transcript"])

        # Determine target language (use speaker's preferred_lang or assignee's preferred_lang)
        cursor = await db.execute("SELECT preferred_lang FROM users WHERE id = ?", (state["speaker_id"],))
        speaker_row = await cursor.fetchone()
        speaker_lang = speaker_row["preferred_lang"] if speaker_row else "en"

        if has_collision:
            base_name = candidates[0].name.split()[0] if candidates else "Alex"
            prompt = f"Which {base_name}?"
            draft = TaskDraft(
                title_en=title_en,
                title_local=title_en,
                original_text=state["transcript"],
                translated_text=title_en,
                source_lang=lang,
                assignee_id=None,
                assignee_name="Unassigned",
                created_by=state["speaker_id"],
                deadline=deadline_str,
                deadline_is_default=is_default_deadline,
                confidence=state["confidence"],
            )
            return {
                "detected_lang": lang,
                "stage": "CLARIFYING",
                "candidates": candidates,
                "clarification_type": "name_collision",
                "clarification_prompt": prompt,
                "draft": draft,
                "tts_message": build_collision_tts(base_name, lang),
            }

        if not candidates:
            draft = TaskDraft(
                title_en=title_en,
                title_local=title_en,
                original_text=state["transcript"],
                translated_text=title_en,
                source_lang=lang,
                assignee_id=None,
                assignee_name="Unassigned",
                created_by=state["speaker_id"],
                deadline=deadline_str,
                deadline_is_default=is_default_deadline,
                confidence=state["confidence"],
            )
            prompt = "Who should own this task?"
            return {
                "detected_lang": lang,
                "stage": "CLARIFYING",
                "candidates": [],
                "clarification_type": "missing_assignee",
                "clarification_prompt": prompt,
                "draft": draft,
                "tts_message": build_missing_assignee_tts(lang),
            }

        chosen = candidates[0]
        target_lang = chosen.preferred_lang if chosen.preferred_lang != "en" else speaker_lang
        _, translated = translate_two_way(title_en, state["transcript"], lang, target_lang)

        draft = TaskDraft(
            title_en=title_en,
            title_local=translated,
            original_text=state["transcript"],
            translated_text=translated,
            source_lang=lang,
            assignee_id=chosen.user_id,
            assignee_name=chosen.name,
            created_by=state["speaker_id"],
            deadline=deadline_str,
            deadline_is_default=is_default_deadline,
            confidence=state["confidence"],
        )

        return {
            "detected_lang": lang,
            "stage": "CONFIRMING",
            "candidates": [chosen],
            "clarification_type": None,
            "clarification_prompt": None,
            "draft": draft,
            "tts_message": build_confirm_tts(chosen.name, lang),
        }

    def route_after_guard(state: TaskGraphState) -> str:
        return "end" if state["stage"] == "LISTENING" else "resolve"

    workflow.add_node("guard_or_parse", guard_or_parse_node)
    workflow.add_node("resolve_entities", resolve_entities_node)
    workflow.set_entry_point("guard_or_parse")
    workflow.add_conditional_edges("guard_or_parse", route_after_guard, {"end": END, "resolve": "resolve_entities"})
    workflow.add_edge("resolve_entities", END)

    app_graph = workflow.compile()

    initial_state: TaskGraphState = {
        "session_id": sid,
        "speaker_id": speaker_id,
        "transcript": transcript,
        "detected_lang": detected_lang,
        "confidence": confidence,
        "noisy_guardrail_triggered": noisy_guardrail_triggered,
        "stage": "TRANSCRIBING",
        "candidates": [],
        "clarification_type": None,
        "clarification_prompt": None,
        "draft": None,
        "tts_message": "Audio wasn't clear—could you repeat that?" if noisy_guardrail_triggered else "",
    }

    final_state = await app_graph.ainvoke(initial_state)

    response = VoiceProcessResponse(
        session_id=sid,
        stage=final_state["stage"],
        transcript=transcript,
        detected_lang=final_state["detected_lang"],
        confidence=confidence,
        noisy_guardrail_triggered=noisy_guardrail_triggered,
        tts_message=final_state["tts_message"],
        clarification_type=final_state["clarification_type"],
        clarification_prompt=final_state["clarification_prompt"],
        candidates=final_state["candidates"],
        draft=final_state["draft"],
        auto_commit_seconds=4,
    )

    if response.draft is not None:
        PENDING_SESSIONS[sid] = response.model_dump()

    return response