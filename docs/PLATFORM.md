# Boardright — platform plan

A travel and tourism agency platform built on the Thuso SafeReach backend.
One account works across all of these:

1. **Flights**: a robot that finds the cheapest fares and watches prices for you.
2. **Appointments**: booking help for government services in each country we cover, and alerts when hard-to-get slots open.
3. **SafeReach**: check-ins, SOS and incident reporting while you travel.
4. **Agency**: trips, quotes, bookings, payments and customer records for staff.

The product is called **Boardright** (renamed from the working name Thuso Travel
on 1 December 2026). It grew out of Thuso SafeReach, a WIL coursework app; the
safety module keeps the SafeReach name inside the code. The name shown to
users comes from `BRAND_NAME`, so an agency can run it under its own name.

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
   │   appointments  appointment watches, alerts, staff desk    (live)          │
   │   agency        customers, trips, quotes, bookings, pay    (live)          │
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

## 3. Appointments module (live)

```
 traveller app ──POST /api/appointments/watches──► API (identity encrypted, consent stored)
                                                    │
 workers/slotwatch ◄──GET /worker/watches───────────┤  worker token
   groups watches by (province, procedure, office, depth)
   checks each group politely (5-min floor, 90 s gap, 150/day, no CAPTCHA solving)
   ──POST /worker/results {watchIds, status, slots}──►  each watch: own filters,
                                                        new / still open / gone,
                                                        alert inbox with booking
                                                        link and document checklist
```

| Piece | Where |
|---|---|
| Catalogue (52 provinces, 6 procedures, checklists, "coming soon" countries) | `modules/appointments/catalog.js` |
| Input rules, filters, change detection, alert wording | `modules/appointments/services/rules.js` |
| Result processing (the only place alerts are created) | `modules/appointments/services/results.js` |
| Traveller and staff routes, worker routes | `modules/appointments/routes/` |
| Field encryption | `core/services/FieldCipher.js` |
| Worker platform mode | `workers/slotwatch/slotwatch/platform_worker.py` |

### Booking help (assisted bookings)

Slot alerts only make sense where slots are scarce and the portal can be
checked politely. For everything else (and alongside alerts) a traveller can
ask the agency to book for them:

```
 traveller: Appointments > Services > a service > "Ask us to book it"
   POST /api/appointments/requests  {serviceId, location, dates, notes, consent}
 desk: Appointments > Booking requests (live via the service_request event)
   new -> in_progress -> booked (date, time, place, reference) -> completed
                      -> closed (could not book)      any open -> cancelled
 traveller sees the status, the appointment and the agent's messages
```

| Piece | Where |
|---|---|
| Services by country, with official links, fees, documents and dated sources | `modules/appointments/services/serviceCatalog.js` |
| Request and status rules | `modules/appointments/services/requests.js` |
| Routes (`/services`, `/requests`, `/desk/requests`) | `modules/appointments/routes/serviceRoutes.js` |

Rules: requests hold no ID numbers (the agent collects what the official
system needs when booking); official fees are paid by the traveller on the
official system; our fee is a normal agency quote that can be linked to the
request; nothing promises faster processing; free services (such as NIN
enrolment) are marked so agents do not charge for them; restricted services
(US visas for Nigerians in 2026) need an explicit acknowledgement first.
Five open requests per traveller.

### Documents

On each service page a signed-in traveller sees the service's document
checklist and uploads what they have (PDF or photo, 10 MB each, 30 per
service, 100 MB in total). Files are recognised by their content, encrypted
at rest (AES-256-GCM) and stored in MongoDB. Each upload is filed on the
checklist line its name suggests (the traveller can move it), and the card
shows what is still missing, documents that are expired or expire within
about 6 months, photos too small to read, and copies the agent rejected.
Lines can be marked "does not apply". Agents see the documents on the
booking request in checklist order with numbered download names (`01 Valid
passport.jpg`), and accept each one or ask for a new copy with a reason.
Rules: `modules/appointments/services/documents.js`.

### Individual and agency accounts

At sign-up (and later in Profile) a traveller chooses **Just me** or **An
agency or business**. An agency account (a travel agent, school, employer or
visa consultant) keeps a client list under Appointments, Clients. Each client
has their own document folder per service and their own booking requests; on
any service page the agency picks "Who is this for?". Clients are only added
after the agency confirms the person's permission to share their details and
documents. One agency never sees another's clients. Agencies may have 200
open requests and 50 slot watches (individuals 5 and 3). On the desk, agency
requests show the client as the applicant and the agency as the contact.
Removing a client deletes their documents; deleting the agency account
deletes its clients too.

Countries: Spain (alerts and booking help); Nigeria (passport in Nigeria and
abroad, police certificate, driver's licence, NIN, UK visa biometrics, US
visa interview); South Africa (Smart ID and passport at Home Affairs, DIRCO
apostille and legalisation, SAPS police clearance, NaTIS driving licence
bookings, Home Affairs visas and permits through VFS, UK visa biometrics, US
visa interview); United Kingdom (urgent British passports, South African
passports and civic services in London, Nigerian passports for Nigerians in
the UK, and guides for the DVSA driving test, UKVCAS biometrics and the Life
in the UK Test).

