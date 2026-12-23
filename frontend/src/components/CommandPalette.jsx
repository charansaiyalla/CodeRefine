import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CornerDownLeft, FileText, Search } from "lucide-react";

/**
 * Ctrl+K palette. commands: [{id, label, icon, hint, run, group}].
 * Simple fuzzy match: every typed character must appear in order.
 */
export default function CommandPalette({ commands, onClose }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listRef = useRef(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands
      .map((c) => ({ c, score: fuzzy(c.label.toLowerCase(), q) }))
      .filter((r) => r.score >= 0)
      .sort((a, b) => a.score - b.score)
      .map((r) => r.c);
  }, [commands, query]);

  useEffect(() => {
    listRef.current?.querySelector(".palette-item.active")?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const run = (cmd) => {
    if (!cmd) return;
    onClose();
    // Let the palette unmount before the command opens another dialog.
    setTimeout(() => cmd.run(), 0);
  };

  const onKey = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setIndex((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(results[index]);
    } else if (e.key === "Escape") {
      onClose();
    }
  };

  return createPortal(
    <div className="modal-overlay palette-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="palette-search">
          <Search />
          <input
            autoFocus
            value={query}
            placeholder="Type a command or file name"
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={onKey}
            aria-label="Search commands"
          />
          <kbd>Esc</kbd>
        </div>
        <ul className="palette-list" ref={listRef} role="listbox">
          {results.map((cmd, i) => {
            const header = !query && cmd.group !== results[i - 1]?.group ? cmd.group : null;
            const Icon = cmd.icon || FileText;
            return (
              <li key={cmd.id}>
                {header && <div className="palette-group">{header}</div>}
                <button
                  role="option"
                  aria-selected={i === index}
                  className={`palette-item ${i === index ? "active" : ""}`}
                  onMouseMove={() => setIndex(i)}
                  onClick={() => run(cmd)}
                >
                  <Icon />
                  <span className="palette-label">{cmd.label}</span>
                  {cmd.hint && <kbd>{cmd.hint}</kbd>}
                  {i === index && !cmd.hint && <CornerDownLeft className="palette-enter" />}
                </button>
              </li>
            );
          })}
          {!results.length && <li className="palette-none">No matches</li>}
        </ul>
      </div>
    </div>,
    document.body
  );
}

function fuzzy(text, q) {
  const direct = text.indexOf(q);
  if (direct !== -1) return direct;
  let pos = -1;
  let gaps = 0;
  for (const ch of q) {
    const next = text.indexOf(ch, pos + 1);
    if (next === -1) return -1;
    gaps += next - pos - 1;
    pos = next;
  }
  return 100 + gaps;
}
