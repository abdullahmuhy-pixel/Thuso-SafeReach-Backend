"""Platform mode: grouping, mapping, polite scheduling, posting results."""
import asyncio
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

import pytest

from slotwatch.config import Schedule
from slotwatch.engine import Gate
from slotwatch.models import CheckResult, CheckStatus, Slot
from slotwatch.platform_worker import Budget, PlatformRunner, group_key, result_payload, to_watch
from slotwatch.providers import registry

NOON = datetime(2026, 12, 2, 12, 0, tzinfo=ZoneInfo("Europe/Madrid"))


def api_watch(id_, province=28, office="any", depth="offices", **identity):
    ident = {"docType": "nie", "docNumber": f"Y{id_[-7:]}X".upper(), "fullName": "ANA PEREZ", **identity}
    return {"id": id_, "provider": "spain_icp", "province": province, "procedure": "huellas",
            "office": office, "depth": depth, "identity": ident}


class FakeClient:
    def __init__(self, watches):
        self.watches = watches
        self.posted = []
        self.fail_post = False

    def get_watches(self):
        return list(self.watches)

    def post_result(self, ids, payload):
        if self.fail_post:
            raise RuntimeError("API down")
        self.posted.append((list(ids), payload))
        return {"processed": len(ids)}


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


@pytest.fixture
def make_runner(monkeypatch):
    def make(watches, results):
        seq = iter(results)
        seen = []

        async def fake_check(watch, ctx):
            seen.append(watch.params["doc_number"])
            return next(seq)

        monkeypatch.setattr(registry.get("spain_icp"), "check", fake_check)
        client, clock = FakeClient(watches), Clock()
        r = PlatformRunner(client, ctx=None, clock=clock, now_local=lambda: NOON, rng=__import__("random").Random(1),
                           schedule=Schedule(jitter=0))
        r.gates["spain_icp"] = Gate(0)
        r.seen = seen
        return r, client, clock
    return make


def run(coro):
    return asyncio.run(coro)


def test_group_key_ignores_office_case_and_spacing():
    assert group_key(api_watch("a" * 24, office=" Aluche ")) == group_key(api_watch("b" * 24, office="aluche"))
    assert group_key(api_watch("a" * 24, province=8)) != group_key(api_watch("b" * 24))


def test_to_watch_maps_api_fields_to_provider_params():
    w = to_watch(api_watch("ab" * 12, depth="slots", phone="+34600000000", email="a@b.es", birthYear=1990), Schedule())
    assert w.id == "p-" + "ab" * 12
    assert w.params == {"province": 28, "procedure": "huellas", "office": "any", "doc_type": "nie",
                        "doc_number": "YBABABABX", "full_name": "ANA PEREZ", "depth": "slots",
                        "birth_year": 1990, "phone": "+34600000000", "email": "a@b.es"}


def test_one_check_per_group_and_result_fans_out(make_runner):
    ws = [api_watch("c" * 24), api_watch("a" * 24), api_watch("b" * 24, province=8)]
    r, client, clock = make_runner(ws, [CheckResult(CheckStatus.AVAILABLE, [Slot("CNP Aluche")]),
                                        CheckResult(CheckStatus.NO_SLOTS)])
    r.refresh()
    assert len(r.groups) == 2
    clock.t += 60  # past the startup stagger
    run(r.step())
    run(r.step())
    ids = sorted(tuple(x[0]) for x in client.posted)
    assert ids == [("a" * 24, "c" * 24), ("b" * 24,)]
    madrid = [p for i, p in client.posted if len(i) == 2][0]
    assert madrid == {"status": "available", "message": "", "slots": [{"office": "CNP Aluche", "date": None, "time": None}]}
    assert r.budget.used("spain_icp", NOON.date()) == 2


def test_next_check_respects_provider_floor_and_captcha_pause(make_runner):
    r, client, clock = make_runner([api_watch("a" * 24)], [CheckResult(CheckStatus.NO_SLOTS), CheckResult(CheckStatus.CAPTCHA)])
    r.refresh()
    clock.t += 60
    run(r.step())
    g = next(iter(r.groups.values()))
    assert g.next_run - clock.t == 600            # 10 min interval, no jitter, >= 5 min floor
    clock.t = g.next_run
    run(r.step())                                 # also refreshes: groups are rebuilt, state kept
    g = next(iter(r.groups.values()))
    assert g.next_run - clock.t >= 3600           # CAPTCHA: at least an hour
    assert g.failures == 1


