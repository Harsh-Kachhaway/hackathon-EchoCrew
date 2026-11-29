"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Plus, ShieldAlert, Ticket } from "lucide-react";
import {
  addUserAlias,
  approvePendingUser,
  createInviteCode,
  fetchRoster,
  getActiveUserId,
  getActiveUserRole,
} from "../../lib/api";

export default function RosterPage() {
  const router = useRouter();
  const [role, setRole] = useState("");
  const [checkedAuth, setCheckedAuth] = useState(false);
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
    const uid = getActiveUserId();
    const urole = getActiveUserRole();
    if (!uid) {
      router.replace("/");
      return;
    }
    setRole(urole);
    setCheckedAuth(true);
    if (urole === "manager") {
      loadData();
    }
  }, [loadData, router]);

  const handleAddAlias = async (userId) => {
    const val = (aliasInputs[userId] || "").trim();
    if (!val) return;
    await addUserAlias(userId, val);
    setAliasInputs((prev) => ({ ...prev, [userId]: "" }));
    setStatusMsg(`Added nickname "${val}"`);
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
    setStatusMsg("Employee approved and activated.");
    await loadData();
  };

  if (!checkedAuth) return null;

  if (role !== "manager") {
    return (
      <main className="app-shell">
        <section className="panel" style={{ maxWidth: "520px", margin: "40px auto", textAlign: "center" }}>
          <div style={{ display: "inline-flex", padding: "12px", borderRadius: "999px", background: "#fef2f2", color: "#b91c1c", marginBottom: "12px" }}>
            <ShieldAlert size={24} />
          </div>
          <h2 style={{ fontSize: "18px", fontWeight: 700, marginBottom: "6px" }}>Manager Access Only</h2>
          <p style={{ fontSize: "13px", color: "#64748b", marginBottom: "16px" }}>
            Team roster, nicknames, and invite approvals are restricted to managers.
          </p>
          <Link href="/workspace" className="btn-primary">
            <ArrowLeft size={14} />
            Back to My Tasks
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="top-header">
        <div>
          <div className="brand-title">Team &amp; Nicknames</div>
          <div style={{ fontSize: "12.5px", color: "#64748b" }}>
            Manage team members, spoken nicknames, and employee invite codes
          </div>
        </div>
        <div className="header-controls">
          <button type="button" className="btn-primary" onClick={handleGenerateInvite}>
            <Ticket size={14} />
            Create Invite Code
          </button>
          <Link href="/workspace" className="btn-flat">
            <ArrowLeft size={14} />
            Back to Workspace
          </Link>
        </div>
      </header>

      {statusMsg ? (
        <div className="alert-box urgent">
          <span>{statusMsg}</span>
        </div>
      ) : null}

      {latestCode ? (
        <section className="panel">
          <div className="panel-title">New 6-Digit Invite Code</div>
          <div style={{ fontSize: "24px", fontWeight: 800, letterSpacing: "0.18em", color: "#4f46e5" }}>
            {latestCode}
          </div>
          <div style={{ fontSize: "12.5px", color: "#64748b", marginTop: "6px" }}>
            Share this code with a new employee so they can join on{" "}
            <Link href="/join" style={{ textDecoration: "underline", fontWeight: 600 }}>
              /join
            </Link>
            .
          </div>
        </section>
      ) : null}

      <section className="panel">
        <div className="panel-title">Team Members ({users.length})</div>

        {users.map((u) => (
          <div key={u.id} className="task-card">
            <div className="task-top">
              <div>
                <div className="task-title">
                  {u.name}{" "}
                  <span className="badge">{u.role === "worker" ? "Employee" : "Manager"}</span>{" "}
                  <span className="badge">Lang: {u.preferred_lang.toUpperCase()}</span>{" "}
                  <span className={`badge ${u.status === "pending" ? "yellow" : "done"}`}>
                    {u.status}
                  </span>
                </div>
                <div className="task-sub">
                  Nicknames: {(u.aliases || []).map((a) => a.alias).join(", ") || "none"}
                </div>
              </div>

              {u.status === "pending" ? (
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => handleApprove(u.id)}
                >
                  <Check size={13} />
                  Approve Employee
                </button>
              ) : null}
            </div>

            <div style={{ display: "flex", gap: "8px", marginTop: "10px" }}>
              <input
                type="text"
                className="input-modern"
                placeholder='Add spoken nickname (e.g. "intern", "loader")'
                value={aliasInputs[u.id] || ""}
                onChange={(e) =>
                  setAliasInputs((prev) => ({ ...prev, [u.id]: e.target.value }))
                }
              />
              <button type="button" className="btn-flat" onClick={() => handleAddAlias(u.id)}>
                <Plus size={13} />
                Add
              </button>
            </div>
          </div>
        ))}
      </section>

      <section className="panel">
        <div className="panel-title">Invite Codes ({invites.length})</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
          {invites.map((inv) => (
            <div key={inv.code} className="chip">
              <strong>{inv.code}</strong>
              <span>{inv.role === "worker" ? "Employee" : "Manager"}</span>
              <span>· {inv.is_used ? "Used" : "Available"}</span>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
