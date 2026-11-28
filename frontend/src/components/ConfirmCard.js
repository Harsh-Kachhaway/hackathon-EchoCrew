"use client";

import { useEffect, useState } from "react";
import { Check, Edit3, X } from "lucide-react";

export default function ConfirmCard({
  sessionState,
  onSelectCandidate,
  onConfirm,
  onCancel,
}) {
  const [secondsLeft, setSecondsLeft] = useState(4);
  const [editingField, setEditingField] = useState(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [assigneeDraft, setAssigneeDraft] = useState("");
  const [deadlineDraft, setDeadlineDraft] = useState("");

  const draft = sessionState?.draft;
  const stage = sessionState?.stage;
  const candidates = sessionState?.candidates || [];

  useEffect(() => {
    if (!draft) return;
    setTitleDraft(draft.title_en || "");
    setAssigneeDraft(draft.assignee_id || "");
    setDeadlineDraft(draft.deadline || "");
    setEditingField(null);
  }, [draft, sessionState?.session_id]);

  useEffect(() => {
    if (stage !== "CONFIRMING" || !draft) return;
    setSecondsLeft(sessionState?.auto_commit_seconds || 4);

    const interval = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          onConfirm({
            session_id: sessionState.session_id,
            selected_assignee_id: assigneeDraft || draft.assignee_id,
            title_en: titleDraft || draft.title_en,
            deadline: deadlineDraft || draft.deadline,
            deadline_is_default:
              deadlineDraft && deadlineDraft !== draft.deadline
                ? false
                : draft.deadline_is_default,
            action: "confirm",
          });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [stage, sessionState?.session_id, draft, assigneeDraft, titleDraft, deadlineDraft, onConfirm]);

  if (!sessionState || (stage !== "CLARIFYING" && stage !== "CONFIRMING" && !sessionState.noisy_guardrail_triggered)) {
    return null;
  }

  return (
    <section className="panel" aria-live="polite">
      <div className="panel-title">
        <span>
          {stage === "CLARIFYING"
            ? `Clarification Needed — ${sessionState.clarification_prompt || "Disambiguate"}`
            : stage === "CONFIRMING"
            ? `Confirm Task (Auto-commit in ${secondsLeft}s)`
            : "Voice Guardrail Notice"}
        </span>
        {stage === "CONFIRMING" ? <span className="badge yellow">{secondsLeft}s</span> : null}
      </div>

      {sessionState.transcript ? (
        <div style={{ fontSize: "12px", color: "#555555", marginBottom: "8px" }}>
          Transcript: <strong>"{sessionState.transcript}"</strong> (confidence: {sessionState.confidence})
        </div>
      ) : null}

      {sessionState.tts_message ? (
        <div className="alert-box urgent">
          <span>{sessionState.tts_message}</span>
        </div>
      ) : null}

      {stage === "CLARIFYING" && sessionState.clarification_type === "name_collision" && candidates.length > 0 ? (
        <div>
          <div style={{ fontSize: "12px", marginBottom: "6px" }}>
            {sessionState.clarification_prompt || "Which match?"}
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
                <span style={{ fontSize: "11px" }}>
                  Role: {cand.role} | Lang: {cand.preferred_lang}
                </span>
                <span style={{ fontSize: "11px" }}>
                  Alias: "{cand.matched_alias}" | Score: {cand.score}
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
              <span>Assignee:</span>
              {editingField === "assignee" ? (
                <input
                  type="text"
                  value={assigneeDraft}
                  onChange={(e) => setAssigneeDraft(e.target.value)}
                  onBlur={() => setEditingField(null)}
                  autoFocus
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingField("assignee")}
                  style={{ border: "none", background: "transparent", fontWeight: 700 }}
                >
                  {draft.assignee_name || assigneeDraft || "Unassigned"} <Edit3 size={11} style={{ display: "inline" }} />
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
              <span>Deadline:</span>
              {editingField === "deadline" ? (
                <input
                  type="text"
                  value={deadlineDraft}
                  onChange={(e) => setDeadlineDraft(e.target.value)}
                  onBlur={() => setEditingField(null)}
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

          <div style={{ display: "flex", gap: "8px", marginTop: "10px" }}>
            <button
              type="button"
              className="btn-flat active"
              onClick={() =>
                onConfirm({
                  session_id: sessionState.session_id,
                  selected_assignee_id: assigneeDraft || draft.assignee_id,
                  title_en: titleDraft || draft.title_en,
                  deadline: deadlineDraft || draft.deadline,
                  deadline_is_default:
                    deadlineDraft && deadlineDraft !== draft.deadline
                      ? false
                      : draft.deadline_is_default,
                  action: "confirm",
                })
              }
            >
              <Check size={14} />
              Confirm Now
            </button>

            <button
              type="button"
              className="btn-flat"
              onClick={() => onCancel(sessionState.session_id)}
            >
              <X size={14} />
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}