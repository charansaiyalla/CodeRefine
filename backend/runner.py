"""
Run code in a sandbox.

Providers (CODE_RUNNER):
  piston - self-hosted Piston (docker run -p 2000:2000 ghcr.io/engineer-man/piston)
  judge0 - Judge0 CE, self-hosted or via RapidAPI
  local  - development only: runs with the compilers installed on this machine, with a timeout.
           Never enabled in production: it is not a sandbox.
  (empty) - running is disabled.
"""

import os
import shutil
import subprocess
import sys
import tempfile
import time

import requests

import config

RUNNABLE = {"python", "javascript", "typescript", "java", "c", "cpp"}
TIMEOUT_SECONDS = float(os.environ.get("RUN_TIMEOUT", "5"))
MAX_OUTPUT = 64_000
MAX_STDIN = 64_000

PISTON_LANG = {"python": ("python", "*"), "javascript": ("javascript", "*"), "typescript": ("typescript", "*"),
               "java": ("java", "*"), "c": ("c", "*"), "cpp": ("c++", "*")}
JUDGE0_LANG = {"python": 71, "javascript": 63, "typescript": 74, "java": 62, "c": 50, "cpp": 54}


class RunError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


def provider():
    name = os.environ.get("CODE_RUNNER", "").strip().lower()
    if name == "local" and config.IS_PROD:
        return ""
    return name if name in ("piston", "judge0", "local") else ""


def _local_commands(language):
    """Return {lang: (filename, [compile cmd] or None, [run cmd])} for tools found on PATH."""
    found = {"python": ("main.py", None, [sys.executable, "-I", "main.py"])}
    if shutil.which("node"):
        found["javascript"] = ("main.js", None, ["node", "main.js"])
    if shutil.which("gcc"):
        found["c"] = ("main.c", ["gcc", "main.c", "-O2", "-o", "main"], [os.path.join(".", "main")])
    if shutil.which("g++"):
        found["cpp"] = ("main.cpp", ["g++", "main.cpp", "-O2", "-o", "main"], [os.path.join(".", "main")])
    if shutil.which("java"):
        found["java"] = ("Main.java", None, ["java", "Main.java"])
    return found.get(language)


def available_languages():
    p = provider()
    if p == "local":
        return sorted(l for l in RUNNABLE if _local_commands(l))
    if p in ("piston", "judge0"):
        return sorted(RUNNABLE)
    return []


def _clip(text):
    text = text or ""
    return text if len(text) <= MAX_OUTPUT else text[:MAX_OUTPUT] + "\n… output truncated"


def _run_local(language, code, stdin):
    spec = _local_commands(language)
    if not spec:
        raise RunError(f"{language} isn't installed on this server")
    filename, compile_cmd, run_cmd = spec
    env = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT", "TEMP", "TMP") if k in os.environ}
    with tempfile.TemporaryDirectory(prefix="cr-run-") as tmp:
        with open(os.path.join(tmp, filename), "w", encoding="utf-8") as fh:
            fh.write(code)
        started = time.perf_counter()
        if compile_cmd:
            try:
                comp = subprocess.run(compile_cmd, cwd=tmp, capture_output=True, text=True, timeout=20, env=env)
            except subprocess.TimeoutExpired:
                return {"stdout": "", "stderr": "Compilation timed out", "exit_code": None, "status": "compile_error",
                        "time_ms": None}
            if comp.returncode != 0:
                return {"stdout": "", "stderr": _clip(comp.stderr or comp.stdout), "exit_code": comp.returncode,
                        "status": "compile_error", "time_ms": None}
            if os.name == "nt":
                run_cmd = [os.path.join(tmp, "main.exe")]
            started = time.perf_counter()
        try:
            proc = subprocess.run(run_cmd, cwd=tmp, input=stdin, capture_output=True, text=True,
                                  timeout=TIMEOUT_SECONDS, env=env)
        except subprocess.TimeoutExpired as exc:
            return {"stdout": _clip(exc.stdout if isinstance(exc.stdout, str) else ""),
                    "stderr": f"Stopped after {TIMEOUT_SECONDS:g}s (time limit)", "exit_code": None,
                    "status": "timeout", "time_ms": int(TIMEOUT_SECONDS * 1000)}
        elapsed = int((time.perf_counter() - started) * 1000)
    return {"stdout": _clip(proc.stdout), "stderr": _clip(proc.stderr), "exit_code": proc.returncode,
            "status": "ok" if proc.returncode == 0 else "runtime_error", "time_ms": elapsed}


