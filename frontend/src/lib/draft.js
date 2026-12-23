/**
 * Guest drafts live in localStorage as a small set of files. When a guest chooses "Save",
 * we flag a pending save; after they sign in, the editor turns the draft into a real project.
 */
import { SAMPLES } from "./languages";
import { defaultPath } from "./files";

const DRAFT_KEY = "cr_draft";
const PENDING_KEY = "cr_pending_save";

export function newDraft(language = "python") {
  return {
    files: [{ path: defaultPath(language), language, content: SAMPLES[language] || "", analysis: null }],
    active: defaultPath(language),
  };
}

/** Returns {files:[{path, language, content, analysis}], active} or null. Upgrades the old single-file shape. */
export function loadDraft() {
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFT_KEY));
    if (!raw) return null;
    if (Array.isArray(raw.files) && raw.files.length) {
      const files = raw.files.filter((f) => f && typeof f.path === "string" && typeof f.content === "string");
      if (!files.length) return null;
      return { files, active: files.some((f) => f.path === raw.active) ? raw.active : files[0].path };
    }
    if (typeof raw.code === "string") {
      const language = raw.language || "python";
      const path = defaultPath(language);
      return { files: [{ path, language, content: raw.code, analysis: raw.analysis || null }], active: path };
    }
  } catch {
    // Corrupt draft: start over.
  }
  return null;
}

export function saveDraft({ files, active }) {
  try {
    const slim = files.map(({ path, language, content, analysis }) => ({ path, language, content, analysis }));
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ files: slim, active, updatedAt: Date.now() }));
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
export function suggestName(code = "") {
  const match =
    code.match(/\b(?:def|function|class)\s+([A-Za-z_]\w*)/) ||
    code.match(/\b[\w<>:,\s*&]+?\s+([A-Za-z_]\w*)\s*\([^;]*\)\s*\{/);
  const name = match?.[1];
  if (!name || name === "main" || name === "Main") return "Untitled";
  return name.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^\w/, (c) => c.toUpperCase());
}
