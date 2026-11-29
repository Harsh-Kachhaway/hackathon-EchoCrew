import json
import re
from typing import Optional
from fastapi import HTTPException
import httpx
from app.config import config_manager
from app.models import FormattedTaskItem, JsonFormatResponse, OpenRouterFormattedTurn
from app.translator import detect_language_and_clean_task, translate_two_way

_LANG_LABELS = {
    "en": "English",
    "hi": "Hindi",
    "mr": "Marathi",
    "ta": "Tamil",
    "es": "Spanish",
}

# Cached discovered model per (models_url, api_key)
_DISCOVERED_MODEL_CACHE: dict[tuple[str, str], str] = {}

_PREFERRED_MODELS = [
    "openai/gpt-oss-120b",
    "llama-3.3-70b-versatile",
    "openai/gpt-oss-20b",
    "qwen/qwen3.8-27b",
    "llama-3.1-8b-instant",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    "gpt-4o-mini",
]

_EXCLUDED_MODEL_SUBSTRINGS = (
    "whisper",
    "guard",
    "safeguard",
    "orpheus",
    "tts",
    "embed",
    "moderation",
    "dall-e",
    "audio",
)

_SYSTEM_PROMPT = """You are a fast, strict JSON formatter, task splitter, and translator for a multilingual team task app.
Convert the message into a single valid JSON object with this exact schema:
{
  "intent": "create_task" | "complete_task" | "clarify",
  "detected_lang": "en" | "hi" | "mr" | "ta" | "es",
  "tasks": [
    {
      "title_en": "Short imperative task description in English",
      "title_local": "Same task translated naturally into that assignee's preferred language from the roster (or English if en/unknown)",
      "target_lang": "en" | "hi" | "mr" | "ta" | "es",
      "assignee_mention": "Exact person name, nickname, or role alias mentioned for THIS task (or null)",
      "deadline_text": "Time or deadline phrase for THIS task (or null)"
    }
  ],
  "raw_transcript": "Original input text"
}
Rules:
1. Output ONLY valid JSON — no markdown, no extra text.
2. DIVIDING TASKS: If the message contains multiple distinct assignments (e.g. "Tell Rahul to check logs by 5pm and ask Alex R to inspect bay 4"), split them into separate objects in "tasks".
3. TRANSLATION: Look up the assignee's language in the roster hint (e.g. rahul->hi, alex_r->es). Write "title_local" in that assignee's native language script (Hindi Devanagari for hi, Marathi Devanagari for mr, Tamil for ta, Spanish for es, English for en) and set "target_lang" accordingly.
4. If reporting completed work ('done', 'ho gaya', 'khatam', 'completed', 'jhala', 'zhala', 'zala', 'purn', 'झालं', 'झाला', 'listo', 'terminado'), set intent to "complete_task".
5. Never invent an assignee or deadline not in the message; use null instead.
"""


def _extract_json_text(raw_content: str) -> str:
    text = (raw_content or "").strip()
    # Strip optional reasoning blocks (<think>...</think>) if a model emits them
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL | re.IGNORECASE).strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        return text[start : end + 1]
    return text


def _extract_error_detail(provider_name: str, resp: httpx.Response) -> tuple[int, str]:
    detail_msg = f"{provider_name.title()} API error ({resp.status_code})"
    try:
        err_body = resp.json()
        err_obj = err_body.get("error") or {}
        if isinstance(err_obj, dict) and err_obj.get("message"):
            detail_msg = f"{provider_name.title()} API error ({resp.status_code}): {err_obj['message']}"
        elif err_body.get("message"):
            detail_msg = f"{provider_name.title()} API error ({resp.status_code}): {err_body['message']}"
    except Exception:
        if resp.text:
            detail_msg = f"{provider_name.title()} API error ({resp.status_code}): {resp.text[:240]}"
    status_code = resp.status_code if resp.status_code in (400, 401, 402, 403, 404, 429) else 502
    return status_code, detail_msg


