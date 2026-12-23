"""
Tests for multi-file projects, versions, score history, sharing, code running,
GitHub import, streaming analysis and chat.
"""

import json
import os
import shutil
import unittest
from unittest import mock

from test_api import PASSWORD, AnalysisTests, BaseCase  # noqa: F401  (sets up the test environment)

import config  # noqa: E402
import github_import  # noqa: E402
import runner  # noqa: E402
from app import app  # noqa: E402
from db import get_db, init_db  # noqa: E402

AI_PAYLOAD = AnalysisTests.AI_PAYLOAD


def sse_events(res):
    events = []
    for block in res.get_data(as_text=True).split("\n\n"):
        if block.startswith("data: "):
            events.append(json.loads(block[6:]))
    return events


class Chunk:
    def __init__(self, text):
        self.text = text


def fake_client(chunks):
    client = mock.MagicMock()
    client.models.generate_content_stream.return_value = iter([Chunk(c) for c in chunks])
    return client


class ProjectCase(BaseCase):
    def new_project(self, files=None, client=None):
        client = client or self.client
        files = files or [{"path": "main.py", "content": "print(1)\n"}, {"path": "lib/util.py", "content": "x = 1\n"}]
        res = client.post("/api/projects", json={"name": "Demo", "language": "python", "files": files})
        self.assertEqual(res.status_code, 201, res.get_json())
        return res.get_json()


class FileTests(ProjectCase):
    def setUp(self):
        super().setUp()
        self.signup()

    def test_create_with_files_sorted_and_languages_detected(self):
        project = self.new_project([{"path": "b.js", "content": ""}, {"path": "A.py", "content": ""}])
        self.assertEqual([(f["path"], f["language"]) for f in project["files"]],
                         [("A.py", "python"), ("b.js", "javascript")])

    def test_file_crud(self):
        p = self.new_project()
        pid = p["id"]
        res = self.client.post(f"/api/projects/{pid}/files", json={"path": "src/app.ts", "content": "let a = 1"})
        self.assertEqual(res.status_code, 201)
        fid = res.get_json()["id"]
        self.assertEqual(res.get_json()["language"], "typescript")

        dup = self.client.post(f"/api/projects/{pid}/files", json={"path": "SRC/App.ts"})
        self.assertEqual(dup.status_code, 409)

        renamed = self.client.put(f"/api/projects/{pid}/files/{fid}", json={"path": "src/app.js"}).get_json()
        self.assertEqual((renamed["path"], renamed["language"]), ("src/app.js", "javascript"))
        edited = self.client.put(f"/api/projects/{pid}/files/{fid}", json={"content": "const a = 2"}).get_json()
        self.assertEqual(edited["content"], "const a = 2")

        self.assertEqual(self.client.delete(f"/api/projects/{pid}/files/{fid}").status_code, 200)
        paths = [f["path"] for f in self.client.get(f"/api/projects/{pid}").get_json()["files"]]
        self.assertEqual(paths, ["lib/util.py", "main.py"])

    def test_cannot_delete_last_file(self):
        p = self.new_project([{"path": "only.py", "content": ""}])
        res = self.client.delete(f"/api/projects/{p['id']}/files/{p['files'][0]['id']}")
        self.assertEqual(res.status_code, 400)

    def test_path_validation(self):
        pid = self.new_project()["id"]
        for bad in ["../etc/passwd", "a/../b.py", "", "x" * 250, "bad|name.py", "a/b/c/d/e/f/g.py"]:
            res = self.client.post(f"/api/projects/{pid}/files", json={"path": bad})
            self.assertEqual(res.status_code, 400, bad)
        ok = self.client.post(f"/api/projects/{pid}/files", json={"path": "/lead/slash.py"})
        self.assertEqual(ok.get_json()["path"], "lead/slash.py")

    def test_size_limits(self):
        pid = self.new_project()["id"]
        res = self.client.post(f"/api/projects/{pid}/files", json={"path": "big.py", "content": "x" * 200_001})
        self.assertEqual(res.status_code, 400)
        many = [{"path": f"f{i}.py", "content": ""} for i in range(51)]
        self.assertEqual(self.client.post("/api/projects", json={"name": "x", "files": many}).status_code, 400)

    def test_other_users_cannot_touch_files(self):
        p = self.new_project()
        fid = p["files"][0]["id"]
        other = app.test_client()
        self.signup(client=other, email="other@example.com")
        self.assertEqual(other.put(f"/api/projects/{p['id']}/files/{fid}", json={"content": "x"}).status_code, 404)
        self.assertEqual(other.delete(f"/api/projects/{p['id']}/files/{fid}").status_code, 404)
        self.assertEqual(other.post(f"/api/projects/{p['id']}/files", json={"path": "z.py"}).status_code, 404)

    def test_listing_counts_files_and_lines(self):
        self.new_project()
        listed = self.client.get("/api/projects").get_json()["projects"][0]
        self.assertEqual(listed["file_count"], 2)
        self.assertEqual(listed["line_count"], 4)
        self.assertFalse(listed["shared"])

    def test_legacy_single_file_projects_are_migrated(self):
        uid = self.client.get("/api/auth/me").get_json()["user"]["id"]
        with get_db() as conn:
            conn.execute("INSERT INTO projects (user_id, name, language, code) VALUES (?, 'Old', 'java', 'class A {}')",
                         (uid,))
            conn.commit()
        init_db()
        project = self.client.get("/api/projects").get_json()["projects"][0]
        files = self.client.get(f"/api/projects/{project['id']}").get_json()["files"]
        self.assertEqual([(f["path"], f["content"]) for f in files], [("Main.java", "class A {}")])


