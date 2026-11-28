// Browser speechSynthesis helper for localized spoken feedback

const LANG_LOCALE_MAP = {
  en: "en-US",
  hi: "hi-IN",
  mr: "mr-IN",
  ta: "ta-IN",
  es: "es-ES",
};

export function speakFeedback(text, lang = "en") {
  if (!text || typeof window === "undefined" || !("speechSynthesis" in window)) {
    return;
  }

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = LANG_LOCALE_MAP[lang] || "en-US";
    utterance.rate = 1.0;
    utterance.pitch = 1.0;

    const voices = window.speechSynthesis.getVoices() || [];
    const matched = voices.find((v) =>
      v.lang.toLowerCase().startsWith((LANG_LOCALE_MAP[lang] || "en").slice(0, 2))
    );
    if (matched) {
      utterance.voice = matched;
    }

    window.speechSynthesis.speak(utterance);
  } catch (_) {
    // Ignore TTS errors on restricted browsers
  }
}