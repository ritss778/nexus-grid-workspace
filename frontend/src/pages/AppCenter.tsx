// Apps — every page, app and control centre in one searchable catalogue (the same cards as the Launcher, shown as a page). Web apps open docked inside the dashboard.
import { useEffect, useState } from "react";
import Launcher, { type LApp, type LConsole, type LItem } from "../components/Launcher";
import { APPS } from "../components/appwin";
import { Skeleton } from "../components/ui";
import { useApp } from "../store";

type Nav = { items: () => LItem[]; consoles: () => LConsole[]; go: (id: string) => void };
export default function AppCenter() {
  const { me } = useApp(), [nav, setNav] = useState<Nav | null>(null);
  useEffect(() => { const read = () => { const n = (window as unknown as { GA_NAV?: Nav }).GA_NAV; if (n) setNav(n); return !!n; }; if (read()) return; const t = setInterval(() => { if (read()) clearInterval(t); }, 250); return () => clearInterval(t); }, []);
  const staff = me.user.superadmin || ["admin", "siteadmin", "viewer"].includes(me.user.role);
  if (!nav) return <div className="page"><Skeleton cards={8} /></div>;
  return <div className="page"><Launcher inline items={nav.items()} consoles={nav.consoles()} apps={APPS.filter(a => staff || !a.admin) as LApp[]} onGo={nav.go} onClose={() => undefined} /></div>;
}