class VersionTests(ProjectCase):
    def setUp(self):
        super().setUp()
        self.signup()
        self.p = self.new_project()
        self.pid = self.p["id"]
        self.fid = self.p["files"][1]["id"]  # main.py

    def test_versions_and_restore(self):
        first = self.client.post(f"/api/projects/{self.pid}/versions", json={}).get_json()
        self.assertTrue(first["created"])
        same = self.client.post(f"/api/projects/{self.pid}/versions", json={}).get_json()
        self.assertFalse(same["created"])

        self.client.put(f"/api/projects/{self.pid}/files/{self.fid}", json={"content": "print(2)\n"})
        self.client.post(f"/api/projects/{self.pid}/files", json={"path": "extra.py", "content": ""})
        self.client.post(f"/api/projects/{self.pid}/versions", json={"label": "Second"})

        versions = self.client.get(f"/api/projects/{self.pid}/versions").get_json()["versions"]
        self.assertEqual([v["label"] for v in versions], ["Second", ""])
        self.assertEqual(versions[0]["file_count"], 3)

        old = self.client.get(f"/api/projects/{self.pid}/versions/{first['id']}").get_json()
        self.assertIn({"path": "main.py", "language": "python", "content": "print(1)\n"}, old["files"])

        restored = self.client.post(f"/api/projects/{self.pid}/versions/{first['id']}/restore").get_json()
        self.assertEqual(sorted(f["path"] for f in restored["files"]), ["lib/util.py", "main.py"])
        main = next(f for f in restored["files"] if f["path"] == "main.py")
        self.assertEqual(main["content"], "print(1)\n")

        labels = [v["label"] for v in self.client.get(f"/api/projects/{self.pid}/versions").get_json()["versions"]]
        self.assertEqual(labels[0], "Before restore")

    def test_version_cap(self):
        for i in range(55):
            self.client.post(f"/api/projects/{self.pid}/versions", json={"label": f"v{i}"})
        versions = self.client.get(f"/api/projects/{self.pid}/versions").get_json()["versions"]
        self.assertEqual(len(versions), 50)
        self.assertEqual(versions[0]["label"], "v54")

    def test_versions_are_private(self):
        vid = self.client.post(f"/api/projects/{self.pid}/versions", json={}).get_json()["id"]
        other = app.test_client()
        self.signup(client=other, email="other@example.com")
        self.assertEqual(other.get(f"/api/projects/{self.pid}/versions").status_code, 404)
        self.assertEqual(other.post(f"/api/projects/{self.pid}/versions/{vid}/restore").status_code, 404)


