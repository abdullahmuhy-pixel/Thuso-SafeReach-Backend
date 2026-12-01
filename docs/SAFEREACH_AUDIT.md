# SafeReach feature audit (before the redesign)

Reviewed on 1 December 2026: `index.html` (member app, 4,270 lines),
`coordinator.html`, `website.html`, `api.js`, `sw.js` and the safety backend.

Verdicts:
- **Keep**: works and earns its place; carry it over as is.
- **Polish**: keep, but fix rough edges.
- **Upgrade**: keep, and make it meaningfully better.
- **Merge**: fold into another feature.
- **Drop**: remove.

## 1. Member app

| Feature | What it does today | Verdict | What changes in the redesign |
|---|---|---|---|
| SOS screen + "Alert my coordinators" | Country emergency numbers; sends an SOS with location to the server (queued if offline) | **Upgrade** | Becomes the always-reachable Safety button. Alerts reach coordinators and the traveller's own trusted contacts (needs the notifications upgrade; SMS and push are still stubs). |
| Shake to SOS | Opt-in; countdown with cancel, then sends SOS | **Keep** | Stays opt-in, off by default, with the cancel countdown. |
| Check-in timer | Server-side timer; escalates to SOS if not confirmed; location trail | **Keep** | The strongest feature. Moves to Safety, and can be attached to a trip leg ("check in when I land"). |
| Emergency numbers (197 countries) | Hand-typed table | **Upgrade (urgent)** | Data errors found; see section 3. Rebuild as one data file with a source and a "last checked" date per country. |
| Incident report | Logged on the phone and sent to the server (queued offline) | **Keep** | Polish the form wording; show the server status ("received by coordinator"). |
| "I'm lost" (coordinates) | Shows coordinates; copy, share, what3words link | **Merge** | Into the SOS screen as "Share my exact location". One place for location sharing. |
| Safety card | Shareable card with name and emergency numbers | **Merge** | With Medical ID into one "Safety profile". |
| Medical ID | Stored only on the phone | **Upgrade** | Optional encrypted sync (same AES-256-GCM as documents), so a coordinator handling an SOS can see allergies and conditions. Consent screen first. The unused `MedicalID` backend model gets wired up instead of dropped. |
| Services near me (map + 21 categories) | OpenStreetMap search around the user | **Polish** | Keep safety and travel essentials: hospital, clinic, pharmacy, police, embassy, ATM, bank, currency exchange, fuel, hotel, supermarket, restaurant, tourist information, transport. **Drop** gym, massage/spa, hairdresser, laundry, fast food and cafe (lifestyle, weak results, Google Maps does it better). Replace the mosque-only category with "Places of worship" plus a faith filter, so no faith is singled out. |
| Radar tab | Animated radar of nearby results | **Drop** | Repeats the map and the list; costs battery, adds nothing. |
| Saved places | Favourites on the phone | **Keep** | Later: sync to the account. |
| Emergency phrases (21 languages) | Tap to copy | **Polish** | The country-to-language mapping is wrong for many places (see 3.3). The traveller picks the language; the country only suggests one. African languages wait for native-speaker review before they ship. |
| Emergency guide | Step-by-step: medical, fire, robbery, and more | **Polish** | Content review: the CPR step tells everyone to give rescue breaths. Untrained bystanders should be told to do hands-only, continuous compressions. Add a "not a substitute for training" line. |
| Trip planner | Looks up a place; shows country numbers and weather | **Merge** | Into the new **Trips**: one itinerary holding flights (price watches), appointments, check-ins and destination safety info. |
| Settings, theme, account, change password | Device settings and sign-in | **Keep** | Moves into Profile. One sign-in for every module. |
| Install prompts | Install button **and** banner **and** iOS banner | **Polish** | One install prompt, shown once, dismissible. |
| Offline queue + service worker | Queues SOS, check-in actions and reports | **Keep** | Essential. Carries over unchanged. |

## 2. Staff and other pages

