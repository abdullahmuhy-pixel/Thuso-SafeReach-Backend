// Native shell support. When the app runs inside the Google Play or App Store
// build (Capacitor), this wires in the few things a web page cannot do well
// there: the Android back button, the status bar icons, the splash screen,
// and opening outside links in an in-app browser. In a normal browser every
// function here does nothing.
const cap = () => window.Capacitor;
export const isNative = () => !!(cap() && cap().isNativePlatform && cap().isNativePlatform());
// The store build bundles the plugin wrappers into window.BoardrightNative
// (mobile/scripts/native-plugins.js); Capacitor.Plugins is the fallback.
const plugin = name => {
  if (!isNative()) return null;
  return (window.BoardrightNative && window.BoardrightNative[name]) || (cap().Plugins && cap().Plugins[name]) || null;
};

export const nativePlugin = plugin;
export const nativePlatform = () => (isNative() ? cap().getPlatform() : 'web');

// Outside links (official portals, airline sites) open in the system's in-app
// browser so the traveller can come straight back to the app.
function openExternal(url) {
  const browser = plugin('Browser');
  if (browser) { try { return browser.open({ url }).catch(() => window.open(url, '_blank')); } catch { /* fall through */ } }
  return window.open(url, '_blank');
}

// Status and navigation bar icons: light icons on the dark theme, dark icons
// on the light theme (the bars are see-through; the page draws behind them).
// Plugin calls must never stop the app: some return nothing on one platform,
// some throw straight away, some reject later.
function safely(fn) {
  try { const r = fn(); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch { /* ignore */ }
}

export function setStatusBar(dark) {
  const bars = plugin('SystemBars');
  if (bars) safely(() => bars.setStyle({ style: dark ? 'DARK' : 'LIGHT' }));
}

export function initNative() {
  if (!isNative()) return;
  document.documentElement.classList.add('native', 'native-' + cap().getPlatform());

  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!/^https?:\/\//i.test(href)) return; // tel:, mailto: and in-app routes are left alone
    e.preventDefault();
    openExternal(href);
  }, true);

  // Android back button: close an open sheet, then go back, then leave the app.
  const app = plugin('App');
  if (app) {
    app.addListener('backButton', ({ canGoBack }) => {
      if (document.querySelector('.sheet-wrap')) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); return; }
      if (document.body.classList.contains('menu-open')) { document.getElementById('menu-btn').click(); return; }
      if (canGoBack && location.hash && location.hash !== '#/home') history.back();
      else app.exitApp();
    });
  }

  const splash = plugin('SplashScreen');
  if (splash) setTimeout(() => safely(() => splash.hide()), 300);
}