class ScoreHistoryTests(ProjectCase):
    def test_analysis_is_recorded_for_owned_file(self):
        self.signup()
        p = self.new_project()
        fid = p["files"][1]["id"]
        for code in ("print(1)\n", "print(2)\n"):
            self.client.post("/api/analyze", json={"code": code, "language": "python",
                                                   "project_id": p["id"], "file_id": fid})
        scores = self.client.get(f"/api/projects/{p['id']}/scores").get_json()["scores"]
        self.assertEqual(len(scores), 2)
        self.assertEqual(scores[0]["path"], "main.py")
        project = self.client.get(f"/api/projects/{p['id']}").get_json()
        main = next(f for f in project["files"] if f["id"] == fid)
        self.assertEqual(main["analysis"]["quality_score"], main["quality_score"])
        self.assertEqual(project["quality_score"], main["quality_score"])
        listed = self.client.get("/api/projects").get_json()["projects"][0]
        self.assertEqual(len(listed["recent_scores"]), 2)

    def test_cannot_record_into_someone_elses_project(self):
        self.signup()
        p = self.new_project()
        other = app.test_client()
        self.signup(client=other, email="other@example.com")
        res = other.post("/api/analyze", json={"code": "x=1", "language": "python",
                                               "project_id": p["id"], "file_id": p["files"][0]["id"]})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(self.client.get(f"/api/projects/{p['id']}/scores").get_json()["scores"], [])

    def test_streaming_analysis_is_recorded(self):
        self.signup()
        p = self.new_project()
        self.client.post("/api/analyze/stream", json={"code": "y=1", "language": "python",
                                                      "project_id": p["id"], "file_id": p["files"][0]["id"]})
        self.assertEqual(len(self.client.get(f"/api/projects/{p['id']}/scores").get_json()["scores"]), 1)


class ShareTests(ProjectCase):
    def test_share_lifecycle(self):
        self.signup(name="Ada")
        p = self.new_project()
        token = self.client.post(f"/api/projects/{p['id']}/share").get_json()["token"]
        self.assertEqual(self.client.post(f"/api/projects/{p['id']}/share").get_json()["token"], token)
        self.assertEqual(self.client.get(f"/api/projects/{p['id']}").get_json()["share_token"], token)

        public = app.test_client().get(f"/api/share/{token}")
        self.assertEqual(public.status_code, 200)
        data = public.get_json()
        self.assertEqual(data["owner"], "Ada")
        self.assertEqual(len(data["files"]), 2)
        text = json.dumps(data)
        self.assertNotIn("dev@example.com", text)
        self.assertNotIn('"id"', text)

        self.client.delete(f"/api/projects/{p['id']}/share")
        self.assertEqual(app.test_client().get(f"/api/share/{token}").status_code, 404)

    def test_only_owner_can_share(self):
        self.signup()
        p = self.new_project()
        other = app.test_client()
        self.signup(client=other, email="other@example.com")
        self.assertEqual(other.post(f"/api/projects/{p['id']}/share").status_code, 404)

    def test_unknown_token(self):
        self.assertEqual(self.client.get("/api/share/nope").status_code, 404)


