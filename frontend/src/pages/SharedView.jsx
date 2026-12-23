import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Copy, Download, PanelLeft } from "lucide-react";
import AnalysisPanel from "../components/AnalysisPanel";
import CodeEditor from "../components/CodeEditor";
import EditorTabs from "../components/EditorTabs";
import FileTree from "../components/FileTree";
import Logo from "../components/Logo";
import ThemeToggle from "../components/ThemeToggle";
import { useAuth, useToast } from "../context/contexts";
import { collectIssues } from "../lib/analysis";
import { downloadZip } from "../lib/export";
import { timeAgo } from "../lib/format";
import { api } from "../services/api";
import "../styles/editor.css";

/** Public, read-only view of a shared project. */
export default function SharedView() {
  const { token } = useParams();
  const { user } = useAuth();
  const { toast } = useToast();
  const [project, setProject] = useState(null);
  const [error, setError] = useState("");
  const [active, setActive] = useState(null);
  const [tabs, setTabs] = useState([]);
  const [treeOpen, setTreeOpen] = useState(() => !window.matchMedia("(max-width: 900px)").matches);

  useEffect(() => {
    api
      .shared(token)
      .then((p) => {
        setProject(p);
        const first = p.files.find((f) => f.analysis) || p.files[0];
        setActive(first?.path ?? null);
        setTabs(first ? [first.path] : []);
      })
      .catch((err) => setError(err.message));
  }, [token]);

  useEffect(() => {
    if (project) document.title = `${project.name} · CodeRefine`;
    return () => {
      document.title = "CodeRefine";
    };
  }, [project]);

  const file = project?.files.find((f) => f.path === active) || null;
  const issues = useMemo(() => collectIssues(file?.analysis), [file]);

  const open = (path) => {
    setActive(path);
    setTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
  };

  if (error) {
    return (
      <div className="editor-error">
        <h2>Link unavailable</h2>
        <p className="muted">{error}</p>
        <Link to="/" className="btn btn-secondary">Go to CodeRefine</Link>
      </div>
    );
  }

  return (
    <div className="editor-page">
      <header className="editor-header">
        <div className="editor-header-left">
          <Logo to="/" />
          <span className="toolbar-sep" />
          {project ? (
            <div className="shared-title">
              <strong>{project.name}</strong>
              <span className="muted">
                by {project.owner} · updated {timeAgo(project.updated_at)}
              </span>
            </div>
          ) : (
            <div className="skeleton" style={{ height: 14, width: 180 }} />
          )}
          <span className="badge">Read only</span>
        </div>
        <div className="editor-header-right">
          {project && (
            <button className="icon-btn tooltip" data-tip="Download .zip" aria-label="Download" onClick={() => downloadZip(project.name, project.files)}>
              <Download />
            </button>
          )}
          <ThemeToggle />
          <Link to={user ? "/editor" : "/"} className="btn btn-primary btn-sm">
            {user ? "Open editor" : "Try CodeRefine"}
          </Link>
        </div>
      </header>

      <div className={`workspace ${treeOpen ? "with-tree" : ""}`}>
        {treeOpen && project && (
          <aside className="tree-pane">
            <FileTree files={project.files} active={active} onOpen={open} readOnly />
          </aside>
        )}
        <section className="editor-pane">
          <div className="editor-tabbar">
            <button className={`icon-btn tree-toggle ${treeOpen ? "active" : ""}`} aria-label="Toggle files" onClick={() => setTreeOpen((o) => !o)}>
              <PanelLeft />
            </button>
            <EditorTabs
              tabs={tabs}
              active={active}
              dirty={new Set()}
              onSelect={setActive}
              onClose={(p) => {
                const next = tabs.filter((t) => t !== p);
                setTabs(next);
                if (p === active) setActive(next[0] ?? null);
              }}
            />
            {file && (
              <button
                className="icon-btn tooltip tabbar-end"
                data-tip="Copy"
                aria-label="Copy code"
                onClick={() => navigator.clipboard.writeText(file.content).then(() => toast("Copied", "success"))}
              >
                <Copy />
              </button>
            )}
          </div>
          <div className="editor-stack">
            {!project ? (
              <div className="code-editor editor-skeleton" aria-busy="true">
                {[62, 40, 75, 55, 30].map((w, i) => (
                  <div key={i} className="skeleton" style={{ height: 12, width: `${w}%` }} />
                ))}
              </div>
            ) : file ? (
              <CodeEditor
                path={`cr://share/${token}/${file.path}`}
                value={file.content}
                language={file.language}
                issues={issues}
                readOnly
              />
            ) : (
              <div className="code-editor no-file">No file open</div>
            )}
          </div>
        </section>
        <aside className="analysis-pane">
          {project && <AnalysisPanel key={active} analysis={file?.analysis} readOnly onJump={() => {}} />}
        </aside>
      </div>
    </div>
  );
}
