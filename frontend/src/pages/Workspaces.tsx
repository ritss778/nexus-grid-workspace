// Workspaces — remote browser or desktop running on the server (Kasm).
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, api } from "../api";
import { safeUrl } from "../core/sanitize";
import { EmptyState, Icon } from "../components/bits";
import { PageHeader, Skeleton } from "../components/ui";
import "./workspaces.css";

type WorkspaceItem = {
  id: string | number;
  name: string;
  text?: string;
  cores?: number | null;
  memory_gb?: number | null;
};

type WorkspacesResp = {
  items: WorkspaceItem[];
  installed: number;
  manage: string;
};

const KASM_URL = "https://kasm.example.com/";

function formatSpec(cores?: number | null, memoryGb?: number | null): string {
  const parts: string[] = [];
  if (cores != null && Number.isFinite(cores)) {
    parts.push(`${cores} ${cores === 1 ? "core" : "cores"}`);
  }
  if (memoryGb != null && Number.isFinite(memoryGb)) {
    parts.push(`${memoryGb} GB`);
  }
  return parts.length ? parts.join(", ") : "—";
}

export default function Workspaces() {
  const [data, setData] = useState<WorkspacesResp | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    setErr("");
    setForbidden(false);
    api.get<WorkspacesResp>("/api/hub/workspaces")
      .then(res => {
        setData(res);
        setLoading(false);
      })
      .catch(e => {
        if (e instanceof ApiError && e.status === 403) {
          setForbidden(true);
        } else {
          setErr((e as Error).message);
        }
        setLoading(false);
      });
  }, []);

  useEffect(() => { load(); }, [load]);

  const manageUrl = data?.manage || "";
  const isExternalManage = /^https?:\/\//i.test(manageUrl);

  return (
    <div className="page ws-page">
      <PageHeader
        title="Workspaces"
        sub="A browser or a desktop that runs on the server, not on your computer"
        icon="monitor"
        color={["#0a84ff", "#5e5ce6"]}
        actions={
          !forbidden && data && data.installed > 0 ? (
            <a
              className="btn primary"
              href={KASM_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="external" size={14} /> Open
            </a>
          ) : undefined
        }
      />

      {loading && <Skeleton cards={3} />}

      {!loading && forbidden && (
        <section className="panel glass">
          <EmptyState
            icon="lock"
            title="Workspaces are for IT."
          />
        </section>
      )}

      {!loading && !forbidden && err && (
        <section className="panel glass" role="alert">
          <p className="ws-err">{err}</p>
          <button type="button" className="btn sm" style={{ marginTop: 10 }} onClick={load}>
            Retry
          </button>
        </section>
      )}

      {!loading && !forbidden && !err && data && (
        data.installed === 0 ? (
          <section className="panel glass">
            <EmptyState
              icon="monitor"
              title="No workspaces installed yet"
              hint="IT chooses which ones to install: each needs several GB on the server."
              action={
                manageUrl ? (
                  isExternalManage ? (
                    <a
                      href={safeUrl(manageUrl) || undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ws-console-link"
                    >
                      Open the workspace console <Icon name="external" size={14} />
                    </a>
                  ) : (
                    <Link to={manageUrl} className="ws-console-link">
                      Open the workspace console <Icon name="arrow-right" size={14} />
                    </Link>
                  )
                ) : undefined
              }
            />
          </section>
        ) : (
          <div className="ws-grid">
            {(data.items || []).map(item => (
              <article key={item.id} className="ws-card">
                <div className="ws-card-body">
                  <div className="ws-card-head">
                    <span className="ws-ic"><Icon name="monitor" size={18} /></span>
                    <h2>{item.name}</h2>
                  </div>
                  <p className="ws-text">{item.text || "—"}</p>
                  <p className="ws-spec">{formatSpec(item.cores, item.memory_gb)}</p>
                </div>
                <div className="ws-actions">
                  <a
                    href={KASM_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ws-open-link"
                  >
                    Open <Icon name="external" size={14} />
                  </a>
                </div>
              </article>
            ))}
          </div>
        )
      )}
    </div>
  );
}
