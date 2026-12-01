"""Drives the real Playwright walk against a local mock of the ICP portal built from the fixtures.

Skipped automatically when no Chrome/Chromium is available.
"""
import asyncio
import shutil
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from slotwatch.browser import BrowserManager
from slotwatch.config import Watch
from slotwatch.models import CheckStatus
from slotwatch.providers.base import CheckContext
from slotwatch.providers.spain_icp import provider as prov_mod

FX = Path(__file__).parent / "fixtures" / "spain_icp"
CHROME = shutil.which("google-chrome") or shutil.which("chromium")
pytestmark = pytest.mark.skipif(not CHROME, reason="no Chrome available")

FLOW = {
    "/icpplus/citar": ("procedure.html", {"btnAceptar": "/icpplus/acInfo"}),
    "/icpplus/acInfo": ("info.html", {"btnEntrar": "/icpplus/acEntrada"}),
    "/icpplus/acEntrada": ("entry.html", {"btnEnviar": "/icpplus/acValidarEntrada"}),
    "/icpplus/acValidarEntrada": ("validate.html", {"btnEnviar": "/icpplus/result"}),
    "/icpplus/contact": ("contact.html", {"btnSiguiente": "/icpplus/offer"}),
    "/icpplus/offer": ("offer.html", {"btnSalir": "/icpplus/bye"}),
}
RESULT = {"no_slots": ("no_slots.html", {"btnSalir": "/icpplus/bye"}),
          "offices": ("offices.html", {"btnSiguiente": "/icpplus/contact", "btnSalir": "/icpplus/bye"}),
          "blocked": ("blocked.html", {})}


def serve(scenario: str):
    visits: list[str] = []

    class H(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            path = self.path.split("?")[0]
            if "favicon" not in path:
                visits.append(path)
            if path == "/icpplus/bye":
                page, nav = None, {}
            elif path == "/icpplus/result":
                page, nav = RESULT[scenario]
            else:
                page, nav = FLOW.get(path, (None, {}))
            html = (FX / page).read_text(encoding="utf-8") if page else "<html><body>bye</body></html>"
            js = "<script>const M=%s;document.addEventListener('click',e=>{if(M[e.target.id])location.href=M[e.target.id]});</script>" % nav
            body = html.replace("</body>", js + "</body>").encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):
            pass

    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, visits


def run(scenario, tmp_path, monkeypatch, **params):
    srv, visits = serve(scenario)
    monkeypatch.setattr(prov_mod, "CITAR", f"http://127.0.0.1:{srv.server_port}/icpplus/citar?p={{province}}")
    p = prov_mod.SpainICP()

    async def no_pause(*a, **k):
        return None

    monkeypatch.setattr(p, "_pause", no_pause)
    w = Watch(id="t", provider="spain_icp", notify=["x"],
              params={"province": 28, "doc_number": "Y1234567X", "full_name": "Ana Test", "country": "sudafrica",
                      **params})

    async def go():
        bm = BrowserManager(tmp_path, headless=True, channel="chrome")
        try:
            return await p.check(w, CheckContext(bm, tmp_path, "on_error", None))
        finally:
            await bm.close()

    try:
        return asyncio.run(go()), visits
    finally:
        srv.shutdown()


def test_no_slots(tmp_path, monkeypatch):
    r, visits = run("no_slots", tmp_path, monkeypatch)
    assert r.status == CheckStatus.NO_SLOTS, r.message
    assert visits[-1] == "/icpplus/bye"  # exited politely


def test_offices_depth(tmp_path, monkeypatch):
    r, visits = run("offices", tmp_path, monkeypatch)
    assert r.status == CheckStatus.AVAILABLE, r.message
    assert [s.office for s in r.slots] == ["CNP MADRID - ALUCHE, Avda. de los Poblados, S/N", "CNP GETAFE, C/ Churruca, 4"]
    assert "/icpplus/contact" not in visits


def test_slots_depth_never_confirms(tmp_path, monkeypatch):
    r, visits = run("offices", tmp_path, monkeypatch, depth="slots", phone="600000000", email="a@b.es", office="aluche")
    assert r.status == CheckStatus.AVAILABLE, r.message
    assert [(s.office.split(",")[0], s.date.isoformat(), s.time.strftime("%H:%M")) for s in r.slots] == [
        ("CNP MADRID - ALUCHE", "2026-12-09", "09:40"), ("CNP MADRID - ALUCHE", "2026-12-15", "13:20")]
    assert visits[-1] == "/icpplus/bye"


def test_blocked_saves_snapshots(tmp_path, monkeypatch):
    r, _ = run("blocked", tmp_path, monkeypatch)
    assert r.status == CheckStatus.BLOCKED
    assert r.snapshot_dir and any(Path(r.snapshot_dir).iterdir())
