import { useMemo, useRef, useState } from "react";
import { Table2, TrendingUp } from "lucide-react";
import { timeAgo } from "../lib/format";

const W = 320;
const H = 132;
const PAD = { top: 12, right: 30, bottom: 20, left: 26 };

/**
 * Project score over time: one series, a crosshair that snaps to the nearest run,
 * the latest value labelled at the end, and a table view for the same data.
 * points: [{score, path, engine, created_at}]
 */
export default function ScoreChart({ points }) {
  const [hover, setHover] = useState(null);
  const [table, setTable] = useState(false);
  const svgRef = useRef(null);

  const geo = useMemo(() => {
    const n = points.length;
    const iw = W - PAD.left - PAD.right;
    const ih = H - PAD.top - PAD.bottom;
    const x = (i) => PAD.left + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
    const y = (v) => PAD.top + ih - (v / 100) * ih;
    const coords = points.map((p, i) => [x(i), y(p.score)]);
    return { x, y, coords, path: coords.map(([cx, cy], i) => `${i ? "L" : "M"}${cx.toFixed(1)},${cy.toFixed(1)}`).join("") };
  }, [points]);

  if (!points.length) {
    return (
      <div className="chart-empty">
        <TrendingUp />
        <span>Analyze a file to start the score history.</span>
      </div>
    );
  }

  const last = points[points.length - 1];
  const first = points[0];
  const delta = last.score - first.score;

  const onMove = (e) => {
    const rect = svgRef.current.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    geo.coords.forEach(([cx], i) => {
      if (Math.abs(cx - px) < Math.abs(geo.coords[best][0] - px)) best = i;
    });
    setHover(best);
  };

  const h = hover != null ? points[hover] : null;
  const [hx, hy] = hover != null ? geo.coords[hover] : [0, 0];
  const [lx, ly] = geo.coords[geo.coords.length - 1];

  return (
    <div className="score-chart">
      <div className="chart-head">
        <div>
          <span className="chart-title">Score history</span>
          <span className="chart-sub">
            {points.length} run{points.length === 1 ? "" : "s"}
            {points.length > 1 && (
              <>
                {" · "}
                <span className={delta > 0 ? "up" : delta < 0 ? "down" : ""}>
                  {delta > 0 ? "+" : ""}
                  {delta} since first
                </span>
              </>
            )}
          </span>
        </div>
        <button
          className={`icon-btn icon-btn-xs ${table ? "active" : ""}`}
          aria-label={table ? "Show chart" : "Show table"}
          aria-pressed={table}
          title={table ? "Show chart" : "Show table"}
          onClick={() => setTable((t) => !t)}
        >
          {table ? <TrendingUp /> : <Table2 />}
        </button>
      </div>

      {table ? (
        <div className="chart-table-wrap">
          <table className="chart-table">
            <thead>
              <tr>
                <th>When</th>
                <th>File</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map((p, i) => (
                <tr key={i}>
                  <td>{timeAgo(p.created_at)}</td>
                  <td className="mono">{p.path}</td>
                  <td className="mono">{p.score}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="chart-plot">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`Score history: ${points.length} runs, latest ${last.score}`}
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
          >
            {[0, 50, 100].map((v) => (
              <g key={v}>
                <line className="chart-grid" x1={PAD.left} x2={W - PAD.right} y1={geo.y(v)} y2={geo.y(v)} />
                <text className="chart-axis" x={PAD.left - 6} y={geo.y(v) + 3} textAnchor="end">
                  {v}
                </text>
              </g>
            ))}
            <text className="chart-axis" x={PAD.left} y={H - 4}>
              {timeAgo(first.created_at)}
            </text>
            {points.length > 1 && (
              <text className="chart-axis" x={W - PAD.right} y={H - 4} textAnchor="end">
                {timeAgo(last.created_at)}
              </text>
            )}

            <path className="chart-line" d={geo.path} />
            {points.length <= 24 &&
              geo.coords.map(([cx, cy], i) => <circle key={i} className="chart-dot" cx={cx} cy={cy} r={2.5} />)}

            <circle className="chart-end" cx={lx} cy={ly} r={4} />
            <text className="chart-end-label" x={lx + 7} y={ly + 4}>
              {last.score}
            </text>

            {h && (
              <g className="chart-hover">
                <line x1={hx} x2={hx} y1={PAD.top} y2={H - PAD.bottom} />
                <circle cx={hx} cy={hy} r={4.5} />
              </g>
            )}
            {/* Full-height hit area so the pointer only has to find the X. */}
            <rect x={PAD.left} y={0} width={W - PAD.left - PAD.right} height={H} fill="transparent" />
          </svg>
          {h && (
            <div className="chart-tip" style={{ left: `${(hx / W) * 100}%`, top: `${(hy / H) * 100}%` }}>
              <strong>{h.score}</strong>
              <span className="mono">{h.path}</span>
              <span>
                {timeAgo(h.created_at)} · {h.engine === "ai" ? "AI" : "Basic"}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Tiny trend line for project cards. */
export function Sparkline({ values, width = 64, height = 20 }) {
  if (!values || values.length < 2) return null;
  const step = width / (values.length - 1);
  const y = (v) => height - 2 - (v / 100) * (height - 4);
  const d = values.map((v, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const lastX = (values.length - 1) * step;
  return (
    <svg className="sparkline" width={width} height={height} viewBox={`-3 0 ${width + 6} ${height}`} aria-label={`Recent scores: ${values.join(", ")}`} role="img">
      <path d={d} />
      <circle cx={lastX} cy={y(values[values.length - 1])} r={2.5} />
    </svg>
  );
}
