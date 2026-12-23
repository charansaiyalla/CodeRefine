"""
CodeRefine API tests.

Run from backend/:  python -m unittest discover -s tests -v
"""

import os
import sys
import unittest
from unittest import mock
from urllib.parse import parse_qs, urlparse

# Isolated settings, applied before the app reads its environment.
os.environ.update({
    "DATABASE_PATH": "database/test_suite.db",
    "GEMINI_API_KEY": "",
    "GOOGLE_CLIENT_ID": "", "GOOGLE_CLIENT_SECRET": "",
    "GITHUB_CLIENT_ID": "", "GITHUB_CLIENT_SECRET": "",
    "SMTP_HOST": "",
    "RATE_LIMIT_ANALYZE_GUEST": "1000 per minute",
    "RATE_LIMIT_ANALYZE_USER": "1000 per minute",
    "RATE_LIMIT_AUTH": "1000 per minute",
    "RATE_LIMIT_PASSWORD_RESET": "1000 per minute",
})
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import ai_service  # noqa: E402
import config  # noqa: E402
import mailer  # noqa: E402
from app import app, limiter  # noqa: E402
from db import get_db  # noqa: E402

PASSWORD = "correct-horse-1"


class BaseCase(unittest.TestCase):
    def setUp(self):
        app.config["TESTING"] = True
        self.client = app.test_client()
        limiter.reset()
        ai_service.clear_cache()
        mailer.outbox.clear()
        with get_db() as conn:
            for table in ("auth_sessions", "password_resets", "oauth_accounts", "projects", "users"):
                conn.execute(f"DELETE FROM {table}")
            conn.commit()

    def signup(self, client=None, email="dev@example.com", password=PASSWORD, name="Dev"):
        client = client or self.client
        return client.post("/api/auth/signup", json={"email": email, "password": password, "name": name})

    def analyze(self, code, language="python", client=None):
        return (client or self.client).post("/api/analyze", json={"code": code, "language": language})


class AuthTests(BaseCase):
    def test_health(self):
        self.assertEqual(self.client.get("/api/health").get_json()["status"], "ok")

    def test_signup_sets_httponly_cookie_and_returns_no_token(self):
        res = self.signup()
        self.assertEqual(res.status_code, 201)
        data = res.get_json()
        self.assertNotIn("token", data)
        self.assertEqual(data["user"]["email"], "dev@example.com")
        self.assertTrue(data["user"]["has_password"])
        cookie = res.headers.get("Set-Cookie")
        self.assertIn("cr_session=", cookie)
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Lax", cookie)
        self.assertEqual(self.client.get("/api/auth/me").get_json()["user"]["email"], "dev@example.com")

    def test_session_tokens_are_stored_hashed(self):
        self.signup()
        raw = self.client.get_cookie("cr_session").value
        with get_db() as conn:
            stored = [r["token_hash"] for r in conn.execute("SELECT token_hash FROM auth_sessions")]
        self.assertNotIn(raw, stored)
        self.assertEqual(len(stored), 1)

    def test_signup_validation(self):
        self.assertEqual(self.signup(email="nope").status_code, 400)
        self.assertEqual(self.signup(password="short").status_code, 400)
        self.signup()
        res = self.signup(client=app.test_client(), email="DEV@example.com")
        self.assertEqual(res.status_code, 409)

    def test_login_logout(self):
        self.signup()
        self.client.post("/api/auth/logout")
        self.assertIsNone(self.client.get("/api/auth/me").get_json()["user"])
        bad = self.client.post("/api/auth/login", json={"email": "dev@example.com", "password": "wrong-pass"})
        self.assertEqual(bad.status_code, 401)
        self.assertEqual(bad.get_json()["error"], "Incorrect email or password")
        unknown = self.client.post("/api/auth/login", json={"email": "who@example.com", "password": "wrong-pass"})
        self.assertEqual(unknown.get_json()["error"], "Incorrect email or password")
        ok = self.client.post("/api/auth/login", json={"email": "dev@example.com", "password": PASSWORD})
        self.assertEqual(ok.status_code, 200)
        self.assertIsNotNone(self.client.get("/api/auth/me").get_json()["user"])

    def test_logout_invalidates_session_server_side(self):
        self.signup()
        raw = self.client.get_cookie("cr_session").value
        self.client.post("/api/auth/logout")
        other = app.test_client()
        other.set_cookie("cr_session", raw)
        self.assertIsNone(other.get("/api/auth/me").get_json()["user"])

    def test_token_in_query_string_is_ignored(self):
        self.signup()
        raw = self.client.get_cookie("cr_session").value
        anon = app.test_client()
        self.assertEqual(anon.get(f"/api/projects?token={raw}").status_code, 401)

    def test_profile_and_change_password(self):
        self.signup()
        res = self.client.patch("/api/auth/profile", json={"name": "New Name"})
        self.assertEqual(res.get_json()["user"]["name"], "New Name")
        self.assertEqual(self.client.patch("/api/auth/profile", json={"name": " "}).status_code, 400)

        other_device = app.test_client()
        other_device.post("/api/auth/login", json={"email": "dev@example.com", "password": PASSWORD})

        wrong = self.client.post("/api/auth/change-password",
                                 json={"current_password": "nope-nope", "new_password": "another-pass-1"})
        self.assertEqual(wrong.status_code, 400)
        ok = self.client.post("/api/auth/change-password",
                              json={"current_password": PASSWORD, "new_password": "another-pass-1"})
        self.assertEqual(ok.status_code, 200)
        # This device stays signed in; the other one is signed out.
        self.assertIsNotNone(self.client.get("/api/auth/me").get_json()["user"])
        self.assertIsNone(other_device.get("/api/auth/me").get_json()["user"])

    def test_cross_origin_post_rejected(self):
        res = self.client.post("/api/auth/login", json={}, headers={"Origin": "https://evil.example"})
        self.assertEqual(res.status_code, 403)
        ok = self.client.post("/api/auth/login", json={}, headers={"Origin": "http://localhost:5173"})
        self.assertEqual(ok.status_code, 401)


