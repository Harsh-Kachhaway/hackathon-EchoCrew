from datetime import datetime
import re
from typing import Optional, TypedDict
import uuid
import aiosqlite
from langgraph.graph import END, StateGraph
from app.llm_client import format_voice_turn_json, translate_task_with_llm
from app.models import CandidateUser, GraphStage, OpenRouterFormattedTurn, TaskDraft, VoiceProcessResponse
from app.resolver import find_assignee_candidates
from app.translator import (
    build_collision_tts,
    build_confirm_tts,
    build_missing_assignee_tts,
    detect_language_and_clean_task,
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
    additional_drafts: list[TaskDraft]
    tts_message: str
    formatting_source: str
    formatted_json: Optional[OpenRouterFormattedTurn]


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
    lowered = (text or "").lower().strip()
    if not lowered:
        return False
    roman_patterns = [
        r"\bis done\b",
        r"\bdone\b",
        r"\bdone hai\b",
        r"\bho gaya\b",
        r"\bho gayi\b",
        r"\bkar diya\b",
        r"\bkhatam\b",
        r"\bcomplete\b",
        r"\bcompleted\b",
        r"\bfinished\b",
        r"\bjhala\b",
        r"\bzhala\b",
        r"\bzala\b",
        r"\bjhalay\b",
        r"\bpurn\b",
        r"\bpoorna\b",
        r"\bmudinchu\b",
        r"\bmudinjathu\b",
        r"\blisto\b",
        r"\bterminado\b",
        r"\bhecho\b",
    ]
    if any(re.search(pat, lowered) for pat in roman_patterns):
        return True
    native_keywords = ["झालं", "झाला", "झाली", "पूर्ण", "हो गया", "खत्म", "முடிந்தது"]
    return any(k in lowered for k in native_keywords)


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
                "additional_drafts": [],
            }
        return {"stage": "PARSING"}

    async def resolve_entities_node(state: TaskGraphState) -> dict:
        roster_cur = await db.execute(
            """
            SELECT u.name, u.preferred_lang, GROUP_CONCAT(a.alias, '|') AS aliases
            FROM users u
            LEFT JOIN aliases a ON a.user_id = u.id
            WHERE u.status = 'active'
            GROUP BY u.id
            """
        )
        roster_rows = await roster_cur.fetchall()
        roster_context = [
            f"{r['name']} (lang={r['preferred_lang']}, aliases={r['aliases'] or r['name']})"
            for r in roster_rows
        ]

        fmt_resp = await format_voice_turn_json(
            transcript=state["transcript"],
            language_hint=state["detected_lang"],
            roster_context=roster_context,
        )
        formatted = fmt_resp.formatted
        formatting_source = (
            "llm_api"
            if fmt_resp.status in ("llm_api", "openrouter")
            else "local_fallback (key not set)"
            if fmt_resp.status == "key_not_set"
            else "local_fallback"
        )

        lang, fallback_title_en = detect_language_and_clean_task(state["transcript"], state["detected_lang"])
        if formatted.detected_lang in {"en", "hi", "mr", "ta", "es"}:
            lang = formatted.detected_lang

        cursor = await db.execute("SELECT preferred_lang FROM users WHERE id = ?", (state["speaker_id"],))
        speaker_row = await cursor.fetchone()
        speaker_lang = speaker_row["preferred_lang"] if speaker_row else "en"

        items = formatted.tasks or []
        if not items:
            from app.models import FormattedTaskItem
            items = [FormattedTaskItem(title_en=fallback_title_en, assignee_mention=None, deadline_text=None)]

        # Resolve secondary divided tasks (index 1+)
        additional_drafts: list[TaskDraft] = []
        for extra_item in items[1:]:
            ex_title = (extra_item.title_en or fallback_title_en).strip()
            ex_deadline_input = extra_item.deadline_text or ""
            ex_deadline, ex_default_dl = _extract_deadline(ex_deadline_input)
            ex_search = extra_item.assignee_mention or state["transcript"]
            ex_cands, ex_coll = await find_assignee_candidates(db, ex_search)
            if ex_cands and not ex_coll:
                ex_chosen = ex_cands[0]
                ex_target_lang = ex_chosen.preferred_lang if ex_chosen.preferred_lang != "en" else speaker_lang
                if (
                    extra_item.title_local
                    and (extra_item.target_lang or "").lower() == ex_target_lang.lower()
                ):
                    ex_translated = extra_item.title_local.strip()
                else:
                    ex_translated = await translate_task_with_llm(
                        ex_title, state["transcript"], lang, ex_target_lang
                    )
                additional_drafts.append(
                    TaskDraft(
                        title_en=ex_title,
                        title_local=ex_translated,
                        original_text=state["transcript"],
                        translated_text=ex_translated,
                        source_lang=lang,
                        assignee_id=ex_chosen.user_id,
                        assignee_name=ex_chosen.name,
                        created_by=state["speaker_id"],
                        deadline=ex_deadline,
                        deadline_is_default=ex_default_dl,
                        confidence=state["confidence"],
                    )
                )
            else:
                additional_drafts.append(
                    TaskDraft(
                        title_en=ex_title,
                        title_local=ex_title,
                        original_text=state["transcript"],
                        translated_text=ex_title,
                        source_lang=lang,
                        assignee_id=None,
                        assignee_name="Unassigned",
                        created_by=state["speaker_id"],
                        deadline=ex_deadline,
                        deadline_is_default=ex_default_dl,
                        confidence=state["confidence"],
                    )
                )

        # Primary task (index 0)
        primary_item = items[0]
        title_en = (primary_item.title_en or fallback_title_en).strip()
        deadline_input = (
            f"{state['transcript']} {primary_item.deadline_text}"
            if primary_item.deadline_text
            else state["transcript"]
        )
        deadline_str, is_default_deadline = _extract_deadline(deadline_input)

        # When divided into multiple tasks, match assignee strictly against this task's mention first
        assignee_search_text = (
            primary_item.assignee_mention
            if (len(items) > 1 and primary_item.assignee_mention)
            else f"{primary_item.assignee_mention} {state['transcript']}"
            if primary_item.assignee_mention
            else state["transcript"]
        )
        candidates, has_collision = await find_assignee_candidates(db, assignee_search_text)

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
                "additional_drafts": additional_drafts,
                "tts_message": build_collision_tts(base_name, lang),
                "formatting_source": formatting_source,
                "formatted_json": formatted,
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
                "additional_drafts": additional_drafts,
                "tts_message": build_missing_assignee_tts(lang),
                "formatting_source": formatting_source,
                "formatted_json": formatted,
            }

        chosen = candidates[0]
        target_lang = chosen.preferred_lang if chosen.preferred_lang != "en" else speaker_lang
        if (
            primary_item.title_local
            and (primary_item.target_lang or "").lower() == target_lang.lower()
        ):
            translated = primary_item.title_local.strip()
        else:
            translated = await translate_task_with_llm(
                title_en, state["transcript"], lang, target_lang
            )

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

        tts_msg = (
            f"Prepared {1 + len(additional_drafts)} tasks. Confirm when ready."
            if additional_drafts
            else build_confirm_tts(chosen.name, lang)
        )

        return {
            "detected_lang": lang,
            "stage": "CONFIRMING",
            "candidates": [chosen],
            "clarification_type": None,
            "clarification_prompt": None,
            "draft": draft,
            "additional_drafts": additional_drafts,
            "tts_message": tts_msg,
            "formatting_source": formatting_source,
            "formatted_json": formatted,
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
        "additional_drafts": [],
        "tts_message": "Audio wasn't clear—could you repeat that?" if noisy_guardrail_triggered else "",
        "formatting_source": "local_fallback (key not set)",
        "formatted_json": None,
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
        additional_drafts=final_state["additional_drafts"],
        auto_commit_seconds=10,
        formatting_source=final_state["formatting_source"],
        formatted_json=final_state["formatted_json"],
    )

    if response.draft is not None:
        PENDING_SESSIONS[sid] = response.model_dump()

    return response
