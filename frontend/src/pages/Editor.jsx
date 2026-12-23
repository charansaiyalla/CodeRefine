import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlignLeft,
  ChevronRight,
  Copy,
  Download,
  FileArchive,
  FileCode,
  FilePlus,
  FileText,
  FolderOpen,
  History,
  Info,
  MessageSquare,
  Moon,
  PanelLeft,
  Play,
  Printer,
  Save,
  ScanSearch,
  Search,
  Share2,
  Terminal,
  Upload,
  X,
} from "lucide-react";
import CodeEditor from "../components/CodeEditor";
import AnalysisPanel from "../components/AnalysisPanel";
import ChatPanel from "../components/ChatPanel";
import CommandPalette from "../components/CommandPalette";
import DiffModal from "../components/DiffModal";
import Dropdown from "../components/Dropdown";
import EditorTabs from "../components/EditorTabs";
import FileTree from "../components/FileTree";
import ImportModal from "../components/ImportModal";
import Modal from "../components/Modal";
import ProviderButtons from "../components/ProviderButtons";
import RunPanel, { RunPanelClosed } from "../components/RunPanel";
import ShareModal from "../components/ShareModal";
import ThemeToggle from "../components/ThemeToggle";
import UserMenu from "../components/UserMenu";
import VersionsModal from "../components/VersionsModal";
import { useAuth, useTheme, useToast } from "../context/contexts";
import { collectIssues } from "../lib/analysis";
import {
  clearDraft,
  clearPendingSave,
  hasPendingSave,
  loadDraft,
  markPendingSave,
  newDraft,
  saveDraft,
  suggestName,
} from "../lib/draft";
import { downloadFile, downloadMarkdown, downloadZip, printReport } from "../lib/export";
import { ACCEPT_ATTR, MAX_FILES, RUNNABLE, basename, extFor, languageForPath, uniquePath } from "../lib/files";
import { LANGUAGES, SAMPLES, isSample, languageLabel } from "../lib/languages";
import { api } from "../services/api";
import "../styles/editor.css";
import { GitHubIcon } from "../components/ProviderButtons";

const MAX_LINES = 1000;
const NARROW = "(max-width: 900px)";

export default function EditorRoute() {
  const { id } = useParams();
  // A fresh editor instance per project keeps state from leaking between them.
  return <EditorPage key={id || "scratch"} projectId={id} />;
}

/** Workspace file: what's on screen plus what was last saved and analyzed. */
function toFile(f) {
  const content = (f.content ?? "").replace(/\r\n?/g, "\n");
  return {
    id: f.id ?? null,
    path: f.path,
    language: f.language || languageForPath(f.path),
    content,
    // Server copy as stored; a CRLF file gets re-saved once as LF.
    saved: f.content ?? "",
    analysis: f.analysis || null,
    analyzedContent: f.analysis ? content : null,
  };
}

function initialDraft() {
  const draft = loadDraft() || newDraft("python");
  return { files: draft.files.map(toFile), active: draft.active };
}

