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

  // analysis
  analyze: (code, language) => request("/api/analyze", { method: "POST", body: { code, language } }),
};
