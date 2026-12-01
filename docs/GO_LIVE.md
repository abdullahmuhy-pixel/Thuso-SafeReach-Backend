# Going live

What has to happen before Boardright goes into Google Play and the App Store,
in order. Each step says who does it.

## Live server

- API and web app: https://tripwise-api-hxz9.onrender.com (Render service
  `tripwise-api-hxz9`, Starter, Frankfurt, branch `travel-platform`, deploys
  on every push). Web app at `/app/`, staff desk at `/app/desk.html`.
- Database: MongoDB Atlas project "Tripwise", free cluster `tripwise`
  (AWS Frankfurt), user `tripwise_api` with read-write on database `tripwise`
  only. The coursework cluster "Thuso" is separate.
- The server, database and database user keep their internal names from
  before the rename to Boardright (`tripwise-...`). Users never see them;
  renaming them would create a new service and a new web address.
- The phone apps point at this server by default (`mobile/scripts/web.mjs`).
- The "Live check" workflow signs up throwaway accounts, exercises the main
  flows and deletes them again.

## 1. Done in the code (no action needed)

- **Refuses to start half-configured.** In production the server stops with a
  clear message if the database, sign-in secret or document encryption key is
  missing (`core/config/production.js`).
- **No fake flight prices.** With no fare source connected, flight search
  and price watches say "not connected yet" instead of showing sample fares.
- **First admin without a server shell.** Set `BOOTSTRAP_ADMIN_*` once; the
  admin is created at start-up if none exists.
- **Readiness report.** Signed in as admin: `GET /api/admin/readiness` lists
  every setting as set or missing (never the values).
- **Sessions.** Travellers stay signed in for 30 days (SOS must work without
  signing in again); staff sessions last 8 hours. Changing a password ends
  older sessions.
- **One-click server.** `render.yaml` describes the server; Render generates
  the secrets itself so they never pass through chat or git.

## 2. Needs you: accounts and money

| Step | Why | Cost |
|---|---|---|
| Render account, Starter instance | Runs the API all the time (free instances sleep after 15 minutes, which pauses check-in alerts) | about USD 7 a month |
| MongoDB Atlas cluster in AWS Frankfurt | The database, including uploaded documents | free tier (512 MB) to start; paid once documents grow |
| Travelpayouts account (Aviasales programme) | Real flight prices; earns commission | free |
| Paystack business account (optional) | Card payments for quotes; bank transfer works without it | per-transaction fees |
| Google Play developer account | Publishing on Android | one-off fee |
| Apple Developer Program | Publishing on iPhone | yearly fee |

## 3. Needs you: information

- Support email (and phone) for the privacy policy and store listings.
- Your mobile number and a strong password for the first admin. Type the
  password into Render yourself; do not send it in chat.
- Bank details for transfers, and whether you are VAT-registered.

## 4. Deploy (about 15 minutes)

1. MongoDB Atlas: create a cluster (AWS, Frankfurt), a database user, and
   allow access from anywhere (`0.0.0.0/0`, Render has no fixed address on
   Starter). Copy the connection string and put `/boardright` before the `?`.
2. Render: New, Blueprint, choose this repository, branch `travel-platform`.
   Fill in `MONGO_URI`, the three `BOOTSTRAP_ADMIN_*` values and your support
   email; leave the others blank for now. Create.
3. When the deploy is live, open `https://<service>.onrender.com/api/health`
   (should say ok), then sign in at `https://<service>.onrender.com/app/desk.html`.
4. In Render, delete `BOOTSTRAP_ADMIN_PASSWORD`, set `PUBLIC_APP_URL` to
   `https://<service>.onrender.com/app/`.
5. Download and keep `DATA_ENCRYPTION_KEY` from Render somewhere safe
   (a password manager). Without it, uploaded documents cannot be read.
6. Tell Claude the service address: it sets `APP_API_BASE` in GitHub,
   checks the readiness report and rebuilds the phone apps against the live
   server.

With the Render and MongoDB Atlas connectors connected in Claude, Claude can
do steps 1 to 3 itself; you still approve the paid plan and type the admin
password.

## 5. Before the store submission

- Test the downloaded Android app against the live server: sign up as an
  individual and as an agency, upload a document, send a booking request,
  answer it from the desk, try SOS and a check-in.
- Add the Travelpayouts token and marker; check a flight search.
- South Africa: as the business handling personal information, register an
  Information Officer with the Information Regulator under POPIA.
- Then follow `mobile/README.md` for signing keys and store listings.

## Later

- Phone notifications (Firebase and Apple push).
- The Spain slot-alert worker (a paid Render background worker plus live
  calibration against the official portal).
- A custom domain (needs a paid Render instance, which Starter is).
