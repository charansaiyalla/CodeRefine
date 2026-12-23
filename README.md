# CodeRefine

Paste code, get a review. CodeRefine scores code from 0 to 100. It reports time and space complexity, flags bugs and security risks on the exact line, and suggests a cleaner rewrite that you can compare side by side before applying.

Works without an account. Sign in (email, Google or GitHub) to save projects.

## Features

- **Review**: one Gemini call returns complexity, issues, suggestions and an optimized rewrite. Results are cached per snippet.
- **Inline issues**: problems show as squiggles in the Monaco editor. Click a line badge to jump to it.
- **Diff and apply**: compare the rewrite side by side, then apply it (undo with Ctrl+Z).
- **Offline fallback**: if the AI is unavailable, a local static checker still finds bracket errors (ignoring strings and comments), nested loops and common security issues.
- **Guest mode**: drafts autosave in the browser. Choosing *Save* asks you to sign in, then turns the draft into a project automatically.
- **Projects**: autosave, inline rename, search, sort, and score history on the dashboard.
- **Accounts**: email and password, Google and GitHub OAuth, account linking, password reset by email, password change.
- **Themes**: dark and light, plus a responsive layout.
- 9 languages: Python, JavaScript, TypeScript, Java, C++, C, HTML, CSS, SQL.

## Security

- Sessions are random tokens in an **httpOnly, SameSite=Lax cookie**. Only a SHA-256 hash is stored server side. No token is ever exposed to JavaScript or put in a URL.
- OAuth uses a **`state` check**. The redirect target is restricted to same-site paths.
- **Safe account linking**: a provider identity links to an existing account only if the provider has verified the email. An unverified email can't take over an existing account.
- **Password reset** tokens are single-use, hashed, and expire after 30 minutes. Using one signs out every session.
- **Rate limits** (Flask-Limiter): analysis is limited per user or per IP (stricter for guests). Login, sign-up and password reset are limited per IP.
- Unsafe requests from unknown origins are rejected. Login timing doesn't reveal whether an email is registered.

## Stack

| | |
|---|---|
| Frontend | React 19, Vite, React Router, Monaco Editor, lucide-react, plain CSS with design tokens |
| Backend | Flask 3, Flask-Limiter, SQLite (WAL), Google Gemini (`google-genai`) |
| Tests | `unittest`: 47 API tests covering auth, OAuth, reset, projects, analysis and rate limits |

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
| POST | `/api/analyze` | guest or user |
| POST | `/api/refine` (compat; same single analysis) | guest or user |