class PasswordResetTests(BaseCase):
    def test_unknown_email_gets_same_answer_and_no_email(self):
        res = self.client.post("/api/auth/forgot-password", json={"email": "ghost@example.com"})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(mailer.outbox, [])

    def _reset_token(self):
        self.client.post("/api/auth/forgot-password", json={"email": "dev@example.com"})
        self.assertEqual(len(mailer.outbox), 1)
        link = next(w for w in mailer.outbox[0]["body"].split() if "reset-password?token=" in w)
        self.assertTrue(link.startswith(config.FRONTEND_URL))
        return parse_qs(urlparse(link).query)["token"][0]

    def test_full_reset_flow(self):
        self.signup()
        old_device = self.client
        token = self._reset_token()

        fresh = app.test_client()
        self.assertEqual(fresh.post("/api/auth/reset-password",
                                    json={"token": token, "password": "short"}).status_code, 400)
        res = fresh.post("/api/auth/reset-password", json={"token": token, "password": "brand-new-pass"})
        self.assertEqual(res.status_code, 200)
        self.assertIsNotNone(fresh.get("/api/auth/me").get_json()["user"])

        # Existing sessions are revoked, the link is single-use, the old password is gone.
        self.assertIsNone(old_device.get("/api/auth/me").get_json()["user"])
        again = app.test_client().post("/api/auth/reset-password", json={"token": token, "password": "x-another-1"})
        self.assertEqual(again.status_code, 400)
        old = app.test_client().post("/api/auth/login", json={"email": "dev@example.com", "password": PASSWORD})
        self.assertEqual(old.status_code, 401)

    def test_only_newest_link_works(self):
        self.signup()
        first = self._reset_token()
        mailer.outbox.clear()
        second = self._reset_token()
        self.assertEqual(self.client.post("/api/auth/reset-password",
                                          json={"token": first, "password": "brand-new-pass"}).status_code, 400)
        self.assertEqual(self.client.post("/api/auth/reset-password",
                                          json={"token": second, "password": "brand-new-pass"}).status_code, 200)

    def test_expired_link_rejected(self):
        self.signup()
        token = self._reset_token()
        with get_db() as conn:
            conn.execute("UPDATE password_resets SET expires_at = '2000-01-01 00:00:00'")
            conn.commit()
        res = self.client.post("/api/auth/reset-password", json={"token": token, "password": "brand-new-pass"})
        self.assertEqual(res.status_code, 400)