def _run_piston(language, code, stdin):
    url = os.environ.get("PISTON_URL", "http://localhost:2000").rstrip("/")
    lang, version = PISTON_LANG[language]
    name = "Main.java" if language == "java" else "main"
    try:
        res = requests.post(f"{url}/api/v2/execute", timeout=TIMEOUT_SECONDS + 15, json={
            "language": lang, "version": version, "files": [{"name": name, "content": code}], "stdin": stdin,
            "run_timeout": int(TIMEOUT_SECONDS * 1000), "compile_timeout": 15000,
        })
        data = res.json()
    except (requests.RequestException, ValueError):
        raise RunError("Code runner is unavailable", 503)
    if res.status_code != 200:
        raise RunError(data.get("message") or "Code runner rejected the request", 502)
    compile_ = data.get("compile") or {}
    if compile_.get("code"):
        return {"stdout": "", "stderr": _clip(compile_.get("stderr") or compile_.get("output")),
                "exit_code": compile_.get("code"), "status": "compile_error", "time_ms": None}
    run = data.get("run") or {}
    timed_out = run.get("signal") == "SIGKILL"
    return {"stdout": _clip(run.get("stdout")), "stderr": _clip(run.get("stderr")),
            "exit_code": run.get("code"), "time_ms": None,
            "status": "timeout" if timed_out else "ok" if run.get("code") == 0 else "runtime_error"}


def _run_judge0(language, code, stdin):
    url = os.environ.get("JUDGE0_URL", "https://judge0-ce.p.rapidapi.com").rstrip("/")
    headers = {"Content-Type": "application/json"}
    if os.environ.get("JUDGE0_KEY"):
        headers["X-RapidAPI-Key"] = os.environ["JUDGE0_KEY"]
        headers["X-RapidAPI-Host"] = os.environ.get("JUDGE0_HOST", "judge0-ce.p.rapidapi.com")
    try:
        res = requests.post(f"{url}/submissions?base64_encoded=false&wait=true", headers=headers,
                            timeout=TIMEOUT_SECONDS + 20, json={
                                "language_id": JUDGE0_LANG[language], "source_code": code, "stdin": stdin,
                                "cpu_time_limit": TIMEOUT_SECONDS,
                            })
        data = res.json()
    except (requests.RequestException, ValueError):
        raise RunError("Code runner is unavailable", 503)
    if res.status_code >= 400:
        raise RunError("Code runner rejected the request", 502)
    status_id = (data.get("status") or {}).get("id")
    status = {3: "ok", 5: "timeout", 6: "compile_error"}.get(status_id, "runtime_error")
    stderr = data.get("compile_output") if status == "compile_error" else data.get("stderr")
    time_s = data.get("time")
    return {"stdout": _clip(data.get("stdout")), "stderr": _clip(stderr), "exit_code": data.get("exit_code"),
            "status": status, "time_ms": int(float(time_s) * 1000) if time_s else None}


def run_code(language, code, stdin=""):
    p = provider()
    if not p:
        raise RunError("Running code isn't enabled on this server", 501)
    if language not in RUNNABLE:
        raise RunError(f"{language} can't be run")
    if not isinstance(code, str) or not code.strip():
        raise RunError("Nothing to run")
    if len(code) > 200_000:
        raise RunError("Code is too long to run")
    stdin = stdin if isinstance(stdin, str) else ""
    if len(stdin) > MAX_STDIN:
        raise RunError("Input is too long")
    runner = {"local": _run_local, "piston": _run_piston, "judge0": _run_judge0}[p]
    return runner(language, code, stdin)
