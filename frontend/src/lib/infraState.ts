// Shared status, freshness, and label helpers for Infrastructure map and 3D stack.
// Keeps wording and formatting consistent across InfraMap, Infra3D, and stack3d.

export type InfraStatus = "up" | "down" | "off" | "unknown";

export function normStatus(s?: string | null): InfraStatus {
  if (s === "up" || s === "down" || s === "off" || s === "unknown") return s;
  return "unknown";
}

export function statusLabel(s?: string | null): string {
  switch (normStatus(s)) {
    case "up": return "Working";
    case "down": return "Not responding";
    case "off": return "Switched off";
    default: return "No data";
  }
}

export function kindLabel(kind?: string | null): string {
  const MAP: Record<string, string> = {
    host: "Proxmox host",
    vm: "Virtual machine",
    ct: "Container",
    pool: "Storage pool",
    storage: "Storage",
    net: "Network device",
    ap: "Wi-Fi access point",
    printer: "Printer",
    phone: "Phone system",
    cctv: "CCTV recorder",
    internet: "Internet check",
    cloud: "Cloudflare edge",
    tunnel: "Cloudflare tunnel",
    access: "Zero Trust Access",
    site: "Public site",
    svc: "Service",
    other: "Device",
  };
  return (kind && MAP[kind]) || kind || "Device";
}

/**
 * Format last_seen (unix seconds) as relative time within 24 h, else local date and time.
 * Returns null if missing/invalid so callers can decide whether to show "—".
 */
export function formatLastSeen(lastSeen?: number | null, nowSec?: number): string | null {
  if (lastSeen == null || !Number.isFinite(lastSeen) || lastSeen <= 0) return null;
  const now = nowSec ?? Math.floor(Date.now() / 1000);
  const diff = Math.max(0, Math.floor(now - lastSeen));
  if (diff < 86400) {
    if (diff < 60) return `${diff} s ago`;
    if (diff < 3600) {
      const m = Math.floor(diff / 60);
      return `${m} min ago`;
    }
    const h = Math.floor(diff / 3600);
    return `${h} h ago`;
  }
  const d = new Date(lastSeen * 1000);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function lastAnsweredText(lastSeen?: number | null, nowSec?: number): string {
  const t = formatLastSeen(lastSeen, nowSec);
  return t ? `Last answered ${t}` : "Last answered —";
}

export function freshnessInfo(generated?: number | null, nowSec?: number): { text: string; stale: boolean } {
  if (generated == null || !Number.isFinite(generated) || generated <= 0) {
    return { text: "Updated —", stale: false };
  }
  const now = nowSec ?? Math.floor(Date.now() / 1000);
  const age = Math.max(0, Math.floor(now - generated));
  if (age > 90) {
    const mins = Math.max(1, Math.round(age / 60));
    return { text: `Data is ${mins} min old`, stale: true };
  }
  return { text: `Live · updated ${age} s ago`, stale: false };
}

export function apClients(node: { metrics?: Record<string, number | null | undefined>; meta?: Record<string, string> }): string {
  if (node.metrics?.clients != null && Number.isFinite(node.metrics.clients)) {
    return String(Math.round(node.metrics.clients));
  }
  const meta = node.meta || {};
  for (const [k, v] of Object.entries(meta)) {
    if (!v) continue;
    if (/^(clients|connected|connected devices|devices|stations|users)$/i.test(k.trim())) {
      return v;
    }
  }
  return "—";
}