class OAuthTests(BaseCase):
    ENV = {"GOOGLE_CLIENT_ID": "gid", "GOOGLE_CLIENT_SECRET": "gsecret",
           "GITHUB_CLIENT_ID": "hid", "GITHUB_CLIENT_SECRET": "hsecret"}

    def setUp(self):
        super().setUp()
        patcher = mock.patch.dict(os.environ, self.ENV)
        patcher.start()
        self.addCleanup(patcher.stop)

    def start(self, provider="google", next_path="/editor"):
        res = self.client.get(f"/api/auth/oauth/{provider}?next={next_path}")
        self.assertEqual(res.status_code, 302)
        return parse_qs(urlparse(res.headers["Location"]).query)

    def callback(self, identity, state, provider="google"):
        with mock.patch("oauth.fetch_identity", return_value=identity):
            return self.client.get(f"/api/auth/oauth/{provider}/callback?code=abc&state={state}")

    def google_identity(self, email="g@example.com", verified=True, sub="g-1"):
        return {"provider_user_id": sub, "email": email, "email_verified": verified, "name": "G User"}

    def test_providers_endpoint(self):
        self.assertEqual(self.client.get("/api/auth/providers").get_json(), {"google": True, "github": True})
        with mock.patch.dict(os.environ, {"GITHUB_CLIENT_ID": ""}):
            self.assertFalse(self.client.get("/api/auth/providers").get_json()["github"])

    def test_authorize_url_has_state_and_redirect(self):
        q = self.start()
        self.assertEqual(q["client_id"], ["gid"])
        self.assertTrue(q["state"][0])
        self.assertEqual(q["redirect_uri"], [f"{config.PUBLIC_API_URL}/api/auth/oauth/google/callback"])

    def test_state_mismatch_rejected(self):
        self.start()
        res = self.callback(self.google_identity(), "forged")
        self.assertIn("/login?error=invalid_state", res.headers["Location"])
        self.assertIsNone(self.client.get_cookie("cr_session"))

    def test_callback_without_started_flow_rejected(self):
        res = self.callback(self.google_identity(), "anything")
        self.assertIn("error=invalid_state", res.headers["Location"])

    def test_new_user_signed_in_and_redirected_without_token_in_url(self):
        q = self.start(next_path="/editor")
        res = self.callback(self.google_identity(), q["state"][0])
        self.assertEqual(res.headers["Location"], f"{config.FRONTEND_URL}/editor")
        self.assertNotIn("token", res.headers["Location"])
        user = self.client.get("/api/auth/me").get_json()["user"]
        self.assertEqual(user["email"], "g@example.com")
        self.assertEqual(user["providers"], ["google"])
        self.assertFalse(user["has_password"])

    def test_state_is_single_use(self):
        q = self.start()
        self.callback(self.google_identity(), q["state"][0])
        res = self.callback(self.google_identity(), q["state"][0])
        self.assertIn("error=invalid_state", res.headers["Location"])

    def test_open_redirect_blocked(self):
        q = self.start(next_path="//evil.example")
        res = self.callback(self.google_identity(), q["state"][0])
        self.assertEqual(res.headers["Location"], f"{config.FRONTEND_URL}/dashboard")

    def test_verified_email_links_existing_account_and_keeps_password(self):
        self.signup(email="g@example.com")
        self.client.post("/api/auth/logout")
        q = self.start()
        self.callback(self.google_identity(), q["state"][0])
        user = self.client.get("/api/auth/me").get_json()["user"]
        self.assertEqual(user["providers"], ["google"])
        self.assertTrue(user["has_password"])
        login = app.test_client().post("/api/auth/login", json={"email": "g@example.com", "password": PASSWORD})
        self.assertEqual(login.status_code, 200)

    def test_unverified_email_cannot_take_over_account(self):
        self.signup(email="g@example.com")
        self.client.post("/api/auth/logout")
        q = self.start()
        res = self.callback(self.google_identity(verified=False), q["state"][0])
        self.assertIn("error=email_in_use", res.headers["Location"])
        self.assertIsNone(self.client.get("/api/auth/me").get_json()["user"])

    def test_returning_user_matched_by_provider_id_even_if_email_changed(self):
        q = self.start()
        self.callback(self.google_identity(), q["state"][0])
        first_id = self.client.get("/api/auth/me").get_json()["user"]["id"]
        self.client.post("/api/auth/logout")
        q = self.start()
        self.callback(self.google_identity(email="renamed@example.com"), q["state"][0])
        self.assertEqual(self.client.get("/api/auth/me").get_json()["user"]["id"], first_id)

    def test_connect_github_while_signed_in_then_disconnect(self):
        self.signup()
        q = self.start(provider="github", next_path="/dashboard")
        identity = {"provider_user_id": "77", "email": None, "email_verified": False, "name": "octo", "login": "octo"}
        self.callback(identity, q["state"][0], provider="github")
        user = self.client.get("/api/auth/me").get_json()["user"]
        self.assertEqual(user["email"], "dev@example.com")
        self.assertEqual(user["providers"], ["github"])
        res = self.client.delete("/api/auth/oauth/github")
        self.assertEqual(res.get_json()["user"]["providers"], [])

    def test_cannot_remove_last_sign_in_method(self):
        q = self.start()
        self.callback(self.google_identity(), q["state"][0])
        res = self.client.delete("/api/auth/oauth/google")
        self.assertEqual(res.status_code, 400)

    def test_disabled_provider(self):
        with mock.patch.dict(os.environ, {"GOOGLE_CLIENT_ID": ""}):
            res = self.client.get("/api/auth/oauth/google")
        self.assertIn("error=provider_disabled", res.headers["Location"])

    def test_fetch_identity_google_parses_userinfo(self):
        import oauth
        token_res = mock.Mock(json=lambda: {"access_token": "t"})
        info_res = mock.Mock(json=lambda: {"sub": "123", "email": "A@Example.com", "email_verified": True, "name": "A"})
        with mock.patch("oauth.requests.post", return_value=token_res), \
             mock.patch("oauth.requests.get", return_value=info_res):
            identity = oauth.fetch_identity("google", "code")
        self.assertEqual(identity, {"provider_user_id": "123", "email": "a@example.com",
                                    "email_verified": True, "name": "A"})

    def test_fetch_identity_github_uses_verified_primary_email(self):
        import oauth
        token_res = mock.Mock(json=lambda: {"access_token": "t"})
        user_res = mock.Mock(json=lambda: {"id": 9, "login": "octo", "name": None})
        emails_res = mock.Mock(json=lambda: [{"email": "x@ex.com", "primary": False, "verified": True},
                                             {"email": "Main@ex.com", "primary": True, "verified": True}])
        with mock.patch("oauth.requests.post", return_value=token_res), \
             mock.patch("oauth.requests.get", side_effect=[user_res, emails_res]):
            identity = oauth.fetch_identity("github", "code")
        self.assertEqual(identity["email"], "main@ex.com")
        self.assertTrue(identity["email_verified"])
        self.assertEqual(identity["name"], "octo")


