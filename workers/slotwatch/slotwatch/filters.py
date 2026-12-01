"""User filters: which offices, dates and times count as a match."""
from __future__ import annotations

import unicodedata
from datetime import date, timedelta

from .config import Filters
from .models import Slot


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c))
    return " ".join(s.lower().split())


def slot_matches(slot: Slot, f: Filters, today: date) -> bool:
    office = norm(slot.office)
    if f.offices_include and not any(norm(x) in office for x in f.offices_include):
        return False
    if any(norm(x) in office for x in f.offices_exclude):
        return False

    # Slots without a date (office-level availability) can't be judged on dates: keep them.
    if slot.date is not None:
        if f.date_from and slot.date < f.date_from:
            return False
        if f.date_to and slot.date > f.date_to:
            return False
        if f.within_days is not None and slot.date > today + timedelta(days=f.within_days):
            return False
        if f.weekdays is not None and slot.date.weekday() not in f.weekdays:
            return False
    if slot.time is not None:
        if f.time_from and slot.time < f.time_from:
            return False
        if f.time_to and slot.time > f.time_to:
            return False
    return True


def apply_filters(slots: list[Slot], f: Filters, today: date) -> list[Slot]:
    return [s for s in slots if slot_matches(s, f, today)]
