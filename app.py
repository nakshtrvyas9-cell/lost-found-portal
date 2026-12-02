"""Lost & Found Management System — full-stack web app with zero external dependencies.

Run:  python app.py        then open http://127.0.0.1:8000
"""

import json
import os
import re
import sqlite3
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "lost_found.db")
STATIC_DIR = os.path.join(BASE_DIR, "static")

# Bind address: 127.0.0.1 for local use. Render (and most PaaS) sets RENDER/PORT,
# so there we must listen on 0.0.0.0 or the platform's router can't reach us.
ON_PLATFORM = bool(os.environ.get("RENDER") or os.environ.get("PORT"))
HOST = os.environ.get("HOST", "0.0.0.0" if ON_PLATFORM else "127.0.0.1")
PORT = int(os.environ.get("PORT", "8000"))
# 4 MB request cap: photos are uploaded to Firebase Storage (URL only), but the
# local SQLite fallback still stores a data URL (validated at 1.5 MB below).
MAX_BODY = 4 * 1024 * 1024
MAX_PHOTO = 1_500_000

CSP = (
    "default-src 'self'; "
    # apis.google.com + accounts.google.com are required by "Continue with Google"
    "script-src 'self' https://www.gstatic.com https://apis.google.com; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src https://fonts.gstatic.com data:; "
    "img-src 'self' data: blob: http://127.0.0.1:* http://localhost:* "
    "https://*.googleapis.com https://*.firebasestorage.googleapis.com; "
    "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com "
    "https://*.firebasestorage.googleapis.com wss://*.firebasestorage.googleapis.com "
    "https://apis.google.com https://accounts.google.com "
    "http://127.0.0.1:* http://localhost:*; "
    "frame-src 'self' https://accounts.google.com https://*.firebaseapp.com "
    "http://127.0.0.1:* http://localhost:*; "
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
)

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": CSP,
}

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS users (
    user_id   INTEGER PRIMARY KEY AUTOINCREMENT,
    name      TEXT NOT NULL,
    email     TEXT NOT NULL,
    phone_no  TEXT,
    department TEXT
);
CREATE TABLE IF NOT EXISTS categories (
    category_id   INTEGER PRIMARY KEY AUTOINCREMENT,
    category_name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS lost_items (
    lost_id      INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(user_id),
    category_id  INTEGER NOT NULL REFERENCES categories(category_id),
    item_name    TEXT NOT NULL,
    description  TEXT NOT NULL,
    lost_date    TEXT NOT NULL,
    lost_location TEXT NOT NULL,
    status       TEXT,
    photo        TEXT
);
CREATE TABLE IF NOT EXISTS found_items (
    found_id     INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(user_id),
    category_id  INTEGER NOT NULL REFERENCES categories(category_id),
    item_name    TEXT NOT NULL,
    description  TEXT NOT NULL,
    found_date   TEXT NOT NULL,
    found_location TEXT,
    status       TEXT,
    photo        TEXT
);
CREATE TABLE IF NOT EXISTS matches (
    match_id    INTEGER PRIMARY KEY AUTOINCREMENT,
    lost_id     INTEGER NOT NULL REFERENCES lost_items(lost_id),
    found_id    INTEGER NOT NULL REFERENCES found_items(found_id),
    match_status TEXT NOT NULL,
    returned_date TEXT
);
"""

TABLE_FOR = {
    "lost": "lost_items",
    "found": "found_items",
    "matches": "matches",
    "users": "users",
    "categories": "categories",
}

ALLOWED = {
    "lost_items": {"user_id", "category_id", "item_name", "description",
                   "lost_date", "lost_location", "status", "photo"},
    "found_items": {"user_id", "category_id", "item_name", "description",
                    "found_date", "found_location", "status", "photo"},
    "matches": {"lost_id", "found_id", "match_status", "returned_date"},
    "users": {"name", "email", "phone_no", "department"},
    "categories": {"category_name"},
}

REQUIRED = {
    "lost_items": ("user_id", "category_id", "item_name", "lost_date", "lost_location"),
    "found_items": ("user_id", "category_id", "item_name", "found_date"),
    "matches": ("lost_id", "found_id"),
    "users": ("name", "email"),
    "categories": ("category_name",),
}

ID_COL = {
    "lost_items": "lost_id",
    "found_items": "found_id",
    "matches": "match_id",
    "users": "user_id",
    "categories": "category_id",
}

# ---- input validation -------------------------------------------------------
INT_FIELDS = {"user_id", "category_id", "lost_id", "found_id"}
DATE_FIELDS = {"lost_date", "found_date", "returned_date"}
STATUS_VALUES = {
    "lost_items": {"Lost", "Returned"},
    "found_items": {"Found", "Returned"},
    "matches": {"Pending", "Returned"},
}
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MAX_TEXT = {"item_name": 200, "description": 4000, "lost_location": 300,
            "found_location": 300, "name": 120, "email": 200, "phone_no": 40,
            "department": 120, "category_name": 80, "status": 20, "match_status": 20,
            "photo": MAX_PHOTO}


def validate(table, body, partial=False):
    """Return an error string, or None when the payload is acceptable."""
    for key, value in body.items():
        if key not in ALLOWED[table]:
            continue
        if key in INT_FIELDS:
            if value in (None, ""):
                if not partial:
                    return "Missing fields: " + key
                continue
            try:
                if int(value) <= 0:
                    raise ValueError
            except (TypeError, ValueError):
                return "Field %s must be a positive whole number" % key
        elif key in DATE_FIELDS:
            if value in (None, ""):
                continue
            if not (isinstance(value, str) and DATE_RE.match(value)):
                return "Field %s must be a date (YYYY-MM-DD)" % key
        elif key == "photo":
            if isinstance(value, str) and value.startswith("data:"):
                if len(value) > MAX_PHOTO:
                    return "Photo too large — please use an image under 1.5 MB"
            elif isinstance(value, str) and value and not value.startswith(("http://", "https://")):
                return "Field photo must be an image URL or data URL"
        elif key in STATUS_VALUES and value not in (None, ""):
            if value not in STATUS_VALUES[table]:
                return "Field %s has an invalid value" % key
        elif key == "email":
            if not (isinstance(value, str) and EMAIL_RE.match(value)):
                return "Field email is not a valid address"
        elif not isinstance(value, str):
            return "Field %s must be text" % key
        elif len(value) > MAX_TEXT.get(key, 300):
            return "Field %s is too long (max %d characters)" % (key, MAX_TEXT.get(key, 300))

    if partial:
        return None
    missing = [k for k in REQUIRED[table] if body.get(k) in (None, "")]
    if missing:
        return "Missing fields: " + ", ".join(missing)
    return None


def connect():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    conn = connect()
    conn.executescript(SCHEMA_SQL)
    # Older databases may not have the photo column yet.
    for table in ("lost_items", "found_items"):
        cols = [r[1] for r in conn.execute("PRAGMA table_info(%s)" % table)]
        if "photo" not in cols:
            conn.execute("ALTER TABLE %s ADD COLUMN photo TEXT" % table)
    conn.commit()
    conn.close()


def rows_to_list(rows):
    return [dict(r) for r in rows]


class Handler(BaseHTTPRequestHandler):
    server_version = "LostFound"
    sys_version = ""

    def _security_headers(self):
        for name, value in SECURITY_HEADERS.items():
            self.send_header(name, value)

    def send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._security_headers()
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        length = int(self.headers.get("Content-Length", 0) or 0)
        if not length:
            return {}
        if length > MAX_BODY:
            return {"__error__": "Request too large (max %d MB)" % (MAX_BODY // (1024 * 1024))}
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return {"__error__": "Malformed JSON body"}

    def serve_static(self, path):
        if path in ("/", ""):
            path = "/index.html"
        rel = os.path.normpath(path.lstrip("/")).replace("\\", "/")
        target = os.path.join(STATIC_DIR, *rel.split("/"))
        if not os.path.abspath(target).startswith(os.path.abspath(STATIC_DIR)):
            return self.send_json({"error": "Forbidden"}, 403)
        if not os.path.isfile(target):
            return self.send_json({"error": "Not found"}, 404)
        ext = os.path.splitext(target)[1].lower()
        mime = {".html": "text/html", ".css": "text/css", ".js": "application/javascript",
                ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon"}.get(ext, "application/octet-stream")
        with open(target, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control",
                         "no-cache" if ext in (".html", ".js", ".css") else "public, max-age=3600")
        self._security_headers()
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            # Used by Render / load balancers as a health check.
            return self.send_json({"status": "ok", "service": "lost-found"})
        if parsed.path.startswith("/api/"):
            return self.api_get(parsed.path, parse_qs(parsed.query))
        return self.serve_static(parsed.path)

    def api_get(self, path, q):
        conn = connect()
        try:
            def param(name, default=""):
                return q.get(name, [default])[0]

            if path == "/api/dashboard":
                counts = dict(conn.execute("""
                    SELECT
                      (SELECT COUNT(*) FROM lost_items)  AS lost,
                      (SELECT COUNT(*) FROM found_items) AS found,
                      (SELECT COUNT(*) FROM matches WHERE match_status='Pending')  AS pending,
                      (SELECT COUNT(*) FROM matches WHERE match_status='Returned') AS returned,
                      (SELECT COUNT(*) FROM users)       AS users,
                      (SELECT COUNT(*) FROM categories)  AS categories
                """).fetchone())
                recent_lost = rows_to_list(conn.execute("""
                    SELECT l.lost_id, l.item_name, l.lost_location, l.lost_date, l.status,
                           c.category_name, u.name AS user_name
                    FROM lost_items l JOIN categories c ON l.category_id=c.category_id
                    JOIN users u ON l.user_id=u.user_id ORDER BY l.lost_id DESC LIMIT 5
                """).fetchall())
                recent_found = rows_to_list(conn.execute("""
                    SELECT f.found_id, f.item_name, f.found_location, f.found_date, f.status,
                           c.category_name, u.name AS user_name
                    FROM found_items f JOIN categories c ON f.category_id=c.category_id
                    JOIN users u ON f.user_id=u.user_id ORDER BY f.found_id DESC LIMIT 5
                """).fetchall())
                by_category = rows_to_list(conn.execute("""
                    SELECT c.category_name,
                      (SELECT COUNT(*) FROM lost_items l WHERE l.category_id=c.category_id) AS lost,
                      (SELECT COUNT(*) FROM found_items f WHERE f.category_id=c.category_id) AS found
                    FROM categories c ORDER BY c.category_id
                """).fetchall())
                return self.send_json({"counts": counts, "recent_lost": recent_lost,
                                       "recent_found": recent_found, "by_category": by_category})

            if path in ("/api/lost", "/api/found"):
                is_lost = path == "/api/lost"
                table = "lost_items" if is_lost else "found_items"
                loc_col = "lost_location" if is_lost else "found_location"
                id_col = "lost_id" if is_lost else "found_id"
                where, params = [], []
                search = param("search").strip()
                category = param("category")
                status = param("status")
                if search:
                    where.append("(i.item_name LIKE ? OR i.description LIKE ? OR i.%s LIKE ?)" % loc_col)
                    params += ["%" + search + "%"] * 3
                if category:
                    where.append("i.category_id = ?")
                    params.append(category)
                if status:
                    where.append("i.status = ?")
                    params.append(status)
                sql = """
                    SELECT i.*, u.name AS user_name, c.category_name
                    FROM %s i
                    JOIN users u ON i.user_id=u.user_id
                    JOIN categories c ON i.category_id=c.category_id
                """ % table
                if where:
                    sql += " WHERE " + " AND ".join(where)
                sql += " ORDER BY i.%s DESC" % id_col
                return self.send_json(rows_to_list(conn.execute(sql, params).fetchall()))

            if path == "/api/matches":
                return self.send_json(rows_to_list(conn.execute("""
                    SELECT m.match_id, m.match_status, m.returned_date,
                           l.lost_id, l.item_name AS lost_item, l.lost_location, l.lost_date,
                           f.found_id, f.item_name AS found_item, f.found_location, f.found_date,
                           lc.category_name, ul.name AS lost_by, uf.name AS found_by
                    FROM matches m
                    JOIN lost_items l ON m.lost_id=l.lost_id
                    JOIN found_items f ON m.found_id=f.found_id
                    JOIN categories lc ON l.category_id=lc.category_id
                    JOIN users ul ON l.user_id=ul.user_id
                    JOIN users uf ON f.user_id=uf.user_id
                    ORDER BY m.match_id DESC
                """).fetchall()))

            if path == "/api/lookup":
                return self.send_json({
                    "users": rows_to_list(conn.execute("SELECT user_id,name FROM users ORDER BY user_id").fetchall()),
                    "categories": rows_to_list(conn.execute("SELECT category_id,category_name FROM categories ORDER BY category_id").fetchall()),
                    "lost": rows_to_list(conn.execute("SELECT l.lost_id,l.item_name,c.category_name FROM lost_items l JOIN categories c ON l.category_id=c.category_id ORDER BY l.lost_id DESC").fetchall()),
                    "found": rows_to_list(conn.execute("SELECT f.found_id,f.item_name,c.category_name FROM found_items f JOIN categories c ON f.category_id=c.category_id ORDER BY f.found_id DESC").fetchall()),
                })

            if path in ("/api/users", "/api/categories"):
                table = TABLE_FOR[path.split("/")[-1]]
                order = "user_id" if table == "users" else "category_id"
                return self.send_json(rows_to_list(conn.execute(
                    "SELECT * FROM %s ORDER BY %s" % (table, order)).fetchall()))

            return self.send_json({"error": "Unknown endpoint"}, 404)
        finally:
            conn.close()

    def do_POST(self):
        path = urlparse(self.path).path
        table = TABLE_FOR.get(path.replace("/api/", ""))
        if not table:
            return self.send_json({"error": "Unknown endpoint"}, 404)
        body = self.read_json()
        if "__error__" in body:
            status = 413 if "too large" in body["__error__"] else 400
            return self.send_json({"error": body["__error__"]}, status)
        if table == "lost_items":
            body.setdefault("description", "")
            body.setdefault("status", "Lost")
        elif table == "found_items":
            body.setdefault("description", "")
            body.setdefault("found_location", "")
            body.setdefault("status", "Found")
        elif table == "matches":
            body.setdefault("match_status", "Pending")
            body.setdefault("returned_date", None)
        err = validate(table, body)
        if err:
            return self.send_json({"error": err}, 400)
        clean = {k: v for k, v in body.items() if k in ALLOWED[table]}
        cols = ", ".join(clean)
        marks = ", ".join("?" for _ in clean)
        conn = connect()
        try:
            cur = conn.execute("INSERT INTO %s (%s) VALUES (%s)" % (table, cols, marks),
                               list(clean.values()))
            conn.commit()
            row = conn.execute("SELECT * FROM %s WHERE rowid=?" % table, (cur.lastrowid,)).fetchone()
            return self.send_json(dict(row), 201)
        except sqlite3.IntegrityError as exc:
            return self.send_json({"error": "Invalid reference or duplicate: " + str(exc)}, 400)
        finally:
            conn.close()

    def do_PUT(self):
        parts = urlparse(self.path).path.strip("/").split("/")
        if len(parts) != 3 or parts[0] != "api":
            return self.send_json({"error": "Unknown endpoint"}, 404)
        table = TABLE_FOR.get(parts[1])
        if not table or not parts[2].isdigit():
            return self.send_json({"error": "Unknown endpoint"}, 404)
        body = self.read_json()
        if "__error__" in body:
            status = 413 if "too large" in body["__error__"] else 400
            return self.send_json({"error": body["__error__"]}, status)
        err = validate(table, body, partial=True)
        if err:
            return self.send_json({"error": err}, 400)
        clean = {k: v for k, v in body.items() if k in ALLOWED[table]}
        if not clean:
            return self.send_json({"error": "Nothing to update"}, 400)
        assignments = ", ".join("%s=?" % k for k in clean)
        conn = connect()
        try:
            cur = conn.execute("UPDATE %s SET %s WHERE %s=?" % (table, assignments, ID_COL[table]),
                               list(clean.values()) + [parts[2]])
            conn.commit()
            if cur.rowcount == 0:
                return self.send_json({"error": "Record not found"}, 404)
            row = conn.execute("SELECT * FROM %s WHERE %s=?" % (table, ID_COL[table]),
                               (parts[2],)).fetchone()
            if not row:
                return self.send_json({"error": "Record not found"}, 404)
            return self.send_json(dict(row))
        except sqlite3.IntegrityError as exc:
            return self.send_json({"error": "Invalid reference: " + str(exc)}, 400)
        finally:
            conn.close()

    def do_DELETE(self):
        parts = urlparse(self.path).path.strip("/").split("/")
        if len(parts) != 3 or parts[0] != "api":
            return self.send_json({"error": "Unknown endpoint"}, 404)
        table = TABLE_FOR.get(parts[1])
        if not table or not parts[2].isdigit():
            return self.send_json({"error": "Unknown endpoint"}, 404)
        conn = connect()
        try:
            cur = conn.execute("DELETE FROM %s WHERE %s=?" % (table, ID_COL[table]), (parts[2],))
            conn.commit()
            if cur.rowcount == 0:
                return self.send_json({"error": "Record not found"}, 404)
            return self.send_json({"deleted": True})
        except sqlite3.IntegrityError:
            return self.send_json({"error": "Cannot delete: this record is still referenced"}, 400)
        finally:
            conn.close()

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))


if __name__ == "__main__":
    init_db()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    print("Lost & Found website running at http://%s:%d" % (HOST, PORT))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
        server.server_close()