class ProjectTests(BaseCase):
    def test_projects_require_sign_in(self):
        self.assertEqual(self.client.get("/api/projects").status_code, 401)
        self.assertEqual(self.client.post("/api/projects", json={"name": "x"}).status_code, 401)

    def test_crud_and_isolation(self):
        self.signup()
        res = self.client.post("/api/projects", json={"name": "Two Sum", "language": "python", "code": "a\nb\nc"})
        self.assertEqual(res.status_code, 201)
        pid = res.get_json()["id"]

        listing = self.client.get("/api/projects").get_json()
        self.assertEqual(listing["analytics"]["total_projects"], 1)
        self.assertEqual(listing["projects"][0]["line_count"], 3)
        self.assertNotIn("code", listing["projects"][0])

        project = self.client.get(f"/api/projects/{pid}").get_json()
        self.assertEqual([f["path"] for f in project["files"]], ["main.py"])
        self.assertEqual(project["files"][0]["content"], "a\nb\nc")
        upd = self.client.put(f"/api/projects/{pid}", json={"name": "Renamed"})
        self.assertEqual(upd.get_json()["name"], "Renamed")

        other = app.test_client()
        self.signup(client=other, email="other@example.com")
        self.assertEqual(other.get(f"/api/projects/{pid}").status_code, 404)
        self.assertEqual(other.put(f"/api/projects/{pid}", json={"name": "hack"}).status_code, 404)
        self.assertEqual(other.delete(f"/api/projects/{pid}").status_code, 404)

        self.assertEqual(self.client.delete(f"/api/projects/{pid}").status_code, 200)
        self.assertEqual(self.client.get(f"/api/projects/{pid}").status_code, 404)

    def test_search_and_validation(self):
        self.signup()
        self.client.post("/api/projects", json={"name": "Alpha", "language": "java"})
        self.client.post("/api/projects", json={"name": "Beta", "language": "c"})
        names = [p["name"] for p in self.client.get("/api/projects?search=alp").get_json()["projects"]]
        self.assertEqual(names, ["Alpha"])
        self.assertEqual(self.client.post("/api/projects", json={"name": ""}).status_code, 400)
        self.assertEqual(self.client.post("/api/projects", json={"name": "x" * 121}).status_code, 400)


