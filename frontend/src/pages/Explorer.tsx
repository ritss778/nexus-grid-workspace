import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
  type TouchEvent,
} from "react";
import { useNavigate } from "react-router-dom";
import { EmptyState, Icon } from "../components/bits";
import { Modal, PageHeader, Skeleton, useWide } from "../components/ui";
import { ProgressButton, type ProgressState, useMenuHighlight } from "../motion";
import { useApp } from "../store";
import { buildArchiveIndex, listArchiveDir, type ArchiveIndex } from "./explorer/archive";
import { BulkRenameModal } from "./explorer/BulkRenameModal";
import { DirectLook } from "./explorer/DirectLook";
import { DiskUsageModal } from "./explorer/DiskUsageModal";
import {
  ExtractToModal,
  NetHelp,
  QuickSearchPalette,
  SettingsPopover,
  ShortcutsModal,
} from "./explorer/Modals";
import { ArchivePasswordModal, CompareModal, CompressModal, DuplicatesModal, type CmpSide, type FileCommand } from "./explorer/Tools";
import { PreviewPane, ShelfDrawer } from "./explorer/PreviewAndShelf";
import {
  PC_API,
  apiFor,
  isPc,
  jgetFrom,
  writeHeaders,
  type PcInfo,
  OFFICE_RE,
  TAG_COLOURS,
  dashboardTheme,
  archiveFileUrl,
  basename,
  buildUncPath,
  docUrl,
  extOf,
  fileUrl,
  formatSize,
  formatWhen,
  isArchiveName,
  jget,
  jpost,
  join,
  kindOf,
  newPane,
  officeApp,
  parent,
  tagKey,
  themeVarsStyle,
  type ArchiveEntry,
  type Entry,
  type FileError,
  type Fav,
  type FolderSizeInfo,
  type GroupBy,
  type NetLoc,
  type Pane,
  type Place,
  type ShelfItem,
  type SortKey,
  type TabSession,
  type TagColour,
  type TrashItem,
  type UndoOp,
  type ViewMode,
  type Xfer,
} from "./explorer/types";
import { PaneContentView } from "./explorer/Views";
import "./explorer/rusty.css";

const LS_SESSION = "nexus-rf-session";
const LS_VIEW = "nexus-rf-view";
const LS_GROUP = "nexus-rf-group";
const LS_PREVIEW = "nexus-rf-preview";
const LS_SHELF = "nexus-rf-shelf";
const LS_FAVS = "nexus-files-favs";
const LS_NET = "nexus-files-net";
const LS_RECENT = "nexus-files-recent";
const DT = "application/x-nexus-files";
const DT_TAB = "application/x-nexus-tab";

const makeId = () => Math.random().toString(36).slice(2, 9);

interface SavedSession {
  tabs: { id: string; place: string; path: string; label: string }[];
  activeTabId: string;
  dualPane: boolean;
  secondPane: { place: string; path: string };
}

export interface ExplorerProps {
  onDevice?: () => void;
  active?: boolean;
  initPlace?: string;
  initPath?: string;
  onWhere?: (w: { place: string; path: string; label: string }) => void;
  headerExtra?: ReactNode;
  /** Inside another page (e.g. the IT console): no URL changes and no saved session/recent folders. */
  embedded?: boolean;
  /** Show only the folders of this Windows PC (device id), loaded as IT. */
  lockDevice?: string;
}

const PC_FOLDER_ICON: Record<string, string> = {
  Desktop: "monitor", Documents: "file-text", Downloads: "download", Pictures: "file-image", Music: "music", Videos: "file-video",
};

