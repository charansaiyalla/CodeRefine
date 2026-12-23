import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, FilePlus, FileText, Folder, Pencil, Trash2 } from "lucide-react";
import { buildTree, validatePath } from "../lib/files";

/**
 * Props:
 *  files     [{path, language, dirty?, score?}]
 *  active    path of the open file
 *  onOpen(path) / onCreate(path) / onRename(from, to) / onDelete(path)
 *  readOnly  hides the edit controls (shared view)
 *  newFileRequest  bump this number to open the "new file" input
 */
export default function FileTree({ files, active, onOpen, onCreate, onRename, onDelete, readOnly = false, newFileRequest = 0 }) {
  const paths = useMemo(() => files.map((f) => f.path), [files]);
  const byPath = useMemo(() => Object.fromEntries(files.map((f) => [f.path, f])), [files]);
  const tree = useMemo(() => buildTree(paths), [paths]);
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(null);
  const [lastRequest, setLastRequest] = useState(newFileRequest);

  // The command palette's "New file" opens the name input here.
  if (newFileRequest !== lastRequest) {
    setLastRequest(newFileRequest);
    if (!readOnly) setCreating(true);
  }

  const toggle = (path) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const renderNodes = (nodes, depth) =>
    nodes.map((node) =>
      node.children ? (
        <li key={node.path}>
          <button className="tree-row tree-folder" style={{ "--depth": depth }} onClick={() => toggle(node.path)}>
            <ChevronRight className={`tree-chevron ${collapsed.has(node.path) ? "" : "open"}`} />
            <Folder className="tree-icon" />
            <span className="tree-name">{node.name}</span>
          </button>
          {!collapsed.has(node.path) && <ul>{renderNodes(node.children, depth + 1)}</ul>}
        </li>
      ) : renaming === node.path ? (
        <li key={node.path}>
          <PathInput
            depth={depth}
            initial={node.path}
            existing={paths}
            self={node.path}
            onCancel={() => setRenaming(null)}
            onSubmit={async (to) => {
              if (to !== node.path) await onRename(node.path, to);
              setRenaming(null);
            }}
          />
        </li>
      ) : (
        <li key={node.path}>
          <div className={`tree-row tree-file ${active === node.path ? "active" : ""}`} style={{ "--depth": depth }}>
            <button className="tree-open" onClick={() => onOpen(node.path)} title={node.path}>
              <FileText className="tree-icon" />
              <span className="tree-name">{node.name}</span>
              {byPath[node.path]?.dirty && <span className="tree-dirty" aria-label="Unsaved" />}
            </button>
            {!readOnly && (
              <span className="tree-actions">
                <button className="icon-btn icon-btn-xs" aria-label={`Rename ${node.name}`} onClick={() => setRenaming(node.path)}>
                  <Pencil />
                </button>
                {files.length > 1 && (
                  <button className="icon-btn icon-btn-xs danger" aria-label={`Delete ${node.name}`} onClick={() => onDelete(node.path)}>
                    <Trash2 />
                  </button>
                )}
              </span>
            )}
          </div>
        </li>
      )
    );

  return (
    <div className="file-tree">
      <div className="file-tree-head">
        <span>Files</span>
        {!readOnly && (
          <button className="icon-btn icon-btn-xs" aria-label="New file" title="New file" onClick={() => setCreating(true)}>
            <FilePlus />
          </button>
        )}
      </div>
      <ul className="tree" role="tree">
        {renderNodes(tree, 0)}
        {creating && (
          <li>
            <PathInput
              depth={0}
              initial=""
              placeholder="name.py or folder/name.js"
              existing={paths}
              onCancel={() => setCreating(false)}
              onSubmit={async (path) => {
                await onCreate(path);
                setCreating(false);
              }}
            />
          </li>
        )}
      </ul>
    </div>
  );
}

function PathInput({ depth, initial, existing, self = null, placeholder, onSubmit, onCancel }) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState("");
  const ref = useRef(null);
  const done = useRef(false);

  useEffect(() => {
    const el = ref.current;
    el?.focus();
    // Select the name without the extension, like most editors.
    const dot = initial.lastIndexOf(".");
    const slash = initial.lastIndexOf("/") + 1;
    if (el && dot > slash) el.setSelectionRange(slash, dot);
  }, [initial]);

  const submit = async () => {
    if (done.current) return;
    if (!value.trim()) return onCancel();
    const { path, error: err } = validatePath(value, existing, self);
    if (err) return setError(err);
    done.current = true;
    try {
      await onSubmit(path);
    } catch (e) {
      done.current = false;
      setError(e.message);
    }
  };

  return (
    <div className="tree-input" style={{ "--depth": depth }}>
      <input
        ref={ref}
        className={`input input-xs ${error ? "invalid" : ""}`}
        value={value}
        placeholder={placeholder}
        aria-label="File name"
        onChange={(e) => {
          setValue(e.target.value);
          setError("");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
          if (e.key === "Escape") onCancel();
        }}
        onBlur={() => (value.trim() && value !== initial ? submit() : onCancel())}
      />
      {error && <span className="tree-error">{error}</span>}
    </div>
  );
}
