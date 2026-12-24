// Phone locations as an Excel file (bug report #6). The page sends the rows it already shows; backend/app/locxlsx.py writes the workbook.
import { BASE, csrfToken } from "../api";

export interface LiveRow { name?: string; number?: string; model?: string; lat?: number | null; lon?: number | null; fix?: number | null; speed?: number | null; battery?: number | null; accuracy?: number | null; state?: string; address?: string }
export interface HistoryDevice { name: string; number: string; points: (number | null | undefined)[][]; stops: { lat: number; lon: number; start: number; duration_s: number; address?: string }[] }

const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

export const liveRow = (x: LiveRow): LiveRow => ({
  name: String(x.name || ""), number: String(x.number || ""), model: String(x.model || ""), lat: num(x.lat), lon: num(x.lon), fix: num(x.fix),
  speed: num(x.speed), battery: num(x.battery), accuracy: num(x.accuracy), state: String(x.state || ""), address: String(x.address || ""),
});

export const historyDevice = (name: string, number: string, t: { points: (number | null | undefined)[][]; stops?: HistoryDevice["stops"] }): HistoryDevice => ({
  name, number, points: t.points.map(p => p.slice(0, 5).map(num)),
  stops: (t.stops || []).map(s => ({ lat: s.lat, lon: s.lon, start: s.start, duration_s: s.duration_s || 0, address: s.address || "" })),
});

export async function downloadLocations(body: { live?: LiveRow[]; devices?: HistoryDevice[] }) {
  const r = await fetch(`${BASE}/api/locations/xlsx`, {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken() },
    body: JSON.stringify({ ...body, live: body.live?.map(liveRow) }),
  });
  if (!r.ok) {
    let msg = r.statusText;
    try { const j = await r.json(); if (typeof j.detail === "string") msg = j.detail; } catch { /* not json */ }
    throw new Error(msg || "The Excel file could not be made");
  }
  const a = document.createElement("a"), m = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "");
  a.href = URL.createObjectURL(await r.blob()); a.download = m?.[1] || "nexus-locations.xlsx"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
