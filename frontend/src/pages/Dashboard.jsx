import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FileCode2, FolderPlus, Globe, Pencil, Plus, Search, Trash2 } from "lucide-react";
import AppHeader from "../components/AppHeader";
import ImportModal from "../components/ImportModal";
import Modal from "../components/Modal";
import { Sparkline } from "../components/ScoreChart";
import { useAuth, useToast } from "../context/contexts";
import { LANGUAGES, SAMPLES, languageLabel } from "../lib/languages";
import { scoreTone, timeAgo } from "../lib/format";
import { api } from "../services/api";
import "../styles/dashboard.css";
import { GitHubIcon } from "../components/ProviderButtons";

const SORTS = [
  { value: "updated_at:desc", label: "Recently edited" },
  { value: "created_at:desc", label: "Newest" },
  { value: "name:asc", label: "Name" },
  { value: "quality_score:desc", label: "Highest score" },
];

export default function Dashboard() {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [data, setData] = useState(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState(SORTS[0].value);
  const [reloadKey, setReloadKey] = useState(0);
  const [dialog, setDialog] = useState(null); // {type: "create"|"edit"|"delete", project?}

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const [sortBy, sortOrder] = sort.split(":");
    const timer = setTimeout(() => {
      api
        .listProjects({ search: search.trim(), sortBy, sortOrder }, controller.signal)
        .then(setData)
        .catch((err) => err.name !== "AbortError" && toast(err.message, "error"));
    }, search ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, sort, reloadKey, toast]);

  const projects = data?.projects || [];
  const stats = data?.analytics;
  const topLanguage = stats
    ? Object.entries(stats.language_distribution || {}).sort((a, b) => b[1] - a[1])[0]?.[0]
    : null;
  const firstName = (user?.name || "").split(" ")[0];

  return (
    <>
      <AppHeader />
      <main className="page">
        <div className="page-head">
          <div>
            <h1>Projects</h1>
            <p>{firstName ? `Hi ${firstName}.` : "Your saved code."}</p>
          </div>
          <div className="page-head-actions">
            <button className="btn btn-secondary" onClick={() => setDialog({ type: "import" })}>
              <GitHubIcon /> Import
            </button>
            <button className="btn btn-primary" onClick={() => setDialog({ type: "create" })}>
              <Plus /> New project
            </button>
          </div>
        </div>

        <div className="stats">
          <Stat label="Projects" value={stats ? stats.total_projects : null} />
          <Stat label="Average score" value={stats ? (stats.avg_quality_score || "–") : null} />
          <Stat label="Top language" value={stats ? (topLanguage ? languageLabel(topLanguage) : "–") : null} />
        </div>

        <div className="toolbar">
          <div className="input-icon toolbar-search">
            <Search />
            <input
              className="input"
              placeholder="Search projects"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search projects"
            />
          </div>
          <select className="select toolbar-sort" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        </div>

        {!data ? (
          <div className="project-grid">
            {[0, 1, 2].map((i) => (
              <div key={i} className="project-card">
                <div className="skeleton" style={{ height: 14, width: "40%" }} />
                <div className="skeleton" style={{ height: 18, width: "70%", marginTop: 14 }} />
                <div className="skeleton" style={{ height: 12, width: "50%", marginTop: 22 }} />
              </div>
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="card empty">
            <div className="empty-icon">{search ? <Search /> : <FolderPlus />}</div>
            <h3>{search ? "No matches" : "No projects yet"}</h3>
            <p>{search ? `Nothing matches “${search}”.` : "Create one, or save a draft from the editor."}</p>
            {!search && (
              <button className="btn btn-secondary" style={{ marginTop: 6 }} onClick={() => setDialog({ type: "create" })}>
                <Plus /> New project
              </button>
            )}
          </div>
        ) : (
          <div className="project-grid">
            {projects.map((p) => (
              <article
                key={p.id}
                className="project-card interactive"
                onClick={() => navigate(`/editor/${p.id}`)}
                onKeyDown={(e) => e.key === "Enter" && navigate(`/editor/${p.id}`)}
                tabIndex={0}
              >
                <div className="project-card-top">
                  <span className="badge">
                    <FileCode2 /> {languageLabel(p.language)}
                  </span>
                  {p.shared && (
                    <span className="badge" title="Shared with a link">
                      <Globe />
                    </span>
                  )}
                  <span className="project-card-score">
                    <Sparkline values={p.recent_scores} />
                    {p.quality_score != null && (
                      <span className={`badge badge-${scoreTone(p.quality_score)}`}>{p.quality_score}</span>
                    )}
                  </span>
                </div>
                <h3>{p.name}</h3>
                {p.description && <p className="project-desc">{p.description}</p>}
                <div className="project-meta">
                  <span>
                    {p.file_count > 1 && `${p.file_count} files · `}
                    {p.line_count} {p.line_count === 1 ? "line" : "lines"} · {timeAgo(p.updated_at)}
                  </span>
                  <div className="project-actions" onClick={(e) => e.stopPropagation()}>
                    <button className="icon-btn" aria-label={`Edit ${p.name}`} onClick={() => setDialog({ type: "edit", project: p })}>
                      <Pencil />
                    </button>
                    <button className="icon-btn danger" aria-label={`Delete ${p.name}`} onClick={() => setDialog({ type: "delete", project: p })}>
                      <Trash2 />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </main>

      {dialog?.type === "create" && (
        <ProjectForm
          title="New project"
          submitLabel="Create"
          onClose={() => setDialog(null)}
          onSubmit={async (values) => {
            const created = await api.createProject({ ...values, code: SAMPLES[values.language] || "" });
            navigate(`/editor/${created.id}`);
          }}
        />
      )}
      {dialog?.type === "import" && (
        <ImportModal
          submitLabel="Create project"
          onClose={() => setDialog(null)}
          onImport={async (files, meta) => {
            const created = await api.createProject({
              name: meta.repo || meta.name,
              language: files[0].language,
              files,
            });
            toast("Project created", "success");
            navigate(`/editor/${created.id}`);
          }}
        />
      )}
      {dialog?.type === "edit" && (
        <ProjectForm
          title="Edit project"
          submitLabel="Save"
          initial={dialog.project}
          onClose={() => setDialog(null)}
          onSubmit={async (values) => {
            await api.updateProject(dialog.project.id, values);
            setDialog(null);
            toast("Project updated", "success");
            reload();
          }}
        />
      )}
      {dialog?.type === "delete" && (
        <ConfirmDelete
          project={dialog.project}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await api.deleteProject(dialog.project.id);
            setDialog(null);
            toast("Project deleted", "success");
            reload();
          }}
        />
      )}
    </>
  );
}

function Stat({ label, value }) {
  return (
    <div className="stat card">
      <span>{label}</span>
      {value == null ? <div className="skeleton" style={{ height: 24, width: 48, marginTop: 6 }} /> : <strong>{value}</strong>}
    </div>
  );
}

function ProjectForm({ title, submitLabel, initial, onClose, onSubmit }) {
  const [name, setName] = useState(initial?.name || "");
  const [language, setLanguage] = useState(initial?.language || "python");
  const [description, setDescription] = useState(initial?.description || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return setError("Give it a name");
    setBusy(true);
    setError("");
    try {
      await onSubmit({ name: name.trim(), language, description: description.trim() });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" form="project-form" disabled={busy}>
            {busy ? <span className="spinner" /> : submitLabel}
          </button>
        </>
      }
    >
      <form id="project-form" onSubmit={submit} style={{ display: "contents" }}>
        {error && <div className="form-error">{error}</div>}
        <div className="field">
          <label className="label" htmlFor="p-name">Name</label>
          <input id="p-name" className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="p-lang">Language</label>
          <select id="p-lang" className="select" value={language} onChange={(e) => setLanguage(e.target.value)}>
            {LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>{l.label}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor="p-desc">
            Description <span className="faint">(optional)</span>
          </label>
          <textarea id="p-desc" className="textarea" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
      </form>
    </Modal>
  );
}

function ConfirmDelete({ project, onClose, onConfirm }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title="Delete project?"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button
            className="btn btn-danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onConfirm().catch(() => setBusy(false));
            }}
          >
            {busy ? <span className="spinner" /> : "Delete"}
          </button>
        </>
      }
    >
      <p className="muted">
        <strong style={{ color: "var(--text)" }}>{project.name}</strong> and its code will be permanently deleted.
      </p>
    </Modal>
  );
}
