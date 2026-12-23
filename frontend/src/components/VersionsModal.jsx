import { useEffect, useMemo, useState } from "react";
import { History, RotateCcw } from "lucide-react";
import Modal from "./Modal";
import SafeDiffEditor from "./SafeDiffEditor";
import { api } from "../services/api";
import { useToast } from "../context/contexts";
import { diffStats } from "../lib/diff";
import { timeAgo } from "../lib/format";

/** Saved versions of a project: pick one to compare with the current files, then restore it. */
export default function VersionsModal({ projectId, currentFiles, onRestored, onClose }) {
  const { toast } = useToast();
  const [versions, setVersions] = useState(null);
  const [selected, setSelected] = useState(null); // full version
  const [path, setPath] = useState(null);
  const [restoring, setRestoring] = useState(false);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    api
      .listVersions(projectId)
      .then((d) => setVersions(d.versions))
      .catch((err) => {
        toast(err.message, "error");
        setVersions([]);
      });
  }, [projectId, toast]);

  const open = async (v) => {
    setConfirm(false);
    try {
      const full = await api.getVersion(projectId, v.id);
      setSelected(full);
      const changed = full.files.find((f) => currentFiles.find((c) => c.path === f.path)?.content !== f.content);
      setPath((changed || full.files[0])?.path ?? null);
    } catch (err) {
      toast(err.message, "error");
    }
  };

  // Paths in either the version or the current project, with a per-file change summary.
  const rows = useMemo(() => {
    if (!selected) return [];
    const paths = [...new Set([...selected.files.map((f) => f.path), ...currentFiles.map((f) => f.path)])].sort();
    return paths.map((p) => {
      const then = selected.files.find((f) => f.path === p);
      const now = currentFiles.find((f) => f.path === p);
      const stats = diffStats(then?.content ?? "", now?.content ?? "");
      return { path: p, then, now, state: !then ? "added" : !now ? "deleted" : stats.added || stats.removed ? "changed" : "same", stats };
    });
  }, [selected, currentFiles]);

  const row = rows.find((r) => r.path === path);

  const restore = async () => {
    setRestoring(true);
    try {
      const project = await api.restoreVersion(projectId, selected.id);
      toast("Version restored", "success");
      onRestored(project);
    } catch (err) {
      toast(err.message, "error");
      setRestoring(false);
    }
  };

  return (
    <Modal
      wide
      title="Version history"
      onClose={onClose}
      footer={
        selected && (
          <>
            {confirm ? (
              <>
                <span className="diff-footer-count">Replace all files with this version? Your current files are kept as a version first.</span>
                <button className="btn btn-ghost" onClick={() => setConfirm(false)}>Cancel</button>
                <button className="btn btn-primary" onClick={restore} disabled={restoring}>
                  {restoring ? <span className="spinner spinner-on-accent" /> : "Restore"}
                </button>
              </>
            ) : (
              <button className="btn btn-primary" onClick={() => setConfirm(true)}>
                <RotateCcw /> Restore this version
              </button>
            )}
          </>
        )
      }
    >
      <div className="versions">
        <aside className="version-list">
          {versions === null ? (
            [0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 44, margin: "6px 8px" }} />)
          ) : versions.length === 0 ? (
            <div className="panel-empty small">
              <History />
              <p>No versions yet. Press Ctrl+S to save one.</p>
            </div>
          ) : (
            <ul>
              {versions.map((v) => (
                <li key={v.id}>
                  <button className={`version-row ${selected?.id === v.id ? "active" : ""}`} onClick={() => open(v)}>
                    <strong>{v.label || "Saved"}</strong>
                    <span>
                      {timeAgo(v.created_at)} · {v.file_count} file{v.file_count === 1 ? "" : "s"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
        <div className="version-main">
          {!selected ? (
            <div className="panel-empty small">
              <p>Pick a version to compare it with your current files.</p>
            </div>
          ) : (
            <>
              <div className="version-files">
                {rows.map((r) => (
                  <button key={r.path} className={`chip chip-file ${r.path === path ? "active" : ""} state-${r.state}`} onClick={() => setPath(r.path)}>
                    {r.path}
                    {r.state === "changed" && (
                      <span className="hunk-stat">
                        <span className="add">+{r.stats.added}</span>
                        <span className="del">−{r.stats.removed}</span>
                      </span>
                    )}
                    {r.state === "added" && <span className="muted">new</span>}
                    {r.state === "deleted" && <span className="muted">deleted</span>}
                  </button>
                ))}
              </div>
              <div className="version-legend">
                <span>That version</span>
                <span>Now</span>
              </div>
              <div className="diff-wrap">
                {row && (
                  <SafeDiffEditor
                    key={`${selected.id}-${row.path}`}
                    original={row.then?.content ?? ""}
                    modified={row.now?.content ?? ""}
                    language={(row.then || row.now)?.language}
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
