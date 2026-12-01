// Pure helpers for build-web.mjs, kept separate so they can be unit tested
// without Capacitor installed.
// The live Boardright server (Render service tripwise-api-hxz9). Override with
// the APP_API_BASE repository variable or environment variable.
export const DEFAULT_API = 'https://tripwise-api-hxz9.onrender.com/api';

// Staff use the desk on the web; the store app is for travellers only.
export function shouldCopy(rel) {
  const p = rel.split('\\').join('/');
  if (p === 'desk.html' || p === 'js/desk' || p.startsWith('js/desk/') || p === 'js/desk.js') return false;
  if (p === 'sw.js') return false; // files ship inside the app; no service worker
  return true;
}

export function checkApiBase(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error(`APP_API_BASE is not a URL: ${url}`); }
  if (u.protocol !== 'https:') throw new Error('APP_API_BASE must use https (the stores and the platforms require it)');
  return url.replace(/\/$/, '');
}

// Point the bundled pages at the live API and load the plugin bundle first.
export function injectHtml(html, apiBase, { plugins = true } = {}) {
  if (!/<head>/i.test(html)) throw new Error('page has no <head>');
  const tags = `\n  <meta name="api-base" content="${apiBase}">` + (plugins ? '\n  <script src="js/native-plugins.js"></script>' : '');
  const out = html.replace(/<meta name="api-base"[^>]*>\s*/i, '');
  return out.replace(/<head>/i, '<head>' + tags);
}
