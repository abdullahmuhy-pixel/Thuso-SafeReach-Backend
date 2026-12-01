"""Alert wording in one place."""
from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

from .config import Watch
from .models import CheckResult, CheckStatus, Slot
from .notify import Message

MAX_LISTED = 12


def _slot_lines(slots: list[Slot]) -> list[str]:
    lines = [f"• {s.label()}" for s in slots[:MAX_LISTED]]
    if len(slots) > MAX_LISTED:
        lines.append(f"…and {len(slots) - MAX_LISTED} more")
    return lines


def new_slots(watch: Watch, what: str, new: list[Slot], all_current: list[Slot], url: str,
              checklist: list[str], seen_at: datetime) -> Message:
    local = seen_at.astimezone(ZoneInfo(watch.schedule.timezone)).strftime("%H:%M %Z")
    lines = [what, f"Seen {local}", ""] + _slot_lines(new)
    if len(all_current) > len(new):
        lines.append(f"(+{len(all_current) - len(new)} still open from earlier)")
    if checklist:
        lines += ["", "Have ready:"] + [f"– {c}" for c in checklist]
    return Message(title=f"Slots open: {watch.name}", lines=lines, url=url, priority="urgent",
                   tags=["rotating_light", "calendar"])


def still_open(watch: Watch, slots: list[Slot], url: str) -> Message:
    return Message(title=f"Still open: {watch.name}", lines=_slot_lines(slots), url=url, priority="high")


def gone(watch: Watch, n: int) -> Message:
    return Message(title=f"Gone: {watch.name}", lines=[f"{n} slot(s) no longer offered."], priority="low")


PROBLEM_TEXT = {
    CheckStatus.CAPTCHA: "The portal is asking for human verification. This watch pauses for ~1 hour (we never solve CAPTCHAs). "
                         "Check manually via the link if it's urgent; /check retries sooner.",
    CheckStatus.BLOCKED: "The portal rate-limited or blocked us. Backing off for at least an hour. "
                         "If this repeats, raise interval_minutes.",
    CheckStatus.LAYOUT_CHANGED: "The page didn't look like anything known — the portal probably changed. "
                                "HTML snapshots were saved; update providers/<name>/selectors.py.",
}


def problem(watch: Watch, r: CheckResult) -> Message:
    lines = [PROBLEM_TEXT.get(r.status, r.status.value), "", f"Detail: {r.message}"]
    if r.snapshot_dir:
        lines.append(f"Snapshots: {r.snapshot_dir}")
    return Message(title=f"Needs attention: {watch.name} ({r.status.value})", lines=lines, url=r.url, priority="high")
