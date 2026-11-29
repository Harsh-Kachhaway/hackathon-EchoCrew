from contextlib import asynccontextmanager
import json
from fastapi import Body, Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
import aiosqlite
from app.config import config_manager
from app.database import get_db, init_db
from app.models import LoginRequest
from app.routes import roster, tasks, voice
from app.routes.tasks import register_ws_broadcaster
from app.stt_engine import stt_engine


class ConnectionManager:
    def __init__(self):
        self.active_connections: list[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast(self, message: dict):
        stale = []
        payload = json.dumps(message)
        for conn in self.active_connections:
            try:
                await conn.send_text(payload)
            except Exception:
                stale.append(conn)
        for s in stale:
            self.disconnect(s)


ws_manager = ConnectionManager()


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    register_ws_broadcaster(ws_manager.broadcast)
    yield


app = FastAPI(title="Voice Task PWA Backend", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(voice.router)
app.include_router(tasks.router)
app.include_router(roster.router)


@app.get("/api/health")
async def health_check():
    cfg = config_manager.status_payload()
    return {
        "status": "ok",
        "using_local_fallback": cfg["using_local_fallback"],
        "llm_configured": cfg["llm_configured"],
        "llm_status": cfg["llm_status"],
        "llm_provider": cfg["llm_provider"],
        "llm_model": cfg["llm_model"],
        "openrouter_configured": cfg["openrouter_configured"],
        "openrouter_status": cfg["openrouter_status"],
        "stt_configured": cfg["stt_configured"],
        "stt_status": cfg["stt_status"],
        "openrouter_model": cfg["openrouter_model"],
        "engine_status": stt_engine.status,
        "engine_banner": stt_engine.status_banner(),
    }


@app.get("/api/auth/demo-accounts")
async def list_demo_accounts(db: aiosqlite.Connection = Depends(get_db)):
    cur = await db.execute(
        "SELECT id, username, password, name, role, preferred_lang, avatar_tag FROM users WHERE status = 'active' ORDER BY role ASC, name ASC"
    )
    rows = [dict(r) for r in await cur.fetchall()]
    return {"accounts": rows}


@app.post("/api/auth/login")
async def login_user(payload: LoginRequest, db: aiosqlite.Connection = Depends(get_db)):
    username = payload.username.strip().lower()
    password = payload.password.strip()
    cur = await db.execute(
        "SELECT id, username, password, name, role, preferred_lang, status, avatar_tag FROM users WHERE LOWER(username) = ? OR LOWER(id) = ?",
        (username, username),
    )
    row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="Invalid username or password")
    if row["status"] != "active":
        raise HTTPException(status_code=403, detail="Account is pending manager approval")
    if row["password"] != password:
        raise HTTPException(status_code=401, detail="Invalid username or password")
    if payload.role and row["role"] != payload.role:
        expected_label = "Manager" if payload.role == "manager" else "Employee"
        raise HTTPException(status_code=403, detail=f"This account is not a {expected_label} account")

    return {
        "user": {
            "id": row["id"],
            "username": row["username"],
            "name": row["name"],
            "role": row["role"],
            "preferred_lang": row["preferred_lang"],
            "avatar_tag": row["avatar_tag"],
        }
    }


@app.websocket("/ws/alerts")
async def websocket_alerts(websocket: WebSocket):
    await ws_manager.connect(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)