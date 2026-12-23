/** "2025-01-02 10:00:00" (UTC from SQLite) -> "3h ago" */
export function timeAgo(value) {
  if (!value) return "";
  const date = new Date(String(value).replace(" ", "T") + (String(value).includes("Z") ? "" : "Z"));
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (Number.isNaN(seconds)) return "";
  if (seconds < 45) return "just now";
  const units = [
    [60, "m"],
    [24, "h"],
    [7, "d"],
    [4.35, "w"],
    [12, "mo"],
  ];
  let n = seconds / 60;
  for (const [step, label] of units) {
    if (n < step) return `${Math.max(1, Math.floor(n))}${label} ago`;
    n /= step;
  }
  return `${Math.floor(n)}y ago`;
}

export function initials(name = "", email = "") {
  const source = name.trim() || email;
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "?";
}

export function scoreTone(score) {
  if (score == null) return "neutral";
  if (score >= 70) return "accent";
  if (score >= 50) return "warn";
  return "danger";
}

export function severityTone(severity) {
  if (severity === "critical" || severity === "high") return "danger";
  if (severity === "medium") return "warn";
  return "info";
}

export const OAUTH_ERRORS = {
  invalid_state: "Sign-in expired or was tampered with. Please try again.",
  cancelled: "Sign-in was cancelled.",
  email_in_use: "An account with this email already exists. Sign in with your password, then connect it in Settings.",
  already_linked: "That account is already connected to a different user.",
  provider_already_connected: "A different account from this provider is already connected.",
  no_email: "Your provider account has no email address we can use.",
  provider_disabled: "That sign-in method isn't set up on this server.",
  token_exchange_failed: "Couldn't complete sign-in with the provider. Please try again.",
  profile_failed: "Couldn't read your profile from the provider.",
  missing_code: "Sign-in failed. Please try again.",
  oauth_failed: "Sign-in failed. Please try again.",
};

/** Only same-site relative paths are allowed as post-login destinations. */
export function safeNext(next) {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
}

export function shareUrl(token) {
  return `${window.location.origin}/s/${token}`;
}
