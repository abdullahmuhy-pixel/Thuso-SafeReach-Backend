# slotwatch — architecture & plan

Personal, self-hosted alerts for hard-to-book government appointments.
**It watches, alerts, and stops before booking.** You book, usually within a minute or two of the alert.

---

## 1. Architecture and tech stack

```
            config.yaml + .env
                    │
┌───────────────────▼──────────────────────────────────────────────┐
│ Engine (asyncio)                                                 │
│  ├─ one loop per watch ──► Scheduler (polite delay, jitter,      │
│  │                          hot windows, back-off, daily budget) │
│  ├─ Gate per portal (one check at a time + minimum gap)          │
│  ├─ Provider.check()  ──► Playwright (persistent Chromium)       │
│  │        └─ parser (pure HTML → page state / slots)             │
│  ├─ Filters → Detector (new / still open / gone)                 │
│  ├─ Dispatcher → Telegram · ntfy push · Discord · Email          │
│  ├─ Store (SQLite): checks, slot lifecycle, alerts, state        │
│  ├─ Health: /health endpoint, heartbeat ping, dead-man alert     │
│  └─ Telegram commands: /status /check /pause /resume /insights   │
└──────────────────────────────────────────────────────────────────┘
```

| Choice | Why |
|---|---|
| **Python 3.11+** | Best scraping/automation ecosystem; easy to maintain alone. |
| **Playwright (real Chromium)** | The ICP portal is a multi-step, session-bound form flow with JavaScript and reCAPTCHA v3. Raw HTTP requests break on every session token change; a real browser walks the same path a person does. Persistent profile = you look like the same returning visitor, not a new bot each time. |
| **BeautifulSoup parsing, separate from the browser** | All "what does this page mean" logic is pure functions over HTML, so it is unit-tested against saved pages. When the site changes you fix one file and replay the saved HTML. |
| **SQLite** | Zero-ops, a single file, enough for years of checks. Powers de-duplication and the release-time insights. |
| **YAML + .env** | Watches are readable and editable; secrets (NIE, tokens) stay out of the config file. |
| **Telegram + ntfy as default channels** | Telegram: instant, free, has buttons, and doubles as the remote control. ntfy: a real phone push that can break through Do Not Disturb at priority 5. Email/Discord for family or backup. |
| **Docker Compose** | One command on a Raspberry Pi, home server or small VPS; restarts itself. |

Deliberately **not** used: CAPTCHA-solving services, stealth/fingerprint-spoofing plugins, rotating proxies, auto-confirming bookings. Those are what bot-resellers use, they're what gets IPs banned, and they move the project from checking politely to getting around the portal's access controls.

## 2. Spain ICP plan (built)

**Portal flow** (what `providers/spain_icp/provider.py` walks):

1. `citar?p=<INE province code>` → choose office (or any) and procedure from the `tramiteGrupo[n]` selects.
2. Info page → **Entrar**.
3. Personal data: document type (NIE/passport/DNI), number, name, sometimes nationality/birth year.
4. **Solicitar Cita**.
5. The result is one of:
   - *"En este momento no hay citas disponibles"* → `NO_SLOTS`.
   - Office list → `AVAILABLE` (depth `offices` stops here: lightest and fastest).
   - Contact form → offered slots with day/time → `AVAILABLE` with dates (depth `slots`). It then clicks **Salir**, so the offered slots go straight back to the pool.
6. `BLOCKED` (WAF page), `CAPTCHA` (visible challenge), `MAINTENANCE`, or an unrecognised page (`LAYOUT_CHANGED`) end the run, save HTML snapshots and alert you.

**Procedures pre-configured:** huellas (TIE initial/renewal/duplicate), NIE assignment, EU registration certificate, TIE collection, return authorisation, certificates. Any other procedure: set `procedure_tokens: ["words", "in", "option"]`.

