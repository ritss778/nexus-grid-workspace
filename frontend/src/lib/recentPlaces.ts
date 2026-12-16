export interface RecentEntry {
  u: string;
  n: string;
  t: number;
  ic?: string;
}

export function trackRecentPlace(u: string, n: string, ic = "chevron") {
  try {
    const prev: RecentEntry[] = JSON.parse(localStorage.getItem("ga-recent") || "[]");
    const next = [{ u, n, ic, t: Date.now() }, ...prev.filter(x => x.u !== u)].slice(0, 8);
    localStorage.setItem("ga-recent", JSON.stringify(next));
  } catch {
    /* private mode */
  }
}
