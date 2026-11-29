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


class FormattedTaskItem(BaseModel):
    title_en: str
    title_local: Optional[str] = None
    target_lang: Optional[str] = None
    assignee_mention: Optional[str] = None
    deadline_text: Optional[str] = None


class OpenRouterFormattedTurn(BaseModel):
    intent: Literal["create_task", "complete_task", "clarify"] = "create_task"
    detected_lang: str = "en"
    tasks: list[FormattedTaskItem] = Field(default_factory=list)
    raw_transcript: str = ""


class JsonFormatRequest(BaseModel):
    transcript: str
    language_hint: Optional[str] = None
    speaker_id: str = "manager"


class JsonFormatResponse(BaseModel):
    status: Literal["llm_api", "openrouter", "key_not_set", "fallback_error"]
    message: str
    model: Optional[str] = None
    formatted: OpenRouterFormattedTurn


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
    additional_drafts: list[TaskDraft] = Field(default_factory=list)
    auto_commit_seconds: int = 0
    stt_source: str = "local_workaround (key not set)"
    formatting_source: str = "local_fallback (key not set)"
    formatted_json: Optional[OpenRouterFormattedTurn] = None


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
    status: Optional[Literal["PENDING", "IN_PROGRESS", "COMPLETED", "TERMINATED"]] = None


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


class LoginRequest(BaseModel):
    username: str
    password: str
    role: Optional[Literal["manager", "worker"]] = None