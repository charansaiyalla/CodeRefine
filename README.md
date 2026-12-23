# CodeRefine

Paste code, get a review. CodeRefine scores code from 0 to 100. It reports time and space complexity, flags bugs and security risks on the exact line, and suggests a cleaner rewrite that you can compare side by side before applying.

Works without an account. Sign in (email, Google or GitHub) to save projects.

## Features

- **Review**: one Gemini call returns complexity, issues, suggestions and an optimized rewrite. Results stream in as they're written and are cached per snippet.
- **Ask about this code**: a streaming chat about the open file or the selected lines (right-click → *Ask CodeRefine about this*).
- **Inline issues**: problems show as squiggles in the Monaco editor. Click a line badge to jump to it.
- **Per-change review**: compare the rewrite side by side and keep or drop each change before applying it.
- **Multi-file projects**: file tree with folders, tabs, rename and delete, per-file autosave.
- **Run code**: Python, JavaScript, TypeScript, Java, C and C++ with stdin, through Piston or Judge0.
- **Version history**: Ctrl+S keeps a version. Compare any version file by file and restore it.
- **Score history**: a chart per project and a trend line on each dashboard card.
- **Share links**: a public, read-only page for a project and its analysis. Can be turned off any time.
- **GitHub import**: paste a repository, folder or file URL and pick files.
- **Export**: download a file, the whole project as a .zip, or the analysis as Markdown or PDF.
- **Command palette**: Ctrl+K for every action and file. Shortcuts: Ctrl+Enter analyze, Ctrl+Shift+Enter run, Ctrl+S save.
- **Offline fallback**: if the AI is unavailable, a local static checker still finds bracket errors (ignoring strings and comments), nested loops and common security issues.
- **Guest mode**: drafts autosave in the browser. Choosing *Save* asks you to sign in, then turns the draft into a project automatically.
- **Projects**: autosave, inline rename, search and sort.
- **Accounts**: email and password, Google and GitHub OAuth, account linking, password reset by email, password change.
- **Themes**: dark and light, plus a responsive layout.
- 9 languages: Python, JavaScript, TypeScript, Java, C++, C, HTML, CSS, SQL.

## Security

- Sessions are random tokens in an **httpOnly, SameSite=Lax cookie**. Only a SHA-256 hash is stored server side. No token is ever exposed to JavaScript or put in a URL.
- OAuth uses a **`state` check**. The redirect target is restricted to same-site paths.
- **Safe account linking**: a provider identity links to an existing account only if the provider has verified the email. An unverified email can't take over an existing account.
- **Password reset** tokens are single-use, hashed, and expire after 30 minutes. Using one signs out every session.
- **Rate limits** (Flask-Limiter): analysis, chat and running code are limited per user or per IP (stricter for guests). GitHub import is limited per IP. Login, sign-up and password reset are limited per IP.
- Code runs only in an external sandbox (Piston or Judge0). The `local` runner is for development and is refused in production.
- GitHub import only talks to `github.com` hosts; requests are rebuilt from the parsed URL, so it can't be pointed elsewhere.
- Share pages expose the project name, files, analysis and the owner's display name, never ids or emails.
- Unsafe requests from unknown origins are rejected. Login timing doesn't reveal whether an email is registered.

## Stack

| | |
|---|---|
| Frontend | React 19, Vite, React Router, Monaco Editor, lucide-react, fflate, plain CSS with design tokens |
| Backend | Flask 3, Flask-Limiter, SQLite (WAL), Google Gemini (`google-genai`) |
| Tests | `unittest`: 98 API tests covering auth, OAuth, reset, projects, files, versions, sharing, running, import, streaming and rate limits |

```
backend/
  app.py          routes, CORS, origin check, rate limits
  auth.py         users, cookie sessions, passwords, reset tokens
  oauth.py        Google / GitHub flow and account linking
  ai_service.py   Gemini review, cache, static fallback, scoring
  projects.py     project CRUD
  db.py           schema and migrations
  mailer.py       SMTP (logs the email when SMTP isn't configured)
  tests/
frontend/src/
  pages/          Landing, Login, ForgotPassword, ResetPassword, Dashboard, Settings, Editor
  components/     CodeEditor, AnalysisPanel, DiffModal, Modal, AppHeader, ...
  context/        auth, theme, toasts
  lib/            drafts, languages, formatting, Monaco theme
  styles/         theme.css (tokens), base.css, ui.css, per-page CSS
```

