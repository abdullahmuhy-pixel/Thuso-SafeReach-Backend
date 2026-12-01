"""Routes messages to channels with quiet hours, retries and an audit log."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime
from zoneinfo import ZoneInfo

from ..config import Watch, in_window
from ..store import Store
from . import Channel, Message

log = logging.getLogger("slotwatch.dispatch")


class Dispatcher:
    def __init__(self, channels: dict[str, Channel], store: Store, admin_channels: list[str]):
        self.channels = channels
        self.store = store
        self.admin_channels = admin_channels or list(channels)[:1]

    def suppressed(self, watch: Watch, msg: Message, now: datetime) -> bool:
        if not watch.quiet_hours:
            return False
        local = now.astimezone(ZoneInfo(watch.schedule.timezone)).time()
        if not in_window(local, watch.quiet_hours):
            return False
        return not (msg.priority == "urgent" and watch.urgent_breaks_quiet)

    async def _send_one(self, ch: Channel, msg: Message) -> bool:
        for attempt in (1, 2):
            try:
                if await asyncio.to_thread(ch.send, msg):
                    return True
            except Exception as e:  # noqa: BLE001
                log.warning("channel %s attempt %d failed: %s", ch.name, attempt, e)
            await asyncio.sleep(2)
        return False

    async def to_watch(self, watch: Watch, kind: str, msg: Message, now: datetime, payload: dict | None = None) -> bool:
        if self.suppressed(watch, msg, now):
            log.info("quiet hours: suppressed %s for %s", kind, watch.id)
            self.store.record_alert(watch.id, kind, payload or {}, "-quiet-", False, now)
            return False
        results = await asyncio.gather(*(self._send_one(self.channels[c], msg) for c in watch.notify))
        for c, ok in zip(watch.notify, results):
            self.store.record_alert(watch.id, kind, payload or {}, c, ok, now)
        return any(results)

    async def to_admin(self, kind: str, msg: Message, now: datetime, watch_id: str = "_system") -> bool:
        results = await asyncio.gather(*(self._send_one(self.channels[c], msg) for c in self.admin_channels))
        for c, ok in zip(self.admin_channels, results):
            self.store.record_alert(watch_id, kind, {}, c, ok, now)
        return any(results)
