"""SQLite persistence: check log, slot lifecycle, alert log, small key/value state."""
from __future__ import annotations

import json
import sqlite3
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from .models import CheckResult, Slot

SCHEMA = """
CREATE TABLE IF NOT EXISTS checks (
  id INTEGER PRIMARY KEY, watch_id TEXT, provider TEXT, ts TEXT, status TEXT,
  n_raw INTEGER, n_matched INTEGER, duration_ms INTEGER, message TEXT);
CREATE INDEX IF NOT EXISTS ix_checks_watch_ts ON checks(watch_id, ts);
CREATE INDEX IF NOT EXISTS ix_checks_provider_ts ON checks(provider, ts);
CREATE TABLE IF NOT EXISTS slots (
  id INTEGER PRIMARY KEY, watch_id TEXT, slot_key TEXT, label TEXT,
  first_seen TEXT, last_seen TEXT, gone_at TEXT);
CREATE INDEX IF NOT EXISTS ix_slots_active ON slots(watch_id, gone_at);
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY, watch_id TEXT, ts TEXT, kind TEXT, payload TEXT, channel TEXT, ok INTEGER);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
"""


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


class Store:
    def __init__(self, path: str | Path):
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(str(path), check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)
        self.db.commit()

    # ---- checks -------------------------------------------------------
    def record_check(self, watch_id: str, provider: str, r: CheckResult, n_matched: int, ts: datetime) -> None:
        self.db.execute(
            "INSERT INTO checks(watch_id,provider,ts,status,n_raw,n_matched,duration_ms,message) VALUES (?,?,?,?,?,?,?,?)",
            (watch_id, provider, _iso(ts), r.status.value, len(r.slots), n_matched, r.duration_ms, r.message[:500]),
        )
        self.db.commit()

    def checks_since(self, provider: str, since: datetime) -> int:
        row = self.db.execute(
            "SELECT COUNT(*) FROM checks WHERE provider=? AND ts>=?", (provider, _iso(since))
        ).fetchone()
        return int(row[0])

    def last_checks(self, watch_id: str, n: int = 1) -> list[sqlite3.Row]:
        return self.db.execute(
            "SELECT * FROM checks WHERE watch_id=? ORDER BY ts DESC LIMIT ?", (watch_id, n)
        ).fetchall()

    def status_counts(self, since: datetime) -> dict[str, Counter]:
        out: dict[str, Counter] = {}
        for r in self.db.execute("SELECT watch_id, status FROM checks WHERE ts>=?", (_iso(since),)):
            out.setdefault(r["watch_id"], Counter())[r["status"]] += 1
        return out

    # ---- slot lifecycle -----------------------------------------------
    def active_keys(self, watch_id: str) -> set[str]:
        rows = self.db.execute("SELECT slot_key FROM slots WHERE watch_id=? AND gone_at IS NULL", (watch_id,))
        return {r[0] for r in rows}

    def mark_seen(self, watch_id: str, slots: list[Slot], ts: datetime) -> None:
        active = self.active_keys(watch_id)
        for s in slots:
            k = s.key()
            if k in active:
                self.db.execute(
                    "UPDATE slots SET last_seen=? WHERE watch_id=? AND slot_key=? AND gone_at IS NULL",
                    (_iso(ts), watch_id, k),
                )
            else:
                self.db.execute(
                    "INSERT INTO slots(watch_id,slot_key,label,first_seen,last_seen) VALUES (?,?,?,?,?)",
                    (watch_id, k, s.label(), _iso(ts), _iso(ts)),
                )
        self.db.commit()

    def mark_gone(self, watch_id: str, keys: list[str], ts: datetime) -> None:
        for k in keys:
            self.db.execute(
                "UPDATE slots SET gone_at=? WHERE watch_id=? AND slot_key=? AND gone_at IS NULL",
                (_iso(ts), watch_id, k),
            )
        self.db.commit()

    def release_hours(self, watch_id: str | None, tz: str, days: int = 60) -> Counter:
        """Histogram of local hour-of-day when matching slots first appeared."""
        since = utcnow() - timedelta(days=days)
        q = "SELECT first_seen FROM slots WHERE first_seen>=?"
        args: list = [_iso(since)]
        if watch_id:
            q += " AND watch_id=?"
            args.append(watch_id)
        z = ZoneInfo(tz)
        return Counter(datetime.fromisoformat(r[0]).astimezone(z).hour for r in self.db.execute(q, args))

    def slot_lifetimes_minutes(self, watch_id: str | None, days: int = 60) -> list[float]:
        """How long slots stayed visible before vanishing — tells you how fast you must act."""
        since = utcnow() - timedelta(days=days)
        q = "SELECT first_seen, gone_at FROM slots WHERE gone_at IS NOT NULL AND first_seen>=?"
        args: list = [_iso(since)]
        if watch_id:
            q += " AND watch_id=?"
            args.append(watch_id)
        return [
            (datetime.fromisoformat(b) - datetime.fromisoformat(a)).total_seconds() / 60
            for a, b in self.db.execute(q, args)
        ]

    # ---- alerts -------------------------------------------------------
    def record_alert(self, watch_id: str, kind: str, payload: dict, channel: str, ok: bool, ts: datetime) -> None:
        self.db.execute(
            "INSERT INTO alerts(watch_id,ts,kind,payload,channel,ok) VALUES (?,?,?,?,?,?)",
            (watch_id, _iso(ts), kind, json.dumps(payload, default=str), channel, int(ok)),
        )
        self.db.commit()

    def last_alert_ts(self, watch_id: str, kinds: tuple[str, ...]) -> datetime | None:
        marks = ",".join("?" * len(kinds))
        row = self.db.execute(
            f"SELECT MAX(ts) FROM alerts WHERE watch_id=? AND kind IN ({marks})", (watch_id, *kinds)
        ).fetchone()
        return datetime.fromisoformat(row[0]) if row and row[0] else None

    # ---- kv -----------------------------------------------------------
    def get(self, k: str, default: str | None = None) -> str | None:
        row = self.db.execute("SELECT v FROM kv WHERE k=?", (k,)).fetchone()
        return row[0] if row else default

    def set(self, k: str, v: str | None) -> None:
        if v is None:
            self.db.execute("DELETE FROM kv WHERE k=?", (k,))
        else:
            self.db.execute("INSERT INTO kv(k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (k, v))
        self.db.commit()
