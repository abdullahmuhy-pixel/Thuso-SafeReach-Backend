# slotwatch

Polite, self-hosted alerts for hard-to-book government appointments. Spain's Cita Previa Extranjería (ICP) works now; the UK, South Africa and Nigeria are next (see `docs/ARCHITECTURE.md`).

**It alerts; you book.** It never confirms a slot, never solves CAPTCHAs and never rotates IPs.

## Quick start (Docker)

```bash
cp config.example.yaml config.yaml     # edit watches
cp .env.example .env                   # bot token, NIE, name…
docker compose build
docker compose run --rm slotwatch python -m slotwatch -c /app/config.yaml --env /app/.env validate
docker compose run --rm slotwatch python -m slotwatch -c /app/config.yaml --env /app/.env test-notify
docker compose up -d
```

## Quick start (plain Python)

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
playwright install chromium           # or set settings.browser_channel: chrome
python -m slotwatch validate
python -m slotwatch test-notify
python -m slotwatch check huellas-madrid --save-pages always --headed   # watch one check happen
python -m slotwatch run
```

## Alerts setup

- **Telegram**: message @BotFather → `/newbot` → token. Message your bot once, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` to read your chat id.
- **ntfy (phone push)**: install the ntfy app and subscribe to a long random topic name. Put that name in `NTFY_TOPIC`. Urgent alerts use priority 5.
- **Discord**: Channel settings → Integrations → Webhooks.
- **Email**: any SMTP server (Gmail needs an app password).

## Telegram commands

`/status` · `/check <watch>` · `/pause [min] [watch]` · `/resume [watch]` · `/insights [watch]` · `/digest`

## First week checklist

1. Run `check --save-pages always --headed` once and compare `data/snapshots/…` with `tests/fixtures/spain_icp/`. If wording or IDs differ, edit `slotwatch/providers/spain_icp/selectors.py` and update the fixtures.
2. Let it run for a week, then run `python -m slotwatch insights` and copy the suggested `hot_windows` into your watch.
3. Keep `realert_minutes` and two channels on: slots often last only minutes.

## Tests

```bash
pytest -q        # 47 tests; the browser e2e tests run if Chrome/Chromium is installed
```

## Platform mode (Boardright)

In this repository slotwatch is the checking worker for the Boardright API.
Travellers create appointment watches in the app; the worker fetches them,
groups identical portal questions into one check, and posts what it saw.
The API decides who to alert, so no channels or `config.yaml` are needed.

```bash
export PLATFORM_API_URL=https://your-api.example.com
export PLATFORM_WORKER_TOKEN=...            # same as APPOINTMENTS_WORKER_TOKEN on the API
export SLOTWATCH_HOT_WINDOWS="08:45-09:45"  # optional, Europe/Madrid
python -m slotwatch platform
```

### Only when someone is waiting (scheduled job)

`python -m slotwatch platform --once` fetches the active alerts, checks the
group that has waited longest, posts the result and exits. With no active
alerts it exits in seconds without starting a browser. Run it as a Render
cron job every 10 minutes: at most 144 runs a day, inside the portal's cap of
150 checks a day, and checks only happen 07:00-23:30 Madrid time. It costs
cents when nobody is waiting, instead of an always-on worker.

Optional: `SLOTWATCH_DATA_DIR` (default `data`), `SLOTWATCH_HEADLESS=false`,
`SLOTWATCH_BROWSER_CHANNEL=chrome`, `SLOTWATCH_SAVE_PAGES=always`.
With Docker: `docker compose run -d slotwatch python -m slotwatch platform`
with those variables in `.env`.
