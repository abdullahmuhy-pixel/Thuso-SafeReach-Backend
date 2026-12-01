# Thuso Travel — platform plan

A travel and tourism agency platform built on the Thuso SafeReach backend.
One account works across all of these:

1. **Flights**: a robot that finds the cheapest fares and watches prices for you.
2. **Appointments**: alerts when hard-to-get visa, ID and passport appointment slots open.
3. **SafeReach**: check-ins, SOS and incident reporting while you travel.
4. **Agency**: trips, quotes, bookings, payments and customer records for staff.

The working name is **Thuso Travel**. "Thuso" means "help" in Sesotho and
Setswana, and the original SafeReach brief was written for the "Thuso Travel
Safety Network". The name is a setting (`BRAND_NAME`), so a final name costs
nothing to change.

---

## 1. Architecture: a modular monolith

```
                 Web app (traveller)        Agency desk (staff)
                          \                    /
                           GET /api/platform  (brand + enabled modules)
                                     |
   ┌─────────────────────── server.js (one Express API) ───────────────────────┐
   │ core/  auth + roles · validation · notifications (SMS, push, email)        │
   │ modules/                                                                   │
   │   accounts      users, roles, branches, 2FA                (required)      │
   │   safety        SafeReach check-ins, SOS, incidents        (live)          │
   │   flights       search, fare calendar, price watches       (live)          │
   │   appointments  appointment watches, alerts, booking help  (planned)       │
   │   agency        trips, quotes, bookings, payments, CRM     (planned)       │
   └───────────────────────────────────┬────────────────────────────────────────┘
                                       │ MongoDB Atlas
   workers/slotwatch (Python) ─────────┘ reads appointment watches from the API,
                                         posts results back; sends no alerts itself
```

Why one API with modules, not separate services: one person runs this. One
deployment, one database, one login and one test suite are far cheaper to
keep alive. Modules keep the code apart, so any module can move into its own
service later if it needs to scale.

**Module contract.** Each `modules/<id>/index.js` exports
`{ id, name, description, required, mounts: [[path, router]], start() }`.
`server.js` mounts whatever `modules/index.js` lists. `MODULES=flights,safety`
in `.env` switches modules on or off. The web app reads `GET /api/platform`
and only shows navigation for enabled modules.

**Roles.** These are the existing roles. The UI will relabel them; the API
keeps the old names so nothing breaks.

| Role in API | Shown as | Can |
|---|---|---|
| `member` | Traveller | Use flights, appointments and SafeReach for themselves |
| `coordinator` | Agent | Serve customers in their branch: safety desk, quotes, bookings |
| `admin` | Admin | Everything, plus staff, branches and settings |

## 2. Flights module (live)

**Data sources.** Flight APIs changed in 2026. Amadeus closed its self-service
developer portal on 17 July 2026, so it is out unless you sign an enterprise
contract. The module uses two providers behind one `FareProvider` interface:

| Provider | Used for | Money |
|---|---|---|
| **Travelpayouts / Aviasales Data API** | Cheapest fares, fare calendar by day and month, "anywhere from JNB" deals. Prices are recent searches by Aviasales users (roughly the last 48 hours), not live quotes. | Free to join. Affiliate commission when a traveller books through the link. |
| **Duffel** | Live, bookable offers. Ticketing by the agency itself (Duffel handles airline accreditation). | Per-order fee, plus the markup you set. Switch on once there are customers. |
| Mock provider | Development and tests | — |

**The robot (price watches).** A traveller or an agent saves a watch:
route, date window, maximum price, cabin, stops, and flexible ±N days. A
sweeper re-checks within each provider's rate limits. It alerts through the
existing notification layer when:
- the price drops below the target,
- the route hits a new low,
- a cheaper nearby date or airport appears (for example JNB, Lanseria, or CPT).

**Search results.** Every source is normalised to one `Offer`: total price in
the traveller's currency, carrier, stops, duration, times, baggage, source,
booking link, and whether it can be booked live. Results are ranked three
ways:
- cheapest,
- fastest,
- best (price weighed against duration and stops).

