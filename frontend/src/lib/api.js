// Typed-style JS API client, WebSocket alert subscription, and per-tab user session helper

const BACKEND_BASE =
  typeof window !== "undefined" && process.env.NEXT_PUBLIC_API_URL
    ? process.env.NEXT_PUBLIC_API_URL
    : "http://localhost:8000";

export function getActiveUserId() {
  if (typeof window === "undefined") return "manager";
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get("user");
  if (fromQuery) {
    window.sessionStorage.setItem("active_user_id", fromQuery);
    return fromQuery;
  }
  const fromTab = window.sessionStorage.getItem("active_user_id");
  return fromTab || "manager";
}

export function setActiveUserId(userId) {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem("active_user_id", userId);
  const url = new URL(window.location.href);
  url.searchParams.set("user", userId);
  window.history.replaceState({}, "", url.toString());
}

export async function fetchHealth() {
  const res = await fetch(`${BACKEND_BASE}/api/health`, { cache: "no-store" });
  if (!res.ok) throw new Error("Health check failed");
  return res.json();
}

export async function updateApiKeys({ openai_api_key = "", gemini_api_key = "" }) {
  const res = await fetch(`${BACKEND_BASE}/api/settings/keys`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ openai_api_key, gemini_api_key }),
  });
  if (!res.ok) throw new Error("Failed to save keys");
  return res.json();
}

export async function fetchTasks() {
  const res = await fetch(`${BACKEND_BASE}/api/tasks`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch tasks");
  return res.json();
}

export async function processVoiceTurn({
  speakerId,
  transcript = "",
  audioBlob = null,
  languageHint = "",
  simulateNoisyFloor = false,
  sessionId = "",
}) {
  const formData = new FormData();
  formData.append("speaker_id", speakerId || "manager");
  if (transcript) formData.append("transcript", transcript);
  if (languageHint) formData.append("language_hint", languageHint);
  formData.append("simulate_noisy_floor", String(Boolean(simulateNoisyFloor)));
  if (sessionId) formData.append("session_id", sessionId);
  if (audioBlob) {
    formData.append("audio", audioBlob, "capture.wav");
  }

  const res = await fetch(`${BACKEND_BASE}/api/voice/process`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) throw new Error("Voice processing failed");
  return res.json();
}

export async function confirmDraftSession(payload) {
  const res = await fetch(`${BACKEND_BASE}/api/tasks/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to confirm task draft");
  return res.json();
}

export async function patchTask(taskId, updates) {
  const res = await fetch(`${BACKEND_BASE}/api/tasks/${taskId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  if (!res.ok) throw new Error("Failed to update task");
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