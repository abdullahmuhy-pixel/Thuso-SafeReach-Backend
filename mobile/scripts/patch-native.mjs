// Run after "npx cap add android|ios": adds permissions and their
// explanations, version numbers and release signing to the generated projects.
//   node scripts/patch-native.mjs android|ios
import { readFileSync, writeFileSync, existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { patchAndroidManifest, patchInfoPlist, patchAndroidVersion, patchAndroidSigning, patchAndroidPush, PUSH_ICON, PUSH_ICON_XML } from './native-patch-rules.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const edit = (rel, fn) => {
  const file = join(root, rel);
  if (!existsSync(file)) throw new Error(`${rel} not found; run "npx cap add" first`);
  writeFileSync(file, fn(readFileSync(file, 'utf8')));
  console.log('patched', rel);
};

const platform = process.argv[2];
if (platform === 'android') {
  edit('android/app/src/main/AndroidManifest.xml', xml => patchAndroidPush(patchAndroidManifest(xml)));
  // Firebase: the app's config (not a secret) and the notification icon. The
  // Capacitor template applies the Google services plugin when the file exists.
  copyFileSync(join(root, 'android-config/google-services.json'), join(root, 'android/app/google-services.json'));
  console.log('copied android/app/google-services.json');
  const drawable = join(root, 'android/app/src/main/res/drawable');
  mkdirSync(drawable, { recursive: true });
  writeFileSync(join(drawable, `${PUSH_ICON}.xml`), PUSH_ICON_XML);
  console.log(`wrote res/drawable/${PUSH_ICON}.xml`);
  edit('android/app/build.gradle', g => patchAndroidSigning(patchAndroidVersion(g, { code: process.env.APP_VERSION_CODE, name: process.env.APP_VERSION_NAME })));
} else if (platform === 'ios') {
  edit('ios/App/App/Info.plist', patchInfoPlist);
} else {
  console.error('usage: node scripts/patch-native.mjs android|ios');
  process.exit(1);
}
