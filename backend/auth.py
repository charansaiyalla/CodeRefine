"""Accounts, cookie sessions, passwords and password reset."""

import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone
from functools import wraps

from flask import g, jsonify, request
from werkzeug.security import check_password_hash, generate_password_hash

import config
from db import get_db

EMAIL_REGEX = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
# Compared against when the email is unknown, so login timing does not reveal accounts.
_DUMMY_HASH = generate_password_hash("not-a-real-password", method="pbkdf2:sha256")


def _now():
    return datetime.now(timezone.utc)


def _ts(dt):
    return dt.strftime("%Y-%m-%d %H:%M:%S")


def hash_token(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def normalize_email(email):
    return (email or "").strip().lower()


def validate_email(email):
    return bool(email and EMAIL_REGEX.match(email.strip()) and len(email) <= 254)


def validate_password(password):
    if not password or len(password) < config.PASSWORD_MIN_LENGTH:
        return f"Password must be at least {config.PASSWORD_MIN_LENGTH} characters"
    if len(password) > 256:
        return "Password is too long"
    return None


# ---------- users ----------

def public_user(user_id):
    """Shape returned to the frontend. Never includes hashes."""
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, email, name, password_hash, created_at FROM users WHERE id = ?", (user_id,)
        ).fetchone()
        if not row:
            return None
        providers = [
            r["provider"]
            for r in conn.execute("SELECT provider FROM oauth_accounts WHERE user_id = ? ORDER BY provider", (user_id,))
        ]
    return {
        "id": row["id"],
        "email": row["email"],
        "name": row["name"],
        "has_password": bool(row["password_hash"]),
        "providers": providers,
        "created_at": row["created_at"],
    }


def signup_user(email, password, name=None):
    if not validate_email(email):
        return None, "Enter a valid email address"
    err = validate_password(password)
    if err:
        return None, err

    email = normalize_email(email)
    name = (name or "").strip()[:80] or email.split("@")[0]
    with get_db() as conn:
        if conn.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
            return None, "An account with this email already exists"
        cur = conn.execute(
            "INSERT INTO users (email, password_hash, name, auth_provider) VALUES (?, ?, ?, 'local')",
            (email, generate_password_hash(password, method="pbkdf2:sha256"), name),
        )
        conn.commit()
        return cur.lastrowid, None


def login_user(email, password):
    if not email or not password:
        return None, "Email and password are required"
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, password_hash FROM users WHERE email = ?", (normalize_email(email),)
        ).fetchone()
    stored = row["password_hash"] if row and row["password_hash"] else _DUMMY_HASH
    if not check_password_hash(stored, password) or not row or not row["password_hash"]:
        return None, "Incorrect email or password"
    return row["id"], None


def update_profile(user_id, name):
    name = (name or "").strip()
    if not name:
        return "Name cannot be empty"
    if len(name) > 80:
        return "Name must be under 80 characters"
    with get_db() as conn:
        conn.execute("UPDATE users SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", (name, user_id))
        conn.commit()
    return None


def change_password(user_id, current_password, new_password, keep_token_hash=None):
    err = validate_password(new_password)
    if err:
        return err
    with get_db() as conn:
        row = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user_id,)).fetchone()
        if row["password_hash"] and not check_password_hash(row["password_hash"], current_password or ""):
            return "Current password is incorrect"
        conn.execute(
            "UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (generate_password_hash(new_password, method="pbkdf2:sha256"), user_id),
        )
        # Sign out every other device.
        conn.execute(
            "DELETE FROM auth_sessions WHERE user_id = ? AND token_hash != ?", (user_id, keep_token_hash or "")
        )
        conn.commit()
    return None


# ---------- sessions ----------

def create_session(user_id):
    token = secrets.token_urlsafe(32)
    with get_db() as conn:
        conn.execute(
            "INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
            (hash_token(token), user_id, _ts(_now() + timedelta(days=config.SESSION_DAYS))),
        )
        conn.execute("DELETE FROM auth_sessions WHERE expires_at <= ?", (_ts(_now()),))
        conn.commit()
    return token


def destroy_session(token):
    if not token:
        return
    with get_db() as conn:
        conn.execute("DELETE FROM auth_sessions WHERE token_hash = ?", (hash_token(token),))
        conn.commit()


def set_session_cookie(response, token):
    response.set_cookie(
        config.SESSION_COOKIE_NAME,
        token,
        max_age=config.SESSION_DAYS * 86400,
        httponly=True,
        secure=config.COOKIE_SECURE,
        samesite=config.COOKIE_SAMESITE,
        path="/",
    )
    return response


def clear_session_cookie(response):
    response.delete_cookie(config.SESSION_COOKIE_NAME, path="/", samesite=config.COOKIE_SAMESITE)
    return response


def get_request_token():
    """Cookie first; a Bearer header is accepted for API clients. Never a query parameter."""
    token = request.cookies.get(config.SESSION_COOKIE_NAME)
    if token:
        return token
    header = request.headers.get("Authorization", "")
    if header.startswith("Bearer "):
        return header[7:].strip() or None
    return None


def current_user_id():
    """Resolve (and memoize per request) the signed-in user id, or None."""
    if "user_id" in g:
        return g.user_id
    g.user_id = None
    token = get_request_token()
    if token:
        with get_db() as conn:
            row = conn.execute(
                "SELECT user_id FROM auth_sessions WHERE token_hash = ? AND expires_at > ?",
                (hash_token(token), _ts(_now())),
            ).fetchone()
        if row:
            g.user_id = row["user_id"]
            g.token_hash = hash_token(token)
    return g.user_id


def require_auth(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        if not current_user_id():
            return jsonify({"error": "Please sign in to continue"}), 401
        return f(*args, **kwargs)
    return wrapper


# ---------- password reset ----------

def create_password_reset(email):
    """Return (user_id, raw_token) or (None, None) if no such account. Caller must not reveal which."""
    if not validate_email(email):
        return None, None
    with get_db() as conn:
        row = conn.execute("SELECT id FROM users WHERE email = ?", (normalize_email(email),)).fetchone()
        if not row:
            return None, None
        token = secrets.token_urlsafe(32)
        # Only the newest link works.
        conn.execute("DELETE FROM password_resets WHERE user_id = ?", (row["id"],))
        conn.execute(
            "INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
            (hash_token(token), row["id"], _ts(_now() + timedelta(minutes=config.RESET_TOKEN_MINUTES))),
        )
        conn.commit()
        return row["id"], token


def reset_password(token, new_password):
    err = validate_password(new_password)
    if err:
        return None, err
    if not token:
        return None, "This reset link is invalid or has expired"
    with get_db() as conn:
        row = conn.execute(
            "SELECT user_id FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?",
            (hash_token(token), _ts(_now())),
        ).fetchone()
        if not row:
            return None, "This reset link is invalid or has expired"
        user_id = row["user_id"]
        conn.execute(
            "UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (generate_password_hash(new_password, method="pbkdf2:sha256"), user_id),
        )
        conn.execute("UPDATE password_resets SET used_at = ? WHERE token_hash = ?", (_ts(_now()), hash_token(token)))
        conn.execute("DELETE FROM auth_sessions WHERE user_id = ?", (user_id,))
        conn.commit()
    return user_id, None
