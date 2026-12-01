"""The run loop: one task per watch, a per-portal gate, alerts, dead-man switch, daily digest."""
from __future__ import annotations

import asyncio
import logging
import random
import time as _time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import requests

from . import messages
from .browser import BrowserManager
from .config import AppConfig, ProviderLimits, Watch
from .detector import diff
from .filters import apply_filters
from .insights import report
from .models import CheckResult, CheckStatus
from .notify import Message, build_channels
from .notify.dispatcher import Dispatcher
from .providers import registry
from .providers.base import CheckContext
from .scheduler import next_delay
from .store import Store, utcnow

log = logging.getLogger("slotwatch.engine")
PROBLEM_REPEAT = timedelta(hours=6)


class Gate:
    """Serialises checks against one portal and enforces a minimum gap between them."""

    def __init__(self, min_gap_s: float):
        self.min_gap_s = min_gap_s
        self.lock = asyncio.Lock()
        self.last = -1e9

    async def __aenter__(self):
        await self.lock.acquire()
        wait = self.last + self.min_gap_s - _time.monotonic()
        if wait > 0:
            await asyncio.sleep(wait)

    async def __aexit__(self, *exc):
        self.last = _time.monotonic()
        self.lock.release()


@dataclass
class WatchState:
    last_status: CheckStatus | None = None
    last_check: datetime | None = None
    failures: int = 0
    next_run: datetime | None = None


