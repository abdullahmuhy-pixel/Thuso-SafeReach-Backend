// Text edits applied to the generated native projects (pure, unit tested).

// Location for check-ins, SOS and incident reports; only while the app is open.
export const ANDROID_PERMISSIONS = [
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
];

export function patchAndroidManifest(xml) {
  let out = xml;
  for (const perm of ANDROID_PERMISSIONS) {
    if (out.includes(`"${perm}"`)) continue;
    out = out.replace(/<\/manifest>\s*$/, `    <uses-permission android:name="${perm}" />\n</manifest>\n`);
  }
  return out;
}

// Wording shown by iOS when asking for permission. Apple rejects vague text.
export const IOS_USAGE = {
  NSLocationWhenInUseUsageDescription: 'Your location is added to check-ins, SOS alerts and incident reports so your safety team can find you. It is only used while you use these features.',
  NSMotionUsageDescription: 'Shake to SOS uses motion to notice a firm shake and open the SOS screen. It is off unless you turn it on.',
};

export function patchInfoPlist(plist) {
  let out = plist;
  for (const [key, text] of Object.entries(IOS_USAGE)) {
    if (out.includes(`<key>${key}</key>`)) continue;
    out = out.replace(/<dict>/, `<dict>\n\t<key>${key}</key>\n\t<string>${text}</string>`);
  }
  // The app only uses standard HTTPS, so it can declare no non-exempt encryption.
  if (!out.includes('<key>ITSAppUsesNonExemptEncryption</key>')) {
    out = out.replace(/<dict>/, '<dict>\n\t<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>');
  }
  return out;
}

// Version numbers from the release (CI passes them in).
export function patchAndroidVersion(gradle, { code, name }) {
  let out = gradle;
  if (code) out = out.replace(/versionCode\s+\d+/, `versionCode ${Number(code)}`);
  if (name) out = out.replace(/versionName\s+"[^"]*"/, `versionName "${name}"`);
  return out;
}

// Release signing from environment variables, so the keystore never lives in git.
export function patchAndroidSigning(gradle) {
  if (gradle.includes('signingConfigs {')) return gradle;
  const block = `
    signingConfigs {
        release {
            if (System.getenv("ANDROID_KEYSTORE_PATH")) {
                storeFile file(System.getenv("ANDROID_KEYSTORE_PATH"))
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }`;
  let out = gradle.replace(/android\s*\{/, m => m + block);
  out = out.replace(/buildTypes\s*\{\s*release\s*\{/, m => m + '\n            if (System.getenv("ANDROID_KEYSTORE_PATH")) { signingConfig signingConfigs.release }');
  return out;
}

// Notifications (Firebase): the small white icon in the status bar, and the
// channel notifications arrive on. Both go inside <application>.
export const PUSH_ICON = 'ic_stat_boardright';
export const PUSH_CHANNEL = 'alerts';
export const PUSH_ICON_XML = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="512" android:viewportHeight="512">
    <group android:translateX="-9">
        <path android:fillColor="#FFFFFFFF" android:fillType="evenOdd"
            android:pathData="M166 168H290C330 168 352 192 352 222C352 244 340 262 322 270C348 279 364 301 364 330C364 364 338 388 300 388H166ZM222 216H284C300 216 306 224 306 233C306 243 300 250 284 250H222ZM222 294H292C308 294 314 304 314 318C314 332 308 342 292 342H222Z" />
    </group>
</vector>
`;

export function patchAndroidPush(xml) {
  const metas = [
    ['com.google.firebase.messaging.default_notification_icon', `android:resource="@drawable/${PUSH_ICON}"`],
    ['com.google.firebase.messaging.default_notification_channel_id', `android:value="${PUSH_CHANNEL}"`],
  ];
  let out = xml;
  for (const [name, attr] of metas) {
    if (out.includes(`"${name}"`)) continue;
    out = out.replace(/(<application\b[^>]*>)/, `$1\n        <meta-data android:name="${name}" ${attr} />`);
  }
  return out;
}
