"""Provider registry. To add a country: write providers/<name>/provider.py and register it here."""
from __future__ import annotations

from .base import Provider
from .spain_icp import SpainICP

PROVIDERS: dict[str, Provider] = {p.name: p for p in (SpainICP(),)}

# Planned (see docs/ARCHITECTURE.md §7): uk_ukvcas, za_dha_babs, za_dirco_legalisation, ng_nis_passport, ng_possap


def get(name: str) -> Provider:
    if name not in PROVIDERS:
        raise KeyError(f"unknown provider {name!r}; available: {sorted(PROVIDERS)}")
    return PROVIDERS[name]
