"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, Plus, Ticket } from "lucide-react";
import {
  addUserAlias,
  approvePendingUser,
  createInviteCode,
  fetchRoster,
} from "../../lib/api";

export default function RosterPage() {
  const [users, setUsers] = useState([]);
  const [invites, setInvites] = useState([]);
  const [aliasInputs, setAliasInputs] = useState({});
  const [latestCode, setLatestCode] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  const loadData = useCallback(async () => {
    const data = await fetchRoster().catch(() => ({ users: [], invites: [] }));
    setUsers(data.users || []);
    setInvites(data.invites || []);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAddAlias = async (userId) => {
    const val = (aliasInputs[userId] || "").trim();
    if (!val) return;
    await addUserAlias(userId, val);
    setAliasInputs((prev) => ({ ...prev, [userId]: "" }));
    setStatusMsg(`Added alias "${val}"`);
    await loadData();
  };

  const handleGenerateInvite = async () => {
    const inv = await createInviteCode("manager", "worker");
    setLatestCode(inv.code);
    setStatusMsg(`Generated 6-digit invite code: ${inv.code}`);
    await loadData();
  };

  const handleApprove = async (userId) => {
    await approvePendingUser(userId);
    setStatusMsg("Worker approved and activated.");
    await loadData();
  };

  return (
    <main className="app-shell">
      <header className="top-header">
        <div>
          <div className="brand-title">Team Roster & Colloquial Aliases</div>
          <div style={{ fontSize: "12px", color: "#555555" }}>
            Manage aliases (e.g., "intern", "chotu"), Double Metaphone collisions, and invite approvals
          </div>
        </div>
        <div className="header-controls">
          <button type="button" className="btn-flat active" onClick={handleGenerateInvite}>
            <Ticket size={14} />
            Generate Invite Code
          </button>
          <Link href="/" className="btn-flat">
            <ArrowLeft size={14} />
            Back to Workspace
          </Link>
        </div>
      </header>

      {statusMsg ? (
        <div className="alert-box">
          <span>{statusMsg}</span>
        </div>
      ) : null}

      {latestCode ? (
        <section className="panel">
          <div className="panel-title">New 6-Digit Invite Code</div>
          <div style={{ fontSize: "20px", fontWeight: 700, letterSpacing: "0.18em" }}>
            {latestCode}
          </div>
          <div style={{ fontSize: "12px", color: "#555555", marginTop: "4px" }}>
            Share this code with a worker to join via <Link href="/join" style={{ textDecoration: "underline" }}>/join</Link>.
          </div>
        </section>
      ) : null}

      <section className="panel">
        <div className="panel-title">Roster Members ({users.length})</div>

        {users.map((u) => (
          <div key={u.id} className="task-card">
            <div className="task-top">
              <div>
                <div className="task-title">
                  {u.name} <span className="badge">{u.role}</span>{" "}
                  <span className="badge">lang: {u.preferred_lang}</span>{" "}
                  <span className={`badge ${u.status === "pending" ? "yellow" : ""}`}>
                    {u.status}
                  </span>
                </div>
                <div className="task-sub">
                  Aliases: {(u.aliases || []).map((a) => a.alias).join(", ") || "none"}
                </div>
              </div>

              {u.status === "pending" ? (
                <button
                  type="button"
                  className="btn-flat active"
                  onClick={() => handleApprove(u.id)}
                >
                  <Check size={13} />
                  Approve Worker
                </button>
              ) : null}
            </div>

            <div style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
              <input
                type="text"
                className="input-wire"
                placeholder='Add colloquial alias (e.g., "chotu", "loader")'
                value={aliasInputs[u.id] || ""}
                onChange={(e) =>
                  setAliasInputs((prev) => ({ ...prev, [u.id]: e.target.value }))
                }
              />
              <button type="button" className="btn-flat" onClick={() => handleAddAlias(u.id)}>
                <Plus size={13} />
                Add Alias
              </button>
            </div>
          </div>
        ))}
      </section>

      <section className="panel">
        <div className="panel-title">Invite Codes ({invites.length})</div>
        {invites.map((inv) => (
          <div key={inv.code} className="chip" style={{ marginRight: "8px", marginBottom: "8px" }}>
            <strong>{inv.code}</strong>
            <span>role: {inv.role}</span>
            <span>{inv.is_used ? "used" : "available"}</span>
          </div>
        ))}
      </section>
    </main>
  );
}