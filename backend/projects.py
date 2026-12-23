"""Projects, their files, saved versions, score history and public share links."""

import json
import re
import secrets

from db import EXTENSIONS, get_db

SUPPORTED_LANGUAGES = set(EXTENSIONS)

MAX_FILES = 50
MAX_FILE_CHARS = 200_000
MAX_PROJECT_CHARS = 2_000_000
MAX_VERSIONS = 50
PATH_RE = re.compile(r"^[\w\-. ]+(/[\w\-. ]+)*$")

EXT_TO_LANG = {"py": "python", "js": "javascript", "jsx": "javascript", "mjs": "javascript", "ts": "typescript",
               "tsx": "typescript", "java": "java", "cpp": "cpp", "cc": "cpp", "cxx": "cpp", "hpp": "cpp", "h": "cpp",
               "c": "c", "html": "html", "htm": "html", "css": "css", "sql": "sql"}


class ProjectError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


def language_for_path(path, fallback="python"):
    ext = path.rsplit(".", 1)[-1].lower() if "." in path else ""
    return EXT_TO_LANG.get(ext, fallback)


def default_path(language):
    return "Main.java" if language == "java" else f"main.{EXTENSIONS.get(language, 'txt')}"


def clean_path(path):
    path = str(path or "").strip().replace("\\", "/").strip("/")
    path = re.sub(r"/+", "/", path)
    if not path or len(path) > 200 or not PATH_RE.match(path):
        raise ProjectError("File names may use letters, numbers, spaces, '-', '_', '.' and '/'")
    parts = path.split("/")
    if any(p in (".", "..") or p.strip() != p for p in parts) or len(parts) > 6:
        raise ProjectError("That file path isn't allowed")
    return path


def clean_language(language, path=None):
    language = str(language or "").strip().lower()
    if language in SUPPORTED_LANGUAGES:
        return language
    if path:
        return language_for_path(path)
    raise ProjectError("Unsupported language")


def clean_content(content):
    if content is None:
        return ""
    if not isinstance(content, str):
        raise ProjectError("File content must be text")
    if len(content) > MAX_FILE_CHARS:
        raise ProjectError(f"A file can be at most {MAX_FILE_CHARS // 1000} KB")
    return content


def clean_name(name):
    name = str(name or "").strip()
    if not name:
        raise ProjectError("Project name is required")
    if len(name) > 120:
        raise ProjectError("Project name must be under 120 characters")
    return name


def _owned(conn, user_id, project_id):
    row = conn.execute("SELECT * FROM projects WHERE id = ? AND user_id = ?", (project_id, user_id)).fetchone()
    if not row:
        raise ProjectError("Project not found", 404)
    return row


def _parse(cache):
    if not cache:
        return None
    try:
        return json.loads(cache)
    except (TypeError, ValueError):
        return None


def _file_dict(row, with_content=True):
    data = {
        "id": row["id"],
        "path": row["path"],
        "language": row["language"],
        "quality_score": row["quality_score"],
        "updated_at": row["updated_at"],
    }
    if with_content:
        data["content"] = row["content"]
        data["analysis"] = _parse(row["analysis_cache"])
    return data


def _touch(conn, project_id):
    avg = conn.execute(
        "SELECT ROUND(AVG(quality_score)) AS s FROM project_files WHERE project_id = ? AND quality_score IS NOT NULL",
        (project_id,),
    ).fetchone()["s"]
    conn.execute(
        "UPDATE projects SET quality_score = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        (int(avg) if avg is not None else None, project_id),
    )


def _check_totals(conn, project_id, extra_chars=0, replacing_file_id=None, adding=0):
    row = conn.execute(
        "SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(content)), 0) AS size FROM project_files "
        "WHERE project_id = ? AND id != ?",
        (project_id, replacing_file_id or -1),
    ).fetchone()
    if replacing_file_id is None and row["n"] + adding > MAX_FILES:
        raise ProjectError(f"A project can have at most {MAX_FILES} files")
    if row["size"] + extra_chars > MAX_PROJECT_CHARS:
        raise ProjectError("Project is too large (2 MB max)")


def _clean_files(files):
    if not isinstance(files, list) or not files:
        raise ProjectError("A project needs at least one file")
    if len(files) > MAX_FILES:
        raise ProjectError(f"A project can have at most {MAX_FILES} files")
    cleaned, seen, total = [], set(), 0
    for f in files:
        if not isinstance(f, dict):
            raise ProjectError("Invalid file")
        path = clean_path(f.get("path"))
        if path.lower() in seen:
            raise ProjectError(f"Duplicate file: {path}")
        seen.add(path.lower())
        content = clean_content(f.get("content"))
        total += len(content)
        cleaned.append({"path": path, "language": clean_language(f.get("language"), path), "content": content,
                        "analysis": f.get("analysis") if isinstance(f.get("analysis"), dict) else None})
    if total > MAX_PROJECT_CHARS:
        raise ProjectError("Project is too large (2 MB max)")
    return cleaned


