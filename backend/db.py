"""SQLite access: one connection per call, WAL mode, foreign keys on."""

import os
import sqlite3
from contextlib import contextmanager

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def _database_file():
    path = os.environ.get("DATABASE_PATH", os.path.join("database", "coderefine.db"))
    if not os.path.isabs(path):
        path = os.path.join(BASE_DIR, path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    return path


@contextmanager
def get_db():
    conn = sqlite3.connect(_database_file(), timeout=20.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    try:
        yield conn
    finally:
        conn.close()


SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL COLLATE NOCASE,
    password_hash TEXT,
    name TEXT,
    auth_provider TEXT DEFAULT 'local',
    oauth_id TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);

CREATE TABLE IF NOT EXISTS oauth_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    provider TEXT NOT NULL,
    provider_user_id TEXT NOT NULL,
    email TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (provider, provider_user_id),
    UNIQUE (user_id, provider),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at TIMESTAMP NOT NULL,
    used_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    language TEXT NOT NULL DEFAULT 'cpp',
    code TEXT DEFAULT '',
    analysis_cache TEXT DEFAULT '',
    quality_score INTEGER DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id);
CREATE INDEX IF NOT EXISTS idx_projects_updated ON projects(updated_at);

CREATE TABLE IF NOT EXISTS project_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    path TEXT NOT NULL,
    language TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    analysis_cache TEXT,
    quality_score INTEGER,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (project_id, path),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS project_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    files_json TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_versions_project ON project_versions(project_id, id);

CREATE TABLE IF NOT EXISTS score_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    path TEXT NOT NULL,
    score INTEGER NOT NULL,
    engine TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_scores_project ON score_history(project_id, id);

CREATE TABLE IF NOT EXISTS project_shares (
    token TEXT PRIMARY KEY,
    project_id INTEGER NOT NULL UNIQUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
"""

EXTENSIONS = {
    "python": "py", "javascript": "js", "typescript": "ts", "java": "java",
    "cpp": "cpp", "c": "c", "html": "html", "css": "css", "sql": "sql",
}


def init_db():
    with get_db() as conn:
        conn.executescript(SCHEMA)
        # Legacy: plaintext session tokens are no longer accepted.
        conn.execute("DROP TABLE IF EXISTS sessions")
        # Legacy: move single oauth_id column into oauth_accounts.
        conn.execute("""
            INSERT OR IGNORE INTO oauth_accounts (user_id, provider, provider_user_id, email)
            SELECT id, auth_provider, oauth_id, email FROM users
            WHERE oauth_id IS NOT NULL AND oauth_id != '' AND auth_provider IN ('google', 'github')
        """)
        # Legacy: single-file projects keep their code in projects.code. Move it into a file.
        legacy = conn.execute("""
            SELECT id, language, code, analysis_cache, quality_score FROM projects p
            WHERE NOT EXISTS (SELECT 1 FROM project_files f WHERE f.project_id = p.id)
        """).fetchall()
        for p in legacy:
            ext = EXTENSIONS.get(p["language"], "txt")
            path = "Main.java" if p["language"] == "java" else f"main.{ext}"
            conn.execute(
                "INSERT INTO project_files (project_id, path, language, content, analysis_cache, quality_score) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (p["id"], path, p["language"], p["code"] or "", p["analysis_cache"] or None, p["quality_score"]),
            )
        conn.commit()
