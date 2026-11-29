from datetime import datetime
from typing import Optional
import uuid
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
import aiosqlite
from app.database import get_db
from app.graph import PENDING_SESSIONS
from app.llm_client import (
    translate_chat_message_with_llm,
    translate_task_with_llm,
)
from app.models import ConfirmDraftRequest, TaskUpdateRequest
from app.stt_engine import stt_engine

router = APIRouter(prefix="/api/tasks", tags=["tasks"])

# WebSocket broadcast hook registered in main.py
ws_broadcast_callback = None


def register_ws_broadcaster(cb):
    global ws_broadcast_callback
    ws_broadcast_callback = cb


async def _emit_event(event_type: str, payload: dict):
    if ws_broadcast_callback is not None:
        await ws_broadcast_callback({"type": event_type, "data": payload})


async def _serialize_task(db: aiosqlite.Connection, row: aiosqlite.Row) -> dict:
    assignee_name = "Unassigned"
    assignee_lang = "en"
    if row["assignee_id"]:
        cur = await db.execute("SELECT name, preferred_lang FROM users WHERE id = ?", (row["assignee_id"],))
        u = await cur.fetchone()
        if u:
            assignee_name = u["name"]
            assignee_lang = u["preferred_lang"]

    created_by_name = row["created_by"] or "Manager"
    if row["created_by"]:
        c_cur = await db.execute("SELECT name FROM users WHERE id = ?", (row["created_by"],))
        c_row = await c_cur.fetchone()
        if c_row:
            created_by_name = c_row["name"]

    cnt_cur = await db.execute("SELECT COUNT(*) FROM task_comments WHERE task_id = ?", (row["id"],))
    comment_count = (await cnt_cur.fetchone())[0]

    return {
        "id": row["id"],
        "title_en": row["title_en"],
        "title_local": row["title_local"],
        "original_text": row["original_text"],
        "translated_text": row["translated_text"],
        "source_lang": row["source_lang"],
        "assignee_id": row["assignee_id"],
        "assignee_name": assignee_name,
        "assignee_lang": assignee_lang,
        "created_by": row["created_by"],
        "created_by_name": created_by_name,
        "comment_count": comment_count,
        "deadline": row["deadline"],
        "deadline_is_default": bool(row["deadline_is_default"]),
        "status": row["status"],
        "confidence": row["confidence"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


async def _serialize_comment(db: aiosqlite.Connection, row: aiosqlite.Row) -> dict:
    u_cur = await db.execute(
        "SELECT name, role, avatar_tag, preferred_lang FROM users WHERE id = ?",
        (row["user_id"],),
    )
    u = await u_cur.fetchone()
    return {
        "id": row["id"],
        "task_id": row["task_id"],
        "user_id": row["user_id"],
        "user_name": u["name"] if u else row["user_id"],
        "user_role": u["role"] if u else "worker",
        "avatar_tag": u["avatar_tag"] if u else "US",
        "message": row["message"],
        "original_text": row["original_text"],
        "translated_text": row["translated_text"] if "translated_text" in row.keys() else row["message"],
        "source_lang": row["source_lang"],
        "target_lang": row["target_lang"] if "target_lang" in row.keys() else "en",
        "created_at": row["created_at"],
    }


@router.get("")
async def list_tasks(
    user_id: Optional[str] = Query(None),
    db: aiosqlite.Connection = Depends(get_db),
):
    if user_id:
        u_cur = await db.execute("SELECT role FROM users WHERE id = ?", (user_id,))
        u_row = await u_cur.fetchone()
        if u_row and u_row["role"] == "worker":
            cur = await db.execute(
                "SELECT * FROM tasks WHERE assignee_id = ? ORDER BY created_at DESC",
                (user_id,),
            )
            rows = await cur.fetchall()
            return [await _serialize_task(db, r) for r in rows]

    cur = await db.execute("SELECT * FROM tasks ORDER BY created_at DESC")
    rows = await cur.fetchall()
    return [await _serialize_task(db, r) for r in rows]


@router.post("/confirm")
async def commit_session_draft(
    payload: ConfirmDraftRequest,
    db: aiosqlite.Connection = Depends(get_db),
):
    session_data = PENDING_SESSIONS.get(payload.session_id)
    if not session_data or not session_data.get("draft"):
        raise HTTPException(status_code=404, detail="Draft session not found or already committed")

    if payload.action == "cancel":
        PENDING_SESSIONS.pop(payload.session_id, None)
        return {"status": "cancelled", "session_id": payload.session_id}

    draft = dict(session_data["draft"])
    creator_id = draft.get("created_by", "manager")
    c_cur = await db.execute("SELECT role FROM users WHERE id = ?", (creator_id,))
    c_row = await c_cur.fetchone()
    if c_row and c_row["role"] == "worker":
        raise HTTPException(status_code=403, detail="Only managers can create and assign tasks")

    assignee_id = payload.selected_assignee_id if payload.selected_assignee_id is not None else draft.get("assignee_id")
    title_en = (payload.title_en or draft["title_en"]).strip()
    deadline = (payload.deadline or draft["deadline"]).strip()
    deadline_is_default = (
        payload.deadline_is_default
        if payload.deadline_is_default is not None
        else draft.get("deadline_is_default", True)
    )

    target_lang = "en"
    if assignee_id:
        cur = await db.execute("SELECT preferred_lang FROM users WHERE id = ?", (assignee_id,))
        u = await cur.fetchone()
        if u:
            target_lang = u["preferred_lang"]

    # Reuse already-translated draft text unless the manager edited title or assignee
    unchanged_from_draft = (
        title_en == (draft.get("title_en") or "").strip()
        and assignee_id == draft.get("assignee_id")
        and bool(draft.get("title_local"))
    )
    if unchanged_from_draft:
        translated = draft["title_local"]
    else:
        translated = await translate_task_with_llm(
            title_en, draft["original_text"], draft.get("source_lang", "en"), target_lang
        )

    now_iso = datetime.now().isoformat()
    task_id = f"task-{uuid.uuid4().hex[:8]}"

    await db.execute(
        """
        INSERT INTO tasks (
            id, title_en, title_local, original_text, translated_text,
            source_lang, assignee_id, created_by, deadline, deadline_is_default,
            status, confidence, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)
        """,
        (
            task_id,
            title_en,
            translated,
            draft["original_text"],
            translated,
            draft.get("source_lang", "en"),
            assignee_id,
            creator_id,
            deadline,
            1 if deadline_is_default else 0,
            draft.get("confidence", 0.9),
            now_iso,
            now_iso,
        ),
    )

    extra_ids: list[str] = []
    for extra in session_data.get("additional_drafts") or []:
        ex_assignee = extra.get("assignee_id")
        ex_lang = "en"
        if ex_assignee:
            ex_cur = await db.execute("SELECT preferred_lang FROM users WHERE id = ?", (ex_assignee,))
            ex_u = await ex_cur.fetchone()
            if ex_u:
                ex_lang = ex_u["preferred_lang"]
        ex_title = (extra.get("title_en") or "").strip()
        if extra.get("title_local") and ex_title:
            ex_translated = extra["title_local"]
        else:
            ex_translated = await translate_task_with_llm(
                ex_title,
                extra.get("original_text", draft["original_text"]),
                extra.get("source_lang", "en"),
                ex_lang,
            )
        ex_id = f"task-{uuid.uuid4().hex[:8]}"
        extra_ids.append(ex_id)
        await db.execute(
            """
            INSERT INTO tasks (
                id, title_en, title_local, original_text, translated_text,
                source_lang, assignee_id, created_by, deadline, deadline_is_default,
                status, confidence, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)
            """,
            (
                ex_id,
                ex_title,
                ex_translated,
                extra.get("original_text", draft["original_text"]),
                ex_translated,
                extra.get("source_lang", "en"),
                ex_assignee,
                creator_id,
                extra.get("deadline", deadline),
                1 if extra.get("deadline_is_default", True) else 0,
                extra.get("confidence", 0.9),
                now_iso,
                now_iso,
            ),
        )

    await db.commit()
    PENDING_SESSIONS.pop(payload.session_id, None)

    cur = await db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,))
    row = await cur.fetchone()
    serialized = await _serialize_task(db, row)
    await _emit_event("task_created", serialized)

    extra_tasks = []
    for ex_id in extra_ids:
        ex_cur = await db.execute("SELECT * FROM tasks WHERE id = ?", (ex_id,))
        ex_row = await ex_cur.fetchone()
        if ex_row:
            ex_ser = await _serialize_task(db, ex_row)
            extra_tasks.append(ex_ser)
            await _emit_event("task_created", ex_ser)

    if extra_tasks:
        serialized["extra_tasks"] = extra_tasks
    return serialized


