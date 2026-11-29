"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Bell, X } from "lucide-react";
import StatusHeader from "../../components/StatusHeader";
import VoiceController from "../../components/VoiceController";
import ConfirmCard from "../../components/ConfirmCard";
import TaskBoard from "../../components/TaskBoard";
import {
  clearActiveSession,
  confirmDraftSession,
  fetchHealth,
  fetchRoster,
  fetchTasks,
  getActiveUserId,
  patchTask,
  processVoiceTurn,
  subscribeAlerts,
} from "../../lib/api";
import { speakFeedback } from "../../lib/tts";

export default function WorkspacePage() {
  const router = useRouter();
  const [activeUserId, setUserState] = useState("");
  const [ready, setReady] = useState(false);
  const [users, setUsers] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [health, setHealth] = useState(null);
  const [liveMeetingMode, setLiveMeetingMode] = useState(false);
  const [sessionState, setSessionState] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [lastTtsMessage, setLastTtsMessage] = useState("");
  const [errorBanner, setErrorBanner] = useState("");
  const [sttToastDismissed, setSttToastDismissed] = useState(false);
  const [llmToastDismissed, setLlmToastDismissed] = useState(false);
  const [latestCommentEvent, setLatestCommentEvent] = useState(null);

  const loadAll = useCallback(async (uid) => {
    const targetId = uid || getActiveUserId();
    if (!targetId) return;
    try {
      const [hData, rData, tData] = await Promise.all([
        fetchHealth().catch(() => null),
        fetchRoster().catch(() => ({ users: [] })),
        fetchTasks(targetId).catch(() => []),
      ]);
      if (hData) setHealth(hData);
      if (rData?.users) setUsers(rData.users);
      if (Array.isArray(tData)) setTasks(tData);
    } catch (_) {
      // Keep UI responsive during startup
    }
  }, []);

  useEffect(() => {
    const uid = getActiveUserId();
    if (!uid) {
      router.replace("/");
      return;
    }

    setUserState(uid);
    setReady(true);
    loadAll(uid);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const pollInterval = setInterval(() => loadAll(uid), 15000);
    return () => clearInterval(pollInterval);
  }, [loadAll, router]);

  const activeUser = users.find((u) => u.id === activeUserId) || {
    id: activeUserId,
    name:
      (typeof window !== "undefined" && window.sessionStorage.getItem("active_user_name")) ||
      activeUserId,
    role:
      (typeof window !== "undefined" && window.sessionStorage.getItem("active_user_role")) ||
      "worker",
    preferred_lang:
      (typeof window !== "undefined" && window.sessionStorage.getItem("active_user_lang")) ||
      "en",
    avatar_tag: activeUserId ? activeUserId.slice(0, 2).toUpperCase() : "VF",
  };

  const isManager = activeUser.role === "manager";

  useEffect(() => {
    if (!ready) return;
    const unsubscribe = subscribeAlerts((event) => {
      if (!event || !event.type) return;

      if (
        event.type === "task_created" ||
        event.type === "task_updated" ||
        event.type === "task_completed" ||
        event.type === "task_terminated"
      ) {
        const belongsToEmployee = isManager || event.data.assignee_id === activeUserId;
        if (!belongsToEmployee) return;

        setTasks((prev) => {
          const idx = prev.findIndex((t) => t.id === event.data.id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = event.data;
            return next;
          }
          return [event.data, ...prev];
        });
      }

      if (event.type === "comment_created" && event.data) {
        setLatestCommentEvent(event.data);
        setTasks((prev) =>
          prev.map((t) =>
            t.id === event.data.task_id
              ? { ...t, comment_count: (t.comment_count || 0) + 1 }
              : t
          )
        );
      }

      if (event.type === "task_completed" && isManager) {
        const alertItem = {
          id: `${event.data.id}-${Date.now()}`,
          text: `${event.data.assignee_name} completed "${event.data.title_en}"`,
          urgent: true,
        };
        setAlerts((prev) => [alertItem, ...prev]);
      }
    });

    return () => unsubscribe();
  }, [ready, isManager, activeUserId]);

  const handleLogout = () => {
    clearActiveSession();
    router.push("/");
  };

  const handleConfirmDraft = useCallback(
    async (payload) => {
      const prevSession = sessionState;
      const draftSnapshot = prevSession?.draft;
      const extraSnapshot = prevSession?.additional_drafts || [];

      if (payload.action === "cancel") {
        setSessionState((prev) => (prev ? { ...prev, stage: "IDLE", draft: null, additional_drafts: [] } : null));
        try {
          await confirmDraftSession({ session_id: payload.session_id, action: "cancel" });
        } catch (_) {
          // Ignore cancel errors
        }
        return;
      }

      // Optimistically clear confirm card and display task immediately
      const tempId = `temp-${Date.now()}`;
      const optimisticTask = draftSnapshot
        ? {
            id: tempId,
            title_en: payload.title_en || draftSnapshot.title_en,
            title_local: draftSnapshot.title_local || payload.title_en || draftSnapshot.title_en,
            original_text: draftSnapshot.original_text,
            translated_text: draftSnapshot.translated_text,
            source_lang: draftSnapshot.source_lang || "en",
            assignee_id: payload.selected_assignee_id ?? draftSnapshot.assignee_id,
            assignee_name: draftSnapshot.assignee_name || "Unassigned",
            created_by: draftSnapshot.created_by || activeUserId,
            created_by_name: activeUser?.name || "Manager",
            comment_count: 0,
            deadline: payload.deadline || draftSnapshot.deadline,
            deadline_is_default: draftSnapshot.deadline_is_default,
            status: "PENDING",
          }
        : null;

      setSessionState((prev) =>
        prev
          ? {
              ...prev,
              stage: "COMMITTED",
              draft: null,
              additional_drafts: [],
              tts_message:
                extraSnapshot.length > 0
                  ? `${1 + extraSnapshot.length} tasks assigned.`
                  : "Task assigned.",
            }
          : null
      );

      if (optimisticTask) {
        setTasks((prev) => [optimisticTask, ...prev]);
      }

      try {
        const committedTask = await confirmDraftSession(payload);
        const createdList = [committedTask, ...(committedTask.extra_tasks || [])];
        setTasks((prev) => {
          const withoutTemp = prev.filter((t) => t.id !== tempId);
          const existingIds = new Set(withoutTemp.map((t) => t.id));
          const fresh = createdList.filter((t) => !existingIds.has(t.id));
          return [...fresh, ...withoutTemp];
        });
      } catch (err) {
        setTasks((prev) => prev.filter((t) => t.id !== tempId));
        setSessionState(prevSession);
        setErrorBanner(err.message || "Could not save task.");
      }
    },
    [sessionState, activeUserId, activeUser?.name]
  );

  const handleVoiceResult = useCallback(
    (res) => {
      setErrorBanner("");
      setSessionState(res);

      if (res.tts_message) {
        setLastTtsMessage(res.tts_message);
        speakFeedback(res.tts_message, res.detected_lang || "en");
      }

      if (res.stage === "COMMITTED" || !isManager) {
        fetchTasks(activeUserId)
          .then((list) => Array.isArray(list) && setTasks(list))
          .catch(() => {});
      }
    },
    [activeUserId, isManager]
  );

  const handleAudioCaptured = useCallback(
    async (wavBlob) => {
      setErrorBanner("");
      setSessionState((prev) => ({
        ...(prev || {}),
        stage: "TRANSCRIBING",
      }));
      try {
        const res = await processVoiceTurn({
          speakerId: activeUserId,
          audioBlob: wavBlob,
          sessionId: sessionState?.session_id || "",
        });
        handleVoiceResult(res);
      } catch (err) {
        setSessionState((prev) => ({ ...(prev || {}), stage: "IDLE" }));
        setErrorBanner(err.message || "Voice request failed.");
      }
    },
    [activeUserId, sessionState?.session_id, handleVoiceResult]
  );

  const handleTranscriptSubmit = useCallback(
    async (text) => {
      setErrorBanner("");
      setSessionState((prev) => ({
        ...(prev || {}),
        stage: "PARSING",
        transcript: text,
      }));
      try {
        const res = await processVoiceTurn({
          speakerId: activeUserId,
          transcript: text,
          sessionId: sessionState?.session_id || "",
        });
        handleVoiceResult(res);
      } catch (err) {
        setSessionState((prev) => ({ ...(prev || {}), stage: "IDLE" }));
        setErrorBanner(err.message || "Could not process request.");
      }
    },
    [activeUserId, sessionState?.session_id, handleVoiceResult]
  );

  const handleSelectCandidate = (candidate) => {
    if (!sessionState?.draft) return;
    const updatedDraft = {
      ...sessionState.draft,
      assignee_id: candidate.user_id,
      assignee_name: candidate.name,
    };
    setSessionState({
      ...sessionState,
      stage: "CONFIRMING",
      clarification_type: null,
      clarification_prompt: null,
      draft: updatedDraft,
      tts_message: `Assigned to ${candidate.name}. Confirm when ready.`,
    });
  };

  const handleUpdateTask = async (taskId, updates) => {
    const previousTasks = tasks;
    // Optimistically update status/fields immediately in UI
    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, ...updates } : t))
    );
    try {
      const updated = await patchTask(taskId, updates, activeUserId);
      setTasks((prev) => prev.map((t) => (t.id === taskId ? updated : t)));
    } catch (err) {
      setTasks(previousTasks);
      setErrorBanner(err.message || "Action not permitted.");
    }
  };

  if (!ready) return null;

  const showSttToast = health?.stt_status === "key not set" && !sttToastDismissed;
  const showLlmToast = health?.llm_status === "key not set" && !llmToastDismissed;

  return (
    <main className="app-shell">
      <StatusHeader
        activeUser={activeUser}
        isManager={isManager}
        liveMeetingMode={liveMeetingMode}
        onToggleLiveMeeting={() => setLiveMeetingMode((v) => !v)}
        alertCount={alerts.length}
        onClearAlerts={() => setAlerts([])}
        onLogout={handleLogout}
      />

      {/* Corner Popup Notifications for missing API keys */}
      {(showSttToast || showLlmToast) ? (
        <aside className="toast-stack" aria-live="polite">
          {showSttToast ? (
            <div className="toast-card">
              <AlertTriangle size={16} className="toast-icon" />
              <div className="toast-body">
                <div className="toast-title">STT key not set</div>
                <div className="toast-text">
                  Speech API key is not configured in <code>.env</code>. Using local test mode.
                </div>
              </div>
              <button
                type="button"
                className="toast-close"
                aria-label="Dismiss notification"
                onClick={() => setSttToastDismissed(true)}
              >
                <X size={13} />
              </button>
            </div>
          ) : null}

          {showLlmToast ? (
            <div className="toast-card">
              <AlertTriangle size={16} className="toast-icon" />
              <div className="toast-body">
                <div className="toast-title">LLM key not set</div>
                <div className="toast-text">
                  No LLM API key is set in <code>.env</code> (Groq, Gemini, OpenAI, or OpenRouter). Using local test mode.
                </div>
              </div>
              <button
                type="button"
                className="toast-close"
                aria-label="Dismiss notification"
                onClick={() => setLlmToastDismissed(true)}
              >
                <X size={13} />
              </button>
            </div>
          ) : null}
        </aside>
      ) : null}

      {errorBanner ? (
        <div className="alert-box error">
          <span>{errorBanner}</span>
          <button type="button" className="btn-flat btn-sm" onClick={() => setErrorBanner("")}>
            <X size={12} />
          </button>
        </div>
      ) : null}

      {!isManager && sessionState?.tts_message ? (
        <div className="alert-box urgent">
          <span>{sessionState.tts_message}</span>
          <button
            type="button"
            className="btn-flat btn-sm"
            onClick={() => setSessionState(null)}
          >
            <X size={12} />
          </button>
        </div>
      ) : null}

      {isManager &&
        alerts.map((al) => (
          <div key={al.id} className={`alert-box ${al.urgent ? "urgent" : ""}`}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <Bell size={14} />
              {al.text}
            </span>
            <button
              type="button"
              className="btn-flat btn-sm"
              onClick={() => setAlerts((prev) => prev.filter((item) => item.id !== al.id))}
            >
              <X size={12} />
            </button>
          </div>
        ))}

      {isManager ? (
        <ConfirmCard
          sessionState={sessionState}
          users={users}
          onSelectCandidate={handleSelectCandidate}
          onConfirm={handleConfirmDraft}
          onCancel={(sid) => handleConfirmDraft({ session_id: sid, action: "cancel" })}
        />
      ) : null}

      <TaskBoard
        tasks={tasks}
        users={users}
        activeUser={activeUser}
        isManager={isManager}
        sttActive={health?.stt_status === "active"}
        onUpdateTask={handleUpdateTask}
        latestCommentEvent={latestCommentEvent}
        onCommentAdded={(savedComment) => {
          setTasks((prev) =>
            prev.map((t) =>
              t.id === savedComment.task_id
                ? { ...t, comment_count: (t.comment_count || 0) + 1 }
                : t
            )
          );
        }}
      />

      <VoiceController
        isManager={isManager}
        sttActive={health?.stt_status === "active"}
        preferredLang={activeUser.preferred_lang || "en"}
        noisyGuardrail={Boolean(sessionState?.noisy_guardrail_triggered)}
        liveMeetingMode={isManager ? liveMeetingMode : false}
        onAudioCaptured={handleAudioCaptured}
        onTranscriptSubmit={handleTranscriptSubmit}
        lastTtsMessage={lastTtsMessage}
        onReplayTts={() => speakFeedback(lastTtsMessage, sessionState?.detected_lang || "en")}
      />
    </main>
  );
}
