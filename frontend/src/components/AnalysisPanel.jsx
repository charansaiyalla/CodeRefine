import { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CircleCheck,
  GitCompare,
  Lightbulb,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import ScoreRing from "./ScoreRing";
import { severityTone } from "../lib/format";
import { collectIssues, splitComplexity } from "../lib/analysis";


export default function AnalysisPanel({ analysis, loading, stale, onJump, onRerun, onShowDiff, onApply }) {
  const [tab, setTab] = useState("issues");

  if (loading) return <PanelSkeleton />;

  if (!analysis) {
    return (
      <div className="panel-empty">
        <div className="empty-icon">
          <ScanSearch />
        </div>
        <h3>No analysis yet</h3>
        <p>
          Press <kbd>Ctrl</kbd> <kbd>Enter</kbd> or click Analyze.
        </p>
      </div>
    );
  }

  const issues = collectIssues(analysis);
  const suggestions = analysis.suggestions;
  const time = splitComplexity(analysis.time_complexity);
  const space = splitComplexity(analysis.space_complexity);
  const hasRewrite = !!analysis.optimized_code;

  const tabs = [
    { id: "issues", label: "Issues", count: issues.length },
    { id: "suggestions", label: "Suggestions", count: suggestions.length },
    { id: "rewrite", label: "Rewrite" },
    { id: "score", label: "Score" },
  ];

  return (
    <div className="panel-content">
      <div className="panel-summary">
        <ScoreRing score={analysis.quality_score} size={68} stroke={6} />
        <div className="panel-summary-text">
          <div className="panel-summary-title">
            <strong>{analysis.score_label}</strong>
            <span className={`badge ${analysis.engine === "ai" ? "badge-accent" : ""}`}>
              {analysis.engine === "ai" ? (
                <>
                  <Sparkles /> AI review
                </>
              ) : (
                "Basic check"
              )}
            </span>
          </div>
          {analysis.summary && <p>{analysis.summary}</p>}
        </div>
      </div>

      {analysis.notice && (
        <div className="panel-notice">
          <AlertTriangle />
          <span>{analysis.notice}</span>
        </div>
      )}

      {stale && (
        <div className="panel-stale">
          <span>Code changed since this analysis</span>
          <button className="btn btn-ghost btn-sm" onClick={onRerun}>
            <RefreshCw /> Re-run
          </button>
        </div>
      )}

      <div className="metrics">
        <Metric label="Time" {...time} />
        <Metric label="Space" {...space} />
      </div>

      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={`tab ${tab === t.id ? "active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
            {t.count != null && <span className="tab-count">{t.count}</span>}
          </button>
        ))}
      </div>

      <div className="tab-body">
        {tab === "issues" &&
          (issues.length ? (
            <ul className="item-list">
              {issues.map((issue, i) => (
                <li key={i} className="item">
                  <span className={`dot dot-${severityTone(issue.severity)}`} />
                  <div className="item-main">
                    <div className="item-title">
                      {issue.kind === "security" && <ShieldAlert className="item-kind-icon" />}
                      {issue.title}
                    </div>
                    {issue.detail && <p>{issue.detail}</p>}
                    {issue.fix && (
                      <p className="item-fix">
                        <ArrowRight /> {issue.fix}
                      </p>
                    )}
                    <span className="item-meta">
                      {issue.severity} · {issue.kind}
                    </span>
                  </div>
                  {issue.line && (
                    <button className="line-btn" onClick={() => onJump(issue.line)} title="Go to line">
                      L{issue.line}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <AllClear text="No bugs or security issues found." />
          ))}

        {tab === "suggestions" &&
          (suggestions.length ? (
            <ul className="item-list">
              {suggestions.map((s, i) => (
                <li key={i} className="item">
                  <Lightbulb className="item-icon" />
                  <div className="item-main">
                    <div className="item-title">{s.title}</div>
                    {s.problem && <p>{s.problem}</p>}
                    {s.solution && (
                      <p className="item-fix">
                        <ArrowRight /> {s.solution}
                      </p>
                    )}
                  </div>
                  {s.line && (
                    <button className="line-btn" onClick={() => onJump(s.line)} title="Go to line">
                      L{s.line}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <AllClear text="Nothing to suggest." />
          ))}

        {tab === "rewrite" &&
          (hasRewrite ? (
            <Rewrite analysis={analysis} onShowDiff={onShowDiff} onApply={onApply} />
          ) : (
            <div className="panel-empty small">
              <Sparkles />
              <p>The rewrite needs the AI. Add a valid GEMINI_API_KEY to backend/.env.</p>
            </div>
          ))}

        {tab === "score" && <ScoreBreakdown breakdown={analysis.score_breakdown} />}
      </div>
    </div>
  );
}

function Metric({ label, big, reason }) {
  return (
    <div className="metric">
      <span className="metric-label">{label}</span>
      <code className="metric-value">{big || "–"}</code>
      {reason && <span className="metric-reason">{reason}</span>}
    </div>
  );
}

function AllClear({ text }) {
  return (
    <div className="panel-empty small">
      <CircleCheck className="ok" />
      <p>{text}</p>
    </div>
  );
}

function Rewrite({ analysis, onShowDiff, onApply }) {
  const opt = analysis.optimization || {};
  const cmp = opt.complexity_comparison || {};
  return (
    <div className="rewrite">
      {opt.explanation && <p className="rewrite-text">{opt.explanation}</p>}
      {(cmp.original_time || cmp.optimized_time) && (
        <div className="compare">
          <CompareRow label="Time" from={cmp.original_time} to={cmp.optimized_time} />
          <CompareRow label="Space" from={cmp.original_space} to={cmp.optimized_space} />
        </div>
      )}
      {opt.improvements?.length > 0 && (
        <ul className="improvements">
          {opt.improvements.map((imp, i) => (
            <li key={i}>
              <Check />
              <span>
                {imp.change}
                {imp.category && <em> · {imp.category}</em>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="rewrite-actions">
        <button className="btn btn-secondary btn-sm" onClick={onShowDiff}>
          <GitCompare /> View diff
        </button>
        <button className="btn btn-primary btn-sm" onClick={onApply}>
          <Check /> Apply
        </button>
      </div>
    </div>
  );
}

function CompareRow({ label, from, to }) {
  if (!from && !to) return null;
  return (
    <div className="compare-row">
      <span>{label}</span>
      <code>{from || "?"}</code>
      <ArrowRight />
      <code className="to">{to || "?"}</code>
    </div>
  );
}

function ScoreBreakdown({ breakdown = {} }) {
  return (
    <ul className="breakdown">
      {Object.entries(breakdown).map(([key, { score, max }]) => (
        <li key={key}>
          <div className="breakdown-head">
            <span>{key}</span>
            <span className="mono">
              {score}/{max}
            </span>
          </div>
          <div className="bar">
            <div className="bar-fill" style={{ width: `${(score / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function PanelSkeleton() {
  return (
    <div className="panel-content" aria-busy="true">
      <div className="panel-summary">
        <div className="skeleton" style={{ width: 68, height: 68, borderRadius: "50%" }} />
        <div style={{ flex: 1 }}>
          <div className="skeleton" style={{ height: 16, width: "40%" }} />
          <div className="skeleton" style={{ height: 12, width: "85%", marginTop: 10 }} />
          <div className="skeleton" style={{ height: 12, width: "60%", marginTop: 6 }} />
        </div>
      </div>
      <div className="metrics">
        <div className="skeleton" style={{ height: 64 }} />
        <div className="skeleton" style={{ height: 64 }} />
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="skeleton" style={{ height: 52, marginTop: 8 }} />
      ))}
    </div>
  );
}