## Run locally

**Backend** (Python 3.11+)

```bash
cd backend
python -m venv venv
venv\Scripts\activate          # macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env           # then add GEMINI_API_KEY
python app.py                  # http://127.0.0.1:5000
```

**Frontend**

```bash
cd frontend
npm install
npm run dev                    # http://localhost:5173 (proxies /api to Flask)
```

Open http://localhost:5173. Use `localhost`, not `127.0.0.1`, so the session cookie and OAuth callbacks match.

### Google / GitHub sign-in

1. Google Cloud Console → Credentials → *OAuth client ID* (Web). Authorized redirect URI: `http://localhost:5173/api/auth/oauth/google/callback`
2. GitHub → Settings → Developer settings → *OAuth Apps*. Callback URL: `http://localhost:5173/api/auth/oauth/github/callback`
3. Put the client IDs and secrets in `backend/.env` and restart the backend. The buttons turn on automatically.

### Running code

Set `CODE_RUNNER` in `backend/.env`:

- `piston`: start Piston with `docker run -d -p 2000:2000 ghcr.io/engineer-man/piston` and install runtimes with its CLI, then set `PISTON_URL`.
- `judge0`: a self-hosted Judge0 CE (`JUDGE0_URL`) or RapidAPI (`JUDGE0_KEY`).
- `local`: development only; uses the Python, Node, gcc/g++ and Java on your machine with a time limit.

Leave it empty to hide running. `GITHUB_TOKEN` (optional) raises GitHub's rate limit for imports.

### Password reset email

Set `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM` in `backend/.env`. Without them, in development, the reset link is printed in the backend log.

## Tests

```bash
cd backend
python -m unittest discover -s tests -v
```

```bash
cd frontend
npm run lint
npm run build
```

## Deploying

Serve the frontend and `/api` from the same site (for example, a Vercel rewrite of `/api/*` to the backend) so the cookie stays first-party. In production, set:

```
FLASK_ENV=production
FLASK_SECRET_KEY=<random 64 hex chars>
FRONTEND_URL=https://your-domain
PUBLIC_API_URL=https://your-domain
CORS_ORIGINS=https://your-domain
COOKIE_SECURE=1
TRUST_PROXY=1
```

With more than one worker, point `RATELIMIT_STORAGE_URI` at Redis.

## API

| Method | Path | Auth |
|---|---|---|
| GET | `/api/health` | |
| GET | `/api/auth/me`, `/api/auth/providers` | |
| POST | `/api/auth/signup`, `/login`, `/logout` | |
| POST | `/api/auth/forgot-password`, `/reset-password` | |
| PATCH | `/api/auth/profile` | ✓ |
| POST | `/api/auth/change-password` | ✓ |
| GET | `/api/auth/oauth/{google,github}` and `/callback` | |
| DELETE | `/api/auth/oauth/{provider}` | ✓ |
| GET, POST | `/api/projects` | ✓ |
| GET, PUT, DELETE | `/api/projects/{id}` | ✓ |
| POST | `/api/projects/{id}/files` | ✓ |
| PUT, DELETE | `/api/projects/{id}/files/{file_id}` | ✓ |
| GET, POST | `/api/projects/{id}/versions` | ✓ |
| GET | `/api/projects/{id}/versions/{vid}` | ✓ |
| POST | `/api/projects/{id}/versions/{vid}/restore` | ✓ |
| GET | `/api/projects/{id}/scores` | ✓ |
| POST, DELETE | `/api/projects/{id}/share` | ✓ |
| GET | `/api/share/{token}` | public |
| GET | `/api/capabilities` | |
| POST | `/api/run` | guest or user |
| POST | `/api/import/github`, `/api/import/github/files` | guest or user |
| POST | `/api/analyze` | guest or user |
| POST | `/api/analyze/stream`, `/api/chat/stream` (Server-Sent Events) | guest or user |
| POST | `/api/refine` (compat; same single analysis) | guest or user |
