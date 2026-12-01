// Bundled into www/js/native-plugins.js by build-web.mjs (the web app has no
// build step, so the Capacitor plugin wrappers are bundled here once and
// exposed on window for app/js/core/native.js).
import { SystemBars } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { SplashScreen } from '@capacitor/splash-screen';
import { PushNotifications } from '@capacitor/push-notifications';

window.BoardrightNative = { App, Browser, SplashScreen, SystemBars, PushNotifications };
