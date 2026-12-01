"""YAML config with ${ENV_VAR} substitution, validated by pydantic.

Secrets (bot tokens, NIE numbers, passwords) live in .env, never in config.yaml.
"""
from __future__ import annotations

import os
import re
from datetime import date, time
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class ConfigError(Exception):
    pass


_ENV = re.compile(r"\$\{([A-Z0-9_]+)(?::-([^}]*))?\}")


def load_dotenv(path: str | Path) -> None:
    p = Path(path)
    if not p.exists():
        return
    for raw in p.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        os.environ.setdefault(k, v)


def substitute_env(text: str) -> str:
    missing: list[str] = []

    def repl(m: re.Match) -> str:
        name, default = m.group(1), m.group(2)
        if name in os.environ:
            return os.environ[name]
        if default is not None:
            return default
        missing.append(name)
        return ""

    out = _ENV.sub(repl, text)
    if missing:
        raise ConfigError(f"Missing environment variables: {', '.join(sorted(set(missing)))}")
    return out


def parse_window(s: str) -> tuple[time, time]:
    """'08:55-09:30' -> (time, time). Windows may wrap midnight ('22:00-07:00')."""
    try:
        a, b = (x.strip() for x in s.split("-"))
        return time.fromisoformat(a), time.fromisoformat(b)
    except Exception as e:  # noqa: BLE001
        raise ConfigError(f"Bad time window {s!r}, expected HH:MM-HH:MM") from e


def in_window(t: time, window: str) -> bool:
    start, end = parse_window(window)
    if start <= end:
        return start <= t < end
    return t >= start or t < end  # wraps midnight


class Filters(BaseModel):
    model_config = ConfigDict(extra="forbid")
    offices_include: list[str] = []   # case/accent-insensitive substrings
    offices_exclude: list[str] = []
    date_from: date | None = None
    date_to: date | None = None
    within_days: int | None = Field(None, ge=0)
    weekdays: list[int] | None = None  # 0=Mon .. 6=Sun
    time_from: time | None = None
    time_to: time | None = None

    def needs_dates(self) -> bool:
        return any(
            v is not None
            for v in (self.date_from, self.date_to, self.within_days, self.weekdays, self.time_from, self.time_to)
        )


class Schedule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    interval_minutes: float = Field(10, gt=0)
    jitter: float = Field(0.25, ge=0, le=0.5)
    active_hours: str | None = "07:00-23:30"
    hot_windows: list[str] = []
    hot_interval_minutes: float = Field(5, gt=0)
    timezone: str = "Europe/Madrid"

    @field_validator("active_hours")
    @classmethod
    def _v_active(cls, v):
        if v:
            parse_window(v)
        return v

    @field_validator("hot_windows")
    @classmethod
    def _v_hot(cls, v):
        for w in v:
            parse_window(w)
        return v


class Watch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^[a-z0-9_-]+$")
    provider: str
    label: str | None = None
    enabled: bool = True
    params: dict[str, Any] = {}
    filters: Filters = Filters()
    schedule: Schedule = Schedule()
    notify: list[str]
    quiet_hours: str | None = None
    urgent_breaks_quiet: bool = True
    realert_minutes: int = Field(30, ge=5)
    notify_on_gone: bool = True

    @property
    def name(self) -> str:
        return self.label or self.id


class Channel(BaseModel):
    model_config = ConfigDict(extra="allow")
    type: Literal["telegram", "discord", "ntfy", "email", "console"]


class ProviderLimits(BaseModel):
    min_interval_minutes: float = 5
    min_gap_seconds: float = 60
    max_checks_per_day: int = 150


class Settings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    data_dir: Path = Path("data")
    timezone: str = "Africa/Johannesburg"
    headless: bool = True
    browser_channel: str | None = None  # e.g. "chrome" to use installed Google Chrome
    save_pages: Literal["never", "on_error", "always"] = "on_error"
    health_port: int | None = 8787
    heartbeat_url: str | None = None
    deadman_minutes: int = 60
    daily_digest_at: str | None = "21:00"
    admin_channels: list[str] = []
    telegram_commands: bool = True


class AppConfig(BaseModel):
    settings: Settings = Settings()
    channels: dict[str, Channel]
    watches: list[Watch]
    provider_limits: dict[str, ProviderLimits] = {}

    @model_validator(mode="after")
    def _cross(self):
        ids = [w.id for w in self.watches]
        dup = {i for i in ids if ids.count(i) > 1}
        if dup:
            raise ValueError(f"duplicate watch ids: {sorted(dup)}")
        for w in self.watches:
            for c in w.notify:
                if c not in self.channels:
                    raise ValueError(f"watch {w.id}: unknown channel {c!r}")
        for c in self.settings.admin_channels:
            if c not in self.channels:
                raise ValueError(f"settings.admin_channels: unknown channel {c!r}")
        return self


def _subst_tree(node: Any, missing: list[str]) -> Any:
    """Substitute ${VARS} in parsed values only, so commented-out examples never demand env vars."""
    if isinstance(node, dict):
        return {k: _subst_tree(v, missing) for k, v in node.items()}
    if isinstance(node, list):
        return [_subst_tree(v, missing) for v in node]
    if isinstance(node, str) and "${" in node:
        try:
            return substitute_env(node)
        except ConfigError as e:
            missing.append(str(e).split(": ", 1)[1])
    return node


def load_config(path: str | Path, env_file: str | Path | None = ".env") -> AppConfig:
    if env_file:
        load_dotenv(env_file)
    missing: list[str] = []
    data = _subst_tree(yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}, missing)
    if missing:
        raise ConfigError(f"Missing environment variables: {', '.join(sorted(set(missing)))}")
    try:
        return AppConfig.model_validate(data)
    except Exception as e:  # pydantic ValidationError -> readable
        raise ConfigError(str(e)) from e
