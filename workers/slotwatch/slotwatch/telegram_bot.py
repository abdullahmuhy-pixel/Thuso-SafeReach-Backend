"""Control the monitor from Telegram. Only chats listed in the channel config are obeyed.

/status · /check <watch> · /pause [minutes] [watch] · /resume [watch] · /insights [watch] · /digest · /help
"""
from __future__ import annotations

import asyncio
import logging

import requests

from .notify import Message
from .store import utcnow

log = logging.getLogger("slotwatch.telegram")
HELP = [
    "/status — last result and next check per watch",
    "/check <watch> — check now (still respects the portal gap)",
    "/pause [minutes] [watch] — default 60 min, all watches",
    "/resume [watch] — resume and check now",
    "/insights [watch] — when slots get released, how long they last",
    "/digest — 24h summary",
]


class TelegramCommands:
    def __init__(self, engine, channel):
        self.e = engine
        self.ch = channel
        self.allowed = set(channel.chat_ids)
        self.api = f"https://api.telegram.org/bot{channel.cfg['token']}"

    def _reply(self, chat: str, lines: list[str]) -> None:
        requests.post(f"{self.api}/sendMessage", json={"chat_id": chat, "text": "\n".join(lines)[:4000]}, timeout=15)

    def handle(self, text: str) -> list[str]:
        parts = text.strip().split()
        cmd, args = parts[0].split("@")[0].lower(), parts[1:]
        ids = set(self.e.watches)
        if cmd == "/status":
            return ["Status"] + self.e.status_lines()
        if cmd == "/check":
            targets = [a for a in args if a in ids] or list(ids)
            for t in targets:
                self.e.wake[t].set()
            return [f"Checking: {', '.join(targets)}"]
        if cmd == "/pause":
            minutes = next((int(a) for a in args if a.isdigit()), 60)
            wid = next((a for a in args if a in ids), "*")
            self.e.pause(minutes, wid)
            return [f"Paused {'all' if wid == '*' else wid} for {minutes} min."]
        if cmd == "/resume":
            wid = next((a for a in args if a in ids), "*")
            self.e.resume(wid)
            return [f"Resumed {'all' if wid == '*' else wid}."]
        if cmd == "/insights":
            return self.e.insights(next((a for a in args if a in ids), None))
        if cmd == "/digest":
            m: Message = self.e.digest()
            return [m.title] + m.lines
        return HELP + ["", "Watches: " + ", ".join(sorted(ids))]

    async def run(self) -> None:
        offset = int(self.e.store.get("tg_offset", "0") or 0)
        while True:
            try:
                r = await asyncio.to_thread(
                    requests.get, f"{self.api}/getUpdates",
                    params={"timeout": 50, "offset": offset, "allowed_updates": '["message"]'}, timeout=60,
                )
                for u in r.json().get("result", []):
                    offset = u["update_id"] + 1
                    self.e.store.set("tg_offset", str(offset))
                    msg = u.get("message") or {}
                    chat, text = str(msg.get("chat", {}).get("id")), msg.get("text", "")
                    if chat not in self.allowed or not text.startswith("/"):
                        continue
                    await asyncio.to_thread(self._reply, chat, self.handle(text))
            except Exception as e:  # noqa: BLE001
                log.warning("telegram poll: %s", e)
                await asyncio.sleep(15)
