"use client";

import { useState } from "react";
import { CheckCircle2, Clock, Edit3 } from "lucide-react";

export default function TaskBoard({
  tasks = [],
  activeUser,
  onUpdateTask,
}) {
  const [editingTaskId, setEditingTaskId] = useState(null);
  const [editField, setEditField] = useState(null);
  const [editValue, setEditValue] = useState("");

  const userLang = activeUser?.preferred_lang || "en";

  const startEdit = (task, field) => {
    setEditingTaskId(task.id);
    setEditField(field);
    if (field === "title") {
      setEditValue(userLang === "en" ? task.title_en : task.title_local || task.title_en);
    } else if (field === "deadline") {
      setEditValue(task.deadline);
    } else if (field === "assignee") {
      setEditValue(task.assignee_id || "");
    }
  };

  const commitEdit = async (task) => {
    const val = editValue.trim();
    setEditingTaskId(null);
    setEditField(null);
    if (!val) return;

    if (editField === "title") {
      if (userLang === "en") {
        await onUpdateTask(task.id, { title_en: val });
      } else {
        await onUpdateTask(task.id, { title_local: val });
      }
    } else if (editField === "deadline") {
      await onUpdateTask(task.id, { deadline: val, deadline_is_default: false });
    } else if (editField === "assignee") {
      await onUpdateTask(task.id, { assignee_id: val });
    }
  };

  const toggleCompleted = async (task) => {
    const nextStatus = task.status === "COMPLETED" ? "PENDING" : "COMPLETED";
    await onUpdateTask(task.id, { status: nextStatus });
  };

  return (
    <section className="panel">
      <div className="panel-title">
        <span>Tasks ({tasks.length}) — Viewing as {userLang.toUpperCase()}</span>
        <span style={{ fontSize: "11px", fontWeight: 400 }}>
          Tap any chip to edit inline
        </span>
      </div>

      {tasks.length === 0 ? (
        <div style={{ fontSize: "13px", color: "#555555" }}>No tasks yet. Use Push-to-Talk to create one.</div>
      ) : (
        tasks.map((task) => {
          const isEditingThis = editingTaskId === task.id;
          const displayTitle =
            userLang === "en" ? task.title_en : task.title_local || task.title_en;

          return (
            <div
              key={task.id}
              className={`task-card ${task.status === "COMPLETED" ? "completed" : ""}`}
            >
              <div className="task-top">
                <div>
                  {isEditingThis && editField === "title" ? (
                    <input
                      type="text"
                      className="input-wire"
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      onBlur={() => commitEdit(task)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitEdit(task);
                      }}
                      autoFocus
                    />
                  ) : (
                    <div
                      className="task-title"
                      onClick={() => startEdit(task, "title")}
                      style={{ cursor: "pointer" }}
                    >
                      {displayTitle} <Edit3 size={12} style={{ display: "inline" }} />
                    </div>
                  )}

                  <div className="task-sub">
                    Original spoken ({task.source_lang}): "{task.original_text}" | Translated: "{task.translated_text}"
                  </div>
                </div>

                <button
                  type="button"
                  className={`badge ${task.status === "COMPLETED" ? "done" : ""}`}
                  onClick={() => toggleCompleted(task)}
                >
                  <CheckCircle2 size={12} />
                  {task.status}
                </button>
              </div>

              <div className="task-meta">
                {isEditingThis && editField === "assignee" ? (
                  <input
                    type="text"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onBlur={() => commitEdit(task)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitEdit(task);
                    }}
                    autoFocus
                  />
                ) : (
                  <button
                    type="button"
                    className="badge"
                    onClick={() => startEdit(task, "assignee")}
                  >
                    Assignee: {task.assignee_name || "Unassigned"}
                  </button>
                )}

                {isEditingThis && editField === "deadline" ? (
                  <input
                    type="text"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onBlur={() => commitEdit(task)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitEdit(task);
                    }}
                    autoFocus
                  />
                ) : (
                  <button
                    type="button"
                    className={`badge ${task.deadline_is_default ? "yellow" : ""}`}
                    onClick={() => startEdit(task, "deadline")}
                  >
                    <Clock size={11} />
                    {task.deadline}
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}