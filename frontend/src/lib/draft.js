/**
 * Guest drafts live in localStorage. When a guest chooses "Save", we flag a pending save;
 * after they sign in, the editor turns the draft into a real project.
 */

const DRAFT_KEY = "cr_draft";
const PENDING_KEY = "cr_pending_save";

export function loadDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY));
    return draft && typeof draft.code === "string" ? draft : null;
  } catch {
    return null;
  }
}

export function saveDraft({ code, language, analysis = null }) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ code, language, analysis, updatedAt: Date.now() }));
  } catch {
    // Storage full or disabled: drafting still works in memory.
  }
}

export function clearDraft() {
  localStorage.removeItem(DRAFT_KEY);
}

export function markPendingSave() {
  localStorage.setItem(PENDING_KEY, "1");
}

export function hasPendingSave() {
  return localStorage.getItem(PENDING_KEY) === "1";
}

export function clearPendingSave() {
  localStorage.removeItem(PENDING_KEY);
}

/** A readable default name taken from the first function or class in the code. */
export function suggestName(code) {
  const match =
    code.match(/\b(?:def|function|class)\s+([A-Za-z_]\w*)/) ||
    code.match(/\b[\w<>:,\s*&]+?\s+([A-Za-z_]\w*)\s*\([^;]*\)\s*\{/);
  const name = match?.[1];
  if (!name || name === "main") return "Untitled";
  return name.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^\w/, (c) => c.toUpperCase());
}
