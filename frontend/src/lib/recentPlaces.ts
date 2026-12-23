export interface RecentEntry {
  u: string;
  n: string;
  t: number;
  ic?: string;
}

export function getRecentPlaces(): RecentEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem("ga-recent") || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((x): x is RecentEntry => !!x && typeof x.u === "string" && typeof x.n === "string");
  } catch {
    return [];
  }
}

export function clearRecentPlaces() {
  try {
    localStorage.removeItem("ga-recent");
  } catch {
    /* private mode */
  }
}

export function trackRecentPlace(u: string, n: string, ic = "chevron") {
  try {
    const prev = getRecentPlaces();
    const next = [{ u, n, ic, t: Date.now() }, ...prev.filter(x => x.u !== u)].slice(0, 8);
    localStorage.setItem("ga-recent", JSON.stringify(next));
  } catch {
    /* private mode */
  }
}
