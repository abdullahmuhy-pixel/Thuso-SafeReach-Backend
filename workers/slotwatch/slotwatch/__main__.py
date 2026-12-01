"""slotwatch CLI.

  python -m slotwatch validate              check config + provider params
  python -m slotwatch run                   start monitoring (Ctrl+C to stop)
  python -m slotwatch check <watch> [--notify] [--save-pages always]
  python -m slotwatch test-notify [channel]
  python -m slotwatch insights [watch]
  python -m slotwatch catalog spain_icp
  python -m slotwatch platform              worker for the Boardright API (env: PLATFORM_API_URL, PLATFORM_WORKER_TOKEN)
  python -m slotwatch platform --once       one short check and exit, for a scheduled job
"""
from __future__ import annotations

import argparse
import asyncio
import logging
import sys

from .config import ConfigError, load_config
from .notify import Message, build_channels


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="slotwatch")
    ap.add_argument("-c", "--config", default="config.yaml")
    ap.add_argument("--env", default=".env")
    ap.add_argument("-v", "--verbose", action="store_true")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("validate")
    sub.add_parser("run")
    p = sub.add_parser("check")
    p.add_argument("watch")
    p.add_argument("--notify", action="store_true", help="send alerts like the daemon would")
    p.add_argument("--save-pages", choices=["never", "on_error", "always"])
    p.add_argument("--headed", action="store_true", help="show the browser window")
    p = sub.add_parser("test-notify")
    p.add_argument("channel", nargs="?")
    p = sub.add_parser("insights")
    p.add_argument("watch", nargs="?")
    p = sub.add_parser("catalog")
    p.add_argument("provider", nargs="?", default="spain_icp")
    pl = sub.add_parser("platform", help="check watches for the Boardright platform API")
    pl.add_argument("--once", action="store_true",
                    help="check the longest-waiting alert group once and exit (for a scheduled job)")
    pl.add_argument("--max-checks", type=int, default=1, help="with --once: groups to check in this run (default 1)")
    a = ap.parse_args(argv)

    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s")

    if a.cmd == "platform":
        from .config import load_dotenv
        from .platform_worker import from_env

        load_dotenv(a.env)
        runner = from_env()
        try:
            if a.once:
                n = asyncio.run(runner.run_once(max_checks=a.max_checks))
                log_done = logging.getLogger("slotwatch")
                log_done.info("platform: run finished, %d check(s)", n)
                return 0
            asyncio.run(runner.run_forever())
        except KeyboardInterrupt:
            pass
        return 0

    if a.cmd == "catalog":
        from .providers.spain_icp.catalog import PROCEDURES, PROVINCES
        print("Procedures (params.procedure):")
        for k, v in PROCEDURES.items():
            print(f"  {k:22s} {v['label']}")
        print("\nProvinces (params.province: code or name):")
        for code, name in PROVINCES.items():
            print(f"  {code:2d}  {name}")
        return 0

    try:
        cfg = load_config(a.config, a.env)
    except (ConfigError, FileNotFoundError) as e:
        print(f"Config error: {e}", file=sys.stderr)
        return 2

    if a.cmd == "test-notify":
        chans = build_channels(cfg.channels)
        names = [a.channel] if a.channel else list(chans)
        for n in names:
            ok = chans[n].send(Message(title="slotwatch test", lines=["If you can read this, alerts work."],
                                       url="https://example.org", priority="high"))
            print(f"{n}: {'OK' if ok else 'FAILED'}")
        return 0

    from .engine import Engine

    if getattr(a, "save_pages", None):
        cfg.settings.save_pages = a.save_pages
    if getattr(a, "headed", False):
        cfg.settings.headless = False
    try:
        engine = Engine(cfg)
    except (ValueError, KeyError) as e:
        print(f"Config error: {e}", file=sys.stderr)
        return 2

    if a.cmd == "validate":
        for w in engine.watches.values():
            from .providers import registry
            print(f"OK  {w.id:24s} {registry.get(w.provider).describe(w)}")
        return 0
    if a.cmd == "insights":
        print("\n".join(engine.insights(a.watch)))
        return 0
    if a.cmd == "check":
        w = engine.watches.get(a.watch)
        if not w:
            print(f"unknown or disabled watch {a.watch!r}", file=sys.stderr)
            return 2

        async def once():
            try:
                r = await engine.check_watch(w, notify=a.notify)
            finally:
                await engine.browser.close()
            print(f"\n{r.status.value}: {r.message}  ({r.duration_ms} ms)")
            for s in r.slots:
                print(f"  • {s.label()}")
            if r.snapshot_dir:
                print(f"snapshots: {r.snapshot_dir}")

        asyncio.run(once())
        return 0
    if a.cmd == "run":
        try:
            asyncio.run(engine.run())
        except KeyboardInterrupt:
            pass
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
