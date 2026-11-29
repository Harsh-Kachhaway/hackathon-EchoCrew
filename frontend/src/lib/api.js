// API client, WebSocket alert subscription, and per-tab login session helpers

const BACKEND_BASE =
  typeof window !== "undefined" && process.env.NEXT_PUBLIC_API_URL
    ? process.env.NEXT_PUBLIC_API_URL
    : "http://localhost:8000";

export function getActiveUserId() {
  if (typeof window === "undefined") return "";
  return window.sessionStorage.getItem("active_user_id") || "";
}

export function getActiveUserRole() {
  if (typeof window === "undefined") return "";
  return window.sessionStorage.getItem("active_user_role") || "";
}

export function setActiveSession(user) {
  if (typeof window === "undefined" || !user) return;
  window.sessionStorage.setItem("active_user_id", user.id);
  window.sessionStorage.setItem("active_user_role", user.role);
  window.sessionStorage.setItem("active_user_name", user.name);
  window.sessionStorage.setItem("active_user_lang", user.preferred_lang || "en");
}

export function clearActiveSession() {
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem("active_user_id");
  window.sessionStorage.removeItem("active_user_role");
  window.sessionStorage.removeItem("active_user_name");
  window.sessionStorage.removeItem("active_user_lang");
}

export async function fetchDemoAccounts() {
  const res = await fetch(`${BACKEND_BASE}/api/auth/demo-accounts`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch demo accounts");
  return res.json();
}

export async function loginUser({ username, password, role = null }) {
  const res = await fetch(`${BACKEND_BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password, role }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Invalid username or password");
  }
  return res.json();
}

export async function fetchHealth() {
  const res = await fetch(`${BACKEND_BASE}/api/health`, { cache: "no-store" });
  if (!res.ok) throw new Error("Health check failed");
  return res.json();
}

export async function fetchTasks(userId = "") {
  const qs = userId ? `?user_id=${encodeURIComponent(userId)}` : "";
  const res = await fetch(`${BACKEND_BASE}/api/tasks${qs}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch tasks");
  return res.json();
}

export async function processVoiceTurn({
  speakerId,
  transcript = "",
  audioBlob = null,
  languageHint = "",
  sessionId = "",
}) {
  const formData = new FormData();
  formData.append("speaker_id", speakerId || "manager");
  if (transcript) formData.append("transcript", transcript);
  if (languageHint) formData.append("language_hint", languageHint);
  if (sessionId) formData.append("session_id", sessionId);
  if (audioBlob) {
    formData.append("audio", audioBlob, "capture.wav");
  }

  const res = await fetch(`${BACKEND_BASE}/api/voice/process`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Could not process your request");
  }
  return res.json();
}

export async function confirmDraftSession(payload) {
  const res = await fetch(`${BACKEND_BASE}/api/tasks/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to save task");
  }
  return res.json();
}

export async function patchTask(taskId, updates, userId = "") {
  const qs = userId ? `?user_id=${encodeURIComponent(userId)}` : "";
  const res = await fetch(`${BACKEND_BASE}/api/tasks/${taskId}${qs}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to update task");
  }
  return res.json();
}

export async function fetchTaskComments(taskId, userId = "") {
  const qs = userId ? `?user_id=${encodeURIComponent(userId)}` : "";
  const res = await fetch(`${BACKEND_BASE}/api/tasks/${taskId}/comments${qs}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to load comments");
  }
  return res.json();
}

export async function postTaskComment({
  taskId,
  userId,
  message = "",
  audioBlob = null,
  languageHint = "",
}) {
  const formData = new FormData();
  formData.append("user_id", userId);
  if (message) formData.append("message", message);
  if (languageHint) formData.append("language_hint", languageHint);
  if (audioBlob) {
    formData.append("audio", audioBlob, "comment.wav");
  }

  const res = await fetch(`${BACKEND_BASE}/api/tasks/${taskId}/comments`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Could not send comment");
  }
  return res.json();
}

export async function fetchRoster() {
  const res = await fetch(`${BACKEND_BASE}/api/roster`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch roster");
  return res.json();
}

export async function addUserAlias(userId, alias) {
  const res = await fetch(`${BACKEND_BASE}/api/roster/aliases`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_id: userId, alias }),
  });
  if (!res.ok) throw new Error("Failed to add alias");
  return res.json();
}

export async function createInviteCode(createdBy = "manager", role = "worker") {
  const res = await fetch(`${BACKEND_BASE}/api/roster/invites`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ created_by: createdBy, role }),
  });
  if (!res.ok) throw new Error("Failed to create invite");
  return res.json();
}

export async function claimInviteCode({ code, name, preferred_lang = "hi" }) {
  const res = await fetch(`${BACKEND_BASE}/api/roster/invites/claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, name, preferred_lang }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to claim invite");
  }
  return res.json();
}

export async function approvePendingUser(userId) {
  const res = await fetch(`${BACKEND_BASE}/api/roster/users/${userId}/approve`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("Failed to approve user");
  return res.json();
}

export function subscribeAlerts(onMessage) {
  if (typeof window === "undefined") return () => {};
  const wsUrl = BACKEND_BASE.replace(/^http/, "ws") + "/ws/alerts";
  let socket = null;
  let closedByClient = false;
  let reconnectTimer = null;

  const connect = () => {
    try {
      socket = new WebSocket(wsUrl);
      socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data);
          onMessage(parsed);
        } catch (_) {
          // Ignore malformed frame
        }
      };
      socket.onclose = () => {
        if (!closedByClient) {
          reconnectTimer = setTimeout(connect, 2000);
        }
      };
    } catch (_) {
      if (!closedByClient) {
        reconnectTimer = setTimeout(connect, 2000);
      }
    }
  };

  connect();

  return () => {
    closedByClient = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (socket) socket.close();
  };
}
