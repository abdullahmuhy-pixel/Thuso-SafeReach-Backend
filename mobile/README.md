# Thuso Travel: Google Play and App Store apps

The store apps are a native shell (Capacitor 8) around the traveller web app
in `../app`. The same code runs in the browser, on Android and on iPhone, so a
change to `app/` reaches all three. The staff desk stays on the web.

```
app/                    traveller web app (no build step)
mobile/
  capacitor.config.json app id, name, splash settings
  assets/               icon and splash sources (generated into the projects)
  scripts/build-web.mjs copies app/ into www/, sets the API address, bundles plugins
  scripts/patch-native.mjs  permission texts, versions, signing
  store/                App Store export settings, listing text, privacy answers
.github/workflows/mobile.yml  builds both apps
```

## What the native app adds

- Android back button closes sheets and the menu, then goes back, then exits.
- Status bar colour follows the light or dark theme.
- Official portals and airline sites open in the in-app browser, so travellers
  come straight back.
- Location permission is asked only when a check-in, SOS alert or report needs
  it; motion permission only if Shake to SOS is turned on.
- No service worker: the files ship inside the app, so it opens offline.

## Before the first release (once)

1. **Decide the app id.** `appId` in `capacitor.config.json` is
   `com.thusotravel.app`. It can never change after the first upload, so set
   it to a domain you own, reversed (for example `za.co.yourdomain.travel`).
2. **Deploy the travel-platform API.** The app talks to the server in the
   repository variable `APP_API_BASE` (GitHub, Settings, Secrets and variables,
   Actions, Variables), for example `https://thuso-travel-api.onrender.com/api`.
   The current Render service runs the coursework code on `main`, which does
   not have flights, appointments or the agency, so create a second Render
   service from the `travel-platform` branch.
   If that server sets `CORS_ORIGIN`, add `https://localhost` (Android) and
   `capacitor://localhost` (iPhone) to it.
3. **Set the support contact** on the server (`BRAND_SUPPORT_EMAIL`, and
   `BRAND_SUPPORT_PHONE` if you like). The privacy policy at
   `https://<your API host>/app/privacy.html` shows it, and both stores ask for
   that URL.
4. **Developer accounts.** Google Play Console (one-off fee) and the Apple
   Developer Program (yearly fee). Both need your business or personal
   identity verified, which can take days.

## Testing builds

Every push that changes `app/` or `mobile/` runs **Mobile apps** in GitHub
Actions. Open the run and download `thuso-travel-android-debug-apk`; install
it on any Android phone (allow installs from unknown sources). The iOS job
compiles a simulator build to catch problems; to try it on an iPhone, use
TestFlight (below).

## Google Play release

1. Create an upload key once, on any computer with Java:
   `keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000`
   Keep the file and passwords safe. Google Play App Signing holds the final
   app signing key, so a lost upload key can be reset through Play support.
2. Add GitHub secrets: `ANDROID_KEYSTORE_BASE64` (`base64 -w0 upload.jks`),
   `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`upload`),
   `ANDROID_KEY_PASSWORD`.
3. Actions, Mobile apps, Run workflow, tick **release**, set the version.
   Download `thuso-travel-google-play-aab`.
4. In Play Console: create the app, fill in the store listing from
   `store/listing.md`, the Data safety form from `store/privacy-answers.md`,
   the content rating questionnaire and target audience (18+ is simplest),
   then upload the `.aab` to Internal testing first.
5. New personal developer accounts must run a closed test with testers for a
   period before Production is unlocked; check Play Console for the current
   requirement.

## App Store release

1. In App Store Connect, create the app with the same bundle id as `appId`.
2. Create an App Store Connect API key (Users and Access, Integrations,
   App Store Connect API, role App Manager). Add GitHub secrets:
   `APPLE_TEAM_ID`, `ASC_KEY_ID`, `ASC_ISSUER_ID`,
   `ASC_KEY_P8_BASE64` (`base64 -i AuthKey_XXXX.p8`).
3. Run the workflow with **release** ticked. The iOS job signs the build with
   automatic signing and uploads it to App Store Connect; it appears in
   TestFlight after processing.
4. Fill in the listing from `store/listing.md`, App Privacy from
   `store/privacy-answers.md`, and give the reviewer a test traveller account
   (phone number and password) in App Review Information.
5. Submit for review. Points reviewers look at for this app:
   account deletion is in Profile; location and motion permission texts
   explain the use; SOS says to call local emergency services first; the app
   does real work beyond the website (check-ins, SOS, offline safety guide,
   alerts), which matters for Apple's minimum functionality rule.

## Building on your own computer (optional)

Needs Node 22, Android Studio (for Android) and a Mac with Xcode 26 (for iOS).

```
cd mobile
npm install
APP_API_BASE=https://<your API host>/api npm run build:web
npm run add:android     # or add:ios (Mac only)
npx cap sync
npm run open:android    # or open:ios
```

`android/` and `ios/` are generated and ignored by git. If you later need
native changes that the scripts do not make, delete those two lines from
`mobile/.gitignore`, commit the folders, and remove the `cap add` steps from
the workflow.

## Not in the first version

- **Push notifications.** Alerts appear in the app's inbox; phone
  notifications need Firebase (Android) and an APNs key (Apple) plus server
  work. Planned next.
- **Background location.** Deliberately not used: the stores scrutinise it
  closely and check-ins work without it.
