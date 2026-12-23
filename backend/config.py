"""Central configuration, read once from the environment."""

import os
import logging
import secrets

from dotenv import load_dotenv

load_dotenv()

log = logging.getLogger("coderefine")

ENV = os.environ.get("FLASK_ENV", "development").lower()
IS_PROD = ENV == "production"
DEBUG = os.environ.get("FLASK_DEBUG", "0") == "1" and not IS_PROD

_PLACEHOLDER_SECRETS = {"", "replace_with_a_secure_random_secret_key_32_chars_min", "coderefine-dev-secret-key-32chars"}
SECRET_KEY = os.environ.get("FLASK_SECRET_KEY", "").strip()
if SECRET_KEY in _PLACEHOLDER_SECRETS:
    if IS_PROD:
        raise RuntimeError("FLASK_SECRET_KEY must be set to a strong random value in production")
    SECRET_KEY = secrets.token_hex(32)
    log.warning("FLASK_SECRET_KEY not set: using a random key (sessions reset on restart)")

FRONTEND_URL = os.environ.get("FRONTEND_URL", "http://localhost:5173").rstrip("/")
# Public base URL the browser uses to reach /api (the frontend origin when proxied).
PUBLIC_API_URL = os.environ.get("PUBLIC_API_URL", FRONTEND_URL).rstrip("/")

CORS_ORIGINS = [
    o.strip()
    for o in os.environ.get(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173",
    ).split(",")
    if o.strip()
]

# Session cookie
SESSION_COOKIE_NAME = "cr_session"
SESSION_DAYS = int(os.environ.get("SESSION_DAYS", "14"))
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "1" if IS_PROD else "0") == "1"
COOKIE_SAMESITE = os.environ.get("COOKIE_SAMESITE", "Lax")
TRUST_PROXY = os.environ.get("TRUST_PROXY", "0") == "1"

# Rate limits (Flask-Limiter syntax). Read at request time so tests can override.
RATE_LIMITS = {
    "analyze_guest": os.environ.get("RATE_LIMIT_ANALYZE_GUEST", "6 per minute;40 per day"),
    "analyze_user": os.environ.get("RATE_LIMIT_ANALYZE_USER", "20 per minute;400 per day"),
    "auth": os.environ.get("RATE_LIMIT_AUTH", "10 per minute"),
    "password_reset": os.environ.get("RATE_LIMIT_PASSWORD_RESET", "5 per hour"),
    "chat_guest": os.environ.get("RATE_LIMIT_CHAT_GUEST", "8 per minute;60 per day"),
    "chat_user": os.environ.get("RATE_LIMIT_CHAT_USER", "20 per minute;500 per day"),
    "run_guest": os.environ.get("RATE_LIMIT_RUN_GUEST", "10 per minute"),
    "run_user": os.environ.get("RATE_LIMIT_RUN_USER", "30 per minute"),
    "import": os.environ.get("RATE_LIMIT_IMPORT", "10 per minute"),
}
RATELIMIT_STORAGE_URI = os.environ.get("RATELIMIT_STORAGE_URI", "memory://")

PASSWORD_MIN_LENGTH = 8
RESET_TOKEN_MINUTES = 30
MAX_CODE_LINES = 1000

# Email (password reset). If SMTP_HOST is empty, emails are written to the server log.
SMTP_HOST = os.environ.get("SMTP_HOST", "")
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USER = os.environ.get("SMTP_USER", "")
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")
SMTP_FROM = os.environ.get("SMTP_FROM", SMTP_USER or "no-reply@coderefine.local")
