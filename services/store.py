"""SQLite storage for Feather: history, phrasebook and settings.

One small file-based database (data/feather.db). No server needed.
"""
from __future__ import annotations

import json
import os
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

DB_PATH = Path(os.getenv("FEATHER_DB", "data/feather.db"))

DEFAULT_SETTINGS = {
    "default_from": "ta",       # language you usually speak
    "default_to": "en",         # language you usually translate into
    "tone": "neutral",          # neutral | casual | formal | polite
    "auto_play": True,          # speak the translation automatically
    "speech_speed": 1.0,        # 0.7 .. 1.3
    "save_history": True,       # turn off for privacy
    "show_romanized": True,     # show Roman-script reading for non-Latin text
    "back_check": False,        # translate result back to verify meaning
    "theme": "ocean",
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    src_lang TEXT NOT NULL,
    tgt_lang TEXT NOT NULL,
    src_text TEXT NOT NULL,
    tgt_text TEXT NOT NULL,
    latency_ms INTEGER,
    favorite INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_history_ts ON history(ts DESC);

CREATE TABLE IF NOT EXISTS phrases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL DEFAULT 'General',
    src_lang TEXT NOT NULL,
    tgt_lang TEXT NOT NULL,
    src_text TEXT NOT NULL,
    tgt_text TEXT NOT NULL,
    use_count INTEGER NOT NULL DEFAULT 0,
    created REAL NOT NULL,
    UNIQUE(src_lang, tgt_lang, src_text)
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""


@contextmanager
def _conn():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    try:
        yield con
        con.commit()
    finally:
        con.close()


def init_db() -> None:
    with _conn() as con:
        con.executescript(SCHEMA)


# ---------------------------------------------------------------- history
def add_history(src_lang, tgt_lang, src_text, tgt_text, latency_ms=None) -> int:
    with _conn() as con:
        cur = con.execute(
            "INSERT INTO history (ts, src_lang, tgt_lang, src_text, tgt_text, latency_ms)"
            " VALUES (?,?,?,?,?,?)",
            (time.time(), src_lang, tgt_lang, src_text, tgt_text, latency_ms),
        )
        return cur.lastrowid


def list_history(q="", favorites_only=False, limit=50, offset=0):
    sql, args = "SELECT * FROM history WHERE 1=1", []
    if q:
        sql += " AND (src_text LIKE ? OR tgt_text LIKE ?)"
        args += [f"%{q}%", f"%{q}%"]
    if favorites_only:
        sql += " AND favorite = 1"
    sql += " ORDER BY ts DESC LIMIT ? OFFSET ?"
    args += [limit, offset]
    with _conn() as con:
        return [dict(r) for r in con.execute(sql, args)]


def toggle_favorite(item_id: int):
    with _conn() as con:
        con.execute("UPDATE history SET favorite = 1 - favorite WHERE id = ?", (item_id,))
        row = con.execute("SELECT * FROM history WHERE id = ?", (item_id,)).fetchone()
        return dict(row) if row else None


def get_history_item(item_id: int):
    with _conn() as con:
        row = con.execute("SELECT * FROM history WHERE id = ?", (item_id,)).fetchone()
        return dict(row) if row else None


def delete_history(item_id: int | None = None, keep_favorites: bool = True) -> int:
    with _conn() as con:
        if item_id is not None:
            return con.execute("DELETE FROM history WHERE id = ?", (item_id,)).rowcount
        sql = "DELETE FROM history" + (" WHERE favorite = 0" if keep_favorites else "")
        return con.execute(sql).rowcount


def stats():
    with _conn() as con:
        total = con.execute("SELECT COUNT(*) c FROM history").fetchone()["c"]
        avg = con.execute("SELECT AVG(latency_ms) a FROM history WHERE latency_ms IS NOT NULL").fetchone()["a"]
        pairs = [
            dict(r) for r in con.execute(
                "SELECT src_lang, tgt_lang, COUNT(*) n FROM history "
                "GROUP BY src_lang, tgt_lang ORDER BY n DESC LIMIT 5"
            )
        ]
        return {"total": total, "avg_latency_ms": round(avg) if avg else None, "top_pairs": pairs}


# --------------------------------------------------------------- phrasebook
def add_phrase(category, src_lang, tgt_lang, src_text, tgt_text):
    with _conn() as con:
        con.execute(
            "INSERT OR IGNORE INTO phrases (category, src_lang, tgt_lang, src_text, tgt_text, created)"
            " VALUES (?,?,?,?,?,?)",
            (category or "General", src_lang, tgt_lang, src_text, tgt_text, time.time()),
        )
        row = con.execute(
            "SELECT * FROM phrases WHERE src_lang=? AND tgt_lang=? AND src_text=?",
            (src_lang, tgt_lang, src_text),
        ).fetchone()
        return dict(row)


def list_phrases(category=None):
    sql, args = "SELECT * FROM phrases", []
    if category:
        sql += " WHERE category = ?"
        args.append(category)
    sql += " ORDER BY use_count DESC, created DESC"
    with _conn() as con:
        return [dict(r) for r in con.execute(sql, args)]


def phrase_categories():
    with _conn() as con:
        return [r["category"] for r in con.execute(
            "SELECT DISTINCT category FROM phrases ORDER BY category")]


def use_phrase(phrase_id: int):
    with _conn() as con:
        con.execute("UPDATE phrases SET use_count = use_count + 1 WHERE id = ?", (phrase_id,))
        row = con.execute("SELECT * FROM phrases WHERE id = ?", (phrase_id,)).fetchone()
        return dict(row) if row else None


def delete_phrase(phrase_id: int) -> int:
    with _conn() as con:
        return con.execute("DELETE FROM phrases WHERE id = ?", (phrase_id,)).rowcount


# ----------------------------------------------------------------- settings
def get_settings() -> dict:
    with _conn() as con:
        saved = {r["key"]: json.loads(r["value"]) for r in con.execute("SELECT * FROM settings")}
    return {**DEFAULT_SETTINGS, **saved}


def update_settings(patch: dict) -> dict:
    clean = {k: v for k, v in patch.items() if k in DEFAULT_SETTINGS}
    with _conn() as con:
        for k, v in clean.items():
            con.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (k, json.dumps(v)),
            )
    return get_settings()


def reset_settings() -> dict:
    with _conn() as con:
        con.execute("DELETE FROM settings")
    return dict(DEFAULT_SETTINGS)