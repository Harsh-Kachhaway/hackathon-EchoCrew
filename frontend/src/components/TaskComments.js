"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Send } from "lucide-react";
import { fetchTaskComments, postTaskComment } from "../lib/api";
import { VoiceRecorderSession, startBrowserSpeech } from "../lib/audio";

export default function TaskComments({
  taskId,
  activeUser,
  sttActive = false,
  incomingComment = null,
  onCommentAdded,
  onMicAttempt,
}) {
  const [comments, setComments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const recorderRef = useRef(null);
  const speechRecRef = useRef(null);

  const loadComments = useCallback(async () => {
    try {
      const list = await fetchTaskComments(taskId, activeUser.id);
      if (Array.isArray(list)) setComments(list);
    } catch (err) {
      setErrorMsg(err.message || "Unable to load comments");
    } finally {
      setLoading(false);
    }
  }, [taskId, activeUser.id]);

  useEffect(() => {
    loadComments();
  }, [loadComments]);

  useEffect(() => {
    if (!incomingComment || incomingComment.task_id !== taskId) return;
    setComments((prev) => {
      if (prev.some((c) => c.id === incomingComment.id)) return prev;
      return [...prev, incomingComment];
    });
  }, [incomingComment, taskId]);

  const sendTextComment = useCallback(
    async (msgText) => {
      const trimmed = (msgText || "").trim();
      if (!trimmed) return;

      const tempId = `temp-cmt-${Date.now()}`;
      const optimistic = {
        id: tempId,
        task_id: taskId,
        user_id: activeUser.id,
        user_name: activeUser.name,
        user_role: activeUser.role || "worker",
        message: trimmed,
        translated_text: "",
        source_lang: activeUser.preferred_lang || "en",
        target_lang: "",
        created_at: new Date().toISOString(),
        optimistic: true,
      };

      // Optimistic immediate display
      setComments((prev) => [...prev, optimistic]);
      setText("");
      setSending(true);
      setErrorMsg("");

      try {
        const saved = await postTaskComment({
          taskId,
          userId: activeUser.id,
          message: trimmed,
          languageHint: activeUser.preferred_lang || "en",
        });
        setComments((prev) => {
          const withoutTemp = prev.filter((c) => c.id !== tempId);
          return withoutTemp.some((c) => c.id === saved.id)
            ? withoutTemp
            : [...withoutTemp, saved];
        });
        if (onCommentAdded) onCommentAdded(saved);
      } catch (err) {
        setComments((prev) => prev.filter((c) => c.id !== tempId));
        setText(trimmed);
        setErrorMsg(err.message || "Could not send comment.");
      } finally {
        setSending(false);
      }
    },
    [taskId, activeUser.id, activeUser.name, activeUser.role, activeUser.preferred_lang, onCommentAdded]
  );

  const sendAudioComment = useCallback(
    async (wavBlob) => {
      if (!wavBlob) return;
      setSending(true);
      setErrorMsg("");
      try {
        const saved = await postTaskComment({
          taskId,
          userId: activeUser.id,
          audioBlob: wavBlob,
          languageHint: activeUser.preferred_lang || "en",
        });
        setComments((prev) => (prev.some((c) => c.id === saved.id) ? prev : [...prev, saved]));
        if (onCommentAdded) onCommentAdded(saved);
      } catch (err) {
        setErrorMsg(err.message || "Could not transcribe voice comment.");
      } finally {
        setSending(false);
      }
    },
    [taskId, activeUser.id, activeUser.preferred_lang, onCommentAdded]
  );

  useEffect(() => {
    const rec = new VoiceRecorderSession({});
    recorderRef.current = rec;
    return () => {
      rec.stop();
      try {
        speechRecRef.current?.stop();
      } catch (_) {
        // Ignore cleanup errors
      }
    };
  }, []);

  const handleToggleMic = async () => {
    setErrorMsg("");
    if (recording) {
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
      await sendAudioComment(blob);
      return;
    }

    if (onMicAttempt) onMicAttempt();

    if (!sttActive) {
      setRecording(true);
      const rec = startBrowserSpeech({
        lang: activeUser.preferred_lang || "en",
        onResult: (spoken) => {
          setRecording(false);
          sendTextComment(spoken);
        },
        onError: (msg) => {
          setRecording(false);
          setErrorMsg(msg);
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
      setErrorMsg(err.message || "Microphone unavailable — type your comment instead.");
    }
  };

  const handleSubmitText = async (e) => {
    e.preventDefault();
    if (sending) return;
    await sendTextComment(text);
  };

  return (
    <div className="comment-box">
      <div className="comment-thread">
        {loading ? (
          <div className="comment-empty">Loading conversation...</div>
        ) : comments.length === 0 ? (
          <div className="comment-empty">No messages yet. Start a conversation about this task.</div>
        ) : (
          comments.map((c) => {
            const isSelf = c.user_id === activeUser.id;
            const roleLabel = c.user_role === "manager" ? "Manager" : "Employee";
            const timeLabel = c.created_at
              ? new Date(c.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
              : "";

            const hasTranslation =
              c.translated_text &&
              c.translated_text.trim().toLowerCase() !== (c.message || "").trim().toLowerCase();

            // Receiver sees translated text prominently; sender sees original message prominently
            const primaryText = isSelf ? c.message : c.translated_text || c.message;

            return (
              <div key={c.id} className={`comment-row ${isSelf ? "self" : "other"}`}>
                <div className={`comment-bubble ${isSelf ? "self" : "other"}`}>
                  <div className="comment-meta">
                    <strong>{isSelf ? "You" : c.user_name}</strong> · {roleLabel}
                    {timeLabel ? ` · ${timeLabel}` : ""}
                  </div>
                  <div className="comment-text">{primaryText}</div>
                  {hasTranslation ? (
                    <div
                      style={{
                        fontSize: "11px",
                        opacity: 0.78,
                        marginTop: "4px",
                        borderTop: isSelf
                          ? "1px solid rgba(255,255,255,0.22)"
                          : "1px solid #e2e8f0",
                        paddingTop: "3px",
                      }}
                    >
                      {isSelf
                        ? `Translated (${(c.target_lang || "").toUpperCase()}): ${c.translated_text}`
                        : `Original: "${c.message}"`}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </div>

      {errorMsg ? (
        <div className="mic-error-banner" style={{ marginBottom: "8px" }}>
          {errorMsg}
        </div>
      ) : null}

      <form onSubmit={handleSubmitText} className="comment-form">
        <button
          type="button"
          className={`comment-mic-btn ${recording ? "recording" : ""}`}
          onClick={handleToggleMic}
          disabled={sending}
          title={recording ? "Tap to stop & send voice message" : "Tap to speak a comment"}
          aria-label="Record voice comment"
        >
          {recording ? <Mic size={15} /> : <MicOff size={15} />}
        </button>

        <input
          type="text"
          className="input-modern"
          placeholder={
            recording ? "Listening... speak now" : "Write or speak a message..."
          }
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={sending || recording}
        />

        <button
          type="submit"
          className="btn-primary btn-sm"
          disabled={sending || recording || !text.trim()}
        >
          <Send size={13} />
          Send
        </button>
      </form>
    </div>
  );
}
