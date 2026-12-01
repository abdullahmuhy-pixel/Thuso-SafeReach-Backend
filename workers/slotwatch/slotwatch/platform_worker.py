"""Platform mode: slotwatch as the checking worker for the Boardright API.

The API owns travellers, their (encrypted) details, filters and alerts. This
worker only:
  1. fetches active appointment watches  GET  /api/appointments/worker/watches
  2. groups watches that ask the same portal question
     (provider, province, procedure, office, depth) into ONE check
  3. checks each group within the provider's polite limits
  4. posts what it saw                     POST /api/appointments/worker/results

Grouping matters: ten travellers waiting for Madrid fingerprints cost one
portal check, not ten. The check uses one group member's details (each has
consented to this); if that check fails for a reason other than "no slots",
the next member is used next time.
"""
from __future__ import annotations

import asyncio
import logging
import os
import random
import time as _time
from dataclasses import dataclass, field
from datetime import date, datetime
from zoneinfo import ZoneInfo

import requests

from .config import ProviderLimits, Schedule, Watch
from .engine import Gate
from .models import CheckResult, CheckStatus
from .providers import registry
from .providers.base import CheckContext
from .scheduler import next_delay

log = logging.getLogger("slotwatch.platform")


class PlatformClient:
    def __init__(self, base_url: str, token: str, timeout: float = 20):
        self.base = base_url.rstrip("/") + "/api/appointments/worker"
        self.headers = {"Authorization": f"Bearer {token}"}
        self.timeout = timeout

    def get_watches(self) -> list[dict]:
        r = requests.get(f"{self.base}/watches", headers=self.headers, timeout=self.timeout)
        r.raise_for_status()
        return r.json()["watches"]

    def post_result(self, watch_ids: list[str], payload: dict) -> dict:
        r = requests.post(f"{self.base}/results", json={"watchIds": watch_ids, **payload},
                          headers=self.headers, timeout=self.timeout)
        r.raise_for_status()
        return r.json()


def group_key(w: dict) -> tuple:
    return (w["provider"], int(w["province"]), w["procedure"], str(w.get("office") or "any").strip().lower(),
            w.get("depth") or "offices")


def to_watch(w: dict, schedule: Schedule) -> Watch:
    """API watch -> slotwatch Watch (params in the provider's own names)."""
    i = w.get("identity") or {}
    params = {
        "province": int(w["province"]),
        "procedure": w["procedure"],
        "office": w.get("office") or "any",
        "doc_type": i.get("docType", "nie"),
        "doc_number": i.get("docNumber", ""),
        "full_name": i.get("fullName", ""),
        "depth": w.get("depth") or "offices",
    }
    for src, dst in (("country", "country"), ("birthYear", "birth_year"), ("phone", "phone"), ("email", "email")):
        if i.get(src):
            params[dst] = i[src]
    return Watch(id=f"p-{w['id']}".lower(), provider=w["provider"], params=params, notify=["platform"],
                 schedule=schedule)


def result_payload(r: CheckResult) -> dict:
    return {
        "status": r.status.value,
        "message": r.message[:300],
        "slots": [
            {"office": s.office,
             "date": s.date.isoformat() if s.date else None,
             "time": s.time.strftime("%H:%M") if s.time else None}
            for s in r.slots
        ],
    }


@dataclass
class Group:
    key: tuple
    watches: list[Watch]
    ids: list[str]
    rep: int = 0
    next_run: float = 0.0
    failures: int = 0
    last_status: CheckStatus | None = None
    last_checked: str | None = None  # oldest lastCheckedAt among the group's watches (ISO), from the API

    @property
    def provider(self) -> str:
        return self.key[0]

    def representative(self) -> Watch:
        return self.watches[self.rep % len(self.watches)]


