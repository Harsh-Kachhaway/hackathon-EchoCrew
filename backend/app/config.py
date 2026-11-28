import os
from pydantic import BaseModel


class RuntimeSettings(BaseModel):
    openai_api_key: str = ""
    gemini_api_key: str = ""
    whisper_model_size: str = os.getenv("WHISPER_MODEL_SIZE", "small")
    whisper_compute_type: str = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
    confidence_threshold: float = 0.65
    collision_threshold: float = 0.15


class ConfigManager:
    def __init__(self):
        self._settings = RuntimeSettings(
            openai_api_key=os.getenv("OPENAI_API_KEY", ""),
            gemini_api_key=os.getenv("GEMINI_API_KEY", ""),
        )

    @property
    def settings(self) -> RuntimeSettings:
        return self._settings

    @property
    def using_local_fallback(self) -> bool:
        return not bool(
            (self._settings.openai_api_key or "").strip()
            or (self._settings.gemini_api_key or "").strip()
        )

    def update_keys(self, openai_api_key: str = "", gemini_api_key: str = "") -> RuntimeSettings:
        self._settings.openai_api_key = (openai_api_key or "").strip()
        self._settings.gemini_api_key = (gemini_api_key or "").strip()
        return self._settings

    def status_payload(self) -> dict:
        return {
            "using_local_fallback": self.using_local_fallback,
            "banner_text": (
                "API key not set — using local fallback"
                if self.using_local_fallback
                else "Cloud API key active (local fallback ready)"
            ),
            "whisper_model_size": self._settings.whisper_model_size,
            "whisper_compute_type": self._settings.whisper_compute_type,
            "confidence_threshold": self._settings.confidence_threshold,
            "collision_threshold": self._settings.collision_threshold,
        }


config_manager = ConfigManager()