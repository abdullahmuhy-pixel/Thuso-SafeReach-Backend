"""Pure HTML -> meaning functions for the ICP portal. No browser here, so it's fully unit-tested."""
from __future__ import annotations

import re
from datetime import date, datetime, time
from enum import Enum

from bs4 import BeautifulSoup

from ...filters import norm
from ...models import Slot
from .catalog import option_matches
from .selectors import PHRASES, SEL


class Page(str, Enum):
    BLOCKED = "blocked"
    CAPTCHA = "captcha"
    MAINTENANCE = "maintenance"
    SESSION_EXPIRED = "session_expired"
    NO_SLOTS = "no_slots"
    SLOT_OFFER = "slot_offer"
    CONTACT_FORM = "contact_form"
    OFFICE_SELECT = "office_select"
    ENTRY_FORM = "entry_form"
    VALIDATE = "validate"
    INFO = "info"
    PROCEDURE_SELECT = "procedure_select"
    UNKNOWN = "unknown"


def _soup(html: str) -> BeautifulSoup:
    return BeautifulSoup(html, "lxml")


def _has_phrase(text: str, key: str) -> bool:
    return any(p in text for p in PHRASES[key])


def classify(html: str) -> Page:
    soup = _soup(html)
    text = norm(soup.get_text(" "))
    has = lambda css: soup.select_one(css) is not None  # noqa: E731

    if _has_phrase(text, "blocked"):
        return Page.BLOCKED
    # A visible reCAPTCHA v2 widget (div.g-recaptcha) or its challenge text. Invisible v3 scripts alone don't count.
    if has("div.g-recaptcha") or _has_phrase(text, "captcha"):
        return Page.CAPTCHA
    if _has_phrase(text, "maintenance"):
        return Page.MAINTENANCE
    if _has_phrase(text, "session_expired"):
        return Page.SESSION_EXPIRED
    if _has_phrase(text, "no_slots"):
        return Page.NO_SLOTS
    if has(SEL["slot_radio"]) or re.search(r"cita\s*\d+.*?dia:\s*\d{2}/\d{2}/\d{4}", text):
        return Page.SLOT_OFFER
    if has(SEL["phone"]) or has(SEL["email1"]):
        return Page.CONTACT_FORM
    if has(SEL["office_choice"]):
        return Page.OFFICE_SELECT
    if has(SEL["doc_number"]):
        return Page.ENTRY_FORM
    if has(SEL["consult"]):
        return Page.VALIDATE
    if has(SEL["enter"]):
        return Page.INFO
    if has(SEL["procedure_selects"]):
        return Page.PROCEDURE_SELECT
    return Page.UNKNOWN


def select_options(html: str, css: str) -> list[tuple[str, str]]:
    """[(value, text)] for a <select>, skipping placeholders."""
    el = _soup(html).select_one(css)
    if el is None:
        return []
    out = []
    for o in el.find_all("option"):
        val = (o.get("value") or "").strip()
        txt = " ".join(o.get_text(" ").split())
        if not val or val in ("-1", "0") or norm(txt).startswith("seleccion"):
            continue
        out.append((val, txt))
    return out


def find_procedure(html: str, tokens: list[str]) -> tuple[str, str, str] | None:
    """Search every tramiteGrupo select. Returns (select_id, option_value, option_text)."""
    soup = _soup(html)
    for sel in soup.select(SEL["procedure_selects"]):
        sid = sel.get("id")
        for val, txt in select_options(str(sel), "select"):
            if option_matches(txt, tokens):
                return sid, val, txt
    return None


def all_procedures(html: str) -> list[str]:
    soup = _soup(html)
    return [txt for sel in soup.select(SEL["procedure_selects"]) for _, txt in select_options(str(sel), "select")]


def pick_option(options: list[tuple[str, str]], wanted: str) -> tuple[str, str] | None:
    w = norm(wanted)
    for val, txt in options:
        if w in norm(txt):
            return val, txt
    return None


def parse_offices(html: str) -> list[str]:
    return [txt for _, txt in select_options(html, SEL["office_choice"])]


_SLOT_RE = re.compile(r"cita\s*(\d+).*?d[ií]a:\s*(\d{2}/\d{2}/\d{4}).*?hora:\s*(\d{1,2}:\d{2})", re.S)


def parse_slot_offer(html: str, office: str) -> list[Slot]:
    text = " ".join(_soup(html).get_text(" ").split()).lower()
    slots = []
    for _n, d, t in _SLOT_RE.findall(text):
        slots.append(
            Slot(
                office=office,
                date=datetime.strptime(d, "%d/%m/%Y").date(),
                time=time.fromisoformat(t if len(t) == 5 else "0" + t),
            )
        )
    return slots


def office_from_page(html: str) -> str | None:
    """Single-office provinces skip the office list; try to read the office name from the page."""
    text = " ".join(_soup(html).get_text(" ").split())
    m = re.search(r"(?:Oficina|Lugar)\s*:\s*([^\n]{5,120}?)(?:\s{2,}|Tel|Direcci|$)", text, re.I)
    return m.group(1).strip() if m else None


def today_madrid() -> date:
    from zoneinfo import ZoneInfo

    return datetime.now(ZoneInfo("Europe/Madrid")).date()