**Spain-specific notes**
- Since 8 Oct 2026 the Policía have been piloting **automatic huellas appointments**, sent by email and SMS for a share of resolved files (Madrid, Barcelona, Valencia, Alicante, Málaga, Murcia and others). If nothing arrives within 20 days of your resolution, book through the portal. The huellas alert checklist includes this.
- Release times vary by province. Run for a week, then `slotwatch insights` tells you the hours slots appear and how long they last, and suggests `hot_windows`.
- If checks from a non-Spanish datacenter IP keep coming back `BLOCKED`, run it from a home connection or an EU machine. Don't add proxy rotation.
- DNI/passport appointments (citapreviadnie.es) are for Spanish nationals: a separate provider, low priority.

## 3. Monitoring, change detection, notifications, configuration

**Monitoring**
- Each watch has its own loop. Checks against the same portal go through a **Gate**: one at a time, with a minimum gap (Spain: 90 s).
- **Delay** = interval (or the hot-window interval) ± jitter, never below the provider floor (Spain: 5 min). It backs off exponentially on errors, pauses ≥1 h on CAPTCHA or BLOCKED, sleeps outside active hours, and stops at a daily budget (Spain: 150 checks per day). Your config can only make these limits *stricter*.

**Change detection**
- Filters (office include/exclude, date range, within N days, weekdays, time of day) run first. The detector then compares the matched slots with the active set in SQLite:
  - **new** → urgent alert with the slot list, the booking link and a document checklist
  - **still open** → reminder every `realert_minutes`
  - **gone** → low-priority "gone" note
- Non-answers (CAPTCHA, errors) never mark slots as gone, so a hiccup can't cause a false "gone" followed by a false "new".

**Notifications**
- Priorities map per channel: ntfy priority 5, a Discord @mention, the Telegram icon and sound, an email X-Priority header.
- Quiet hours apply per watch; new slots still break through if you want.
- Problems and health alerts go to `admin_channels`. Repeats are limited to one per 6 h per problem type.
- Every alert is logged in SQLite.

**Configuration**
- `config.yaml` lists watches, channels and limits, with `${ENV}` substitution from `.env`. `slotwatch validate` checks everything, including provider-specific params, before you run.

**Health**
- `/health` returns 200 or 503 (point Uptime Kuma at it).
- Optional healthchecks.io heartbeat.
- **Dead-man alert** after N minutes without a successful check.
- Daily digest of checks, answers and problems per watch.

## 4. Project structure

```
slotwatch/
  __main__.py          CLI: validate · run · check · test-notify · insights · catalog
  config.py            pydantic models, ${ENV} substitution, time windows
  models.py            Slot, CheckResult, CheckStatus
  engine.py            loops, Gate, alert logic, dead-man, digest
  scheduler.py         next_delay() — pure, tested
  detector.py          diff() — pure, tested
  filters.py           slot filters — pure, tested
  insights.py          release-hour histogram, slot lifetime, hot-window suggestion
  messages.py          alert wording
  store.py             SQLite
  browser.py           persistent Chromium per provider
  health.py            /health
  telegram_bot.py      remote control
  notify/              telegram, ntfy, discord, email, console + dispatcher
  providers/
    base.py            Provider interface + Snapshotter
    registry.py
    spain_icp/
      selectors.py     ALL selectors and marker phrases (edit here when the site changes)
      parser.py        HTML → page state, offices, slots
      catalog.py       provinces, procedures
      checklists.py    what to have ready
      provider.py      the walk
tests/
  fixtures/spain_icp/  one HTML file per portal page
  test_spain_parser.py, test_core.py, test_e2e_browser.py (real Chrome vs. local mock portal)
```

## 5. Implementation roadmap

