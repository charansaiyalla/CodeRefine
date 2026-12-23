"""
Project management module for CodeRefine.
Implements CRUD, searching, sorting, and user-isolated data persistence.
"""

import json

from db import get_db

SUPPORTED_LANGUAGES = {"c", "cpp", "java", "python", "javascript", "typescript", "html", "css", "sql"}


def list_user_projects(user_id, search_query=None, sort_by="updated_at", sort_order="desc"):
    """Fetch all projects owned by a user with optional search and sort."""
    valid_sort_columns = {
        "updated_at": "updated_at",
        "created_at": "created_at",
        "name": "name COLLATE NOCASE",
        "quality_score": "quality_score"
    }
    sort_column = valid_sort_columns.get(sort_by, "updated_at")
    sort_dir = "ASC" if str(sort_order).lower() == "asc" else "DESC"

    query = """
        SELECT id, name, description, language, quality_score, created_at, updated_at,
               (LENGTH(code) - LENGTH(REPLACE(code, char(10), '')) + 1) AS line_count
        FROM projects
        WHERE user_id = ?
    """
    params = [user_id]

    if search_query and search_query.strip():
        term = f"%{search_query.strip()}%"
        query += " AND (name LIKE ? OR description LIKE ? OR language LIKE ?)"
        params.extend([term, term, term])

    query += f" ORDER BY {sort_column} {sort_dir}"

    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute(query, params)
        rows = cursor.fetchall()
        projects = [dict(row) for row in rows]

        # Calculate analytics
        total_projects = len(projects)
        scores = [p["quality_score"] for p in projects if p["quality_score"] is not None]
        avg_score = round(sum(scores) / len(scores)) if scores else 0
        
        lang_counts = {}
        for p in projects:
            lang = p.get("language") or "cpp"
            lang_counts[lang] = lang_counts.get(lang, 0) + 1

        analytics = {
            "total_projects": total_projects,
            "avg_quality_score": avg_score,
            "language_distribution": lang_counts,
            "last_active": projects[0]["updated_at"] if projects else None
        }

        return {"projects": projects, "analytics": analytics}


def get_user_project(user_id, project_id):
    """Retrieve a single project ensuring ownership."""
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT id, user_id, name, description, language, code, analysis_cache, quality_score, created_at, updated_at
            FROM projects
            WHERE id = ? AND user_id = ?
        """, (project_id, user_id))
        row = cursor.fetchone()
        return dict(row) if row else None


def create_user_project(user_id, data):
    """Create a new project for the authenticated user."""
    name = (data.get("name") or "").strip()
    if not name:
        return None, "Project name is required"
    if len(name) > 120:
        return None, "Project name must be under 120 characters"

    language = (data.get("language") or "cpp").strip().lower()
    if language not in SUPPORTED_LANGUAGES:
        language = "cpp"

    description = (data.get("description") or "").strip()
    code = data.get("code") or ""
    if not isinstance(code, str):
        return None, "Code must be text"

    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO projects (user_id, name, description, language, code)
            VALUES (?, ?, ?, ?, ?)
        """, (user_id, name, description, language, code))
        project_id = cursor.lastrowid
        conn.commit()

        cursor.execute("SELECT * FROM projects WHERE id = ?", (project_id,))
        return dict(cursor.fetchone()), None


def update_user_project(user_id, project_id, data):
    """Update project details or code/analysis."""
    project = get_user_project(user_id, project_id)
    if not project:
        return None, "Project not found or unauthorized"

    name = data.get("name")
    description = data.get("description")
    language = data.get("language")
    code = data.get("code")
    analysis_cache = data.get("analysis_cache")
    quality_score = data.get("quality_score")

    updates = []
    params = []

    if name is not None:
        name = name.strip()
        if not name:
            return None, "Project name cannot be empty"
        updates.append("name = ?")
        params.append(name)

    if name is not None and len(name) > 120:
        return None, "Project name must be under 120 characters"

    if description is not None:
        updates.append("description = ?")
        params.append(description.strip())

    if language is not None:
        lang = language.strip().lower()
        if lang in SUPPORTED_LANGUAGES:
            updates.append("language = ?")
            params.append(lang)

    if code is not None:
        updates.append("code = ?")
        params.append(code)

    if analysis_cache is not None:
        updates.append("analysis_cache = ?")
        params.append(analysis_cache if isinstance(analysis_cache, str) else json.dumps(analysis_cache))

    if quality_score is not None:
        try:
            score = max(0, min(100, int(quality_score)))
            updates.append("quality_score = ?")
            params.append(score)
        except (ValueError, TypeError):
            pass

    if not updates:
        return project, None

    updates.append("updated_at = CURRENT_TIMESTAMP")
    params.extend([project_id, user_id])

    query = f"UPDATE projects SET {', '.join(updates)} WHERE id = ? AND user_id = ?"

    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute(query, params)
        conn.commit()

        cursor.execute("SELECT * FROM projects WHERE id = ?", (project_id,))
        return dict(cursor.fetchone()), None


def delete_user_project(user_id, project_id):
    """Delete a user project."""
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("DELETE FROM projects WHERE id = ? AND user_id = ?", (project_id, user_id))
        conn.commit()
        return cursor.rowcount > 0