function EditorPage({ projectId }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const { toggleTheme } = useTheme();
  const editorRef = useRef(null);
  const uploadRef = useRef(null);
  const isProject = !!projectId;

  const [initial] = useState(() => (isProject ? null : initialDraft()));
  const [files, setFiles] = useState(initial?.files ?? []);
  const [active, setActive] = useState(initial?.active ?? null);
  const [tabs, setTabs] = useState(initial ? [initial.active] : []);

  const [project, setProject] = useState(null);
  const [history, setHistory] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);

  const [analyzing, setAnalyzing] = useState(null); // path being analyzed
  const [streamText, setStreamText] = useState("");
  const [rightTab, setRightTab] = useState("review");
  const [chat, setChat] = useState([]);
  const [selection, setSelection] = useState("");

  const [caps, setCaps] = useState({ run_languages: [] });
  const [runOpen, setRunOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState(null);
  const [stdin, setStdin] = useState("");

  const [treeOpen, setTreeOpen] = useState(() => !window.matchMedia(NARROW).matches);
  const [newFileRequest, setNewFileRequest] = useState(0);
  const [dialog, setDialog] = useState(null); // gate | name | diff | versions | share | import | palette | {delete: path}
  const [bannerHidden, setBannerHidden] = useState(() => sessionStorage.getItem("cr_hide_guest") === "1");

  const file = files.find((f) => f.path === active) || null;
  const code = file?.content ?? "";
  const language = file?.language ?? "python";

  // ---------- load ----------
  const applyProject = useCallback((p) => {
    setProject({ id: p.id, name: p.name, share_token: p.share_token });
    const loaded = p.files.map(toFile);
    setFiles(loaded);
    setActive((prev) => (loaded.some((f) => f.path === prev) ? prev : loaded[0]?.path ?? null));
    setTabs((prev) => {
      const kept = prev.filter((t) => loaded.some((f) => f.path === t));
      return kept.length ? kept : loaded[0] ? [loaded[0].path] : [];
    });
  }, []);

  useEffect(() => {
    if (!isProject) return;
    api
      .getProject(projectId)
      .then(applyProject)
      .catch((err) => setLoadError(err.status === 404 ? "This project doesn't exist." : err.message));
    api
      .scores(projectId)
      .then((d) => setHistory(d.scores))
      .catch(() => setHistory([]));
  }, [isProject, projectId, applyProject]);

  useEffect(() => {
    api.capabilities().then(setCaps).catch(() => {});
  }, []);

  // ---------- draft autosave (guests and unsaved scratchpads) ----------
  useEffect(() => {
    if (isProject) return;
    const t = setTimeout(() => saveDraft({ files, active }), 400);
    return () => clearTimeout(t);
  }, [isProject, files, active]);

  // ---------- project autosave ----------
  const dirtyPaths = useMemo(
    () => new Set(isProject ? files.filter((f) => f.content !== f.saved).map((f) => f.path) : []),
    [isProject, files]
  );
  const dirty = dirtyPaths.size > 0;

  const persist = useCallback(async () => {
    if (!project) return true;
    const pending = files.filter((f) => f.content !== f.saved && f.id);
    if (!pending.length) return true;
    setSaving(true);
    setSaveError(false);
    let ok = true;
    for (const f of pending) {
      try {
        await api.updateFile(project.id, f.id, { content: f.content });
        setFiles((prev) => prev.map((x) => (x.id === f.id ? { ...x, saved: f.content } : x)));
      } catch (err) {
        ok = false;
        setSaveError(true);
        toast(`Couldn't save ${f.path}: ${err.message}`, "error");
        break;
      }
    }
    setSaving(false);
    return ok;
  }, [project, files, toast]);

  useEffect(() => {
    if (!dirty || saving || saveError) return;
    const t = setTimeout(persist, 1200);
    return () => clearTimeout(t);
  }, [dirty, saving, saveError, persist]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // ---------- file helpers ----------
  const patchFile = useCallback((path, patch) => {
    setFiles((prev) => prev.map((f) => (f.path === path ? { ...f, ...(typeof patch === "function" ? patch(f) : patch) } : f)));
  }, []);

  const setCode = useCallback(
    (value) => {
      if (!active) return;
      patchFile(active, { content: value });
      if (saveError) setSaveError(false);
    },
    [active, patchFile, saveError]
  );

  const openFile = useCallback((path) => {
    setActive(path);
    setTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
    if (window.matchMedia(NARROW).matches) setTreeOpen(false);
  }, []);

  const closeTab = (path) => {
    setTabs((prev) => {
      const next = prev.filter((t) => t !== path);
      if (path === active) {
        const idx = prev.indexOf(path);
        setActive(next[Math.min(idx, next.length - 1)] ?? null);
      }
      return next;
    });
  };

  const addFiles = useCallback(
    async (incoming) => {
      // incoming: [{path, language, content}]
      let taken = files.map((f) => f.path);
      const room = MAX_FILES - files.length;
      if (incoming.length > room) {
        toast(`A project can have at most ${MAX_FILES} files`, "error");
        incoming = incoming.slice(0, Math.max(0, room));
      }
      const added = [];
      for (const raw of incoming) {
        const path = uniquePath(raw.path, taken);
        taken = [...taken, path];
        const language = raw.language || languageForPath(path);
        if (project) {
          try {
            const created = await api.createFile(project.id, { path, language, content: raw.content ?? "" });
            added.push(toFile(created));
          } catch (err) {
            toast(`${path}: ${err.message}`, "error");
          }
        } else {
          added.push(toFile({ path, language, content: raw.content ?? "" }));
        }
      }
      if (!added.length) return [];
      setFiles((prev) => [...prev, ...added]);
      openFile(added[0].path);
      return added;
    },
    [files, project, openFile, toast]
  );

  const createFile = async (path) => {
    await addFiles([{ path, language: languageForPath(path, file?.language || "python"), content: "" }]);
  };

  const renameFile = async (from, to) => {
    const target = files.find((f) => f.path === from);
    if (!target) return;
    const lang = languageForPath(to, target.language);
    if (project) {
      const updated = await api.updateFile(project.id, target.id, { path: to, language: lang });
      patchFile(from, { path: updated.path, language: updated.language });
    } else {
      patchFile(from, { path: to, language: lang });
    }
    setTabs((prev) => prev.map((t) => (t === from ? to : t)));
    if (active === from) setActive(to);
  };

  const deleteFile = async (path) => {
    const target = files.find((f) => f.path === path);
    if (!target || files.length <= 1) return;
    try {
      if (project) await api.deleteFile(project.id, target.id);
      setFiles((prev) => prev.filter((f) => f.path !== path));
      closeTab(path);
      if (active === path) {
        const next = files.find((f) => f.path !== path);
        if (next) openFile(next.path);
      }
    } catch (err) {
      toast(err.message, "error");
    }
  };

  // ---------- create a project from the scratchpad ----------
  const createFromScratch = useCallback(
    async (name) => {
      const created = await api.createProject({
        name,
        language: files[0]?.language || "python",
        files: files.map(({ path, language: l, content, analysis }) => ({ path, language: l, content, analysis })),
      });
      clearDraft();
      navigate(`/editor/${created.id}`, { replace: true });
      return created;
    },
    [files, navigate]
  );

  // After signing in from the "save" prompt, finish the save automatically.
  const pendingHandled = useRef(false);
  useEffect(() => {
    if (isProject || !user || pendingHandled.current || !hasPendingSave()) return;
    pendingHandled.current = true;
    clearPendingSave();
    createFromScratch(suggestName(files[0]?.content))
      .then(() => toast("Draft saved to your projects", "success"))
      .catch((err) => toast(`Couldn't save draft: ${err.message}`, "error"));
  }, [isProject, user, files, createFromScratch, toast]);

  // ---------- save (Ctrl+S): flush and keep a version ----------
  const handleSave = useCallback(async () => {
    if (isProject) {
      if (!project) return;
      const ok = await persist();
      if (!ok) return;
      try {
        const v = await api.createVersion(project.id);
        toast(v.created ? "Saved · version kept" : "All changes saved", v.created ? "success" : "info");
      } catch (err) {
        toast(err.message, "error");
      }
      return;
    }
    if (!user) {
      saveDraft({ files, active });
      markPendingSave();
      setDialog("gate");
      return;
    }
    setDialog("name");
  }, [isProject, project, persist, user, files, active, toast]);

  // ---------- analyze (streaming) ----------
  const abortRef = useRef(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const runAnalysis = useCallback(async () => {
    if (analyzing || !file) return;
    if (!file.content.trim()) return toast("Write or paste some code first", "warning");
    const lines = file.content.split("\n").length;
    if (lines > MAX_LINES) return toast(`Limit is ${MAX_LINES} lines (this has ${lines})`, "error");

    const target = file.path;
    const content = file.content;
    setAnalyzing(target);
    setStreamText("");
    setRightTab("review");
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      let result = null;
      await api.analyzeStream(
        { code: content, language: file.language, project_id: project?.id, file_id: file.id },
        (event) => {
          if (event.type === "delta") setStreamText((t) => t + event.text);
          if (event.type === "result") result = event.data;
        },
        controller.signal
      );
      if (!result) throw new Error("The analysis ended early. Try again.");
      setFiles((prev) =>
        prev.map((f) => (f.path === target ? { ...f, analysis: result, analyzedContent: content } : f))
      );
      if (project) {
        setHistory((h) => [
          ...(h || []),
          { path: target, score: result.quality_score, engine: result.engine, created_at: new Date().toISOString() },
        ]);
      }
    } catch (err) {
      if (err.name !== "AbortError") toast(err.message, "error");
    } finally {
      setAnalyzing(null);
      setStreamText("");
      abortRef.current = null;
    }
  }, [analyzing, file, project, toast]);

  // ---------- run ----------
  const canRun = RUNNABLE.has(language) && caps.run_languages.includes(language);
  const runCode = useCallback(async () => {
    if (running || !file) return;
    if (!canRun) {
      toast(
        caps.run_languages.length ? `Running ${languageLabel(language)} isn't available here` : "Running code isn't enabled on this server",
        "info"
      );
      return;
    }
    setRunOpen(true);
    setRunning(true);
    setRunResult(null);
    try {
      setRunResult(await api.run(language, file.content, stdin));
    } catch (err) {
      setRunResult({ status: "runtime_error", stdout: "", stderr: err.message, exit_code: null, time_ms: null });
    } finally {
      setRunning(false);
    }
  }, [running, file, canRun, caps.run_languages.length, language, stdin, toast]);

  // ---------- other actions ----------
  const askAboutSelection = useCallback(() => {
    setRightTab("chat");
  }, []);

  const changeLanguage = async (next) => {
    if (!file) return;
    const dot = file.path.lastIndexOf(".");
    const stem = dot > file.path.lastIndexOf("/") ? file.path.slice(0, dot) : file.path;
    let path = next === "java" && basename(stem) === "main" ? stem.replace(/main$/, "Main") + ".java" : `${stem}.${extFor(next)}`;
    if (file.language === "java" && next !== "java") path = path.replace(/Main(\.\w+)$/, "main$1");
    path = path === file.path ? path : uniquePath(path, files.map((f) => f.path).filter((p) => p !== file.path));
    const content = isSample(file.content) && SAMPLES[next] ? SAMPLES[next] : file.content;
    try {
      if (project) {
        await api.updateFile(project.id, file.id, { path, language: next, content });
        patchFile(file.path, { path, language: next, content, saved: content });
      } else {
        patchFile(file.path, { path, language: next, content });
      }
      setTabs((prev) => prev.map((t) => (t === file.path ? path : t)));
      setActive(path);
    } catch (err) {
      toast(err.message, "error");
    }
  };

  const uploadFiles = (e) => {
    const picked = [...(e.target.files || [])];
    e.target.value = "";
    if (!picked.length) return;
    const tooBig = picked.find((f) => f.size > 200_000);
    if (tooBig) return toast(`${tooBig.name} is larger than 200 KB`, "error");
    Promise.all(picked.map((f) => f.text().then((content) => ({ path: f.name, content })))).then(async (incoming) => {
      // A fresh draft with only the sample in it gets replaced instead of growing.
      if (!project && files.length === 1 && isSample(files[0].content)) {
        const first = toFile({ path: incoming[0].path, content: incoming[0].content });
        const rest = incoming.slice(1).map((f) => toFile({ path: uniquePath(f.path, [first.path]), content: f.content }));
        setFiles([first, ...rest]);
        setTabs([first.path]);
        setActive(first.path);
      } else {
        await addFiles(incoming);
      }
      toast(picked.length === 1 ? `Opened ${picked[0].name}` : `Added ${picked.length} files`, "success");
    });
  };

  const importFromGithub = async (incoming) => {
    if (!project && files.length === 1 && isSample(files[0].content)) {
      const loaded = incoming.map(toFile);
      setFiles(loaded);
      setTabs([loaded[0].path]);
      setActive(loaded[0].path);
    } else {
      await addFiles(incoming);
    }
    setDialog(null);
    toast(`Imported ${incoming.length} file${incoming.length === 1 ? "" : "s"}`, "success");
  };

  const applyRewrite = (value) => {
    if (!file) return;
    const next = typeof value === "string" ? value : file.analysis?.optimized_code;
    if (next == null) return;
    setCode(next);
    setDialog(null);
    toast("Changes applied. Ctrl+Z to undo.", "success");
  };

  const rename = async (name) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === project.name) return;
    try {
      const updated = await api.updateProject(project.id, { name: trimmed });
      setProject((p) => ({ ...p, name: updated.name }));
    } catch (err) {
      toast(err.message, "error");
    }
  };

  const copyCode = () =>
    navigator.clipboard.writeText(code).then(
      () => toast("Copied", "success"),
      () => toast("Couldn't copy", "error")
    );

  const projectName = project?.name || "draft";
  const exportItems = [
    { label: "Download file", icon: FileCode, onClick: () => file && downloadFile(file), disabled: !file },
    { label: "Download all as .zip", icon: FileArchive, onClick: () => downloadZip(projectName, files) },
    "sep",
    { label: "Report as Markdown", icon: FileText, onClick: () => downloadMarkdown(file, file.analysis, project?.name), disabled: !file?.analysis },
    { label: "Report as PDF", icon: Printer, onClick: () => printReport(file, file.analysis, project?.name), disabled: !file?.analysis },
  ];

  // ---------- shortcuts & palette ----------
  const commands = useMemo(
    () => ({
      analyze: runAnalysis,
      save: handleSave,
      run: runCode,
      palette: () => setDialog("palette"),
      ask: askAboutSelection,
    }),
    [runAnalysis, handleSave, runCode, askAboutSelection]
  );

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === "s") {
        e.preventDefault();
        commands.save();
      } else if (key === "k") {
        e.preventDefault();
        commands.palette();
      } else if (e.key === "Enter" && e.shiftKey) {
        e.preventDefault();
        commands.run();
      } else if (e.key === "Enter") {
        e.preventDefault();
        commands.analyze();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commands]);

  const paletteCommands = useMemo(() => {
    const list = [
      { id: "analyze", group: "Code", label: "Analyze file", icon: ScanSearch, hint: "Ctrl ↵", run: runAnalysis },
      { id: "run", group: "Code", label: "Run file", icon: Play, hint: "Ctrl ⇧ ↵", run: runCode },
      { id: "chat", group: "Code", label: "Ask about this code", icon: MessageSquare, run: () => setRightTab("chat") },
      { id: "format", group: "Code", label: "Format document", icon: AlignLeft, run: () => editorRef.current?.getAction("editor.action.formatDocument")?.run() },
      { id: "output", group: "Code", label: runOpen ? "Hide output" : "Show output", icon: Terminal, run: () => setRunOpen((o) => !o) },
      { id: "save", group: "Project", label: isProject ? "Save version" : "Save as project", icon: Save, hint: "Ctrl S", run: handleSave },
      { id: "new", group: "Project", label: "New file", icon: FilePlus, run: () => { setTreeOpen(true); setNewFileRequest((n) => n + 1); } },
      { id: "upload", group: "Project", label: "Open file from computer", icon: Upload, run: () => uploadRef.current?.click() },
      { id: "github", group: "Project", label: "Import from GitHub", icon: GitHubIcon, run: () => setDialog("import") },
    ];
    if (isProject) {
      list.push(
        { id: "history", group: "Project", label: "Version history", icon: History, run: () => setDialog("versions") },
        { id: "share", group: "Project", label: "Share", icon: Share2, run: () => setDialog("share") }
      );
    }
    list.push(
      ...exportItems.filter((i) => i !== "sep" && !i.disabled).map((i) => ({ id: i.label, group: "Export", label: i.label, icon: i.icon, run: i.onClick })),
      { id: "theme", group: "App", label: "Toggle theme", icon: Moon, run: toggleTheme },
      { id: "copy", group: "App", label: "Copy file contents", icon: Copy, run: copyCode }
    );
    if (user) list.push({ id: "projects", group: "App", label: "Go to projects", icon: FolderOpen, run: () => navigate("/dashboard") });
    list.push(...files.map((f) => ({ id: `file:${f.path}`, group: "Files", label: f.path, icon: FileText, run: () => openFile(f.path) })));
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runAnalysis, runCode, runOpen, isProject, handleSave, files, user, toggleTheme, navigate, openFile, file]);

  // ---------- derived ----------
  const analysis = file?.analysis || null;
  const issues = useMemo(() => collectIssues(analysis), [analysis]);
  const stale = !!analysis && file?.analyzedContent !== null && file?.analyzedContent !== code;
  const lineCount = code.split("\n").length;

  const jumpTo = (line) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.revealLineInCenter(line);
    editor.setPosition({ lineNumber: line, column: 1 });
    editor.focus();
  };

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

  const loadingProject = isProject && !project;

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
          <button className="palette-btn" onClick={() => setDialog("palette")} aria-label="Command palette">
            <Search />
            <span>Search</span>
            <kbd>Ctrl K</kbd>
          </button>
          {isProject && project && (
            <>
              <button className="icon-btn tooltip" data-tip="History" aria-label="Version history" onClick={() => setDialog("versions")}>
                <History />
              </button>
              <button className={`btn btn-ghost btn-sm ${project.share_token ? "is-shared" : ""}`} onClick={() => setDialog("share")}>
                <Share2 /> {project.share_token ? "Shared" : "Share"}
              </button>
            </>
          )}
          <Dropdown
            items={exportItems}
            trigger={({ toggle, open }) => (
              <button className="icon-btn tooltip" data-tip="Export" aria-label="Export" aria-expanded={open} onClick={toggle}>
                <Download />
              </button>
            )}
          />
          <button className="btn btn-secondary btn-sm" onClick={handleSave} disabled={saving || loadingProject}>
            <Save /> Save
          </button>
          <ThemeToggle />
          {user ? <UserMenu /> : <Link to="/login?next=/editor" className="btn btn-ghost btn-sm">Sign in</Link>}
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

      <div className={`workspace ${treeOpen ? "with-tree" : ""}`}>
        {treeOpen && (
          <aside className="tree-pane">
            {loadingProject ? (
              <div className="tree-skeleton">
                {[70, 55, 80].map((w, i) => (
                  <div key={i} className="skeleton" style={{ height: 14, width: `${w}%` }} />
                ))}
              </div>
            ) : (
              <FileTree
                files={files.map((f) => ({ ...f, dirty: dirtyPaths.has(f.path) }))}
                active={active}
                onOpen={openFile}
                onCreate={createFile}
                onRename={renameFile}
                onDelete={(path) => setDialog({ delete: path })}
                newFileRequest={newFileRequest}
              />
            )}
          </aside>
        )}

        <section className="editor-pane">
          <div className="editor-tabbar">
            <button
              className={`icon-btn tree-toggle ${treeOpen ? "active" : ""}`}
              aria-label={treeOpen ? "Hide files" : "Show files"}
              aria-pressed={treeOpen}
              onClick={() => setTreeOpen((o) => !o)}
            >
              <PanelLeft />
            </button>
            <EditorTabs tabs={tabs} active={active} dirty={dirtyPaths} onSelect={openFile} onClose={closeTab} />
          </div>
          <div className="editor-toolbar">
            <div className="toolbar-left">
              <select
                className="select select-sm lang-select"
                value={language}
                onChange={(e) => changeLanguage(e.target.value)}
                aria-label="Language"
                disabled={!file}
              >
                {LANGUAGES.map((l) => (
                  <option key={l.value} value={l.value}>{l.label}</option>
                ))}
              </select>
              <span className="toolbar-sep" />
              <button className="icon-btn tooltip" data-tip="Open files" aria-label="Open files" onClick={() => uploadRef.current?.click()}>
                <Upload />
              </button>
              <button className="icon-btn tooltip" data-tip="Import from GitHub" aria-label="Import from GitHub" onClick={() => setDialog("import")}>
                <GitHubIcon />
              </button>
              <button
                className="icon-btn tooltip"
                data-tip="Format"
                aria-label="Format"
                onClick={() => editorRef.current?.getAction("editor.action.formatDocument")?.run()}
              >
                <AlignLeft />
              </button>
              <button className="icon-btn tooltip" data-tip="Copy" aria-label="Copy code" onClick={copyCode}>
                <Copy />
              </button>
              <input ref={uploadRef} type="file" multiple hidden onChange={uploadFiles} accept={ACCEPT_ATTR} />
            </div>
            <div className="toolbar-right">
              <span className={`line-count ${lineCount > MAX_LINES ? "over" : ""}`}>
                {lineCount} / {MAX_LINES}
              </span>
              <button
                className="btn btn-secondary btn-sm tooltip"
                data-tip={canRun ? "Ctrl ⇧ ↵" : caps.run_languages.length ? `Can't run ${languageLabel(language)}` : "Running is off"}
                onClick={runCode}
                disabled={running || !file || !canRun}
              >
                {running ? <span className="spinner spinner-xs" /> : <Play />}
                Run
              </button>
              <button className="btn btn-primary btn-sm" onClick={runAnalysis} disabled={!!analyzing || !file}>
                {analyzing ? <span className="spinner spinner-on-accent" /> : <ScanSearch />}
                Analyze
                <kbd>Ctrl ↵</kbd>
              </button>
            </div>
          </div>

          <div className="editor-stack">
            {loadingProject ? (
              <div className="code-editor editor-skeleton" aria-busy="true">
                {[62, 40, 75, 55, 30, 68, 45].map((w, i) => (
                  <div key={i} className="skeleton" style={{ height: 12, width: `${w}%` }} />
                ))}
              </div>
            ) : file ? (
              <CodeEditor
                path={`cr://${projectId || "draft"}/${file.path}`}
                value={code}
                onChange={setCode}
                language={language}
                issues={stale ? [] : issues}
                editorRef={editorRef}
                commands={commands}
                onSelection={setSelection}
              />
            ) : (
              <div className="code-editor no-file">
                <FileText />
                <span>No file open</span>
              </div>
            )}
            {runOpen ? (
              <RunPanel result={runResult} running={running} stdin={stdin} onStdin={setStdin} onClose={() => setRunOpen(false)} />
            ) : (
              <RunPanelClosed result={runResult} onOpen={() => setRunOpen(true)} />
            )}
          </div>
        </section>

        <aside className="analysis-pane">
          <div className="pane-switch" role="tablist">
            <button role="tab" aria-selected={rightTab === "review"} className={rightTab === "review" ? "active" : ""} onClick={() => setRightTab("review")}>
              <ScanSearch /> Review
            </button>
            <button role="tab" aria-selected={rightTab === "chat"} className={rightTab === "chat" ? "active" : ""} onClick={() => setRightTab("chat")}>
              <MessageSquare /> Ask
              {chat.length > 0 && <span className="tab-count">{Math.ceil(chat.length / 2)}</span>}
            </button>
          </div>
          {rightTab === "review" ? (
            <AnalysisPanel
              key={active}
              analysis={analysis}
              loading={analyzing === active}
              streamText={analyzing === active ? streamText : ""}
              stale={stale}
              onJump={jumpTo}
              onRerun={runAnalysis}
              onShowDiff={() => setDialog("diff")}
              onApply={() => applyRewrite()}
              history={isProject ? history || [] : undefined}
            />
          ) : (
            <ChatPanel
              code={code}
              language={language}
              path={file?.path}
              selection={selection}
              onClearSelection={() => {
                const editor = editorRef.current;
                const pos = editor?.getPosition();
                if (pos) editor.setSelection({ startLineNumber: pos.lineNumber, startColumn: pos.column, endLineNumber: pos.lineNumber, endColumn: pos.column });
                setSelection("");
              }}
              messages={chat}
              setMessages={setChat}
            />
          )}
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
          initial={suggestName(files[0]?.content)}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await createFromScratch(name);
            toast("Project created", "success");
          }}
        />
      )}

      {dialog === "diff" && analysis?.optimized_code && (
        <DiffModal
          title="Review the rewrite"
          original={code}
          modified={analysis.optimized_code}
          language={language}
          onApply={applyRewrite}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog === "versions" && project && (
        <VersionsModal
          projectId={project.id}
          currentFiles={files}
          onClose={() => setDialog(null)}
          onRestored={(p) => {
            applyProject(p);
            setDialog(null);
          }}
        />
      )}

      {dialog === "share" && project && (
        <ShareModal project={project} onChange={(token) => setProject((p) => ({ ...p, share_token: token }))} onClose={() => setDialog(null)} />
      )}

      {dialog === "import" && <ImportModal onImport={importFromGithub} onClose={() => setDialog(null)} />}

      {dialog === "palette" && <CommandPalette commands={paletteCommands} onClose={() => setDialog(null)} />}

      {dialog?.delete && (
        <Modal
          title="Delete file"
          onClose={() => setDialog(null)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setDialog(null)}>Cancel</button>
              <button
                className="btn btn-danger"
                onClick={() => {
                  deleteFile(dialog.delete);
                  setDialog(null);
                }}
              >
                Delete
              </button>
            </>
          }
        >
          <p>
            Delete <code>{dialog.delete}</code>?{isProject ? " You can get it back from version history if it was saved in a version." : ""}
          </p>
        </Modal>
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
            {busy ? <span className="spinner spinner-on-accent" /> : "Save"}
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
