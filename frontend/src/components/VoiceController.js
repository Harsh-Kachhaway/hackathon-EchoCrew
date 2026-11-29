"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Send, Volume2 } from "lucide-react";
import { VoiceRecorderSession, startBrowserSpeech } from "../lib/audio";

export default function VoiceController({
  isManager = false,
  sttActive = false,
  preferredLang = "en",
  noisyGuardrail = false,
  liveMeetingMode = false,
  onAudioCaptured,
  onTranscriptSubmit,
  lastTtsMessage = "",
  onReplayTts,
  onMicAttempt,
}) {
  const [recording, setRecording] = useState(false);
  const [rmsLevel, setRmsLevel] = useState(0);
  const [typedPhrase, setTypedPhrase] = useState("");
  const [micError, setMicError] = useState("");
  const recorderRef = useRef(null);
  const speechRecRef = useRef(null);
  const pressStartRef = useRef(0);

  useEffect(() => {
    const rec = new VoiceRecorderSession({
      onSpeechChunk: (wavBlob) => {
        if (onAudioCaptured) onAudioCaptured(wavBlob);
      },
      onRmsLevel: (level) => {
        setRmsLevel(level);
      },
    });
    recorderRef.current = rec;

    return () => {
      rec.stop();
      try {
        speechRecRef.current?.stop();
      } catch (_) {
        // Ignore cleanup errors
      }
    };
  }, [onAudioCaptured]);

  useEffect(() => {
    const rec = recorderRef.current;
    if (!rec) return;

    if (liveMeetingMode) {
      if (!sttActive) {
        if (onMicAttempt) onMicAttempt();
        setMicError("Live Meeting audio upload requires an STT API key in .env.");
        return;
      }
      setMicError("");
      rec
        .start({ vadMode: true })
        .then(() => setRecording(true))
        .catch((err) => {
          setMicError(err.message || "Microphone unavailable.");
        });
    } else if (recording && sttActive) {
      rec.stop();
      setRecording(false);
    }
  }, [liveMeetingMode, sttActive]);

  const startCapture = async () => {
    setMicError("");
    if (onMicAttempt) onMicAttempt();

    // When no STT API key is set in .env, use lightweight browser SpeechRecognition
    // workaround so zero HuggingFace / local Whisper models are downloaded.
    if (!sttActive) {
      setRecording(true);
      const rec = startBrowserSpeech({
        lang: preferredLang,
        onResult: (spokenText) => {
          setRecording(false);
          if (onTranscriptSubmit) onTranscriptSubmit(spokenText);
        },
        onError: (msg) => {
          setRecording(false);
          setMicError(msg);
        },
        onEnd: () => {
          setRecording(false);
        },
      });
      if (!rec) {
        setRecording(false);
      } else {
        speechRecRef.current = rec;
      }
      return;
    }

    try {
      await recorderRef.current?.start({ vadMode: false });
      setRecording(true);
    } catch (err) {
      setRecording(false);
      setMicError(err.message || "Microphone unavailable — type your message below.");
    }
  };

  const stopAndSubmitCapture = () => {
    if (!sttActive) {
      try {
        speechRecRef.current?.stop();
      } catch (_) {
        // Ignore stop errors
      }
      setRecording(false);
      return;
    }

    const blob = recorderRef.current?.stop();
    setRecording(false);
    if (blob && onAudioCaptured) {
      onAudioCaptured(blob);
    }
  };

  const handleMicPointerDown = async (e) => {
    if (liveMeetingMode) return;
    if (e.button !== undefined && e.button !== 0) return;

    if (recording) {
      stopAndSubmitCapture();
      pressStartRef.current = 0;
      return;
    }

    pressStartRef.current = Date.now();
    await startCapture();
  };

  const handleMicPointerUp = () => {
    if (liveMeetingMode || !recording || !sttActive) return;
    const heldMs = Date.now() - (pressStartRef.current || Date.now());
    if (pressStartRef.current > 0 && heldMs >= 350) {
      stopAndSubmitCapture();
    }
  };

  const handleTextFormSubmit = (e) => {
    e.preventDefault();
    const trimmed = typedPhrase.trim();
    if (!trimmed) return;
    if (onTranscriptSubmit) {
      onTranscriptSubmit(trimmed);
    }
    setTypedPhrase("");
  };

  const pttClass = [
    "ptt-btn",
    recording || liveMeetingMode ? "recording" : "",
    noisyGuardrail ? "noisy-pulse" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const meterPercent = Math.min(100, Math.round(rmsLevel * 450));

  return (
    <div className="dock-bar">
      <div className="dock-inner">
        <button
          type="button"
          className={pttClass}
          onPointerDown={handleMicPointerDown}
          onPointerUp={handleMicPointerUp}
          aria-label="Speak"
          title="Tap to start or stop speaking"
        >
          {recording || liveMeetingMode ? <Mic size={24} /> : <MicOff size={22} />}
          <span>{liveMeetingMode ? "LIVE" : recording ? "STOP" : "SPEAK"}</span>
        </button>

        <div className="sim-row">
          <div className="dock-status-line">
            <div className="dock-badges">
              {recording || liveMeetingMode ? (
                <>
                  <span className="pill-badge green">Listening...</span>
                  {sttActive ? (
                    <div className="rms-meter" aria-label="Voice level">
                      <div className="rms-fill" style={{ width: `${meterPercent}%` }} />
                    </div>
                  ) : null}
                </>
              ) : (
                <span className="mic-hint">
                  {isManager
                    ? "Tap Speak to assign a task by voice, or type below."
                    : "Tap Speak to mark a task done by voice, or type below."}
                </span>
              )}
            </div>

            <div className="dock-actions">
              {lastTtsMessage ? (
                <button type="button" className="btn-ghost btn-sm" onClick={onReplayTts}>
                  <Volume2 size={13} />
                  Play Audio Reply
                </button>
              ) : null}
            </div>
          </div>

          {micError ? <div className="mic-error-banner">{micError}</div> : null}

          <form onSubmit={handleTextFormSubmit} className="sim-controls">
            <input
              type="text"
              className="input-modern"
              placeholder={
                isManager
                  ? 'e.g. "Tell Rahul to check server logs by 5pm"'
                  : 'e.g. "Pallet audit is done"'
              }
              value={typedPhrase}
              onChange={(e) => setTypedPhrase(e.target.value)}
            />
            <button type="submit" className="btn-primary">
              <Send size={14} />
              Send
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