class RunTests(BaseCase):
    def run_code(self, code, language="python", stdin="", client=None):
        return (client or self.client).post("/api/run", json={"code": code, "language": language, "stdin": stdin})

    def test_disabled_by_default(self):
        with mock.patch.dict(os.environ, {"CODE_RUNNER": ""}):
            self.assertEqual(self.run_code("print(1)").status_code, 501)
            self.assertEqual(self.client.get("/api/capabilities").get_json()["run_languages"], [])

    def test_local_runner_never_in_production(self):
        with mock.patch.dict(os.environ, {"CODE_RUNNER": "local"}), mock.patch.object(config, "IS_PROD", True):
            self.assertEqual(runner.provider(), "")
            self.assertEqual(self.run_code("print(1)").status_code, 501)

    def test_local_python_with_stdin(self):
        with mock.patch.dict(os.environ, {"CODE_RUNNER": "local"}):
            res = self.run_code("name = input()\nprint('hi', name)", stdin="ada\n").get_json()
            self.assertEqual(res["status"], "ok")
            self.assertEqual(res["stdout"].strip(), "hi ada")
            self.assertIn("python", self.client.get("/api/capabilities").get_json()["run_languages"])

            err = self.run_code("raise ValueError('boom')").get_json()
            self.assertEqual(err["status"], "runtime_error")
            self.assertIn("boom", err["stderr"])

    def test_local_timeout(self):
        with mock.patch.dict(os.environ, {"CODE_RUNNER": "local"}), mock.patch.object(runner, "TIMEOUT_SECONDS", 1):
            res = self.run_code("while True:\n    pass\n").get_json()
        self.assertEqual(res["status"], "timeout")

    @unittest.skipUnless(shutil.which("gcc"), "gcc not installed")
    def test_local_c_compile_error_and_run(self):
        with mock.patch.dict(os.environ, {"CODE_RUNNER": "local"}):
            bad = self.run_code("int main( { return 0; }", "c").get_json()
            self.assertEqual(bad["status"], "compile_error")
            ok = self.run_code('#include <stdio.h>\nint main(){printf("%d", 6*7);return 0;}', "c").get_json()
            self.assertEqual((ok["status"], ok["stdout"]), ("ok", "42"))

    def test_validation(self):
        with mock.patch.dict(os.environ, {"CODE_RUNNER": "local"}):
            self.assertEqual(self.run_code("x", "sql").status_code, 400)
            self.assertEqual(self.run_code("   ").status_code, 400)
            self.assertEqual(self.run_code("x", stdin="y" * 70_000).status_code, 400)

    def test_piston_adapter(self):
        reply = mock.Mock(status_code=200, json=lambda: {"run": {"stdout": "4\n", "stderr": "", "code": 0}})
        with mock.patch.dict(os.environ, {"CODE_RUNNER": "piston", "PISTON_URL": "http://piston:2000"}), \
             mock.patch("runner.requests.post", return_value=reply) as post:
            res = self.run_code("print(2+2)").get_json()
        self.assertEqual((res["status"], res["stdout"]), ("ok", "4\n"))
        self.assertEqual(post.call_args.args[0], "http://piston:2000/api/v2/execute")
        self.assertEqual(post.call_args.kwargs["json"]["language"], "python")

    def test_piston_compile_error(self):
        reply = mock.Mock(status_code=200, json=lambda: {"compile": {"code": 1, "stderr": "error: x"}, "run": {}})
        with mock.patch.dict(os.environ, {"CODE_RUNNER": "piston"}), mock.patch("runner.requests.post",
                                                                                 return_value=reply):
            res = self.run_code("int main(", "cpp").get_json()
        self.assertEqual(res["status"], "compile_error")

    def test_judge0_adapter(self):
        reply = mock.Mock(status_code=201, json=lambda: {"stdout": "hi\n", "stderr": None, "status": {"id": 3},
                                                         "time": "0.012", "exit_code": 0})
        with mock.patch.dict(os.environ, {"CODE_RUNNER": "judge0", "JUDGE0_KEY": "k"}), \
             mock.patch("runner.requests.post", return_value=reply) as post:
            res = self.run_code("console.log('hi')", "javascript").get_json()
        self.assertEqual((res["status"], res["time_ms"]), ("ok", 12))
        self.assertEqual(post.call_args.kwargs["json"]["language_id"], 63)
        self.assertEqual(post.call_args.kwargs["headers"]["X-RapidAPI-Key"], "k")

    def test_runner_unreachable(self):
        import requests
        with mock.patch.dict(os.environ, {"CODE_RUNNER": "piston"}), \
             mock.patch("runner.requests.post", side_effect=requests.ConnectionError()):
            self.assertEqual(self.run_code("print(1)").status_code, 503)

    def test_run_rate_limit(self):
        saved = config.RATE_LIMITS["run_guest"]
        config.RATE_LIMITS["run_guest"] = "2 per minute"
        try:
            with mock.patch.dict(os.environ, {"CODE_RUNNER": "local"}):
                codes = [self.run_code("print(1)").status_code for _ in range(3)]
        finally:
            config.RATE_LIMITS["run_guest"] = saved
        self.assertEqual(codes, [200, 200, 429])