# ---------- projects ----------

def list_user_projects(user_id, search_query=None, sort_by="updated_at", sort_order="desc"):
    columns = {"updated_at": "p.updated_at", "created_at": "p.created_at", "name": "p.name COLLATE NOCASE",
               "quality_score": "p.quality_score"}
    column = columns.get(sort_by, "p.updated_at")
    direction = "ASC" if str(sort_order).lower() == "asc" else "DESC"
    nulls = " NULLS LAST" if sort_by == "quality_score" else ""

    query = """
        SELECT p.id, p.name, p.description, p.language, p.quality_score, p.created_at, p.updated_at,
               COUNT(f.id) AS file_count,
               COALESCE(SUM(LENGTH(f.content) - LENGTH(REPLACE(f.content, char(10), '')) + 1), 0) AS line_count,
               EXISTS (SELECT 1 FROM project_shares s WHERE s.project_id = p.id) AS shared
        FROM projects p LEFT JOIN project_files f ON f.project_id = p.id
        WHERE p.user_id = ?
    """
    params = [user_id]
    if search_query and search_query.strip():
        term = f"%{search_query.strip()}%"
        query += " AND (p.name LIKE ? OR p.description LIKE ? OR p.language LIKE ?)"
        params += [term, term, term]
    query += f" GROUP BY p.id ORDER BY {column} {direction}{nulls}, p.id DESC"

    with get_db() as conn:
        projects = [dict(r) for r in conn.execute(query, params)]
        for p in projects:
            p["shared"] = bool(p["shared"])
            p["recent_scores"] = [
                r["score"] for r in conn.execute(
                    "SELECT score FROM (SELECT id, score FROM score_history WHERE project_id = ? "
                    "ORDER BY id DESC LIMIT 12) ORDER BY id", (p["id"],))
            ]
        all_rows = conn.execute(
            "SELECT language, quality_score FROM projects WHERE user_id = ?", (user_id,)
        ).fetchall()

    scores = [r["quality_score"] for r in all_rows if r["quality_score"] is not None]
    langs = {}
    for r in all_rows:
        langs[r["language"]] = langs.get(r["language"], 0) + 1
    return {
        "projects": projects,
        "analytics": {
            "total_projects": len(all_rows),
            "avg_quality_score": round(sum(scores) / len(scores)) if scores else 0,
            "language_distribution": langs,
        },
    }


def get_user_project(user_id, project_id):
    with get_db() as conn:
        try:
            project = dict(_owned(conn, user_id, project_id))
        except ProjectError:
            return None
        files = conn.execute(
            "SELECT * FROM project_files WHERE project_id = ? ORDER BY path COLLATE NOCASE", (project_id,)
        ).fetchall()
        share = conn.execute("SELECT token FROM project_shares WHERE project_id = ?", (project_id,)).fetchone()
    project.pop("code", None)
    project.pop("analysis_cache", None)
    project["files"] = [_file_dict(f) for f in files]
    project["share_token"] = share["token"] if share else None
    return project


def create_user_project(user_id, data):
    name = clean_name(data.get("name"))
    description = str(data.get("description") or "").strip()[:500]
    language = clean_language(data.get("language") or "python")
    files = data.get("files")
    if files is None:
        files = [{"path": default_path(language), "language": language, "content": data.get("code") or ""}]
    files = _clean_files(files)

    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO projects (user_id, name, description, language, code) VALUES (?, ?, ?, ?, '')",
            (user_id, name, description, language),
        )
        pid = cur.lastrowid
        for f in files:
            score = f["analysis"].get("quality_score") if f["analysis"] else None
            conn.execute(
                "INSERT INTO project_files (project_id, path, language, content, analysis_cache, quality_score) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (pid, f["path"], f["language"], f["content"],
                 json.dumps(f["analysis"]) if f["analysis"] else None,
                 score if isinstance(score, int) else None),
            )
        _touch(conn, pid)
        conn.commit()
    return get_user_project(user_id, pid)


