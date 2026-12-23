"""
Code analysis.

One Gemini call returns the review and the optimized version together.
When the AI is unavailable, a local static checker answers instead and says so.
"""

import hashlib
import json
import os
import re
import threading
from collections import OrderedDict

import certifi

import config

if not os.environ.get("SSL_CERT_FILE"):
    os.environ["SSL_CERT_FILE"] = certifi.where()

GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash")
_PLACEHOLDER_KEYS = {"", "your_gemini_api_key_here"}

# ---------- cache ----------

_CACHE_MAX = 128
_cache = OrderedDict()
_cache_lock = threading.Lock()


def _cache_key(code, language):
    return hashlib.sha256(f"{language}\0{code}".encode("utf-8")).hexdigest()


def _cache_get(key):
    with _cache_lock:
        if key in _cache:
            _cache.move_to_end(key)
            return json.loads(_cache[key])
    return None


def _cache_put(key, value):
    with _cache_lock:
        _cache[key] = json.dumps(value)
        _cache.move_to_end(key)
        while len(_cache) > _CACHE_MAX:
            _cache.popitem(last=False)


def clear_cache():
    with _cache_lock:
        _cache.clear()


# ---------- Gemini ----------

class AIUnavailable(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def _friendly_error(exc):
    text = str(exc)
    if "API_KEY_INVALID" in text or "API key not valid" in text or "PERMISSION_DENIED" in text:
        return AIUnavailable("ai_key_invalid", "AI key is invalid")
    if "RESOURCE_EXHAUSTED" in text or "429" in text or "quota" in text.lower():
        return AIUnavailable("ai_quota", "AI quota reached")
    return AIUnavailable("ai_unavailable", "AI service unavailable")


def _client():
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if key in _PLACEHOLDER_KEYS:
        raise AIUnavailable("ai_not_configured", "AI is not configured")
    from google import genai  # imported lazily: slow import, optional in tests
    return genai.Client(api_key=key)


PROMPT = """You are a senior code reviewer. Review the {language} code below.
Line numbers are prefixed as "N| " for reference only; they are not part of the code.

Return ONLY a JSON object with exactly this shape:
{{
  "summary": "one or two sentences",
  "time_complexity": "O(...) - short reason",
  "space_complexity": "O(...) - short reason",
  "inefficient_operations": ["short phrase"],
  "errors": [{{"type": "syntax|runtime|logical", "severity": "high|medium|low", "line": 1, "message": "short"}}],
  "security_analysis": [{{"vulnerability": "name", "severity": "critical|high|medium|low", "line": 1, "description": "short", "remediation": "short"}}],
  "suggestions": [{{"title": "short", "problem": "short", "solution": "short", "line": 1}}],
  "readability_notes": ["short"],
  "optimized_code": "complete improved code, same behaviour, no line-number prefixes",
  "optimization": {{
    "explanation": "two or three sentences",
    "improvements": [{{"category": "Performance|Readability|Security|Memory", "change": "short", "benefit": "short"}}],
    "complexity_comparison": {{"original_time": "O(...)", "optimized_time": "O(...)", "original_space": "O(...)", "optimized_space": "O(...)"}}
  }}
}}
Rules: line numbers are 1-based and refer to the original code; use null when not tied to a line.
Only report real problems. Keep every text field short.

Code:
{numbered}
"""


def _number_lines(code):
    return "\n".join(f"{i}| {line}" for i, line in enumerate(code.split("\n"), 1))


def _parse_json(text):
    text = (text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end <= start:
        raise ValueError("No JSON object in AI response")
    return json.loads(text[start : end + 1])


def _ai_review(code, language):
    client = _client()
    from google.genai import types

    try:
        response = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=PROMPT.format(language=language, numbered=_number_lines(code)),
            config=types.GenerateContentConfig(response_mime_type="application/json", temperature=0.2),
        )
        return _parse_json(response.text)
    except AIUnavailable:
        raise
    except ValueError as exc:
        config.log.warning("Unparseable AI response: %s", exc)
        raise AIUnavailable("ai_bad_response", "AI returned an unreadable answer")
    except Exception as exc:
        config.log.warning("Gemini call failed: %s", exc)
        raise _friendly_error(exc)


# ---------- normalisation & scoring ----------

def _as_list(value):
    return value if isinstance(value, list) else []


def _line(value, max_line):
    try:
        n = int(value)
        return n if 1 <= n <= max_line else None
    except (TypeError, ValueError):
        return None


def normalize(raw, code):
    """Make any engine's output match one predictable shape."""
    max_line = code.count("\n") + 1
    errors = [
        {
            "type": str(e.get("type", "logical")).lower(),
            "severity": str(e.get("severity", "medium")).lower(),
            "line": _line(e.get("line"), max_line),
            "message": str(e.get("message", "")).strip(),
        }
        for e in _as_list(raw.get("errors"))
        if isinstance(e, dict) and e.get("message")
    ]
    security = [
        {
            "vulnerability": str(s.get("vulnerability", "Security issue")).strip(),
            "severity": str(s.get("severity", "medium")).lower(),
            "line": _line(s.get("line"), max_line),
            "description": str(s.get("description", "")).strip(),
            "remediation": str(s.get("remediation", "")).strip(),
        }
        for s in _as_list(raw.get("security_analysis"))
        if isinstance(s, dict)
    ]
    suggestions = [
        {
            "title": str(s.get("title", "")).strip(),
            "problem": str(s.get("problem", "")).strip(),
            "solution": str(s.get("solution", "")).strip(),
            "line": _line(s.get("line"), max_line),
        }
        for s in _as_list(raw.get("suggestions"))
        if isinstance(s, dict) and s.get("title")
    ]
    opt = raw.get("optimization") if isinstance(raw.get("optimization"), dict) else {}
    comparison = opt.get("complexity_comparison") if isinstance(opt.get("complexity_comparison"), dict) else {}
    optimized_code = raw.get("optimized_code") if isinstance(raw.get("optimized_code"), str) else ""

    result = {
        "summary": str(raw.get("summary", "")).strip(),
        "time_complexity": str(raw.get("time_complexity") or "Unknown"),
        "space_complexity": str(raw.get("space_complexity") or "Unknown"),
        "inefficient_operations": [str(x) for x in _as_list(raw.get("inefficient_operations"))],
        "errors": errors,
        "security_analysis": security,
        "suggestions": suggestions,
        "readability_notes": [str(x) for x in _as_list(raw.get("readability_notes"))],
        "optimized_code": optimized_code.strip("\n") + "\n" if optimized_code.strip() else "",
        "optimization": {
            "explanation": str(opt.get("explanation", "")).strip(),
            "improvements": [i for i in _as_list(opt.get("improvements")) if isinstance(i, dict)],
            "complexity_comparison": {k: str(v) for k, v in comparison.items()},
        },
    }
    result.update(score(result))
    return result


def score(data):
    """Transparent 0-100 rubric."""
    errors = data["errors"]
    correctness = 30
    correctness -= min(sum(12 for e in errors if e["type"] == "syntax"), 24)
    correctness -= min(sum(6 for e in errors if e["type"] in ("runtime", "logical")), 12)

    tc = data["time_complexity"].lower().replace(" ", "")
    if any(k in tc for k in ("o(n!)", "o(2^n)", "o(n^3)", "o(n³)")):
        performance = 8
    elif "o(n^2)" in tc or "o(n²)" in tc:
        performance = 13
    elif "o(nlogn)" in tc:
        performance = 18
    else:
        performance = 20
    performance -= min(len(data["inefficient_operations"]) * 2, 6)

    weights = {"critical": 12, "high": 8, "medium": 4, "low": 2}
    security = 20 - sum(weights.get(s["severity"], 4) for s in data["security_analysis"])

    maintainability = 20 - min(len(data["suggestions"]) * 3, 12) - min(len(data["readability_notes"]) * 2, 6)
    readability = 10 - min(len(data["readability_notes"]), 4)

    parts = {
        "correctness": (max(0, correctness), 30),
        "performance": (max(0, performance), 20),
        "security": (max(0, security), 20),
        "maintainability": (max(0, maintainability), 20),
        "readability": (max(0, readability), 10),
    }
    total = max(0, min(100, sum(v for v, _ in parts.values())))
    return {
        "quality_score": total,
        "score_breakdown": {k: {"score": v, "max": m} for k, (v, m) in parts.items()},
        "score_label": "Excellent" if total >= 85 else "Good" if total >= 70 else "Fair" if total >= 50 else "Needs work",
    }


# ---------- local static checker ----------

C_LIKE = {"c", "cpp", "java", "javascript", "typescript", "css"}
HASH_COMMENT = {"python"}
BRACKETS = {")": "(", "]": "[", "}": "{"}


def _strip_strings_and_comments(code, language):
    """Blank out string literals and comments, keeping newlines so line numbers survive."""
    out, i, n = [], 0, len(code)
    line_comment = "#" if language in HASH_COMMENT else "--" if language == "sql" else "//" if language in C_LIKE else None
    while i < n:
        ch = code[i]
        if line_comment and code.startswith(line_comment, i):
            while i < n and code[i] != "\n":
                i += 1
            continue
        if language in C_LIKE and code.startswith("/*", i):
            end = code.find("*/", i + 2)
            end = n if end == -1 else end + 2
            out.append("\n" * code.count("\n", i, end))
            i = end
            continue
        if language == "html" and code.startswith("<!--", i):
            end = code.find("-->", i + 4)
            end = n if end == -1 else end + 3
            out.append("\n" * code.count("\n", i, end))
            i = end
            continue
        if language == "python" and (code.startswith('"""', i) or code.startswith("'''", i)):
            quote = code[i : i + 3]
            end = code.find(quote, i + 3)
            end = n if end == -1 else end + 3
            out.append("\n" * code.count("\n", i, end))
            i = end
            continue
        if ch in "\"'`" and language != "html":
            j = i + 1
            while j < n and code[j] != ch and (code[j] != "\n" or ch == "`"):
                j += 2 if code[j] == "\\" else 1
            out.append("\n" * code.count("\n", i, min(j + 1, n)))
            i = j + 1
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def _bracket_errors(clean):
    stack, errors = [], []
    for line_no, line in enumerate(clean.split("\n"), 1):
        for ch in line:
            if ch in "([{":
                stack.append((ch, line_no))
            elif ch in BRACKETS:
                if stack and stack[-1][0] == BRACKETS[ch]:
                    stack.pop()
                else:
                    errors.append({"type": "syntax", "severity": "high", "line": line_no, "message": f"Unexpected '{ch}'"})
                    if len(errors) >= 3:
                        return errors
    for ch, line_no in stack[-3:]:
        errors.append({"type": "syntax", "severity": "high", "line": line_no, "message": f"'{ch}' is never closed"})
    return errors


def _loop_depth(clean, language):
    lines = clean.split("\n")
    loop_re = re.compile(r"^\s*(for|while)\b|\.(forEach|map|filter|reduce)\s*\(")
    if language == "python":
        stack, best = [], 0
        for line in lines:
            if not line.strip():
                continue
            indent = len(line) - len(line.lstrip())
            while stack and stack[-1] >= indent:
                stack.pop()
            if loop_re.search(line) or re.search(r"\bfor\b.+\bin\b", line):
                stack.append(indent)
                best = max(best, len(stack))
        return best

    # Brace languages: track brace depth at which each loop opened.
    depth, loop_depths, best, pending = 0, [], 0, False
    for line in lines:
        if loop_re.search(line):
            pending = True
            if "{" not in line:  # single-statement loop body
                best = max(best, len(loop_depths) + 1)
        for ch in line:
            if ch == "{":
                depth += 1
                if pending:
                    loop_depths.append(depth)
                    best = max(best, len(loop_depths))
                    pending = False
            elif ch == "}":
                if loop_depths and loop_depths[-1] == depth:
                    loop_depths.pop()
                depth -= 1
        if pending and "{" not in line and not line.strip().endswith(")"):
            pending = False
    return best


SECURITY_RULES = [
    (r"\b(gets|strcpy|strcat|sprintf)\s*\(", "Unsafe buffer function", "critical",
     "Writes without a length check and can overflow.", "Use fgets, strncpy/strlcpy or snprintf."),
    (r"\b(eval|exec)\s*\(", "Dynamic code execution", "high",
     "Running strings as code allows injection.", "Avoid eval/exec; parse input explicitly."),
    (r"\b(system|popen)\s*\(|subprocess\.\w+\([^)]*shell\s*=\s*True|os\.system\s*\(", "Shell command execution", "high",
     "Shell commands built from input allow command injection.", "Pass arguments as a list without a shell."),
    (r"(password|passwd|secret|api_?key|token)\s*[:=]\s*[\"'][^\"']{4,}[\"']", "Hardcoded secret", "high",
     "Credentials in source end up in version control.", "Load secrets from environment variables."),
    (r"(SELECT|INSERT|UPDATE|DELETE)[^;\n]*[\"']\s*(\+|%|\.format|\$\{)", "Possible SQL injection", "high",
     "Query text is built by string concatenation.", "Use parameterized queries."),
    (r"\.innerHTML\s*=|dangerouslySetInnerHTML|document\.write\s*\(", "Possible XSS", "medium",
     "Inserting raw HTML can run injected scripts.", "Use textContent or sanitize the HTML."),
    (r"\bpickle\.loads?\s*\(|yaml\.load\s*\((?![^)]*Loader)", "Unsafe deserialization", "high",
     "Deserializing untrusted data can execute code.", "Use json or yaml.safe_load."),
]


def static_review(code, language):
    lines = code.split("\n")
    clean = _strip_strings_and_comments(code, language)
    errors = [] if language in ("html", "sql") else _bracket_errors(clean)

    security = []
    for pattern, name, severity, description, remediation in SECURITY_RULES:
        for idx, line in enumerate(lines, 1):
            if re.search(pattern, line, re.IGNORECASE if name in ("Hardcoded secret", "Possible SQL injection") else 0):
                security.append({"vulnerability": name, "severity": severity, "line": idx,
                                 "description": description, "remediation": remediation})
                break

    depth = _loop_depth(clean, language)
    inefficient = []
    if depth >= 3:
        time_c = "O(n³) - three nested loops"
        inefficient.append("Three levels of nested loops")
    elif depth == 2:
        time_c = "O(n²) - nested loops"
        inefficient.append("Nested loops; a hash map or sorting may help")
    elif depth == 1:
        time_c = "O(n) - single loop"
    elif re.search(r"\b(sum|sorted|max|min|len|range)\s*\(|\.sort\s*\(|\.(map|filter|reduce)\s*\(", clean):
        time_c = "O(n) or more - built-in iteration"
    else:
        time_c = "O(1) - no loops found"

    space_c = (
        "O(n) - allocates collections"
        if re.search(r"\b(vector|ArrayList|HashMap|dict|list|set|new\s+\w+\[|malloc|\[\s*\]|\{\s*\})", clean)
        else "O(1) - no collections allocated"
    )

    suggestions, notes = [], []
    long_lines = [i for i, l in enumerate(lines, 1) if len(l) > 120]
    if long_lines:
        notes.append(f"{len(long_lines)} line(s) longer than 120 characters")
    if len(lines) > 150:
        suggestions.append({"title": "Split into smaller functions", "problem": f"{len(lines)} lines in one file",
                            "solution": "Move separate responsibilities into their own functions", "line": None})
    for idx, line in enumerate(lines, 1):
        if re.search(r"\b(TODO|FIXME|XXX)\b", line):
            suggestions.append({"title": "Resolve TODO", "problem": line.strip()[:80],
                                "solution": "Finish or remove the pending work", "line": idx})
            break
    if language == "python" and re.search(r"^\s*except\s*:", code, re.M):
        idx = next(i for i, l in enumerate(lines, 1) if re.match(r"^\s*except\s*:", l))
        suggestions.append({"title": "Avoid bare except", "problem": "Catches every exception, including exits",
                            "solution": "Catch the specific exception types", "line": idx})
    if language in ("javascript", "typescript") and re.search(r"(?<![=!])==(?!=)", clean):
        idx = next((i for i, l in enumerate(clean.split("\n"), 1) if re.search(r"(?<![=!])==(?!=)", l)), None)
        suggestions.append({"title": "Use strict equality", "problem": "== converts types before comparing",
                            "solution": "Use === and !==", "line": idx})
    if language == "javascript" and re.search(r"\bvar\s", clean):
        idx = next((i for i, l in enumerate(clean.split("\n"), 1) if re.search(r"\bvar\s", l)), None)
        suggestions.append({"title": "Prefer let/const", "problem": "var is function-scoped and hoisted",
                            "solution": "Use const by default and let when reassigning", "line": idx})

    return normalize(
        {
            "summary": f"Basic static check of {len(lines)} lines. Connect the AI for a full review.",
            "time_complexity": time_c,
            "space_complexity": space_c,
            "inefficient_operations": inefficient,
            "errors": errors,
            "security_analysis": security,
            "suggestions": suggestions,
            "readability_notes": notes,
            "optimized_code": "",
            "optimization": {},
        },
        code,
    )


# ---------- public ----------

def _with_fallback(code, language, exc):
    result = static_review(code, language)
    result.update(engine="basic", is_ai_generated=False, notice=f"{exc.message}. Showing a basic check.",
                  notice_code=exc.code, cached=False)
    return result


def analyze_stream(code, language):
    """
    Yield events for a streaming review:
      {"type": "delta", "text": "..."}  raw JSON text as the model writes it
      {"type": "result", "data": {...}} the final normalized analysis (always last)
    """
    key = _cache_key(code, language)
    cached = _cache_get(key)
    if cached:
        cached["cached"] = True
        yield {"type": "result", "data": cached}
        return

    try:
        client = _client()
        from google.genai import types

        stream = client.models.generate_content_stream(
            model=GEMINI_MODEL,
            contents=PROMPT.format(language=language, numbered=_number_lines(code)),
            config=types.GenerateContentConfig(response_mime_type="application/json", temperature=0.2),
        )
        parts = []
        for chunk in stream:
            text = getattr(chunk, "text", None) or ""
            if text:
                parts.append(text)
                yield {"type": "delta", "text": text}
        try:
            raw = _parse_json("".join(parts))
        except ValueError:
            raise AIUnavailable("ai_bad_response", "AI returned an unreadable answer")
        result = normalize(raw, code)
        result.update(engine="ai", is_ai_generated=True, notice=None, notice_code=None)
        _cache_put(key, result)
        result["cached"] = False
        yield {"type": "result", "data": result}
    except AIUnavailable as exc:
        yield {"type": "result", "data": _with_fallback(code, language, exc)}
    except Exception as exc:
        config.log.warning("Gemini stream failed: %s", exc)
        yield {"type": "result", "data": _with_fallback(code, language, _friendly_error(exc))}


CHAT_SYSTEM = """You help a developer understand and improve their {language} code.
Answer in plain, short paragraphs. Use fenced code blocks for code. Be specific to the code below.
If the question isn't about programming, politely steer back to the code.

File: {path}
{selection}
Code (line numbers are for reference only):
{numbered}
"""


def chat_stream(code, language, question, history=None, path="", selection=""):
    """Yield {"type": "delta", "text"} events, then {"type": "done"} or {"type": "error", "message"}."""
    try:
        client = _client()
        from google.genai import types

        contents = []
        for msg in (history or [])[-10:]:
            if isinstance(msg, dict) and msg.get("role") in ("user", "assistant") and isinstance(msg.get("text"), str):
                role = "user" if msg["role"] == "user" else "model"
                contents.append(types.Content(role=role, parts=[types.Part(text=msg["text"][:4000])]))
        contents.append(types.Content(role="user", parts=[types.Part(text=question)]))

        sel = f"The user selected this part:\n```\n{selection[:4000]}\n```\n" if selection else ""
        stream = client.models.generate_content_stream(
            model=GEMINI_MODEL,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=CHAT_SYSTEM.format(language=language, path=path or "untitled",
                                                      selection=sel, numbered=_number_lines(code)),
                temperature=0.4,
            ),
        )
        for chunk in stream:
            text = getattr(chunk, "text", None) or ""
            if text:
                yield {"type": "delta", "text": text}
        yield {"type": "done"}
    except AIUnavailable as exc:
        yield {"type": "error", "message": exc.message, "code": exc.code}
    except Exception as exc:
        config.log.warning("Gemini chat failed: %s", exc)
        err = _friendly_error(exc)
        yield {"type": "error", "message": err.message, "code": err.code}


def analyze(code, language):
    key = _cache_key(code, language)
    cached = _cache_get(key)
    if cached:
        cached["cached"] = True
        return cached

    try:
        result = normalize(_ai_review(code, language), code)
        result.update(engine="ai", is_ai_generated=True, notice=None, notice_code=None)
        _cache_put(key, result)
    except AIUnavailable as exc:
        result = static_review(code, language)
        result.update(engine="basic", is_ai_generated=False, notice=f"{exc.message}. Showing a basic check.",
                      notice_code=exc.code)
    result["cached"] = False
    return result
