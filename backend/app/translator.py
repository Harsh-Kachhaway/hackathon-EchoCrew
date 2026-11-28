import re


PHRASE_MAP_EN_TO_LOCAL = {
    "hi": {
        "check server logs": "Server logs check karein",
        "check logs": "Logs check karein",
        "pallet audit": "Pallet audit poora karein",
        "cold storage": "Cold storage seal check karein",
        "inventory recount": "Inventory recount karein",
    },
    "mr": {
        "check server logs": "Server logs तपासा",
        "check logs": "Logs तपासा",
        "pallet audit": "Pallet audit पूर्ण करा",
        "cold storage": "Cold storage seal तपासा",
        "inventory recount": "Inventory recount करा",
    },
    "ta": {
        "check server logs": "Server logs சரிபார்க்கவும்",
        "check logs": "Logs சரிபார்க்கவும்",
        "pallet audit": "Pallet audit முடிக்கவும்",
        "cold storage": "Cold storage seal சரிபார்க்கவும்",
        "inventory recount": "Inventory recount செய்யவும்",
    },
    "es": {
        "check server logs": "Revisar los registros del servidor",
        "check logs": "Revisar los registros",
        "pallet audit": "Completar auditoría de pallets",
        "cold storage": "Revisar sello de cámara fría",
        "inventory recount": "Hacer recuento de inventario",
    },
}


CONFIRM_TTS_BY_LANG = {
    "hi": "Theek hai, {assignee} ko assign kar diya. Confirm karein?",
    "mr": "Thik ahe, {assignee} la assign kela ahe. Confirm karu ka?",
    "ta": "Sari, {assignee} ku task assign panniyachu. Confirm pannalama?",
    "es": "Listo, asignado a {assignee}. ¿Confirmamos?",
    "en": "Okay, assigned to {assignee}. Confirm?",
}


MISSING_ASSIGNEE_TTS = {
    "hi": "Who should own this task? (Is kaam ka owner kaun hoga?)",
    "mr": "Who should own this task? (Ya kamacha owner kon asel?)",
    "ta": "Who should own this task?",
    "es": "Who should own this task? ¿Quién tomará esta tarea?",
    "en": "Who should own this task?",
}


COLLISION_TTS = {
    "hi": "Which {name}? Please tap a choice.",
    "es": "¿Cuál {name}? Toca una opción.",
    "en": "Which {name}? Please select one.",
}


def detect_language_and_clean_task(raw_text: str, language_hint: str | None = None) -> tuple[str, str]:
    text = (raw_text or "").strip()
    if language_hint and language_hint in {"en", "hi", "mr", "ta", "es"}:
        lang = language_hint
    elif re.search(r"[\u0900-\u097F]", text):
        lang = "hi"
    elif re.search(r"[\u0B80-\u0BFF]", text):
        lang = "ta"
    elif re.search(r"\b(bolo|karo|karein|kya|hai|bhai|chotu|jaldi|khatam)\b", text.lower()):
        lang = "hi"
    elif re.search(r"\b(asignar|revisar|hacer|por favor|listo|cuarto)\b", text.lower()):
        lang = "es"
    else:
        lang = "en"

    cleaned = re.sub(
        r"^(please\s+)?(tell|ask)\s+(the\s+)?[a-zA-Z0-9_.\s]{1,24}?\s+(to|ki|ko)\s+",
        "",
        text,
        flags=re.IGNORECASE,
    ).strip()

    cleaned = re.sub(
        r"^(assign\s+to\s+[a-zA-Z0-9_.\s]{1,24}?\s*:\s*|assign\s+)",
        "",
        cleaned,
        flags=re.IGNORECASE,
    ).strip()

    if not cleaned:
        cleaned = text

    # Title-case clean English display
    title_en = cleaned[0].upper() + cleaned[1:] if cleaned else "Untitled Task"
    return lang, title_en


def translate_two_way(
    title_en: str,
    original_text: str,
    source_lang: str,
    target_lang: str,
) -> tuple[str, str]:
    """
    Returns (display_text_for_target_lang, translated_text_stored_in_db).
    Uses deterministic phrase/template translation as a fast, zero-OOM local fallback.
    """
    norm_en = title_en.lower().strip()
    target = (target_lang or "en").lower()

    if target == "en":
        return title_en, title_en

    lang_map = PHRASE_MAP_EN_TO_LOCAL.get(target, {})
    for key, mapped in lang_map.items():
        if key in norm_en:
            return mapped, mapped

    if target == "hi":
        fallback_local = f"{title_en} — kaam poora karein"
    elif target == "mr":
        fallback_local = f"{title_en} — काम पूर्ण करा"
    elif target == "ta":
        fallback_local = f"{title_en} — பணி முடிக்கவும்"
    elif target == "es":
        fallback_local = f"{title_en} (completar tarea)"
    else:
        fallback_local = title_en

    return fallback_local, fallback_local


def build_confirm_tts(assignee_name: str, lang: str = "en") -> str:
    template = CONFIRM_TTS_BY_LANG.get(lang, CONFIRM_TTS_BY_LANG["en"])
    return template.format(assignee=assignee_name)


def build_missing_assignee_tts(lang: str = "en") -> str:
    return MISSING_ASSIGNEE_TTS.get(lang, MISSING_ASSIGNEE_TTS["en"])


def build_collision_tts(base_name: str, lang: str = "en") -> str:
    template = COLLISION_TTS.get(lang, COLLISION_TTS["en"])
    return template.format(name=base_name)