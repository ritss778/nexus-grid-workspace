import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { useSearchParams } from "react-router-dom";
import { api, BASE, csrfToken } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { TranslateButton } from "../components/Translate";
import { Badge, Drawer, Modal, Skeleton, uiConfirm } from "../components/ui";
import { SearchBar, useViewMode, ViewModeToggle } from "../components/ViewMode";
import { useApp } from "../store";
import "./docs-archive.css";

interface NamedOpt {
  key: string;
  name: string;
}

interface TypeOpt {
  id: number | string;
  name: string;
}

interface Meta {
  divisions: NamedOpt[];
  upload_to: NamedOpt[];
  manages: string[];
  admin: boolean;
  audiences: NamedOpt[];
  types: TypeOpt[];
  max_mb: number;
  accept: string;
}

interface Doc {
  id: number;
  title: string;
  created: string;
  added: string;
  type: string;
  pages: number | null;
  mime: string;
  file: string;
  snippet: string;
  division: string;
  audience: string;
  mine: boolean;
  can_edit: boolean;
}

interface DocDetail extends Doc {
  text: string;
}

interface DocListResponse {
  items: Doc[];
  total: number;
  page: number;
  size: number;
}

interface UploadItem {
  id: string;
  doc_id: number | null;
  title: string;
  status: "reading" | "ready" | "failed";
  error: string;
  at: string;
  division: string;
  audience: string;
}

interface PendingFile {
  localId: string;
  file: File;
  title: string;
  type: string;
  division: string;
  audience: string;
  progress: number;
  state: "queued" | "uploading" | "done" | "error" | "rejected";   // error can be tried again, rejected can not
  error: string;
}

function fmtDate(v: string | null | undefined): string {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

function fileExt(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i).toLowerCase() : "";
}

function baseTitle(name: string): string {
  const i = name.lastIndexOf(".");
  return (i > 0 ? name.slice(0, i) : name).replace(/[_-]+/g, " ").trim() || name;
}

function acceptedExts(accept: string): string[] {
  return (accept || "")
    .split(",")
    .map(s => s.trim().toLowerCase())
    .filter(s => s.startsWith("."));
}

