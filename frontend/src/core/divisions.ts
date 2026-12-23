// The organisation's divisions, from settings.json (structure.divisions). Filled once by the store when /api/me arrives;
// the lists are changed in place, so every page that imports them sees the current names.
export const DIV: Record<string, string> = { "": "Head office" };
export const DIVS: [string, string][] = [["", "Whole group"]];

export function setDivisions(list?: { key: string; name: string }[]) {
  for (const k of Object.keys(DIV)) if (k) delete DIV[k];
  DIVS.length = 1;
  for (const d of list || []) {
    DIV[d.key] = d.name;
    DIVS.push([d.key, d.name]);
  }
}
export const divName = (d: string) => DIVS.find(([k]) => k === d)?.[1] || d || "Whole group";