class GitHubImportTests(BaseCase):
    def test_parse_urls(self):
        p = github_import.parse_url
        self.assertEqual(p("https://github.com/psf/requests"),
                         {"owner": "psf", "repo": "requests", "ref": None, "path": "", "kind": "tree"})
        self.assertEqual(p("github.com/a/b/blob/main/src/x.py")["path"], "src/x.py")
        self.assertEqual(p("https://github.com/a/b/tree/dev/lib")["kind"], "tree")
        self.assertEqual(p("https://raw.githubusercontent.com/a/b/main/x.js")["kind"], "file")
        self.assertEqual(p("https://github.com/a/b.git")["repo"], "b")
        for bad in ["https://evil.com/a/b", "https://github.com.evil.com/a/b", "https://github.com/a",
                    "https://github.com/a/b/issues/1", "file:///etc/passwd", ""]:
            with self.assertRaises(github_import.ImportError_, msg=bad):
                p(bad)

    def test_import_single_file(self):
        raw = mock.Mock(status_code=200, content=b"print('hi')\n")
        with mock.patch("github_import.requests.get", return_value=raw) as get:
            res = self.client.post("/api/import/github", json={"url": "https://github.com/a/b/blob/main/src/x.py"})
        data = res.get_json()
        self.assertEqual(data["kind"], "file")
        self.assertEqual(data["files"], [{"path": "x.py", "language": "python", "content": "print('hi')\n"}])
        self.assertEqual(get.call_args.args[0], "https://raw.githubusercontent.com/a/b/main/src/x.py")

    def test_import_tree_then_files(self):
        repo = mock.Mock(status_code=200, json=lambda: {"default_branch": "trunk"})
        tree = mock.Mock(status_code=200, json=lambda: {"tree": [
            {"type": "blob", "path": "src/a.py", "size": 10},
            {"type": "blob", "path": "src/b.png", "size": 10},
            {"type": "blob", "path": "node_modules/x.js", "size": 10},
            {"type": "tree", "path": "src"},
            {"type": "blob", "path": "README.md", "size": 10},
        ]})
        with mock.patch("github_import.requests.get", side_effect=[repo, tree]):
            data = self.client.post("/api/import/github", json={"url": "https://github.com/a/b"}).get_json()
        self.assertEqual(data["ref"], "trunk")
        self.assertEqual([e["path"] for e in data["entries"]], ["src/a.py"])

        raw = mock.Mock(status_code=200, content=b"x = 1\n")
        with mock.patch("github_import.requests.get", return_value=raw):
            files = self.client.post("/api/import/github/files", json={
                "owner": "a", "repo": "b", "ref": "trunk", "paths": ["src/a.py"], "base": "src"}).get_json()["files"]
        self.assertEqual(files, [{"path": "a.py", "language": "python", "content": "x = 1\n"}])

    def test_import_errors(self):
        nf = mock.Mock(status_code=404)
        with mock.patch("github_import.requests.get", return_value=nf):
            res = self.client.post("/api/import/github", json={"url": "https://github.com/a/private"})
        self.assertEqual(res.status_code, 404)
        too_many = self.client.post("/api/import/github/files", json={
            "owner": "a", "repo": "b", "ref": "main", "paths": [f"f{i}.py" for i in range(21)]})
        self.assertEqual(too_many.status_code, 400)
        traversal = self.client.post("/api/import/github/files", json={
            "owner": "a", "repo": "b", "ref": "main", "paths": ["../../x.py"]})
        self.assertEqual(traversal.status_code, 400)


