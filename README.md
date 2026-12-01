# Boardright — platform API

Backend for **Boardright**, a travel and tourism agency platform. One API
serves every product line:

| Module | What it does | Status |
|---|---|---|
| Accounts | Traveller and staff accounts, roles, branches, two-factor sign-in | Live |
| SafeReach (safety) | Check-in timers, SOS, incident reports, coordinator response desk | Live |
| Flights | Cheapest-fare search, fare calendar, price watches with drop alerts | Live |
| Appointments | Alerts when visa, residence and ID appointment slots open (Spain live; UK, South Africa, Nigeria next) | Live |
| Agency | Customers, trips (itineraries), quotes, bookings, payments (Paystack, EFT, cash), reports | Live |

The business name lives in `.env` (`BRAND_NAME`), so renaming is a settings
change. The full plan is in [`docs/PLATFORM.md`](docs/PLATFORM.md).

This repository started as the Thuso SafeReach backend for WIL 3
(XADAD7112/w, Task 2). The `main` branch keeps that submission exactly as
marked; the platform work happens on the `travel-platform` branch.

## Live system

| Part | Address |
|---|---|
| Member app | https://abdullahmuhy-pixel.github.io/Thuso-SafeReach-Backend/ |
| Dashboard | https://abdullahmuhy-pixel.github.io/Thuso-SafeReach-Backend/coordinator.html |
| API health check | https://thuso-safereach-backend.onrender.com/api/health |

The API runs on a free Render instance that sleeps when idle, so the first
request after a quiet period can take up to a minute. No sign-in details are
kept in this repository.

## What SafeReach does

- Members register, start a check-in timer, send an SOS (button or shake) and
  log incidents.
- If a check-in runs out unconfirmed, the server raises an SOS alert by itself
  (`modules/safety/services/CheckInSweeper.js`, every 30 seconds).
- Coordinators see and resolve alerts and review incidents for their branch.
- Admins also manage accounts, roles, branches, deactivation, password resets
  and two-factor resets.
- Optional two-factor authentication (RFC 6238) for coordinators and admins.

## Structure and design patterns

```
server.js            security middleware, mounts every enabled module, error handler
core/                shared by all modules
  config/            db.js, brand.js
  middleware/        auth (JWT + roles), validators, async error forwarding
  services/          AuthService, TotpService
  notifications/     NotificationService (strategy) + SMS/push senders + dispatcher
modules/
  index.js           module registry (MODULES=… in .env switches modules on/off)
  accounts/          routes, repositories, models, services for users and branches
  safety/            SafeReach: check-ins, SOS, incidents, coordinator desk, sweeper
  flights/           fare providers, search robot, price watches + sweeper, alert inbox
  appointments/      appointment watches, worker API, alert rules, staff desk
  agency/            customers, trips, quotes, bookings, Paystack payments, reports
workers/
  slotwatch/         Python + Playwright worker that checks government portals
app/                 the redesigned traveller web app, served at /app/ (see below)
seed/  tests/  docs/
index.html, coordinator.html, website.html, api.js, sw.js   original SafeReach pages (kept until the agency desk replaces them)
```

Each module is a folder that exports `{ id, name, description, required, mounts, start }`.
Adding a product line means adding a folder and one line in `modules/index.js`.

| Pattern | Where it lives |
|---|---|
| Module registry | `modules/index.js` — `server.js` never lists routes by hand |
| Repository | `modules/*/repositories/` — routes never touch Mongoose models directly |
| Observer | `core/events.js`: SOS, check-in, incident and appointment events published to the live desk stream |
| Strategy | `core/notifications/NotificationService.js` with `SMSNotifier.js` and `PushNotifier.js`; flight fare sources in `modules/flights/providers/` |
| Singleton | `core/services/AuthService.js` |

## Setup

```
cp .env.example .env
# fill in MONGO_URI (MongoDB Atlas) and JWT_SECRET
npm install
npm run seed    # creates the first admin and coordinator
npm run dev
```

The seed script holds no passwords. Set `SEED_ADMIN_PASSWORD` and
`SEED_COORDINATOR_PASSWORD` in `.env`, or leave them out and a random
one-time password is printed once in the terminal. Change it after first
sign-in.

## Tests and CI

```
npm test
```

The automated suite starts the real Express app and sends real
HTTP requests, with in-memory repositories instead of a database, so it needs
no database and no secrets. It uses Node's built-in test runner. It covers
validation, accounts and sessions, check-ins, SOS, incidents, coordinator and
admin features, branch scoping, two-factor login, error handling and the
platform layer (brand, module registry, `/api/platform`). See
`tests/README.md`.

CircleCI runs `npm test` on every push to every branch (`.circleci/config.yml`).
Only pushes to `main` redeploy the API on Render and republish the pages.

## Accounts

- Members self-register through `POST /api/auth/register`.
- Coordinators and admins have no public registration. The seed script creates
  the first ones; after that an admin creates them through the Users tab or
  `POST /api/admin/users`. They sign in through a separate login so two-factor
  authentication cannot be skipped.

## Traveller web app (`app/`)