| Item | Verdict | Notes |
|---|---|---|
| `coordinator.html` (alerts, check-ins, incidents, members, users, branches, 2FA) | **Upgrade (done: `app/desk.html`)** | Becomes the Agency desk. It adds appointment watches, customers and trips. Replace the 15-second polling with live updates (server-sent events). That meets the 5-second alert target the original brief set. |
| `website.html` (marketing page) | **Drop, then replace** | Replaced by the agency website. It also shows "Fire 10111" for South Africa (see 3.1). |
| `api.js` | **Drop** | Not loaded by any page. `index.html` has its own API layer inline. Dead code. |
| Content-Security-Policy in `index.html` | **Polish** | Allows `api.anthropic.com`, `*.railway.app` and `*.app.github.dev`, none of which the app uses. Remove them. |
| "NGO branch" wording | **Polish** | Shown as "Branch" or "Office" in the agency product (the API field name stays). |

## 3. Data accuracy: emergency numbers

The table was typed by hand and never sourced. Sources also disagree with
each other, which is exactly why every number needs a source and a date.
Checked so far:

### 3.1 South Africa: fire number wrong
- App and website show **Fire 10111**.
- GOV.UK travel advice lists all emergencies from mobiles 112, ambulance and
  fire 10177, police 10111
  (https://www.gov.uk/foreign-travel-advice/south-africa/getting-help).
- **Fix:** Fire 10177.

### 3.2 Nigeria: missing the main number
- App shows police, ambulance and fire all as **199**.
- GOV.UK lists one number, **112**, for ambulance, fire and police, and warns
  there is no national ambulance service
  (https://www.gov.uk/foreign-travel-advice/nigeria/getting-help).
- **Fix:** lead with 112, keep 199 as secondary, and show the
  ambulance warning.

### 3.3 Language mapping is wrong for many countries
- Examples: United Kingdom maps to Welsh, United States to Spanish,
  South Africa to Zulu, Nigeria to Yoruba.
- Several of those mapped languages are not in the phrasebook, so the
  phrases tab silently falls back to English.

### 3.4 Misleading labels
- **Netherlands:** "Police 0900-8844" is the non-emergency police line. The
  emergency number is 112.

### 3.5 Checked and fine (my first suspicion was wrong)
- **Morocco:** GOV.UK gives ambulance 150, fire 150, police 190, matching
  the app's values.
- **Ethiopia:** GOV.UK gives police and emergency 911, matching the app.

### 3.6 Plan
- Move the numbers to `data/emergency-numbers.json` with
  `{ police, ambulance, fire, general, notes, source, checkedOn }` per
  country.
- Verify the agency's core markets first against government travel advice:
  South Africa, Nigeria, Spain, United Kingdom, and the top destinations.
- Show unverified countries with a visible "check locally" note rather
  than a confident number.
- A test fails the build if any country has no source.

## 4. Backend

| Item | Verdict | Notes |
|---|---|---|
| SMS and push notifiers | **Upgrade** | Stubs that only log. One notifications service for every module (SOS, check-ins, flight alerts, appointment alerts): push (web push), SMS (a South African and Nigerian gateway), email. |
| `MedicalID` model | **Upgrade** | Defined, never used. Wire it to the Medical ID sync (above). |
| Temporary passwords | **Polish** | Force a change on first sign-in (listed as a known limitation). |
| Two-factor setup | **Polish** | Add a QR code (currently a typed key only). |
| Members cannot pick a branch | **Keep** | Correct for an agency: agents assign customers. |
| Check-in sweeper, SOS, incidents, branch scoping, 2FA, tests | **Keep** | Solid and well tested. |

## 5. What this means for the redesign

The traveller app gets five tabs:

- **Home**: next trip, alerts inbox, Safety button.
- **Flights**: search, calendar, price watches.
- **Appointments**: watches, open slots.
- **Safety**: check-in, SOS, report, guide, phrases, safety profile, places near me.
- **Trips**: itineraries combining all of the above.

Profile sits in the header.

The staff side is the **Agency desk**:
- Live alerts.
- Customers, check-ins and incidents.
- Appointment watches.
- Users and branches.

Dropped outright: the radar tab, six lifestyle categories, `api.js`, the
unused CSP entries, and the old marketing page.