def update_user_project(user_id, project_id, data):
    with get_db() as conn:
        _owned(conn, user_id, project_id)
        updates, params = [], []
        if "name" in data:
            updates.append("name = ?")
            params.append(clean_name(data["name"]))
        if "description" in data:
            updates.append("description = ?")
            params.append(str(data["description"] or "").strip()[:500])
        if "language" in data:
            updates.append("language = ?")
            params.append(clean_language(data["language"]))
        if updates:
            conn.execute(
                f"UPDATE projects SET {', '.join(updates)}, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                params + [project_id],
            )
            conn.commit()
    return get_user_project(user_id, project_id)


def delete_user_project(user_id, project_id):
    with get_db() as conn:
        cur = conn.execute("DELETE FROM projects WHERE id = ? AND user_id = ?", (project_id, user_id))
        conn.commit()
        return cur.rowcount > 0


# ---------- files ----------

def create_file(user_id, project_id, data):
    path = clean_path(data.get("path"))
    language = clean_language(data.get("language"), path)
    content = clean_content(data.get("content"))
    with get_db() as conn:
        _owned(conn, user_id, project_id)
        _check_totals(conn, project_id, len(content), adding=1)
        if conn.execute("SELECT 1 FROM project_files WHERE project_id = ? AND path = ? COLLATE NOCASE",
                        (project_id, path)).fetchone():
            raise ProjectError(f"{path} already exists", 409)
        cur = conn.execute(
            "INSERT INTO project_files (project_id, path, language, content) VALUES (?, ?, ?, ?)",
            (project_id, path, language, content),
        )
        _touch(conn, project_id)
        conn.commit()
        row = conn.execute("SELECT * FROM project_files WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _file_dict(row)


def _owned_file(conn, user_id, project_id, file_id):
    _owned(conn, user_id, project_id)
    row = conn.execute("SELECT * FROM project_files WHERE id = ? AND project_id = ?", (file_id, project_id)).fetchone()
    if not row:
        raise ProjectError("File not found", 404)
    return row


def update_file(user_id, project_id, file_id, data):
    with get_db() as conn:
        current = _owned_file(conn, user_id, project_id, file_id)
        updates, params = [], []
        if "path" in data:
            path = clean_path(data["path"])
            clash = conn.execute(
                "SELECT 1 FROM project_files WHERE project_id = ? AND path = ? COLLATE NOCASE AND id != ?",
                (project_id, path, file_id),
            ).fetchone()
            if clash:
                raise ProjectError(f"{path} already exists", 409)
            updates.append("path = ?")
            params.append(path)
            if "language" not in data and path.rsplit(".", 1)[-1] != current["path"].rsplit(".", 1)[-1]:
                updates.append("language = ?")
                params.append(language_for_path(path, current["language"]))
        if "language" in data:
            updates.append("language = ?")
            params.append(clean_language(data["language"]))
        if "content" in data:
            content = clean_content(data["content"])
            _check_totals(conn, project_id, len(content), replacing_file_id=file_id)
            updates.append("content = ?")
            params.append(content)
        if updates:
            conn.execute(
                f"UPDATE project_files SET {', '.join(updates)}, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                params + [file_id],
            )
            _touch(conn, project_id)
            conn.commit()
        row = conn.execute("SELECT * FROM project_files WHERE id = ?", (file_id,)).fetchone()
    return _file_dict(row)


def delete_file(user_id, project_id, file_id):
    with get_db() as conn:
        _owned_file(conn, user_id, project_id, file_id)
        count = conn.execute("SELECT COUNT(*) AS n FROM project_files WHERE project_id = ?", (project_id,)).fetchone()["n"]
        if count <= 1:
            raise ProjectError("A project needs at least one file")
        conn.execute("DELETE FROM project_files WHERE id = ?", (file_id,))
        _touch(conn, project_id)
        conn.commit()


# ---------- analysis results ----------

def record_analysis(user_id, project_id, file_id, result):
    """Store the latest analysis on a file and append it to the project's score history."""
    with get_db() as conn:
        try:
            row = _owned_file(conn, user_id, project_id, file_id)
        except ProjectError:
            return False
        conn.execute(
            "UPDATE project_files SET analysis_cache = ?, quality_score = ? WHERE id = ?",
            (json.dumps(result), result["quality_score"], file_id),
        )
        conn.execute(
            "INSERT INTO score_history (project_id, path, score, engine) VALUES (?, ?, ?, ?)",
            (project_id, row["path"], result["quality_score"], result.get("engine", "basic")),
        )
        _touch(conn, project_id)
        conn.commit()
    return True


def score_history(user_id, project_id, limit=100):
    with get_db() as conn:
        _owned(conn, user_id, project_id)
        rows = conn.execute(
            "SELECT * FROM (SELECT path, score, engine, created_at, id FROM score_history WHERE project_id = ? "
            "ORDER BY id DESC LIMIT ?) ORDER BY id",
            (project_id, limit),
        ).fetchall()
    return [{"path": r["path"], "score": r["score"], "engine": r["engine"], "created_at": r["created_at"]} for r in rows]


# ---------- versions ----------

def _snapshot(conn, project_id):
    files = conn.execute(
        "SELECT path, language, content FROM project_files WHERE project_id = ? ORDER BY path", (project_id,)
    ).fetchall()
    return [dict(f) for f in files]


def _insert_version(conn, project_id, label):
    files = _snapshot(conn, project_id)
    latest = conn.execute(
        "SELECT files_json FROM project_versions WHERE project_id = ? ORDER BY id DESC LIMIT 1", (project_id,)
    ).fetchone()
    if latest and json.loads(latest["files_json"]) == files and not label:
        return None  # nothing changed since the last version
    cur = conn.execute(
        "INSERT INTO project_versions (project_id, label, files_json) VALUES (?, ?, ?)",
        (project_id, label, json.dumps(files)),
    )
    conn.execute(
        "DELETE FROM project_versions WHERE project_id = ? AND id NOT IN "
        "(SELECT id FROM project_versions WHERE project_id = ? ORDER BY id DESC LIMIT ?)",
        (project_id, project_id, MAX_VERSIONS),
    )
    return cur.lastrowid


def create_version(user_id, project_id, label=""):
    label = str(label or "").strip()[:80]
    with get_db() as conn:
        _owned(conn, user_id, project_id)
        vid = _insert_version(conn, project_id, label)
        conn.commit()
    return vid


def list_versions(user_id, project_id):
    with get_db() as conn:
        _owned(conn, user_id, project_id)
        rows = conn.execute(
            "SELECT id, label, files_json, created_at FROM project_versions WHERE project_id = ? ORDER BY id DESC",
            (project_id,),
        ).fetchall()
    return [
        {"id": r["id"], "label": r["label"], "created_at": r["created_at"], "file_count": len(json.loads(r["files_json"]))}
        for r in rows
    ]


def get_version(user_id, project_id, version_id):
    with get_db() as conn:
        _owned(conn, user_id, project_id)
        row = conn.execute(
            "SELECT * FROM project_versions WHERE id = ? AND project_id = ?", (version_id, project_id)
        ).fetchone()
    if not row:
        raise ProjectError("Version not found", 404)
    return {"id": row["id"], "label": row["label"], "created_at": row["created_at"],
            "files": json.loads(row["files_json"])}


def restore_version(user_id, project_id, version_id):
    version = get_version(user_id, project_id, version_id)
    with get_db() as conn:
        _insert_version(conn, project_id, "Before restore")
        conn.execute("DELETE FROM project_files WHERE project_id = ?", (project_id,))
        for f in version["files"]:
            conn.execute(
                "INSERT INTO project_files (project_id, path, language, content) VALUES (?, ?, ?, ?)",
                (project_id, f["path"], f["language"], f["content"]),
            )
        _touch(conn, project_id)
        conn.commit()
    return get_user_project(user_id, project_id)


# ---------- sharing ----------

def enable_share(user_id, project_id):
    with get_db() as conn:
        _owned(conn, user_id, project_id)
        row = conn.execute("SELECT token FROM project_shares WHERE project_id = ?", (project_id,)).fetchone()
        if row:
            return row["token"]
        token = secrets.token_urlsafe(16)
        conn.execute("INSERT INTO project_shares (token, project_id) VALUES (?, ?)", (token, project_id))
        conn.commit()
        return token


def disable_share(user_id, project_id):
    with get_db() as conn:
        _owned(conn, user_id, project_id)
        conn.execute("DELETE FROM project_shares WHERE project_id = ?", (project_id,))
        conn.commit()


def get_shared_project(token):
    if not token or len(token) > 64:
        return None
    with get_db() as conn:
        row = conn.execute("""
            SELECT p.id, p.name, p.description, p.language, p.quality_score, p.updated_at, u.name AS owner
            FROM project_shares s JOIN projects p ON p.id = s.project_id JOIN users u ON u.id = p.user_id
            WHERE s.token = ?
        """, (token,)).fetchone()
        if not row:
            return None
        files = conn.execute(
            "SELECT * FROM project_files WHERE project_id = ? ORDER BY path COLLATE NOCASE", (row["id"],)
        ).fetchall()
    project = dict(row)
    project.pop("id")
    project["files"] = [_file_dict(f) for f in files]
    for f in project["files"]:
        f.pop("id")
    return project
