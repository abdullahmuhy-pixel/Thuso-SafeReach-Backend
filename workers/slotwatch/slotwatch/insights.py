"""Learn when slots are released and how long they last. This is what makes polling smart."""
from __future__ import annotations

from collections import Counter
from statistics import median


def suggest_hot_windows(hours: Counter, top: int = 2, min_share: float = 0.15) -> list[str]:
    """Hours that hold >= min_share of all first sightings become 'HH:00-HH+1:00' windows."""
    total = sum(hours.values())
    if total < 5:
        return []
    picks = [h for h, n in hours.most_common(top) if n / total >= min_share]
    return [f"{h:02d}:00-{(h + 1) % 24:02d}:00" for h in sorted(picks)]


def report(name: str, hours: Counter, lifetimes: list[float], tz: str) -> list[str]:
    total = sum(hours.values())
    lines = [f"{name}: {total} slot sighting(s) recorded"]
    if not total:
        return lines + ["Not enough data yet — insights appear after a few days of monitoring."]
    lines.append(f"Release hours ({tz}):")
    for h, n in sorted(hours.items(), key=lambda kv: (-kv[1], kv[0]))[:5]:
        lines.append(f"  {h:02d}:00  {'█' * max(1, round(20 * n / total))} {n} ({100 * n / total:.0f}%)")
    if lifetimes:
        lines.append(f"Slots stay visible: median {median(lifetimes):.0f} min, shortest {min(lifetimes):.0f} min "
                     f"(n={len(lifetimes)})")
    hot = suggest_hot_windows(hours)
    if hot:
        lines.append(f"Suggested schedule.hot_windows: {hot}")
    return lines