def test_failed_check_rotates_to_another_members_details(make_runner):
    ws = [api_watch("a" * 24), api_watch("b" * 24)]
    r, client, clock = make_runner(ws, [CheckResult(CheckStatus.ERROR, message="bad document"),
                                        CheckResult(CheckStatus.NO_SLOTS)])
    r.refresh()
    clock.t += 60
    run(r.step())
    clock.t = next(iter(r.groups.values())).next_run
    run(r.step())
    assert r.seen[0] != r.seen[1]


def test_invalid_and_unsupported_watches_are_skipped(make_runner):
    bad = api_watch("a" * 24, depth="slots")  # slots depth without phone/email
    other = {**api_watch("b" * 24), "provider": "uk_ukvcas"}
    r, client, clock = make_runner([bad, other, api_watch("c" * 24)], [])
    r.refresh()
    assert [g.ids for g in r.groups.values()] == [["c" * 24]]


def test_refresh_keeps_group_schedule(make_runner):
    r, client, clock = make_runner([api_watch("a" * 24)], [CheckResult(CheckStatus.NO_SLOTS)])
    r.refresh()
    clock.t += 60
    run(r.step())
    before = next(iter(r.groups.values())).next_run
    client.watches.append(api_watch("b" * 24))  # a second traveller joins the same group
    r.refresh()
    g = next(iter(r.groups.values()))
    assert g.next_run == before and g.ids == ["a" * 24, "b" * 24]


def test_api_outage_does_not_stop_checking(make_runner):
    r, client, clock = make_runner([api_watch("a" * 24)], [CheckResult(CheckStatus.NO_SLOTS)])
    r.refresh()
    client.fail_post = True
    clock.t += 60
    assert run(r.step()).status == CheckStatus.NO_SLOTS


def test_budget_resets_each_day():
    b = Budget()
    b.add("spain_icp", date(2026, 12, 2))
    b.add("spain_icp", date(2026, 12, 2))
    assert b.used("spain_icp", date(2026, 12, 2)) == 2
    assert b.used("spain_icp", date(2026, 12, 3)) == 0


def test_result_payload_formats_dates_and_times():
    r = CheckResult(CheckStatus.AVAILABLE, [Slot("X", date(2026, 12, 9), time(9, 40))], message="m" * 400)
    p = result_payload(r)
    assert p["slots"] == [{"office": "X", "date": "2026-12-09", "time": "09:40"}]
    assert len(p["message"]) == 300


# ---- run once (scheduled job) ------------------------------------------

def test_run_once_with_no_alerts_checks_nothing(make_runner):
    r, client, _ = make_runner([], [])
    assert run(r.run_once()) == 0
    assert client.posted == [] and r.seen == []


def test_run_once_checks_the_longest_waiting_group_only(make_runner):
    ws = [dict(api_watch("a" * 24, province=28), lastCheckedAt="2026-12-02T10:00:00Z"),
          dict(api_watch("b" * 24, province=8), lastCheckedAt="2026-12-02T09:00:00Z"),
          dict(api_watch("c" * 24, province=46), lastCheckedAt="2026-12-02T11:00:00Z")]
    r, client, _ = make_runner(ws, [CheckResult(CheckStatus.NO_SLOTS)])
    assert run(r.run_once()) == 1
    assert client.posted[0][0] == ["b" * 24]  # Barcelona waited longest


def test_run_once_puts_never_checked_groups_first(make_runner):
    ws = [dict(api_watch("a" * 24, province=28), lastCheckedAt="2026-12-02T09:00:00Z"),
          dict(api_watch("b" * 24, province=8), lastCheckedAt=None)]
    r, client, _ = make_runner(ws, [CheckResult(CheckStatus.NO_SLOTS), CheckResult(CheckStatus.NO_SLOTS)])
    assert run(r.run_once(max_checks=2)) == 2
    assert [p[0] for p in client.posted] == [["b" * 24], ["a" * 24]]


def test_run_once_respects_checking_hours(make_runner):
    r, client, _ = make_runner([api_watch("a" * 24)], [])
    r.now_local = lambda: datetime(2026, 12, 2, 3, 0, tzinfo=ZoneInfo("Europe/Madrid"))
    assert run(r.run_once()) == 0
    assert client.posted == []
