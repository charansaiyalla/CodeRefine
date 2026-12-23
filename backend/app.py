"""CodeRefine API."""

import logging
import secrets
from urllib.parse import urlparse

from flask import Flask, g, jsonify, redirect, request, session
from flask_cors import CORS
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from werkzeug.middleware.proxy_fix import ProxyFix

import config
import mailer
import oauth
from ai_service import analyze
from auth import (
    change_password,
    clear_session_cookie,
    create_password_reset,
    create_session,
    current_user_id,
    destroy_session,
    get_request_token,
    login_user,
    public_user,
    require_auth,
    reset_password,
    set_session_cookie,
    signup_user,
    update_profile,
)
from db import init_db
from projects import (
    SUPPORTED_LANGUAGES,
    create_user_project,
    delete_user_project,
    get_user_project,
    list_user_projects,
    update_user_project,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

app = Flask(__name__)
app.config.update(
    SECRET_KEY=config.SECRET_KEY,
    MAX_CONTENT_LENGTH=2 * 1024 * 1024,
    SESSION_COOKIE_NAME="cr_flow",  # short-lived OAuth state only
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SECURE=config.COOKIE_SECURE,
    SESSION_COOKIE_SAMESITE="Lax",
)
if config.TRUST_PROXY:
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

CORS(app, origins=config.CORS_ORIGINS, supports_credentials=True,
     allow_headers=["Content-Type", "Authorization"], methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])


def rate_limit_key():
    uid = current_user_id()
    return f"user:{uid}" if uid else f"ip:{get_remote_address()}"


limiter = Limiter(rate_limit_key, app=app, storage_uri=config.RATELIMIT_STORAGE_URI, headers_enabled=True)


def analyze_limit():
    return config.RATE_LIMITS["analyze_user" if current_user_id() else "analyze_guest"]


init_db()


# ---------- request guards ----------

@app.before_request
def check_origin():
    """Cookie auth + SameSite=Lax covers most CSRF; also reject unsafe requests from unknown origins."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return None
    origin = request.headers.get("Origin")
    if origin and origin not in config.CORS_ORIGINS and urlparse(origin).netloc != request.host:
        return jsonify({"error": "Request origin not allowed"}), 403
    return None


def body():
    return request.get_json(silent=True) or {}


def signed_in_response(user_id, status=200):
    resp = jsonify({"user": public_user(user_id)})
    resp.status_code = status
    return set_session_cookie(resp, create_session(user_id))


# ---------- system ----------

@app.get("/api/health")
@app.get("/ping")
def health():
    return jsonify({"status": "ok", "service": "CodeRefine Backend API", "version": "3.0.0"})


# ---------- auth ----------

@app.get("/api/auth/providers")
def auth_providers():
    return jsonify(oauth.enabled_providers())


@app.get("/api/auth/me")
def auth_me():
    uid = current_user_id()
    return jsonify({"user": public_user(uid) if uid else None})


@app.post("/api/auth/signup")
@limiter.limit(lambda: config.RATE_LIMITS["auth"], key_func=get_remote_address)
def auth_signup():
    data = body()
    user_id, err = signup_user(data.get("email"), data.get("password"), data.get("name"))
    if err:
        return jsonify({"error": err}), 409 if "already exists" in err else 400
    return signed_in_response(user_id, 201)


@app.post("/api/auth/login")
@limiter.limit(lambda: config.RATE_LIMITS["auth"], key_func=get_remote_address)
def auth_login():
    data = body()
    user_id, err = login_user(data.get("email"), data.get("password"))
    if err:
        return jsonify({"error": err}), 401
    return signed_in_response(user_id)


@app.post("/api/auth/logout")
def auth_logout():
    destroy_session(get_request_token())
    return clear_session_cookie(jsonify({"ok": True}))


@app.post("/api/auth/forgot-password")
@limiter.limit(lambda: config.RATE_LIMITS["password_reset"], key_func=get_remote_address)
def auth_forgot_password():
    email = body().get("email")
    user_id, token = create_password_reset(email)
    if user_id:
        mailer.send_password_reset(email.strip().lower(), token)
    # Same answer either way, so the endpoint cannot be used to find accounts.
    return jsonify({"ok": True})


@app.post("/api/auth/reset-password")
@limiter.limit(lambda: config.RATE_LIMITS["password_reset"], key_func=get_remote_address)
def auth_reset_password():
    data = body()
    user_id, err = reset_password(data.get("token"), data.get("password"))
    if err:
        return jsonify({"error": err}), 400
    return signed_in_response(user_id)


@app.patch("/api/auth/profile")
@require_auth
def auth_update_profile():
    err = update_profile(g.user_id, body().get("name"))
    if err:
        return jsonify({"error": err}), 400
    return jsonify({"user": public_user(g.user_id)})


@app.post("/api/auth/change-password")
@require_auth
@limiter.limit(lambda: config.RATE_LIMITS["auth"])
def auth_change_password():
    data = body()
    err = change_password(g.user_id, data.get("current_password"), data.get("new_password"), g.get("token_hash"))
    if err:
        return jsonify({"error": err}), 400
    return jsonify({"user": public_user(g.user_id)})


# ---------- OAuth ----------

def _safe_next(value):
    """Only allow same-site relative paths, so the redirect can't be pointed elsewhere."""
    if not value or not value.startswith("/") or value.startswith("//") or "\\" in value:
        return "/dashboard"
    return value


