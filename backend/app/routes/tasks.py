from datetime import datetime
import uuid
from fastapi import APIRouter, Depends, HTTPException
import aiosqlite
from app.database import get_db
from app.graph import PENDING_SESSIONS
from app.models import ConfirmDraftRequest, TaskUpdateRequest
from app.translator import translate_two_way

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
        "deadline": row["deadline"],
        "deadline_is_default": bool(row["deadline_is_default"]),
        "status": row["status"],
        "confidence": row["confidence"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


@router.get("")
async def list_tasks(db: aiosqlite.Connection = Depends(get_db)):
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

    _, translated = translate_two_way(title_en, draft["original_text"], draft.get("source_lang", "en"), target_lang)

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
            draft.get("created_by", "manager"),
            deadline,
            1 if deadline_is_default else 0,
            draft.get("confidence", 0.9),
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
    return serialized


@router.patch("/{task_id}")
async def update_task(
    task_id: str,
    payload: TaskUpdateRequest,
    db: aiosqlite.Connection = Depends(get_db),
):
    cur = await db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,))
    row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Task not found")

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
    else:
        _, title_local = translate_two_way(title_en, row["original_text"], row["source_lang"], target_lang)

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

    event_name = "task_completed" if status == "COMPLETED" else "task_updated"
    await _emit_event(event_name, serialized)
    return serialized


async def complete_task_by_voice(db: aiosqlite.Connection, speaker_id: str, spoken_text: str) -> dict | None:
    cur = await db.execute("SELECT * FROM tasks WHERE status != 'COMPLETED' ORDER BY created_at DESC")
    rows = await cur.fetchall()
    lowered = spoken_text.lower()

    best_row = None
    for r in rows:
        words = [w for w in r["title_en"].lower().split() if len(w) > 3]
        if any(w in lowered for w in words):
            best_row = r
            break

    if best_row is None and rows:
        # Prefer task assigned to speaker if available, else most recent active task
        for r in rows:
            if r["assignee_id"] == speaker_id:
                best_row = r
                break
        if best_row is None:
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