Some UK services are `guide` only: we explain the official steps and the
traveller books. Since 12 May 2026 it is against the law to book or change a
UK car driving test for someone else, and in the UK only regulated advisers
may give immigration advice or services. UK visa help offered from Nigeria
and South Africa covers logistics only (biometrics booking, document
checklist) and says so on the service page. A service can appear on several
country pages with `alsoIn`.

Some systems only take bookings on the applicant's own profile (Home
Affairs' MyHomeAffairsOnline and NaTIS). These services carry
`bookWith: 'you'`: the agent books together with the traveller, for example
on a call, and never creates a profile in their name.

**Rules that protect travellers and the portal:**
- An explicit consent flag is required to create a watch. The identity is
  encrypted at rest and is never returned by the API (staff see "NIE ending
  21Z"). Deleting the watch deletes the identity.
- Limits: 3 active watches per traveller, 25 per agent.
- Grouping means ten travellers waiting for the same office cost one check.
  If a check fails on one person's details, the next member's details are
  used next time.
- CAPTCHA, blocks and errors never change a traveller's open slots, so there
  are no false "gone" then "open again" alerts.
- The service offered is assistance, not slots: monitoring, a checklist, and
  the traveller books. Nothing is ever held or resold.

**Running the worker** (needs a machine that can run Chromium; a home
connection or an EU server avoids blocks from the Spanish portal):

```
cd workers/slotwatch
pip install -r requirements.txt && playwright install chromium
PLATFORM_API_URL=https://your-api PLATFORM_WORKER_TOKEN=... python -m slotwatch platform
```

## 4. Agency module (live)

- **Customers:** profiles, passport expiry reminders, documents.
- **Trips:** flights + appointments + safety plan in one itinerary.
- **Quotes:** PDF quote, accept online.
- **Bookings and payments:** payment links (Paystack covers South Africa and
  Nigeria; Yoco/PayFast are South Africa alternatives).
- **Invoices and reports:** commissions by source.

### Hotels and car hire (`modules/stays`, live)

Travellers, and agency accounts for one of their clients, ask for a hotel
(city, dates, rooms, guests, standard, must-haves, budget) or a hire car
(pick-up and return place and time, car type, gearbox, driver's age,
extras). The request lands on the desk under Hotels, cars. The agent finds
options and sends a quote from the request page; the quote goes to the
traveller's own customer record, so it appears under Trips > Quotes where
they accept and pay as usual. Once booked, the agent records the hotel or
rental confirmation number, which the traveller sees on the request.

- Statuses: new, in progress, quote sent, booked, done; cancelled by the
  traveller, closed by the agent. A new quote withdraws an unanswered one;
  cancelling withdraws the open quote; an accepted quote locks both.
- Limits: 5 open requests for individuals, 200 for agencies; stays up to
  60 nights, rentals up to 90 days, starting within 500 days. A started
  rental day counts as a full day, as rental firms charge.
- Live price search is not connected. Travelpayouts closed its hotel API
  (Hotellook) in October 2025, and DiscoverCars gives car search API access
  only after brand approval. When a supplier approves access (for example
  DiscoverCars for cars, or a hotel API such as Duffel Stays or LiteAPI), add
  it as a provider in this module and show prices before the request step.

## 5. Redesign (one web app)

Replace the three pages with one app and one staff desk.

- **Traveller app:** Home (next trip, alerts), Travel (flights, hotels, car hire), Appointments, Safety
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
| 3 | Appointments module: API, slotwatch worker moved in and connected | Done |
| 4a | Traveller web app redesign, responsive for phone, tablet, laptop and desktop (decisions in `docs/SAFEREACH_AUDIT.md`) | Done |
| 4b | Agency desk (replaces `coordinator.html`), live updates by server-sent events | Done |
| 5 | Agency module: customers, trips, quotes, bookings, payments, reports | Done |
| 5b | Appointments booking help, and Nigeria | Done |
| 5c | Appointments: South Africa | Done |
| 5d | Appointments: United Kingdom | Done |
| 6 | Mobile apps for Google Play and the App Store (`mobile/`, see mobile/README.md) | Done: builds and smoke tests in CI; store accounts and signing keys needed to publish |
| 6b | Hotels and car hire: requests, desk queue, quotes (live price search when a supplier approves) | Done |
| 7 | Push notifications (Firebase and APNs) | Next |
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

## Automation (one-person agency)

What runs without anyone at the desk:

| When | What happens |
|---|---|
| A traveller asks for booking help and the service has a fee (desk: Service fees) | The quote is sent at once |
| A traveller picks a live-priced hotel | The price is checked again with the supplier and quoted at once (valid 2 days) |
| A quote is paid in full | Agency plan: switches on. Hotel: booked with LiteAPI (prebook, then book, only if the price has not gone up). Appointment help: moves to "being booked" and the desk is told |
| A request needs a price | The desk is told at once, and again after 3 hours if still waiting |
| Every hour | Reminders: quote expiring tomorrow, passport under 6 months, trip in 3 days, hotel or car tomorrow, appointment tomorrow |
| Monday morning | Admins get the week in numbers |
| A week before a plan's month ends | The renewal invoice goes out |

Switches: `AUTO_QUOTES=off`, `AUTO_HOTEL_BOOKING=off`. Test (sandbox) hotel prices are never quoted or booked for real travellers in production unless `ALLOW_TEST_HOTEL_BOOKINGS=on`.
Still done by a person: booking appointments on government portals (their terms forbid automation), car hire, and recording bank transfers until Paystack is live.
