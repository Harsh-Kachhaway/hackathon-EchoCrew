"use client";

import Link from "next/link";
import { Bell, Cpu, Radio, Settings, Users, UserPlus } from "lucide-react";

export default function StatusHeader({
  activeUserId,
  users = [],
  onSelectUser,
  health,
  liveMeetingMode,
  onToggleLiveMeeting,
  onOpenSettings,
  alertCount = 0,
  onClearAlerts,
}) {
  const bannerText = health?.fallback_banner || "API key not set — using local fallback";
  const engineText = health?.engine_banner || "Local Voice Engine Ready";

  return (
    <>
      <div className="banner-strip" role="status" aria-live="polite">
        <span className="banner-pill">
          <Cpu size={13} />
          {bannerText}
        </span>
        <span className={`banner-pill ${health?.engine_status === "downloading" ? "amber" : ""}`}>
          {engineText}
        </span>
      </div>

      <header className="top-header">
        <div>
          <div className="brand-title">Voice Task PWA</div>
          <div style={{ fontSize: "12px", color: "#555555" }}>
            Active Profile: <strong>{activeUserId}</strong>
          </div>
        </div>

        <div className="header-controls">
          <select
            aria-label="Switch Active User"
            className="btn-flat"
            value={activeUserId}
            onChange={(e) => onSelectUser(e.target.value)}
          >
            {users.length > 0 ? (
              users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.preferred_lang})
                </option>
              ))
            ) : (
              <>
                <option value="manager">Vikram (Manager) (en)</option>
                <option value="rahul">Rahul Sharma (hi)</option>
                <option value="alex_m">Alex M. (en)</option>
                <option value="alex_r">Alex R. (es)</option>
              </>
            )}
          </select>

          <a
            href="/?user=manager"
            target="_blank"
            rel="noreferrer"
            className="btn-flat"
          >
            Open Manager View
          </a>

          <a
            href="/?user=rahul"
            target="_blank"
            rel="noreferrer"
            className="btn-flat"
          >
            Open Worker View
          </a>

          <button
            type="button"
            className={`btn-flat ${liveMeetingMode ? "active" : ""}`}
            onClick={onToggleLiveMeeting}
          >
            <Radio size={14} />
            {liveMeetingMode ? "Live Meeting: ON" : "Live Meeting Mode"}
          </button>

          <button type="button" className="btn-flat" onClick={onClearAlerts}>
            <Bell size={14} />
            Alerts ({alertCount})
          </button>

          <Link href="/roster" className="btn-flat">
            <Users size={14} />
            Team Roster
          </Link>

          <Link href="/join" className="btn-flat">
            <UserPlus size={14} />
            Join Code
          </Link>

          <button type="button" className="btn-flat" onClick={onOpenSettings}>
            <Settings size={14} />
            Settings
          </button>
        </div>
      </header>
    </>
  );
}