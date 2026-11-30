"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  KeyRound,
  Mic,
  ShieldCheck,
  User,
  UserPlus,
} from "lucide-react";
import {
  fetchDemoAccounts,
  getActiveUserId,
  loginUser,
  setActiveSession,
} from "../lib/api";

const FALLBACK_ACCOUNTS = [
  {
    id: "manager",
    username: "manager",
    password: "password123",
    name: "Vikram (Manager)",
    role: "manager",
    preferred_lang: "en",
  },
  {
    id: "rahul",
    username: "rahul",
    password: "password123",
    name: "Rahul Sharma",
    role: "worker",
    preferred_lang: "hi",
  },
  {
    id: "priya",
    username: "priya",
    password: "password123",
    name: "Priya Patil",
    role: "worker",
    preferred_lang: "mr",
  },
  {
    id: "alex_m",
    username: "alex_m",
    password: "password123",
    name: "Alex M.",
    role: "worker",
    preferred_lang: "en",
  },
  {
    id: "alex_r",
    username: "alex_r",
    password: "password123",
    name: "Alex R.",
    role: "worker",
    preferred_lang: "es",
  },
];

export default function LoginPage() {
  const router = useRouter();
  const [selectedRole, setSelectedRole] = useState("manager");
  const [accounts, setAccounts] = useState(FALLBACK_ACCOUNTS);
  const [username, setUsername] = useState("manager");
  const [password, setPassword] = useState("password123");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    const existingId = getActiveUserId();
    if (existingId) {
      router.replace("/workspace");
      return;
    }

    fetchDemoAccounts()
      .then((data) => {
        if (Array.isArray(data?.accounts) && data.accounts.length > 0) {
          setAccounts(data.accounts);
        }
      })
      .catch(() => {});
  }, [router]);

  const roleAccounts = accounts.filter((a) =>
    selectedRole === "manager" ? a.role === "manager" : a.role === "worker"
  );

  const handleRoleSwitch = (role) => {
    setSelectedRole(role);
    setErrorMsg("");
    const matches = accounts.filter((a) => a.role === role);
    if (matches.length > 0) {
      setUsername(matches[0].username || matches[0].id);
      setPassword(matches[0].password || "password123");
    }
  };

  const handleSelectTester = (acct) => {
    setUsername(acct.username || acct.id);
    setPassword(acct.password || "password123");
    setErrorMsg("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg("");
    setLoading(true);
    try {
      const data = await loginUser({
        username,
        password,
        role: selectedRole,
      });
      setActiveSession(data.user);
      router.push("/workspace");
    } catch (err) {
      setErrorMsg(err.message || "Invalid username or password");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="login-shell">
      <div className="login-wrapper">
        <section className="login-hero">
          <div>
            <div className="login-brand-tag" style={{ gap: "10px", padding: "6px 14px 6px 8px" }}>
              <img src="/logo.svg" alt="EchoCrew logo" width="22" height="22" style={{ borderRadius: "6px" }} />
              <span>EchoCrew Team Assistant</span>
            </div>
            <h1>Speak once. Every teammate sees their task in their own language.</h1>
            <p>
              Built for busy managers and frontline employees. Assign work naturally by voice, track due times, and get instant completion updates.
            </p>

            <ul className="login-feature-list">
              <li>
                <CheckCircle2 size={16} />
                <span>Manager view: assign tasks, manage team &amp; track progress</span>
              </li>
              <li>
                <CheckCircle2 size={16} />
                <span>Employee view: focused list of your tasks in your language</span>
              </li>
              <li>
                <CheckCircle2 size={16} />
                <span>Quick voice updates when a job is finished</span>
              </li>
              <li>
                <CheckCircle2 size={16} />
                <span>Real-time notifications across open sessions</span>
              </li>
            </ul>
          </div>

          <div style={{ fontSize: "12.5px", color: "rgba(255,255,255,0.75)", marginTop: "24px" }}>
            Open two browser windows side-by-side to test Manager and Employee experiences at the same time.
          </div>
        </section>

        <section className="login-card">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <img src="/logo.svg" alt="EchoCrew logo" width="28" height="28" style={{ borderRadius: "8px" }} />
              <div style={{ fontSize: "20px", fontWeight: 800 }}>Sign in to EchoCrew</div>
            </div>
            <div style={{ fontSize: "13px", color: "#64748b", marginTop: "2px" }}>
              Select Manager or Employee — test credentials are ready below.
            </div>
          </div>

          <div className="role-tabs" role="tablist" aria-label="Account Role">
            <button
              type="button"
              role="tab"
              aria-selected={selectedRole === "manager"}
              className={`role-tab ${selectedRole === "manager" ? "active" : ""}`}
              onClick={() => handleRoleSwitch("manager")}
            >
              <Briefcase size={15} />
              Manager
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={selectedRole === "worker"}
              className={`role-tab ${selectedRole === "worker" ? "active" : ""}`}
              onClick={() => handleRoleSwitch("worker")}
            >
              <User size={15} />
              Employee
            </button>
          </div>

          <div className="demo-creds-box">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                fontSize: "12px",
                fontWeight: 700,
                color: "#3730a3",
              }}
            >
              <ShieldCheck size={14} />
              <span>Easy Tester Accounts (Password: password123)</span>
            </div>
            <div className="demo-chip-list">
              {roleAccounts.map((acct) => {
                const acctUser = acct.username || acct.id;
                const isSelected = username.toLowerCase() === acctUser.toLowerCase();
                return (
                  <button
                    key={acct.id}
                    type="button"
                    className={`demo-chip ${isSelected ? "active" : ""}`}
                    onClick={() => handleSelectTester(acct)}
                  >
                    {acct.name} ({acct.preferred_lang.toUpperCase()})
                  </button>
                );
              })}
            </div>
          </div>

          {errorMsg ? <div className="alert-box error">{errorMsg}</div> : null}

          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <label style={{ fontSize: "13px", fontWeight: 600 }}>
              Username
              <input
                type="text"
                className="input-modern"
                style={{ marginTop: "5px" }}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="manager or rahul"
                required
              />
            </label>

            <label style={{ fontSize: "13px", fontWeight: 600 }}>
              Password
              <input
                type="text"
                className="input-modern"
                style={{ marginTop: "5px" }}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="password123"
                required
              />
            </label>

            <button
              type="submit"
              className="btn-primary"
              style={{ marginTop: "4px", padding: "11px 16px" }}
              disabled={loading}
            >
              <KeyRound size={15} />
              {loading
                ? "Signing in..."
                : `Sign In as ${selectedRole === "manager" ? "Manager" : "Employee"}`}
              <ArrowRight size={15} />
            </button>
          </form>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              paddingTop: "10px",
              borderTop: "1px solid #e2e8f0",
              fontSize: "12.5px",
              color: "#64748b",
            }}
          >
            <span>Have a 6-digit invite code?</span>
            <Link href="/join" className="btn-ghost btn-sm">
              <UserPlus size={13} />
              Join Team
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