function previewKind(doc: Doc): "pdf" | "image" | "text" | "other" {
  const m = (doc.mime || "").toLowerCase();
  const ext = fileExt(doc.file || "");
  if (m.includes("pdf") || ext === ".pdf") return "pdf";
  if (m.startsWith("image/") || [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tif", ".tiff"].includes(ext)) return "image";
  if (m.startsWith("text/") || [".txt", ".csv", ".md", ".log"].includes(ext)) return "text";
  return "other";
}

function DocThumb({ doc }: { doc: Doc }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <Icon name={previewKind(doc) === "image" ? "file-image" : "file-text"} size={24} />;
  }
  return (
    <img
      src={`${BASE}/api/documents/${doc.id}/thumb`}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

export default function DocsArchive() {
  const [sp, setSp] = useSearchParams();
  const { toast } = useApp();
  const [vm, setVm] = useViewMode("docs-archive", "cards");

  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaErr, setMetaErr] = useState("");

  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [divisionFilter, setDivisionFilter] = useState("");
  const [mineOnly, setMineOnly] = useState(false);
  const [unfiledOnly, setUnfiledOnly] = useState(false);

  const [items, setItems] = useState<Doc[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listErr, setListErr] = useState("");
  const reqRef = useRef(0);

  const [recentUploads, setRecentUploads] = useState<UploadItem[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const dragDepth = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadQueue, setUploadQueue] = useState<PendingFile[] | null>(null);
  const [uploading, setUploading] = useState(false);

  const docIdParam = Number(sp.get("doc") || 0);
  const [openDocId, setOpenDocId] = useState<number>(docIdParam || 0);

  useEffect(() => {
    setOpenDocId(docIdParam || 0);
  }, [docIdParam]);

  const setDocInUrl = useCallback(
    (id: number | null) => {
      setSp(prev => {
        const next = new URLSearchParams(prev);
        if (id) next.set("doc", String(id));
        else next.delete("doc");
        return next;
      });
    },
    [setSp],
  );

  // Load metadata
  useEffect(() => {
    let alive = true;
    api
      .get<Meta>("/api/documents/meta")
      .then(m => {
        if (!alive) return;
        setMeta(m);
        setMetaErr("");
      })
      .catch(e => {
        if (!alive) return;
        setMetaErr((e as Error).message || "Could not load archive settings.");
      });
    return () => {
      alive = false;
    };
  }, []);

  const divName = useCallback(
    (key: string) => {
      if (!key) return "Without a label";
      return meta?.divisions.find(d => d.key === key)?.name || key;
    },
    [meta],
  );

  const audName = useCallback(
    (key: string) => {
      if (!key) return "—";
      if (key === "managers") return "Managers only";
      return meta?.audiences.find(a => a.key === key)?.name || key;
    },
    [meta],
  );

  // Fetch documents
  const fetchDocs = useCallback(
    async (targetPage: number, append: boolean) => {
      const rid = ++reqRef.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setListErr("");

      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      params.set("page", String(targetPage));
      if (typeFilter) params.set("type", typeFilter);
      if (divisionFilter) params.set("division", divisionFilter);
      if (mineOnly) params.set("mine", "1");
      if (unfiledOnly) params.set("unfiled", "1");

      try {
        const res = await api.get<DocListResponse>(`/api/documents?${params.toString()}`);
        if (rid !== reqRef.current) return;
        const rows = res.items || [];
        setItems(prev => (append ? [...prev, ...rows] : rows));
        setTotal(res.total || 0);
        setPage(res.page || targetPage);
      } catch (e) {
        if (rid !== reqRef.current) return;
        setListErr((e as Error).message || "Could not load documents.");
        if (!append) {
          setItems([]);
          setTotal(0);
        }
      } finally {
        if (rid === reqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [q, typeFilter, divisionFilter, mineOnly, unfiledOnly],
  );

  useEffect(() => {
    void fetchDocs(1, false);
  }, [fetchDocs]);

  // Recent uploads polling
  const hadReadingRef = useRef(false);
  const loadUploads = useCallback(async () => {
    try {
      const res = await api.get<{ items: UploadItem[] }>("/api/documents/uploads");
      const list = res.items || [];
      setRecentUploads(list);
      const readingNow = list.some(x => x.status === "reading");
      if (hadReadingRef.current && !readingNow) {
        void fetchDocs(1, false);
      }
      hadReadingRef.current = readingNow;
    } catch {
      /* ignore transient poll failures */
    }
  }, [fetchDocs]);

  useEffect(() => {
    void loadUploads();
  }, [loadUploads]);

  const hasReading = useMemo(
    () => recentUploads.some(u => u.status === "reading"),
    [recentUploads],
  );

  useEffect(() => {
    if (!hasReading) return;
    let timer = 0;
    const tick = () => {
      if (document.visibilityState === "visible") {
        void loadUploads();
      }
    };
    timer = window.setInterval(tick, 5000);
    const onVis = () => {
      if (document.visibilityState === "visible") void loadUploads();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [hasReading, loadUploads]);

  // Queue selected/dropped files for upload
  const queueFiles = useCallback(
    (files: FileList | File[]) => {
      const arr = Array.from(files);
      if (!arr.length || !meta) return;                 // the rules (types, size, divisions) must be known first
      const maxBytes = (meta?.max_mb || 50) * 1024 * 1024;
      const allowed = acceptedExts(meta?.accept || "");
      const defaultDiv = meta && meta.upload_to.length === 1 ? meta.upload_to[0].key : "";

      const rows: PendingFile[] = arr.map((file, idx) => {
        const ext = fileExt(file.name);
        let error = "";
        if (meta?.max_mb && file.size > maxBytes) {
          error = `File is larger than ${meta.max_mb} MB.`;
        } else if (allowed.length > 0 && !allowed.includes(ext)) {
          error = `File type "${ext || "unknown"}" is not accepted.`;
        }
        return {
          localId: `${Date.now()}-${idx}-${file.name}`,
          file,
          title: baseTitle(file.name),
          type: "",
          division: defaultDiv,
          audience: "managers",
          progress: 0,
          state: error ? "rejected" : "queued",
          error,
        };
      });
      setUploadQueue(rows);
    },
    [meta],
  );

  const onDragEnter = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current++;
    if (canUpload && e.dataTransfer?.types.includes("Files")) setDragActive(true);
  };

  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const onDragLeave = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragActive(false);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = 0;
    setDragActive(false);
    if (e.dataTransfer?.files?.length) {
      queueFiles(e.dataTransfer.files);
    }
  };

  const hasFilters = Boolean(q.trim() || typeFilter || divisionFilter || mineOnly || unfiledOnly);
  const canLoadMore = items.length < total;
  const visibleUploads = recentUploads.filter(u => u.status === "reading" || u.status === "failed");

  const startUpload = async () => {
    if (!uploadQueue || uploading) return;
    setUploading(true);
    let anySent = false;

    for (const row of uploadQueue) {
      if (row.state === "done" || row.state === "rejected") continue;
      if (meta && meta.upload_to.length > 0 && !row.division) {
        setUploadQueue(prev =>
          prev
            ? prev.map(x =>
                x.localId === row.localId
                  ? { ...x, state: "error", error: "Choose where it belongs." }
                  : x,
              )
            : prev,
        );
        continue;
      }

      setUploadQueue(prev =>
        prev
          ? prev.map(x =>
              x.localId === row.localId ? { ...x, state: "uploading", progress: 0, error: "" } : x,
            )
          : prev,
      );

      const params = new URLSearchParams({
        name: row.file.name,
        division: row.division,
        audience: row.audience || "managers",
        title: row.title.trim() || baseTitle(row.file.name),
      });
      if (row.type) params.set("type", row.type);

      const ok = await new Promise<boolean>(resolve => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `${BASE}/api/documents/upload?${params.toString()}`, true);
        xhr.withCredentials = true;
        xhr.setRequestHeader("x-csrf-token", csrfToken());

        xhr.upload.onprogress = ev => {
          if (!ev.lengthComputable) return;
          const pct = Math.min(100, Math.round((ev.loaded / ev.total) * 100));
          setUploadQueue(prev =>
            prev
              ? prev.map(x => (x.localId === row.localId ? { ...x, progress: pct } : x))
              : prev,
          );
        };

        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            setUploadQueue(prev =>
              prev
                ? prev.map(x =>
                    x.localId === row.localId
                      ? { ...x, state: "done", progress: 100, error: "" }
                      : x,
                  )
                : prev,
            );
            resolve(true);
            return;
          }
          let msg = xhr.statusText || "Upload failed.";
          try {
            const j = JSON.parse(xhr.responseText);
            if (j?.detail) msg = String(j.detail);
          } catch {
            /* not json */
          }
          setUploadQueue(prev =>
            prev
              ? prev.map(x =>
                  x.localId === row.localId ? { ...x, state: "error", error: msg } : x,
                )
              : prev,
          );
          resolve(false);
        };

        xhr.onerror = () => {
          setUploadQueue(prev =>
            prev
              ? prev.map(x =>
                  x.localId === row.localId
                    ? { ...x, state: "error", error: "Network error while uploading." }
                    : x,
                )
              : prev,
          );
          resolve(false);
        };

        xhr.send(row.file);
      });

      if (ok) anySent = true;
    }

    setUploading(false);
    if (anySent) {
      toast("Uploaded. Reading the document now…");
      void loadUploads();
      void fetchDocs(1, false);
    }
  };

  const canUpload = !!meta && meta.upload_to.length > 0;
  const allUploaded =
    !!uploadQueue && uploadQueue.length > 0 && uploadQueue.every(x => x.state === "done");

  return (
    <div
      className="da-root"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {dragActive && (
        <div className="da-drop-overlay" aria-hidden="true">
          <div className="da-drop-box">
            <Icon name="upload" size={32} />
            <strong>Drop files to upload</strong>
            <span>PDF, images, and office documents</span>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={meta?.accept || undefined}
        style={{ display: "none" }}
        onChange={e => {
          if (e.target.files?.length) queueFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {metaErr && <div className="da-err" role="alert">{metaErr}</div>}

      <div className="da-toolbar">
        <div className="da-toolbar-top">
          <SearchBar
            value={q}
            onChange={setQ}
            placeholder="Search the words inside documents"
            debounce={300}
            className="grow"
          />
          <div className="da-toolbar-actions">
            <ViewModeToggle mode={vm} onChange={setVm} />
            {canUpload && (
              <button
                type="button"
                className="da-btn primary"
                onClick={() => fileInputRef.current?.click()}
              >
                <Icon name="upload" size={15} />
                <span>Upload</span>
              </button>
            )}
          </div>
        </div>

        <div className="da-filters">
          <select
            className="da-select"
            aria-label="Document type"
            value={typeFilter}
            onChange={e => setTypeFilter(e.target.value)}
          >
            <option value="">All types</option>
            {(meta?.types || []).map(t => (
              <option key={String(t.id)} value={String(t.id)}>
                {t.name}
              </option>
            ))}
          </select>

          {meta && meta.divisions.length > 1 && (
            <select
              className="da-select"
              aria-label="Division"
              value={divisionFilter}
              onChange={e => setDivisionFilter(e.target.value)}
            >
              <option value="">All divisions</option>
              {meta.divisions.map(d => (
                <option key={d.key} value={d.key}>
                  {d.name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            className={`da-chip${mineOnly ? " active" : ""}`}
            aria-pressed={mineOnly}
            onClick={() => setMineOnly(v => !v)}
          >
            My uploads
          </button>

          {meta?.admin && (
            <button
              type="button"
              className={`da-chip${unfiledOnly ? " active" : ""}`}
              aria-pressed={unfiledOnly}
              onClick={() => setUnfiledOnly(v => !v)}
            >
              Without a label
            </button>
          )}

          {hasFilters && (
            <button
              type="button"
              className="da-btn"
              onClick={() => {
                setQ("");
                setTypeFilter("");
                setDivisionFilter("");
                setMineOnly(false);
                setUnfiledOnly(false);
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {visibleUploads.length > 0 && (
        <section className="da-recent" aria-live="polite" aria-label="Recent uploads">
          <div className="da-recent-head">
            <span>Recent uploads</span>
            {hasReading && <span className="da-recent-status reading">Reading…</span>}
          </div>
          <div className="da-recent-list">
            {visibleUploads.map(u => (
              <div key={u.id} className="da-recent-item">
                <span className="da-recent-title">{u.title || "—"}</span>
                <span className={`da-recent-status ${u.status}`}>
                  {u.status === "reading"
                    ? "Reading"
                    : u.status === "ready"
                      ? "Ready"
                      : "Failed"}
                </span>
                {u.status === "failed" && u.error && (
                  <span className="da-recent-err">{u.error}</span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {listErr && (
        <div className="da-err" role="alert">
          {listErr}{" "}
          <button type="button" className="da-btn" onClick={() => void fetchDocs(1, false)}>
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <Skeleton cards={6} />
      ) : items.length === 0 ? (
        hasFilters ? (
          <EmptyState
            icon="search"
            title="Nothing found"
            hint="Try different words or clear your filters."
          />
        ) : (
          <EmptyState
            icon="file-text"
            title="Nothing here yet. Upload the first document."
            action={
              canUpload ? (
                <button
                  type="button"
                  className="da-btn primary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Icon name="upload" size={15} />
                  <span>Upload</span>
                </button>
              ) : undefined
            }
          />
        )
      ) : vm === "cards" ? (
        <div className="da-grid">
          {items.map(doc => (
            <button
              key={doc.id}
              type="button"
              className="da-card"
              onClick={() => setDocInUrl(doc.id)}
            >
              <div className="da-thumb">
                <DocThumb doc={doc} />
              </div>
              <div className="da-card-title">{doc.title || "—"}</div>
              <div className="da-card-meta">
                <span>{doc.type || "—"}</span>
                <span>·</span>
                <span>{fmtDate(doc.created)}</span>
                <span>·</span>
                <span>{doc.pages != null ? `${doc.pages} p.` : "—"}</span>
              </div>
              <div className="da-badges">
                <Badge tone={doc.division ? "" : "warn"}>{divName(doc.division)}</Badge>
                {doc.audience === "managers" && (
                  <span className="da-badge-lock">
                    <Icon name="lock" size={11} />
                    Managers only
                  </span>
                )}
              </div>
              {q.trim() && doc.snippet && <p className="da-snippet">{doc.snippet}</p>}
            </button>
          ))}
        </div>
      ) : (
        <div className="da-list">
          {items.map(doc => (
            <button
              key={doc.id}
              type="button"
              className="da-row"
              onClick={() => setDocInUrl(doc.id)}
            >
              <div className="da-row-thumb">
                <DocThumb doc={doc} />
              </div>
              <div className="da-row-main">
                <span className="da-row-title">{doc.title || "—"}</span>
                <div className="da-card-meta">
                  <span>{doc.type || "—"}</span>
                  <span>·</span>
                  <span>{fmtDate(doc.created)}</span>
                  <span>·</span>
                  <span>{doc.pages != null ? `${doc.pages} p.` : "—"}</span>
                </div>
                {q.trim() && doc.snippet && <p className="da-snippet">{doc.snippet}</p>}
              </div>
              <div className="da-row-side">
                <Badge tone={doc.division ? "" : "warn"}>{divName(doc.division)}</Badge>
                {doc.audience === "managers" && (
                  <span className="da-badge-lock">
                    <Icon name="lock" size={11} />
                    Managers only
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      )}

      {!loading && items.length > 0 && (
        <div className="da-pager">
          <span className="da-count">
            Showing {items.length} of {total}
          </span>
          {canLoadMore && (
            <button
              type="button"
              className="da-btn"
              disabled={loadingMore}
              onClick={() => void fetchDocs(page + 1, true)}
            >
              {loadingMore ? "Loading…" : "Load more"}
            </button>
          )}
        </div>
      )}

      {openDocId > 0 && (
        <DocDrawer
          docId={openDocId}
          meta={meta}
          divName={divName}
          audName={audName}
          onClose={() => setDocInUrl(null)}
          onSaved={updated => {
            setItems(prev => prev.map(x => (x.id === updated.id ? { ...x, ...updated } : x)));
            void fetchDocs(1, false);
          }}
        />
      )}

      {uploadQueue && (
        <Modal
          title={`Upload ${uploadQueue.length} ${uploadQueue.length === 1 ? "document" : "documents"}`}
          onClose={() => {
            if (!uploading) setUploadQueue(null);
          }}
          width={640}
          footer={
            <>
              <button
                type="button"
                className="da-btn"
                disabled={uploading}
                onClick={() => setUploadQueue(null)}
              >
                {allUploaded ? "Close" : "Cancel"}
              </button>
              {!allUploaded && (
                <button
                  type="button"
                  className="da-btn primary"
                  disabled={uploading || uploadQueue.every(x => x.state === "rejected" || x.state === "done")}
                  onClick={() => void startUpload()}
                >
                  {uploading ? "Uploading…" : "Upload"}
                </button>
              )}
            </>
          }
        >
          <p className="da-upload-note">
            {meta && meta.manages.length === 0
              ? "Ordinary staff can only send uploads to managers."
              : "Choose who can see each document. Default is always Managers only."}
          </p>
          <div className="da-upload-list">
            {uploadQueue.map(row => {
              const canShareEveryone =
                Boolean(meta?.admin) ||
                (Boolean(row.division) && Boolean(meta?.manages.includes(row.division)));
              const audienceOpts = (meta?.audiences || [{ key: "managers", name: "Managers only" }]).filter(
                a => a.key === "managers" || canShareEveryone,
              );
              const disabled = uploading || row.state === "done" || row.state === "rejected";

              return (
                <div key={row.localId} className="da-upload-item">
                  <div className="da-upload-top">
                    <span className="da-upload-file">{row.file.name}</span>
                    {row.state !== "done" && !uploading && (
                      <button
                        type="button"
                        className="da-btn"
                        aria-label={`Remove ${row.file.name}`}
                        onClick={() =>
                          setUploadQueue(prev =>
                            prev ? prev.filter(x => x.localId !== row.localId) : prev,
                          )
                        }
                      >
                        <Icon name="x" size={14} />
                      </button>
                    )}
                  </div>

                  <div className="da-field">
                    <label htmlFor={`up-title-${row.localId}`}>Title</label>
                    <input
                      id={`up-title-${row.localId}`}
                      className="da-input"
                      value={row.title}
                      disabled={disabled}
                      onChange={e =>
                        setUploadQueue(prev =>
                          prev
                            ? prev.map(x =>
                                x.localId === row.localId ? { ...x, title: e.target.value } : x,
                              )
                            : prev,
                        )
                      }
                    />
                  </div>

                  <div className="da-upload-grid">
                    <div className="da-field">
                      <label htmlFor={`up-type-${row.localId}`}>Type</label>
                      <select
                        id={`up-type-${row.localId}`}
                        className="da-select"
                        value={row.type}
                        disabled={disabled}
                        onChange={e =>
                          setUploadQueue(prev =>
                            prev
                              ? prev.map(x =>
                                  x.localId === row.localId ? { ...x, type: e.target.value } : x,
                                )
                              : prev,
                          )
                        }
                      >
                        <option value="">Choose later</option>
                        {(meta?.types || []).map(t => (
                          <option key={String(t.id)} value={String(t.id)}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="da-field">
                      <label htmlFor={`up-div-${row.localId}`}>Where does it belong?</label>
                      <select
                        id={`up-div-${row.localId}`}
                        className="da-select"
                        value={row.division}
                        disabled={disabled}
                        onChange={e => {
                          const nextDiv = e.target.value;
                          const nextCanAll =
                            Boolean(meta?.admin) ||
                            (Boolean(nextDiv) && Boolean(meta?.manages.includes(nextDiv)));
                          setUploadQueue(prev =>
                            prev
                              ? prev.map(x =>
                                  x.localId === row.localId
                                    ? {
                                        ...x,
                                        division: nextDiv,
                                        ...(x.state === "error" ? { state: "queued" as const, error: "" } : {}),
                                        audience: nextCanAll ? x.audience : "managers",
                                      }
                                    : x,
                                )
                              : prev,
                          );
                        }}
                      >
                        <option value="">Select division…</option>
                        {(meta?.upload_to || []).map(d => (
                          <option key={d.key} value={d.key}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="da-field">
                    <label htmlFor={`up-aud-${row.localId}`}>Who can see it?</label>
                    <select
                      id={`up-aud-${row.localId}`}
                      className="da-select"
                      value={row.audience}
                      disabled={disabled}
                      onChange={e =>
                        setUploadQueue(prev =>
                          prev
                            ? prev.map(x =>
                                x.localId === row.localId ? { ...x, audience: e.target.value } : x,
                              )
                            : prev,
                        )
                      }
                    >
                      {audienceOpts.map(a => (
                        <option key={a.key} value={a.key}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {(row.state === "uploading" || row.state === "done") && (
                    <div className="da-progress" aria-label={`Upload progress ${row.progress}%`}>
                      <div
                        className="da-progress-bar"
                        style={{ transform: `scaleX(${row.progress / 100})` }}
                      />
                    </div>
                  )}

                  {row.state === "done" && <div className="da-upload-ok">Uploaded</div>}
                  {row.error && (
                    <div className="da-upload-err" role="alert">
                      {row.error}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Modal>
      )}
    </div>
  );
}

function DocDrawer({
  docId,
  meta,
  divName,
  audName,
  onClose,
  onSaved,
}: {
  docId: number;
  meta: Meta | null;
  divName: (key: string) => string;
  audName: (key: string) => string;
  onClose: () => void;
  onSaved: (doc: DocDetail) => void;
}) {
  const { toast } = useApp();
  const [doc, setDoc] = useState<DocDetail | null>(null);
  const [err, setErr] = useState("");
  const [showText, setShowText] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  const [title, setTitle] = useState("");
  const [type, setType] = useState("");
  const [created, setCreated] = useState("");
  const [division, setDivision] = useState("");
  const [audience, setAudience] = useState("managers");

  useEffect(() => {
    let alive = true;
    setDoc(null);
    setErr("");
    setShowText(false);
    setEditing(false);
    api
      .get<DocDetail>(`/api/documents/${docId}`)
      .then(d => {
        if (!alive) return;
        setDoc(d);
        setTitle(d.title || "");
        setType(d.type || "");
        setCreated((d.created || "").slice(0, 10));
        setDivision(d.division || "");
        setAudience(d.audience || "managers");
      })
      .catch(e => {
        if (!alive) return;
        setErr((e as Error).message || "Could not load document.");
      });
    return () => {
      alive = false;
    };
  }, [docId]);

  const copyLink = async () => {
    const url = `${location.origin}/documents?doc=${docId}`;
    try {
      await navigator.clipboard.writeText(url);
      toast("Link copied");
    } catch {
      toast("Could not copy link");
    }
  };

  const saveEdit = async () => {
    if (!doc || saving) return;

    const divChanged = Boolean(meta?.admin) && division !== doc.division;
    const audChangedToAll =
      audience !== doc.audience && audience !== "managers" && doc.audience === "managers";

    if (divChanged || audChangedToAll) {
      const place = divName(division);
      const ok = await uiConfirm(
        divChanged
          ? {
              title: division ? `Move to ${place}?` : "Remove the division label?",
              text: division
                ? `${audience === "managers" ? "Managers" : "Everyone"} in ${place} will be able to see this.${doc.division ? ` People in ${divName(doc.division)} will not see it any more.` : ""}`
                : `Only administrators will see it. People in ${divName(doc.division)} will not see it any more.`,
              confirmLabel: division ? "Move" : "Remove label",
            }
          : {
              title: "Show it to everyone?",
              text: `Everyone in ${place} will be able to see this, not only managers.`,
              confirmLabel: "Show to everyone",
            },
      );
      if (!ok) return;
    }

    setSaving(true);
    try {
      const payload: Record<string, string> = {
        title: title.trim() || doc.title,
        type,
        created,
        audience,
      };
      if (meta?.admin) payload.division = division;
      const updated = await api.put<DocDetail>(`/api/documents/${doc.id}`, payload);
      const merged: DocDetail = { ...doc, ...updated };
      setDoc(merged);
      setEditing(false);
      onSaved(merged);
      toast("Saved");
    } catch (e) {
      toast((e as Error).message || "Could not save changes.");
    } finally {
      setSaving(false);
    }
  };

  const kind = doc ? previewKind(doc) : "other";
  const previewUrl = `${BASE}/api/documents/${docId}/preview`;
  const downloadUrl = `${BASE}/api/documents/${docId}/download`;

  return (
    <Drawer
      title={doc?.title || "Document"}
      sub={doc ? `${doc.type || "—"} · ${fmtDate(doc.created)}` : undefined}
      onClose={onClose}
      wide
    >
      {err && <div className="da-err" role="alert">{err}</div>}
      {!doc && !err && <Skeleton rows={8} />}
      {doc && (
        <div className="da-drawer-body">
          <div className="da-preview">
            {kind === "pdf" || kind === "text" ? (
              <iframe src={previewUrl} title={doc.title || "Document preview"} />
            ) : kind === "image" ? (
              <img src={previewUrl} alt={doc.title || "Document preview"} />
            ) : (
              <div className="da-preview-fallback">
                <Icon name="file-text" size={32} />
                <span>No inline preview available for this file type.</span>
              </div>
            )}
          </div>

          <div className="da-actions">
            <a className="da-btn primary" href={downloadUrl} download>
              <Icon name="download" size={15} />
              <span>Download</span>
            </a>
            <button type="button" className="da-btn" onClick={() => void copyLink()}>
              <Icon name="copy" size={15} />
              <span>Copy link</span>
            </button>
            <button
              type="button"
              className="da-btn"
              aria-expanded={showText}
              onClick={() => setShowText(v => !v)}
            >
              <Icon name="file-text" size={15} />
              <span>{showText ? "Hide text" : "Read text"}</span>
            </button>
            {doc.can_edit && (
              <button
                type="button"
                className="da-btn"
                aria-expanded={editing}
                onClick={() => setEditing(v => !v)}
              >
                <Icon name="pencil" size={15} />
                <span>{editing ? "Close edit" : "Edit"}</span>
              </button>
            )}
            <div className="da-tools-wrap">
              <button
                type="button"
                className="da-btn"
                aria-expanded={toolsOpen}
                onClick={() => setToolsOpen(v => !v)}
              >
                <Icon name="wrench" size={15} />
                <span>Tools</span>
                <Icon name="chevron-down" size={14} />
              </button>
              {toolsOpen && (
                <div className="da-tools-menu" role="menu">
                  <a
                    className="da-menu-item"
                    role="menuitem"
                    href="https://pdf.example.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setToolsOpen(false)}
                  >
                    <span>Edit PDF</span>
                    <Icon name="external" size={13} />
                  </a>
                  <a
                    className="da-menu-item"
                    role="menuitem"
                    href="/convert/"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setToolsOpen(false)}
                  >
                    <span>Convert</span>
                    <Icon name="external" size={13} />
                  </a>
                  <a
                    className="da-menu-item"
                    role="menuitem"
                    href="https://pair.example.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setToolsOpen(false)}
                  >
                    <span>Send to a device</span>
                    <Icon name="external" size={13} />
                  </a>
                  <p className="da-tools-hint">Download the file first, then add it there.</p>
                </div>
              )}
            </div>
          </div>

          {showText && (
            <section className="da-ocr-box" aria-label="Recognised text">
              <pre className="da-ocr-text">{doc.text || "—"}</pre>
              {doc.text && <TranslateButton text={doc.text} />}
            </section>
          )}

          {editing && doc.can_edit && (
            <form
              className="da-edit-form"
              onSubmit={e => {
                e.preventDefault();
                void saveEdit();
              }}
            >
              <div className="da-field">
                <label htmlFor="da-edit-title">Title</label>
                <input
                  id="da-edit-title"
                  className="da-input"
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                />
              </div>

              <div className="da-upload-grid">
                <div className="da-field">
                  <label htmlFor="da-edit-type">Type</label>
                  <select
                    id="da-edit-type"
                    className="da-select"
                    value={type}
                    onChange={e => setType(e.target.value)}
                  >
                    <option value="">—</option>
                    {(meta?.types || []).map(t => (
                      <option key={String(t.id)} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="da-field">
                  <label htmlFor="da-edit-date">Date</label>
                  <input
                    id="da-edit-date"
                    className="da-input"
                    type="date"
                    value={created}
                    onChange={e => setCreated(e.target.value)}
                  />
                </div>
              </div>

              <div className="da-upload-grid">
                {meta?.admin && (
                  <div className="da-field">
                    <label htmlFor="da-edit-div">Division</label>
                    <select
                      id="da-edit-div"
                      className="da-select"
                      value={division}
                      onChange={e => setDivision(e.target.value)}
                    >
                      <option value="">Without a label</option>
                      {meta.divisions.map(d => (
                        <option key={d.key} value={d.key}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="da-field">
                  <label htmlFor="da-edit-aud">Who can see it?</label>
                  <select
                    id="da-edit-aud"
                    className="da-select"
                    value={audience}
                    onChange={e => setAudience(e.target.value)}
                  >
                    {(meta?.audiences || [{ key: "managers", name: "Managers only" }]).map(a => (
                      <option key={a.key} value={a.key}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="da-actions">
                <button type="submit" className="da-btn primary" disabled={saving}>
                  {saving ? "Saving…" : "Save changes"}
                </button>
                <button
                  type="button"
                  className="da-btn"
                  disabled={saving}
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <dl className="da-details">
            <div className="da-detail-item">
              <dt>Type</dt>
              <dd>{doc.type || "—"}</dd>
            </div>
            <div className="da-detail-item">
              <dt>Date</dt>
              <dd>{fmtDate(doc.created)}</dd>
            </div>
            <div className="da-detail-item">
              <dt>Added</dt>
              <dd>{fmtDate(doc.added)}</dd>
            </div>
            <div className="da-detail-item">
              <dt>Pages</dt>
              <dd>{doc.pages != null ? String(doc.pages) : "—"}</dd>
            </div>
            <div className="da-detail-item">
              <dt>File</dt>
              <dd>{doc.file || "—"}</dd>
            </div>
            <div className="da-detail-item">
              <dt>Division</dt>
              <dd>{divName(doc.division)}</dd>
            </div>
            <div className="da-detail-item">
              <dt>Audience</dt>
              <dd>{audName(doc.audience)}</dd>
            </div>
            <div className="da-detail-item">
              <dt>Format</dt>
              <dd>{doc.mime || "—"}</dd>
            </div>
          </dl>
        </div>
      )}
    </Drawer>
  );
}
