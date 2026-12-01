"""One persistent Chromium profile per provider.

A persistent profile keeps cookies between checks, so the portal sees a normal
returning visitor. We deliberately do NOT use stealth plugins, fingerprint
spoofing or proxy rotation: the goal is to be a polite, ordinary browser.
"""
from __future__ import annotations

import asyncio
from pathlib import Path


class BrowserManager:
    def __init__(self, data_dir: Path, headless: bool = True, channel: str | None = None):
        self.data_dir = Path(data_dir)
        self.headless = headless
        self.channel = channel
        self._pw = None
        self._contexts: dict[str, object] = {}
        self._lock = asyncio.Lock()

    async def context(self, name: str, *, locale: str = "es-ES", timezone_id: str = "Europe/Madrid"):
        async with self._lock:
            if name in self._contexts:
                return self._contexts[name]
            if self._pw is None:
                from playwright.async_api import async_playwright

                self._pw = await async_playwright().start()
            profile = self.data_dir / "browser" / name
            profile.mkdir(parents=True, exist_ok=True)
            ctx = await self._pw.chromium.launch_persistent_context(
                user_data_dir=str(profile),
                headless=self.headless,
                channel=self.channel,
                locale=locale,
                timezone_id=timezone_id,
                viewport={"width": 1280, "height": 900},
            )
            self._contexts[name] = ctx
            return ctx

    async def close(self) -> None:
        for ctx in self._contexts.values():
            try:
                await ctx.close()
            except Exception:  # noqa: BLE001
                pass
        self._contexts.clear()
        if self._pw:
            await self._pw.stop()
            self._pw = None
