"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, X } from "lucide-react";
import StatusHeader from "../components/StatusHeader";
import VoiceController from "../components/VoiceController";
import ConfirmCard from "../components/ConfirmCard";
import TaskBoard from "../components/TaskBoard";
import SettingsDrawer from "../components/SettingsDrawer";
import {
  confirmDraftSession,
  fetchHealth,
  fetchRoster,
  fetchTasks,
  getActiveUserId,
  patchTask,
  processVoiceTurn,
  setActiveUserId,
  subscribeAlerts,
  updateApiKeys,
} from "../lib/api";
import { speakFeedback } from "../lib/tts";

export default function WorkspacePage() {
  const [activeUserId, setUserState] = useState("manager");
  const [users, setUsers] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [health, setHealth] = useState(null);
  const [liveMeetingMode, setLiveMeetingMode] = useState(false);
  const [simulateNoisyFloor, setSimulateNoisyFloor] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sessionState, setSessionState] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [lastTtsMessage, setLastTtsMessage] = useState("");
  const missingAssigneeTimerRef = useRef(null);

  const loadAll = useCallback(async () => {
    try {
      const [hData, rData, tData] = await Promise.all([
        fetchHealth().catch(() => null),
        fetchRoster().catch(() => ({ users: [] })),
        fetchTasks().catch(() => []),
      ]);
      if (hData) setHealth(hData);
      if (rData?.users) setUsers(rData.users);
      if (Array.isArray(tData)) setTasks(tData);
    } catch (_) {
      // Keep UI responsive during initial container boot
    }
  }, []);

  useEffect(() => {
    const initialUser = getActiveUserId();
    setUserState(initialUser);
    loadAll();

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }

    const pollInterval = setInterval(loadAll, 5000);
    return () => clearInterval(pollInterval);
  }, [loadAll]);

  useEffect(() => {
    const unsubscribe = subscribeAlerts((event) => {
      if (!event || !event.type) return;

      if (event.type === "task_created" || event.type === "task_updated" || event.type === "task_completed") {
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

      if (event.type === "task_completed") {
        const alertItem = {
          id: `${event.data.id}-${Date.now()}`,
          text: `Completed: "${event.data.title_en}" (${event.data.assignee_name})`,
          urgent: true,
        };
        setAlerts((prev) => [alertItem, ...prev]);

        if ("Notification" in window && Notification.permission === "granted") {
          try {
            new Notification("Task Completed", {
              body: alertItem.text,
            });
          } catch (_) {
            // Ignore browser notification errors
          }
        }
      }
    });

    return () => unsubscribe();
  }, []);

  const handleSelectUser = (userId) => {
    setUserState(userId);
    setActiveUserId(userId);
  };

  const handleConfirmDraft = useCallback(async (payload) => {
    if (missingAssigneeTimerRef.current) {
      clearTimeout(missingAssigneeTimerRef.current);
      missingAssigneeTimerRef.current = null;
    }

    try {
      if (payload.action === "cancel") {
        await confirmDraftSession({ session_id: payload.session_id, action: "cancel" });
        setSessionState((prev) => (prev ? { ...prev, stage: "IDLE", draft: null } : null));
        return;
      }

      const committedTask = await confirmDraftSession(payload);
      setSessionState((prev) =>
        prev
          ? {
              ...prev,
              stage: "COMMITTED",
              draft: null,
              tts_message: "Task committed.",
            }
          : null
      );
      setTasks((prev) => {
        const exists = prev.some((t) => t.id === committedTask.id);
        return exists ? prev : [committedTask, ...prev];
      });
    } catch (_) {
      // Ignore if session already expired
    }
  }, []);

  const handleVoiceResult = useCallback(
    (res) => {
      setSessionState(res);

      if (res.tts_message) {
        setLastTtsMessage(res.tts_message);
        speakFeedback(res.tts_message, res.detected_lang || "en");
      }

      if (missingAssigneeTimerRef.current) {
        clearTimeout(missingAssigneeTimerRef.current);
        missingAssigneeTimerRef.current = null;
      }

      // Missing assignee routes to Unassigned after 5 seconds of silence
      if (
        res.stage === "CLARIFYING" &&
        res.clarification_type === "missing_assignee" &&
        res.draft
      ) {
        missingAssigneeTimerRef.current = setTimeout(() => {
          handleConfirmDraft({
            session_id: res.session_id,
            selected_assignee_id: null,
            title_en: res.draft.title_en,
            deadline: res.draft.deadline,
            deadline_is_default: res.draft.deadline_is_default,
            action: "confirm",
          });
        }, 5000);
      }

      if (res.stage === "COMMITTED") {
        fetchTasks().then((list) => Array.isArray(list) && setTasks(list)).catch(() => {});
      }
    },
    [handleConfirmDraft]
  );

  const handleAudioCaptured = useCallback(
    async (wavBlob) => {
      setSessionState((prev) => ({
        ...(prev || {}),
        stage: "TRANSCRIBING",
      }));
      const res = await processVoiceTurn({
        speakerId: activeUserId,
        audioBlob: wavBlob,
        simulateNoisyFloor,
        sessionId: sessionState?.session_id || "",
      });
      handleVoiceResult(res);
    },
    [activeUserId, simulateNoisyFloor, sessionState?.session_id, handleVoiceResult]
  );

  const handleTranscriptSubmit = useCallback(
    async (text) => {
      setSessionState((prev) => ({
        ...(prev || {}),
        stage: "PARSING",
      }));
      const res = await processVoiceTurn({
        speakerId: activeUserId,
        transcript: text,
        simulateNoisyFloor,
        sessionId: sessionState?.session_id || "",
      });
      handleVoiceResult(res);
    },
    [activeUserId, simulateNoisyFloor, sessionState?.session_id, handleVoiceResult]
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
      tts_message: `Assigned to ${candidate.name}. Confirm?`,
    });
  };

  const handleUpdateTask = async (taskId, updates) => {
    const updated = await patchTask(taskId, updates);
    setTasks((prev) => prev.map((t) => (t.id === taskId ? updated : t)));
  };

  const handleSaveKeys = async (keys) => {
    const status = await updateApiKeys(keys);
    setHealth((prev) => ({ ...(prev || {}), ...status, fallback_banner: status.banner_text }));
  };

  const activeUser = users.find((u) => u.id === activeUserId) || {
    id: activeUserId,
    name: activeUserId,
    preferred_lang: activeUserId === "rahul" ? "hi" : activeUserId === "alex_r" ? "es" : "en",
  };

  return (
    <main className="app-shell">
      <StatusHeader
        activeUserId={activeUserId}
        users={users}
        onSelectUser={handleSelectUser}
        health={health}
        liveMeetingMode={liveMeetingMode}
        onToggleLiveMeeting={() => setLiveMeetingMode((v) => !v)}
        onOpenSettings={() => setSettingsOpen(true)}
        alertCount={alerts.length}
        onClearAlerts={() => setAlerts([])}
      />

      {alerts.map((al) => (
        <div key={al.id} className={`alert-box ${al.urgent ? "urgent" : ""}`}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
            <Bell size={14} />
            {al.text}
          </span>
          <button
            type="button"
            className="btn-flat"
            onClick={() => setAlerts((prev) => prev.filter((item) => item.id !== al.id))}
          >
            <X size={12} />
          </button>
        </div>
      ))}

      <ConfirmCard
        sessionState={sessionState}
        onSelectCandidate={handleSelectCandidate}
        onConfirm={handleConfirmDraft}
        onCancel={(sid) => handleConfirmDraft({ session_id: sid, action: "cancel" })}
      />

      <TaskBoard
        tasks={tasks}
        activeUser={activeUser}
        onUpdateTask={handleUpdateTask}
      />

      <VoiceController
        stage={sessionState?.stage || "IDLE"}
        noisyGuardrail={Boolean(sessionState?.noisy_guardrail_triggered)}
        liveMeetingMode={liveMeetingMode}
        simulateNoisyFloor={simulateNoisyFloor}
        onToggleNoisyFloor={setSimulateNoisyFloor}
        onAudioCaptured={handleAudioCaptured}
        onTranscriptSubmit={handleTranscriptSubmit}
        lastTtsMessage={lastTtsMessage}
        onReplayTts={() => speakFeedback(lastTtsMessage, sessionState?.detected_lang || "en")}
      />

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaveKeys={handleSaveKeys}
        statusInfo={health}
      />
    </main>
  );
}