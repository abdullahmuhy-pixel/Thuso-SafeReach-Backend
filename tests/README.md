# Automated tests

Run everything with:

```
npm test
```

CircleCI runs the same command on every push to every branch (see `.circleci/config.yml`).
The tests use Node's built-in test runner — no extra packages needed.

## How they work

Most tests start the **real** Express app (`server.js`: the real middleware, routes,
JWT, bcrypt and error handler) on a random port and talk to it over HTTP. Only the
data layer is swapped for in-memory fakes (`tests/helpers/fakes.js`), which is what the
repository pattern from the Task 1 design makes possible — so no MongoDB connection
or `.env` file is needed.

| File | What it covers |
|---|---|
| `validators.test.js` | Whitelist input validation (patterns, required fields, bad ids, arrays/objects) |
| `totp.test.js` | 2FA maths against the official RFC 4226 / RFC 6238 test vectors, secret encryption, recovery codes |
| `auth.api.test.js` | Register, login, password change, session revocation, deactivated accounts |
| `members.api.test.js` | Check-ins, SOS alerts, incident reports, role separation |
| `coordinator.api.test.js` | Dashboard, resolving alerts, reviewing incidents, the check-in sweeper |
| `branches.api.test.js` | Branch-scoped visibility: who sees which alerts, incident reports and members; routing by the member's branch |
| `admin.api.test.js` | Accounts, roles, branches, deactivate/reactivate, password reset |
| `twofactor.api.test.js` | Two-step login, recovery codes, replay and brute-force protection, resets |
| `errors.api.test.js` | Malformed input and internal failures never crash the server or leak internals |
| `flights.unit.test.js` | Flight dates, search rules, currency conversion, ranking scores, price-alert rules, sample fares, Travelpayouts and Duffel mapping against recorded responses, the search robot (merge, failures, cache) |
| `flights.api.test.js` | Flight search and calendar over HTTP, price watches (ownership, limits, pause/resume), the price robot raising alerts, expiry, the alert inbox |
| `appointments.unit.test.js` | Catalogue, watch input rules, slot filters, change detection (new, still open, gone, CAPTCHA ignored), alert wording, field encryption |
| `appointments.api.test.js` | Watches with encrypted identity never echoed, consent and limits, privacy, worker token, worker results reaching the inbox, one result fanning out to a group, the staff desk with branch scoping |
| `appointments.services.unit.test.js` | Service catalogue checks (official https links, dated sources, no promises of faster processing, free services marked, own-profile systems marked, Nigeria and South Africa coverage), request validation (dates, locations, restricted services), status transitions |
| `appointments.requests.api.test.js` | Public catalogue by country, traveller requests (consent, owner-only, cancel, limit of five), agent desk taking a request to booked with the traveller seeing it, branch scoping |
| `appointments.documents.unit.test.js` | Document checklist rules: file types by content, filing suggestions from names, missing and problem documents, expiry checks (6-month window), pack names |
| `appointments.documents.api.test.js` | Uploads: checklist placement, type and size limits, encryption at rest, owner-only access, re-filing and not-needed lines, agent review in checklist order, branch scoping, removal with the account |
| `appointments.agency.test.js` | Agency accounts: account type at sign-up and in Profile, client details and permission, clients private to one agency, per-client documents and requests, desk shows agency and client, higher limits, removal with the account |
| `production.test.js` | Going live: required settings, readiness report (admins only, no values), first admin from settings, no sample fares in production |
| `account.delete.api.test.js` | Deleting your own account: password confirmation, members only, every module's data removed, agency records unlinked, old token refused |
| `app.data.test.js` | Traveller app: every emergency number has a source, core markets checked, audit corrections kept, hands-only CPR advice, phrases complete, no emoji, service worker caches every module, app served at `/app/` with the right security policy |
| `desk.stream.test.js` | Live desk stream: staff only, an SOS reaches the right branch within a second, other branches get nothing, events carry no personal details, resolutions and incidents are streamed |
| `agency.unit.test.js` | Money in cents, quote totals and VAT rounding, input rules, booking state, Paystack webhook signatures (new and old headers, rotation, stale timestamps) |
| `agency.api.test.js` | Customer, trip, quote, booking and payment journey; account linking needs agent confirmation; branch scoping; expired quotes; manual payments capped at the balance; Paystack checkout verified and recorded once; wrong amounts refused; webhook signature and retries; reports per currency |
| `platform.api.test.js` | Brand settings, module registry rules (unique paths, mount order, `MODULES` switch), `GET /api/platform`, old SafeReach paths still answering |
| `models.test.js` | Mongoose schema rules and that secrets are never serialised (needs no database) |

## Not covered

The real Mongoose queries inside `repositories/` are not exercised here — that would need
a database (for example `mongodb-memory-server`). The tests prove the API logic around them.

The Python worker has its own suite: `cd workers/slotwatch && python -m pytest -q` (CircleCI job `worker-tests`).