@router.patch("/{task_id}")
async def update_task(
    task_id: str,
    payload: TaskUpdateRequest,
    user_id: Optional[str] = Query(None),
    db: aiosqlite.Connection = Depends(get_db),
):
    cur = await db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,))
    row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Task not found")

    if user_id:
        actor_cur = await db.execute("SELECT role FROM users WHERE id = ?", (user_id,))
        actor_row = await actor_cur.fetchone()
        if actor_row and actor_row["role"] == "worker":
            if row["assignee_id"] != user_id:
                raise HTTPException(status_code=403, detail="Employees can only update their own tasks")
            if payload.assignee_id is not None or payload.title_en is not None or payload.deadline is not None:
                raise HTTPException(status_code=403, detail="Employees can only update task completion status")
            if payload.status == "TERMINATED":
                raise HTTPException(status_code=403, detail="Only managers can terminate a task")

    title_en = payload.title_en.strip() if payload.title_en is not None else row["title_en"]
    assignee_id = payload.assignee_id if payload.assignee_id is not None else row["assignee_id"]
    deadline = payload.deadline.strip() if payload.deadline is not None else row["deadline"]
    deadline_is_default = (
        1 if payload.deadline_is_default else 0
        if payload.deadline_is_default is not None
        else row["deadline_is_default"]
    )
    status = payload.status if payload.status is not None else row["status"]

    target_lang = "en"
    if assignee_id:
        u_cur = await db.execute("SELECT preferred_lang FROM users WHERE id = ?", (assignee_id,))
        u_row = await u_cur.fetchone()
        if u_row:
            target_lang = u_row["preferred_lang"]

    if payload.title_local is not None:
        title_local = payload.title_local.strip()
    elif payload.title_en is not None or payload.assignee_id is not None:
        title_local = await translate_task_with_llm(
            title_en, row["original_text"], row["source_lang"], target_lang
        )
    else:
        # Status/deadline-only updates (Mark Completed, Terminate) do not need LLM re-translation
        title_local = row["title_local"]

    now_iso = datetime.now().isoformat()
    await db.execute(
        """
        UPDATE tasks
        SET title_en = ?, title_local = ?, translated_text = ?, assignee_id = ?,
            deadline = ?, deadline_is_default = ?, status = ?, updated_at = ?
        WHERE id = ?
        """,
        (title_en, title_local, title_local, assignee_id, deadline, deadline_is_default, status, now_iso, task_id),
    )
    await db.commit()

    updated_cur = await db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,))
    updated_row = await updated_cur.fetchone()
    serialized = await _serialize_task(db, updated_row)

    event_name = (
        "task_completed"
        if status == "COMPLETED"
        else "task_terminated"
        if status == "TERMINATED"
        else "task_updated"
    )
    await _emit_event(event_name, serialized)
    return serialized


