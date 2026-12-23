import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlignLeft,
  ChevronRight,
  Copy,
  Eraser,
  Info,
  Play,
  Save,
  Upload,
  X,
} from "lucide-react";
import CodeEditor from "../components/CodeEditor";
import AnalysisPanel from "../components/AnalysisPanel";
import DiffModal from "../components/DiffModal";
import Modal from "../components/Modal";
import ProviderButtons from "../components/ProviderButtons";
import ThemeToggle from "../components/ThemeToggle";
import UserMenu from "../components/UserMenu";
import { useAuth, useToast } from "../context/contexts";
import { collectIssues } from "../lib/analysis";
import {
  clearDraft,
  clearPendingSave,
  hasPendingSave,
  loadDraft,
  markPendingSave,
  saveDraft,
  suggestName,
} from "../lib/draft";
import { LANGUAGES, SAMPLES, detectLanguage, isSample } from "../lib/languages";
import { api } from "../services/api";
import "../styles/editor.css";

const MAX_LINES = 1000;

export default function EditorRoute() {
  const { id } = useParams();
  // A fresh editor instance per project keeps state from leaking between them.
  return <EditorPage key={id || "scratch"} projectId={id} />;
}

function initialScratch() {
  const draft = loadDraft();
  if (draft) return { code: draft.code, language: draft.language || "python", analysis: draft.analysis || null };
  return { code: SAMPLES.python, language: "python", analysis: null };
}

