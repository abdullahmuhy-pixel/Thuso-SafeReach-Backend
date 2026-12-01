// Location helpers. Coordinates are formatted the way the API expects
// ("-26.204100": a string with a decimal point).
import { store } from './store.js';

export const fmtCoord = n => (Number.isFinite(Number(n)) ? Number(n).toFixed(6) : undefined);

export function getPosition({ timeout = 10000 } = {}) {
  return new Promise(resolve => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      p => {
        const pos = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) };
        store.set('lastPosition', { ...pos, at: Date.now() });
        resolve(pos);
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout, maximumAge: 60000 },
    );
  });
}

export const lastPosition = () => store.get('lastPosition');

// Country of a position, via OpenStreetMap's Nominatim (cached).
export async function countryAt(lat, lng) {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=3&lat=${lat}&lon=${lng}`, { headers: { Accept: 'application/json' } });
    const d = await r.json();
    const code = d.address && d.address.country_code ? d.address.country_code.toUpperCase() : null;
    if (code) store.set('country', code);
    return code;
  } catch { return null; }
}

export function distanceKm(a, b) {
  const R = 6371, toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const mapsLink = (lat, lng) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
export const directionsLink = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
