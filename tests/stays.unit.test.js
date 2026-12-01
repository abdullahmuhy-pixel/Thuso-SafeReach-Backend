// Hotel and car hire requests: the rules, without HTTP.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const r = require('../modules/stays/services/rules');

const TODAY = '2027-01-10';
const hotel = (x = {}) => ({ kind: 'hotel', consent: true, destination: 'Lagos', checkIn: '2027-01-12', checkOut: '2027-01-15', ...x });
const car = (x = {}) => ({ kind: 'car', consent: true, pickupLocation: 'Cape Town Airport', pickupDate: '2027-01-12', pickupTime: '10:00', returnDate: '2027-01-15', returnTime: '10:00', driverAge: 30, ...x });

describe('counting nights and rental days', () => {
  it('counts nights between dates', () => {
    assert.equal(r.daysBetween('2027-01-12', '2027-01-15'), 3);
    assert.equal(r.daysBetween('2027-02-27', '2027-03-02'), 3); // not a leap year
    assert.equal(r.daysBetween('2028-02-27', '2028-03-02'), 4); // leap year
  });
  it('charges a started day as a full rental day', () => {
    assert.equal(r.rentalDays('2027-01-12', '10:00', '2027-01-15', '10:00'), 3);
    assert.equal(r.rentalDays('2027-01-12', '10:00', '2027-01-15', '11:00'), 4);
    assert.equal(r.rentalDays('2027-01-12', '10:00', '2027-01-12', '18:00'), 1);
    assert.equal(r.rentalDays('2027-01-12', '10:00', '2027-01-12', '09:00'), 0);
  });
  it('writes dates the way people read them', () => {
    assert.equal(r.dayLabel('2027-01-12'), '12 Jan 2027');
    assert.equal(r.dayLabel('2027-12-31'), '31 Dec 2027');
  });
});

describe('hotel requests', () => {
  it('accept a simple stay and summarise it', () => {
    const v = r.validateRequest(hotel({ area: 'Lekki', adults: 2, children: 1, wants: ['breakfast', 'breakfast', 'pool'] }), TODAY);
    assert.equal(v.ok, true, v.error);
    assert.equal(v.request.hotel.nights, 3);
    assert.deepEqual(v.request.hotel.wants, ['breakfast', 'pool']);
    assert.equal(v.request.summary, 'Hotel in Lagos (Lekki), 12 Jan 2027 to 15 Jan 2027, 3 nights, 1 room, 2 adults, 1 child');
  });
  it('default to one room and one adult', () => {
    const v = r.validateRequest(hotel({ checkOut: '2027-01-13' }), TODAY);
    assert.equal(v.request.summary, 'Hotel in Lagos, 12 Jan 2027 to 13 Jan 2027, 1 night, 1 room, 1 adult');
  });
  it('refuse impossible or unclear stays', () => {
    const bad = [
      [hotel({ consent: false }), /agree/],
      [hotel({ destination: 'L' }), /Destination/],
      [hotel({ checkIn: '2027-01-09' }), /past/],
      [hotel({ checkIn: '2027-02-30' }), /date/],
      [hotel({ checkOut: '2027-01-12' }), /after checkIn/],
      [hotel({ checkOut: '2027-03-14' }), /60 nights/],
      [hotel({ checkIn: '2028-06-01', checkOut: '2028-06-02' }), /500 days/],
      [hotel({ rooms: 3, adults: 2 }), /at least one adult/],
      [hotel({ adults: 0 }), /adults/],
      [hotel({ children: 1.5 }), /children/],
      [hotel({ minStars: 1 }), /minStars/],
      [hotel({ wants: ['spa'] }), /wants/],
      [hotel({ budget: '-5' }), /budget/],
      [hotel({ budget: 900, budgetCurrency: 'JPY' }), /budgetCurrency/],
      [hotel({ notes: 'x'.repeat(1001) }), /notes/],
    ];
    for (const [body, msg] of bad) {
      const v = r.validateRequest(body, TODAY);
      assert.equal(v.ok, false, JSON.stringify(body));
      assert.match(v.error, msg);
    }
  });
  it('keep a nightly budget in cents', () => {
    const v = r.validateRequest(hotel({ budget: '1250.50', budgetCurrency: 'NGN' }), TODAY);
    assert.deepEqual(v.request.budget, { amountCents: 125050, currency: 'NGN', per: 'night' });
  });
});

describe('car hire requests', () => {
  it('accept a rental and summarise it', () => {
    const v = r.validateRequest(car({ carType: 'suv', transmission: 'automatic', extras: ['child_seat'] }), TODAY);
    assert.equal(v.ok, true, v.error);
    assert.equal(v.request.car.days, 3);
    assert.equal(v.request.summary, 'Car hire at Cape Town Airport, 12 Jan 2027 10:00 to 15 Jan 2027 10:00, 3 days, SUV, automatic');
  });
  it('name both places for a one-way rental', () => {
    const v = r.validateRequest(car({ dropoffLocation: 'Durban Airport', returnTime: '12:30' }), TODAY);
    assert.match(v.request.summary, /^Car hire from Cape Town Airport to Durban Airport, .*, 4 days$/);
  });
  it('treat the same drop-off place as a return to the start', () => {
    assert.match(r.validateRequest(car({ dropoffLocation: 'cape town airport' }), TODAY).request.summary, /^Car hire at Cape Town Airport/);
  });
  it('refuse impossible rentals', () => {
    const bad = [
      [car({ pickupLocation: '' }), /Pick-up place/],
      [car({ pickupTime: '25:00' }), /pickupTime/],
      [car({ returnDate: '2027-01-12', returnTime: '09:00' }), /after the pick-up/],
      [car({ returnDate: '2027-04-20' }), /90 days/],
      [car({ driverAge: 17 }), /driverAge/],
      [car({ driverAge: undefined }), /driverAge/],
      [car({ carType: 'tank' }), /carType/],
      [car({ transmission: 'cvt' }), /transmission/],
      [car({ extras: ['chauffeur'] }), /extras/],
      [{ kind: 'boat', consent: true }, /kind/],
    ];
    for (const [body, msg] of bad) {
      const v = r.validateRequest(body, TODAY);
      assert.equal(v.ok, false, JSON.stringify(body));
      assert.match(v.error, msg);
    }
  });
});

describe('staff updates', () => {
  it('follow the allowed moves', () => {
    assert.equal(r.validateUpdate({ status: 'new' }, { status: 'in_progress' }).ok, true);
    assert.equal(r.validateUpdate({ status: 'new' }, { status: 'booked' }).status, 409);
    assert.match(r.validateUpdate({ status: 'in_progress' }, { status: 'quoted' }).error, /Send a quote/);
    assert.equal(r.validateUpdate({ status: 'cancelled' }, { status: 'in_progress' }).ok, false);
  });
  it('need a confirmation number to mark it booked', () => {
    assert.match(r.validateUpdate({ status: 'quoted' }, { status: 'booked' }).error, /confirmation number/);
    assert.equal(r.validateUpdate({ status: 'quoted' }, { status: 'booked', reference: 'HTL-55821' }).ok, true);
    assert.equal(r.validateUpdate({ status: 'quoted', reference: 'HTL-1' }, { status: 'booked' }).ok, true);
  });
  it('suggest a quote line of the right kind', () => {
    assert.equal(r.suggestedLine({ kind: 'hotel', summary: 'x' }).kind, 'accommodation');
    assert.equal(r.suggestedLine({ kind: 'car', summary: 'x' }).kind, 'car_rental');
  });
});
