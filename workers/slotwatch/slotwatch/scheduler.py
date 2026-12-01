"""Polite polling: how long to wait before the next check.

Pure function so it can be unit-tested. Rules, in order:
  1. Outside active hours -> sleep until they start.
  2. Base interval = hot interval inside a hot window, else normal interval.
  3. Jitter +/- so we never hit the portal on a fixed beat.
  4. Never below the provider floor (protects the public system and our IP).
  5. Errors back off exponentially; CAPTCHA/BLOCKED force long pauses.
  6. Daily budget exhausted -> wait until tomorrow's active start.
"""
from __future__ import annotations

import random
from datetime import datetime, timedelta

from .config import ProviderLimits, Schedule, in_window, parse_window
from .models import CheckStatus

MAX_BACKOFF_S = 6 * 3600
STATUS_MIN_PAUSE_S = {
    CheckStatus.BLOCKED: 60 * 60,
    CheckStatus.CAPTCHA: 60 * 60,
    CheckStatus.MAINTENANCE: 20 * 60,
    CheckStatus.LAYOUT_CHANGED: 60 * 60,
}


def seconds_until_active(now: datetime, sched: Schedule) -> float:
    """0 if inside active hours, else seconds until the window opens. `now` must be tz-aware in sched tz."""
    if not sched.active_hours or in_window(now.time(), sched.active_hours):
        return 0.0
    start, _ = parse_window(sched.active_hours)
    target = now.replace(hour=start.hour, minute=start.minute, second=0, microsecond=0)
    if target <= now:
        target += timedelta(days=1)
    return (target - now).total_seconds()


def next_delay(
    now: datetime,
    sched: Schedule,
    limits: ProviderLimits,
    last_status: CheckStatus | None,
    consecutive_failures: int,
    checks_today: int,
    rng: random.Random | None = None,
) -> float:
    rng = rng or random.Random()
    floor = limits.min_interval_minutes * 60

    if checks_today >= limits.max_checks_per_day:
        tomorrow = (now + timedelta(days=1)).replace(hour=0, minute=1, second=0, microsecond=0)
        wait = (tomorrow - now).total_seconds()
        return wait + seconds_until_active(tomorrow, sched)

    hot = any(in_window(now.time(), w) for w in sched.hot_windows)
    base = (sched.hot_interval_minutes if hot else sched.interval_minutes) * 60
    delay = base * (1 + rng.uniform(-sched.jitter, sched.jitter))
    delay = max(delay, floor)

    if consecutive_failures > 0:
        delay = min(delay * (2 ** min(consecutive_failures, 6)), MAX_BACKOFF_S)
    if last_status in STATUS_MIN_PAUSE_S:
        delay = max(delay, STATUS_MIN_PAUSE_S[last_status])

    # If the next run would land outside active hours, wait for the window instead.
    until_active = seconds_until_active(now + timedelta(seconds=delay), sched)
    return delay + until_active
