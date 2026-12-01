from datetime import date, time
from pathlib import Path

import pytest

from slotwatch.providers.spain_icp import parser
from slotwatch.providers.spain_icp.catalog import PROCEDURES, province_code
from slotwatch.providers.spain_icp.parser import Page

FX = Path(__file__).parent / "fixtures" / "spain_icp"


def load(name):
    return (FX / name).read_text(encoding="utf-8")


@pytest.mark.parametrize("fixture,expected", [
    ("procedure.html", Page.PROCEDURE_SELECT),
    ("info.html", Page.INFO),
    ("entry.html", Page.ENTRY_FORM),          # invisible reCAPTCHA v3 script must NOT count as captcha
    ("validate.html", Page.VALIDATE),
    ("no_slots.html", Page.NO_SLOTS),
    ("offices.html", Page.OFFICE_SELECT),
    ("contact.html", Page.CONTACT_FORM),
    ("offer.html", Page.SLOT_OFFER),
    ("blocked.html", Page.BLOCKED),
    ("captcha.html", Page.CAPTCHA),
    ("maintenance.html", Page.MAINTENANCE),
])
def test_classify(fixture, expected):
    assert parser.classify(load(fixture)) == expected


def test_unknown_page():
    assert parser.classify("<html><body>hola</body></html>") == Page.UNKNOWN


@pytest.mark.parametrize("key,value", [("huellas", "4010"), ("nie", "4031"), ("certificado_ue", "4079"), ("recogida_tie", "4036")])
def test_find_procedure(key, value):
    sid, val, txt = parser.find_procedure(load("procedure.html"), PROCEDURES[key]["tokens"])
    assert sid == "tramiteGrupo[1]" and val == value


def test_procedure_not_offered():
    assert parser.find_procedure(load("procedure.html"), ["autorizacion de regreso"]) is None
    assert len(parser.all_procedures(load("procedure.html"))) == 5


def test_office_pick_accent_insensitive():
    opts = parser.select_options(load("procedure.html"), "#sede")
    assert parser.pick_option(opts, "alcala")[0] == "2"
    assert parser.pick_option(opts, "aluche")[0] == "1"


def test_parse_offices_skips_placeholder():
    assert parser.parse_offices(load("offices.html")) == [
        "CNP MADRID - ALUCHE, Avda. de los Poblados, S/N", "CNP GETAFE, C/ Churruca, 4"]


def test_parse_slot_offer():
    slots = parser.parse_slot_offer(load("offer.html"), "CNP GETAFE")
    assert [(s.date, s.time) for s in slots] == [(date(2026, 12, 9), time(9, 40)), (date(2026, 12, 15), time(13, 20))]
    assert all(s.office == "CNP GETAFE" for s in slots)


@pytest.mark.parametrize("v,code", [(28, 28), ("28", 28), ("Madrid", 28), ("málaga", 29), ("Baleares", 7), ("Alicante", 3)])
def test_province_code(v, code):
    assert province_code(v) == code


def test_province_unknown():
    with pytest.raises(ValueError):
        province_code("Atlantis")
