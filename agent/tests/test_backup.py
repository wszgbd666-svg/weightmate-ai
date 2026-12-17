"""Backup script: online copy of a SQLite file plus retention pruning."""
from __future__ import annotations

import importlib.util
import pathlib
import sqlite3

SCRIPT = pathlib.Path(__file__).resolve().parent.parent / "scripts" / "backup_db.py"
spec = importlib.util.spec_from_file_location("backup_db", SCRIPT)
backup_db = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(backup_db)


def _make_db(path: pathlib.Path) -> None:
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT)")
    conn.execute("INSERT INTO users (username) VALUES ('demo')")
    conn.commit()
    conn.close()


def test_backup_copies_data_and_prunes_old_files(tmp_path):
    db = tmp_path / "agent.db"
    _make_db(db)
    out = tmp_path / "backups"

    first = backup_db.backup_database(db, out, stamp="20261217-010000")
    second = backup_db.backup_database(db, out, stamp="20261217-020000")
    third = backup_db.backup_database(db, out, stamp="20261217-030000")
    assert first.exists() and second.exists() and third.exists()

    # the copy is a real, readable SQLite database with the row
    conn = sqlite3.connect(third)
    assert conn.execute("SELECT username FROM users").fetchall() == [("demo",)]
    conn.close()

    removed = backup_db.prune_backups(out, "agent", keep=2)
    assert sorted(p.name for p in removed) == ["agent-20261217-010000.db"]
    remaining = sorted(p.name for p in out.glob("agent-*.db"))
    assert remaining == ["agent-20261217-020000.db", "agent-20261217-030000.db"]


def test_missing_database_returns_nonzero(tmp_path):
    assert backup_db.main(["--db", str(tmp_path / "nope.db"), "--out-dir", str(tmp_path / "b")]) == 2


def test_cli_writes_backup(tmp_path):
    db = tmp_path / "agent.db"
    _make_db(db)
    out = tmp_path / "b"
    assert backup_db.main(["--db", str(db), "--out-dir", str(out), "--keep", "3"]) == 0
    assert len(list(out.glob("agent-*.db"))) == 1
