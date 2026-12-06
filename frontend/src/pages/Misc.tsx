import NexusMark from "../icons/NexusMark";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, BASE } from "../api";

interface SignInOpts { password: boolean; sso: boolean; sso_name?: string; org?: string; credit?: string }

export function SignIn() {
  const [sp] = useSearchParams();
  const [opts, setOpts] = useState<SignInOpts | null>(null);
  const [u, setU] = useState(""), [p, setP] = useState(""), [err, setErr] = useState("");
  const next = sp.get("next") || "/";
  const error = sp.get("error");
  useEffect(() => { api.get<SignInOpts>("/api/public/signin-options").then(setOpts).catch(() => setOpts({ password: true, sso: false })); }, []);
  const ERR: Record<string, string> = { disabled: "Your account is disabled or not in the directory. Ask IT.", expired: "The sign-in took too long. Try again.",
    token: "Single sign-on did not accept the sign-in. Try again.", nosso: "Single sign-on is not set up yet. Sign in with your user name and password.",
    paused: "Sign-in is paused by IT for a moment. Try again shortly.", nonce: "The sign-in could not be verified. Try again." };
  const safeNext = next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") && !/[\x00-\x1f]/.test(next) ? next : "/";
  const pw = async (e: React.FormEvent) => {
    e.preventDefault(); setErr("");
    try { await api.post("/auth/password", { username: u, password: p }); location.href = safeNext; } catch (x) { setErr((x as Error).message); }
  };
  return (
    <div className="signin">
      <div className="box glass">
        <span className="gm-wrap" style={{ margin: "0 auto" }}><NexusMark size={56} /></span>
        <h1>{opts?.org || "NEXUS-GRID WORKSPACE"}</h1>
        <p className="muted" style={{ marginTop: 0 }}>Sign in to your workspace.</p>
        {sp.get("bye") && <p className="muted">You are signed out.</p>}
        {error && <p className="err">{ERR[error] || "Sign-in failed. Try again."}</p>}
        {opts?.sso && <a className="btn primary" style={{ width: "100%", height: 44, fontSize: 15 }} href={`${BASE}/auth/login?next=${encodeURIComponent(safeNext)}`}>Sign in with {opts.sso_name || "single sign-on"}</a>}
        {opts?.password && (
          <form onSubmit={pw} style={{ display: "grid", gap: 8, marginTop: opts.sso ? 18 : 6, textAlign: "left" }}>
            {opts.sso && <div className="faint" style={{ fontSize: 12 }}>Or with a user name and password</div>}
            <input className="input" placeholder="User name" autoComplete="username" value={u} onChange={e => setU(e.target.value)} />
            <input className="input" placeholder="Password" type="password" autoComplete="current-password" value={p} onChange={e => setP(e.target.value)} />
            {err && <div className="err">{err}</div>}
            <button className={opts.sso ? "btn" : "btn primary"} type="submit">Sign in</button>
          </form>
        )}
        <p className="faint" style={{ fontSize: 11, marginTop: 22, marginBottom: 0 }}>{opts?.credit || "NEXUS-GRID WORKSPACE · Property of NEXUS-GRIDS · Author: Ritesh Vyas"}</p>
      </div>
    </div>
  );
}
