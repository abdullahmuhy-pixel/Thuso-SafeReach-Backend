import { test } from 'node:test';
import assert from 'node:assert/strict';
import { patchAndroidManifest, patchInfoPlist, patchAndroidVersion, patchAndroidSigning, patchAndroidPush, PUSH_ICON_XML, ANDROID_PERMISSIONS } from './native-patch-rules.mjs';
import { readFileSync } from 'node:fs';

const manifest = '<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n    <uses-permission android:name="android.permission.INTERNET" />\n</manifest>\n';
const plist = '<?xml version="1.0"?>\n<plist version="1.0">\n<dict>\n\t<key>CFBundleName</key>\n\t<string>App</string>\n</dict>\n</plist>\n';
const gradle = 'android {\n    defaultConfig {\n        versionCode 1\n        versionName "1.0"\n    }\n    buildTypes {\n        release {\n            minifyEnabled false\n        }\n    }\n}\n';

test('adds location permissions once', () => {
  const once = patchAndroidManifest(manifest);
  for (const p of ANDROID_PERMISSIONS) assert.equal(once.split(p).length - 1, 1);
  assert.equal(patchAndroidManifest(once), once);
  assert.match(once, /<\/manifest>\n$/);
});

test('adds iOS permission explanations and the encryption answer once', () => {
  const once = patchInfoPlist(plist);
  assert.match(once, /NSLocationWhenInUseUsageDescription/);
  assert.match(once, /NSMotionUsageDescription/);
  assert.match(once, /<key>ITSAppUsesNonExemptEncryption<\/key>\n\t<false\/>/);
  assert.equal(patchInfoPlist(once), once);
});

test('sets version numbers and signing from the environment', () => {
  const v = patchAndroidVersion(gradle, { code: '7', name: '1.2.0' });
  assert.match(v, /versionCode 7/);
  assert.match(v, /versionName "1.2.0"/);
  assert.equal(patchAndroidVersion(gradle, {}), gradle);
  const s = patchAndroidSigning(v);
  assert.match(s, /signingConfigs \{/);
  assert.match(s, /signingConfig signingConfigs.release/);
  assert.equal(patchAndroidSigning(s), s);
});

test('adds the notification icon and channel inside <application> once', () => {
  const app = '<manifest>\n    <application android:label="Boardright">\n    </application>\n</manifest>\n';
  const once = patchAndroidPush(app);
  const inside = once.split('<application')[1].split('</application>')[0];
  assert.match(inside, /default_notification_icon" android:resource="@drawable\/ic_stat_boardright"/);
  assert.match(once, /default_notification_channel_id" android:value="alerts"/);
  assert.equal(patchAndroidPush(once), once);
  assert.match(PUSH_ICON_XML, /android:pathData="M166 168H290/);
});

test('ships the Firebase config for the real package name', () => {
  const g = JSON.parse(readFileSync(new URL('../android-config/google-services.json', import.meta.url)));
  const cfg = JSON.parse(readFileSync(new URL('../capacitor.config.json', import.meta.url)));
  assert.equal(g.client[0].client_info.android_client_info.package_name, cfg.appId);
});
