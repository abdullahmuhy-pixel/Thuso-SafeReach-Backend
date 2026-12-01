import asyncio
import random
from collections import Counter
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest

from slotwatch.config import AppConfig, ConfigError, Filters, ProviderLimits, Schedule, in_window, substitute_env
from slotwatch.detector import diff
from slotwatch.engine import Engine
from slotwatch.filters import apply_filters
from slotwatch.insights import suggest_hot_windows
from slotwatch.models import CheckResult, CheckStatus, Slot
from slotwatch.providers import registry
from slotwatch.scheduler import next_delay
from slotwatch.store import Store

MAD = ZoneInfo("Europe/Madrid")


# ---- config --------------------------------------------------------------
def test_env_substitution(monkeypatch):
    monkeypatch.setenv("A", "x")
    assert substitute_env("${A}/${B:-def}") == "x/def"
    with pytest.raises(ConfigError):
        substitute_env("${NOPE_NOT_SET}")


def test_window_wraps_midnight():
    assert in_window(time(23, 50), "23:30-07:00") and in_window(time(6, 59), "23:30-07:00")
    assert not in_window(time(7, 0), "23:30-07:00")


# ---- filters -------------------------------------------------------------
def test_filters():
    today = date(2026, 12, 1)  # Tuesday
    slots = [
        Slot("CNP Aluche", date(2026, 12, 3), time(9, 0)),      # Thu, in range
        Slot("CNP Alcalá", date(2026, 12, 3), time(9, 0)),      # excluded office
        Slot("CNP Aluche", date(2026, 12, 30), time(9, 0)),     # beyond 21 days
        Slot("CNP Aluche", date(2026, 12, 5), time(9, 0)),      # Saturday
        Slot("CNP Aluche", date(2026, 12, 4), time(14, 0)),     # after 13:00
        Slot("CNP Getafe"),                                     # no date -> kept
    ]
    f = Filters(offices_exclude=["alcala"], within_days=21, weekdays=[0, 1, 2, 3, 4], time_to=time(13))
    assert [s.key() for s in apply_filters(slots, f, today)] == [slots[0].key(), slots[5].key()]


# ---- detector ------------------------------------------------------------
def test_diff():
    a, b, c = Slot("A"), Slot("B"), Slot("C")
    d = diff({a.key(), b.key()}, [b, c, c])
    assert d.new == [c] and d.still == [b] and d.gone == [a.key()]


# ---- scheduler (numbers verified) -----------------------------------------
LIM = ProviderLimits(min_interval_minutes=5, min_gap_seconds=90, max_checks_per_day=150)


def test_delay_normal_within_jitter_and_floor():
    s = Schedule(interval_minutes=10, jitter=0.25, active_hours="07:00-23:30")
    now = datetime(2026, 12, 1, 12, 0, tzinfo=MAD)
    rng = random.Random(1)
    ds = [next_delay(now, s, LIM, CheckStatus.NO_SLOTS, 0, 10, rng) for _ in range(500)]
    assert 450 <= min(ds) and max(ds) <= 750  # 600s ±25%


def test_delay_hot_window_clamped_to_floor():
    s = Schedule(interval_minutes=10, hot_windows=["11:30-12:30"], hot_interval_minutes=1, jitter=0)
    now = datetime(2026, 12, 1, 12, 0, tzinfo=MAD)
    assert next_delay(now, s, LIM, None, 0, 0) == 300  # 1 min requested, 5 min floor


def test_delay_backoff_and_blocked():
    s = Schedule(interval_minutes=10, jitter=0, active_hours=None)
    now = datetime(2026, 12, 1, 12, 0, tzinfo=MAD)
    assert next_delay(now, s, LIM, CheckStatus.ERROR, 2, 0) == 2400       # 600 * 2^2
    assert next_delay(now, s, LIM, CheckStatus.ERROR, 20, 0) == 6 * 3600  # capped
    assert next_delay(now, s, LIM, CheckStatus.BLOCKED, 1, 0) == 3600     # max(1200, 3600)


def test_delay_outside_active_hours():
    s = Schedule(interval_minutes=10, jitter=0, active_hours="07:00-23:30")
    now = datetime(2026, 12, 1, 23, 25, tzinfo=MAD)
    # 23:35 is outside -> wait until 07:00 next day: 600s + 7h25m
    assert next_delay(now, s, LIM, None, 0, 0) == 600 + (7 * 3600 + 25 * 60)


def test_delay_budget_exhausted():
    s = Schedule(interval_minutes=10, jitter=0, active_hours="07:00-23:30")
    now = datetime(2026, 12, 1, 20, 0, tzinfo=MAD)
    # until 00:01 (4h01m) + until 07:00 (6h59m) = 11h
    assert next_delay(now, s, LIM, None, 0, 150) == 11 * 3600


