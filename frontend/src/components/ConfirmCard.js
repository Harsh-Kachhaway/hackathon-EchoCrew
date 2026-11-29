"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Clock, Edit3, Loader2, UserCheck, X } from "lucide-react";

export default function ConfirmCard({
  sessionState,
  users = [],
  onSelectCandidate,
  onConfirm,
  onCancel,
}) {
  const [secondsLeft, setSecondsLeft] = useState(10);
  const [editingField, setEditingField] = useState(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [assigneeDraft, setAssigneeDraft] = useState("");
  const [assigneeNameDraft, setAssigneeNameDraft] = useState("");
  const [deadlineDraft, setDeadlineDraft] = useState("");
  const autoCommittedRef = useRef(false);

  const draft = sessionState?.draft;
  const additionalDrafts = sessionState?.additional_drafts || [];
  const stage = sessionState?.stage;
  const candidates = sessionState?.candidates || [];

  useEffect(() => {
    if (!draft) return;
    setTitleDraft(draft.title_en || "");
    setAssigneeDraft(draft.assignee_id || "");
    setAssigneeNameDraft(draft.assignee_name || "Unassigned");
    setDeadlineDraft(draft.deadline || "");
    setEditingField(null);
    autoCommittedRef.current = false;
  }, [draft, sessionState?.session_id]);

  // Reset 10-second countdown whenever entering CONFIRMING stage
  useEffect(() => {
    if (stage === "CONFIRMING" && draft) {
      setSecondsLeft(sessionState?.auto_commit_seconds || 10);
      autoCommittedRef.current = false;
    }
  }, [stage, sessionState?.session_id, sessionState?.auto_commit_seconds, draft]);

  // Tick 10s countdown; pause while inline editing; auto-assign when reaching 0
  useEffect(() => {
    if (stage !== "CONFIRMING" || !draft || editingField !== null) return;

    if (secondsLeft <= 0) {
      if (!autoCommittedRef.current) {
        autoCommittedRef.current = true;
        onConfirm({
          session_id: sessionState.session_id,
          selected_assignee_id: assigneeDraft || null,
          title_en: titleDraft || draft.title_en,
          deadline: deadlineDraft || draft.deadline,
          deadline_is_default:
            deadlineDraft && deadlineDraft !== draft.deadline
              ? false
              : draft.deadline_is_default,
          action: "confirm",
        });
      }
      return;
    }

    const timer = setTimeout(() => {
      setSecondsLeft((prev) => prev - 1);
    }, 1000);

    return () => clearTimeout(timer);
  }, [
    stage,
    draft,
    editingField,
    secondsLeft,
    sessionState?.session_id,
    assigneeDraft,
    titleDraft,
    deadlineDraft,
    onConfirm,
  ]);

  if (
    !sessionState ||
    (stage !== "PARSING" &&
      stage !== "TRANSCRIBING" &&
      stage !== "CLARIFYING" &&
      stage !== "CONFIRMING" &&
      !sessionState.noisy_guardrail_triggered)
  ) {
    return null;
  }

  if (stage === "PARSING" || stage === "TRANSCRIBING") {
    return (
      <section className="panel" aria-live="polite">
        <div className="panel-title">
          <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
            <Loader2 size={15} className="spin-icon" />
            {stage === "TRANSCRIBING"
              ? "Listening & transcribing voice..."
              : "Preparing & translating assignment..."}
          </span>
        </div>
        {sessionState.transcript ? (
          <div style={{ fontSize: "14px", color: "#0f172a", marginBottom: "6px" }}>
            You said: <strong>&ldquo;{sessionState.transcript}&rdquo;</strong>
          </div>
        ) : null}
        <div style={{ fontSize: "13px", color: "#64748b" }}>
          Dividing tasks and translating into each employee&apos;s preferred language before assigning...
        </div>
      </section>
    );
  }

  const activeWorkers = users.filter((u) => u.status === "active");

  return (
    <section className="panel" aria-live="polite">
      <div className="panel-title">
        <span>
          {stage === "CLARIFYING"
            ? sessionState.clarification_prompt || "Select Team Member"
            : stage === "CONFIRMING"
            ? "Review & Auto-Assign Task"
            : "Voice Notice"}
        </span>
        {stage === "CONFIRMING" ? (
          <span className="pill-badge amber">
            <Clock size={12} />
            {editingField
              ? "Timer paused while editing"
              : `Auto-assigning in ${secondsLeft}s`}
          </span>
        ) : null}
      </div>

      {sessionState.transcript ? (
        <div style={{ fontSize: "13.5px", color: "#475569", marginBottom: "10px" }}>
          Heard: <strong>&ldquo;{sessionState.transcript}&rdquo;</strong>
        </div>
      ) : null}

      {sessionState.tts_message ? (
        <div className="alert-box urgent">
          <span>{sessionState.tts_message}</span>
        </div>
      ) : null}

      {stage === "CLARIFYING" &&
      sessionState.clarification_type === "name_collision" &&
      candidates.length > 0 ? (
        <div style={{ marginBottom: "12px" }}>
          <div style={{ fontSize: "13px", fontWeight: 600, marginBottom: "8px" }}>
            {sessionState.clarification_prompt || "Which team member did you mean?"}
          </div>
          <div className="collision-grid">
            {candidates.map((cand) => (
              <button
                key={cand.user_id}
                type="button"
                className="collision-card"
                onClick={() => onSelectCandidate(cand)}
              >
                <strong>{cand.name}</strong>
                <span style={{ fontSize: "12px", color: "#64748b" }}>
                  {cand.role === "worker" ? "Employee" : "Manager"} ·{" "}
                  {cand.preferred_lang.toUpperCase()}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {stage === "CLARIFYING" &&
      sessionState.clarification_type === "missing_assignee" &&
      activeWorkers.length > 0 ? (
        <div style={{ marginBottom: "12px" }}>
          <div style={{ fontSize: "13px", fontWeight: 600, marginBottom: "8px" }}>
            Who should own this task? Pick a person below or save as Unassigned:
          </div>
          <div className="collision-grid">
            {activeWorkers.map((u) => (
              <button
                key={u.id}
                type="button"
                className="collision-card"
                onClick={() =>
                  onSelectCandidate({
                    user_id: u.id,
                    name: u.name,
                    role: u.role,
                    preferred_lang: u.preferred_lang,
                    matched_alias: u.name,
                    score: 1.0,
                  })
                }
              >
                <strong style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  <UserCheck size={14} />
                  {u.name}
                </strong>
                <span style={{ fontSize: "12px", color: "#64748b" }}>
                  {u.role === "worker" ? "Employee" : "Manager"} · {u.preferred_lang.toUpperCase()}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {draft ? (
        <div>
          <div className="chip-row">
            <div className="chip">
              <span>Assigned to:</span>
              {editingField === "assignee" ? (
                <select
                  value={assigneeDraft}
                  onChange={(e) => {
                    const id = e.target.value;
                    setAssigneeDraft(id);
                    const found = activeWorkers.find((u) => u.id === id);
                    setAssigneeNameDraft(found ? found.name : "Unassigned");
                    setEditingField(null);
                  }}
                  onBlur={() => setEditingField(null)}
                  autoFocus
                >
                  <option value="">Unassigned</option>
                  {activeWorkers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingField("assignee")}
                  style={{ border: "none", background: "transparent", fontWeight: 700 }}
                >
                  {assigneeNameDraft || draft.assignee_name || "Unassigned"}{" "}
                  <Edit3 size={11} style={{ display: "inline" }} />
                </button>
              )}
            </div>

            <div className="chip">
              <span>Task:</span>
              {editingField === "title" ? (
                <input
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => setEditingField(null)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") setEditingField(null);
                  }}
                  autoFocus
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingField("title")}
                  style={{ border: "none", background: "transparent", fontWeight: 700 }}
                >
                  {titleDraft} <Edit3 size={11} style={{ display: "inline" }} />
                </button>
              )}
            </div>

            <div className={`chip ${draft.deadline_is_default ? "default-deadline" : ""}`}>
              <span>Due:</span>
              {editingField === "deadline" ? (
                <input
                  type="text"
                  value={deadlineDraft}
                  onChange={(e) => setDeadlineDraft(e.target.value)}
                  onBlur={() => setEditingField(null)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") setEditingField(null);
                  }}
                  autoFocus
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingField("deadline")}
                  style={{ border: "none", background: "transparent", fontWeight: 700 }}
                >
                  {deadlineDraft} <Edit3 size={11} style={{ display: "inline" }} />
                </button>
              )}
            </div>
          </div>

          {draft.title_local && draft.title_local !== draft.title_en ? (
            <div style={{ fontSize: "12.5px", color: "#4f46e5", marginBottom: "8px" }}>
              Employee preview: <strong>{draft.title_local}</strong>
            </div>
          ) : null}

          <div style={{ display: "flex", gap: "10px", marginTop: "12px" }}>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                autoCommittedRef.current = true;
                onConfirm({
                  session_id: sessionState.session_id,
                  selected_assignee_id: assigneeDraft || null,
                  title_en: titleDraft || draft.title_en,
                  deadline: deadlineDraft || draft.deadline,
                  deadline_is_default:
                    deadlineDraft && deadlineDraft !== draft.deadline
                      ? false
                      : draft.deadline_is_default,
                  action: "confirm",
                });
              }}
            >
              <Check size={14} />
              {additionalDrafts.length > 0
                ? `Assign All Now (${1 + additionalDrafts.length})`
                : "Assign Now"}
            </button>

            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                autoCommittedRef.current = true;
                onCancel(sessionState.session_id);
              }}
            >
              <X size={14} />
              Cancel
            </button>
          </div>

          {additionalDrafts.length > 0 ? (
            <div style={{ marginTop: "12px", paddingTop: "10px", borderTop: "1px dashed #cbd5e1" }}>
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#475569", marginBottom: "6px" }}>
                Also included ({additionalDrafts.length} more divided task{additionalDrafts.length > 1 ? "s" : ""}):
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                {additionalDrafts.map((ex, idx) => (
                  <div key={idx} className="chip" style={{ justifyContent: "space-between", width: "100%", borderRadius: "10px" }}>
                    <span>
                      <strong>{ex.title_en}</strong>
                      {ex.title_local && ex.title_local !== ex.title_en ? ` (${ex.title_local})` : ""} → {ex.assignee_name || "Unassigned"}
                    </span>
                    <span style={{ fontSize: "11.5px", color: "#64748b" }}>Due: {ex.deadline}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
