import type { ArchiveEntry, Entry } from "./types";

export interface ArchiveIndex {
  byDir: Map<string, Entry[]>;
  allEntries: ArchiveEntry[];
  truncated: boolean;
}

function normArchivePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+|\/+$/g, "");
}

export function buildArchiveIndex(entries: ArchiveEntry[], truncated: boolean): ArchiveIndex {
  const folderSet = new Map<string, { mtime: number }>();
  const childrenByDir = new Map<string, Map<string, Entry>>();

  const ensureDir = (dirPath: string, mtime: number) => {
    if (!dirPath) return;
    const parts = dirPath.split("/").filter(Boolean);
    let cur = "";
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      if (seg === "." || seg === "..") continue;
      const parentDir = cur;
      cur = cur ? `${cur}/${seg}` : seg;
      if (!folderSet.has(cur)) {
        folderSet.set(cur, { mtime });
      }
      if (!childrenByDir.has(parentDir)) childrenByDir.set(parentDir, new Map());
      const map = childrenByDir.get(parentDir)!;
      if (!map.has(seg)) {
        map.set(seg, {
          name: seg,
          dir: true,
          size: 0,
          mtime,
          type: "inode/directory",
          archiveEntry: cur,
        });
      }
    }
  };

  for (const raw of entries) {
    const clean = normArchivePath(raw.path);
    if (!clean) continue;
    const parts = clean.split("/").filter(Boolean);
    if (!parts.length) continue;
    const name = parts[parts.length - 1];
    if (name === "." || name === "..") continue;
    const parentDir = parts.slice(0, -1).join("/");

    if (parentDir) ensureDir(parentDir, raw.mtime || 0);

    if (raw.dir) {
      ensureDir(clean, raw.mtime || 0);
    } else {
      if (!childrenByDir.has(parentDir)) childrenByDir.set(parentDir, new Map());
      const map = childrenByDir.get(parentDir)!;
      map.set(name, {
        name,
        dir: false,
        size: raw.size || 0,
        mtime: raw.mtime || 0,
        type: raw.type || "",
        archiveEntry: clean,
      });
    }
  }

  const byDir = new Map<string, Entry[]>();
  for (const [dir, map] of childrenByDir.entries()) {
    byDir.set(dir, [...map.values()]);
  }
  if (!byDir.has("")) byDir.set("", []);

  return { byDir, allEntries: entries, truncated };
}

export function listArchiveDir(index: ArchiveIndex, innerPath: string): Entry[] {
  const clean = normArchivePath(innerPath);
  return index.byDir.get(clean) || [];
}