@dataclass
class Budget:
    """Checks per provider per Madrid calendar day (the provider's daily cap)."""
    day: date | None = None
    counts: dict = field(default_factory=dict)

    def used(self, provider: str, today: date) -> int:
        if today != self.day:
            self.day, self.counts = today, {}
        return self.counts.get(provider, 0)

    def add(self, provider: str, today: date) -> None:
        self.used(provider, today)
        self.counts[provider] = self.counts.get(provider, 0) + 1


class PlatformRunner:
    def __init__(self, client, ctx: CheckContext, *, schedule: Schedule | None = None, refresh_s: float = 300,
                 clock=_time.monotonic, sleep=asyncio.sleep, rng: random.Random | None = None,
                 tz: str = "Europe/Madrid", now_local=None):
        self.client = client
        self.ctx = ctx
        self.schedule = schedule or Schedule()
        self.refresh_s = refresh_s
        self.clock = clock
        self.sleep = sleep
        self.rng = rng or random.Random()
        self.tz = ZoneInfo(tz)
        self.now_local = now_local or (lambda: datetime.now(self.tz))
        self.groups: dict[tuple, Group] = {}
        self.gates: dict[str, Gate] = {}
        self.budget = Budget()
        self._last_refresh = -1e18

    def limits(self, provider: str) -> ProviderLimits:
        return registry.get(provider).default_limits

    def gate(self, provider: str) -> Gate:
        if provider not in self.gates:
            self.gates[provider] = Gate(self.limits(provider).min_gap_seconds)
        return self.gates[provider]

    def refresh(self) -> None:
        """Rebuild groups from the API, keeping each group's schedule state."""
        raw = self.client.get_watches()
        buckets: dict[tuple, list[dict]] = {}
        for w in raw:
            try:
                registry.get(w["provider"])
            except KeyError:
                log.warning("skipping watch %s: provider %s not supported by this worker", w.get("id"), w.get("provider"))
                continue
            buckets.setdefault(group_key(w), []).append(w)

        fresh: dict[tuple, Group] = {}
        for key, ws in buckets.items():
            ws = sorted(ws, key=lambda x: x["id"])
            watches, ids = [], []
            for w in ws:
                sw = to_watch(w, self.schedule)
                try:
                    registry.get(sw.provider).validate(sw)
                except Exception as e:  # noqa: BLE001
                    log.warning("skipping watch %s: %s", w["id"], e)
                    continue
                watches.append(sw)
                ids.append(w["id"])
            if not watches:
                continue
            old = self.groups.get(key)
            checked = [w.get("lastCheckedAt") for w in ws if w["id"] in ids]
            g = Group(key=key, watches=watches, ids=ids,
                      last_checked=None if (not checked or None in checked) else min(checked))
            if old:
                g.rep, g.next_run, g.failures, g.last_status = old.rep, old.next_run, old.failures, old.last_status
            else:
                g.next_run = self.clock() + self.rng.uniform(0, 30)  # stagger new groups
            fresh[key] = g
        self.groups = fresh
        self._last_refresh = self.clock()
        log.info("platform: %d watch(es) in %d group(s)", sum(len(g.ids) for g in fresh.values()), len(fresh))

    async def check_group(self, g: Group) -> CheckResult:
        provider = registry.get(g.provider)
        async with self.gate(g.provider):
            result = await provider.check(g.representative(), self.ctx)
        today = self.now_local().date()
        self.budget.add(g.provider, today)
        g.last_status = result.status
        if result.status.is_answer:
            g.failures = 0
        else:
            g.failures += 1
            g.rep += 1  # try another member's details next time
        try:
            await asyncio.to_thread(self.client.post_result, g.ids, result_payload(result))
        except Exception as e:  # noqa: BLE001 - API down: keep checking, results resume when it is back
            log.warning("could not post result for group %s: %s", g.key, e)
        delay = next_delay(self.now_local(), self.schedule, self.limits(g.provider), g.last_status, g.failures,
                           self.budget.used(g.provider, today), self.rng)
        g.next_run = self.clock() + delay
        log.info("group %s -> %s, %d watch(es), next in %.0fs", g.key[1:4], result.status.value, len(g.ids), delay)
        return result

    async def step(self) -> CheckResult | None:
        """Refresh if stale, then run the most overdue group (if any is due)."""
        if self.clock() - self._last_refresh >= self.refresh_s:
            try:
                await asyncio.to_thread(self.refresh)
            except Exception as e:  # noqa: BLE001
                log.warning("could not fetch watches: %s", e)
                self._last_refresh = self.clock() - self.refresh_s + 60  # retry in a minute
        due = [g for g in self.groups.values() if g.next_run <= self.clock()]
        if not due:
            return None
        return await self.check_group(min(due, key=lambda g: g.next_run))

    def seconds_until_next(self) -> float:
        nxt = min((g.next_run for g in self.groups.values()), default=self.clock() + 60)
        until_refresh = self._last_refresh + self.refresh_s - self.clock()
        return max(1.0, min(nxt - self.clock(), until_refresh, 60.0))

    async def run_forever(self) -> None:
        try:
            while True:
                try:
                    await self.step()
                except Exception:  # noqa: BLE001
                    log.exception("platform step failed")
                await self.sleep(self.seconds_until_next())
        finally:
            await self.ctx.browser.close()


    def in_active_hours(self) -> bool:
        if not self.schedule.active_hours:
            return True
        start, end = (datetime.strptime(x.strip(), "%H:%M").time() for x in self.schedule.active_hours.split("-"))
        now = self.now_local().time()
        return start <= now <= end if start <= end else (now >= start or now <= end)

    async def run_once(self, max_checks: int = 1) -> int:
        """One short run for a scheduled job: fetch the active alerts, check the
        group that has waited longest (up to max_checks groups), post the
        results and stop. With no active alerts it stops without starting a
        browser, so an idle run takes seconds. Polite limits hold across runs
        because the job's schedule sets the pace (one check per run, every
        10 minutes, stays under the portal's daily cap)."""
        try:
            await asyncio.to_thread(self.refresh)
            if not self.groups:
                log.info("platform: no active appointment alerts, nothing to check")
                return 0
            if not self.in_active_hours():
                log.info("platform: outside checking hours (%s, %s), nothing to check", self.schedule.active_hours, self.schedule.timezone)
                return 0
            # Never checked first, then the longest wait.
            order = sorted(self.groups.values(), key=lambda g: (g.last_checked is not None, g.last_checked or ""))
            done = 0
            for g in order[:max(1, max_checks)]:
                if self.budget.used(g.provider, self.now_local().date()) >= self.limits(g.provider).max_checks_per_day:
                    break
                await self.check_group(g)
                done += 1
            return done
        finally:
            if self.ctx is not None:
                await self.ctx.browser.close()


def from_env(env=os.environ):
    """Build a runner from environment variables (used by `slotwatch platform`)."""
    from pathlib import Path

    from .browser import BrowserManager

    url, token = env.get("PLATFORM_API_URL"), env.get("PLATFORM_WORKER_TOKEN")
    if not url or not token:
        raise SystemExit("Set PLATFORM_API_URL and PLATFORM_WORKER_TOKEN")
    data_dir = Path(env.get("SLOTWATCH_DATA_DIR", "data"))
    browser = BrowserManager(data_dir, headless=env.get("SLOTWATCH_HEADLESS", "true").lower() != "false",
                             channel=env.get("SLOTWATCH_BROWSER_CHANNEL") or None)
    ctx = CheckContext(browser, data_dir, env.get("SLOTWATCH_SAVE_PAGES", "on_error"), log)
    hot = [w.strip() for w in env.get("SLOTWATCH_HOT_WINDOWS", "").split(",") if w.strip()]
    schedule = Schedule(hot_windows=hot) if hot else Schedule()
    return PlatformRunner(PlatformClient(url, token), ctx, schedule=schedule)