def _oauth_fail(code):
    return redirect(f"{config.FRONTEND_URL}/login?error={code}")


@app.get("/api/auth/oauth/<provider>")
def oauth_start(provider):
    if provider not in oauth.PROVIDERS:
        return jsonify({"error": "Unknown provider"}), 404
    if not oauth.enabled_providers()[provider]:
        return _oauth_fail("provider_disabled")
    state = secrets.token_urlsafe(24)
    session["oauth"] = {"state": state, "provider": provider, "next": _safe_next(request.args.get("next"))}
    return redirect(oauth.authorize_url(provider, state))


@app.get("/api/auth/oauth/<provider>/callback")
def oauth_callback(provider):
    flow = session.pop("oauth", None)
    if provider not in oauth.PROVIDERS:
        return jsonify({"error": "Unknown provider"}), 404
    if request.args.get("error"):
        return _oauth_fail("cancelled")
    state = request.args.get("state", "")
    if not flow or flow.get("provider") != provider or not secrets.compare_digest(flow.get("state", ""), state):
        return _oauth_fail("invalid_state")
    code = request.args.get("code")
    if not code:
        return _oauth_fail("missing_code")

    try:
        identity = oauth.fetch_identity(provider, code)
        user_id = oauth.resolve_user(provider, identity, signed_in_user_id=current_user_id())
    except oauth.OAuthError as exc:
        return _oauth_fail(exc.code)
    except Exception:
        config.log.exception("OAuth callback failed for %s", provider)
        return _oauth_fail("oauth_failed")

    resp = redirect(f"{config.FRONTEND_URL}{flow['next']}")
    if current_user_id() != user_id:
        set_session_cookie(resp, create_session(user_id))
    return resp


@app.delete("/api/auth/oauth/<provider>")
@require_auth
def oauth_disconnect(provider):
    err = oauth.unlink(g.user_id, provider)
    if err:
        return jsonify({"error": err}), 400
    return jsonify({"user": public_user(g.user_id)})


# ---------- projects ----------

@app.get("/api/projects")
@require_auth
def get_projects():
    return jsonify(list_user_projects(
        g.user_id,
        search_query=request.args.get("search"),
        sort_by=request.args.get("sort_by", "updated_at"),
        sort_order=request.args.get("sort_order", "desc"),
    ))


@app.post("/api/projects")
@require_auth
def create_project():
    project, err = create_user_project(g.user_id, body())
    if err:
        return jsonify({"error": err}), 400
    return jsonify(project), 201


@app.get("/api/projects/<int:project_id>")
@require_auth
def get_project(project_id):
    project = get_user_project(g.user_id, project_id)
    if not project:
        return jsonify({"error": "Project not found"}), 404
    return jsonify(project)


@app.put("/api/projects/<int:project_id>")
@require_auth
def update_project(project_id):
    project, err = update_user_project(g.user_id, project_id, body())
    if err:
        return jsonify({"error": err}), 404 if "not found" in err.lower() else 400
    return jsonify(project)


@app.delete("/api/projects/<int:project_id>")
@require_auth
def delete_project(project_id):
    if not delete_user_project(g.user_id, project_id):
        return jsonify({"error": "Project not found"}), 404
    return jsonify({"ok": True})


# ---------- analysis ----------

def validated_code():
    data = body()
    code = data.get("code")
    if not isinstance(code, str) or not code.strip():
        return None, None, "Code cannot be empty"
    lines = code.count("\n") + 1
    if lines > config.MAX_CODE_LINES:
        return None, None, f"Code is limited to {config.MAX_CODE_LINES} lines (this has {lines})"
    language = str(data.get("language") or "cpp").strip().lower()
    if language not in SUPPORTED_LANGUAGES:
        return None, None, "Unsupported language"
    return code, language, None


@app.post("/api/analyze")
@limiter.limit(analyze_limit)
def analyze_route():
    code, language, err = validated_code()
    if err:
        return jsonify({"error": err}), 400
    return jsonify(analyze(code, language))


@app.post("/api/refine")
@limiter.limit(analyze_limit)
def refine_route():
    """Kept for API clients; the optimization now comes from the same single analysis call."""
    code, language, err = validated_code()
    if err:
        return jsonify({"error": err}), 400
    result = analyze(code, language)
    opt = result["optimization"]
    return jsonify({
        "optimized_code": result["optimized_code"] or code,
        "explanation": opt["explanation"] or result.get("notice") or "",
        "improvements": opt["improvements"],
        "complexity_comparison": opt["complexity_comparison"],
        "is_ai_generated": result["is_ai_generated"],
    })


# ---------- errors ----------

@app.errorhandler(404)
def not_found(_e):
    return jsonify({"error": "Not found"}), 404


@app.errorhandler(405)
def method_not_allowed(_e):
    return jsonify({"error": "Method not allowed"}), 405


@app.errorhandler(413)
def too_large(_e):
    return jsonify({"error": "Request too large (max 2 MB)"}), 413


@app.errorhandler(429)
def too_many(e):
    return jsonify({"error": "Too many requests. Please wait a moment and try again.", "limit": str(e.description)}), 429


@app.errorhandler(500)
def server_error(_e):
    return jsonify({"error": "Something went wrong on our side"}), 500


if __name__ == "__main__":
    import os
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", 5000)), debug=config.DEBUG)