| Phase | What | Status |
|---|---|---|
| 0 | Core engine, Spain ICP provider, 4 channels, health, insights, Telegram control, 47 tests | ✅ done |
| 1 | **Live calibration**: run `slotwatch check <watch> --save-pages always --headed` once per procedure. Compare the saved HTML with `tests/fixtures/spain_icp`, then update `selectors.py` and the fixtures if wording or IDs differ. Run 24/7 for a week. | next |
| 2 | Tune `hot_windows` from `insights`. Add watches for family members, each with their own params and channels. | |
| 3 | **Assisted booking (human-in-the-loop)**: the alert's "Book now" button opens a headed browser on your own machine and pre-fills the form to the slot-offer page. You pick the slot and press confirm. Optional userscript that autofills your details on the official site. | |
| 4 | **After booking**: `slotwatch booked` → .ics calendar file, reminders 7 days and 1 day before, a final document checklist, and the watch paused automatically. | |
| 5 | UK provider(s) | |
| 6 | South Africa provider(s) | |
| 7 | Nigeria provider(s) | |

## 6. Risks, legal/ethical notes, mitigations

| Risk | Mitigation |
|---|---|
| **Terms of service / automated access** — the sede's legal notice may restrict automated use. | Behaves like one person checking now and then: 5-min floor, daily cap, one check at a time, human-paced steps, exits with Salir, never books, never resells. Read the portal's *aviso legal*. Personal use only. |
| **Contributing to the slot-hoarding problem** — in Spain, bot-booking and reselling citas has been treated as an offence. | Never confirms or holds slots. Releases offered slots immediately. No resale features, and none should be added. |
| **IP blocked** | Long back-off on `BLOCKED`, admin alert, conservative defaults. If it keeps happening, slow down. Don't rotate proxies. |
| **CAPTCHA** | Detected, never solved. Pause plus an alert to check manually. |
| **Site changes** | Selectors live in one file. Unknown pages become `LAYOUT_CHANGED` with saved HTML. Fixture tests plus a browser e2e test against a mock portal. |
| **Personal data (NIE, name, phone)** | Stays in `.env` on your machine. Never logged (snapshots are local and only saved on error). For family or friends: their consent, their own watch. |
| **Missed alerts** | Two channels per watch, dead-man alert, /health, heartbeat, daily digest. |
| **Fraud lookalikes** | Booking links always point to the official domain. Alerts never ask for payment. |

## 7. Expanding to UK → South Africa → Nigeria

The same recipe works for every portal:

1. Walk the flow by hand with the browser's DevTools open and note each page.
2. Run with `save_pages: always` to capture fixtures.
3. Write `selectors.py` + `parser.py` and test them against the fixtures.
4. Write `provider.py` (a subclass of `Provider` that implements `validate`, `check`, `booking_url` and `checklist`) and register it.
5. Set conservative `default_limits`.

If the official page itself loads availability from a JSON endpoint, reading that endpoint in the same logged-in session is lighter than rendering pages. Still keep the same limits.

Verify each flow when you build it: these portals change often.

- **UK — UKVCAS (in-country biometrics).** Availability is only visible inside your own UKVCAS account after the online application. Plan: log in once in a **headed persistent profile** that you control (`--headed`). The provider then reads the centre and date calendar in that session and alerts on free (non-premium) slots by centre and date. Low frequency (≥10 min). Session expiry → "please log in again" alert.
  **VACs abroad** (TLScontact or VFS, depending on the country) sit behind heavy bot protection. Treat them as human-in-the-loop: low-frequency checks; if a challenge appears, alert and stop.
- **South Africa — Home Affairs.** Smart ID and passport branch bookings (BABS / eHomeAffairs flows): watch the branch list for open dates in your chosen branches. DIRCO legalisation (Pretoria): watch the booking calendar for open days. Both are lower-traffic, so 10–15 min intervals and SAST quiet hours are fine.
- **Nigeria — NIS passport.** After payment, the applicant picks a processing centre and date. The provider watches your chosen centres for dates within your range.
  **POSSAP police character certificate**: watch the biometric-capture scheduling for your state command. Expect slow pages, so use generous timeouts and retries rather than faster polling.

Each new country is just a `providers/<name>/` folder. The engine, alerts, insights, health and Telegram control work unchanged.
