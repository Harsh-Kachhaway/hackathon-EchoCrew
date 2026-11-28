from typing import Literal, Optional
from pydantic import BaseModel, Field


GraphStage = Literal[
    "IDLE",
    "LISTENING",
    "TRANSCRIBING",
    "PARSING",
    "CLARIFYING",
    "CONFIRMING",
    "COMMITTED",
]


class CandidateUser(BaseModel):
    user_id: str
    name: str
    role: str
    preferred_lang: str
    matched_alias: str
    score: float


class VoiceProcessRequest(BaseModel):
    speaker_id: str = "manager"
    transcript: Optional[str] = None
    language_hint: Optional[str] = None
    simulate_noisy_floor: bool = False
    session_id: Optional[str] = None


class TaskDraft(BaseModel):
    title_en: str
    title_local: str
    original_text: str
    translated_text: str
    source_lang: str = "en"
    assignee_id: Optional[str] = None
    assignee_name: str = "Unassigned"
    created_by: str = "manager"
    deadline: str
    deadline_is_default: bool = True
    confidence: float = 0.9


class VoiceProcessResponse(BaseModel):
    session_id: str
    stage: GraphStage
    transcript: str
    detected_lang: str
    confidence: float
    noisy_guardrail_triggered: bool = False
    tts_message: str
    clarification_type: Optional[Literal["name_collision", "missing_assignee"]] = None
    clarification_prompt: Optional[str] = None
    candidates: list[CandidateUser] = Field(default_factory=list)
    draft: Optional[TaskDraft] = None
    auto_commit_seconds: int = 4


class ConfirmDraftRequest(BaseModel):
    session_id: str
    selected_assignee_id: Optional[str] = None
    title_en: Optional[str] = None
    deadline: Optional[str] = None
    deadline_is_default: Optional[bool] = None
    action: Literal["confirm", "cancel"] = "confirm"


class TaskUpdateRequest(BaseModel):
    title_en: Optional[str] = None
    title_local: Optional[str] = None
    assignee_id: Optional[str] = None
    deadline: Optional[str] = None
    deadline_is_default: Optional[bool] = None
    status: Optional[Literal["PENDING", "IN_PROGRESS", "COMPLETED"]] = None


class AliasCreateRequest(BaseModel):
    user_id: str
    alias: str


class InviteCreateRequest(BaseModel):
    created_by: str = "manager"
    role: Literal["worker", "manager"] = "worker"


class InviteClaimRequest(BaseModel):
    code: str
    name: str
    preferred_lang: str = "hi"


class ApiKeysUpdateRequest(BaseModel):
    openai_api_key: str = ""
    gemini_api_key: str = ""