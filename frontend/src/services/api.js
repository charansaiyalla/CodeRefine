/**
 * API client. Auth is an httpOnly session cookie, so no token is ever handled in JS.
 * In development Vite proxies /api to Flask (see vite.config.js).
 */

const BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function request(path, { method = "GET", body, signal } = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      credentials: "include",
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError("Can't reach the server. Check that the backend is running.", 0);
  }
  const isJson = res.headers.get("content-type")?.includes("application/json");
  const data = isJson ? await res.json() : null;
  if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status})`, res.status);
  return data;
}

export const api = {
  // auth
  me: () => request("/api/auth/me"),
  providers: () => request("/api/auth/providers"),
  signup: (email, password, name) => request("/api/auth/signup", { method: "POST", body: { email, password, name } }),
  login: (email, password) => request("/api/auth/login", { method: "POST", body: { email, password } }),
  logout: () => request("/api/auth/logout", { method: "POST" }),
  forgotPassword: (email) => request("/api/auth/forgot-password", { method: "POST", body: { email } }),
  resetPassword: (token, password) => request("/api/auth/reset-password", { method: "POST", body: { token, password } }),
  updateProfile: (name) => request("/api/auth/profile", { method: "PATCH", body: { name } }),
  changePassword: (current_password, new_password) =>
    request("/api/auth/change-password", { method: "POST", body: { current_password, new_password } }),
  disconnectProvider: (provider) => request(`/api/auth/oauth/${provider}`, { method: "DELETE" }),
  oauthUrl: (provider, next = "/dashboard") => `${BASE}/api/auth/oauth/${provider}?next=${encodeURIComponent(next)}`,

  // projects
  listProjects: ({ search = "", sortBy = "updated_at", sortOrder = "desc" } = {}, signal) => {
    const q = new URLSearchParams({ sort_by: sortBy, sort_order: sortOrder });
    if (search) q.set("search", search);
    return request(`/api/projects?${q}`, { signal });
  },
  getProject: (id) => request(`/api/projects/${id}`),
  createProject: (data) => request("/api/projects", { method: "POST", body: data }),
  updateProject: (id, data) => request(`/api/projects/${id}`, { method: "PUT", body: data }),
  deleteProject: (id) => request(`/api/projects/${id}`, { method: "DELETE" }),

  // files
  createFile: (pid, data) => request(`/api/projects/${pid}/files`, { method: "POST", body: data }),
  updateFile: (pid, fid, data) => request(`/api/projects/${pid}/files/${fid}`, { method: "PUT", body: data }),
  deleteFile: (pid, fid) => request(`/api/projects/${pid}/files/${fid}`, { method: "DELETE" }),

  // versions, scores, sharing
  listVersions: (pid) => request(`/api/projects/${pid}/versions`),
  createVersion: (pid, label = "") => request(`/api/projects/${pid}/versions`, { method: "POST", body: { label } }),
  getVersion: (pid, vid) => request(`/api/projects/${pid}/versions/${vid}`),
  restoreVersion: (pid, vid) => request(`/api/projects/${pid}/versions/${vid}/restore`, { method: "POST" }),
  scores: (pid) => request(`/api/projects/${pid}/scores`),
  share: (pid) => request(`/api/projects/${pid}/share`, { method: "POST" }),
  unshare: (pid) => request(`/api/projects/${pid}/share`, { method: "DELETE" }),
  shared: (token) => request(`/api/share/${encodeURIComponent(token)}`),

  // run, import
  capabilities: () => request("/api/capabilities"),
  run: (language, code, stdin) => request("/api/run", { method: "POST", body: { language, code, stdin } }),
  importGithub: (url) => request("/api/import/github", { method: "POST", body: { url } }),
  importGithubFiles: (data) => request("/api/import/github/files", { method: "POST", body: data }),

  // analysis
  analyze: (code, language) => request("/api/analyze", { method: "POST", body: { code, language } }),
  analyzeStream: (body, onEvent, signal) => stream("/api/analyze/stream", body, onEvent, signal),
  chatStream: (body, onEvent, signal) => stream("/api/chat/stream", body, onEvent, signal),
};

/** POST and read a text/event-stream response, calling onEvent for each `data:` JSON message. */
async function stream(path, body, onEvent, signal) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError("Can't reach the server. Check that the backend is running.", 0);
  }
  if (!res.ok) {
    const data = res.headers.get("content-type")?.includes("application/json") ? await res.json() : null;
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      if (block.startsWith("data: ")) {
        try {
          onEvent(JSON.parse(block.slice(6)));
        } catch {
          // Ignore a malformed event.
        }
      }
    }
  }
}
