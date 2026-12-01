"""Notification channels. Each channel turns a Message into one HTTP call / email."""
from __future__ import annotations

import html
import logging
import smtplib
from dataclasses import dataclass, field
from email.message import EmailMessage
from typing import Literal

import requests

log = logging.getLogger("slotwatch.notify")

Priority = Literal["urgent", "high", "normal", "low"]


@dataclass
class Message:
    title: str
    lines: list[str] = field(default_factory=list)
    url: str | None = None
    url_label: str = "Open booking page"
    priority: Priority = "normal"
    tags: list[str] = field(default_factory=list)

    def text(self) -> str:
        body = "\n".join(self.lines)
        return f"{self.title}\n{body}" + (f"\n{self.url}" if self.url else "")


class Channel:
    def __init__(self, name: str, cfg: dict):
        self.name = name
        self.cfg = cfg
        self.timeout = float(cfg.get("timeout", 15))

    def send(self, msg: Message) -> bool:  # pragma: no cover - interface
        raise NotImplementedError


class ConsoleChannel(Channel):
    def send(self, msg: Message) -> bool:
        print(f"[{msg.priority.upper()}] {msg.text()}\n", flush=True)
        return True


class TelegramChannel(Channel):
    """cfg: token, chat_id (or chat_ids: [..])"""

    @property
    def chat_ids(self) -> list[str]:
        ids = self.cfg.get("chat_ids") or [self.cfg.get("chat_id")]
        return [str(i) for i in ids if i]

    def send(self, msg: Message) -> bool:
        icon = {"urgent": "🚨", "high": "🔔", "normal": "ℹ️", "low": "·"}[msg.priority]
        body = "\n".join(html.escape(x) for x in msg.lines)
        text = f"{icon} <b>{html.escape(msg.title)}</b>\n{body}"
        ok = True
        for chat in self.chat_ids:
            payload: dict = {
                "chat_id": chat,
                "text": text[:4000],
                "parse_mode": "HTML",
                "disable_web_page_preview": True,
                "disable_notification": msg.priority == "low",
            }
            if msg.url:
                payload["reply_markup"] = {"inline_keyboard": [[{"text": msg.url_label, "url": msg.url}]]}
            r = requests.post(
                f"https://api.telegram.org/bot{self.cfg['token']}/sendMessage", json=payload, timeout=self.timeout
            )
            ok &= r.ok
            if not r.ok:
                log.warning("telegram %s: %s %s", chat, r.status_code, r.text[:200])
        return ok


class DiscordChannel(Channel):
    """cfg: webhook_url, mention (optional, e.g. '@here' or '<@123>')"""

    def send(self, msg: Message) -> bool:
        color = {"urgent": 0xE5484D, "high": 0xF5A524, "normal": 0x3B82F6, "low": 0x9CA3AF}[msg.priority]
        content = self.cfg.get("mention", "") if msg.priority == "urgent" else ""
        embed = {"title": msg.title[:256], "description": "\n".join(msg.lines)[:4000], "color": color}
        if msg.url:
            embed["url"] = msg.url
        r = requests.post(self.cfg["webhook_url"], json={"content": content, "embeds": [embed]}, timeout=self.timeout)
        return r.ok


class NtfyChannel(Channel):
    """Phone push via ntfy.sh or a self-hosted ntfy. cfg: topic, server (default https://ntfy.sh), token (optional)"""

    def send(self, msg: Message) -> bool:
        server = self.cfg.get("server", "https://ntfy.sh").rstrip("/")
        prio = {"urgent": "5", "high": "4", "normal": "3", "low": "2"}[msg.priority]
        headers = {"Title": msg.title.encode("utf-8"), "Priority": prio}
        if msg.tags:
            headers["Tags"] = ",".join(msg.tags)
        if msg.url:
            headers["Click"] = msg.url
            headers["Actions"] = f"view, {msg.url_label}, {msg.url}"
        if self.cfg.get("token"):
            headers["Authorization"] = f"Bearer {self.cfg['token']}"
        r = requests.post(
            f"{server}/{self.cfg['topic']}", data="\n".join(msg.lines).encode("utf-8"), headers=headers,
            timeout=self.timeout,
        )
        return r.ok


class EmailChannel(Channel):
    """cfg: host, port, username, password, from, to (str or list), starttls (default true)"""

    def send(self, msg: Message) -> bool:
        to = self.cfg["to"] if isinstance(self.cfg["to"], list) else [self.cfg["to"]]
        em = EmailMessage()
        em["Subject"] = ("[URGENT] " if msg.priority == "urgent" else "") + msg.title
        em["From"] = self.cfg.get("from", self.cfg.get("username"))
        em["To"] = ", ".join(to)
        if msg.priority == "urgent":
            em["X-Priority"] = "1"
        em.set_content(msg.text())
        port = int(self.cfg.get("port", 587))
        if port == 465:
            with smtplib.SMTP_SSL(self.cfg["host"], port, timeout=self.timeout) as s:
                s.login(self.cfg["username"], self.cfg["password"])
                s.send_message(em)
        else:
            with smtplib.SMTP(self.cfg["host"], port, timeout=self.timeout) as s:
                if self.cfg.get("starttls", True):
                    s.starttls()
                if self.cfg.get("username"):
                    s.login(self.cfg["username"], self.cfg["password"])
                s.send_message(em)
        return True


CHANNEL_TYPES: dict[str, type[Channel]] = {
    "console": ConsoleChannel,
    "telegram": TelegramChannel,
    "discord": DiscordChannel,
    "ntfy": NtfyChannel,
    "email": EmailChannel,
}


def build_channels(channels_cfg: dict) -> dict[str, Channel]:
    out = {}
    for name, ch in channels_cfg.items():
        data = ch.model_dump() if hasattr(ch, "model_dump") else dict(ch)
        out[name] = CHANNEL_TYPES[data["type"]](name, data)
    return out
