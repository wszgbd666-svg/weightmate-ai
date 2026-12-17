"""Online backup of the agent SQLite database with simple retention.

Uses sqlite3's online backup API, so it is safe to run while the service is
writing (no need to stop uvicorn). Example (from /opt/weightmate-agent):

    python3 scripts/backup_db.py --db agent.db --out-dir backups --keep 7

Restore: stop the service, copy the chosen backup over agent.db, start again.
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
import time
from pathlib import Path


def backup_database(db_path: Path, out_dir: Path, stamp: str | None = None) -> Path:
    """Copy db_path into out_dir/agent-<stamp>.db using SQLite's backup API."""
    db_path = Path(db_path)
    out_dir = Path(out_dir)
    if not db_path.exists():
        raise FileNotFoundError(f"database not found: {db_path}")
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = stamp or time.strftime("%Y%m%d-%H%M%S")
    target = out_dir / f"{db_path.stem}-{stamp}.db"
    if target.exists():
        target.unlink()
    src = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    dst = sqlite3.connect(target.as_posix())
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()
    return target


def prune_backups(out_dir: Path, stem: str, keep: int = 7) -> list[Path]:
    """Keep the newest `keep` backups for this db stem, delete the rest."""
    out_dir = Path(out_dir)
    if keep < 1:
        keep = 1
    files = sorted(out_dir.glob(f"{stem}-*.db"), key=lambda p: (p.stat().st_mtime, p.name), reverse=True)
    removed: list[Path] = []
    for old in files[keep:]:
        old.unlink(missing_ok=True)
        removed.append(old)
    return removed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Online backup for the WeightMate agent SQLite database")
    parser.add_argument("--db", default="agent.db", help="path to the SQLite database (default: agent.db)")
    parser.add_argument("--out-dir", default="backups", help="directory for backup files (default: backups)")
    parser.add_argument("--keep", type=int, default=7, help="number of backups to keep (default: 7)")
    args = parser.parse_args(argv)
    db_path = Path(args.db)
    try:
        target = backup_database(db_path, Path(args.out_dir))
    except FileNotFoundError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    removed = prune_backups(Path(args.out_dir), db_path.stem, args.keep)
    print(f"backup written: {target} ({target.stat().st_size} bytes); pruned {len(removed)} old backup(s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
