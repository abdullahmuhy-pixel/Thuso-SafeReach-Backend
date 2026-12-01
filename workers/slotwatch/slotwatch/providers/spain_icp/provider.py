"""Spain — Cita Previa Extranjería (ICP). Alerting only: it never confirms a booking.

Flow (walks exactly what a person clicks):
  citar?p=<province>  ->  pick office + procedure  ->  info page "Entrar"
  -> personal data form  ->  "Solicitar Cita"
  -> "no hay citas disponibles"   => NO_SLOTS
  -> office list                  => AVAILABLE (depth=offices stops here)
  -> contact form -> slot offer    => AVAILABLE with dates (depth=slots), then "Salir"
CAPTCHA / WAF pages stop the run immediately and the human is told.
"""
from __future__ import annotations

import asyncio
import random
from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from ...config import ProviderLimits, Watch
from ...models import CheckResult, CheckStatus, Slot
from ..base import CheckContext, Provider, timer
from . import parser
from .catalog import PROCEDURES, PROVINCES, province_code
from .checklists import checklist
from .parser import Page
from .selectors import CITAR, SEL

TERMINAL = {
    Page.BLOCKED: CheckStatus.BLOCKED,
    Page.CAPTCHA: CheckStatus.CAPTCHA,
    Page.MAINTENANCE: CheckStatus.MAINTENANCE,
    Page.SESSION_EXPIRED: CheckStatus.ERROR,
}


class SpainParams(BaseModel):
    model_config = ConfigDict(extra="forbid")
    province: int | str
    procedure: str = "huellas"                # key in PROCEDURES, or custom via procedure_tokens
    procedure_tokens: list[str] | None = None
    office: str = "any"                       # substring of office name, or "any"
    doc_type: Literal["nie", "passport", "dni"] = "nie"
    doc_number: str
    full_name: str
    country: str | None = None                # as shown in the portal's list, e.g. "SUDAFRICA"
    birth_year: int | None = None
    depth: Literal["offices", "slots"] = "offices"
    phone: str | None = None                  # needed for depth=slots
    email: str | None = None                  # needed for depth=slots

    @field_validator("procedure")
    @classmethod
    def _proc(cls, v):
        return v.strip().lower()

    @property
    def province_code(self) -> int:
        return province_code(self.province)

    @property
    def tokens(self) -> list[str]:
        if self.procedure_tokens:
            return self.procedure_tokens
        if self.procedure not in PROCEDURES:
            raise ValueError(f"unknown procedure {self.procedure!r}; known: {sorted(PROCEDURES)} or set procedure_tokens")
        return PROCEDURES[self.procedure]["tokens"]


class _Stop(Exception):
    def __init__(self, result: CheckResult):
        self.result = result


