from datetime import datetime
import random
import uuid
from fastapi import APIRouter, Depends, HTTPException
from metaphone import doublemetaphone
import aiosqlite
from app.database import get_db
from app.models import AliasCreateRequest, InviteClaimRequest, InviteCreateRequest

router = APIRouter(prefix="/api/roster", tags=["roster"])


@router.get("")
async def get_roster(db: aiosqlite.Connection = Depends(get_db)):
    u_cur = await db.execute("SELECT * FROM users ORDER BY role ASC, name ASC")
    users = [dict(r) for r in await u_cur.fetchall()]

    a_cur = await db.execute("SELECT * FROM aliases ORDER BY id ASC")
    aliases = [dict(r) for r in await a_cur.fetchall()]

    aliases_by_user: dict[str, list[dict]] = {}
    for a in aliases:
        aliases_by_user.setdefault(a["user_id"], []).append(a)

    for u in users:
        u["aliases"] = aliases_by_user.get(u["id"], [])

    inv_cur = await db.execute("SELECT * FROM invites ORDER BY created_at DESC")
    invites = [dict(r) for r in await inv_cur.fetchall()]

    return {"users": users, "invites": invites}


@router.post("/aliases")
async def add_alias(payload: AliasCreateRequest, db: aiosqlite.Connection = Depends(get_db)):
    clean_alias = payload.alias.strip().lower()
    if not clean_alias:
        raise HTTPException(status_code=400, detail="Alias cannot be empty")

    u_cur = await db.execute("SELECT id FROM users WHERE id = ?", (payload.user_id,))
    if not await u_cur.fetchone():
        raise HTTPException(status_code=404, detail="User not found")

    p1, p2 = doublemetaphone(clean_alias)
    await db.execute(
        "INSERT INTO aliases (user_id, alias, phonetic_primary, phonetic_secondary) VALUES (?, ?, ?, ?)",
        (payload.user_id, clean_alias, p1, p2 or ""),
    )
    await db.commit()
    return {"status": "added", "user_id": payload.user_id, "alias": clean_alias}


@router.post("/invites")
async def create_invite(payload: InviteCreateRequest, db: aiosqlite.Connection = Depends(get_db)):
    code = f"{random.randint(100000, 999999)}"
    now_iso = datetime.now().isoformat()
    await db.execute(
        "INSERT INTO invites (code, created_by, role, is_used, created_at) VALUES (?, ?, ?, 0, ?)",
        (code, payload.created_by, payload.role, now_iso),
    )
    await db.commit()
    return {"code": code, "role": payload.role, "is_used": 0, "created_at": now_iso}


@router.post("/invites/claim")
async def claim_invite(payload: InviteClaimRequest, db: aiosqlite.Connection = Depends(get_db)):
    code = payload.code.strip()
    name = payload.name.strip()
    if not code or not name:
        raise HTTPException(status_code=400, detail="Invite code and name are required")

    cur = await db.execute("SELECT * FROM invites WHERE code = ?", (code,))
    inv = await cur.fetchone()
    if not inv:
        raise HTTPException(status_code=404, detail="Invalid invite code")
    if inv["is_used"]:
        raise HTTPException(status_code=400, detail="Invite code has already been used")

    user_id = f"worker_{uuid.uuid4().hex[:6]}"
    parts = name.split()
    avatar = "".join(p[0].upper() for p in parts[:2]) or "WK"

    await db.execute(
        "INSERT INTO users (id, username, password, name, role, preferred_lang, status, avatar_tag) VALUES (?, ?, 'password123', ?, ?, ?, 'pending', ?)",
        (user_id, user_id, name, inv["role"], payload.preferred_lang or "hi", avatar),
    )

    p1, p2 = doublemetaphone(name.lower())
    await db.execute(
        "INSERT INTO aliases (user_id, alias, phonetic_primary, phonetic_secondary) VALUES (?, ?, ?, ?)",
        (user_id, name.lower(), p1, p2 or ""),
    )

    await db.execute(
        "UPDATE invites SET is_used = 1, claimed_by_user_id = ? WHERE code = ?",
        (user_id, code),
    )
    await db.commit()
    return {"status": "pending_approval", "user_id": user_id, "name": name}


@router.post("/users/{user_id}/approve")
async def approve_user(user_id: str, db: aiosqlite.Connection = Depends(get_db)):
    cur = await db.execute("SELECT id FROM users WHERE id = ?", (user_id,))
    if not await cur.fetchone():
        raise HTTPException(status_code=404, detail="User not found")

    await db.execute("UPDATE users SET status = 'active' WHERE id = ?", (user_id,))
    await db.commit()
    return {"status": "active", "user_id": user_id}