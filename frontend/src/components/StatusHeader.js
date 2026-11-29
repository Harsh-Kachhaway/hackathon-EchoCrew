"use client";

import Link from "next/link";
import { Bell, LogOut, Radio, Users } from "lucide-react";

export default function StatusHeader({
  activeUser,
  isManager = false,
  liveMeetingMode = false,
  onToggleLiveMeeting,
  alertCount = 0,
  onClearAlerts,
  onLogout,
}) {
  const roleLabel = isManager ? "Manager" : "Employee";

  return (
    <header className="top-header">
      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
        <div
          style={{
            width: "42px",
            height: "42px",
            borderRadius: "12px",
            background: isManager ? "#4f46e5" : "#059669",
            color: "#ffffff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 800,
            fontSize: "14px",
          }}
        >
          {activeUser?.avatar_tag || "VF"}
        </div>
        <div>
          <div className="brand-title">VoiceFlow</div>
          <div style={{ fontSize: "12.5px", color: "#64748b" }}>
            <strong>{activeUser?.name || "User"}</strong> · {roleLabel} ·{" "}
            <span>{(activeUser?.preferred_lang || "en").toUpperCase()}</span>
          </div>
        </div>
      </div>

      <div className="header-controls">
        {isManager ? (
          <>
            <button
              type="button"
              className={`btn-flat ${liveMeetingMode ? "active" : ""}`}
              onClick={onToggleLiveMeeting}
            >
              <Radio size={14} />
              {liveMeetingMode ? "Meeting Listening: ON" : "Meeting Mode"}
            </button>

            <button type="button" className="btn-flat" onClick={onClearAlerts}>
              <Bell size={14} />
              Updates ({alertCount})
            </button>

            <Link href="/roster" className="btn-flat">
              <Users size={14} />
              Team &amp; Invites
            </Link>
          </>
        ) : (
          <span className="pill-badge green">Employee Workspace</span>
        )}

        <button type="button" className="btn-flat" onClick={onLogout}>
          <LogOut size={14} />
          Sign Out
        </button>
      </div>
    </header>
  );
}
