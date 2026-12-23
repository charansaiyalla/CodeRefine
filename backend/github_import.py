"""
Import code from public GitHub repositories.

Only github.com URLs are accepted, and requests are rebuilt from the parsed owner/repo/ref/path,
so a user can never point the server at another host.
"""

import os
import re
from urllib.parse import quote, urlparse

import requests

from projects import EXT_TO_LANG, MAX_FILE_CHARS, language_for_path

NAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,100}$")
REF_RE = re.compile(r"^[A-Za-z0-9_./-]{1,200}$")
MAX_TREE_ENTRIES = 400
MAX_IMPORT_FILES = 20


class ImportError_(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


def _headers():
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "CodeRefine"}
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def _supported(path):
    return "." in path and path.rsplit(".", 1)[-1].lower() in EXT_TO_LANG


def _safe_path(path):
    path = path.strip("/")
    if not path or ".." in path.split("/") or len(path) > 300:
        raise ImportError_("Invalid file path")
    return path


def parse_url(url):
    """Return dict(owner, repo, ref|None, path, kind: 'file'|'tree')."""
    url = str(url or "").strip()
    if not url:
        raise ImportError_("Paste a GitHub URL")
    if not re.match(r"^https?://", url):
        url = "https://" + url
    parsed = urlparse(url)
    host = parsed.netloc.lower()
    parts = [p for p in parsed.path.split("/") if p]

    if host == "raw.githubusercontent.com" and len(parts) >= 4:
        owner, repo, ref, path = parts[0], parts[1], parts[2], "/".join(parts[3:])
        kind = "file"
    elif host in ("github.com", "www.github.com") and len(parts) >= 2:
        owner, repo = parts[0], parts[1].removesuffix(".git")
        if len(parts) >= 4 and parts[2] in ("blob", "tree"):
            kind = "file" if parts[2] == "blob" else "tree"
            ref, path = parts[3], "/".join(parts[4:])
        elif len(parts) == 2:
            kind, ref, path = "tree", None, ""
        else:
            raise ImportError_("Use a repository, folder or file URL from GitHub")
    else:
        raise ImportError_("Only github.com links are supported")

    if not NAME_RE.match(owner) or not NAME_RE.match(repo) or (ref and not REF_RE.match(ref)):
        raise ImportError_("That doesn't look like a GitHub repository URL")
    if kind == "file" and not path:
        raise ImportError_("That link doesn't point to a file")
    return {"owner": owner, "repo": repo, "ref": ref, "path": path.strip("/"), "kind": kind}


def _get(url, **kwargs):
    try:
        return requests.get(url, headers=_headers(), timeout=10, **kwargs)
    except requests.RequestException:
        raise ImportError_("Couldn't reach GitHub", 502)


def _default_branch(owner, repo):
    res = _get(f"https://api.github.com/repos/{owner}/{repo}")
    if res.status_code == 404:
        raise ImportError_("Repository not found (it may be private)", 404)
    if res.status_code == 403:
        raise ImportError_("GitHub rate limit reached. Try again later.", 429)
    if res.status_code != 200:
        raise ImportError_("GitHub returned an error", 502)
    return res.json().get("default_branch") or "main"


def _raw(owner, repo, ref, path):
    url = f"https://raw.githubusercontent.com/{owner}/{repo}/{quote(ref)}/{quote(_safe_path(path))}"
    res = _get(url)
    if res.status_code == 404:
        raise ImportError_(f"{path} not found", 404)
    if res.status_code != 200:
        raise ImportError_("GitHub returned an error", 502)
    if len(res.content) > MAX_FILE_CHARS:
        raise ImportError_(f"{path} is larger than {MAX_FILE_CHARS // 1000} KB")
    try:
        return res.content.decode("utf-8")
    except UnicodeDecodeError:
        raise ImportError_(f"{path} isn't a text file")


def resolve(url):
    info = parse_url(url)
    owner, repo = info["owner"], info["repo"]
    ref = info["ref"] or _default_branch(owner, repo)

    if info["kind"] == "file":
        if not _supported(info["path"]):
            raise ImportError_("That file type isn't supported")
        content = _raw(owner, repo, ref, info["path"])
        name = info["path"].rsplit("/", 1)[-1]
        return {"kind": "file", "owner": owner, "repo": repo, "ref": ref,
                "files": [{"path": name, "language": language_for_path(name), "content": content}]}

    res = _get(f"https://api.github.com/repos/{owner}/{repo}/git/trees/{quote(ref)}", params={"recursive": "1"})
    if res.status_code == 404:
        raise ImportError_("Repository or branch not found (it may be private)", 404)
    if res.status_code == 403:
        raise ImportError_("GitHub rate limit reached. Try again later.", 429)
    if res.status_code != 200:
        raise ImportError_("GitHub returned an error", 502)
    prefix = info["path"] + "/" if info["path"] else ""
    entries = [
        {"path": item["path"], "size": item.get("size", 0)}
        for item in res.json().get("tree", [])
        if item.get("type") == "blob" and item["path"].startswith(prefix) and _supported(item["path"])
        and item.get("size", 0) <= MAX_FILE_CHARS and "node_modules/" not in item["path"]
    ]
    if not entries:
        raise ImportError_("No supported code files found there")
    return {"kind": "tree", "owner": owner, "repo": repo, "ref": ref, "base": info["path"],
            "entries": entries[:MAX_TREE_ENTRIES], "truncated": len(entries) > MAX_TREE_ENTRIES}


def fetch_files(owner, repo, ref, paths, base=""):
    if not NAME_RE.match(str(owner)) or not NAME_RE.match(str(repo)) or not REF_RE.match(str(ref)):
        raise ImportError_("Invalid repository")
    if not isinstance(paths, list) or not paths:
        raise ImportError_("Choose at least one file")
    if len(paths) > MAX_IMPORT_FILES:
        raise ImportError_(f"Import at most {MAX_IMPORT_FILES} files at a time")
    base = (base or "").strip("/")
    files = []
    for path in paths:
        path = _safe_path(str(path))
        if not _supported(path):
            continue
        content = _raw(owner, repo, ref, path)
        rel = path[len(base) + 1:] if base and path.startswith(base + "/") else path
        files.append({"path": rel, "language": language_for_path(rel), "content": content})
    if not files:
        raise ImportError_("None of those files are supported")
    return files