# ---- insights ------------------------------------------------------------
def test_hot_window_suggestion():
    assert suggest_hot_windows(Counter({9: 12, 14: 5, 20: 1, 3: 2})) == ["09:00-10:00", "14:00-15:00"]
    assert suggest_hot_windows(Counter({9: 2})) == []


# ---- engine end-to-end with a fake provider --------------------------------
class FakeChannel:
    def __init__(self, name):
        self.name, self.cfg, self.sent = name, {"type": "console"}, []

    def send(self, msg):
        self.sent.append(msg)
        return True


def make_engine(tmp_path, monkeypatch, results, quiet=None):
    prov = registry.get("spain_icp")
    seq = iter(results)

    async def fake_check(watch, ctx):
        return next(seq)

    monkeypatch.setattr(prov, "check", fake_check)
    monkeypatch.setattr("slotwatch.engine.Gate.__aenter__", lambda self: asyncio.sleep(0))
    monkeypatch.setattr("slotwatch.engine.Gate.__aexit__", lambda self, *a: asyncio.sleep(0))
    cfg = AppConfig.model_validate({
        "settings": {"data_dir": str(tmp_path), "admin_channels": ["admin"]},
        "channels": {"me": {"type": "console"}, "admin": {"type": "console"}},
        "watches": [{"id": "w", "provider": "spain_icp", "notify": ["me"], "quiet_hours": quiet,
                     "params": {"province": 28, "doc_number": "Y1", "full_name": "A B"}}],
    })
    chans = {"me": FakeChannel("me"), "admin": FakeChannel("admin")}
    eng = Engine(cfg, store=Store(tmp_path / "t.db"), channels=chans, browser=object())
    return eng, chans


def run_checks(eng, n):
    w = eng.watches["w"]
    for _ in range(n):
        asyncio.run(eng.check_watch(w))


def test_engine_alert_lifecycle(tmp_path, monkeypatch):
    A, B = Slot("Aluche"), Slot("Getafe")
    eng, ch = make_engine(tmp_path, monkeypatch, [
        CheckResult(CheckStatus.NO_SLOTS),
        CheckResult(CheckStatus.AVAILABLE, [A]),      # -> urgent "Slots open"
        CheckResult(CheckStatus.AVAILABLE, [A]),      # still open, within realert window -> silent
        CheckResult(CheckStatus.AVAILABLE, [A, B]),   # B new -> urgent
        CheckResult(CheckStatus.CAPTCHA),             # -> admin problem, no 'gone'
        CheckResult(CheckStatus.NO_SLOTS),            # -> gone + recovered
    ])
    run_checks(eng, 6)
    me = [(m.priority, m.title.split(":")[0]) for m in ch["me"].sent]
    assert me == [("urgent", "Slots open"), ("urgent", "Slots open"), ("low", "Gone")]
    assert "Have ready:" in ch["me"].sent[0].lines
    admin = [m.title.split(":")[0] for m in ch["admin"].sent]
    assert admin == ["Needs attention", "Recovered"]


def test_quiet_hours_let_urgent_through(tmp_path, monkeypatch):
    eng, ch = make_engine(tmp_path, monkeypatch, [CheckResult(CheckStatus.AVAILABLE, [Slot("X")])],
                          quiet="00:00-23:59")
    run_checks(eng, 1)
    assert len(ch["me"].sent) == 1


def test_user_cannot_go_below_provider_floor(tmp_path, monkeypatch):
    eng, _ = make_engine(tmp_path, monkeypatch, [])
    eng.cfg.provider_limits["spain_icp"] = ProviderLimits(min_interval_minutes=1, min_gap_seconds=5,
                                                          max_checks_per_day=10_000)
    lim = eng.limits("spain_icp")
    assert (lim.min_interval_minutes, lim.min_gap_seconds, lim.max_checks_per_day) == (5, 90, 150)


def test_date_filters_require_slots_depth(tmp_path, monkeypatch):
    eng, _ = make_engine(tmp_path, monkeypatch, [])
    w = eng.watches["w"].model_copy(update={"filters": Filters(within_days=7)})
    with pytest.raises(ValueError):
        registry.get("spain_icp").validate(w)


def test_gate_enforces_min_gap():
    from slotwatch.engine import Gate
    import time as t

    async def go():
        g = Gate(0.2)
        t0 = t.monotonic()
        async with g:
            pass
        async with g:
            pass
        return t.monotonic() - t0

    assert asyncio.run(go()) >= 0.2


def test_example_config_validates(monkeypatch):
    from pathlib import Path
    from slotwatch.__main__ import main
    root = Path(__file__).parent.parent
    for k in ["TELEGRAM_TOKEN", "TELEGRAM_CHAT_ID", "NTFY_TOPIC", "ES_NIE", "ES_PASSPORT", "ES_FULL_NAME",
              "ES_PHONE", "ES_EMAIL"]:
        monkeypatch.setenv(k, "1")
    assert main(["-c", str(root / "config.example.yaml"), "--env", "/nonexistent", "validate"]) == 0
