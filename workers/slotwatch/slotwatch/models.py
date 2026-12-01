"""Core data types shared by every provider."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, time
from enum import Enum


class CheckStatus(str, Enum):
    NO_SLOTS = "no_slots"            # portal answered: nothing available
    AVAILABLE = "available"          # portal answered: slots exist
    CAPTCHA = "captcha"              # human verification required -> we stop, alert human
    BLOCKED = "blocked"              # WAF / rate-limit page -> long back-off
    MAINTENANCE = "maintenance"      # portal says it's down
    LAYOUT_CHANGED = "layout_changed"  # page didn't look like anything we know
    ERROR = "error"                  # timeouts, network, bad config

    @property
    def is_answer(self) -> bool:
        """True when the portal gave us a real yes/no about availability."""
        return self in (CheckStatus.NO_SLOTS, CheckStatus.AVAILABLE)

    @property
    def is_problem(self) -> bool:
        return self in (CheckStatus.CAPTCHA, CheckStatus.BLOCKED, CheckStatus.LAYOUT_CHANGED)


@dataclass(frozen=True)
class Slot:
    office: str
    date: date | None = None
    time: time | None = None
    extra: str = ""

    def key(self) -> str:
        d = self.date.isoformat() if self.date else "-"
        t = self.time.strftime("%H:%M") if self.time else "-"
        return f"{self.office.strip().lower()}|{d}|{t}"

    def label(self) -> str:
        parts = [self.office]
        if self.date:
            parts.append(self.date.strftime("%a %d %b %Y"))
        if self.time:
            parts.append(self.time.strftime("%H:%M"))
        return " · ".join(parts)


@dataclass
class CheckResult:
    status: CheckStatus
    slots: list[Slot] = field(default_factory=list)
    message: str = ""
    url: str = ""
    started_at: datetime | None = None
    duration_ms: int = 0
    snapshot_dir: str | None = None
