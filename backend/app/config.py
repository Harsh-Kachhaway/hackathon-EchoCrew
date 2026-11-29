import os
from pydantic import BaseModel

_PLACEHOLDER_PREFIXES = ("your_", "replace_", "placeholder", "<", "changeme")


def is_key_set(value: str | None) -> bool:
    cleaned = (value or "").strip()
    if not cleaned:
        return False
    lowered = cleaned.lower()
    return not any(lowered.startswith(prefix) for prefix in _PLACEHOLDER_PREFIXES)


def infer_provider_from_key(api_key: str) -> tuple[str, str, str]:
    """Infers (provider_name, chat_url, default_model) from a universal API key prefix."""
    key = (api_key or "").strip()
    if key.startswith("gsk_"):
        return ("groq", "https://api.groq.com/openai/v1/chat/completions", "auto")
    if key.startswith("sk-or-"):
        return ("openrouter", "https://openrouter.ai/api/v1/chat/completions", "openrouter/free")
    if key.startswith("AIza"):
        return (
            "gemini",
            "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
            "gemini-2.5-flash",
        )
    return ("openai", "https://api.openai.com/v1/chat/completions", "gpt-4o-mini")


class RuntimeSettings(BaseModel):
    llm_api_key: str = ""
    llm_base_url: str = ""
    llm_model: str = ""
    groq_api_key: str = ""
    groq_model: str = "auto"
    openrouter_api_key: str = ""
    openrouter_model: str = "openrouter/free"
    openai_api_key: str = ""
    gemini_api_key: str = ""
    sarvam_api_key: str = ""
    whisper_model_size: str = os.getenv("WHISPER_MODEL_SIZE", "small")
    whisper_compute_type: str = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
    confidence_threshold: float = 0.65
    collision_threshold: float = 0.15


class ConfigManager:
    """Reads universal LLM and STT configuration strictly from environment / .env."""

    def __init__(self):
        self._settings = RuntimeSettings(
            llm_api_key=os.getenv("LLM_API_KEY", ""),
            llm_base_url=os.getenv("LLM_BASE_URL", ""),
            llm_model=os.getenv("LLM_MODEL", ""),
            groq_api_key=os.getenv("GROQ_API_KEY", ""),
            groq_model=os.getenv("GROQ_MODEL", "auto") or "auto",
            openrouter_api_key=os.getenv("OPENROUTER_API_KEY", ""),
            openrouter_model=os.getenv("OPENROUTER_MODEL", "openrouter/free") or "openrouter/free",
            openai_api_key=os.getenv("OPENAI_API_KEY", ""),
            gemini_api_key=os.getenv("GEMINI_API_KEY", ""),
            sarvam_api_key=os.getenv("SARVAM_API_KEY", ""),
        )

    @property
    def settings(self) -> RuntimeSettings:
        return self._settings

    def configured_llm_providers(self) -> list[dict]:
        """
        Returns ordered list of configured LLM providers in .env:
        [{name, api_key, url, model}, ...].
        """
        providers: list[dict] = []
        s = self._settings

        if is_key_set(s.llm_api_key):
            inf_name, inf_url, inf_model = infer_provider_from_key(s.llm_api_key)
            base_url = (s.llm_base_url or "").strip().rstrip("/")
            if base_url and not base_url.endswith("/chat/completions"):
                base_url = f"{base_url}/chat/completions"
            providers.append(
                {
                    "name": inf_name,
                    "api_key": s.llm_api_key.strip(),
                    "url": base_url or inf_url,
                    "model": (s.llm_model or "").strip() or inf_model,
                }
            )

        if is_key_set(s.groq_api_key):
            providers.append(
                {
                    "name": "groq",
                    "api_key": s.groq_api_key.strip(),
                    "url": "https://api.groq.com/openai/v1/chat/completions",
                    "model": s.groq_model,
                }
            )

        if is_key_set(s.gemini_api_key):
            providers.append(
                {
                    "name": "gemini",
                    "api_key": s.gemini_api_key.strip(),
                    "url": "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
                    "model": "gemini-2.5-flash",
                }
            )

        if is_key_set(s.openai_api_key):
            providers.append(
                {
                    "name": "openai",
                    "api_key": s.openai_api_key.strip(),
                    "url": "https://api.openai.com/v1/chat/completions",
                    "model": "gpt-4o-mini",
                }
            )

        if is_key_set(s.openrouter_api_key):
            providers.append(
                {
                    "name": "openrouter",
                    "api_key": s.openrouter_api_key.strip(),
                    "url": "https://openrouter.ai/api/v1/chat/completions",
                    "model": s.openrouter_model,
                }
            )

        return providers

    @property
    def has_llm_key(self) -> bool:
        return len(self.configured_llm_providers()) > 0

    @property
    def has_openrouter_key(self) -> bool:
        # Backward-compatible alias for any callers checking whether a cloud LLM key is configured
        return self.has_llm_key

    @property
    def has_stt_key(self) -> bool:
        s = self._settings
        return (
            is_key_set(s.groq_api_key)
            or is_key_set(s.openai_api_key)
            or is_key_set(s.sarvam_api_key)
            or (is_key_set(s.llm_api_key) and s.llm_api_key.strip().startswith("gsk_"))
        )

    @property
    def using_local_fallback(self) -> bool:
        return not (self.has_llm_key or self.has_stt_key)

    def status_payload(self) -> dict:
        providers = self.configured_llm_providers()
        primary = providers[0] if providers else None
        llm_ok = bool(primary)
        stt_ok = self.has_stt_key

        return {
            "using_local_fallback": self.using_local_fallback,
            "llm_configured": llm_ok,
            "llm_status": "active" if llm_ok else "key not set",
            "llm_provider": primary["name"] if primary else "none",
            "llm_model": primary["model"] if primary else "",
            "openrouter_configured": llm_ok,
            "openrouter_status": "active" if llm_ok else "key not set",
            "openrouter_model": primary["model"] if primary else self._settings.openrouter_model,
            "stt_configured": stt_ok,
            "stt_status": "active" if stt_ok else "key not set",
            "whisper_model_size": self._settings.whisper_model_size,
            "whisper_compute_type": self._settings.whisper_compute_type,
            "confidence_threshold": self._settings.confidence_threshold,
            "collision_threshold": self._settings.collision_threshold,
        }


config_manager = ConfigManager()
