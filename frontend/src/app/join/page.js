"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, UserPlus } from "lucide-react";
import { claimInviteCode } from "../../lib/api";

export default function JoinPage() {
  const [code, setCode] = useState("849201");
  const [name, setName] = useState("");
  const [preferredLang, setPreferredLang] = useState("hi");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);
  const [errorMsg, setErrorMsg] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      const res = await claimInviteCode({
        code,
        name,
        preferred_lang: preferredLang,
      });
      setResult(res);
    } catch (err) {
      setErrorMsg(err.message || "Failed to claim invite code.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="login-shell">
      <div className="login-card" style={{ width: "100%", maxWidth: "460px" }}>
        <div className="panel-title" style={{ marginBottom: "4px" }}>
          <span>Employee Invite Onboarding</span>
          <Link href="/" className="btn-ghost btn-sm">
            <ArrowLeft size={13} />
            Login
          </Link>
        </div>

        <p style={{ fontSize: "13px", color: "#64748b" }}>
          Enter your 6-digit team invite code (demo code: <strong>849201</strong>) to join the workspace.
        </p>

        {errorMsg ? <div className="alert-box error">{errorMsg}</div> : null}

        {result ? (
          <div className="alert-box urgent" style={{ flexDirection: "column", alignItems: "flex-start" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: 700 }}>
              <CheckCircle2 size={15} />
              Joined as {result.name} (Pending Manager Approval)
            </div>
            <div style={{ fontSize: "12px" }}>
              Username: <strong>{result.user_id}</strong> · Password: <strong>password123</strong>. Ask your manager to approve you in{" "}
              <Link href="/roster" style={{ textDecoration: "underline", fontWeight: 600 }}>
                Team Roster
              </Link>
              .
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <label style={{ fontSize: "13px", fontWeight: 600 }}>
              6-Digit Invite Code
              <input
                type="text"
                className="input-modern"
                style={{ marginTop: "5px", letterSpacing: "0.14em", fontWeight: 700 }}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
            </label>

            <label style={{ fontSize: "13px", fontWeight: 600 }}>
              Your Full Name
              <input
                type="text"
                className="input-modern"
                style={{ marginTop: "5px" }}
                placeholder="e.g. Priya Verma"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </label>

            <label style={{ fontSize: "13px", fontWeight: 600 }}>
              Preferred Language
              <select
                className="input-modern"
                style={{ marginTop: "5px" }}
                value={preferredLang}
                onChange={(e) => setPreferredLang(e.target.value)}
              >
                <option value="hi">Hindi (hi)</option>
                <option value="en">English (en)</option>
                <option value="mr">Marathi (mr)</option>
                <option value="ta">Tamil (ta)</option>
                <option value="es">Spanish (es)</option>
              </select>
            </label>

            <button type="submit" className="btn-primary" disabled={submitting}>
              <UserPlus size={14} />
              {submitting ? "Submitting..." : "Claim Invite & Join"}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}

