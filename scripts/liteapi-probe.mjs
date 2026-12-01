// Prints the shape of LiteAPI sandbox responses (temporary, for building the hotel provider).
const KEY = process.env.LITEAPI_KEY;
const H = { 'X-API-Key': KEY, accept: 'application/json', 'content-type': 'application/json' };
const base = 'https://api.liteapi.travel/v3.0';
const show = (label, v) => console.log(`\n===== ${label}\n` + JSON.stringify(v, null, 1).slice(0, 3500));
const inDays = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const places = await (await fetch(`${base}/data/places?textQuery=Lagos%20Nigeria`, { headers: H })).json();
show('places', places);
const placeId = places.data && places.data[0] && places.data[0].placeId;
const body = { placeId, checkin: inDays(30), checkout: inDays(33), occupancies: [{ adults: 2 }], currency: 'NGN', guestNationality: 'NG', maxRatesPerHotel: 1, includeHotelData: true, limit: 5 };
let t = Date.now();
const r = await fetch(`${base}/hotels/rates`, { method: 'POST', headers: H, body: JSON.stringify(body) });
const rates = await r.json();
console.log('rates status', r.status, 'ms', Date.now() - t, 'count', rates.data && rates.data.length, 'hotels', rates.hotels && rates.hotels.length);
show('rates.data[0]', rates.data && rates.data[0]);
show('rates.hotels[0]', rates.hotels && rates.hotels[0]);
show('rates keys', Object.keys(rates));
const hid = rates.data && rates.data[0] && rates.data[0].hotelId;
if (hid) { const d = await (await fetch(`${base}/data/hotel?hotelId=${hid}&timeout=4`, { headers: H })).json(); const x = d.data || d; show('hotel detail keys', Object.keys(x)); show('hotel detail sample', { id: x.id, name: x.name, starRating: x.starRating, address: x.address, city: x.city, country: x.country, main_photo: x.main_photo, rating: x.rating, reviewCount: x.reviewCount, location: x.location, checkinCheckoutTimes: x.checkinCheckoutTimes }); }
// minimum rates (cheaper call) by city
t = Date.now();
const mr = await fetch(`${base}/hotels/min-rates`, { method: 'POST', headers: H, body: JSON.stringify({ ...body, maxRatesPerHotel: undefined }) });
const mrj = await mr.json(); console.log('min-rates status', mr.status, 'ms', Date.now() - t); show('min-rates', mrj && (mrj.data ? mrj.data.slice(0, 2) : mrj));
const list = await (await fetch(`${base}/data/hotels?countryCode=NG&cityName=Lagos&limit=3`, { headers: H })).json();
show('data/hotels', list.data ? list.data.slice(0, 1) : list);