@router.get("/{task_id}/comments")
async def list_task_comments(
    task_id: str,
    user_id: Optional[str] = Query(None),
    db: aiosqlite.Connection = Depends(get_db),
):
    t_cur = await db.execute("SELECT id, assignee_id FROM tasks WHERE id = ?", (task_id,))
    t_row = await t_cur.fetchone()
    if not t_row:
        raise HTTPException(status_code=404, detail="Task not found")

    if user_id:
        u_cur = await db.execute("SELECT role FROM users WHERE id = ?", (user_id,))
        u_row = await u_cur.fetchone()
        if u_row and u_row["role"] == "worker" and t_row["assignee_id"] != user_id:
            raise HTTPException(status_code=403, detail="Employees can only view comments on their own tasks")

    c_cur = await db.execute(
        "SELECT * FROM task_comments WHERE task_id = ? ORDER BY created_at ASC",
        (task_id,),
    )
    rows = await c_cur.fetchall()
    return [await _serialize_comment(db, r) for r in rows]


@router.post("/{task_id}/comments")
async def create_task_comment(
    task_id: str,
    user_id: str = Form(...),
    message: Optional[str] = Form(None),
    language_hint: Optional[str] = Form(None),
    audio: Optional[UploadFile] = File(None),
    db: aiosqlite.Connection = Depends(get_db),
):
    t_cur = await db.execute(
        "SELECT id, assignee_id, created_by, title_en FROM tasks WHERE id = ?",
        (task_id,),
    )
    t_row = await t_cur.fetchone()
    if not t_row:
        raise HTTPException(status_code=404, detail="Task not found")

    u_cur = await db.execute("SELECT id, role, preferred_lang FROM users WHERE id = ?", (user_id,))
    u_row = await u_cur.fetchone()
    if not u_row:
        raise HTTPException(status_code=404, detail="User not found")
    if u_row["role"] == "worker" and t_row["assignee_id"] != user_id:
        raise HTTPException(status_code=403, detail="Employees can only comment on their own tasks")

    source_lang = language_hint or u_row["preferred_lang"] or "en"
    if audio is not None:
        audio_bytes = await audio.read()
        stt_res = stt_engine.transcribe_bytes(
            audio_bytes=audio_bytes,
            language_hint=source_lang,
            simulate_noisy_floor=False,
        )
        spoken = (stt_res.get("text") or "").strip()
        source_lang = stt_res.get("language") or source_lang
        if not spoken:
            raise HTTPException(
                status_code=400,
                detail=stt_res.get("guardrail_message") or "Could not hear speech clearly — please try again.",
            )
        final_text = spoken
    else:
        final_text = (message or "").strip()
        if not final_text:
            raise HTTPException(status_code=400, detail="Comment message cannot be empty")

    # Determine the opposite party's preferred language for two-way chat translation
    recipient_id = t_row["assignee_id"] if u_row["role"] == "manager" else t_row["created_by"]
    target_lang = "en"
    if recipient_id:
        r_cur = await db.execute("SELECT preferred_lang FROM users WHERE id = ?", (recipient_id,))
        r_row = await r_cur.fetchone()
        if r_row and r_row["preferred_lang"]:
            target_lang = r_row["preferred_lang"]

    if u_row["preferred_lang"] == "en" and target_lang == "en":
        translated_text = final_text
    else:
        translated_text = await translate_chat_message_with_llm(final_text, target_lang)

    comment_id = f"cmt-{uuid.uuid4().hex[:8]}"
    now_iso = datetime.now().isoformat()

    await db.execute(
        """
        INSERT INTO task_comments (
            id, task_id, user_id, message, original_text, translated_text, source_lang, target_lang, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (comment_id, task_id, user_id, final_text, final_text, translated_text, source_lang, target_lang, now_iso),
    )
    await db.commit()

    c_cur = await db.execute("SELECT * FROM task_comments WHERE id = ?", (comment_id,))
    c_row = await c_cur.fetchone()
    serialized = await _serialize_comment(db, c_row)
    await _emit_event("comment_created", serialized)
    return serialized


async def complete_task_by_voice(db: aiosqlite.Connection, speaker_id: str, spoken_text: str) -> dict | None:
    s_cur = await db.execute("SELECT role FROM users WHERE id = ?", (speaker_id,))
    s_row = await s_cur.fetchone()
    is_worker = bool(s_row and s_row["role"] == "worker")

    if is_worker:
        cur = await db.execute(
            "SELECT * FROM tasks WHERE status NOT IN ('COMPLETED', 'TERMINATED') AND assignee_id = ? ORDER BY created_at DESC",
            (speaker_id,),
        )
    else:
        cur = await db.execute(
            "SELECT * FROM tasks WHERE status NOT IN ('COMPLETED', 'TERMINATED') ORDER BY created_at DESC"
        )
    rows = await cur.fetchall()
    lowered = spoken_text.lower()
    stop_words = {"task", "kaam", "done", "jhala", "zhala", "zala", "complete", "completed", "finished"}

    best_row = None
    for r in rows:
        title_words = [
            w for w in (f"{r['title_en']} {r['title_local']}").lower().split()
            if len(w) > 2 and w not in stop_words
        ]
        if any(w in lowered for w in title_words):
            best_row = r
            break

    if best_row is None and rows:
        for r in rows:
            if r["assignee_id"] == speaker_id:
                best_row = r
                break
        if best_row is None and not is_worker:
            best_row = rows[0]

    if not best_row:
        return None

    now_iso = datetime.now().isoformat()
    await db.execute(
        "UPDATE tasks SET status = 'COMPLETED', updated_at = ? WHERE id = ?",
        (now_iso, best_row["id"]),
    )
    await db.commit()

    updated_cur = await db.execute("SELECT * FROM tasks WHERE id = ?", (best_row["id"],))
    updated_row = await updated_cur.fetchone()
    serialized = await _serialize_task(db, updated_row)
    await _emit_event("task_completed", serialized)
    return serialized
