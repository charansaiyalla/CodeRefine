import { useState } from "react";
import { ChevronDown, Terminal } from "lucide-react";

const STATUS = {
  ok: { label: "Finished", tone: "accent" },
  runtime_error: { label: "Runtime error", tone: "danger" },
  compile_error: { label: "Compile error", tone: "danger" },
  timeout: { label: "Time limit", tone: "warn" },
};

/** Bottom panel with program output and stdin. */
export default function RunPanel({ result, running, stdin, onStdin, onClose }) {
  const [tab, setTab] = useState("output");
  const status = result ? STATUS[result.status] || { label: result.status, tone: "info" } : null;

  return (
    <div className="run-panel">
      <div className="run-head">
        <div className="tabs tabs-compact" role="tablist">
          <button role="tab" aria-selected={tab === "output"} className={`tab ${tab === "output" ? "active" : ""}`} onClick={() => setTab("output")}>
            Output
          </button>
          <button role="tab" aria-selected={tab === "input"} className={`tab ${tab === "input" ? "active" : ""}`} onClick={() => setTab("input")}>
            Input
            {stdin && <span className="tab-count">•</span>}
          </button>
        </div>
        <div className="run-meta">
          {running && (
            <span className="run-status">
              <span className="spinner spinner-xs" /> Running
            </span>
          )}
          {!running && status && (
            <span className={`run-status tone-${status.tone}`}>
              <span className={`dot dot-${status.tone}`} />
              {status.label}
              {result.exit_code != null && result.status !== "ok" && <span className="muted"> · exit {result.exit_code}</span>}
              {result.time_ms != null && <span className="muted"> · {result.time_ms} ms</span>}
            </span>
          )}
          <button className="icon-btn icon-btn-xs" aria-label="Hide output" onClick={onClose}>
            <ChevronDown />
          </button>
        </div>
      </div>
      <div className="run-body">
        {tab === "input" ? (
          <textarea
            className="run-stdin"
            value={stdin}
            onChange={(e) => onStdin(e.target.value)}
            placeholder="Text sent to the program's standard input"
            spellCheck={false}
            aria-label="Program input"
          />
        ) : !result && !running ? (
          <div className="run-empty">
            <Terminal />
            <span>
              Run with <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>Enter</kbd>
            </span>
          </div>
        ) : (
          <pre className="run-output">
            {result?.stdout}
            {result?.stderr && <span className="run-stderr">{result.stderr}</span>}
            {result && !result.stdout && !result.stderr && <span className="muted">No output</span>}
          </pre>
        )}
      </div>
    </div>
  );
}

export function RunPanelClosed({ onOpen, result }) {
  const status = result ? STATUS[result.status] : null;
  return (
    <button className="run-collapsed" onClick={onOpen}>
      <Terminal /> Output
      {status && <span className={`dot dot-${status.tone}`} />}
    </button>
  );
}
