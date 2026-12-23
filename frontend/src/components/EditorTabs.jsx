import { X } from "lucide-react";
import { basename } from "../lib/files";

export default function EditorTabs({ tabs, active, dirty, onSelect, onClose }) {
  if (!tabs.length) return null;
  return (
    <div className="editor-tabs" role="tablist">
      {tabs.map((path) => (
        <div
          key={path}
          role="tab"
          aria-selected={path === active}
          className={`editor-tab ${path === active ? "active" : ""}`}
          title={path}
          onMouseDown={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              onClose(path);
            }
          }}
        >
          <button className="editor-tab-label" onClick={() => onSelect(path)}>
            {basename(path)}
          </button>
          <button className="editor-tab-close" aria-label={`Close ${basename(path)}`} onClick={() => onClose(path)}>
            {dirty.has(path) ? <span className="tab-dirty" /> : <X />}
          </button>
        </div>
      ))}
    </div>
  );
}