class Engine:
    def __init__(self, cfg: AppConfig, store: Store | None = None, channels=None, browser=None):
        self.cfg = cfg
        s = cfg.settings
        self.store = store or Store(s.data_dir / "slotwatch.db")
        self.channels = channels or build_channels(cfg.channels)
        self.dispatch = Dispatcher(self.channels, self.store, s.admin_channels)
        self.browser = browser or BrowserManager(s.data_dir, s.headless, s.browser_channel)
        self.ctx = CheckContext(self.browser, s.data_dir, s.save_pages, log)
        self.watches = {w.id: w for w in cfg.watches if w.enabled}
        self.state = {wid: WatchState() for wid in self.watches}
        self.wake = {wid: asyncio.Event() for wid in self.watches}
        self.gates: dict[str, Gate] = {}
        self.last_success: datetime | None = None
        self.deadman_alerted = False
        self._last_heartbeat = 0.0
        for w in self.watches.values():
            registry.get(w.provider).validate(w)

    # ---- limits & pause ---------------------------------------------------
    def limits(self, provider: str) -> ProviderLimits:
        """User may be MORE conservative than the provider default, never less."""
        d = registry.get(provider).default_limits
        u = self.cfg.provider_limits.get(provider)
        if not u:
            return d
        return ProviderLimits(
            min_interval_minutes=max(u.min_interval_minutes, d.min_interval_minutes),
            min_gap_seconds=max(u.min_gap_seconds, d.min_gap_seconds),
            max_checks_per_day=min(u.max_checks_per_day, d.max_checks_per_day),
        )

    def gate(self, provider: str) -> Gate:
        if provider not in self.gates:
            self.gates[provider] = Gate(self.limits(provider).min_gap_seconds)
        return self.gates[provider]

    def paused_until(self, watch_id: str) -> datetime | None:
        for k in (f"pause:{watch_id}", "pause:*"):
            v = self.store.get(k)
            if v and datetime.fromisoformat(v) > utcnow():
                return datetime.fromisoformat(v)
        return None

    def pause(self, minutes: int, watch_id: str = "*") -> None:
        self.store.set(f"pause:{watch_id}", (utcnow() + timedelta(minutes=minutes)).isoformat())

    def resume(self, watch_id: str = "*") -> None:
        keys = [f"pause:{w}" for w in self.watches] + ["pause:*"] if watch_id == "*" else [f"pause:{watch_id}"]
        for k in keys:
            self.store.set(k, None)
        for ev in self.wake.values():
            ev.set()

    # ---- one check --------------------------------------------------------
    async def check_watch(self, watch: Watch, *, notify: bool = True) -> CheckResult:
        provider = registry.get(watch.provider)
        async with self.gate(watch.provider):
            result = await provider.check(watch, self.ctx)
        now = utcnow()
        st = self.state.setdefault(watch.id, WatchState())
        prev_status = st.last_status
        st.last_status, st.last_check = result.status, now
        st.failures = 0 if result.status.is_answer else st.failures + 1

        today = now.astimezone(ZoneInfo(watch.schedule.timezone)).date()
        matched = apply_filters(result.slots, watch.filters, today) if result.status == CheckStatus.AVAILABLE else []
        self.store.record_check(watch.id, watch.provider, result, len(matched), now)
        log.info("%s -> %s (%d raw, %d matched) %dms %s", watch.id, result.status.value,
                 len(result.slots), len(matched), result.duration_ms, result.message)

        if result.status.is_answer:
            self.last_success = now
            self._heartbeat()
            d = diff(self.store.active_keys(watch.id), matched)
            self.store.mark_seen(watch.id, matched, now)
            self.store.mark_gone(watch.id, d.gone, now)
            if notify:
                await self._alert_slots(watch, provider, result, d, now)
            if notify and prev_status and prev_status.is_problem:
                await self.dispatch.to_admin("recovered", Message(
                    title=f"Recovered: {watch.name}", lines=[f"Back to normal ({result.status.value})."],
                    priority="low"), now, watch.id)
        elif result.status.is_problem and notify:
            kind = f"problem:{result.status.value}"
            last = self.store.last_alert_ts(watch.id, (kind,))
            if not last or now - last > PROBLEM_REPEAT:
                await self.dispatch.to_admin(kind, messages.problem(watch, result), now, watch.id)
        return result

    async def _alert_slots(self, watch, provider, result, d, now) -> None:
        url = provider.booking_url(watch)
        payload = {"slots": [s.key() for s in d.current]}
        if d.new:
            msg = messages.new_slots(watch, provider.describe(watch), d.new, d.current, url,
                                     provider.checklist(watch), now)
            await self.dispatch.to_watch(watch, "available", msg, now, payload)
        elif d.still:
            last = self.store.last_alert_ts(watch.id, ("available", "still"))
            if not last or now - last >= timedelta(minutes=watch.realert_minutes):
                await self.dispatch.to_watch(watch, "still", messages.still_open(watch, d.still, url), now, payload)
        if d.gone and not d.current and watch.notify_on_gone:
            await self.dispatch.to_watch(watch, "gone", messages.gone(watch, len(d.gone)), now)

    def _heartbeat(self) -> None:
        url = self.cfg.settings.heartbeat_url
        if not url or _time.monotonic() - self._last_heartbeat < 60:
            return
        self._last_heartbeat = _time.monotonic()
        try:
            requests.get(url, timeout=10)
        except Exception as e:  # noqa: BLE001
            log.debug("heartbeat failed: %s", e)

    # ---- loops ------------------------------------------------------------
    async def _watch_loop(self, watch: Watch) -> None:
        await asyncio.sleep(random.uniform(1, 20))  # stagger startup
        lim = self.limits(watch.provider)
        while True:
            pu = self.paused_until(watch.id)
            if pu:
                await self._sleep(watch.id, min((pu - utcnow()).total_seconds(), 300))
                continue
            st = self.state[watch.id]
            try:
                await self.check_watch(watch)
            except Exception:  # noqa: BLE001
                log.exception("check crashed for %s", watch.id)
                st.last_status, st.failures = CheckStatus.ERROR, st.failures + 1
            now_local = datetime.now(ZoneInfo(watch.schedule.timezone))
            midnight = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
            delay = next_delay(now_local, watch.schedule, lim, st.last_status, st.failures,
                               self.store.checks_since(watch.provider, midnight))
            st.next_run = utcnow() + timedelta(seconds=delay)
            await self._sleep(watch.id, delay)

    async def _sleep(self, watch_id: str, seconds: float) -> None:
        ev = self.wake[watch_id]
        try:
            await asyncio.wait_for(ev.wait(), timeout=max(1.0, seconds))
        except asyncio.TimeoutError:
            pass
        ev.clear()

    async def _deadman_loop(self) -> None:
        started = utcnow()
        limit = timedelta(minutes=self.cfg.settings.deadman_minutes)
        while True:
            await asyncio.sleep(60)
            now = utcnow()
            ref = self.last_success or started
            all_paused = all(self.paused_until(w) for w in self.watches)
            if now - ref > limit and not self.deadman_alerted and not all_paused:
                self.deadman_alerted = True
                await self.dispatch.to_admin("deadman", Message(
                    title="Monitor unhealthy",
                    lines=[f"No successful check for {int((now - ref).total_seconds() // 60)} min.",
                           "Alerts may be missed — check logs or `slotwatch status`."],
                    priority="high"), now)
            elif self.deadman_alerted and self.last_success and now - self.last_success < limit:
                self.deadman_alerted = False

    async def _digest_loop(self) -> None:
        at = self.cfg.settings.daily_digest_at
        if not at:
            return
        tz = ZoneInfo(self.cfg.settings.timezone)
        hh, mm = (int(x) for x in at.split(":"))
        while True:
            now = datetime.now(tz)
            target = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
            if target <= now:
                target += timedelta(days=1)
            await asyncio.sleep((target - now).total_seconds())
            await self.dispatch.to_admin("digest", self.digest(), utcnow())

    def digest(self) -> Message:
        counts = self.store.status_counts(utcnow() - timedelta(hours=24))
        lines = []
        for wid, w in self.watches.items():
            c = counts.get(wid, {})
            total = sum(c.values())
            ok = c.get("no_slots", 0) + c.get("available", 0)
            lines.append(f"• {w.name}: {total} checks, {ok} answered, {c.get('available', 0)} with slots"
                         + (f", problems: {dict((k, v) for k, v in c.items() if k not in ('no_slots', 'available'))}"
                            if total - ok else ""))
        return Message(title="Daily digest", lines=lines or ["No watches enabled."], priority="low")

    def insights(self, watch_id: str | None = None) -> list[str]:
        out: list[str] = []
        for wid, w in self.watches.items():
            if watch_id and wid != watch_id:
                continue
            tz = w.schedule.timezone
            out += report(w.name, self.store.release_hours(wid, tz), self.store.slot_lifetimes_minutes(wid), tz) + [""]
        return out

    def status_lines(self) -> list[str]:
        lines = []
        for wid, w in self.watches.items():
            st = self.state[wid]
            last = st.last_check.strftime("%H:%M UTC") if st.last_check else "never"
            nxt = st.next_run.strftime("%H:%M UTC") if st.next_run else "-"
            pu = self.paused_until(wid)
            lines.append(f"• {w.name}: {st.last_status.value if st.last_status else '—'} at {last}, next {nxt}"
                         + (f" [paused until {pu.strftime('%H:%M UTC')}]" if pu else ""))
        return lines

    def health(self) -> dict:
        limit = timedelta(minutes=self.cfg.settings.deadman_minutes)
        healthy = bool(self.last_success and utcnow() - self.last_success < limit)
        return {
            "healthy": healthy,
            "last_success": self.last_success.isoformat() if self.last_success else None,
            "watches": {wid: {"status": s.last_status.value if s.last_status else None,
                              "failures": s.failures,
                              "next_run": s.next_run.isoformat() if s.next_run else None}
                        for wid, s in self.state.items()},
        }

    async def run(self) -> None:
        from .health import start_health_server
        from .telegram_bot import TelegramCommands

        if self.cfg.settings.health_port:
            start_health_server(self, self.cfg.settings.health_port)
        tasks = [asyncio.create_task(self._watch_loop(w), name=w.id) for w in self.watches.values()]
        tasks += [asyncio.create_task(self._deadman_loop()), asyncio.create_task(self._digest_loop())]
        if self.cfg.settings.telegram_commands:
            for ch in self.channels.values():
                if ch.cfg.get("type") == "telegram":
                    tasks.append(asyncio.create_task(TelegramCommands(self, ch).run()))
                    break
        await self.dispatch.to_admin("startup", Message(
            title="slotwatch started", lines=[f"Watching: {', '.join(w.name for w in self.watches.values())}"],
            priority="low"), utcnow())
        try:
            await asyncio.gather(*tasks)
        finally:
            await self.browser.close()


def utc(dt: datetime) -> datetime:
    return dt.astimezone(timezone.utc)
