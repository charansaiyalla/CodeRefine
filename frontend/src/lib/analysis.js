const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };

export function splitComplexity(text = "") {
  const [big, ...rest] = text.split(" - ");
  return { big: big.trim(), reason: rest.join(" - ").trim() };
}

export function collectIssues(analysis) {
  if (!analysis) return [];
  const errors = analysis.errors.map((e) => ({
    kind: e.type,
    severity: e.severity,
    line: e.line,
    title: e.message,
  }));
  const security = analysis.security_analysis.map((s) => ({
    kind: "security",
    severity: s.severity,
    line: s.line,
    title: s.vulnerability,
    detail: s.description,
    fix: s.remediation,
    message: `${s.vulnerability}: ${s.description}`,
  }));
  return [...errors, ...security]
    .map((i) => ({ ...i, message: i.message || i.title }))
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));
}