class AnalysisTests(BaseCase):
    AI_PAYLOAD = {
        "summary": "Brute force two sum.",
        "time_complexity": "O(n^2) - nested loops",
        "space_complexity": "O(1)",
        "errors": [{"type": "logical", "severity": "low", "line": 3, "message": "No result case"}],
        "security_analysis": [],
        "suggestions": [{"title": "Use a hash map", "problem": "Quadratic", "solution": "dict lookup", "line": 2}],
        "readability_notes": [],
        "optimized_code": "def two_sum(n, t):\n    seen = {}\n",
        "optimization": {"explanation": "Hash map.", "improvements": [{"category": "Performance", "change": "dict",
                                                                         "benefit": "O(n)"}],
                         "complexity_comparison": {"original_time": "O(n^2)", "optimized_time": "O(n)"}},
    }

    def test_guest_can_analyze(self):
        res = self.analyze("x = 1\n")
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertEqual(data["engine"], "basic")
        self.assertIn("quality_score", data)

    def test_input_validation(self):
        self.assertEqual(self.analyze("   ").status_code, 400)
        self.assertEqual(self.analyze("x\n" * 1001).status_code, 400)
        self.assertEqual(self.analyze("x", language="cobol").status_code, 400)

    def test_ai_not_configured_gives_short_notice(self):
        data = self.analyze("x = 1\n").get_json()
        self.assertEqual(data["notice"], "AI is not configured. Showing a basic check.")
        self.assertEqual(data["notice_code"], "ai_not_configured")

    def test_invalid_key_error_is_not_leaked(self):
        raw = "400 INVALID_ARGUMENT {'error': {'message': 'API key not valid', 'reason': 'API_KEY_INVALID'}}"
        with mock.patch("ai_service._client") as client:
            client.return_value.models.generate_content.side_effect = Exception(raw)
            data = self.analyze("x = 1\n").get_json()
        self.assertEqual(data["notice"], "AI key is invalid. Showing a basic check.")
        self.assertNotIn("INVALID_ARGUMENT", str(data))

    def test_single_ai_call_serves_analysis_and_refine(self):
        code = "def two_sum(n, t):\n    for i in n:\n        for j in n:\n            pass\n"
        with mock.patch("ai_service._ai_review", return_value=self.AI_PAYLOAD) as review:
            first = self.analyze(code).get_json()
            refine = self.client.post("/api/refine", json={"code": code, "language": "python"}).get_json()
            again = self.analyze(code).get_json()
        self.assertEqual(review.call_count, 1)
        self.assertEqual(first["engine"], "ai")
        self.assertEqual(first["optimization"]["explanation"], "Hash map.")
        self.assertEqual(first["errors"][0]["line"], 3)
        self.assertEqual(refine["optimized_code"], "def two_sum(n, t):\n    seen = {}\n")
        self.assertTrue(again["cached"])

    def test_ai_line_numbers_out_of_range_dropped(self):
        payload = dict(self.AI_PAYLOAD, errors=[{"type": "syntax", "severity": "high", "line": 99, "message": "x"}])
        with mock.patch("ai_service._ai_review", return_value=payload):
            data = self.analyze("a = 1\n").get_json()
        self.assertIsNone(data["errors"][0]["line"])

    def test_bracket_error_reports_line(self):
        code = "int main() {\n    int a = 1;\n    if (a) {\n        a++;\n}\n"
        errors = self.analyze(code, "cpp").get_json()["errors"]
        self.assertEqual(len(errors), 1)
        self.assertEqual(errors[0]["line"], 1)

    def test_brackets_inside_strings_and_comments_ignored(self):
        code = 'int main() {\n    // }}} (((\n    printf("{[(");\n    /* ) */\n    return 0;\n}\n'
        self.assertEqual(self.analyze(code, "cpp").get_json()["errors"], [])
        py = 's = "(("\n# )))\nprint(s)\n'
        self.assertEqual(self.analyze(py, "python").get_json()["errors"], [])

    def test_python_nested_loops_by_indentation(self):
        code = "def f(a):\n    for i in a:\n        for j in a:\n            print(i, j)\n    return 1\n"
        self.assertTrue(self.analyze(code).get_json()["time_complexity"].startswith("O(n²)"))

    def test_python_builtin_iteration_is_not_constant(self):
        tc = self.analyze("def f(n):\n    return sum(range(n))\n").get_json()["time_complexity"]
        self.assertFalse(tc.startswith("O(1)"))

    def test_cpp_sequential_loops_are_linear(self):
        code = "void f(int n) {\n  for (int i=0;i<n;i++) {\n  }\n  for (int j=0;j<n;j++) {\n  }\n}\n"
        self.assertTrue(self.analyze(code, "cpp").get_json()["time_complexity"].startswith("O(n)"))

    def test_security_rules(self):
        data = self.analyze('#include <cstring>\nint main() {\n  char b[4];\n  strcpy(b, "hello");\n}\n', "cpp").get_json()
        self.assertEqual(data["security_analysis"][0]["line"], 4)
        py = self.analyze('import os\napi_key = "sk-123456"\nos.system(cmd)\n').get_json()
        names = {s["vulnerability"] for s in py["security_analysis"]}
        self.assertIn("Hardcoded secret", names)
        self.assertIn("Shell command execution", names)

    def test_score_breakdown_shape(self):
        data = self.analyze("x = 1\n").get_json()
        self.assertEqual(sum(p["max"] for p in data["score_breakdown"].values()), 100)
        self.assertTrue(0 <= data["quality_score"] <= 100)


