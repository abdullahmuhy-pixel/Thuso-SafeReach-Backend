# Answers for Google Play Data safety and App Store App Privacy

Based on what the code does on 1 December 2026. Re-check after adding
features (push notifications, analytics, crash reporting).

Privacy policy URL: `https://<your API host>/app/privacy.html`
Account deletion: in the app (Profile, Delete account). Google Play also asks
for a web link; use the privacy policy URL, which explains the steps, or add a
contact address that handles deletion requests.

## Data collected

| Data type | Collected | Linked to the user | Purpose | Optional |
|---|---|---|---|---|
| Name | Yes | Yes | App functionality, account management | No |
| Phone number | Yes | Yes | App functionality, account management | No |
| Email address | Only for online card payments and agency customers | Yes | App functionality | Yes |
| Precise location | Only when the user starts a check-in, SOS alert or incident report | Yes | App functionality (safety) | Yes |
| Government ID numbers (document numbers for appointment alerts) | Only when the user creates a Spain slot alert | Yes | App functionality | Yes |
| Other user content (incident descriptions, booking request notes) | Yes | Yes | App functionality | Yes |
| Purchase history (quotes, bookings, payments) | Yes, for agency customers | Yes | App functionality | Yes |
| Payment card details | No: handled by Paystack on its own page | | | |
| Search history (flight searches) | Sent to the server to fetch prices; price watches are stored | Yes for watches | App functionality | Yes |

Not collected: contacts, photos, files, health data, browsing history outside
the app, advertising ID, analytics or crash data.

## Practices

- **Tracking (Apple) / sharing for advertising (Google):** No.
- **Data shared with third parties:** official government portals (only what
  a requested check or booking needs), Paystack for payments. Under Google's
  definitions, transfers to service providers acting for you are not
  "sharing"; government portals receive data at the user's request.
- **Encrypted in transit:** Yes (HTTPS only).
- **Users can request deletion:** Yes, in the app.
- **Independent security review:** No.
- **Children:** not directed at children.