function EditorPage({ projectId }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const editorRef = useRef(null);
  const fileRef = useRef(null);
  const isProject = !!projectId;

  const [initial] = useState(() => (isProject ? null : initialScratch()));
  const [code, setCode] = useState(initial?.code ?? "");
  const [language, setLanguage] = useState(initial?.language ?? "python");
  const [analysis, setAnalysis] = useState(initial?.analysis ?? null);
  const [analyzedCode, setAnalyzedCode] = useState(initial?.analysis ? initial.code : null);
  const [analyzing, setAnalyzing] = useState(false);

  const [project, setProject] = useState(null);
  const [saved, setSaved] = useState(null); // last persisted {code, language}
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [loadError, setLoadError] = useState("");

  const [dialog, setDialog] = useState(null); // "gate" | "name" | "diff"
  const [bannerHidden, setBannerHidden] = useState(() => sessionStorage.getItem("cr_hide_guest") === "1");

  // ---------- load project ----------
  useEffect(() => {
    if (!isProject) return;
    api
      .getProject(projectId)
      .then((p) => {
        setProject(p);
        setCode(p.code || "");
        setLanguage(p.language);
        setSaved({ code: p.code || "", language: p.language });
        if (p.analysis_cache) {
          try {
            setAnalysis(JSON.parse(p.analysis_cache));
            setAnalyzedCode(p.code || "");
          } catch {
            // Old or corrupt cache: ignore.
          }
        }
      })
      .catch((err) => setLoadError(err.status === 404 ? "This project doesn't exist." : err.message));
  }, [isProject, projectId]);

  // ---------- scratchpad draft autosave ----------
  useEffect(() => {
    if (isProject) return;
    const t = setTimeout(() => saveDraft({ code, language, analysis }), 400);
    return () => clearTimeout(t);
  }, [isProject, code, language, analysis]);

  // ---------- project autosave ----------
  const dirty = isProject && saved && (code !== saved.code || language !== saved.language);

  const persist = useCallback(async () => {
    if (!project) return;
    setSaving(true);
    setSaveError(false);
    try {
      await api.updateProject(project.id, { code, language });
      setSaved({ code, language });
    } catch (err) {
      setSaveError(true);
      toast(`Couldn't save: ${err.message}`, "error");
    } finally {
      setSaving(false);
    }
  }, [project, code, language, toast]);

  useEffect(() => {
    if (!dirty || saving) return;
    const t = setTimeout(persist, 1500);
    return () => clearTimeout(t);
  }, [dirty, saving, persist]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // ---------- create a project from the scratchpad ----------
  const createFromScratch = useCallback(
    async (name) => {
      const created = await api.createProject({ name, language, code });
      if (analysis) {
        await api
          .updateProject(created.id, { analysis_cache: analysis, quality_score: analysis.quality_score })
          .catch(() => {});
      }
      clearDraft();
      navigate(`/editor/${created.id}`, { replace: true });
      return created;
    },
    [language, code, analysis, navigate]
  );

  // After signing in from the "save" prompt, finish the save automatically.
  const pendingHandled = useRef(false);
  useEffect(() => {
    if (isProject || !user || pendingHandled.current || !hasPendingSave()) return;
    pendingHandled.current = true;
    clearPendingSave();
    createFromScratch(suggestName(code))
      .then(() => toast("Draft saved to your projects", "success"))
      .catch((err) => toast(`Couldn't save draft: ${err.message}`, "error"));
  }, [isProject, user, code, createFromScratch, toast]);

  // ---------- actions ----------
  const handleSave = useCallback(() => {
    if (isProject) {
      if (dirty) persist();
      else toast("All changes saved", "info");
      return;
    }
    if (!user) {
      saveDraft({ code, language, analysis });
      markPendingSave();
      setDialog("gate");
      return;
    }
    setDialog("name");
  }, [isProject, dirty, persist, user, code, language, analysis, toast]);

  const runAnalysis = useCallback(async () => {
    if (analyzing) return;
    if (!code.trim()) return toast("Write or paste some code first", "warning");
    const lines = code.split("\n").length;
    if (lines > MAX_LINES) return toast(`Limit is ${MAX_LINES} lines (this has ${lines})`, "error");

    setAnalyzing(true);
    try {
      const result = await api.analyze(code, language);
      setAnalysis(result);
      setAnalyzedCode(code);
      if (project) {
        api.updateProject(project.id, { analysis_cache: result, quality_score: result.quality_score }).catch(() => {});
      }
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setAnalyzing(false);
    }
  }, [analyzing, code, language, project, toast]);

  const commands = useMemo(() => ({ analyze: runAnalysis, save: handleSave }), [runAnalysis, handleSave]);

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === "s") {
        e.preventDefault();
        commands.save();
      } else if (e.key === "Enter") {
        e.preventDefault();
        commands.analyze();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commands]);

  const changeLanguage = (next) => {
    if (isSample(code) && SAMPLES[next]) setCode(SAMPLES[next]);
    setLanguage(next);
  };

  const jumpTo = (line) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.revealLineInCenter(line);
    editor.setPosition({ lineNumber: line, column: 1 });
    editor.focus();
  };

  const importFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 500_000) return toast("File is too large (max 500 KB)", "error");
    file.text().then((text) => {
      setCode(text);
      const detected = detectLanguage(file.name);
      if (detected) setLanguage(detected);
      toast(`Opened ${file.name}`, "success");
    });
  };

  const applyRewrite = () => {
    if (!analysis?.optimized_code) return;
    setCode(analysis.optimized_code);
    setDialog(null);
    toast("Rewrite applied. Ctrl+Z to undo.", "success");
  };

  const rename = async (name) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === project.name) return;
    try {
      const updated = await api.updateProject(project.id, { name: trimmed });
      setProject(updated);
    } catch (err) {
      toast(err.message, "error");
    }
  };

  const issues = useMemo(() => collectIssues(analysis), [analysis]);
  const stale = !!analysis && analyzedCode !== null && analyzedCode !== code;
  const lineCount = code.split("\n").length;

  if (loadError) {
    return (
      <div className="editor-error">
        <h2>Can't open project</h2>
        <p className="muted">{loadError}</p>
        <Link to="/dashboard" className="btn btn-secondary">Back to projects</Link>
      </div>
    );
  }

  const status = !isProject
    ? user
      ? "Draft"
      : "Draft · saved in this browser"
    : !project
      ? ""
      : saving
        ? "Saving…"
        : saveError
          ? "Not saved"
          : dirty
            ? "Unsaved changes"
            : "Saved";

  return (
    <div className="editor-page">
      <header className="editor-header">
        <div className="editor-header-left">
          <Link to={user ? "/dashboard" : "/"} className="logo-mark" aria-label="Home">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="m9 7-5 5 5 5M15 7l5 5-5 5" />
            </svg>
          </Link>
          <nav className="crumbs">
            {user && (
              <>
                <Link to="/dashboard">Projects</Link>
                <ChevronRight />
              </>
            )}
            {project ? (
              <input
                key={project.name}
                className="crumb-input"
                defaultValue={project.name}
                aria-label="Project name"
                onBlur={(e) => rename(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
            ) : (
              <span className="crumb-current">{isProject ? "" : "Scratchpad"}</span>
            )}
          </nav>
          {status && <span className={`save-status ${saveError ? "error" : ""}`}>{status}</span>}
        </div>
        <div className="editor-header-right">
          <button className="btn btn-secondary btn-sm" onClick={handleSave} disabled={saving}>
            <Save /> Save
          </button>
          <ThemeToggle />
          {user ? (
            <UserMenu />
          ) : (
            <Link to="/login?next=/editor" className="btn btn-ghost btn-sm">Sign in</Link>
          )}
        </div>
      </header>

      {!user && !bannerHidden && (
        <div className="guest-banner">
          <Info />
          <span>You're in guest mode. Your draft stays in this browser.</span>
          <button className="guest-banner-link" onClick={handleSave}>Sign in to save it</button>
          <button
            className="icon-btn"
            aria-label="Dismiss"
            onClick={() => {
              sessionStorage.setItem("cr_hide_guest", "1");
              setBannerHidden(true);
            }}
          >
            <X />
          </button>
        </div>
      )}

      <div className="workspace">
        <section className="editor-pane">
          <div className="editor-toolbar">
            <div className="toolbar-left">
              <select
                className="select select-sm lang-select"
                value={language}
                onChange={(e) => changeLanguage(e.target.value)}
                aria-label="Language"
              >
                {LANGUAGES.map((l) => (
                  <option key={l.value} value={l.value}>{l.label}</option>
                ))}
              </select>
              <span className="toolbar-sep" />
              <button className="icon-btn tooltip" data-tip="Open file" aria-label="Open file" onClick={() => fileRef.current?.click()}>
                <Upload />
              </button>
              <button
                className="icon-btn tooltip"
                data-tip="Format"
                aria-label="Format"
                onClick={() => editorRef.current?.getAction("editor.action.formatDocument")?.run()}
              >
                <AlignLeft />
              </button>
              <button
                className="icon-btn tooltip"
                data-tip="Copy"
                aria-label="Copy code"
                onClick={() =>
                  navigator.clipboard.writeText(code).then(
                    () => toast("Copied", "success"),
                    () => toast("Couldn't copy", "error")
                  )
                }
              >
                <Copy />
              </button>
              <button
                className="icon-btn tooltip"
                data-tip="Clear"
                aria-label="Clear editor"
                onClick={() => {
                  if (!code) return;
                  setCode("");
                  toast("Cleared. Ctrl+Z to undo.", "info");
                }}
              >
                <Eraser />
              </button>
              <input ref={fileRef} type="file" hidden onChange={importFile} accept={LANGUAGES.flatMap((l) => l.ext).join(",")} />
            </div>
            <div className="toolbar-right">
              <span className={`line-count ${lineCount > MAX_LINES ? "over" : ""}`}>
                {lineCount} / {MAX_LINES}
              </span>
              <button className="btn btn-primary btn-sm" onClick={runAnalysis} disabled={analyzing}>
                {analyzing ? <span className="spinner spinner-on-accent" /> : <Play />}
                Analyze
                <kbd>Ctrl ↵</kbd>
              </button>
            </div>
          </div>
          {isProject && !project ? (
            <div className="code-editor editor-loading">
              <div className="spinner" />
            </div>
          ) : (
            <CodeEditor
              value={code}
              onChange={setCode}
              language={language}
              issues={stale ? [] : issues}
              editorRef={editorRef}
              commands={commands}
            />
          )}
        </section>

        <aside className="analysis-pane">
          <AnalysisPanel
            analysis={analysis}
            loading={analyzing}
            stale={stale}
            onJump={jumpTo}
            onRerun={runAnalysis}
            onShowDiff={() => setDialog("diff")}
            onApply={applyRewrite}
          />
        </aside>
      </div>

      {dialog === "gate" && (
        <Modal
          title="Save your work"
          onClose={() => {
            clearPendingSave();
            setDialog(null);
          }}
        >
          <p className="muted">Sign in to keep this draft as a project. It'll be saved as soon as you're in.</p>
          <ProviderButtons next="/editor" />
          <div className="divider">or</div>
          <div className="gate-actions">
            <Link to="/login?next=/editor" className="btn btn-secondary">Sign in with email</Link>
            <Link to="/signup?next=/editor" className="btn btn-primary">Create account</Link>
          </div>
        </Modal>
      )}

      {dialog === "name" && (
        <NameDialog
          initial={suggestName(code)}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await createFromScratch(name);
            toast("Project created", "success");
          }}
        />
      )}

      {dialog === "diff" && analysis?.optimized_code && (
        <DiffModal
          original={code}
          modified={analysis.optimized_code}
          language={language}
          onApply={applyRewrite}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function NameDialog({ initial, onClose, onSubmit }) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return setError("Give it a name");
    setBusy(true);
    try {
      await onSubmit(name.trim());
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Save as project"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" form="name-form" disabled={busy}>
            {busy ? <span className="spinner" /> : "Save"}
          </button>
        </>
      }
    >
      <form id="name-form" onSubmit={submit} style={{ display: "contents" }}>
        {error && <div className="form-error">{error}</div>}
        <div className="field">
          <label className="label" htmlFor="project-name">Name</label>
          <input id="project-name" className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </div>
      </form>
    </Modal>
  );
}