**How it is built** (`modules/flights/`):

| File | Job |
|---|---|
| `providers/offer.js` | The one `Offer` shape every source maps into |
| `providers/TravelpayoutsProvider.js` | Cheapest recent fares; one request per month covers flexible dates; affiliate marker on links |
| `providers/DuffelProvider.js` | Live offers for exact dates; baggage, expiry, seller |
| `providers/MockProvider.js` | Deterministic sample fares, labelled "Not a real price" |
| `services/query.js` | Search rules: airports, dates (not past, within 360 days), passengers (max 9, infants need adults), cabin, flex 0-3 days, stops |
| `services/FlightSearch.js` | Ask all sources at once, survive failures, convert currency (`FX_RATES`), dedupe, filter, rank, 10-minute cache |
| `services/ranking.js` | best = price/cheapest + 0.5 x duration/quickest + 0.15 x stops |
| `services/priceRules.js` | Alert on target reached, or a new low at least 5% under the previous low; 12-hour cooldown unless it falls another 5% |
| `services/PriceWatchSweeper.js` | Every 10 min, check due watches (each every 6 h), record history, alert, expire old watches |

Alerts go to an in-app inbox (`/api/flights/alerts`). Phone push, SMS and
email delivery will come with a platform-wide notifications upgrade, because
the current SMS and push senders are still stubs.

## 3. Appointments module (planned)

`slotwatch` (already built, Python and Playwright) moves into
`workers/slotwatch/`. Two changes connect it to the platform:

1. Watches live in MongoDB and are created in the app. The worker reads them
   from the API with a service token.
2. The worker posts each check result to the API. The API decides who to
   alert, using the same notifications as SafeReach, and keeps the history.

**Service offer.** Sell assistance, not slots: monitoring, a document
checklist, and a human-assisted booking where the traveller confirms. Never
hold or resell appointments. In Spain, bot-hoarding and resale of citas is
treated as a crime. The worker keeps slotwatch's polite limits: 5-minute
floor, a daily cap, no CAPTCHA solving.

## 4. Agency module (planned)

- **Customers:** profiles, passport expiry reminders, documents.
- **Trips:** flights + appointments + safety plan in one itinerary.
- **Quotes:** PDF quote, accept online.
- **Bookings and payments:** payment links (Paystack covers South Africa and
  Nigeria; Yoco/PayFast are South Africa alternatives).
- **Invoices and reports:** commissions by source.

## 5. Redesign (one web app)

Replace the three pages with one app and one staff desk.

- **Traveller app:** Home (next trip, alerts), Flights, Appointments, Safety
  (SafeReach), Trips, Profile.
- **Agency desk:** customers, watches, safety alerts, bookings, reports.
- One design system and the brand name from `/api/platform`.
- An installable PWA with offline SOS kept.
- Clean UI, no emoji.

## 6. Roadmap (one subject at a time)

| # | Subject | Status |
|---|---|---|
| 1 | Platform foundation: modules, registry, brand settings, `/api/platform`, CI on all branches | Done (this branch) |
| 2 | Flights module: providers, search API, price-watch robot, tests | Done |
| 3 | Appointments module: API, slotwatch worker moved in and connected | Next |
| 4 | Web app redesign: traveller app and agency desk | |
| 5 | Agency module: customers, trips, quotes, payments | |
| 6 | Launch: own repository and name, domain, production hosting, privacy policy | |

## 7. Business and legal notes

- **Personal data.** Passports, NIE/ID numbers and locations are personal
  information. In South Africa that means POPIA, and in Nigeria the NDPA. You
  need a privacy notice, consent at sign-up, encryption at rest for document
  numbers, and deletion on request.
- **Selling flights.** Start as an affiliate (no ticketing risk). Move to
  Duffel bookings once volume justifies it. ASATA membership helps credibility
  in South Africa.
- **Coursework.** `main` stays as the WIL submission. Before launch, copy this
  branch into its own repository so marking and the business never collide.
