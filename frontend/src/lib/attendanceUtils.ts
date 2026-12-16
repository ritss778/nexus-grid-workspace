import { api } from "../api";

export const CODE_LABEL: Record<string, string> = {
  present: "Present",
  late: "Late",
  remote: "Worked remotely",
  trip: "Business trip",
  half_day: "Half day",
  absent: "Absent",
  leave: "On leave",
  off: "Day off",
  none: "No record",
};

export function fmtTimeIso(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function getLocation(): Promise<{ lat: number | null; lon: number | null; acc: number | null }> {
  return new Promise(resolve => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve({ lat: null, lon: null, acc: null });
      return;
    }
    let settled = false;
    const done = (coords: { lat: number | null; lon: number | null; acc: number | null }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(guard);
      resolve(coords);
    };
    const guard = window.setTimeout(() => done({ lat: null, lon: null, acc: null }), 8500);
    try {
      navigator.geolocation.getCurrentPosition(
        pos => {
          const lat = Number.isFinite(pos.coords?.latitude) ? pos.coords.latitude : null;
          const lon = Number.isFinite(pos.coords?.longitude) ? pos.coords.longitude : null;
          const acc = Number.isFinite(pos.coords?.accuracy) ? pos.coords.accuracy : null;
          done({ lat, lon, acc });
        },
        () => done({ lat: null, lon: null, acc: null }),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
      );
    } catch {
      done({ lat: null, lon: null, acc: null });
    }
  });
}

export async function performPunch(kind: "in" | "out"): Promise<{ ok: boolean; at?: string }> {
  const loc = await getLocation();
  return api.post<{ ok: boolean; at?: string }>("/api/att/punch", {
    kind,
    lat: loc.lat,
    lon: loc.lon,
    acc: loc.acc,
  });
}