class StreamingTests(BaseCase):
    def test_stream_falls_back_without_ai(self):
        events = sse_events(self.client.post("/api/analyze/stream", json={"code": "x = 1", "language": "python"}))
        self.assertEqual([e["type"] for e in events], ["result"])
        self.assertEqual(events[0]["data"]["engine"], "basic")

    def test_stream_emits_deltas_then_result_and_caches(self):
        text = json.dumps(AI_PAYLOAD)
        chunks = [text[i:i + 40] for i in range(0, len(text), 40)]
        with mock.patch("ai_service._client", return_value=fake_client(chunks)):
            res = self.client.post("/api/analyze/stream", json={"code": "a = 1\nb = 2\nc = 3\n", "language": "python"})
            self.assertEqual(res.mimetype, "text/event-stream")
            events = sse_events(res)
        deltas = [e for e in events if e["type"] == "delta"]
        self.assertEqual("".join(d["text"] for d in deltas), text)
        self.assertEqual(events[-1]["type"], "result")
        self.assertEqual(events[-1]["data"]["engine"], "ai")
        self.assertEqual(events[-1]["data"]["optimization"]["explanation"], "Hash map.")

        again = sse_events(self.client.post("/api/analyze/stream",
                                            json={"code": "a = 1\nb = 2\nc = 3\n", "language": "python"}))
        self.assertEqual([e["type"] for e in again], ["result"])
        self.assertTrue(again[0]["data"]["cached"])

    def test_stream_bad_json_falls_back(self):
        with mock.patch("ai_service._client", return_value=fake_client(['{"summary": "cut o'])):
            events = sse_events(self.client.post("/api/analyze/stream", json={"code": "z=1", "language": "python"}))
        self.assertEqual(events[-1]["data"]["engine"], "basic")
        self.assertEqual(events[-1]["data"]["notice_code"], "ai_bad_response")

    def test_chat_streams_answer(self):
        client = fake_client(["Use a ", "dict."])
        with mock.patch("ai_service._client", return_value=client):
            res = self.client.post("/api/chat/stream", json={
                "code": "x = 1", "language": "python", "question": "Faster?", "path": "a.py",
                "history": [{"role": "user", "text": "hi"}, {"role": "assistant", "text": "hello"}],
                "selection": "x = 1"})
            events = sse_events(res)
        self.assertEqual("".join(e.get("text", "") for e in events), "Use a dict.")
        self.assertEqual(events[-1]["type"], "done")
        kwargs = client.models.generate_content_stream.call_args.kwargs
        self.assertEqual(len(kwargs["contents"]), 3)
        self.assertIn("x = 1", kwargs["config"].system_instruction)

    def test_chat_without_ai_reports_error(self):
        events = sse_events(self.client.post("/api/chat/stream", json={
            "code": "x = 1", "language": "python", "question": "Why?"}))
        self.assertEqual(events, [{"type": "error", "message": "AI is not configured", "code": "ai_not_configured"}])

    def test_chat_validation(self):
        base = {"code": "x = 1", "language": "python"}
        self.assertEqual(self.client.post("/api/chat/stream", json={**base, "question": " "}).status_code, 400)
        self.assertEqual(self.client.post("/api/chat/stream", json={**base, "question": "q" * 2001}).status_code, 400)


if __name__ == "__main__":
    unittest.main()
