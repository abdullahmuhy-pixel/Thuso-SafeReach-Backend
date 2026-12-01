"""Provider interface. One provider = one portal. Add a country by adding a provider."""
from __future__ import annotations

import logging
import time as _time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from ..config import ProviderLimits, Watch
from ..models import CheckResult


class Snapshotter:
    """Keeps the HTML of every step in memory; writes it to disk on failure (or always)."""

    def __init__(self, root: Path, watch_id: str, policy: str):
        self.root, self.watch_id, self.policy = root, watch_id, policy
        self.pages: list[tuple[str, str]] = []

    def add(self, step: str, html: str) -> None:
        self.pages.append((step, html))

    def flush(self, ok: bool) -> str | None:
        if self.policy == "never" or (self.policy == "on_error" and ok) or not self.pages:
            return None
        d = self.root / "snapshots" / self.watch_id / datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S")
        d.mkdir(parents=True, exist_ok=True)
        for i, (step, html) in enumerate(self.pages):
            (d / f"{i:02d}_{step}.html").write_text(html, encoding="utf-8")
        return str(d)


@dataclass
class CheckContext:
    browser: "BrowserManager"  # noqa: F821
    data_dir: Path
    save_pages: str
    log: logging.Logger

    def snapshotter(self, watch_id: str) -> Snapshotter:
        return Snapshotter(self.data_dir, watch_id, self.save_pages)


class Provider(ABC):
    name: str = ""
    country: str = ""
    default_limits = ProviderLimits()

    @abstractmethod
    def validate(self, watch: Watch) -> None:
        """Raise ValueError with a human message if watch.params are wrong."""

    @abstractmethod
    async def check(self, watch: Watch, ctx: CheckContext) -> CheckResult:
        """Look at the portal once. Must never complete a booking."""

    @abstractmethod
    def booking_url(self, watch: Watch) -> str:
        ...

    def checklist(self, watch: Watch) -> list[str]:
        return []

    def describe(self, watch: Watch) -> str:
        return watch.name


def timer() -> float:
    return _time.monotonic()