class RateLimitTests(BaseCase):
    def setUp(self):
        super().setUp()
        self._saved = dict(config.RATE_LIMITS)
        config.RATE_LIMITS["analyze_guest"] = "2 per minute"
        config.RATE_LIMITS["analyze_user"] = "4 per minute"

    def tearDown(self):
        config.RATE_LIMITS.update(self._saved)

    def test_guest_limit(self):
        self.assertEqual(self.analyze("a=1").status_code, 200)
        self.assertEqual(self.analyze("a=2").status_code, 200)
        res = self.analyze("a=3")
        self.assertEqual(res.status_code, 429)
        self.assertIn("Too many requests", res.get_json()["error"])

    def test_signed_in_user_has_own_higher_limit(self):
        self.analyze("a=1")
        self.analyze("a=2")
        self.assertEqual(self.analyze("a=3").status_code, 429)
        self.signup()
        for i in range(4):
            self.assertEqual(self.analyze(f"b={i}").status_code, 200)
        self.assertEqual(self.analyze("b=9").status_code, 429)

    def test_login_attempts_limited(self):
        config.RATE_LIMITS["auth"] = "3 per minute"
        try:
            codes = [self.client.post("/api/auth/login", json={"email": "a@b.co", "password": "wrong-pass"}).status_code
                     for _ in range(4)]
        finally:
            config.RATE_LIMITS["auth"] = self._saved["auth"]
        self.assertEqual(codes, [401, 401, 401, 429])


if __name__ == "__main__":
    unittest.main()
