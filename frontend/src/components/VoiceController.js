"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Send, Volume2 } from "lucide-react";
import { VoiceRecorderSession } from "../lib/audio";

export default function VoiceController({
  stage = "IDLE",
  noisyGuardrail = false,
  liveMeetingMode = false,
  simulateNoisyFloor = false,
  onToggleNoisyFloor,
  onAudioCaptured,
  onTranscriptSubmit,
  lastTtsMessage = "",
  onReplayTts,
}) {
  const [recording, setRecording] = useState(false);
  const [rmsLevel, setRmsLevel] = useState(0);
  const [typedPhrase, setTypedPhrase] = useState("");
  const [micError, setMicError] = useState("");
  const recorderRef = useRef(null);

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
    };
  }, [onAudioCaptured]);

  useEffect(() => {
    const rec = recorderRef.current;
    if (!rec) return;

    if (liveMeetingMode) {
      rec.start({ vadMode: true }).then(() => setRecording(true)).catch((err) => {
        setMicError(err.message || "Mic unavailable in VAD mode");
      });
    } else if (recording) {
      rec.stop();
      setRecording(false);
    }
  }, [liveMeetingMode]);

  const handlePttDown = async () => {
    if (liveMeetingMode) return;
    setMicError("");
    try {
      await recorderRef.current?.start({ vadMode: false });
      setRecording(true);
    } catch (err) {
      setMicError("Mic permission blocked or unavailable — use quick voice/text input.");
    }
  };

  const handlePttUp = () => {
    if (liveMeetingMode || !recording) return;
    const blob = recorderRef.current?.stop();
    setRecording(false);
    if (blob && onAudioCaptured) {
      onAudioCaptured(blob);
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

  return (
    <div className="dock-bar">
      <div className="dock-inner">
        <button
          type="button"
          className={pttClass}
          onMouseDown={handlePttDown}
          onMouseUp={handlePttUp}
          onMouseLeave={handlePttUp}
          onTouchStart={(e) => {
            e.preventDefault();
            handlePttDown();
          }}
          onTouchEnd={(e) => {
            e.preventDefault();
            handlePttUp();
          }}
          aria-label="Push to Talk Microphone"
        >
          <Mic size={22} />
          <span>{liveMeetingMode ? "VAD LIVE" : recording ? "RELEASE" : "HOLD PTT"}</span>
        </button>

        <div className="sim-row">
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "8px", fontSize: "12px" }}>
            <span>
              State: <strong>{stage}</strong> | RMS: <strong>{rmsLevel.toFixed(3)}</strong>
              {micError ? ` | ${micError}` : ""}
            </span>

            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: "5px", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={simulateNoisyFloor}
                  onChange={(e) => onToggleNoisyFloor(e.target.checked)}
                />
                Simulate Noisy Floor
              </label>

              {lastTtsMessage ? (
                <button type="button" className="btn-flat" onClick={onReplayTts}>
                  <Volume2 size={13} />
                  Replay TTS
                </button>
              ) : null}
            </div>
          </div>

          <form onSubmit={handleTextFormSubmit} className="sim-controls">
            <input
              type="text"
              className="input-wire"
              placeholder='Speak via PTT or type phrase (e.g. "Tell the intern to check logs")'
              value={typedPhrase}
              onChange={(e) => setTypedPhrase(e.target.value)}
            />
            <button type="submit" className="btn-flat">
              <Send size={13} />
              Send Voice Turn
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}