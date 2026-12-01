// Small JSON wrapper around localStorage that never throws (private mode, full storage).
export const store = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem('tt_' + key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('tt_' + key, JSON.stringify(value)); } catch { /* storage unavailable */ }
  },
  remove(key) { try { localStorage.removeItem('tt_' + key); } catch { /* ignore */ } },
};
