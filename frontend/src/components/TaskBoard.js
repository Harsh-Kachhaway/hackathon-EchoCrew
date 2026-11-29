"use client";

import { useState } from "react";
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  Edit3,
  MessageSquare,
} from "lucide-react";
import TaskComments from "./TaskComments";

export default function TaskBoard({
  tasks = [],
  users = [],
  activeUser,
  isManager = false,
  sttActive = false,
  onUpdateTask,
  latestCommentEvent = null,
  onCommentAdded,
  onMicAttempt,
}) {
  const [filterTab, setFilterTab] = useState("active"); // "active" | "completed"
  const [editingTaskId, setEditingTaskId] = useState(null);
  const [editField, setEditField] = useState(null);
  const [editValue, setEditValue] = useState("");
  const [openCommentsByTask, setOpenCommentsByTask] = useState({});

  const userLang = activeUser?.preferred_lang || "en";

  const activeTasks = tasks.filter(
    (t) => t.status !== "COMPLETED" && t.status !== "TERMINATED"
  );
  const closedTasks = tasks.filter(
    (t) => t.status === "COMPLETED" || t.status === "TERMINATED"
  );
  const visibleTasks = filterTab === "active" ? activeTasks : closedTasks;

  const startEdit = (task, field) => {
    if (!isManager) return;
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

  const commitEdit = async (task, overrideVal = null) => {
    const val = (overrideVal !== null ? overrideVal : editValue).trim();
    setEditingTaskId(null);
    setEditField(null);
    if (!val || !isManager) return;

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

  const terminateTask = async (task) => {
    if (!isManager) return;
    await onUpdateTask(task.id, { status: "TERMINATED" });
  };

  const toggleComments = (taskId) => {
    setOpenCommentsByTask((prev) => ({ ...prev, [taskId]: !prev[taskId] }));
  };

  return (
    <section className="panel">
      <div className="panel-title" style={{ flexWrap: "wrap", gap: "10px" }}>
        <div className="filter-tabs" role="tablist" aria-label="Task Filter">
          <button
            type="button"
            role="tab"
            aria-selected={filterTab === "active"}
            className={`filter-tab ${filterTab === "active" ? "active" : ""}`}
            onClick={() => setFilterTab("active")}
          >
            {isManager ? "New & Active Tasks" : "My Active Tasks"} ({activeTasks.length})
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={filterTab === "completed"}
            className={`filter-tab ${filterTab === "completed" ? "active" : ""}`}
            onClick={() => setFilterTab("completed")}
          >
            Completed &amp; Terminated ({closedTasks.length})
          </button>
        </div>

        <span style={{ fontSize: "12px", fontWeight: 500, textTransform: "none", letterSpacing: 0 }}>
          {isManager
            ? "Manage tasks, terminate, or chat with employees"
            : "Mark your tasks complete or chat with your manager"}
        </span>
      </div>

      {visibleTasks.length === 0 ? (
        <div style={{ fontSize: "13.5px", color: "#64748b", padding: "14px 0" }}>
          {filterTab === "active"
            ? isManager
              ? "No active tasks. Speak or type below to assign a new task."
              : "You have no pending tasks right now."
            : "No completed or terminated tasks yet."}
        </div>
      ) : (
        visibleTasks.map((task) => {
          const isEditingThis = editingTaskId === task.id;
          const isClosed = task.status === "COMPLETED" || task.status === "TERMINATED";
          const displayTitle =
            userLang === "en" ? task.title_en : task.title_local || task.title_en;
          const commentsOpen = Boolean(openCommentsByTask[task.id]);

          return (
            <div
              key={task.id}
              className={`task-card ${isClosed ? "completed" : ""}`}
            >
              <div className="task-top">
                <div style={{ flex: 1 }}>
                  {isManager && isEditingThis && editField === "title" ? (
                    <input
                      type="text"
                      className="input-modern"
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
                      style={{ cursor: isManager ? "pointer" : "default" }}
                    >
                      {displayTitle}{" "}
                      {isManager ? (
                        <Edit3 size={12} style={{ display: "inline", color: "#94a3b8" }} />
                      ) : null}
                    </div>
                  )}

                  {userLang !== "en" && task.title_en && task.title_en !== displayTitle ? (
                    <div className="task-sub">English: {task.title_en}</div>
                  ) : null}

                  <div className="task-sub">
                    Original request: &ldquo;{task.original_text}&rdquo;
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  {task.status === "TERMINATED" ? (
                    <span className="badge terminated">
                      <Ban size={13} />
                      Terminated
                    </span>
                  ) : task.status === "COMPLETED" ? (
                    <button
                      type="button"
                      className="badge done"
                      onClick={() => toggleCompleted(task)}
                      title="Click to reopen task"
                    >
                      <CheckCircle2 size={13} />
                      Completed
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="badge"
                        onClick={() => toggleCompleted(task)}
                      >
                        <CheckCircle2 size={13} />
                        Mark Completed
                      </button>

                      {isManager ? (
                        <button
                          type="button"
                          className="badge terminate-btn"
                          onClick={() => terminateTask(task)}
                        >
                          <Ban size={13} />
                          Terminate
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              </div>

              <div className="task-meta">
                <span className="badge">
                  From: <strong>{task.created_by_name || "Manager"}</strong>
                </span>

                <ArrowRight size={14} style={{ color: "#94a3b8", alignSelf: "center" }} />

                {isManager && isEditingThis && editField === "assignee" ? (
                  <select
                    className="badge"
                    value={editValue}
                    onChange={(e) => commitEdit(task, e.target.value)}
                    onBlur={() => setEditingTaskId(null)}
                    autoFocus
                  >
                    {users
                      .filter((u) => u.status === "active")
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                  </select>
                ) : (
                  <button
                    type="button"
                    className="badge"
                    onClick={() => startEdit(task, "assignee")}
                    style={{ cursor: isManager ? "pointer" : "default" }}
                  >
                    To: <strong>{task.assignee_name || "Unassigned"}</strong>
                  </button>
                )}

                {isManager && isEditingThis && editField === "deadline" ? (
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
                    style={{ cursor: isManager ? "pointer" : "default" }}
                  >
                    <Clock size={12} />
                    Due: {task.deadline}
                  </button>
                )}

                <button
                  type="button"
                  className={`badge ${commentsOpen ? "chat-open" : ""}`}
                  onClick={() => toggleComments(task.id)}
                >
                  <MessageSquare size={12} />
                  Chat ({task.comment_count || 0})
                </button>
              </div>

              {commentsOpen ? (
                <TaskComments
                  taskId={task.id}
                  activeUser={activeUser}
                  sttActive={sttActive}
                  incomingComment={latestCommentEvent}
                  onCommentAdded={onCommentAdded}
                  onMicAttempt={onMicAttempt}
                />
              ) : null}
            </div>
          );
        })
      )}
    </section>
  );
}