async def _discover_best_chat_model(chat_url: str, api_key: str, provider_name: str) -> str:
    models_url = chat_url.replace("/chat/completions", "/models")
    cache_key = (models_url, api_key)
    if cache_key in _DISCOVERED_MODEL_CACHE:
        return _DISCOVERED_MODEL_CACHE[cache_key]

    headers = {"Authorization": f"Bearer {api_key}"}
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.get(models_url, headers=headers)
        if resp.status_code >= 400:
            code, msg = _extract_error_detail(provider_name, resp)
            raise HTTPException(status_code=code, detail=msg)
        data = resp.json()

    model_ids = [
        m.get("id", "")
        for m in (data.get("data") or [])
        if m.get("id") and not any(bad in m["id"].lower() for bad in _EXCLUDED_MODEL_SUBSTRINGS)
    ]
    if not model_ids:
        raise HTTPException(
            status_code=502,
            detail=f"{provider_name.title()} returned no usable chat models on this API key.",
        )

    chosen = model_ids[0]
    for pref in _PREFERRED_MODELS:
        if pref in model_ids:
            chosen = pref
            break

    _DISCOVERED_MODEL_CACHE[cache_key] = chosen
    return chosen


async def _call_single_provider(
    provider: dict,
    messages: list[dict],
    expect_json: bool = True,
) -> tuple[str, str, str]:
    provider_name = provider["name"]
    api_key = provider["api_key"]
    url = provider["url"]
    model_name = provider["model"]

    if not model_name or model_name == "auto":
        model_name = await _discover_best_chat_model(url, api_key, provider_name)

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    if provider_name == "openrouter":
        headers["HTTP-Referer"] = "http://localhost:3000"
        headers["X-Title"] = "VoiceFlow Task Workspace"

    payload: dict = {
        "model": model_name,
        "temperature": 0.1,
        "messages": messages,
    }
    if expect_json and model_name != "openrouter/free":
        payload["response_format"] = {"type": "json_object"}

    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(url, headers=headers, json=payload)

        # If model doesn't support response_format, retry without it
        if resp.status_code in (400, 422) and "response_format" in payload:
            payload.pop("response_format", None)
            resp = await client.post(url, headers=headers, json=payload)

        # If configured model ID doesn't exist on this account (404), auto-discover one and retry
        if resp.status_code == 404:
            discovered = await _discover_best_chat_model(url, api_key, provider_name)
            payload["model"] = discovered
            resp = await client.post(url, headers=headers, json=payload)

        if resp.status_code >= 400:
            code, msg = _extract_error_detail(provider_name, resp)
            raise HTTPException(status_code=code, detail=msg)
        data = resp.json()

    choices = data.get("choices") or []
    content = (choices[0].get("message") or {}).get("content") if choices else ""
    if not content or not str(content).strip():
        raise HTTPException(
            status_code=502,
            detail=f"{provider_name.title()} returned an empty response. Please retry.",
        )
    used_model = data.get("model") or payload["model"]
    return str(content).strip(), used_model, provider_name


async def call_universal_llm(
    messages: list[dict],
    expect_json: bool = True,
) -> tuple[str, str, str]:
    """
    Universal provider-agnostic LLM caller.
    Tries each configured provider in .env (Groq, Gemini, OpenAI, OpenRouter, or custom LLM_API_KEY).
    Never silently falls back to non-LLM rules when API keys are configured.
    """
    providers = config_manager.configured_llm_providers()
    if not providers:
        raise HTTPException(status_code=400, detail="LLM API key not set in .env")

    errors: list[str] = []
    last_status = 502
    for provider in providers:
        try:
            return await _call_single_provider(provider, messages, expect_json=expect_json)
        except HTTPException as exc:
            last_status = exc.status_code
            errors.append(str(exc.detail))
            continue
        except Exception as exc:
            errors.append(f"{provider['name'].title()} request failed: {exc}")
            continue

    raise HTTPException(
        status_code=last_status,
        detail=" | ".join(errors) if errors else "All configured LLM providers failed.",
    )


def local_format_voice_turn_json(
    transcript: str,
    language_hint: Optional[str] = None,
) -> OpenRouterFormattedTurn:
    """Used ONLY when NO LLM API key is set in .env."""
    cleaned = (transcript or "").strip()
    lang, title_en = detect_language_and_clean_task(cleaned, language_hint)

    lowered = cleaned.lower()
    completion_keywords = (
        "is done",
        "done hai",
        "ho gaya",
        "complete",
        "completed",
        "finished",
        "khatam",
        "jhala",
        "zhala",
        "zala",
    )
    intent = "complete_task" if any(k in lowered for k in completion_keywords) else "create_task"
    if not cleaned:
        intent = "clarify"

    deadline_match = re.search(r"\b(\d{1,2}(?::\d{2})?\s*(?:am|pm))\b", lowered)
    deadline_text = deadline_match.group(1) if deadline_match else None

    task_items = (
        [
            FormattedTaskItem(
                title_en=title_en,
                title_local=title_en,
                target_lang="en",
                assignee_mention=None,
                deadline_text=deadline_text,
            )
        ]
        if cleaned
        else []
    )

    return OpenRouterFormattedTurn(
        intent=intent,
        detected_lang=lang,
        tasks=task_items,
        raw_transcript=cleaned,
    )