One app for every screen size, with no build step (plain ES modules, served
by the API at `/app/`):

| Screen | Navigation |
|---|---|
| Phone (under 640 px) | Bottom tab bar, floating SOS button |
| Tablet (640 to 1023 px) | Icon rail on the left, SOS in the top bar |
| Laptop and desktop (1024 px and up) | Hamburger menu that opens the side menu: it covers the page on laptops and pushes the page aside on wide screens (remembered) |

Sections: Home (alerts inbox, check-in, next trip), Flights, Appointments,
Safety (SOS, check-in, reports, help near me, emergency numbers with
sources, guide, phrases, safety profile), Trips and Profile. It works offline
for the app shell, and SOS, check-in updates and reports are queued until a
connection returns. The brand name comes from `GET /api/platform`.

The **agency desk** for staff is `app/desk.html` (served at `/app/desk.html`)
and replaces `coordinator.html`. It uses the same three layouts:
- On phones it shows Live, Check-ins, Incidents, Customers and More.
- On tablets and computers it shows every screen.

What staff get:
- **Sign-in:** two-factor sign-in.
- **Live screen:** SOS alerts with call, location and resolve; running check-ins; incidents to review; appointment-checker health.
- **Records:** check-in and incident logs, customers, appointment alerts.
- **Admin:** staff accounts (roles, branches, password and 2FA resets) and branches.
- **Alerts arrive instantly:** `GET /api/coordinator/stream` (server-sent events) tells the desk when an SOS, missed check-in, incident or open appointment slot happens, with sound and optional desktop notifications. If the stream drops, the desk refreshes every 30 seconds.

## Main endpoints

| Area | Endpoints | Who |
|---|---|---|
| Auth | `/api/auth/register`, `/login`, `PATCH /password` | Member / any signed-in user |
| Staff auth | `/api/coordinator/auth/login`, `/verify-2fa`, `/2fa/setup`, `/enable`, `/disable` | Coordinator, admin |
| Check-in | `POST /api/checkin`, `GET /active`, `GET /history`, `PATCH /:id/extend`, `/:id/location`, `/:id/safe` (optional lat/lng) | Member |
| SOS | `POST /api/sos`; `GET /api/sos`, `PATCH /:id/resolve` | Member; coordinator, admin |
| Incidents | `POST /api/incidents`, `GET /mine`; `GET /api/incidents`, `PATCH /:id/review` | Member; coordinator, admin |
| Dashboard | `GET /api/coordinator/dashboard`, `/members` | Coordinator, admin |
| Admin | `/api/admin/users` (create, role, active, branch, reset-password, reset-2fa), `/api/admin/branches` | Admin |
| Flights | `GET /api/flights/search`, `/calendar`, `/sources` | Public |
| Price watches | `/api/flights/watches` (create, list, get, pause/resume, target, delete), `/api/flights/alerts` (inbox, mark read) | Any signed-in user |
| Appointments | `GET /api/appointments/catalog`; `/api/appointments/watches` (create, list, get, update, delete), `/alerts` | Public; any signed-in user |
| Appointments desk | `GET /api/appointments/desk` (watches, open slots, worker health) | Coordinator, admin |
| Appointments worker | `GET /api/appointments/worker/watches`, `POST /results` | Worker token |
| Agency (staff) | `/api/agency/customers`, `/trips`, `/quotes` (create, edit draft, send, cancel), `/bookings` (record payment, cancel), `/reports`, `/config` | Coordinator, admin |
| Agency (traveller) | `GET /api/agency/my/summary`; accept or decline a quote; `POST /my/bookings/:id/pay` (Paystack); `POST /my/payments/verify` | Signed-in traveller |
| Payments | `POST /api/agency/payments/paystack/webhook` (signature checked on the raw body) | Paystack |
| Platform | `GET /api/platform` (brand name and enabled modules) | Public |
| Health | `GET /api/health` | Public |

## Security notes

Passwords are hashed with bcrypt (12 rounds); sessions are signed tokens that
last one hour and stop working after a password change; every field is
checked against a whitelist pattern; errors return a generic message; secrets
live in environment variables, never in the repository. Identity documents for
appointment watches are encrypted (AES-256-GCM, `core/services/FieldCipher.js`),
never returned by the API, and deleted with the watch.

## Known limitations

- SMS and push senders are stubs that only log; no provider is connected.
- The dashboard refreshes every 15 seconds, so the 5-second alert target from
  Task 1 is not met. Server-sent events or WebSockets would fix this.
- The free hosting tier sleeps when idle.
- Medical ID and trip plans stay on the phone and are not synced.
- Two-factor setup uses a typed key; there is no QR code.
- Members cannot choose their own branch; an admin assigns it.
- Temporary passwords are not forced to change on first sign-in.
- The real MongoDB queries are not run by the automated tests.

## Mobile apps

The traveller app is also packaged for Google Play and the App Store with Capacitor. See [mobile/README.md](mobile/README.md) for building, testing and publishing.

## Going live

See [docs/GO_LIVE.md](docs/GO_LIVE.md): what the code already handles, what needs the owner's accounts, and the deploy steps (Render Blueprint in `render.yaml`).
