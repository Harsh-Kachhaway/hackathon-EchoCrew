from contextlib import asynccontextmanager
import json
from fastapi import Body, FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from app.config import config_manager
from app.database import init_db
from app.models import ApiKeysUpdateRequest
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
        "fallback_banner": cfg["banner_text"],
        "using_local_fallback": cfg["using_local_fallback"],
        "engine_status": stt_engine.status,
        "engine_banner": stt_engine.status_banner(),
        "whisper_model_size": cfg["whisper_model_size"],
        "whisper_compute_type": cfg["whisper_compute_type"],
    }


@app.post("/api/settings/keys")
async def update_api_keys(payload: ApiKeysUpdateRequest = Body(...)):
    config_manager.update_keys(
        openai_api_key=payload.openai_api_key,
        gemini_api_key=payload.gemini_api_key,
    )
    return config_manager.status_payload()


@app.websocket("/ws/alerts")
async def websocket_alerts(websocket: WebSocket):
    await ws_manager.connect(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)