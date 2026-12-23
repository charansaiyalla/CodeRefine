"""Google and GitHub sign-in (authorization code flow with a state check)."""

import os
from urllib.parse import urlencode

import requests

import config
from db import get_db

PROVIDERS = {
    "google": {
        "authorize_url": "https://accounts.google.com/o/oauth2/v2/auth",
        "token_url": "https://oauth2.googleapis.com/token",
        "scope": "openid email profile",
    },
    "github": {
        "authorize_url": "https://github.com/login/oauth/authorize",
        "token_url": "https://github.com/login/oauth/access_token",
        "scope": "read:user user:email",
    },
}


class OAuthError(Exception):
    """Carries a short code the frontend turns into a message."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


def _creds(provider):
    prefix = provider.upper()
    return os.environ.get(f"{prefix}_CLIENT_ID", "").strip(), os.environ.get(f"{prefix}_CLIENT_SECRET", "").strip()


def enabled_providers():
    return {p: all(_creds(p)) for p in PROVIDERS}


def redirect_uri(provider):
    override = os.environ.get(f"{provider.upper()}_REDIRECT_URI", "").strip()
    return override or f"{config.PUBLIC_API_URL}/api/auth/oauth/{provider}/callback"


def authorize_url(provider, state):
    client_id, _ = _creds(provider)
    params = {
        "client_id": client_id,
        "redirect_uri": redirect_uri(provider),
        "scope": PROVIDERS[provider]["scope"],
        "state": state,
    }
    if provider == "google":
        params.update(response_type="code", prompt="select_account")
    else:
        params.update(allow_signup="true")
    return f"{PROVIDERS[provider]['authorize_url']}?{urlencode(params)}"


def _exchange_code(provider, code):
    client_id, client_secret = _creds(provider)
    res = requests.post(
        PROVIDERS[provider]["token_url"],
        data={
            "client_id": client_id,
            "client_secret": client_secret,
            "code": code,
            "redirect_uri": redirect_uri(provider),
            "grant_type": "authorization_code",
        },
        headers={"Accept": "application/json"},
        timeout=10,
    )
    token = (res.json() or {}).get("access_token")
    if not token:
        raise OAuthError("token_exchange_failed")
    return token


def fetch_identity(provider, code):
    """Return {provider_user_id, email, email_verified, name}."""
    token = _exchange_code(provider, code)
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}

    if provider == "google":
        info = requests.get("https://openidconnect.googleapis.com/v1/userinfo", headers=headers, timeout=10).json()
        if not info.get("sub"):
            raise OAuthError("profile_failed")
        return {
            "provider_user_id": str(info["sub"]),
            "email": (info.get("email") or "").lower() or None,
            "email_verified": bool(info.get("email_verified")),
            "name": info.get("name"),
        }

    info = requests.get("https://api.github.com/user", headers=headers, timeout=10).json()
    if not info.get("id"):
        raise OAuthError("profile_failed")
    email, verified = None, False
    emails = requests.get("https://api.github.com/user/emails", headers=headers, timeout=10).json()
    if isinstance(emails, list):
        primary = next((e for e in emails if e.get("primary") and e.get("verified")), None)
        if primary:
            email, verified = primary["email"].lower(), True
    return {
        "provider_user_id": str(info["id"]),
        "email": email,
        "email_verified": verified,
        "name": info.get("name") or info.get("login"),
        "login": info.get("login"),
    }


def resolve_user(provider, identity, signed_in_user_id=None):
    """
    Map a provider identity to a local user id.

    1. Identity already linked -> that user.
    2. Someone is signed in -> link to them (connect from settings).
    3. Verified email matches an existing account -> link to it.
    4. Unverified email matches an existing account -> refuse (prevents takeover).
    5. Otherwise -> new account.
    """
    pid = identity["provider_user_id"]
    email = identity.get("email")
    with get_db() as conn:
        linked = conn.execute(
            "SELECT user_id FROM oauth_accounts WHERE provider = ? AND provider_user_id = ?", (provider, pid)
        ).fetchone()
        if linked:
            if signed_in_user_id and linked["user_id"] != signed_in_user_id:
                raise OAuthError("already_linked")
            return linked["user_id"]

        def link(user_id):
            existing = conn.execute(
                "SELECT 1 FROM oauth_accounts WHERE user_id = ? AND provider = ?", (user_id, provider)
            ).fetchone()
            if existing:
                raise OAuthError("provider_already_connected")
            conn.execute(
                "INSERT INTO oauth_accounts (user_id, provider, provider_user_id, email) VALUES (?, ?, ?, ?)",
                (user_id, provider, pid, email),
            )
            conn.commit()
            return user_id

        if signed_in_user_id:
            return link(signed_in_user_id)

        if email:
            user = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
            if user:
                if not identity.get("email_verified"):
                    raise OAuthError("email_in_use")
                return link(user["id"])

        if not email:
            if provider != "github" or not identity.get("login"):
                raise OAuthError("no_email")
            email = f"{identity['login']}@users.noreply.github.com".lower()
            if conn.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
                raise OAuthError("email_in_use")

        name = (identity.get("name") or email.split("@")[0])[:80]
        cur = conn.execute(
            "INSERT INTO users (email, name, auth_provider) VALUES (?, ?, ?)", (email, name, provider)
        )
        return link(cur.lastrowid)


def unlink(user_id, provider):
    with get_db() as conn:
        user = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user_id,)).fetchone()
        others = conn.execute(
            "SELECT COUNT(*) AS n FROM oauth_accounts WHERE user_id = ? AND provider != ?", (user_id, provider)
        ).fetchone()["n"]
        if not user["password_hash"] and others == 0:
            return "Set a password first so you can still sign in"
        cur = conn.execute("DELETE FROM oauth_accounts WHERE user_id = ? AND provider = ?", (user_id, provider))
        conn.commit()
        return None if cur.rowcount else "That account is not connected"
