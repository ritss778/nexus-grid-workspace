// Settings → Account: who you are, and when your Windows / email password expires, with the change-password button. Backend: pwexpiry.py.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useApp } from "../store";
import { Icon } from "./bits";

type Pw = { known: boolean; never?: boolean; must_change?: boolean; expires?: string | null; days?: number | null; max_age_days?: number | null; change_url: string };

export default function AccountPanel() {
  const { me } = useApp();
  const [pw, setPw] = useState<Pw | null>(null), [err, setErr] = useState("");
  useEffect(() => { api.get<Pw>("/api/pwexpiry/me").then(setPw).catch(e => setErr((e as Error).message || "Couldn't load")); }, []);
  const u = me.user as typeof me.user & { division_label?: string; role_label?: string };
  const day = pw?.expires ? new Date(pw.expires).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "";
  let tone = "ok", head = "", sub = "";
  if (pw?.known) {
    if (pw.never) { head = "Your password doesn't expire"; sub = "Change it any time if you think someone else knows it."; }
    else if (pw.must_change) { tone = "warn"; head = "Set your own password"; sub = "Your account is waiting for you to choose a password. Until then, Windows and email sign-in won't work."; }
    else if (pw.days != null && pw.days < 0) { tone = "crit"; head = "Your password has expired"; sub = `It expired on ${day}. Change it now to sign in again.`; }
    else if (pw.days != null && pw.days <= 7) { tone = "warn"; head = pw.days === 0 ? "Your password expires today" : `Your password expires in ${pw.days} day${pw.days === 1 ? "" : "s"}`; sub = `On ${day}. Change it before then so email, Wi-Fi and your PC keep working.`; }
    else if (pw.days != null) { head = `Your password expires on ${day}`; sub = `In ${pw.days} days.${pw.max_age_days ? ` Passwords last ${pw.max_age_days} days.` : ""}`; }
  }
  return (
    <section className="panel glass set-card">
      <header><h2>Account</h2></header>
      <p className="set-sub">Your sign-in for the dashboard, Windows, email and Wi-Fi.</p>
      <div className="set-row">
        <div className="set-row-info"><b>{u.name}</b><small>{[u.username, u.division_label, u.role_label, u.title].filter(Boolean).join(" · ")}</small></div>
      </div>
      <div className="set-row">
        <div className="set-row-info">
          {!pw ? <><b>Password</b><small>{err || "Checking…"}</small></>
            : !pw.known ? <><b>Password</b><small>This account's password date isn't available.</small></>
            : <><b style={{ display: "flex", alignItems: "center", gap: 8 }}><span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: "50%", background: `var(--st-${tone})`, flex: "none" }} />{head}</b><small>{sub}</small></>}
          <small>On an office PC you can also press Ctrl+Alt+Del and choose “Change a password”.</small>
        </div>
        <a className={`btn sm${tone !== "ok" ? " primary" : ""}`} href={pw?.change_url || "/portal/password"}><Icon name="key" size={14} /> Change password</a>
      </div>
      <div className="set-row">
        <div className="set-row-info"><b>Phone alerts</b><small>Get reminders like this one on your phone.</small></div>
        <Link to="/push" className="btn sm">Set up</Link>
      </div>
    </section>
  );
}