export default function Explorer({
  onDevice,
  active = true,
  initPlace,
  initPath,
  onWhere,
  headerExtra,
  embedded = false,
  lockDevice,
}: ExplorerProps = {}) {
  useWide();
  const { toast } = useApp();
  const nav = useNavigate();

  const [places, setPlaces] = useState<Place[] | null>(null);
  const [perr, setPerr] = useState("");
  // Windows PCs (NEXUS-GRID agent): my own PC for everyone; IT can add any PC they manage
  const [pcs, setPcs] = useState<PcInfo[]>([]);
  const [pcIt, setPcIt] = useState(false);
  const [pcPick, setPcPick] = useState(false);
  const [pcQ, setPcQ] = useState("");

  // Theme & UI preferences
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => { const on = () => setThemeTick(n => n + 1); window.addEventListener("ga-appearance", on); return () => window.removeEventListener("ga-appearance", on); }, []);
  const theme = useMemo(() => dashboardTheme(), [themeTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const themeStyle = useMemo(() => themeVarsStyle(theme), [theme]);

  const [view, setView] = useState<ViewMode>(() => {
    try { return (localStorage.getItem(LS_VIEW) as ViewMode) || "details"; } catch { return "details"; }
  });
  const [groupBy, setGroupBy] = useState<GroupBy>(() => {
    try { return (localStorage.getItem(LS_GROUP) as GroupBy) || "none"; } catch { return "none"; }
  });
  const [sort, setSort] = useState<[SortKey, boolean]>(["name", true]);
  const [filter, setFilter] = useState("");
  const [showPreview, setShowPreview] = useState(() => {
    try { return localStorage.getItem(LS_PREVIEW) === "1"; } catch { return false; }
  });
  const [showShelf, setShowShelf] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [mobileSide, setMobileSide] = useState(false);

  // Tabs & Dual pane
  const [tabs, setTabs] = useState<TabSession[]>(() => {
    const id = makeId();
    return [{ id, label: "Files", pane: newPane() }];
  });
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0].id);
  const [dualPane, setDualPane] = useState(false);
  const [secondPane, setSecondPane] = useState<Pane>(() => newPane());
  const [actPane, setActPane] = useState<0 | 1>(0);

  // Persistent collections
  const [favs, setFavs] = useState<Fav[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(LS_FAVS) || "[]");
      return Array.isArray(raw)
        ? raw.filter((x): x is Fav => !!x && typeof x.place === "string" && typeof x.path === "string")
        : [];
    } catch {
      return [];
    }
  });
  const [nets, setNets] = useState<NetLoc[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(LS_NET) || "[]");
      return Array.isArray(raw)
        ? raw.filter((x): x is NetLoc => !!x && typeof x.label === "string" && typeof x.addr === "string")
        : [];
    } catch {
      return [];
    }
  });
  const [recent, setRecent] = useState<Fav[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(LS_RECENT) || "[]");
      return Array.isArray(raw)
        ? raw.filter((x): x is Fav => !!x && typeof x.place === "string" && typeof x.path === "string")
        : [];
    } catch {
      return [];
    }
  });
  const [shelf, setShelf] = useState<ShelfItem[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(LS_SHELF) || "[]");
      return Array.isArray(raw)
        ? raw.filter((x): x is ShelfItem => !!x && typeof x.place === "string" && typeof x.path === "string")
        : [];
    } catch {
      return [];
    }
  });

  // Tags, Trash, Folder sizes, Transfers, Archives
  const [tags, setTags] = useState<Record<string, string>>({});
  const [trashItems, setTrashItems] = useState<TrashItem[]>([]);
  const [trashDays, setTrashDays] = useState(30);
  const [trashSel, setTrashSel] = useState<Set<string>>(new Set());
  const [trashLoading, setTrashLoading] = useState(false);
  const [folderSizes, setFolderSizes] = useState<Record<string, FolderSizeInfo>>({});
  const [sizingBusy, setSizingBusy] = useState(false);
  const [xfers, setXfers] = useState<Xfer[]>([]);
  const xid = useRef(0);
  const archiveCache = useRef<Map<string, ArchiveIndex>>(new Map());
  const rfMenuRef = useRef<HTMLDivElement>(null);
  const [uploadDone, setUploadDone] = useState(false);
  const wasUploading = useRef(false);
  const activeUploads = xfers.filter((x) => x.state === "queued" || x.state === "up");
  const uploadState: ProgressState = activeUploads.length > 0 ? "running" : uploadDone ? "done" : "idle";
  const uploadTotalBytes = activeUploads.reduce((s, x) => s + (x.size || 0), 0);
  const uploadDoneBytes = activeUploads.reduce((s, x) => s + (x.done || 0), 0);
  const uploadPct = activeUploads.length > 0 && uploadTotalBytes > 0 ? Math.min(100, Math.round((uploadDoneBytes / uploadTotalBytes) * 100)) : null;

  useEffect(() => {
    if (activeUploads.length > 0) {
      wasUploading.current = true;
      setUploadDone(false);
    } else if (wasUploading.current) {
      wasUploading.current = false;
      if (xfers.some((x) => x.state === "ok")) {
        setUploadDone(true);
        const t = window.setTimeout(() => setUploadDone(false), 950);
        return () => window.clearTimeout(t);
      }
    }
  }, [activeUploads.length, xfers]);

  useMenuHighlight(rfMenuRef, ".rf-menu-btn");

  // Undo / Redo
  const [undoStack, setUndoStack] = useState<UndoOp[]>([]);
  const [redoStack, setRedoStack] = useState<UndoOp[]>([]);

  // Clipboard, Drag, Context Menu, Modals, DirectLook
  const [clip, setClip] = useState<{ op: "cut" | "copy"; place: string; paths: string[] } | null>(null);
  const [dropOn, setDropOn] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number; pane: 0 | 1; entry: Entry | null } | null>(null);
  const [editingCrumb, setEditingCrumb] = useState<0 | 1 | null>(null);
  const [crumbInput, setCrumbInput] = useState("");

  const [dlg, setDlg] = useState<{
    kind: "rename" | "mkdir" | "delete" | "perm-delete" | "replace" | "purge-sel" | "purge-all";
    pane: 0 | 1;
    entry?: Entry;
    names?: string[];
    ids?: string[];
    resolve?: (v: boolean) => void;
  } | null>(null);
  const [dlgText, setDlgText] = useState("");
  const [netDlg, setNetDlg] = useState<{ label: string; addr: string; smb?: string; add?: boolean } | null>(null);
  const [bulkDlg, setBulkDlg] = useState<{ pane: 0 | 1; items: { entry: Entry; fullPath: string }[] } | null>(null);
  const [usageDlg, setUsageDlg] = useState<{ place: string; path: string } | null>(null);
  const [extractDlg, setExtractDlg] = useState<{
    place: string;
    archivePath: string;
    archiveName: string;
    defaultDir: string;
    entries?: string[];
  } | null>(null);
  const [directLook, setDirectLook] = useState<{
    pane: 0 | 1;
    entry: Entry | null;
    diffPair?: [Entry, Entry] | null;
  } | null>(null);
  const [quickSearch, setQuickSearch] = useState(false);
  const [zipDlg, setZipDlg] = useState<{ place: string; path: string; names: string[]; suggested: string } | null>(null);
  const [pwDlg, setPwDlg] = useState<{ place: string; path: string; wrong: boolean; then: () => void } | null>(null);
  const [cmpDlg, setCmpDlg] = useState<{ left: CmpSide; right: CmpSide } | null>(null);
  const [dupDlg, setDupDlg] = useState<{ place: string; path: string; label: string; writable: boolean } | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Refs for latest state in event listeners / async handlers
  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) || tabs[0],
    [tabs, activeTabId]
  );
  const panes: [Pane, Pane] = [activeTab.pane, secondPane];
  const cur = panes[actPane] || panes[0];

  const placesMap = useMemo(() => {
    const m = new Map<string, string>();
    (places || []).forEach((p) => m.set(p.key, p.label));
    return m;
  }, [places]);
  const placeLabel = useCallback((k: string) => placesMap.get(k) || k, [placesMap]);

  // Persist preferences
  useEffect(() => {
    try {
      localStorage.setItem(LS_VIEW, view);
      localStorage.setItem(LS_GROUP, groupBy);
      localStorage.setItem(LS_PREVIEW, showPreview ? "1" : "0");
      localStorage.setItem(LS_FAVS, JSON.stringify(favs));
      localStorage.setItem(LS_NET, JSON.stringify(nets));
      localStorage.setItem(LS_SHELF, JSON.stringify(shelf));
    } catch {
      /* private mode */
    }
  }, [view, groupBy, showPreview, favs, nets, shelf]);

  useEffect(() => {
    if (!places || embedded) return;
    try {
      const sess: SavedSession = {
        tabs: tabs.map((t) => ({
          id: t.id,
          place: t.pane.place || places[0]?.key || "",
          path: t.pane.path,
          label: t.label,
        })),
        activeTabId,
        dualPane,
        secondPane: { place: secondPane.place || places[0]?.key || "", path: secondPane.path },
      };
      localStorage.setItem(LS_SESSION, JSON.stringify(sess));
    } catch {
      /* ignore */
    }
  }, [tabs, activeTabId, dualPane, secondPane.place, secondPane.path, places, embedded]);

  // Helper to update either pane 0 (active tab) or pane 1 (secondPane), or a specific tab by id
  const updPane = useCallback(
    (i: 0 | 1, f: (p: Pane) => Pane) => {
      if (i === 0) {
        setTabs((ts) =>
          ts.map((t) => {
            if (t.id !== activeTabId) return t;
            const np = f(t.pane);
            const lbl =
              np.special?.kind === "tags"
                ? "Tags"
                : np.special?.kind === "trash"
                ? "Recycle bin"
                : np.archive
                ? basename(np.archive.archivePath)
                : np.path
                ? basename(np.path)
                : placesMap.get(np.place) || np.place || t.label;
            return { ...t, label: lbl, pane: np };
          })
        );
      } else {
        setSecondPane((p) => f(p));
      }
    },
    [activeTabId, placesMap]
  );

  const updTabPane = useCallback(
    (tabId: string, f: (p: Pane) => Pane) => {
      setTabs((ts) =>
        ts.map((t) => {
          if (t.id !== tabId) return t;
          const np = f(t.pane);
          const lbl =
            np.special?.kind === "tags"
              ? "Tags"
              : np.special?.kind === "trash"
              ? "Recycle bin"
              : np.archive
              ? basename(np.archive.archivePath)
              : np.path
              ? basename(np.path)
              : placesMap.get(np.place) || np.place || t.label;
          return { ...t, label: lbl, pane: np };
        })
      );
    },
    [placesMap]
  );

  const loadTags = useCallback(async () => {
    try {
      const r = await jget<{ tags: Record<string, string> }>("/tags");
      setTags(r.tags || {});
    } catch {
      /* ignore */
    }
  }, []);

  const trashSeqRef = useRef(0);
  const tabLoadSeqRef = useRef<Map<string, number>>(new Map());
  const pane1LoadSeqRef = useRef(0);
  const archiveSeqRef = useRef<[number, number]>([0, 0]);
  const searchSeqRef = useRef<[number, number]>([0, 0]);
  const [dlgBusy, setDlgBusy] = useState(false);
  const [restoringIds, setRestoringIds] = useState<Set<string>>(() => new Set());
  const [searchDrafts, setSearchDrafts] = useState<[string, string]>(["", ""]);
  const undoBusyRef = useRef(false);
  const undoStackRef = useRef<UndoOp[]>([]);
  const redoStackRef = useRef<UndoOp[]>([]);
  const replaceQueueRef = useRef<{ pane: 0 | 1; name: string; resolve: (ok: boolean) => void }[]>([]);
  const showNextReplace = useCallback(() => {
    const next = replaceQueueRef.current[0];
    if (next) {
      setDlg({
        kind: "replace",
        pane: next.pane,
        names: [next.name],
        resolve: (ok: boolean) => {
          replaceQueueRef.current.shift();
          next.resolve(ok);
          if (replaceQueueRef.current.length > 0) showNextReplace();
          else setDlg(null);
        },
      });
    }
  }, []);
  const askReplace = useCallback(
    (pane: 0 | 1, name: string) =>
      new Promise<boolean>((resolve) => {
        replaceQueueRef.current.push({ pane, name, resolve });
        if (replaceQueueRef.current.length === 1) showNextReplace();
      }),
    [showNextReplace]
  );

  const loadTrash = useCallback(async () => {
    const seq = ++trashSeqRef.current;
    setTrashLoading(true);
    try {
      const r = await jget<{ items: TrashItem[]; days?: number }>("/trash");
      if (seq !== trashSeqRef.current) return;
      setTrashItems(r.items || []);
      if (r.days) setTrashDays(r.days);
      setTrashSel((prev) => new Set([...prev].filter((id) => (r.items || []).some((x) => x.id === id))));
    } catch (e) {
      if (seq !== trashSeqRef.current) return;
      toast((e as Error).message);
    } finally {
      if (seq === trashSeqRef.current) setTrashLoading(false);
    }
  }, [toast]);

  const loadDirIntoTab = useCallback(
    async (tabId: string, place: string, path: string) => {
      const seq = (tabLoadSeqRef.current.get(tabId) || 0) + 1;
      tabLoadSeqRef.current.set(tabId, seq);
      if (tabId === activeTabId) setSearchDrafts((d) => ["", d[1]]);
      updTabPane(tabId, (p) => ({
        ...p,
        place,
        path,
        items: null,
        err: "",
        search: "",
        results: null,
        archive: null,
        special: null,
      }));
      const t0 = performance.now();
      try {
        const r = await jget<{ items: Entry[]; writable: boolean; free: number }>(
          `/list?place=${encodeURIComponent(place)}&path=${encodeURIComponent(path)}`
        );
        if (tabLoadSeqRef.current.get(tabId) !== seq) return;
        const ms = Math.max(1, Math.round(performance.now() - t0));
        const clean = r.items.filter((e) => !e.name.startsWith("."));
        updTabPane(tabId, (p) =>
          p.place === place && p.path === path && !p.archive && !p.special
            ? {
                ...p,
                items: clean,
                writable: r.writable,
                free: r.free,
                loadMs: ms,
                sel: new Set([...p.sel].filter((n) => clean.some((e) => e.name === n))),
              }
            : p
        );
      } catch (e) {
        if (tabLoadSeqRef.current.get(tabId) !== seq) return;
        updTabPane(tabId, (p) => ({ ...p, items: [], err: (e as Error).message, loadMs: null }));
      }
    },
    [updTabPane, activeTabId]
  );

  const loadDir = useCallback(
    async (i: 0 | 1, place: string, path: string) => {
      if (i === 0) {
        return loadDirIntoTab(activeTabId, place, path);
      }
      const seq = ++pane1LoadSeqRef.current;
      setSearchDrafts((d) => [d[0], ""]);
      updPane(1, (p) => ({
        ...p,
        place,
        path,
        items: null,
        err: "",
        search: "",
        results: null,
        archive: null,
        special: null,
      }));
      const t0 = performance.now();
      try {
        const r = await jget<{ items: Entry[]; writable: boolean; free: number }>(
          `/list?place=${encodeURIComponent(place)}&path=${encodeURIComponent(path)}`
        );
        if (seq !== pane1LoadSeqRef.current) return;
        const ms = Math.max(1, Math.round(performance.now() - t0));
        const clean = r.items.filter((e) => !e.name.startsWith("."));
        updPane(1, (p) =>
          p.place === place && p.path === path && !p.archive && !p.special
            ? {
                ...p,
                items: clean,
                writable: r.writable,
                free: r.free,
                loadMs: ms,
                sel: new Set([...p.sel].filter((n) => clean.some((e) => e.name === n))),
              }
            : p
        );
      } catch (e) {
        if (seq !== pane1LoadSeqRef.current) return;
        updPane(1, (p) => ({ ...p, items: [], err: (e as Error).message, loadMs: null }));
      }
    },
    [activeTabId, loadDirIntoTab, updPane]
  );

  const loadArchiveRef = useRef<(i: 0 | 1, place: string, archivePath: string, innerPath: string) => unknown>(() => undefined);
  const loadArchive = useCallback(
    async (i: 0 | 1, place: string, archivePath: string, innerPath = "") => {
      if (isPc(place) && !/\.zip$/i.test(archivePath)) {
        toast("Only .zip files open like folders on a PC. Copy it to the NAS to open it.");
        return;
      }
      const seq = ++archiveSeqRef.current[i];
      setSearchDrafts((d) => (i === 0 ? ["", d[1]] : [d[0], ""]));
      const cKey = tagKey(place, archivePath);
      updPane(i, (p) => ({
        ...p,
        place,
        path: parent(archivePath),
        items: null,
        err: "",
        writable: false,
        search: "",
        results: null,
        special: null,
        archive: { place, archivePath, innerPath },
      }));
      const t0 = performance.now();
      try {
        let index = archiveCache.current.get(cKey);
        if (!index) {
          const r = await jget<{ entries: ArchiveEntry[]; truncated: boolean }>(
            `/archive/list?place=${encodeURIComponent(place)}&path=${encodeURIComponent(archivePath)}`
          );
          if (seq !== archiveSeqRef.current[i]) return;
          index = buildArchiveIndex(r.entries || [], !!r.truncated);
          archiveCache.current.set(cKey, index);
        }
        const ms = Math.max(1, Math.round(performance.now() - t0));
        const items = listArchiveDir(index, innerPath);
        updPane(i, (p) =>
          p.archive?.place === place &&
          p.archive?.archivePath === archivePath &&
          p.archive?.innerPath === innerPath
            ? {
                ...p,
                items,
                writable: false,
                loadMs: ms,
                sel: new Set(),
                archive: { place, archivePath, innerPath, truncated: index!.truncated },
              }
            : p
        );
      } catch (e) {
        if (seq !== archiveSeqRef.current[i]) return;
        updPane(i, (p) => ({ ...p, items: [], err: (e as Error).message, loadMs: null }));
        const need = (e as FileError).password;
        if (need) setPwDlg({ place, path: archivePath, wrong: need === "wrong", then: () => void loadArchiveRef.current(i, place, archivePath, innerPath) });
      }
    },
    [updPane, toast]
  );
  loadArchiveRef.current = loadArchive;

  // Initial load of places + restore saved session
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;

    if (!lockDevice) loadTags();
    const nasReq = lockDevice ? Promise.resolve({ places: [] as Place[] }) : jget<{ places: Place[] }>("/places");
    const pcReq = jgetFrom<{ places: Place[] }>(PC_API, lockDevice ? `/places?device=${encodeURIComponent(lockDevice)}` : "/places")
      .then((x) => ({ places: (x.places || []).filter((pl) => !lockDevice || pl.key.startsWith(`pc:${lockDevice}:`)) }))
      .catch(() => ({ places: [] as Place[] }));
    if (!lockDevice)
      jgetFrom<{ pcs: PcInfo[]; it: boolean }>(PC_API, "/pcs")
        .then((x) => { setPcs(x.pcs || []); setPcIt(!!x.it); })
        .catch(() => undefined);
    Promise.all([nasReq, pcReq])
      .then(([nasR, pcR]) => ({ places: [...nasR.places, ...pcR.places] }))
      .then((r) => {
        if (lockDevice && !r.places.length) {
          setPlaces([]);
          setPerr("Nobody is signed in to this PC right now, so there are no folders to open.");
          return;
        }
        setPlaces(r.places);
        if (!r.places.length) return;
        const validPlace = (pl?: string) =>
          pl && r.places.some((x) => x.key === pl) ? pl : r.places[0].key;
        const u = new URLSearchParams(location.search);
        const urlPlace = u.get("place");
        const urlPath = u.get("path") || "";

        let restored: SavedSession | null = null;
        if (!initPlace && !urlPlace && !embedded) {
          try {
            const raw = JSON.parse(localStorage.getItem(LS_SESSION) || "null");
            if (raw && Array.isArray(raw.tabs) && raw.tabs.length) restored = raw;
          } catch {
            /* ignore */
          }
        }

        if (restored) {
          const nextTabs: TabSession[] = restored.tabs.map((st) => {
            const pl = validPlace(st.place);
            const pa = st.path || "";
            const lbl =
              st.label ||
              (pa ? basename(pa) : r.places.find((x) => x.key === pl)?.label || pl);
            return { id: st.id || makeId(), label: lbl, pane: newPane(pl, pa) };
          });
          const actId = nextTabs.some((t) => t.id === restored!.activeTabId)
            ? restored!.activeTabId
            : nextTabs[0].id;
          setTabs(nextTabs);
          setActiveTabId(actId);
          const dual = !!restored.dualPane;
          setDualPane(dual);
          const spPl = validPlace(restored.secondPane?.place);
          const spPa = restored.secondPane?.path || "";
          setSecondPane(newPane(spPl, spPa));

          // Load active tab immediately (and second pane if dual); other tabs load when switched to if items===null
          const actTab = nextTabs.find((t) => t.id === actId) || nextTabs[0];
          loadDirIntoTab(actTab.id, actTab.pane.place, actTab.pane.path);
          if (dual) loadDir(1, spPl, spPa);
        } else {
          const pl = validPlace(initPlace ?? (urlPlace || undefined));
          const pa = initPath ?? urlPath;
          const lbl = pa ? basename(pa) : r.places.find((x) => x.key === pl)?.label || pl;
          const id = tabs[0].id;
          setTabs([{ id, label: lbl, pane: newPane(pl, pa) }]);
          setActiveTabId(id);
          setSecondPane(newPane(pl, pa));
          loadDirIntoTab(id, pl, pa);
        }
      })
      .catch((e) => setPerr((e as Error).message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Lazy-load any restored tab when it becomes active
  useEffect(() => {
    if (!places || !activeTab) return;
    if (
      activeTab.pane.place &&
      activeTab.pane.items === null &&
      !activeTab.pane.err &&
      !activeTab.pane.archive &&
      !activeTab.pane.special
    ) {
      loadDirIntoTab(activeTab.id, activeTab.pane.place, activeTab.pane.path);
    }
  }, [activeTabId, places]); // eslint-disable-line react-hooks/exhaustive-deps

  // When dual pane turns on, ensure secondPane is loaded
  useEffect(() => {
    if (dualPane && places && secondPane.items === null && !secondPane.special && !secondPane.archive) {
      const pl = secondPane.place || cur.place || places[0]?.key || "";
      const pa = secondPane.place ? secondPane.path : cur.path;
      if (pl) loadDir(1, pl, pa);
    }
    if (!dualPane && actPane === 1) setActPane(0);
  }, [dualPane]); // eslint-disable-line react-hooks/exhaustive-deps

  // Track recent folders, URL history, and parent Files.tsx onWhere
  useEffect(() => {
    if (embedded || !cur.place || cur.special || cur.archive || !cur.path) return;
    setRecent((r) => {
      const n = [
        { place: cur.place, path: cur.path, label: basename(cur.path) || cur.path },
        ...r.filter((x) => !(x.place === cur.place && x.path === cur.path)),
      ].slice(0, 10);
      try {
        localStorage.setItem(LS_RECENT, JSON.stringify(n));
      } catch {
        /* ignore */
      }
      return n;
    });
  }, [cur.place, cur.path, cur.special, cur.archive, embedded]);

  useEffect(() => {
    if (cur.place && !cur.special && active && !embedded) {
      history.replaceState(
        null,
        "",
        `/explorer?place=${encodeURIComponent(cur.place)}${cur.path ? `&path=${encodeURIComponent(cur.path)}` : ""}`
      );
    }
  }, [cur.place, cur.path, cur.special, active, embedded]);

  useEffect(() => {
    if (cur.place && places && !cur.special) {
      onWhere?.({
        place: cur.place,
        path: cur.path,
        label: cur.archive
          ? basename(cur.archive.archivePath)
          : basename(cur.path) || placeLabel(cur.place),
      });
    }
  }, [cur.place, cur.path, cur.archive, cur.special, places]); // eslint-disable-line react-hooks/exhaustive-deps

  // Navigation helpers (supports history across normal folders and archives!)
  const encodeHist = (p: Pane) =>
    p.archive
      ? `A\n${p.archive.place}\n${p.archive.archivePath}\n${p.archive.innerPath}`
      : `D\n${p.place}\n${p.path}`;

  const applyHist = (i: 0 | 1, token: string, nextBack: string[], nextFwd: string[]) => {
    const parts = token.split("\n");
    if (parts[0] === "A") {
      const [, pl, ap, ip] = parts;
      updPane(i, (x) => ({ ...x, back: nextBack, fwd: nextFwd, sel: new Set() }));
      loadArchive(i, pl, ap, ip);
    } else {
      const [, pl, pa] = parts;
      updPane(i, (x) => ({ ...x, back: nextBack, fwd: nextFwd, sel: new Set() }));
      loadDir(i, pl, pa);
    }
  };

  const go = useCallback(
    (i: 0 | 1, place: string, path: string) => {
      const p = i === 0 ? activeTab.pane : secondPane;
      const hist = p.special ? p.back : [...p.back, encodeHist(p)].slice(-50);
      updPane(i, (x) => ({ ...x, back: hist, fwd: [], sel: new Set() }));
      loadDir(i, place, path);
    },
    [activeTab.pane, secondPane, updPane, loadDir]
  );

  const goArchive = useCallback(
    (i: 0 | 1, place: string, archivePath: string, innerPath = "") => {
      const p = i === 0 ? activeTab.pane : secondPane;
      const hist = p.special ? p.back : [...p.back, encodeHist(p)].slice(-50);
      updPane(i, (x) => ({ ...x, back: hist, fwd: [], sel: new Set() }));
      loadArchive(i, place, archivePath, innerPath);
    },
    [activeTab.pane, secondPane, updPane, loadArchive]
  );

  const goBack = useCallback(
    (i: 0 | 1) => {
      const p = i === 0 ? activeTab.pane : secondPane;
      const b = p.back[p.back.length - 1];
      if (!b) return;
      const curTok = encodeHist(p);
      applyHist(i, b, p.back.slice(0, -1), p.special ? p.fwd : [curTok, ...p.fwd]);
    },
    [activeTab.pane, secondPane] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const goFwd = useCallback(
    (i: 0 | 1) => {
      const p = i === 0 ? activeTab.pane : secondPane;
      const f = p.fwd[0];
      if (!f) return;
      const curTok = encodeHist(p);
      applyHist(i, f, [...p.back, curTok], p.fwd.slice(1));
    },
    [activeTab.pane, secondPane] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const goUp = useCallback(
    (i: 0 | 1) => {
      const p = i === 0 ? activeTab.pane : secondPane;
      if (p.special) return;
      if (p.archive) {
        if (p.archive.innerPath) {
          goArchive(i, p.archive.place, p.archive.archivePath, parent(p.archive.innerPath));
        } else {
          go(i, p.archive.place, parent(p.archive.archivePath));
        }
        return;
      }
      if (p.path) go(i, p.place, parent(p.path));
    },
    [activeTab.pane, secondPane, go, goArchive]
  );

  const refresh = useCallback(
    (i: 0 | 1 = actPane) => {
      const target = i === 0 ? activeTab.pane : secondPane;
      if (target.special?.kind === "trash") {
        loadTrash();
        return;
      }
      if (target.special?.kind === "tags") {
        loadTags();
        return;
      }
      if (target.archive) {
        archiveCache.current.delete(tagKey(target.archive.place, target.archive.archivePath));
        loadArchive(i, target.archive.place, target.archive.archivePath, target.archive.innerPath);
        return;
      }
      if (target.place) loadDir(i, target.place, target.path);
      if (dualPane) {
        const otherIdx: 0 | 1 = i === 0 ? 1 : 0;
        const other = otherIdx === 0 ? activeTab.pane : secondPane;
        if (!other.special && !other.archive && other.place === target.place && other.path === target.path) {
          loadDir(otherIdx, other.place, other.path);
        }
      }
    },
    [actPane, activeTab.pane, secondPane, dualPane, loadDir, loadArchive, loadTrash, loadTags]
  );

  const refreshAllVisible = useCallback(() => {
    loadTags();
    if (!activeTab.pane.special && !activeTab.pane.archive && activeTab.pane.place) {
      loadDir(0, activeTab.pane.place, activeTab.pane.path);
    }
    if (dualPane && !secondPane.special && !secondPane.archive && secondPane.place) {
      loadDir(1, secondPane.place, secondPane.path);
    }
    if (activeTab.pane.special?.kind === "trash" || secondPane.special?.kind === "trash") {
      loadTrash();
    }
  }, [activeTab.pane, secondPane, dualPane, loadDir, loadTags, loadTrash]);

  // Tab management
  const addTab = useCallback(
    (place?: string, path = "") => {
      const pl = place || cur.place || places?.[0]?.key || "";
      const id = makeId();
      const lbl = path ? basename(path) : placeLabel(pl) || "Files";
      const tab: TabSession = { id, label: lbl, pane: newPane(pl, path) };
      setTabs((ts) => [...ts, tab]);
      setActiveTabId(id);
      setActPane(0);
      if (pl) loadDirIntoTab(id, pl, path);
    },
    [cur.place, places, placeLabel, loadDirIntoTab]
  );

  const closeTab = useCallback(
    (id: string) => {
      if (tabs.length <= 1) {
        const pl = places?.[0]?.key || cur.place || "";
        const freshId = makeId();
        const fresh: TabSession = { id: freshId, label: placeLabel(pl) || "Files", pane: newPane(pl, "") };
        setTabs([fresh]);
        setActiveTabId(freshId);
        if (pl) loadDirIntoTab(freshId, pl, "");
        return;
      }
      const idx = tabs.findIndex((t) => t.id === id);
      const next = tabs.filter((t) => t.id !== id);
      setTabs(next);
      if (id === activeTabId) {
        const pick = next[Math.max(0, idx - 1)];
        setActiveTabId(pick.id);
      }
    },
    [tabs, activeTabId, places, cur.place, placeLabel, loadDirIntoTab]
  );

  const openSpecialTags = useCallback(
    (colour: string | null = null) => {
      updPane(actPane, (p) => ({
        ...p,
        special: { kind: "tags", colour },
        archive: null,
        err: "",
        search: "",
        results: null,
        sel: new Set(),
      }));
      loadTags();
    },
    [actPane, updPane, loadTags]
  );

  const openSpecialTrash = useCallback(() => {
    updPane(actPane, (p) => ({
      ...p,
      special: { kind: "trash" },
      archive: null,
      err: "",
      search: "",
      results: null,
      sel: new Set(),
    }));
    loadTrash();
  }, [actPane, updPane, loadTrash]);

  // Item path / key / sorting / filtering
  const pathOf = useCallback((p: Pane, e: Entry): string => {
    if (e.vPath !== undefined) return e.vPath;
    if (e.archiveEntry !== undefined) return e.archiveEntry;
    return e.rel !== undefined ? join(p.path, e.rel) : join(p.path, e.name);
  }, []);

  const itemKey = useCallback((e: Entry): string => {
    return e.vPath ? `${e.vPlace}|${e.vPath}` : e.archiveEntry ?? e.rel ?? e.name;
  }, []);

  const shown = useCallback(
    (p: Pane): Entry[] => {
      let src: Entry[];
      if (p.special?.kind === "tags") {
        const wantCol = p.special.colour;
        src = Object.entries(tags)
          .filter(([, col]) => !wantCol || col === wantCol)
          .map(([k]) => {
            const sep = k.indexOf("|");
            const vPlace = sep >= 0 ? k.slice(0, sep) : "";
            const vPath = sep >= 0 ? k.slice(sep + 1) : k;
            return {
              name: basename(vPath) || vPath,
              dir: false,
              size: 0,
              mtime: 0,
              type: "",
              vPlace,
              vPath,
            };
          });
      } else {
        src = p.results || p.items || [];
      }

      const f = filter.trim().toLowerCase();
      const filtered = src.filter((e) => {
        if (e.name.startsWith(".")) return false;
        if (!f) return true;
        return (e.rel ?? e.name).toLowerCase().includes(f);
      });

      const [k, asc] = sort;
      const m = asc ? 1 : -1;
      return filtered.slice().sort((a, b) => {
        if (a.dir !== b.dir) return a.dir ? -1 : 1;
        if (k === "name") return m * a.name.localeCompare(b.name, undefined, { numeric: true });
        if (k === "size") {
          const sa = a.dir ? folderSizes[tagKey(a.vPlace || p.place, a.vPath ?? pathOf(p, a))]?.bytes ?? -1 : a.size;
          const sb = b.dir ? folderSizes[tagKey(b.vPlace || p.place, b.vPath ?? pathOf(p, b))]?.bytes ?? -1 : b.size;
          return m * (sa - sb || a.name.localeCompare(b.name, undefined, { numeric: true }));
        }
        if (k === "mtime") return m * (a.mtime - b.mtime);
        if (k === "tag") {
          const ta = tags[tagKey(a.vPlace || p.place, a.vPath ?? pathOf(p, a))] || "zzz";
          const tb = tags[tagKey(b.vPlace || p.place, b.vPath ?? pathOf(p, b))] || "zzz";
          return m * (ta.localeCompare(tb) || a.name.localeCompare(b.name, undefined, { numeric: true }));
        }
        return m * (extOf(a.name).localeCompare(extOf(b.name)) || a.name.localeCompare(b.name));
      });
    },
    [tags, filter, sort, folderSizes, pathOf]
  );

  const selected = useCallback(
    (p: Pane) => shown(p).filter((e) => p.sel.has(itemKey(e))),
    [shown, itemKey]
  );

  // ---------------------------------------------------------------- Undo / Redo Engine
  const runUndoOp = useCallback(
    async (op: UndoOp, mode: "undo" | "redo") => {
      try {
        if (op.kind === "mkdir") {
          const full = join(op.path, op.name);
          if (mode === "undo") {
            await jpost("/delete", { place: op.place, paths: [full] });
          } else {
            await jpost("/mkdir", { place: op.place, path: op.path, name: op.name });
          }
        } else if (op.kind === "rename") {
          if (mode === "undo") {
            await jpost("/rename", {
              place: op.place,
              path: join(op.dir, op.newName),
              name: op.oldName,
            });
          } else {
            await jpost("/rename", {
              place: op.place,
              path: join(op.dir, op.oldName),
              name: op.newName,
            });
          }
        } else if (op.kind === "bulkrename") {
          const items = op.pairs.map((pr) => ({
            path: join(pr.dir, mode === "undo" ? pr.newName : pr.oldName),
            name: mode === "undo" ? pr.oldName : pr.newName,
          }));
          await jpost("/bulkrename", { place: op.place, items });
        } else if (op.kind === "copy") {
          if (mode === "undo") {
            const delPaths = op.createdNames.map((n) => join(op.to, n));
            if (delPaths.length) await jpost("/delete", { place: op.place, paths: delPaths });
          } else {
            await jpost("/copy", { place: op.place, paths: op.srcPaths, to: op.to });
          }
        } else if (op.kind === "move") {
          if (mode === "undo") {
            // Group by original parent folder
            const byDest = new Map<string, string[]>();
            for (const m of op.moves) {
              const origDir = parent(m.fromPath);
              const curPath = join(m.toDir, m.name);
              if (!byDest.has(origDir)) byDest.set(origDir, []);
              byDest.get(origDir)!.push(curPath);
            }
            for (const [toDir, paths] of byDest.entries()) {
              await jpost("/move", { place: op.place, paths, to: toDir });
            }
          } else {
            const byDest = new Map<string, string[]>();
            for (const m of op.moves) {
              if (!byDest.has(m.toDir)) byDest.set(m.toDir, []);
              byDest.get(m.toDir)!.push(m.fromPath);
            }
            for (const [toDir, paths] of byDest.entries()) {
              await jpost("/move", { place: op.place, paths, to: toDir });
            }
          }
        } else if (op.kind === "delete") {
          if (mode === "undo") {
            await jpost("/restore", { ids: op.trashIds });
          } else {
            const r = await jpost<{ trash?: string[] }>("/delete", {
              place: op.place,
              paths: op.paths,
            });
            if (r.trash) op.trashIds = r.trash;
          }
        }
        toast(`${mode === "undo" ? "Undid" : "Redid"}: ${op.label}`);
        refreshAllVisible();
        return true;
      } catch (e) {
        toast((e as Error).message);
        return false;
      }
    },
    [toast, refreshAllVisible]
  );

  const undoRef = useRef<() => void>(() => undefined);
  const redoRef = useRef<() => void>(() => undefined);

  undoStackRef.current = undoStack;
  redoStackRef.current = redoStack;

  const pushUndo = useCallback(
    (op: UndoOp, message: string) => {
      setUndoStack((s) => [...s.slice(-29), op]);
      setRedoStack([]);
      toast(message, { label: "Undo", run: () => undoRef.current() });
    },
    [toast]
  );

  undoRef.current = async () => {
    if (undoBusyRef.current) return;
    const top = undoStackRef.current[undoStackRef.current.length - 1];
    if (!top) return;
    undoBusyRef.current = true;
    try {
      setUndoStack((s) => s.slice(0, -1));
      const ok = await runUndoOp(top, "undo");
      if (ok) setRedoStack((s) => [...s.slice(-29), top]);
    } finally {
      undoBusyRef.current = false;
    }
  };

  redoRef.current = async () => {
    if (undoBusyRef.current) return;
    const top = redoStackRef.current[redoStackRef.current.length - 1];
    if (!top) return;
    undoBusyRef.current = true;
    try {
      setRedoStack((s) => s.slice(0, -1));
      const ok = await runUndoOp(top, "redo");
      if (ok) setUndoStack((s) => [...s.slice(-29), top]);
    } finally {
      undoBusyRef.current = false;
    }
  };

  // ---------------------------------------------------------------- Actions
  const open = useCallback(
    (i: 0 | 1, e: Entry) => {
      const p = i === 0 ? activeTab.pane : secondPane;
      if (p.special?.kind === "tags" && e.vPlace && e.vPath !== undefined) {
        if (e.dir) {
          go(i, e.vPlace, e.vPath);
        } else {
          setDirectLook({ pane: i, entry: e });
        }
        return;
      }
      if (p.archive) {
        if (e.dir) {
          goArchive(i, p.archive.place, p.archive.archivePath, e.archiveEntry || "");
        } else {
          setDirectLook({ pane: i, entry: e });
        }
        return;
      }
      const full = pathOf(p, e);
      if (e.dir) return go(i, p.place, full);
      if (isArchiveName(e.name)) return goArchive(i, p.place, full, "");
      if (OFFICE_RE.test(e.name)) return nav(docUrl(p.place, full));
      const k = kindOf(e);
      if (["image", "video", "audio", "pdf", "text"].includes(k)) {
        setDirectLook({ pane: i, entry: e });
      } else {
        download(i, [e]);
      }
    },
    [activeTab.pane, secondPane, go, goArchive, nav, pathOf] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const download = useCallback(
    (i: 0 | 1, list: Entry[]) => {
      const p = i === 0 ? activeTab.pane : secondPane;
      if (!list.length) return;
      const a = document.createElement("a");
      if (p.archive) {
        if (list.length !== 1 || list[0].dir || !list[0].archiveEntry) {
          toast("Download files inside an archive one at a time (or extract).");
          return;
        }
        a.href = archiveFileUrl(p.archive.place, p.archive.archivePath, list[0].archiveEntry, false);
      } else if (list.length === 1 && !list[0].dir) {
        const pl = list[0].vPlace || p.place;
        const pa = list[0].vPath ?? pathOf(p, list[0]);
        a.href = fileUrl(pl, pa, false);
      } else if (list.some((e) => e.rel || e.vPath)) {
        toast("Download search or tag results one at a time.");
        return;
      } else {
        a.href = `${apiFor(p.place)}/tar?place=${encodeURIComponent(p.place)}&path=${encodeURIComponent(p.path)}&names=${encodeURIComponent(list.map((e) => e.name).join("\n"))}`;
      }
      a.download = "";
      document.body.appendChild(a);
      a.click();
      a.remove();
    },
    [activeTab.pane, secondPane, pathOf, toast]
  );

  // IT: add another PC's folders (the person signed in there) to the sidebar and open Documents
  const openPc = async (pc: PcInfo) => {
    try {
      const r = await jgetFrom<{ places: Place[] }>(PC_API, `/places?device=${encodeURIComponent(pc.device)}`);
      const add = (r.places || []).filter((pl) => pl.key.startsWith(`pc:${pc.device}:`));
      if (!add.length) {
        toast(`Nobody is signed in to ${pc.host} right now.`);
        return;
      }
      setPlaces((cur0) => {
        const have = new Set((cur0 || []).map((x) => x.key));
        return [...(cur0 || []), ...add.filter((x) => !have.has(x.key))];
      });
      setPcPick(false);
      setPcQ("");
      const first = add.find((x) => x.folder === "Documents") || add[0];
      go(actPane, first.key, "");
      setMobileSide(false);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setDlgBusy(false);
    }
  };

  // Between a Windows PC and the NAS (or two PCs): each file is read from one back end and uploaded to the other by the browser.
  const crossTransfer = useCallback(
    async (op: "move" | "copy", place: string, paths: string[], to: string, toPlace: string): Promise<boolean> => {
      const target = places?.find((x) => x.key === toPlace);
      if (target && !target.writable) {
        toast("That folder is read-only for you.");
        return false;
      }
      const done: string[] = [];
      for (const src of paths) {
        const name = basename(src);
        const id = ++xid.current;
        setXfers((x) => [...x, { id, name, size: 0, done: 0, state: "queued" }]);
        const fail = (err: string) => setXfers((x) => x.map((t) => (t.id === id ? { ...t, state: "err", err } : t)));
        try {
          const got = await fetch(fileUrl(place, src), { credentials: "same-origin" });
          if (!got.ok) {
            const j = await got.json().catch(() => ({} as { error?: string; detail?: string }));
            const msg = (j as { error?: string; detail?: string }).error || (j as { detail?: string }).detail || "";
            fail(/folder/i.test(msg) ? "Folders can only be copied within the same place" : msg || `Couldn't read it (${got.status})`);
            continue;
          }
          const blob = await got.blob();
          setXfers((x) => x.map((t) => (t.id === id ? { ...t, size: blob.size, state: "up" } : t)));
          const send = async (replace: boolean) =>
            (
              await fetch(
                `${apiFor(toPlace)}/upload?place=${encodeURIComponent(toPlace)}&path=${encodeURIComponent(to)}&name=${encodeURIComponent(name)}${replace ? "&replace=1" : ""}`,
                { method: "POST", credentials: "same-origin", headers: writeHeaders(toPlace), body: blob }
              )
            ).status;
          let st = await send(false);
          if (st === 409) {
            const ok = await askReplace(actPane, name);
            st = ok ? await send(true) : -2;
          }
          if (st === 200) {
            done.push(src);
            setXfers((x) => x.map((t) => (t.id === id ? { ...t, done: t.size, state: "ok" } : t)));
          } else fail(st === -2 ? "Skipped" : st === 413 ? "Too large (100 MB limit for PCs)" : `Refused (${st})`);
        } catch {
          fail("Network error");
        }
      }
      if (op === "move" && done.length) {
        try {
          await jpost("/delete", { place, paths: done });
        } catch (e) {
          toast(`Copied, but the originals couldn't be removed: ${(e as Error).message}`);
        }
      }
      if (done.length) toast(`${op === "move" ? "Moved" : "Copied"} ${done.length} of ${paths.length} item${paths.length > 1 ? "s" : ""}`);
      refreshAllVisible();
      return done.length > 0;
    },
    [places, toast, refreshAllVisible, actPane] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const transfer = useCallback(
    async (op: "move" | "copy", place: string, paths: string[], to: string, toPlace: string): Promise<boolean> => {
      if (place !== toPlace && (isPc(place) || isPc(toPlace))) {
        return crossTransfer(op, place, paths, to, toPlace);
      }
      if (place !== toPlace) {
        toast("Copy and move only work within the same place — download and upload instead.");
        return false;
      }
      if (paths.some((x) => x === to || (to + "/").startsWith(x + "/"))) {
        toast("A folder can't go inside itself.");
        return false;
      }
      if (op === "move" && paths.every((x) => parent(x) === to)) return false;

      let ok = false;
      try {
        if (op === "copy") {
          const res = await jpost<{ created?: string[] }>("/copy", { place, paths, to });
          const created = res.created || paths.map((x) => basename(x));
          pushUndo(
            {
              kind: "copy",
              label: `Copy ${paths.length} item${paths.length > 1 ? "s" : ""}`,
              place,
              srcPaths: paths,
              to,
              createdNames: created,
            },
            `Copied ${paths.length} item${paths.length > 1 ? "s" : ""}`
          );
        } else {
          await jpost("/move", { place, paths, to });
          pushUndo(
            {
              kind: "move",
              label: `Move ${paths.length} item${paths.length > 1 ? "s" : ""}`,
              place,
              moves: paths.map((fp) => ({ fromPath: fp, toDir: to, name: basename(fp) })),
            },
            `Moved ${paths.length} item${paths.length > 1 ? "s" : ""}`
          );
        }
        ok = true;
      } catch (e) {
        toast((e as Error).message);
      }
      refreshAllVisible();
      return ok;
    },
    [toast, pushUndo, refreshAllVisible, crossTransfer]
  );

  const paste = useCallback(
    (i: 0 | 1, to?: string) => {
      if (!clip) return;
      const p = i === 0 ? activeTab.pane : secondPane;
      if (p.archive || p.special || !p.writable) {
        toast("Destination is read-only.");
        return;
      }
      const activeClip = clip;
      transfer(activeClip.op === "cut" ? "move" : "copy", activeClip.place, activeClip.paths, to ?? p.path, p.place).then(
        (ok) => {
          if (ok && activeClip.op === "cut") setClip((prev) => (prev === activeClip ? null : prev));
        }
      );
    },
    [clip, activeTab.pane, secondPane, transfer, toast]
  );

  const copyCut = useCallback(
    (i: 0 | 1, op: "cut" | "copy") => {
      const p = i === 0 ? activeTab.pane : secondPane;
      if (p.archive || p.special) return;
      const s = selected(p);
      if (!s.length) return;
      setClip({ op, place: p.place, paths: s.map((e) => pathOf(p, e)) });
      toast(`${s.length} item${s.length > 1 ? "s" : ""} ${op === "cut" ? "cut" : "copied"} — paste with Ctrl+V`);
    },
    [activeTab.pane, secondPane, selected, pathOf, toast]
  );

  // Commander F5 / F6 across dual pane
  const commanderTransfer = useCallback(
    (op: "copy" | "move") => {
      if (!dualPane) return;
      const srcIdx = actPane;
      const dstIdx: 0 | 1 = srcIdx === 0 ? 1 : 0;
      const src = panes[srcIdx];
      const dst = panes[dstIdx];
      if (src.archive || src.special || dst.archive || dst.special) {
        toast("Dual-pane transfer requires normal folders in both panes.");
        return;
      }
      if (!dst.writable) {
        toast("Other pane is read-only.");
        return;
      }
      if (op === "move" && !src.writable) {
        toast("Source pane is read-only.");
        return;
      }
      const s = selected(src);
      if (!s.length) return;
      transfer(
        op,
        src.place,
        s.map((e) => pathOf(src, e)),
        dst.path,
        dst.place
      );
    },
    [dualPane, actPane, panes, selected, pathOf, transfer, toast]
  );

  // Tags
  const applyTag = useCallback(
    async (place: string, paths: string[], colour: TagColour | null) => {
      try {
        await jpost("/tag", { place, paths, colour });
        setTags((prev) => {
          const next = { ...prev };
          for (const pa of paths) {
            const k = tagKey(place, pa);
            if (colour) next[k] = colour;
            else delete next[k];
          }
          return next;
        });
        toast(colour ? `Tagged ${colour}` : "Cleared tag");
      } catch (e) {
        toast((e as Error).message);
      }
    },
    [toast]
  );

  // Folder sizes on demand (max 4 in parallel)
  const measureFolder = useCallback(async (place: string, path: string) => {
    const r = await jget<FolderSizeInfo>(
      `/size?place=${encodeURIComponent(place)}&path=${encodeURIComponent(path)}`
    );
    setFolderSizes((prev) => ({ ...prev, [tagKey(place, path)]: r }));
  }, []);

  const calculateAllFolderSizes = useCallback(
    async (i: 0 | 1 = actPane) => {
      const p = i === 0 ? activeTab.pane : secondPane;
      if (p.archive || p.special) return;
      const dirs = shown(p).filter((e) => e.dir);
      if (!dirs.length) {
        toast("No folders in this view.");
        return;
      }
      setSizingBusy(true);
      const queue = dirs.map((d) => pathOf(p, d));
      const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
        while (queue.length) {
          const nextPath = queue.shift();
          if (!nextPath) break;
          await measureFolder(p.place, nextPath).catch(() => undefined);
        }
      });
      await Promise.all(workers);
      setSizingBusy(false);
    },
    [actPane, activeTab.pane, secondPane, shown, pathOf, measureFolder, toast]
  );

  // Uploads (files and dropped directories)
  const upload = useCallback(
    async (i: 0 | 1, files: { file: File; rel: string }[], destPath?: string) => {
      const p = i === 0 ? activeTab.pane : secondPane;
      const basePath = destPath ?? p.path;
      if (!p.writable || p.archive || p.special) {
        toast("This folder is read-only for you.");
        return;
      }
      const cleanFiles = files.filter((f) => !f.rel.split("/").some((seg) => seg.startsWith(".")));
      if (!cleanFiles.length) {
        toast("Dot-files (starting with '.') are not allowed.");
        return;
      }
      const dirs = [
        ...new Set(
          cleanFiles.flatMap((f) => {
            const parts = f.rel.split("/").slice(0, -1);
            return parts.map((_, k) => parts.slice(0, k + 1).join("/"));
          })
        ),
      ].sort((a, b) => a.split("/").length - b.split("/").length);

      for (const d of dirs) {
        await jpost("/mkdir", {
          place: p.place,
          path: join(basePath, parent(d)),
          name: d.split("/").pop(),
        }).catch(() => undefined);
      }

      for (const f of cleanFiles) {
        const id = ++xid.current;
        setXfers((x) => [...x, { id, name: f.rel, size: f.file.size, done: 0, state: "queued" }]);
        const folder = join(basePath, parent(f.rel));
        const name = f.rel.split("/").pop()!;
        const send = (replace: boolean) =>
          new Promise<number>((res) => {
            const xhr = new XMLHttpRequest();
            xhr.open(
              "POST",
              `${apiFor(p.place)}/upload?place=${encodeURIComponent(p.place)}&path=${encodeURIComponent(folder)}&name=${encodeURIComponent(name)}${replace ? "&replace=1" : ""}`
            );
            Object.entries(writeHeaders(p.place)).forEach(([k, v]) => xhr.setRequestHeader(k, v));
            xhr.upload.onprogress = (ev) =>
              setXfers((x) => x.map((t) => (t.id === id ? { ...t, done: ev.loaded, state: "up" } : t)));
            xhr.onload = () => res(xhr.status);
            xhr.onerror = () => res(0);
            xhr.onabort = () => res(-1);
            setXfers((x) => x.map((t) => (t.id === id ? { ...t, xhr, state: "up" } : t)));
            xhr.send(f.file);
          });
        let st = await send(false);
        if (st === 409) {
          const ok = await askReplace(i, name);
          st = ok ? await send(true) : -2;
        }
        setXfers((x) =>
          x.map((t) =>
            t.id === id
              ? {
                  ...t,
                  done: t.size,
                  state: st === 200 ? "ok" : "err",
                  err:
                    st === -1
                      ? "Cancelled"
                      : st === -2
                      ? "Skipped"
                      : st === 0
                      ? "Network error"
                      : st === 413
                      ? "Too large"
                      : st >= 400
                      ? `Refused (${st})`
                      : undefined,
                }
              : t
          )
        );
      }
      refresh(i);
    },
    [activeTab.pane, secondPane, toast, refresh]
  );

  const fromDrop = async (dt: DataTransfer): Promise<{ file: File; rel: string }[]> => {
    const out: { file: File; rel: string }[] = [];
    const walk = async (en: FileSystemEntry, base: string): Promise<void> => {
      if (en.isFile) {
        const file = await new Promise<File>((r, j) => (en as FileSystemFileEntry).file(r, j));
        out.push({ file, rel: base + file.name });
        return;
      }
      const rd = (en as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((r, j) => rd.readEntries(r, j));
        if (!batch.length) break;
        for (const c of batch) await walk(c, base + en.name + "/");
      }
    };
    const ents = [...dt.items].map((it) => it.webkitGetAsEntry?.()).filter(Boolean) as FileSystemEntry[];
    if (ents.length) {
      for (const e of ents) await walk(e, "");
      return out;
    }
    return [...dt.files].map((f) => ({ file: f, rel: f.name }));
  };

  // Drag & drop
  const onDragStartItem = (i: 0 | 1, e: Entry, ev: DragEvent) => {
    const p = panes[i];
    if (p.archive || p.special) return;
    const k = itemKey(e);
    const sel = p.sel.has(k) ? selected(p) : [e];
    if (!p.sel.has(k)) updPane(i, (x) => ({ ...x, sel: new Set([k]), anchor: k }));
    ev.dataTransfer.setData(
      DT,
      JSON.stringify({ place: p.place, paths: sel.map((x) => pathOf(p, x)) })
    );
    ev.dataTransfer.effectAllowed = "copyMove";
  };

  const onDropTarget = async (i: 0 | 1, target: string | null, ev: DragEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    setDropOn("");
    const p = panes[i];
    if (p.archive || p.special) return;
    const to = target ?? p.path;
    const raw = ev.dataTransfer.getData(DT);
    if (raw) {
      let d: { place: string; paths: string[] } | null = null;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.place === "string" && Array.isArray(parsed.paths)) {
          d = parsed as { place: string; paths: string[] };
        }
      } catch {
        return;
      }
      if (!d) return;
      return transfer(ev.ctrlKey || ev.altKey ? "copy" : "move", d.place, d.paths, to, p.place);
    }
    if (ev.dataTransfer.files.length || ev.dataTransfer.items.length) {
      const files = await fromDrop(ev.dataTransfer);
      upload(i, files, to);
    }
  };

  const dragOverKey = (key: string) => (ev: DragEvent) => {
    if (ev.dataTransfer.types.includes(DT_TAB)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = ev.dataTransfer.types.includes(DT)
      ? ev.ctrlKey || ev.altKey
        ? "copy"
        : "move"
      : "copy";
    if (dropOn !== key) setDropOn(key);
  };

  // Selection & Touch
  const onClickItem = (i: 0 | 1, e: Entry, ev: MouseEvent) => {
    setActPane(i);
    const k = itemKey(e);
    const listKeys = shown(panes[i]).map(itemKey);
    updPane(i, (p) => {
      if (ev.shiftKey && p.anchor) {
        const a = listKeys.indexOf(p.anchor);
        const b = listKeys.indexOf(k);
        const slice =
          a >= 0 && b >= 0 ? listKeys.slice(Math.min(a, b), Math.max(a, b) + 1) : [k];
        return { ...p, sel: new Set(ev.ctrlKey || ev.metaKey ? [...p.sel, ...slice] : slice) };
      }
      if (ev.ctrlKey || ev.metaKey) {
        const s = new Set(p.sel);
        if (s.has(k)) s.delete(k);
        else s.add(k);
        return { ...p, sel: s, anchor: k };
      }
      return { ...p, sel: new Set([k]), anchor: k };
    });
  };

  const openDirectLook = useCallback(
    (i: 0 | 1) => {
      const p = panes[i];
      const s = selected(p);
      if (s.length === 2 && s.every((e) => !e.dir && kindOf(e) === "text")) {
        setDirectLook({ pane: i, entry: null, diffPair: [s[0], s[1]] });
        return;
      }
      if (s.length >= 1) {
        setDirectLook({ pane: i, entry: s[0], diffPair: null });
      }
    },
    [panes, selected]
  );

  // Dialog confirm
  const doDialog = async () => {
    if (!dlg || dlgBusy) return;
    const p = panes[dlg.pane];
    setDlgBusy(true);
    try {
      if (dlg.kind === "mkdir") {
        const name = dlgText.trim();
        if (!name || name.startsWith(".") || name.includes("/")) {
          toast("Invalid folder name.");
          return;
        }
        await jpost("/mkdir", { place: p.place, path: p.path, name });
        pushUndo(
          { kind: "mkdir", label: `New folder "${name}"`, place: p.place, path: p.path, name },
          `Created "${name}"`
        );
      } else if (dlg.kind === "rename" && dlg.entry) {
        const name = dlgText.trim();
        if (!name || name.startsWith(".") || name.includes("/")) {
          toast("Invalid name.");
          return;
        }
        const full = pathOf(p, dlg.entry);
        await jpost("/rename", { place: p.place, path: full, name });
        pushUndo(
          {
            kind: "rename",
            label: `Rename "${dlg.entry.name}" → "${name}"`,
            place: p.place,
            dir: parent(full),
            oldName: dlg.entry.name,
            newName: name,
          },
          `Renamed to "${name}"`
        );
      } else if (dlg.kind === "delete") {
        const s = selected(p);
        const paths = s.map((e) => pathOf(p, e));
        const res = await jpost<{ trash?: string[] }>("/delete", { place: p.place, paths });
        if (res.trash?.length) {
          pushUndo(
            {
              kind: "delete",
              label: `Delete ${s.length} item${s.length > 1 ? "s" : ""}`,
              place: p.place,
              paths,
              trashIds: res.trash,
            },
            `Moved ${s.length} item${s.length > 1 ? "s" : ""} to Recycle bin`
          );
        } else if (isPc(p.place)) {
          const host = places?.find((x) => x.key === p.place)?.host || "the PC";
          toast(`Moved ${s.length} item${s.length > 1 ? "s" : ""} to the Recycle Bin on ${host}`);
        } else {
          toast(`Deleted ${s.length} item${s.length > 1 ? "s" : ""}`);
        }
      } else if (dlg.kind === "perm-delete") {
        const s = selected(p);
        await jpost("/delete", {
          place: p.place,
          paths: s.map((e) => pathOf(p, e)),
          permanent: true,
        });
        toast(`Permanently deleted ${s.length} item${s.length > 1 ? "s" : ""}`);
      } else if (dlg.kind === "purge-sel" && dlg.ids?.length) {
        await jpost("/purge", { ids: dlg.ids });
        toast(`Permanently deleted ${dlg.ids.length} item${dlg.ids.length > 1 ? "s" : ""}`);
        loadTrash();
      } else if (dlg.kind === "purge-all") {
        await jpost("/purge", { all: true });
        toast("Recycle bin emptied");
        loadTrash();
      }
      setDlg(null);
      if (dlg.kind !== "purge-sel" && dlg.kind !== "purge-all") refreshAllVisible();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setDlgBusy(false);
    }
  };

  // Archive extract & compress
  const extractArchive = async (
    place: string,
    archivePath: string,
    to?: string,
    entries?: string[]
  ) => {
    if (isPc(place) && !/\.zip$/i.test(archivePath)) {
      toast("Only .zip files can be unpacked on a PC. Copy it to the NAS to open it.");
      return;
    }
    if (isPc(place) && (entries?.length || (to !== undefined && to !== parent(archivePath)))) {
      toast("On a PC the whole zip is unpacked next to it. Open the zip and copy single files out instead.");
      return;
    }
    try {
      const res = await jpost<{ folder: string }>("/extract", {
        place,
        path: archivePath,
        ...(to !== undefined ? { to } : {}),
        ...(entries?.length ? { entries } : {}),
      });
      toast(`Extracted to "${res.folder}"`);
      refreshAllVisible();
    } catch (e) {
      const need = (e as FileError).password;
      if (need) setPwDlg({ place, path: archivePath, wrong: need === "wrong", then: () => extractArchive(place, archivePath, to, entries) });
      else toast((e as Error).message);
    }
  };

  const compressSelected = async (i: 0 | 1, format: "zip" | "7z") => {
    const p = panes[i];
    const s = selected(p);
    if (!s.length || !p.writable || p.archive || p.special) return;
    if (isPc(p.place) && format !== "zip") {
      toast("A PC can only make .zip files.");
      return;
    }
    if (s.some((e) => e.rel)) {
      toast("Compress items from a regular folder (not search results).");
      return;
    }
    try {
      const res = await jpost<{ name: string }>("/compress", {
        place: p.place,
        path: p.path,
        names: s.map((e) => e.name),
        format,
      });
      toast(`Created "${res.name}"`);
      refresh(i);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setDlgBusy(false);
    }
  };

  const openZip = (i: 0 | 1) => {
    const p = panes[i];
    const s = selected(p);
    if (!s.length || !p.writable || p.archive || p.special || isPc(p.place)) return;
    if (s.some((e) => e.rel)) {
      toast("Compress items from a regular folder (not search results).");
      return;
    }
    const one = s.length === 1 ? s[0] : null;
    setZipDlg({ place: p.place, path: p.path, names: s.map((e) => e.name), suggested: one ? (one.dir ? one.name : one.name.replace(/\.[^.]+$/, "")) : basename(p.path) || "archive" });
  };
  const paneSide = (p: Pane): CmpSide => ({ place: p.place, path: p.path, label: basename(p.path) || placeLabel(p.place), writable: p.writable });
  const toolsHere = (p: Pane) => !p.archive && !p.special && !isPc(p.place) && !!p.place;
  const canComparePanes = dualPane && toolsHere(panes[0]) && toolsHere(panes[1]) && (panes[0].place !== panes[1].place || panes[0].path !== panes[1].path);
  const openCompare = () => {
    if (canComparePanes) setCmpDlg({ left: paneSide(panes[0]), right: paneSide(panes[1]) });
    else toast("Open two different NAS folders in the two panes first (F3).");
  };
  const openDup = (i: 0 | 1, path?: string) => {
    const p = panes[i];
    if (toolsHere(p)) setDupDlg({ ...paneSide(p), path: path ?? p.path, label: basename(path ?? p.path) || placeLabel(p.place) });
  };
  const fileCommands = (): FileCommand[] => {
    const p = cur, s = selected(p), i = actPane, w = p.writable && !p.archive && !p.special, l: FileCommand[] = [];
    const add = (on: boolean, icon: string, name: string, keys: string, run: () => void) => { if (on) l.push({ icon, name, keys, run }); };
    add(w, "folder-plus", "New folder", "Ctrl+Shift+N", () => { setDlgText("New folder"); setDlg({ kind: "mkdir", pane: i }); });
    add(s.length > 0, "eye", "Quick look", "Space", () => openDirectLook(i));
    add(w && s.length === 1, "pencil", "Rename", "F2", () => { setDlgText(s[0].name); setDlg({ kind: "rename", pane: i, entry: s[0] }); });
    add(w && s.length > 1, "pencil", "Rename several files", "F2", () => setBulkDlg({ pane: i, items: s.map((e) => ({ entry: e, fullPath: pathOf(p, e) })) }));
    add(w && s.length > 0 && !isPc(p.place), "archive", "Compress with options", "", () => openZip(i));
    add(s.length > 0 && !p.archive, "copy", "Copy", "Ctrl+C", () => copyCut(i, "copy"));
    add(s.length > 0 && w, "cut", "Cut", "Ctrl+X", () => copyCut(i, "cut"));
    add(w && !!clip, "clipboard", "Paste", "Ctrl+V", () => paste(i));
    add(toolsHere(p), "pie", "What takes the space here", "", () => setUsageDlg({ place: p.place, path: p.path }));
    add(toolsHere(p), "copy", "Find files that are there twice", "", () => openDup(i));
    add(canComparePanes, "columns", "Compare the two panes", "", openCompare);
    add(!p.archive && !p.special, "gauge", "Work out folder sizes", "", () => calculateAllFolderSizes(i));
    add(true, "columns", dualPane ? "Close the second pane" : "Two panes", "F3", () => setDualPane((v) => !v));
    add(true, "panel-right", "Preview on or off", "Alt+P", () => setShowPreview((v) => !v));
    add(true, "inbox", "Shelf on or off", "", () => setShowShelf((v) => !v));
    add(true, "plus", "New tab", "Ctrl+T", () => addTab());
    add(undoStack.length > 0, "undo", `Undo: ${undoStack[undoStack.length - 1]?.label || ""}`, "Ctrl+Z", () => undoRef.current());
    add(redoStack.length > 0, "rotate", `Redo: ${redoStack[redoStack.length - 1]?.label || ""}`, "Ctrl+Y", () => redoRef.current());
    (["details", "grid", "list", "columns", "photos"] as ViewMode[]).forEach((v, n) => add(true, "layers", `Show as ${v}`, `Ctrl+${n + 1}`, () => setView(v)));
    add(true, "keyboard", "All keyboard shortcuts", "?", () => setShortcutsOpen(true));
    return l;
  };

  // Search inside pane
  const runPaneSearch = async (i: 0 | 1, q: string) => {
    const p = panes[i];
    if (p.archive || p.special) return;
    const seq = ++searchSeqRef.current[i];
    setSearchDrafts((d) => (i === 0 ? [q, d[1]] : [d[0], q]));
    if (!q.trim()) {
      updPane(i, (x) => ({ ...x, search: "", results: null }));
      return;
    }
    updPane(i, (x) => ({ ...x, search: q, results: null }));
    try {
      const r = await jget<{ items: Entry[] }>(
        `/search?place=${encodeURIComponent(p.place)}&path=${encodeURIComponent(p.path)}&q=${encodeURIComponent(q)}`
      );
      if (seq !== searchSeqRef.current[i]) return;
      updPane(i, (x) =>
        x.place === p.place && x.path === p.path && x.search === q && !x.archive && !x.special
          ? {
              ...x,
              results: (r.items || []).filter((e) => !e.name.startsWith(".")),
              sel: new Set(),
            }
          : x
      );
    } catch (e) {
      if (seq !== searchSeqRef.current[i]) return;
      toast((e as Error).message);
      setSearchDrafts((d) => (i === 0 ? ["", d[1]] : [d[0], ""]));
      updPane(i, (x) =>
        x.place === p.place && x.path === p.path && x.search === q ? { ...x, search: "" } : x
      );
    }
  };

  // Context menu + Touch long-press
  const openCtx = (
    i: 0 | 1,
    entry: Entry | null,
    ev: MouseEvent | { clientX: number; clientY: number; preventDefault: () => void }
  ) => {
    ev.preventDefault();
    setActPane(i);
    if (entry) {
      const k = itemKey(entry);
      if (!panes[i].sel.has(k)) {
        updPane(i, (x) => ({ ...x, sel: new Set([k]), anchor: k }));
      }
    }
    setMenu({
      x: Math.max(8, Math.min(ev.clientX, innerWidth - 260)),
      y: Math.max(8, Math.min(ev.clientY, innerHeight - 440)),
      pane: i,
      entry,
    });
  };

  const longPress = useRef<number>();
  const touchProps = (i: 0 | 1, e: Entry | null) => ({
    onTouchStart: (ev: TouchEvent) => {
      clearTimeout(longPress.current);
      const t = ev.touches[0];
      longPress.current = window.setTimeout(() => {
        openCtx(i, e, {
          clientX: t.clientX,
          clientY: t.clientY,
          preventDefault: () => undefined,
        });
      }, 520);
    },
    onTouchEnd: () => clearTimeout(longPress.current),
    onTouchMove: () => clearTimeout(longPress.current),
  });

  // Add to Shelf
  const addToShelf = useCallback(
    (place: string, paths: string[]) => {
      setShelf((prev) => {
        const seen = new Set(prev.map((x) => tagKey(x.place, x.path)));
        const next = [...prev];
        for (const path of paths) {
          const k = tagKey(place, path);
          if (!seen.has(k)) {
            seen.add(k);
            next.push({ place, path });
          }
        }
        return next;
      });
      setShowShelf(true);
      toast(`Added ${paths.length} item${paths.length > 1 ? "s" : ""} to Shelf`);
    },
    [toast]
  );

  // Keyboard shortcuts + type-to-select
  const typeBuf = useRef("");
  const typeTimer = useRef<number>();
  useEffect(() => () => {
    clearTimeout(longPress.current);
    clearTimeout(typeTimer.current);
  }, []);
  const keyRef = useRef<(ev: KeyboardEvent) => void>(() => undefined);

  keyRef.current = (ev: KeyboardEvent) => {
    if (!active) return;
    const target = ev.target as HTMLElement | null;
    const inInput = !!target?.closest?.("input, textarea, select, [contenteditable]");
    const modalOpen = !!(
      dlg ||
      directLook ||
      bulkDlg ||
      usageDlg ||
      extractDlg ||
      netDlg ||
      quickSearch ||
      zipDlg ||
      pwDlg ||
      cmpDlg ||
      dupDlg ||
      shortcutsOpen
    );

    const k = ev.key;
    const kl = k.toLowerCase();
    const c = ev.ctrlKey || ev.metaKey;

    // Quick search works unless another modal is open
    if (((c && kl === "k") || (ev.altKey && k === " ")) && !modalOpen) {
      ev.preventDefault();
      ev.stopPropagation();
      setQuickSearch(true);
      return;
    }

    if (modalOpen) return;

    // Tab shortcuts work even from buttons
    if (c && kl === "t") {
      ev.preventDefault();
      ev.stopPropagation();
      addTab();
      return;
    }
    if (c && kl === "w") {
      ev.preventDefault();
      ev.stopPropagation();
      closeTab(activeTabId);
      return;
    }
    if (c && k === "Tab") {
      ev.preventDefault();
      ev.stopPropagation();
      const idx = tabs.findIndex((t) => t.id === activeTabId);
      const nextIdx = (idx + (ev.shiftKey ? -1 : 1) + tabs.length) % tabs.length;
      setActiveTabId(tabs[nextIdx].id);
      return;
    }

    if (inInput) return;

    const p = panes[actPane];
    if (!p) return;
    const list = shown(p);
    const sel = selected(p);

    if (c && ["1", "2", "3", "4", "5"].includes(k)) {
      ev.preventDefault();
      ev.stopPropagation();
      const map: Record<string, ViewMode> = {
        "1": "details",
        "2": "grid",
        "3": "list",
        "4": "columns",
        "5": "photos",
      };
      setView(map[k]);
      return;
    }
    if (ev.altKey && kl === "p") {
      ev.preventDefault();
      setShowPreview((v) => !v);
      return;
    }
    if (k === "F3") {
      ev.preventDefault();
      setDualPane((v) => !v);
      return;
    }
    if (k === "?" && !c && !ev.altKey) {
      ev.preventDefault();
      setShortcutsOpen(true);
      return;
    }
    if (c && kl === "f") {
      ev.preventDefault();
      ev.stopPropagation();
      (document.getElementById("rf-filter-input") as HTMLInputElement | null)?.focus();
      return;
    }
    if (c && kl === "z") {
      ev.preventDefault();
      if (ev.shiftKey) redoRef.current();
      else undoRef.current();
      return;
    }
    if (c && kl === "y") {
      ev.preventDefault();
      redoRef.current();
      return;
    }
    if (c && kl === "a") {
      ev.preventDefault();
      updPane(actPane, (x) => ({ ...x, sel: new Set(list.map(itemKey)) }));
      return;
    }
    if (c && kl === "c") {
      ev.preventDefault();
      copyCut(actPane, "copy");
      return;
    }
    if (c && kl === "x") {
      ev.preventDefault();
      copyCut(actPane, "cut");
      return;
    }
    if (c && kl === "v") {
      ev.preventDefault();
      paste(actPane);
      return;
    }
    if (c && ev.shiftKey && kl === "n") {
      ev.preventDefault();
      if (p.writable && !p.archive && !p.special) {
        setDlgText("New folder");
        setDlg({ kind: "mkdir", pane: actPane });
      }
      return;
    }
    if (k === "F2") {
      ev.preventDefault();
      if (!p.writable || p.archive || p.special) return;
      if (sel.length === 1 && !sel[0].rel) {
        setDlgText(sel[0].name);
        setDlg({ kind: "rename", pane: actPane, entry: sel[0] });
      } else if (sel.length > 1) {
        setBulkDlg({
          pane: actPane,
          items: sel.map((e) => ({ entry: e, fullPath: pathOf(p, e) })),
        });
      }
      return;
    }
    if (k === "F5") {
      ev.preventDefault();
      if (dualPane && sel.length) commanderTransfer("copy");
      else refresh(actPane);
      return;
    }
    if (k === "F6" && dualPane && sel.length) {
      ev.preventDefault();
      commanderTransfer("move");
      return;
    }
    if (k === "Delete" && sel.length) {
      ev.preventDefault();
      if (p.special?.kind === "trash") {
        const ids = [...trashSel];
        if (ids.length) setDlg({ kind: "purge-sel", pane: actPane, ids });
        return;
      }
      if (!p.writable || p.archive || p.special) return;
      setDlg({
        kind: ev.shiftKey ? "perm-delete" : "delete",
        pane: actPane,
        names: sel.map((e) => e.name),
      });
      return;
    }
    if (k === " " && !c && !ev.altKey && sel.length) {
      ev.preventDefault();
      openDirectLook(actPane);
      return;
    }
    if (k === "Enter" && sel.length === 1) {
      ev.preventDefault();
      open(actPane, sel[0]);
      return;
    }
    if (k === "Backspace" || (ev.altKey && k === "ArrowUp")) {
      ev.preventDefault();
      goUp(actPane);
      return;
    }
    if (ev.altKey && k === "ArrowLeft") {
      ev.preventDefault();
      goBack(actPane);
      return;
    }
    if (ev.altKey && k === "ArrowRight") {
      ev.preventDefault();
      goFwd(actPane);
      return;
    }
    if (k === "Escape") {
      setMenu(null);
      setShowSettings(false);
      updPane(actPane, (x) => ({ ...x, sel: new Set() }));
      return;
    }
    if (k.startsWith("Arrow") && list.length) {
      ev.preventDefault();
      const idx = Math.max(0, list.findIndex((e) => itemKey(e) === p.anchor));
      const step = k === "ArrowDown" || k === "ArrowRight" ? 1 : -1;
      const next = list[Math.min(list.length - 1, Math.max(0, idx + step))];
      const nk = itemKey(next);
      updPane(actPane, (x) => ({ ...x, sel: new Set([nk]), anchor: nk }));
      const rowEl = document.querySelector(`[data-rf-key="${CSS.escape(nk)}"]`);
      rowEl?.scrollIntoView({ block: "nearest" });
      return;
    }

    // Type-to-select
    if (k.length === 1 && !c && !ev.altKey && !ev.metaKey && /[^\s]/.test(k) && list.length) {
      typeBuf.current += k.toLowerCase();
      clearTimeout(typeTimer.current);
      typeTimer.current = window.setTimeout(() => {
        typeBuf.current = "";
      }, 900);
      const q = typeBuf.current;
      const hit =
        list.find((e) => e.name.toLowerCase().startsWith(q)) ||
        list.find((e) => e.name.toLowerCase().includes(q));
      if (hit) {
        const hk = itemKey(hit);
        updPane(actPane, (x) => ({ ...x, sel: new Set([hk]), anchor: hk }));
        document.querySelector(`[data-rf-key="${CSS.escape(hk)}"]`)?.scrollIntoView({ block: "nearest" });
      }
    }
  };

  useEffect(() => {
    const h = (ev: KeyboardEvent) => keyRef.current(ev);
    addEventListener("keydown", h, true);
    return () => removeEventListener("keydown", h, true);
  }, []);

  useEffect(() => {
    const h = () => setMenu(null);
    addEventListener("click", h);
    addEventListener("scroll", h, true);
    return () => {
      removeEventListener("click", h);
      removeEventListener("scroll", h, true);
    };
  }, []);

  if (perr) {
    return (
      <div className="page">
        <PageHeader title="Files" icon="folder" color={["#ffe066", "#ff9f0a"]} />
        <div className="glass empty err">{perr}</div>
      </div>
    );
  }
  if (!places) {
    return (
      <div className="page">
        <PageHeader title="Files" icon="folder" color={["#ffe066", "#ff9f0a"]} />
        <Skeleton cards={8} />
      </div>
    );
  }
  if (!places.length) {
    return (
      <div className="page">
        {!embedded && <PageHeader title="Files" icon="folder" color={["#ffe066", "#ff9f0a"]} />}
        {lockDevice ? (
          <div className="glass empty">{perr || "There are no folders to open on this PC right now."}</div>
        ) : pcIt ? (
          <div className="glass rf-pc-empty">
            <h3>Windows PCs</h3>
            <p className="faint">You don't have a NAS folder. As IT you can open the folders of any PC with KILO-Shell — Desktop, Documents, Downloads, Pictures, Music and Videos of whoever is signed in there.</p>
            <div className="rf-pc-cards">
              {pcs.map((pc) => (
                <button key={pc.device} type="button" className="btn rf-pc-card" disabled={!pc.user} onClick={() => openPc(pc)}>
                  <i className={"rf-dot" + (pc.online ? " on" : "")} aria-label={pc.online ? "online" : "offline"} />
                  <b>{pc.host}</b>
                  <small className="faint">{pc.user ? `signed in: ${pc.user}` : "nobody signed in"}</small>
                </button>
              ))}
              {!pcs.length && <p className="faint">No PCs with KILO-Shell yet.</p>}
            </div>
          </div>
        ) : (
          <div className="glass empty">You don't have a folder on the NAS yet. Ask IT.</div>
        )}
      </div>
    );
  }

  const activeSel = selected(cur);
  const upXfers = xfers.filter((x) => x.state === "up" || x.state === "queued");

  // Render one pane (Left = activeTab.pane, Right = secondPane)
  const renderPane = (p: Pane, i: 0 | 1) => {
    const list = shown(p);
    const crumbs = p.path ? p.path.split("/").filter(Boolean) : [];
    const archCrumbs = p.archive?.innerPath ? p.archive.innerPath.split("/").filter(Boolean) : [];
    const pSel = selected(p);
    const pSelSize = pSel.reduce((a, e) => a + (e.dir ? 0 : e.size), 0);

    const startPathEdit = () => {
      if (p.special) return;
      setEditingCrumb(i);
      setCrumbInput(p.path);
    };

    const submitPathEdit = () => {
      const raw = crumbInput.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
      setEditingCrumb(null);
      if (raw !== p.path || p.archive) {
        go(i, p.place, raw);
      }
    };

    return (
      <section
        key={i}
        data-i={i}
        data-drop={
          p.writable && !p.archive && !p.special
            ? `Drop here — ${basename(p.path) || placeLabel(p.place)}`
            : "Read-only — can't drop here"
        }
        className={
          "rf-pane" +
          (actPane === i && dualPane ? " act" : "") +
          (dropOn === `pane${i}` ? " drop" : "")
        }
        onMouseDown={() => setActPane(i)}
        onDragOver={dragOverKey(`pane${i}`)}
        onDragLeave={(e) => {
          if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropOn("");
        }}
        onDrop={(ev) => onDropTarget(i, null, ev)}
        onContextMenu={(ev) => {
          if ((ev.target as HTMLElement).closest(".rf-it")) return;
          updPane(i, (x) => ({ ...x, sel: new Set() }));
          openCtx(i, null, ev);
        }}
      >
        {/* Pane Toolbar: Back / Fwd / Up + Editable Breadcrumbs + Search */}
        <div className="rf-pane-bar">
          <button
            type="button"
            className="rf-ib sm"
            title="Back (Alt+←)"
            disabled={!p.back.length}
            onClick={() => goBack(i)}
          >
            <Icon name="arrow-left" size={14} />
          </button>
          <button
            type="button"
            className="rf-ib sm"
            title="Forward (Alt+→)"
            disabled={!p.fwd.length}
            onClick={() => goFwd(i)}
          >
            <Icon name="arrow-right" size={14} />
          </button>
          <button
            type="button"
            className="rf-ib sm"
            title="Up (Backspace)"
            disabled={(!p.path && !p.archive) || !!p.special}
            onClick={() => goUp(i)}
          >
            <Icon name="arrow-up" size={14} />
          </button>

          <div
            className="rf-crumbs"
            onClick={(e) => {
              if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains("rf-crumb-fill")) {
                startPathEdit();
              }
            }}
          >
            {editingCrumb === i ? (
              <input
                className="rf-path-edit"
                autoFocus
                value={crumbInput}
                onChange={(e) => setCrumbInput(e.target.value)}
                onBlur={() => setEditingCrumb(null)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submitPathEdit();
                  else if (e.key === "Escape") setEditingCrumb(null);
                }}
              />
            ) : p.special?.kind === "tags" ? (
              <span className="rf-crumb-seg">
                <Icon name="tag" size={13} />
                <b style={{ marginLeft: 4 }}>
                  Tags{p.special.colour ? ` · ${p.special.colour}` : " · All"}
                </b>
              </span>
            ) : p.special?.kind === "trash" ? (
              <span className="rf-crumb-seg">
                <Icon name="trash" size={13} />
                <b style={{ marginLeft: 4 }}>Recycle bin</b>
              </span>
            ) : (
              <>
                <button
                  type="button"
                  className={"rf-crumb-btn" + (dropOn === `c${i}:` ? " drop" : "")}
                  onClick={() => go(i, p.place, "")}
                  onDragOver={dragOverKey(`c${i}:`)}
                  onDrop={(ev) => onDropTarget(i, "", ev)}
                >
                  <Icon name="home" size={13} />
                  <span>{placeLabel(p.place)}</span>
                </button>

                {(p.archive ? parent(p.archive.archivePath).split("/").filter(Boolean) : crumbs).map(
                  (c, k, arr) => {
                    const to = arr.slice(0, k + 1).join("/");
                    return (
                      <span key={to} className="rf-crumb-seg">
                        <Icon name="chevron" size={11} />
                        <button
                          type="button"
                          className={"rf-crumb-btn" + (dropOn === `c${i}:${to}` ? " drop" : "")}
                          onClick={() => go(i, p.place, to)}
                          onDragOver={dragOverKey(`c${i}:${to}`)}
                          onDrop={(ev) => onDropTarget(i, to, ev)}
                        >
                          {c}
                        </button>
                      </span>
                    );
                  }
                )}

                {p.archive && (
                  <>
                    <span className="rf-crumb-seg">
                      <Icon name="chevron" size={11} />
                      <button
                        type="button"
                        className="rf-crumb-btn archive"
                        onClick={() => goArchive(i, p.archive!.place, p.archive!.archivePath, "")}
                      >
                        <Icon name="file-archive" size={12} />
                        {basename(p.archive.archivePath)}
                      </button>
                    </span>
                    {archCrumbs.map((c, k) => {
                      const sub = archCrumbs.slice(0, k + 1).join("/");
                      return (
                        <span key={sub} className="rf-crumb-seg">
                          <Icon name="chevron" size={11} />
                          <button
                            type="button"
                            className="rf-crumb-btn archive"
                            onClick={() =>
                              goArchive(i, p.archive!.place, p.archive!.archivePath, sub)
                            }
                          >
                            {c}
                          </button>
                        </span>
                      );
                    })}
                  </>
                )}
                <span className="rf-crumb-fill" title="Click empty space to type a path" />
              </>
            )}
          </div>

          {!p.special && !p.archive && (
            <div className="rf-pane-search">
              <Icon name="search" size={13} />
              <input
                placeholder="Search…"
                aria-label="Search folder"
                value={searchDrafts[i]}
                onKeyDown={(e) => {
                  if (e.key === "Enter") runPaneSearch(i, e.currentTarget.value);
                }}
                onChange={(e) => {
                  const v = e.target.value;
                  setSearchDrafts((d) => (i === 0 ? [v, d[1]] : [d[0], v]));
                  if (!v && p.search) runPaneSearch(i, "");
                }}
              />
            </div>
          )}
        </div>

        {/* Context Banners */}
        {p.search && (
          <div className="rf-banner">
            <span>
              {p.results
                ? `${p.results.length}${p.results.length >= 400 ? "+" : ""} results for “${p.search}”`
                : "Searching…"}
            </span>
            <button type="button" className="rf-btn xs" onClick={() => runPaneSearch(i, "")}>
              Clear search
            </button>
          </div>
        )}

        {p.archive && (
          <div className="rf-banner">
            <Icon name="file-archive" size={13} />
            <span>
              Browsing archive <b>{basename(p.archive.archivePath)}</b> (read-only)
            </span>
            {p.archive.truncated && <span className="rf-chip warn">Truncated listing</span>}
            {places.find((x) => x.key === p.archive!.place)?.writable && (
              <button
                type="button"
                className="rf-btn xs primary"
                onClick={() => extractArchive(p.archive!.place, p.archive!.archivePath)}
              >
                Extract all here
              </button>
            )}
          </div>
        )}

        {p.special?.kind === "trash" && (
          <div className="rf-banner">
            <Icon name="trash" size={13} />
            <span>Items older than {trashDays} days are removed automatically.</span>
            <span className="rf-spacer" />
            {trashSel.size > 0 && (
              <>
                <button
                  type="button"
                  className="rf-btn xs primary"
                  disabled={[...trashSel].some((id) => restoringIds.has(id))}
                  onClick={async () => {
                    const ids = [...trashSel];
                    if (!ids.length || ids.some((id) => restoringIds.has(id))) return;
                    setRestoringIds((prev) => new Set([...prev, ...ids]));
                    try {
                      await jpost("/restore", { ids });
                      toast(`Restored ${ids.length} item${ids.length > 1 ? "s" : ""}`);
                      loadTrash();
                      refreshAllVisible();
                    } catch (e) {
                      toast((e as Error).message);
                    } finally {
                      setRestoringIds((prev) => {
                        const n = new Set(prev);
                        ids.forEach((id) => n.delete(id));
                        return n;
                      });
                    }
                  }}
                >
                  Restore ({trashSel.size})
                </button>
                <button
                  type="button"
                  className="rf-btn xs danger"
                  onClick={() => setDlg({ kind: "purge-sel", pane: i, ids: [...trashSel] })}
                >
                  Delete forever
                </button>
              </>
            )}
            {trashItems.length > 0 && (
              <button
                type="button"
                className="rf-btn xs danger"
                onClick={() => setDlg({ kind: "purge-all", pane: i })}
              >
                Empty bin
              </button>
            )}
          </div>
        )}

        {p.special?.kind === "tags" && (
          <div className="rf-banner">
            <Icon name="tag" size={13} />
            <span>Tagged items</span>
            <div className="rf-tag-dots">
              <button
                type="button"
                className={"rf-btn xs" + (!p.special.colour ? " on" : "")}
                onClick={() => openSpecialTags(null)}
              >
                All
              </button>
              {TAG_COLOURS.map((tc) => (
                <button
                  key={tc.id}
                  type="button"
                  title={tc.label}
                  className={"rf-tag-pick" + (p.special?.kind === "tags" && p.special.colour === tc.id ? " on" : "")}
                  style={{ background: tc.hex }}
                  onClick={() => openSpecialTags(tc.id)}
                />
              ))}
            </div>
          </div>
        )}

        {/* Body */}
        <div
          className="rf-pane-body"
          onClick={(e) => {
            if (e.target === e.currentTarget) updPane(i, (x) => ({ ...x, sel: new Set() }));
          }}
          {...touchProps(i, null)}
        >
          {p.special?.kind === "trash" ? (
            trashLoading ? (
              <div style={{ padding: 16 }}>
                <Skeleton rows={6} />
              </div>
            ) : trashItems.length === 0 ? (
              <EmptyState
                icon="folder"
                title="Recycle bin is empty"
                hint="Deleted files and folders appear here briefly before permanent removal."
              />
            ) : (
              <div className="rf-trash-wrap">
                <table className="rf-trash-table">
                  <thead>
                    <tr>
                      <th style={{ width: 28 }}>
                        <input
                          type="checkbox"
                          aria-label="Select all deleted items"
                          checked={trashSel.size === trashItems.length && trashItems.length > 0}
                          onChange={(e) =>
                            setTrashSel(
                              e.target.checked ? new Set(trashItems.map((x) => x.id)) : new Set()
                            )
                          }
                        />
                      </th>
                      <th>Name</th>
                      <th>Original location</th>
                      <th>Size</th>
                      <th>Deleted</th>
                      <th style={{ width: 140 }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trashItems.map((ti) => {
                      const isSel = trashSel.has(ti.id);
                      return (
                        <tr
                          key={ti.id}
                          className={isSel ? "sel" : ""}
                          onClick={(ev) => {
                            setTrashSel((prev) => {
                              const n = new Set(ev.ctrlKey || ev.metaKey ? prev : []);
                              if (prev.has(ti.id) && (ev.ctrlKey || ev.metaKey)) n.delete(ti.id);
                              else n.add(ti.id);
                              return n;
                            });
                          }}
                        >
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Select ${ti.name}`}
                              checked={isSel}
                              onChange={(ev) => {
                                ev.stopPropagation();
                                setTrashSel((prev) => {
                                  const n = new Set(prev);
                                  if (n.has(ti.id)) n.delete(ti.id);
                                  else n.add(ti.id);
                                  return n;
                                });
                              }}
                            />
                          </td>
                          <td>
                            <b>{ti.name}</b>
                          </td>
                          <td className="rf-muted">
                            {placeLabel(ti.place)} / {ti.path}
                          </td>
                          <td className="rf-muted">{formatSize(ti.bytes)}</td>
                          <td className="rf-muted">{formatWhen(ti.deleted)}</td>
                          <td>
                            <div className="rf-row-flex">
                              <button
                                type="button"
                                className="rf-btn xs"
                                disabled={restoringIds.has(ti.id)}
                                onClick={async (ev) => {
                                  ev.stopPropagation();
                                  if (restoringIds.has(ti.id)) return;
                                  setRestoringIds((prev) => new Set([...prev, ti.id]));
                                  try {
                                    await jpost("/restore", { ids: [ti.id] });
                                    toast(`Restored "${ti.name}"`);
                                    loadTrash();
                                    refreshAllVisible();
                                  } catch (e) {
                                    toast((e as Error).message);
                                  } finally {
                                    setRestoringIds((prev) => {
                                      const n = new Set(prev);
                                      n.delete(ti.id);
                                      return n;
                                    });
                                  }
                                }}
                              >
                                Restore
                              </button>
                              <button
                                type="button"
                                className="rf-btn xs danger"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  setDlg({ kind: "purge-sel", pane: i, ids: [ti.id] });
                                }}
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : p.err ? (
            <div className="rf-empty err">{p.err}</div>
          ) : (!p.special && !p.items) || (p.search && !p.results) ? (
            <div style={{ padding: 16 }}>
              <Skeleton rows={7} />
            </div>
          ) : list.length === 0 ? (
            <EmptyState
              icon={filter || p.search ? "search" : "folder-open"}
              title={
                filter
                  ? "Nothing matches the filter"
                  : p.search
                  ? "No results found"
                  : p.special?.kind === "tags"
                  ? "No tagged items yet"
                  : "This folder is empty"
              }
              hint={
                p.special?.kind === "tags"
                  ? "Right-click any file or folder and choose Tag to organise it here."
                  : p.writable && !p.search && !p.archive && !p.special
                  ? "Drop files or folders here to upload them."
                  : "Try another folder or adjust your search."
              }
            />
          ) : (
            <PaneContentView
              paneIndex={i}
              pane={p}
              list={list}
              view={view}
              groupBy={groupBy}
              sort={sort}
              onSort={(k) => setSort((s) => [k, s[0] === k ? !s[1] : true])}
              tags={tags}
              folderSizes={folderSizes}
              clip={clip}
              dropOn={dropOn}
              pathOf={(e) => pathOf(p, e)}
              itemKey={itemKey}
              onClickItem={(e, ev) => onClickItem(i, e, ev)}
              onOpenItem={(e) => open(i, e)}
              onContextItem={(e, ev) => openCtx(i, e, ev)}
              onDragStartItem={(e, ev) => onDragStartItem(i, e, ev)}
              onDragOverKey={dragOverKey}
              onDropTarget={(t, ev) => onDropTarget(i, t, ev)}
              touchProps={(e) => touchProps(i, e)}
              onGoFolder={(pl, pa) => go(i, pl, pa)}
              onSelectByKey={(k) => updPane(i, (x) => ({ ...x, sel: new Set([k]), anchor: k }))}
              onClearSel={() => updPane(i, (x) => ({ ...x, sel: new Set() }))}
              placesMap={placesMap}
            />
          )}
        </div>

        {/* Status Bar */}
        <footer className="rf-status">
          {p.special?.kind === "trash" ? (
            <span>
              {trashItems.length} item{trashItems.length === 1 ? "" : "s"} · {trashSel.size} selected
            </span>
          ) : (
            <span>
              {list.length} item{list.length === 1 ? "" : "s"} · {p.sel.size} selected
              {pSelSize > 0 ? ` (${formatSize(pSelSize)})` : ""}
              {p.free > 0 ? ` · ${formatSize(p.free)} free` : ""}
              {p.loadMs != null ? ` · opened in ${p.loadMs} ms` : ""}
            </span>
          )}
          <span className="rf-spacer" />
          {!p.writable && !p.special && <span className="rf-chip">Read-only</span>}
        </footer>
      </section>
    );
  };

  const one = activeSel.length === 1 ? activeSel[0] : null;
  const canCompareSelected =
    activeSel.length === 2 && activeSel.every((e) => !e.dir && kindOf(e) === "text");

  return (
    <div className="rf-root" style={themeStyle}>
      {/* 1. Top Rounded Tab Strip (rustyfiles style) */}
      <div className="rf-tabstrip">
        <button
          type="button"
          className="rf-ib sm rf-mob-toggle"
          aria-label="Toggle sidebar"
          onClick={() => setMobileSide((v) => !v)}
        >
          <Icon name="panel-left" size={15} />
        </button>

        <div className="rf-tabs" role="tablist" aria-label="Explorer tabs">
          {tabs.map((t) => {
            const isAct = t.id === activeTabId;
            return (
              <div
                key={t.id}
                role="tab"
                aria-selected={isAct}
                tabIndex={0}
                draggable
                className={"rf-tab" + (isAct ? " on" : "") + (dropOn === `tab:${t.id}` ? " drop" : "")}
                title={`${placeLabel(t.pane.place)}${t.pane.path ? ` / ${t.pane.path}` : ""}`}
                onClick={() => {
                  setActiveTabId(t.id);
                  setActPane(0);
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    closeTab(t.id);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setActiveTabId(t.id);
                }}
                onDragStart={(e) => {
                  e.dataTransfer.setData(DT_TAB, t.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.types.includes(DT)) setDropOn(`tab:${t.id}`);
                }}
                onDragLeave={() => {
                  if (dropOn === `tab:${t.id}`) setDropOn("");
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropOn("");
                  const fromTab = e.dataTransfer.getData(DT_TAB);
                  if (fromTab && fromTab !== t.id) {
                    setTabs((prev) => {
                      const next = [...prev];
                      const fi = next.findIndex((x) => x.id === fromTab);
                      const ti = next.findIndex((x) => x.id === t.id);
                      if (fi < 0 || ti < 0) return prev;
                      const [moved] = next.splice(fi, 1);
                      next.splice(ti, 0, moved);
                      return next;
                    });
                    return;
                  }
                  const fileRaw = e.dataTransfer.getData(DT);
                  if (fileRaw && !t.pane.archive && !t.pane.special) {
                    try {
                      const d = JSON.parse(fileRaw) as { place: string; paths: string[] };
                      transfer(
                        e.ctrlKey || e.altKey ? "copy" : "move",
                        d.place,
                        d.paths,
                        t.pane.path,
                        t.pane.place
                      );
                    } catch {
                      /* ignore */
                    }
                  }
                }}
              >
                <Icon
                  name={
                    t.pane.special?.kind === "trash"
                      ? "trash"
                      : t.pane.special?.kind === "tags"
                      ? "tag"
                      : t.pane.archive
                      ? "file-archive"
                      : "folder"
                  }
                  size={13}
                />
                <span className="rf-tab-lbl">{t.label}</span>
                <button
                  type="button"
                  className="rf-tab-x"
                  aria-label={`Close ${t.label}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(t.id);
                  }}
                >
                  <Icon name="x" size={11} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="rf-tab-add"
            title="New tab (Ctrl+T)"
            aria-label="New tab"
            onClick={() => addTab()}
          >
            <Icon name="plus" size={14} />
          </button>
        </div>

        <div className="rf-tabstrip-right">
          {headerExtra}
          <button
            type="button"
            className="rf-btn xs rf-desktop-only"
            title="Quick search (Ctrl+K / Alt+Space)"
            onClick={() => setQuickSearch(true)}
          >
            <Icon name="search" size={12} /> Quick Jump <kbd style={{ opacity: 0.7 }}>Ctrl+K</kbd>
          </button>
          <button
            type="button"
            className="rf-ib sm"
            title="Keyboard shortcuts (?)"
            aria-label="Keyboard shortcuts"
            onClick={() => setShortcutsOpen(true)}
          >
            <Icon name="help" size={15} />
          </button>
          <button
            type="button"
            className={"rf-ib sm" + (showSettings ? " on" : "")}
            title="Explorer settings"
            aria-label="Settings"
            onClick={() => setShowSettings((v) => !v)}
          >
            <Icon name="settings" size={15} />
          </button>
          {showSettings && (
            <SettingsPopover
              showHiddenInfo={showPreview}
              onTogglePreview={() => setShowPreview((v) => !v)}
              onOpenShortcuts={() => setShortcutsOpen(true)}
              onClose={() => setShowSettings(false)}
            />
          )}
        </div>
      </div>

      {/* 2. Global Toolbar */}
      <div className="rf-globalbar">
        {cur.writable && !cur.archive && !cur.special && (
          <>
            <ProgressButton
              className="rf-btn sm primary rf-desktop-only"
              state={uploadState}
              progress={uploadPct}
              multiple
              onFiles={(fl) => {
                upload(actPane, [...fl].map((f) => ({ file: f, rel: f.name })));
              }}
              doneLabel="Uploaded"
            >
              <Icon name="upload" size={13} /> Upload
            </ProgressButton>
            <label className="rf-btn sm rf-desktop-only" title="Upload an entire folder">
              <Icon name="folder-plus" size={13} /> Folder
              <input
                type="file"
                hidden
                {...{ webkitdirectory: "", directory: "" }}
                onChange={(e) => {
                  const fl = [...(e.target.files || [])];
                  e.target.value = "";
                  if (fl.length) {
                    upload(
                      actPane,
                      fl.map((f) => ({
                        file: f,
                        rel: (f as File & { webkitRelativePath: string }).webkitRelativePath || f.name,
                      }))
                    );
                  }
                }}
              />
            </label>
            <button
              type="button"
              className="rf-btn sm rf-desktop-only"
              title="New folder (Ctrl+Shift+N)"
              onClick={() => {
                setDlgText("New folder");
                setDlg({ kind: "mkdir", pane: actPane });
              }}
            >
              <Icon name="plus" size={13} /> New folder
            </button>
          </>
        )}

        {/* View Switcher (Ctrl+1..5) */}
        <div className="rf-seg" title="View (Ctrl+1..5)">
          {(
            [
              ["details", "list", "Details"],
              ["grid", "layout-grid", "Grid"],
              ["list", "check-square", "List"],
              ["columns", "columns", "Columns"],
              ["photos", "file-image", "Photos"],
            ] as [ViewMode, string, string][]
          ).map(([v, ic, lbl]) => (
            <button
              key={v}
              type="button"
              className={view === v ? "on" : ""}
              title={lbl}
              onClick={() => setView(v)}
            >
              <Icon name={ic} size={13} />
              <span className="rf-desktop-only">{lbl}</span>
            </button>
          ))}
        </div>

        {/* Group By */}
        <label className="rf-select-wrap rf-desktop-only" title="Group by">
          <Icon name="layers" size={13} />
          <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)}>
            <option value="none">No grouping</option>
            <option value="type">Group: Type</option>
            <option value="date">Group: Date</option>
            <option value="size">Group: Size</option>
          </select>
        </label>

        {/* Filter */}
        <div className="rf-filter-box">
          <Icon name="filter" size={12} />
          <input
            id="rf-filter-input"
            placeholder="Filter (Ctrl+F)"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {filter && (
            <button type="button" className="rf-ib xs" aria-label="Clear filter" title="Clear filter" onClick={() => setFilter("")}>
              <Icon name="x" size={11} />
            </button>
          )}
        </div>

        <span className="rf-spacer" />

        {/* Undo / Redo */}
        <button
          type="button"
          className="rf-ib sm rf-desktop-only"
          disabled={!undoStack.length}
          title={undoStack.length ? `Undo: ${undoStack[undoStack.length - 1].label} (Ctrl+Z)` : "Undo (Ctrl+Z)"}
          onClick={() => undoRef.current()}
        >
          <Icon name="undo" size={14} />
        </button>
        <button
          type="button"
          className="rf-ib sm rf-desktop-only"
          disabled={!redoStack.length}
          title={redoStack.length ? `Redo: ${redoStack[redoStack.length - 1].label} (Ctrl+Y)` : "Redo (Ctrl+Y)"}
          onClick={() => redoRef.current()}
        >
          <Icon name="rotate" size={14} />
        </button>

        {clip && (
          <span className="rf-chip">
            <Icon name={clip.op === "cut" ? "cut" : "copy"} size={11} />
            {clip.paths.length}
            {cur.writable && !cur.archive && !cur.special && (
              <button type="button" className="rf-link" onClick={() => paste(actPane)}>
                Paste
              </button>
            )}
            <button type="button" className="rf-link" onClick={() => setClip(null)}>
              ×
            </button>
          </span>
        )}

        {canCompareSelected && (
          <button
            type="button"
            className="rf-btn sm primary"
            onClick={() => openDirectLook(actPane)}
          >
            <Icon name="columns" size={13} /> Compare
          </button>
        )}

        {canComparePanes && !canCompareSelected && (
          <button type="button" className="rf-btn sm rf-desktop-only" title="What is different between the two panes" onClick={openCompare}>
            <Icon name="columns" size={13} /> Compare
          </button>
        )}

        {!cur.archive && !cur.special && (
          <button
            type="button"
            className="rf-btn sm rf-desktop-only"
            disabled={sizingBusy}
            title="Calculate folder sizes in this view"
            onClick={() => calculateAllFolderSizes(actPane)}
          >
            <Icon name="gauge" size={13} /> {sizingBusy ? "Measuring…" : "Sizes"}
          </button>
        )}

        <button
          type="button"
          className={"rf-btn sm rf-desktop-only" + (dualPane ? " on" : "")}
          title="Dual pane (F3)"
          onClick={() => setDualPane((v) => !v)}
        >
          <Icon name="columns" size={13} /> Dual
        </button>

        <button
          type="button"
          className={"rf-btn sm" + (showShelf ? " on" : "")}
          title="Toggle Shelf drawer"
          onClick={() => setShowShelf((v) => !v)}
        >
          <Icon name="inbox" size={13} />
          <span className="rf-desktop-only">Shelf</span>
          {shelf.length > 0 && ` (${shelf.length})`}
        </button>

        <button
          type="button"
          className={"rf-btn sm" + (showPreview ? " on" : "")}
          title="Preview pane (Alt+P)"
          onClick={() => setShowPreview((v) => !v)}
        >
          <Icon name="panel-right" size={13} />
          <span className="rf-desktop-only">Preview</span>
        </button>

        <button
          type="button"
          className="rf-ib sm"
          title="Refresh"
          onClick={() => refresh(actPane)}
        >
          <Icon name="refresh" size={14} />
        </button>
      </div>

      {/* 3. Main Workspace */}
      <div className="rf-workspace">
        <div
          className={"rf-sidebar-scrim" + (mobileSide ? " open" : "")}
          onClick={() => setMobileSide(false)}
        />
        <aside className={"rf-sidebar" + (mobileSide ? " open" : "")}>
          {!lockDevice && <div className="rf-side-sec">Places</div>}
          {places.filter((pl) => !pl.pc).map((pl) => (
            <button
              key={pl.key}
              type="button"
              className={
                "rf-place" +
                (!cur.special && cur.place === pl.key && !cur.path && !cur.archive ? " on" : "") +
                (dropOn === `p:${pl.key}` ? " drop" : "")
              }
              onClick={() => {
                go(actPane, pl.key, "");
                setMobileSide(false);
              }}
              onDragOver={dragOverKey(`p:${pl.key}`)}
              onDrop={(ev) => {
                ev.preventDefault();
                setDropOn("");
                if (pl.key === cur.place) void onDropTarget(actPane, "", ev);
              }}
            >
              <Icon name={pl.key === "me" ? "home" : pl.key === "store" ? "package" : pl.key === "nas" || pl.key === "all" ? "hard-drive" : "users"} size={15} />
              <span>{pl.label}</span>
              {!pl.writable && <small>RO</small>}
            </button>
          ))}

          {onDevice && !lockDevice && (
            <button type="button" className="rf-place" onClick={onDevice}>
              <Icon name="laptop" size={15} />
              <span>This device</span>
              <small>tab</small>
            </button>
          )}

          {(() => {
            const pcPlaces = places.filter((pl) => pl.pc);
            if (!pcPlaces.length && !pcIt) return null;
            const devices = [...new Set(pcPlaces.map((pl) => pl.device || ""))];
            const allMine = pcPlaces.every((pl) => pl.mine);
            const q = pcQ.trim().toLowerCase();
            return (
              <>
                <div className="rf-side-sec">
                  <span>{lockDevice ? "This PC" : allMine && devices.length <= 1 ? "My PC" : "PCs"}</span>
                  {pcIt && !lockDevice && (
                    <button type="button" className="rf-ib xs" title="Open another PC's folders (IT)" aria-expanded={pcPick}
                      onClick={() => setPcPick((v) => !v)}>
                      <Icon name={pcPick ? "x" : "plus"} size={12} />
                    </button>
                  )}
                </div>
                {pcPick && (
                  <div className="rf-pc-pick">
                    <input className="rf-input rf-pc-q" placeholder="Find a PC or person" value={pcQ} autoFocus aria-label="Find a PC"
                      onChange={(e) => setPcQ(e.target.value)} />
                    <div className="rf-pc-list">
                      {pcs
                        .filter((pc) => !q || pc.host.toLowerCase().includes(q) || pc.user.toLowerCase().includes(q))
                        .slice(0, 60)
                        .map((pc) => (
                          <button key={pc.device} type="button" className="rf-place" disabled={!pc.user}
                            title={pc.user ? `${pc.host} · signed in: ${pc.user}` : `${pc.host} · nobody signed in`}
                            onClick={() => openPc(pc)}>
                            <i className={"rf-dot" + (pc.online ? " on" : "")} aria-label={pc.online ? "online" : "offline"} />
                            <span>{pc.host}</span>
                            <small>{pc.user || "nobody"}</small>
                          </button>
                        ))}
                      {!pcs.length && <small className="rf-faint rf-pc-none">No PCs with KILO-Shell yet.</small>}
                    </div>
                  </div>
                )}
                {!pcPlaces.length && !pcPick && (
                  <small className="rf-faint rf-pc-none">Press + to open a PC's folders.</small>
                )}
                {devices.map((dev) => {
                  const list = pcPlaces.filter((pl) => (pl.device || "") === dev);
                  const h = list[0];
                  return (
                    <div key={dev} className="rf-pc-group">
                      <div className="rf-pc-host" title={h.online ? "Online" : "Offline — folders open again when the PC is back"}>
                        <i className={"rf-dot" + (h.online ? " on" : "")} />
                        <Icon name="laptop" size={13} />
                        <span>{h.host || "PC"}{h.mine ? "" : ` · ${h.profile}`}</span>
                      </div>
                      {list.map((pl) => (
                        <button
                          key={pl.key}
                          type="button"
                          className={
                            "rf-place rf-pc-place" +
                            (!cur.special && cur.place === pl.key && !cur.path && !cur.archive ? " on" : "") +
                            (dropOn === `p:${pl.key}` ? " drop" : "")
                          }
                          onClick={() => {
                            go(actPane, pl.key, "");
                            setMobileSide(false);
                          }}
                          onDragOver={dragOverKey(`p:${pl.key}`)}
                          onDrop={(ev) => {
                            ev.preventDefault();
                            setDropOn("");
                            if (pl.key === cur.place) void onDropTarget(actPane, "", ev);
                          }}
                        >
                          <Icon name={PC_FOLDER_ICON[pl.folder || ""] || "folder"} size={15} />
                          <span>{pl.folder || pl.label}</span>
                        </button>
                      ))}
                    </div>
                  );
                })}
              </>
            );
          })()}

          {!lockDevice && <div className="rf-side-sec">Collections</div>}
          {!lockDevice && (<>
          <button
            type="button"
            className={"rf-place" + (cur.special?.kind === "tags" ? " on" : "")}
            onClick={() => {
              openSpecialTags(null);
              setMobileSide(false);
            }}
          >
            <Icon name="tag" size={15} />
            <span>Tags</span>
            {Object.keys(tags).length > 0 && <small>{Object.keys(tags).length}</small>}
          </button>
          <div className="rf-tag-filter-row">
            {TAG_COLOURS.map((tc) => (
              <button
                key={tc.id}
                type="button"
                title={`Filter ${tc.label} tags`}
                className={
                  "rf-tag-pick" +
                  (cur.special?.kind === "tags" && cur.special.colour === tc.id ? " on" : "")
                }
                style={{ background: tc.hex }}
                onClick={() => {
                  openSpecialTags(tc.id);
                  setMobileSide(false);
                }}
              />
            ))}
          </div>

          <button
            type="button"
            className={"rf-place" + (cur.special?.kind === "trash" ? " on" : "")}
            onClick={() => {
              openSpecialTrash();
              setMobileSide(false);
            }}
          >
            <Icon name="trash" size={15} />
            <span>Recycle bin</span>
            {trashItems.length > 0 && <small>{trashItems.length}</small>}
          </button>
          </>)}

          {!lockDevice && (<>
          <div className="rf-side-sec">
            <span>Favourites</span>
            {!cur.special && !cur.archive && (
              <button
                type="button"
                className="rf-ib xs"
                title="Pin current folder"
                onClick={() =>
                  setFavs((f) =>
                    f.some((x) => x.place === cur.place && x.path === cur.path)
                      ? f
                      : [
                          ...f,
                          {
                            place: cur.place,
                            path: cur.path,
                            label: basename(cur.path) || placeLabel(cur.place),
                          },
                        ]
                  )
                }
              >
                <Icon name="plus" size={12} />
              </button>
            )}
          </div>
          {favs.length === 0 && (
            <small className="rf-faint" style={{ padding: "2px 8px" }}>
              Press + to pin current folder.
            </small>
          )}
          {favs.map((f, k) => (
            <div key={`${f.place}|${f.path}`} className="rf-fav-row">
              <button
                type="button"
                className={
                  "rf-place" +
                  (!cur.special && cur.place === f.place && cur.path === f.path ? " on" : "")
                }
                title={`${placeLabel(f.place)} / ${f.path}`}
                onClick={() => {
                  go(actPane, f.place, f.path);
                  setMobileSide(false);
                }}
              >
                <Icon name="star" size={14} />
                <span>{f.label}</span>
              </button>
              <button
                type="button"
                className="rf-ib xs rf-fav-rm"
                title="Remove favourite"
                onClick={() => setFavs((x) => x.filter((_, j) => j !== k))}
              >
                <Icon name="x" size={11} />
              </button>
            </div>
          ))}

          {recent.length > 0 && (
            <>
              <div className="rf-side-sec">Recent</div>
              {recent.slice(0, 6).map((f) => (
                <button
                  key={`${f.place}|${f.path}`}
                  type="button"
                  className="rf-place"
                  title={`${placeLabel(f.place)} / ${f.path}`}
                  onClick={() => {
                    go(actPane, f.place, f.path);
                    setMobileSide(false);
                  }}
                >
                  <Icon name="history" size={14} />
                  <span>{f.label}</span>
                </button>
              ))}
            </>
          )}

          <div className="rf-side-sec">
            <span>Network</span>
            <button
              type="button"
              className="rf-ib xs"
              title="Add network location"
              onClick={() => setNetDlg({ label: "", addr: "", add: true })}
            >
              <Icon name="plus" size={12} />
            </button>
          </div>
          {places
            .filter((p) => p.unc)
            .map((p) => (
              <button
                key={"net:" + p.key}
                type="button"
                className="rf-place"
                title={p.unc}
                onClick={() => setNetDlg({ label: p.label, addr: p.unc!, smb: p.smb })}
              >
                <Icon name="network" size={14} />
                <span>{p.label} (SMB)</span>
              </button>
            ))}
          {nets.map((n, k) => (
            <div key={`u:${n.label}|${n.addr}`} className="rf-fav-row">
              <button
                type="button"
                className="rf-place"
                title={n.addr}
                onClick={() => setNetDlg(n)}
              >
                <Icon name="globe" size={14} />
                <span>{n.label}</span>
              </button>
              <button
                type="button"
                className="rf-ib xs rf-fav-rm"
                title="Remove"
                onClick={() => setNets((x) => x.filter((_, j) => j !== k))}
              >
                <Icon name="x" size={11} />
              </button>
            </div>
          ))}

          </>)}

          {xfers.length > 0 && (
            <>
              <div className="rf-side-sec">
                <span>Transfers {upXfers.length > 0 ? `(${upXfers.length})` : ""}</span>
                <button
                  type="button"
                  className="rf-link"
                  onClick={() => setXfers((x) => x.filter((t) => t.state === "up" || t.state === "queued"))}
                >
                  clear
                </button>
              </div>
              <div className="rf-xfers">
                {xfers
                  .slice(-20)
                  .reverse()
                  .map((t) => (
                    <div key={t.id} className={"rf-xfer " + t.state}>
                      <span className="rf-xfer-n" title={t.name}>
                        {t.name}
                      </span>
                      <div className="rf-xfer-bar">
                        <i
                          style={{
                            width: `${t.size ? (100 * t.done) / t.size : t.state === "ok" ? 100 : 0}%`,
                          }}
                        />
                      </div>
                      <small className="rf-muted">
                        {t.state === "up"
                          ? `${formatSize(t.done)} / ${formatSize(t.size)}`
                          : t.state === "ok"
                          ? "Done"
                          : t.state === "err"
                          ? t.err || "Failed"
                          : "Queued"}
                        {t.state === "up" && (
                          <button type="button" className="rf-link" onClick={() => t.xhr?.abort()}>
                            {" "}
                            cancel
                          </button>
                        )}
                      </small>
                    </div>
                  ))}
              </div>
            </>
          )}
        </aside>

        {/* Panes */}
        <div className={"rf-panes" + (dualPane ? " split" : "")}>
          {renderPane(activeTab.pane, 0)}
          {dualPane && renderPane(secondPane, 1)}
        </div>

        {/* Preview Pane (Alt+P) */}
        {showPreview && (
          <PreviewPane
            pane={cur}
            selected={activeSel}
            pathOf={(e) => pathOf(cur, e)}
            placeLabel={placeLabel(one?.vPlace || cur.place)}
            tags={tags}
            folderSizes={folderSizes}
            onMeasureFolder={measureFolder}
            onSetTag={applyTag}
            onOpen={(e) => open(actPane, e)}
            onEditOffice={(e) => nav(docUrl(cur.place, pathOf(cur, e), "edit"))}
            onDirectLook={() => openDirectLook(actPane)}
            onDownload={() => download(actPane, activeSel)}
            onCompare={() => openDirectLook(actPane)}
            onClose={() => setShowPreview(false)}
          />
        )}

        {/* The Shelf Drawer */}
        {showShelf && (
          <ShelfDrawer
            items={shelf}
            places={places}
            curPlace={cur.place}
            curPath={cur.path}
            curWritable={cur.writable && !cur.archive && !cur.special}
            onAddDrop={addToShelf}
            onCopyHere={(pl, paths) => transfer("copy", pl, paths, cur.path, cur.place)}
            onMoveHere={(pl, paths) => transfer("move", pl, paths, cur.path, cur.place)}
            onRemove={(it) =>
              setShelf((prev) => prev.filter((x) => !(x.place === it.place && x.path === it.path)))
            }
            onClear={() => setShelf([])}
            onClose={() => setShowShelf(false)}
          />
        )}
      </div>

      {/* 4. Mobile Bottom Action Bar (Android) */}
      <nav className="rf-mob-bar" aria-label="Mobile actions">
        <button
          type="button"
          className="rf-mob-act"
          disabled={!cur.back.length}
          onClick={() => goBack(actPane)}
        >
          <Icon name="arrow-left" size={16} />
          <span>Back</span>
        </button>
        <button
          type="button"
          className="rf-mob-act"
          disabled={(!cur.path && !cur.archive) || !!cur.special}
          onClick={() => goUp(actPane)}
        >
          <Icon name="arrow-up" size={16} />
          <span>Up</span>
        </button>
        {activeSel.length > 0 ? (
          <>
            <button
              type="button"
              className="rf-mob-act"
              onClick={() => openDirectLook(actPane)}
            >
              <Icon name="eye" size={16} />
              <span>Look</span>
            </button>
            <button
              type="button"
              className="rf-mob-act"
              onClick={() => copyCut(actPane, "copy")}
            >
              <Icon name="copy" size={16} />
              <span>Copy</span>
            </button>
            {cur.writable && !cur.archive && !cur.special && (
              <button
                type="button"
                className="rf-mob-act"
                onClick={() =>
                  setDlg({
                    kind: "delete",
                    pane: actPane,
                    names: activeSel.map((e) => e.name),
                  })
                }
              >
                <Icon name="trash" size={16} />
                <span>Delete</span>
              </button>
            )}
          </>
        ) : (
          <>
            {cur.writable && !cur.archive && !cur.special && (
              <ProgressButton
                className="rf-mob-act"
                state={uploadState}
                progress={uploadPct}
                multiple
                onFiles={(fl) => {
                  upload(actPane, [...fl].map((f) => ({ file: f, rel: f.name })));
                }}
                doneLabel="Sent"
              >
                <Icon name="upload" size={16} />
                <span>Upload</span>
              </ProgressButton>
            )}
            {cur.writable && !cur.archive && !cur.special && (
              <button
                type="button"
                className="rf-mob-act"
                onClick={() => {
                  setDlgText("New folder");
                  setDlg({ kind: "mkdir", pane: actPane });
                }}
              >
                <Icon name="folder-plus" size={16} />
                <span>Folder</span>
              </button>
            )}
            <button
              type="button"
              className="rf-mob-act"
              onClick={() => setQuickSearch(true)}
            >
              <Icon name="search" size={16} />
              <span>Search</span>
            </button>
          </>
        )}
      </nav>

      {/* Context Menu */}
      {menu && (() => {
        const p = panes[menu.pane];
        const s = selected(p);
        const w = p.writable && !p.archive && !p.special;
        const inArch = !!p.archive;
        const inTags = p.special?.kind === "tags";
        const menuFlip = menu.x > innerWidth - 430;
        const mItem = (
          ic: string,
          lbl: string,
          fn: () => void,
          dis = false,
          kbd = "",
          danger = false
        ) => (
          <button
            type="button"
            className={"rf-menu-btn" + (danger ? " danger" : "")}
            disabled={dis}
            onClick={() => {
              setMenu(null);
              fn();
            }}
          >
            <Icon name={ic} size={14} />
            <span>{lbl}</span>
            {kbd && <kbd>{kbd}</kbd>}
          </button>
        );

        const targetPlace = menu.entry?.vPlace || p.place;
        const targetPaths = s.map((e) => e.vPath ?? pathOf(p, e));

        return (
          <div
            ref={rfMenuRef}
            className="rf-menu rf-portal gm-origin-menu"
            style={{ ...themeStyle, left: menu.x, top: menu.y, transformOrigin: "top left" }}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            {menu.entry ? (
              <>
                {mItem(
                  menu.entry.dir ? "folder-open" : "eye",
                  menu.entry.dir
                    ? "Open"
                    : isArchiveName(menu.entry.name) && !inArch
                    ? "Browse archive"
                    : OFFICE_RE.test(menu.entry.name)
                    ? `Open in ${officeApp(menu.entry.name)}`
                    : "Open",
                  () => open(menu.pane, menu.entry!),
                  s.length > 1,
                  "Enter"
                )}
                {(menu.entry.dir || isArchiveName(menu.entry.name)) && !inArch &&
                  mItem("plus", "Open in new tab", () =>
                    addTab(targetPlace, menu.entry!.vPath ?? pathOf(p, menu.entry!))
                  )}
                {(menu.entry.dir || isArchiveName(menu.entry.name)) && !inArch &&
                  mItem("columns", "Open in other pane", () => {
                    const destPath = menu.entry!.vPath ?? pathOf(p, menu.entry!);
                    if (!dualPane) setDualPane(true);
                    const other: 0 | 1 = menu.pane === 0 ? 1 : 0;
                    if (isArchiveName(menu.entry!.name)) {
                      loadArchive(other, targetPlace, destPath, "");
                    } else {
                      go(other, targetPlace, destPath);
                    }
                  })}
                {mItem(
                  "maximize",
                  s.length === 2 && s.every((x) => !x.dir && kindOf(x) === "text")
                    ? "Compare files"
                    : "DirectLook",
                  () => openDirectLook(menu.pane),
                  false,
                  "Space"
                )}
                {!menu.entry.dir &&
                  OFFICE_RE.test(menu.entry.name) &&
                  w &&
                  mItem("pencil", `Edit in ${officeApp(menu.entry.name)}`, () =>
                    nav(docUrl(p.place, pathOf(p, menu.entry!), "edit"))
                  )}
                {mItem(
                  "download",
                  s.length > 1 || menu.entry.dir ? (isPc(p.place) ? "Download as .zip" : "Download as .tar") : "Download",
                  () => download(menu.pane, s),
                  inArch && (s.length > 1 || menu.entry.dir)
                )}
                {!inArch && !isPc(targetPlace) &&
                  mItem("copy", "Copy UNC path", () => {
                    const unc = buildUncPath(
                      places.find((x) => x.key === targetPlace),
                      menu.entry!.vPath ?? pathOf(p, menu.entry!)
                    );
                    navigator.clipboard
                      ?.writeText(unc)
                      .then(() => toast(`Copied ${unc}`))
                      .catch(() => toast("Copy failed"));
                  })}

                {!inArch && (
                  <>
                    <hr />
                    {w && mItem("cut", "Cut", () => copyCut(menu.pane, "cut"), false, "Ctrl+X")}
                    {!inTags && mItem("copy", "Copy", () => copyCut(menu.pane, "copy"), false, "Ctrl+C")}
                    {w && menu.entry.dir && clip &&
                      mItem("paste", "Paste into folder", () =>
                        paste(menu.pane, pathOf(p, menu.entry!))
                      )}
                    {w && s.length === 1 && !menu.entry.rel &&
                      mItem(
                        "pencil",
                        "Rename",
                        () => {
                          setDlgText(menu.entry!.name);
                          setDlg({ kind: "rename", pane: menu.pane, entry: menu.entry! });
                        },
                        false,
                        "F2"
                      )}
                    {w && s.length > 1 &&
                      mItem(
                        "pencil",
                        "Bulk rename…",
                        () =>
                          setBulkDlg({
                            pane: menu.pane,
                            items: s.map((e) => ({ entry: e, fullPath: pathOf(p, e) })),
                          }),
                        false,
                        "F2"
                      )}
                    {!isPc(targetPlace) && (
                    <div className={"rf-menu-sub" + (menuFlip ? " flip-left" : "")}>
                      <button type="button" className="rf-menu-btn">
                        <Icon name="tag" size={14} />
                        <span>Tag</span>
                        <Icon name="chevron" size={12} />
                      </button>
                      <div className="rf-menu-submenu">
                        {TAG_COLOURS.map((tc) => (
                          <button
                            key={tc.id}
                            type="button"
                            className="rf-menu-btn"
                            onClick={() => {
                              setMenu(null);
                              applyTag(targetPlace, targetPaths, tc.id);
                            }}
                          >
                            <i className="rf-tag-dot" style={{ background: tc.hex }} />
                            <span>{tc.label}</span>
                          </button>
                        ))}
                        <hr />
                        <button
                          type="button"
                          className="rf-menu-btn"
                          onClick={() => {
                            setMenu(null);
                            applyTag(targetPlace, targetPaths, null);
                          }}
                        >
                          <Icon name="x" size={12} />
                          <span>None</span>
                        </button>
                      </div>
                    </div>
                    )}

                    {mItem("inbox", "Add to Shelf", () => addToShelf(targetPlace, targetPaths))}

                    {w && !inTags && (
                      <div className={"rf-menu-sub" + (menuFlip ? " flip-left" : "")}>
                        <button type="button" className="rf-menu-btn">
                          <Icon name="archive" size={14} />
                          <span>Compress</span>
                          <Icon name="chevron" size={12} />
                        </button>
                        <div className="rf-menu-submenu">
                          <button
                            type="button"
                            className="rf-menu-btn"
                            onClick={() => {
                              setMenu(null);
                              compressSelected(menu.pane, "zip");
                            }}
                          >
                            <Icon name="file-archive" size={13} />
                            <span>Compress to .zip</span>
                          </button>
                          {!isPc(p.place) && (
                          <button
                            type="button"
                            className="rf-menu-btn"
                            onClick={() => {
                              setMenu(null);
                              compressSelected(menu.pane, "7z");
                            }}
                          >
                            <Icon name="file-archive" size={13} />
                            <span>Compress to .7z</span>
                          </button>
                          )}
                          {!isPc(p.place) && (
                          <button
                            type="button"
                            className="rf-menu-btn"
                            onClick={() => {
                              setMenu(null);
                              openZip(menu.pane);
                            }}
                          >
                            <Icon name="lock" size={13} />
                            <span>More options…</span>
                          </button>
                          )}
                        </div>
                      </div>
                    )}

                    {w && s.length === 1 && isArchiveName(menu.entry.name) && (
                      <div className={"rf-menu-sub" + (menuFlip ? " flip-left" : "")}>
                        <button type="button" className="rf-menu-btn">
                          <Icon name="folder-open" size={14} />
                          <span>Extract</span>
                          <Icon name="chevron" size={12} />
                        </button>
                        <div className="rf-menu-submenu">
                          <button
                            type="button"
                            className="rf-menu-btn"
                            onClick={() => {
                              setMenu(null);
                              extractArchive(p.place, pathOf(p, menu.entry!));
                            }}
                          >
                            <span>Extract here</span>
                          </button>
                          <button
                            type="button"
                            className="rf-menu-btn"
                            onClick={() => {
                              setMenu(null);
                              setExtractDlg({
                                place: p.place,
                                archivePath: pathOf(p, menu.entry!),
                                archiveName: menu.entry!.name,
                                defaultDir: p.path,
                              });
                            }}
                          >
                            <span>Extract to…</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {inArch && places.find((x) => x.key === p.archive!.place)?.writable && (
                  <>
                    <hr />
                    {mItem("archive", "Extract selected here", () =>
                      extractArchive(
                        p.archive!.place,
                        p.archive!.archivePath,
                        undefined,
                        s.map((e) => e.archiveEntry!).filter(Boolean)
                      )
                    )}
                    {mItem("folder-open", "Extract selected to…", () =>
                      setExtractDlg({
                        place: p.archive!.place,
                        archivePath: p.archive!.archivePath,
                        archiveName: basename(p.archive!.archivePath),
                        defaultDir: parent(p.archive!.archivePath),
                        entries: s.map((e) => e.archiveEntry!).filter(Boolean),
                      })
                    )}
                  </>
                )}

                {menu.entry.dir && !inArch && (
                  <>
                    {!isPc(targetPlace) && mItem("pie", "Disk usage", () =>
                      setUsageDlg({ place: targetPlace, path: menu.entry!.vPath ?? pathOf(p, menu.entry!) })
                    )}
                    {mItem("star", "Add to favourites", () =>
                      setFavs((f) => [
                        ...f,
                        {
                          place: targetPlace,
                          path: menu.entry!.vPath ?? pathOf(p, menu.entry!),
                          label: menu.entry!.name,
                        },
                      ])
                    )}
                  </>
                )}

                <hr />
                {mItem("info", "Properties", () => setShowPreview(true))}
                {w && (
                  <>
                    {mItem(
                      "trash",
                      `Delete${s.length > 1 ? ` ${s.length} items` : ""}`,
                      () =>
                        setDlg({
                          kind: "delete",
                          pane: menu.pane,
                          names: s.map((e) => e.name),
                        }),
                      false,
                      "Del",
                      true
                    )}
                    {mItem(
                      "danger",
                      "Delete permanently",
                      () =>
                        setDlg({
                          kind: "perm-delete",
                          pane: menu.pane,
                          names: s.map((e) => e.name),
                        }),
                      false,
                      "Shift+Del",
                      true
                    )}
                  </>
                )}
              </>
            ) : (
              <>
                {w &&
                  mItem(
                    "folder-plus",
                    "New folder",
                    () => {
                      setDlgText("New folder");
                      setDlg({ kind: "mkdir", pane: menu.pane });
                    },
                    false,
                    "Ctrl+Shift+N"
                  )}
                {w &&
                  clip &&
                  mItem(
                    "paste",
                    `Paste ${clip.paths.length} item${clip.paths.length > 1 ? "s" : ""}`,
                    () => paste(menu.pane),
                    false,
                    "Ctrl+V"
                  )}
                {mItem(
                  "check-square",
                  "Select all",
                  () => updPane(menu.pane, (x) => ({ ...x, sel: new Set(shown(x).map(itemKey)) })),
                  false,
                  "Ctrl+A"
                )}
                <hr />
                <div className={"rf-menu-sub" + (menuFlip ? " flip-left" : "")}>
                  <button type="button" className="rf-menu-btn">
                    <Icon name="layout-grid" size={14} />
                    <span>View</span>
                    <Icon name="chevron" size={12} />
                  </button>
                  <div className="rf-menu-submenu">
                    {(
                      [
                        ["details", "Details"],
                        ["grid", "Grid"],
                        ["list", "List"],
                        ["columns", "Columns"],
                        ["photos", "Photos"],
                      ] as [ViewMode, string][]
                    ).map(([vm, lbl]) => (
                      <button
                        key={vm}
                        type="button"
                        className="rf-menu-btn"
                        onClick={() => {
                          setMenu(null);
                          setView(vm);
                        }}
                      >
                        <Icon name={view === vm ? "check" : "circle"} size={12} />
                        <span>{lbl}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className={"rf-menu-sub" + (menuFlip ? " flip-left" : "")}>
                  <button type="button" className="rf-menu-btn">
                    <Icon name="layers" size={14} />
                    <span>Group by</span>
                    <Icon name="chevron" size={12} />
                  </button>
                  <div className="rf-menu-submenu">
                    {(
                      [
                        ["none", "None"],
                        ["type", "Type"],
                        ["date", "Date"],
                        ["size", "Size"],
                      ] as [GroupBy, string][]
                    ).map(([gb, lbl]) => (
                      <button
                        key={gb}
                        type="button"
                        className="rf-menu-btn"
                        onClick={() => {
                          setMenu(null);
                          setGroupBy(gb);
                        }}
                      >
                        <Icon name={groupBy === gb ? "check" : "circle"} size={12} />
                        <span>{lbl}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <hr />
                {!inArch && !p.special && mItem("gauge", "Calculate folder sizes", () => calculateAllFolderSizes(menu.pane))}
                {toolsHere(p) && mItem("copy", "Find files that are there twice", () => openDup(menu.pane))}
                {canComparePanes && mItem("columns", "Compare the two panes", openCompare)}
                {!inArch && !p.special && !isPc(p.place) && mItem("pie", "Disk usage", () => setUsageDlg({ place: p.place, path: p.path }))}
                {inArch && places.find((x) => x.key === p.archive!.place)?.writable &&
                  mItem("archive", "Extract all here", () =>
                    extractArchive(p.archive!.place, p.archive!.archivePath)
                  )}
                <hr />
                {mItem("refresh", "Refresh", () => refresh(menu.pane))}
              </>
            )}
          </div>
        );
      })()}

      {/* Standard Modals via Dashboard Modal helper */}
      {dlg &&
        dlg.kind !== "replace" && (
          <Modal
            title={
              {
                rename: "Rename",
                mkdir: "New folder",
                delete: "Move to Recycle bin",
                "perm-delete": "Delete permanently",
                "purge-sel": "Delete forever",
                "purge-all": "Empty Recycle bin",
              }[dlg.kind]
            }
            onClose={() => { if (!dlgBusy) setDlg(null); }}
            width={460}
            footer={
              <>
                <button className="btn" disabled={dlgBusy} onClick={() => setDlg(null)}>
                  Cancel
                </button>
                <button
                  className={
                    "btn " +
                    (["delete", "perm-delete", "purge-sel", "purge-all"].includes(dlg.kind)
                      ? "danger"
                      : "primary")
                  }
                  disabled={
                    dlgBusy || ((dlg.kind === "rename" || dlg.kind === "mkdir") && !dlgText.trim())
                  }
                  onClick={doDialog}
                >
                  {dlg.kind === "delete"
                    ? "Move to bin"
                    : dlg.kind === "perm-delete" || dlg.kind === "purge-sel"
                    ? "Delete forever"
                    : dlg.kind === "purge-all"
                    ? "Empty bin"
                    : dlg.kind === "mkdir"
                    ? "Create"
                    : "Rename"}
                </button>
              </>
            }
          >
            {dlg.kind === "delete" ? (
              <p>
                Move{" "}
                {dlg.names!.length === 1 ? (
                  <b>{dlg.names![0]}</b>
                ) : (
                  <b>{dlg.names!.length} items</b>
                )}{" "}
                {isPc(panes[dlg.pane]?.place)
                  ? `to the Recycle Bin on ${places?.find((x) => x.key === panes[dlg.pane]?.place)?.host || "the PC"}?`
                  : "to the Recycle bin?"}
                {dlg.names!.length > 1 && (
                  <small className="faint" style={{ display: "block", marginTop: 4 }}>
                    {dlg.names!.slice(0, 8).join(", ")}
                    {dlg.names!.length > 8 ? "…" : ""}
                  </small>
                )}
              </p>
            ) : dlg.kind === "perm-delete" ? (
              <p>
                Permanently delete{" "}
                {dlg.names!.length === 1 ? (
                  <b>{dlg.names![0]}</b>
                ) : (
                  <b>{dlg.names!.length} items</b>
                )}
                ? This skips the Recycle bin and cannot be undone.
              </p>
            ) : dlg.kind === "purge-sel" ? (
              <p>
                Permanently delete <b>{dlg.ids?.length}</b> item
                {(dlg.ids?.length || 0) > 1 ? "s" : ""} from the Recycle bin? This cannot be undone.
              </p>
            ) : dlg.kind === "purge-all" ? (
              <p>Empty the entire Recycle bin permanently? This cannot be undone.</p>
            ) : (
              <input
                className="input"
                autoFocus
                value={dlgText}
                onChange={(e) => setDlgText(e.target.value)}
                onFocus={(e) => {
                  const v = e.target.value;
                  const d = v.lastIndexOf(".");
                  e.target.setSelectionRange(0, dlg.kind === "rename" && d > 0 ? d : v.length);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && dlgText.trim() && !dlgBusy) doDialog();
                }}
              />
            )}
          </Modal>
        )}

      {dlg && dlg.kind === "replace" && (
        <Modal
          title="Already exists"
          onClose={() => {
            dlg.resolve?.(false);
          }}
          width={440}
          footer={
            <>
              <button
                className="btn"
                onClick={() => {
                  dlg.resolve?.(false);
                }}
              >
                Skip
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  dlg.resolve?.(true);
                }}
              >
                Replace
              </button>
            </>
          }
        >
          <p>
            <b>{dlg.names?.[0]}</b> already exists in this folder. Replace it with the uploaded file?
          </p>
        </Modal>
      )}

      {netDlg && (
        <Modal
          title={netDlg.add ? "Add a network location" : netDlg.label}
          onClose={() => setNetDlg(null)}
          width={560}
          footer={
            netDlg.add ? (
              <>
                <button className="btn" onClick={() => setNetDlg(null)}>
                  Cancel
                </button>
                <button
                  className="btn primary"
                  disabled={!netDlg.label.trim() || !netDlg.addr.trim()}
                  onClick={() => {
                    setNets((x) => [
                      ...x,
                      { label: netDlg.label.trim(), addr: netDlg.addr.trim() },
                    ]);
                    setNetDlg(null);
                  }}
                >
                  Add
                </button>
              </>
            ) : (
              <button className="btn" onClick={() => setNetDlg(null)}>
                Close
              </button>
            )
          }
        >
          {netDlg.add ? (
            <div style={{ display: "grid", gap: 12 }}>
              <div className="field">
                <label>Name</label>
                <input
                  className="input"
                  autoFocus
                  placeholder="e.g. Finance shared drive"
                  value={netDlg.label}
                  onChange={(e) => setNetDlg({ ...netDlg, label: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Address</label>
                <input
                  className="input mono"
                  placeholder="\\192.168.1.10\Share  ·  smb://server/share  ·  https://…"
                  value={netDlg.addr}
                  onChange={(e) => setNetDlg({ ...netDlg, addr: e.target.value })}
                />
              </div>
              <small className="faint">
                Saved in this browser. Web addresses open directly; network shares show how to connect.
              </small>
            </div>
          ) : (
            <NetHelp
              addr={netDlg.addr}
              smb={netDlg.smb}
              onCopy={(t) =>
                navigator.clipboard
                  ?.writeText(t)
                  .then(() => toast("Copied"))
                  .catch(() => toast("Copy failed"))
              }
            />
          )}
        </Modal>
      )}

      {/* Rustyfiles Feature Modals */}
      {directLook && (
        <DirectLook
          pane={panes[directLook.pane]}
          entry={directLook.entry}
          diffPair={directLook.diffPair}
          list={shown(panes[directLook.pane])}
          pathOf={(e) => pathOf(panes[directLook.pane], e)}
          onClose={() => setDirectLook(null)}
          onPick={(e) => setDirectLook({ ...directLook, entry: e })}
          onDownload={(e) => download(directLook.pane, [e])}
          onOpenArchive={(e) => {
            const p = panes[directLook.pane];
            goArchive(directLook.pane, e.vPlace || p.place, e.vPath ?? pathOf(p, e), "");
          }}
          themeStyle={themeStyle}
        />
      )}

      {bulkDlg && (
        <BulkRenameModal
          place={panes[bulkDlg.pane].place}
          items={bulkDlg.items}
          onClose={() => setBulkDlg(null)}
          onDone={(pairs) => {
            pushUndo(
              {
                kind: "bulkrename",
                label: `Bulk rename ${pairs.length} item${pairs.length > 1 ? "s" : ""}`,
                place: panes[bulkDlg.pane].place,
                pairs,
              },
              `Renamed ${pairs.length} item${pairs.length > 1 ? "s" : ""}`
            );
            refreshAllVisible();
          }}
          themeStyle={themeStyle}
        />
      )}

      {usageDlg && (
        <DiskUsageModal
          place={usageDlg.place}
          placeLabel={placeLabel(usageDlg.place)}
          initialPath={usageDlg.path}
          onClose={() => setUsageDlg(null)}
          onNavigate={(pa) => go(actPane, usageDlg.place, pa)}
          themeStyle={themeStyle}
        />
      )}

      {extractDlg && (
        <ExtractToModal
          archiveName={extractDlg.archiveName}
          defaultDir={extractDlg.defaultDir}
          selectedCount={extractDlg.entries?.length || 0}
          onClose={() => setExtractDlg(null)}
          onConfirm={(to) => {
            const { place, archivePath, entries } = extractDlg;
            setExtractDlg(null);
            extractArchive(place, archivePath, to, entries);
          }}
          themeStyle={themeStyle}
        />
      )}

      {quickSearch && (
        <QuickSearchPalette
          commands={fileCommands()}
          curPlace={cur.place || places[0].key}
          curPath={cur.path}
          places={places}
          favs={favs}
          recent={recent}
          curItems={cur.items || []}
          onClose={() => setQuickSearch(false)}
          onPickFolder={(pl, pa) => go(actPane, pl, pa)}
          onPickEntry={(pl, pa, entry) => {
            const folder = parent(pa);
            go(actPane, pl, folder);
            if (isArchiveName(entry.name)) {
              goArchive(actPane, pl, pa, "");
            } else {
              setDirectLook({
                pane: actPane,
                entry: { ...entry, vPlace: pl, vPath: pa },
              });
            }
          }}
          themeStyle={themeStyle}
        />
      )}

      {zipDlg && (
        <CompressModal
          {...zipDlg}
          onClose={() => setZipDlg(null)}
          onDone={(n) => {
            toast(`Created "${n}"`);
            refreshAllVisible();
          }}
          themeStyle={themeStyle}
        />
      )}
      {pwDlg && (
        <ArchivePasswordModal
          place={pwDlg.place}
          path={pwDlg.path}
          wrong={pwDlg.wrong}
          onClose={() => setPwDlg(null)}
          onOpen={() => {
            const then = pwDlg.then;
            setPwDlg(null);
            then();
          }}
          themeStyle={themeStyle}
        />
      )}
      {cmpDlg && (
        <CompareModal
          {...cmpDlg}
          onClose={() => setCmpDlg(null)}
          onCopied={(t) => {
            toast(t);
            refreshAllVisible();
          }}
          themeStyle={themeStyle}
        />
      )}
      {dupDlg && (
        <DuplicatesModal
          {...dupDlg}
          onClose={() => setDupDlg(null)}
          onShow={(pa) => {
            setDupDlg(null);
            go(actPane, dupDlg.place, parent(pa));
          }}
          onDelete={async (paths) => {
            try {
              const r = await jpost<{ trash?: string[] }>("/delete", { place: dupDlg.place, paths });
              pushUndo({ kind: "delete", label: `Delete ${paths.length} duplicates`, place: dupDlg.place, paths, trashIds: r.trash || [] }, `${paths.length} files moved to the recycle bin`);
              refreshAllVisible();
              return true;
            } catch (e) {
              toast((e as Error).message);
              return false;
            }
          }}
          themeStyle={themeStyle}
        />
      )}

      {shortcutsOpen && (
        <ShortcutsModal onClose={() => setShortcutsOpen(false)} themeStyle={themeStyle} />
      )}
    </div>
  );
}
