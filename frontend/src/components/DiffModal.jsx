import { useMemo, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import Modal from "./Modal";
import SafeDiffEditor from "./SafeDiffEditor";
import { applyHunks, diffHunks } from "../lib/diff";

/**
 * Compare the current code with a proposed version. Each change can be kept or dropped;
 * the right side always shows the result that "Apply" will write.
 *
 * Read-only mode (no onApply) is used for comparing saved versions.
 */
export default function DiffModal({ title = "Review changes", original, modified, language, onApply, onClose, applyLabel = "Apply" }) {
  const diffRef = useRef(null);
  const hunks = useMemo(() => diffHunks(original, modified), [original, modified]);
  const [accepted, setAccepted] = useState(() => new Set(hunks.map((h) => h.id)));
  const result = useMemo(() => applyHunks(original, hunks, accepted), [original, hunks, accepted]);
  const readOnly = !onApply;

  const toggle = (id) =>
    setAccepted((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const reveal = (h) => {
    const editor = diffRef.current?.getOriginalEditor();
    editor?.revealLineInCenter(Math.max(1, h.aStart + 1));
  };

  return (
    <Modal
      wide
      title={title}
      onClose={onClose}
      footer={
        readOnly ? (
          <button className="btn btn-secondary" onClick={onClose}>Close</button>
        ) : (
          <>
            <span className="diff-footer-count">
              {accepted.size} of {hunks.length} change{hunks.length === 1 ? "" : "s"} kept
            </span>
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={!accepted.size} onClick={() => onApply(result)}>
              <Check /> {applyLabel}
            </button>
          </>
        )
      }
    >
      <div className="diff-layout">
        {!readOnly && hunks.length > 0 && (
          <aside className="hunk-list" aria-label="Changes">
            <div className="hunk-list-head">
              <span>Changes</span>
              <span className="hunk-bulk">
                <button className="link-btn" onClick={() => setAccepted(new Set(hunks.map((h) => h.id)))}>All</button>
                <button className="link-btn" onClick={() => setAccepted(new Set())}>None</button>
              </span>
            </div>
            <ul>
              {hunks.map((h) => {
                const on = accepted.has(h.id);
                return (
                  <li key={h.id} className={`hunk ${on ? "on" : "off"}`}>
                    <button className="hunk-main" onClick={() => reveal(h)}>
                      <span className="hunk-lines">
                        {h.removed.length ? `L${h.aStart + 1}${h.removed.length > 1 ? `–${h.aEnd}` : ""}` : `after L${h.aStart}`}
                      </span>
                      <span className="hunk-stat">
                        {h.added.length > 0 && <span className="add">+{h.added.length}</span>}
                        {h.removed.length > 0 && <span className="del">−{h.removed.length}</span>}
                      </span>
                    </button>
                    <button
                      className={`hunk-toggle ${on ? "on" : ""}`}
                      aria-pressed={on}
                      aria-label={on ? "Reject this change" : "Accept this change"}
                      title={on ? "Kept · click to drop" : "Dropped · click to keep"}
                      onClick={() => toggle(h.id)}
                    >
                      {on ? <Check /> : <X />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>
        )}
        <div className="diff-wrap">
          {hunks.length === 0 ? (
            <div className="panel-empty small">
              <p>No differences.</p>
            </div>
          ) : (
            <SafeDiffEditor
              original={original}
              modified={readOnly ? modified : result}
              language={language}
              onMount={(editor) => {
                diffRef.current = editor;
              }}
              options={{ renderMarginRevertIcon: false }}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}
