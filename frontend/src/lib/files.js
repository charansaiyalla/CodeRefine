import { LANGUAGES, detectLanguage } from "./languages";

const EXT = { python: "py", javascript: "js", typescript: "ts", java: "java", cpp: "cpp", c: "c", html: "html", css: "css", sql: "sql" };

export const MAX_FILES = 50;
export const RUNNABLE = new Set(["python", "javascript", "typescript", "java", "c", "cpp"]);

export function defaultPath(language) {
  return language === "java" ? "Main.java" : `main.${EXT[language] || "txt"}`;
}

export function extFor(language) {
  return EXT[language] || "txt";
}

export function languageForPath(path, fallback = "python") {
  return detectLanguage(path) || fallback;
}

export function basename(path) {
  return path.split("/").pop();
}

/** Same rules as the server: letters, digits, space, - _ . and / separators; no "..". */
export function validatePath(path, existing = [], self = null) {
  const clean = path.trim().replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
  if (!clean) return { error: "Enter a file name" };
  if (clean.length > 200 || !/^[\w\-. ]+(\/[\w\-. ]+)*$/.test(clean)) {
    return { error: "Use letters, numbers, spaces, - _ . and /" };
  }
  const parts = clean.split("/");
  if (parts.some((p) => p === "." || p === ".." || p.trim() !== p) || parts.length > 6) {
    return { error: "That path isn't allowed" };
  }
  if (existing.some((p) => p.toLowerCase() === clean.toLowerCase() && p !== self)) {
    return { error: `${clean} already exists` };
  }
  return { path: clean };
}

/** A unique "untitled-2.py" style path. */
export function uniquePath(base, existing) {
  const lower = new Set(existing.map((p) => p.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : "";
  for (let i = 2; ; i++) {
    const candidate = `${stem}-${i}${ext}`;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
}

/** Flat paths -> nested tree [{name, path, children?}] with folders first. */
export function buildTree(paths) {
  const root = { children: new Map() };
  for (const path of paths) {
    const parts = path.split("/");
    let node = root;
    parts.forEach((part, i) => {
      const key = parts.slice(0, i + 1).join("/");
      if (!node.children.has(part)) {
        node.children.set(part, i === parts.length - 1 ? { name: part, path: key } : { name: part, path: key, children: new Map() });
      }
      node = node.children.get(part);
    });
  }
  const toArray = (map) =>
    [...map.values()]
      .map((n) => (n.children ? { ...n, children: toArray(n.children) } : n))
      .sort((a, b) => (!!b.children - !!a.children) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  return toArray(root.children);
}

export const ACCEPT_ATTR = LANGUAGES.flatMap((l) => l.ext).join(",");