class SpainICP(Provider):
    name = "spain_icp"
    country = "ES"
    default_limits = ProviderLimits(min_interval_minutes=5, min_gap_seconds=90, max_checks_per_day=150)

    # ---- static helpers ------------------------------------------------
    def params(self, watch: Watch) -> SpainParams:
        return SpainParams.model_validate(watch.params)

    def validate(self, watch: Watch) -> None:
        p = self.params(watch)
        _ = p.province_code, p.tokens
        if watch.filters.needs_dates() and p.depth != "slots":
            raise ValueError(f"{watch.id}: date/time filters need params.depth: slots (with phone + email)")
        if p.depth == "slots" and not (p.phone and p.email):
            raise ValueError(f"{watch.id}: depth=slots needs params.phone and params.email")

    def booking_url(self, watch: Watch) -> str:
        return CITAR.format(province=self.params(watch).province_code)

    def checklist(self, watch: Watch) -> list[str]:
        return checklist(self.params(watch).procedure)

    def describe(self, watch: Watch) -> str:
        p = self.params(watch)
        proc = PROCEDURES.get(p.procedure, {}).get("label", p.procedure)
        office = "" if p.office == "any" else f" · {p.office}"
        return f"{proc} — {PROVINCES[p.province_code]}{office}"

    # ---- the walk -------------------------------------------------------
    async def check(self, watch: Watch, ctx: CheckContext) -> CheckResult:
        p = self.params(watch)
        url = self.booking_url(watch)
        snaps = ctx.snapshotter(watch.id)
        started, t0 = datetime.now(timezone.utc), timer()
        page = None
        try:
            bctx = await ctx.browser.context(self.name)
            page = await bctx.new_page()
            result = await self._walk(page, p, url, snaps)
        except _Stop as s:
            result = s.result
        except Exception as e:  # noqa: BLE001 - timeouts, navigation errors
            result = CheckResult(CheckStatus.ERROR, message=f"{type(e).__name__}: {e}"[:300], url=url)
        finally:
            if page is not None:
                try:
                    await page.close()
                except Exception:  # noqa: BLE001
                    pass
        result.url = url
        result.started_at = started
        result.duration_ms = int((timer() - t0) * 1000)
        result.snapshot_dir = snaps.flush(ok=result.status.is_answer)
        return result

    async def _pause(self, a: float = 1.2, b: float = 3.0) -> None:
        """Human-paced gap between steps: fewer requests per second, kinder to the server."""
        await asyncio.sleep(random.uniform(a, b))

    async def _state(self, page, snaps, step: str, *expected: Page) -> tuple[Page, str]:
        await page.wait_for_load_state("domcontentloaded")
        html = await page.content()
        snaps.add(step, html)
        st = parser.classify(html)
        if st in TERMINAL:
            raise _Stop(CheckResult(TERMINAL[st], message=f"{st.value} at step '{step}'"))
        if expected and st not in expected:
            raise _Stop(CheckResult(
                CheckStatus.LAYOUT_CHANGED,
                message=f"step '{step}': expected {[e.value for e in expected]}, got {st.value}",
            ))
        return st, html

    async def _click(self, page, css: str) -> None:
        async with page.expect_navigation(wait_until="domcontentloaded", timeout=45_000):
            await page.click(css)

    async def _exit(self, page) -> None:
        """Leave via 'Salir' so any offered slots are released straight away for other people."""
        try:
            if await page.query_selector(SEL["exit"]):
                await self._click(page, SEL["exit"])
        except Exception:  # noqa: BLE001
            pass

    async def _walk(self, page, p: SpainParams, url: str, snaps) -> CheckResult:
        await page.goto(url, wait_until="domcontentloaded", timeout=45_000)
        _, html = await self._state(page, snaps, "procedure", Page.PROCEDURE_SELECT)

        if p.office != "any":
            choice = parser.pick_option(parser.select_options(html, SEL["office"]), p.office)
            if not choice:
                offices = [t for _, t in parser.select_options(html, SEL["office"])]
                return CheckResult(CheckStatus.ERROR, message=f"office {p.office!r} not found. Offices: {offices[:15]}")
            await page.select_option(SEL["office"], choice[0])
            await self._pause(0.8, 1.5)
            html = await page.content()  # procedure list depends on office

        proc = parser.find_procedure(html, p.tokens)
        if not proc:
            available = parser.all_procedures(html)
            status = CheckStatus.LAYOUT_CHANGED if not available else CheckStatus.ERROR
            return CheckResult(status, message=f"procedure {p.tokens} not offered here. Offered: {available[:20]}")
        select_id, value, _txt = proc
        await page.select_option(f'select[id="{select_id}"]', value)  # ids contain [ ]
        await self._pause()
        await self._click(page, SEL["accept"])

        await self._state(page, snaps, "info", Page.INFO)
        await self._pause()
        await self._click(page, SEL["enter"])

        _, html = await self._state(page, snaps, "entry", Page.ENTRY_FORM)
        radio = {"nie": SEL["doc_nie"], "passport": SEL["doc_passport"], "dni": SEL["doc_dni"]}[p.doc_type]
        if await page.query_selector(radio):
            await page.check(radio)
        await page.fill(SEL["doc_number"], p.doc_number)
        await page.fill(SEL["full_name"], p.full_name.upper())
        if p.country and await page.query_selector(SEL["country"]):
            opt = parser.pick_option(parser.select_options(html, SEL["country"]), p.country)
            if opt:
                await page.select_option(SEL["country"], opt[0])
        if p.birth_year and await page.query_selector(SEL["birth_year"]):
            await page.fill(SEL["birth_year"], str(p.birth_year))
        await self._pause(2.0, 4.0)
        await self._click(page, SEL["send"])

        await self._state(page, snaps, "validate", Page.VALIDATE)
        await self._pause()
        await self._click(page, SEL["send"])  # "Solicitar Cita"

        st, html = await self._state(
            page, snaps, "result", Page.NO_SLOTS, Page.OFFICE_SELECT, Page.CONTACT_FORM, Page.SLOT_OFFER
        )
        if st == Page.NO_SLOTS:
            await self._exit(page)
            return CheckResult(CheckStatus.NO_SLOTS, message="no hay citas disponibles")

        office_name = p.office if p.office != "any" else (parser.office_from_page(html) or "Oficina asignada")
        if st == Page.OFFICE_SELECT:
            offices = parser.parse_offices(html)
            if p.depth == "offices" or not offices:
                await self._exit(page)
                return CheckResult(CheckStatus.AVAILABLE, slots=[Slot(office=o) for o in offices],
                                   message=f"{len(offices)} office(s) with availability")
            office_name = offices[0]
            pref = [o for o in offices if p.office != "any" and p.office.lower() in o.lower()]
            if pref:
                office_name = pref[0]
            opts = parser.select_options(html, SEL["office_choice"])
            val = parser.pick_option(opts, office_name) or opts[0]
            await page.select_option(SEL["office_choice"], val[0])
            await self._pause()
            await self._click(page, SEL["next"])
            st, html = await self._state(page, snaps, "contact", Page.CONTACT_FORM, Page.SLOT_OFFER, Page.NO_SLOTS)
            if st == Page.NO_SLOTS:
                return CheckResult(CheckStatus.NO_SLOTS, message="slots vanished during check")

        if st == Page.CONTACT_FORM:
            if p.depth == "offices":
                await self._exit(page)
                return CheckResult(CheckStatus.AVAILABLE, slots=[Slot(office=office_name)], message="availability")
            await page.fill(SEL["phone"], p.phone or "")
            await page.fill(SEL["email1"], p.email or "")
            if await page.query_selector(SEL["email2"]):
                await page.fill(SEL["email2"], p.email or "")
            await self._pause()
            await self._click(page, SEL["next"])
            st, html = await self._state(page, snaps, "offer", Page.SLOT_OFFER, Page.NO_SLOTS)
            if st == Page.NO_SLOTS:
                return CheckResult(CheckStatus.NO_SLOTS, message="slots vanished during check")

        slots = parser.parse_slot_offer(html, office_name) or [Slot(office=office_name)]
        await self._exit(page)  # never confirm; release immediately
        return CheckResult(CheckStatus.AVAILABLE, slots=slots, message=f"{len(slots)} slot(s) offered")
