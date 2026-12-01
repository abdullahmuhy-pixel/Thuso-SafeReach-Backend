"""Change detection: compare what we see now against what we saw before."""
from __future__ import annotations

from dataclasses import dataclass, field

from .models import Slot


@dataclass
class Diff:
    new: list[Slot] = field(default_factory=list)
    still: list[Slot] = field(default_factory=list)
    gone: list[str] = field(default_factory=list)  # keys

    @property
    def current(self) -> list[Slot]:
        return self.new + self.still


def diff(previous_keys: set[str], current: list[Slot]) -> Diff:
    d = Diff()
    seen: set[str] = set()
    for s in current:
        k = s.key()
        if k in seen:
            continue
        seen.add(k)
        (d.still if k in previous_keys else d.new).append(s)
    d.gone = sorted(previous_keys - seen)
    return d
