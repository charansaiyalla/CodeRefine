import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import Modal from "./Modal";
import { api } from "../services/api";
import { GitHubIcon } from "./ProviderButtons";

const MAX_PICK = 20;

/**
 * Import from a public GitHub URL. A file URL imports straight away; a repo or folder URL
 * shows its code files to pick from. onImport(files, meta) gets [{path, language, content}].
 */
export default function ImportModal({ onImport, onClose, submitLabel = "Import" }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tree, setTree] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const [filter, setFilter] = useState("");

  const resolve = async (e) => {
    e.preventDefault();
    if (!url.trim()) return setError("Paste a GitHub URL");
    setBusy(true);
    setError("");
    try {
      const data = await api.importGithub(url.trim());
      if (data.kind === "file") {
        await onImport(data.files, { name: data.files[0].path, repo: data.repo });
        return;
      }
      setTree(data);
      const start = data.entries.slice(0, Math.min(MAX_PICK, data.entries.length <= 8 ? 8 : 0)).map((e) => e.path);
      setPicked(new Set(start));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const shown = useMemo(
    () => (tree ? tree.entries.filter((e) => e.path.toLowerCase().includes(filter.toLowerCase())) : []),
    [tree, filter]
  );

  const toggle = (path) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else if (next.size < MAX_PICK) next.add(path);
      return next;
    });

  // "Select all" works on the files the filter shows, up to the import limit.
  const shownPicked = shown.filter((e) => picked.has(e.path)).length;
  const allShown = shown.length > 0 && shownPicked === shown.length;
  const capped = !allShown && picked.size >= MAX_PICK;
  const selectAllRef = useRef(null);
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = shownPicked > 0 && !allShown;
  }, [shownPicked, allShown]);

  const toggleAll = () =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (allShown || (capped && shownPicked > 0)) {
        shown.forEach((e) => next.delete(e.path));
      } else {
        for (const e of shown) {
          if (next.size >= MAX_PICK) break;
          next.add(e.path);
        }
      }
      return next;
    });

  const importPicked = async () => {
    setBusy(true);
    setError("");
    try {
      const { files } = await api.importGithubFiles({
        owner: tree.owner,
        repo: tree.repo,
        ref: tree.ref,
        base: tree.base,
        paths: [...picked],
      });
      await onImport(files, { name: tree.repo, repo: tree.repo });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const base = tree?.base ? `${tree.base}/` : "";

  return (
    <Modal
      title="Import from GitHub"
      onClose={onClose}
      footer={
        tree ? (
          <>
            <span className="diff-footer-count">
              {picked.size} selected{picked.size >= MAX_PICK ? ` (max ${MAX_PICK})` : ""}
            </span>
            <button className="btn btn-primary" onClick={importPicked} disabled={!picked.size || busy}>
              {busy ? <span className="spinner spinner-on-accent" /> : submitLabel}
            </button>
          </>
        ) : (
          <button className="btn btn-primary" form="import-form" disabled={busy}>
            {busy ? <span className="spinner spinner-on-accent" /> : "Continue"}
          </button>
        )
      }
    >
      {error && <div className="form-error">{error}</div>}
      {!tree ? (
        <form id="import-form" onSubmit={resolve} className="field">
          <label className="label" htmlFor="gh-url">Repository, folder or file URL</label>
          <div className="input-icon">
            <GitHubIcon />
            <input
              id="gh-url"
              className="input"
              placeholder="github.com/owner/repo"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <span className="hint">Public repositories only.</span>
        </form>
      ) : (
        <div className="import-tree">
          <div className="import-tree-head">
            <button className="icon-btn icon-btn-xs" aria-label="Back" onClick={() => setTree(null)}>
              <ArrowLeft />
            </button>
            <span className="mono">
              {tree.owner}/{tree.repo}
              <span className="muted"> @ {tree.ref}</span>
            </span>
          </div>
          <input className="input input-sm" placeholder="Filter files" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {shown.length > 0 && (
            <label className="import-item import-all">
              <input ref={selectAllRef} type="checkbox" checked={allShown} onChange={toggleAll} />
              <span>
                {filter ? "Select all matching" : "Select all"}
                <span className="muted"> · {shown.length} file{shown.length === 1 ? "" : "s"}</span>
              </span>
              {shown.length > MAX_PICK && <span className="muted">first {MAX_PICK}</span>}
            </label>
          )}
          <ul className="import-list">
            {shown.map((e) => (
              <li key={e.path}>
                <label className={`import-item ${!picked.has(e.path) && picked.size >= MAX_PICK ? "disabled" : ""}`}>
                  <input type="checkbox" checked={picked.has(e.path)} onChange={() => toggle(e.path)} />
                  <span className="mono">{e.path.slice(base.length)}</span>
                  <span className="muted">{e.size >= 1000 ? `${Math.round(e.size / 1000)} KB` : `${e.size} B`}</span>
                </label>
              </li>
            ))}
            {!shown.length && <li className="muted import-none">No files match.</li>}
          </ul>
          {tree.truncated && <span className="hint">Large repository: showing the first 400 code files.</span>}
        </div>
      )}
    </Modal>
  );
}