async def format_voice_turn_json(
    transcript: str,
    language_hint: Optional[str] = None,
    roster_context: Optional[list[str]] = None,
) -> JsonFormatResponse:
    """
    Formats, divides, and translates tasks via whichever LLM API key is configured in .env.
    Only uses local_format_voice_turn_json when NO LLM key is set.
    """
    cleaned = (transcript or "").strip()

    if not config_manager.has_llm_key:
        local_fallback = local_format_voice_turn_json(cleaned, language_hint)
        return JsonFormatResponse(
            status="key_not_set",
            message="LLM API key not set — using local test mode",
            model=None,
            formatted=local_fallback,
        )

    if not cleaned:
        return JsonFormatResponse(
            status="llm_api",
            message="Empty transcript; nothing to format.",
            model=config_manager.status_payload().get("llm_model") or None,
            formatted=OpenRouterFormattedTurn(intent="clarify", detected_lang="en", tasks=[], raw_transcript=""),
        )

    roster_hint = ", ".join(roster_context) if roster_context else "none provided"
    user_prompt = (
        f"Language hint: {language_hint or 'auto'}\n"
        f"Team roster & languages: {roster_hint}\n"
        f"Message: {cleaned}"
    )

    raw_content, used_model, provider_name = await call_universal_llm(
        messages=[
            {"role": "system", "content": _SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ],
        expect_json=True,
    )
    try:
        parsed_raw = json.loads(_extract_json_text(raw_content))
        if not parsed_raw.get("raw_transcript"):
            parsed_raw["raw_transcript"] = cleaned
        formatted = OpenRouterFormattedTurn.model_validate(parsed_raw)
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"{provider_name.title()} returned invalid JSON format ({exc}). Please retry.",
        )

    return JsonFormatResponse(
        status="llm_api",
        message=f"Formatted JSON via {provider_name} ({used_model})",
        model=used_model,
        formatted=formatted,
    )


async def translate_task_with_llm(
    title_en: str,
    original_text: str,
    source_lang: str,
    target_lang: str,
) -> str:
    """
    Strictly translates a task title via the configured LLM provider when an API key is set.
    Only falls back to translate_two_way when no LLM key is set.
    """
    target = (target_lang or "en").lower().strip()
    clean_en = (title_en or "").strip()
    if not clean_en or target == "en":
        return clean_en

    if not config_manager.has_llm_key:
        _, fallback = translate_two_way(clean_en, original_text, source_lang, target)
        return fallback

    lang_name = _LANG_LABELS.get(target, target)
    system_prompt = (
        f"Translate the work task concisely into natural {lang_name}. "
        f'Return ONLY valid JSON: {{"translated_text": "..."}}'
    )
    user_prompt = f"Task in English: {clean_en}"

    raw_content, _, _ = await call_universal_llm(
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        expect_json=True,
    )
    try:
        obj = json.loads(_extract_json_text(raw_content))
        translated = (obj.get("translated_text") or "").strip()
    except Exception:
        translated = raw_content.strip().strip('"')

    if not translated:
        raise HTTPException(status_code=502, detail="LLM returned an empty translation.")
    return translated


async def translate_chat_message_with_llm(
    message: str,
    target_lang: str,
) -> str:
    """
    Strictly translates a chat comment into the recipient's preferred language via the configured LLM provider.
    Raises HTTPException on API failures when a key is set.
    """
    clean_msg = (message or "").strip()
    target = (target_lang or "en").lower().strip()
    if not clean_msg or not config_manager.has_llm_key:
        return clean_msg

    lang_name = _LANG_LABELS.get(target, target)
    system_prompt = (
        f"You are a workplace chat translator. Translate the message accurately into natural {lang_name}. "
        f"Understand Romanized Hindi/Marathi (e.g. 'task jhala' -> 'The task is done') as well as Devanagari/Tamil/Spanish/English. "
        f'Return ONLY valid JSON: {{"translated_text": "..."}}'
    )
    user_prompt = f"Message: {clean_msg}"

    raw_content, _, _ = await call_universal_llm(
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        expect_json=True,
    )
    try:
        obj = json.loads(_extract_json_text(raw_content))
        translated = (obj.get("translated_text") or "").strip()
    except Exception:
        translated = raw_content.strip().strip('"')

    if not translated:
        raise HTTPException(status_code=502, detail="LLM returned an empty chat translation.")
    return translated
