// modules/agency/repositories/AgencyRepository.js — the only place agency
// routes touch the database.
const { Customer, Trip, Quote, Booking, Counter } = require('../models/Agency');

// Coordinators see their branch plus unassigned records; admins see all.
const scope = branchId => (branchId ? { $or: [{ ngoBranch: branchId }, { ngoBranch: null }] } : {});
const CUSTOMER = 'fullName phoneNumber email';

class AgencyRepository {
  // ── numbering ──
  async nextNumber(prefix, year = new Date().getUTCFullYear()) {
    const c = await Counter.findByIdAndUpdate(`${prefix}-${year}`, { $inc: { seq: 1 } }, { new: true, upsert: true });
    return `${prefix}-${year}-${String(c.seq).padStart(4, '0')}`;
  }

  // ── customers ──
  createCustomer(d) { return Customer.create(d); }
  findCustomer(id) { return Customer.findById(id); }
  updateCustomer(id, f) { return Customer.findByIdAndUpdate(id, f, { new: true }); }
  listCustomers({ branchId, q } = {}) {
    const filter = { ...scope(branchId) };
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$and = [{ $or: [{ fullName: rx }, { phoneNumber: rx }, { email: rx }] }];
    }
    return Customer.find(filter).sort({ updatedAt: -1 }).limit(200);
  }
  customersForUser(userId) { return Customer.find({ userId }); }
  linkUnlinkedByPhone(phoneNumber, userId) { return Customer.updateMany({ phoneNumber, userId: null }, { userId }); }
  passportsExpiringBefore(date, branchId) {
    return Customer.find({ ...scope(branchId), passportExpiry: { $ne: null, $lte: date } }).sort({ passportExpiry: 1 }).limit(50);
  }

  // ── trips ──
  createTrip(d) { return Trip.create(d); }
  findTrip(id) { return Trip.findById(id).populate('customerId', CUSTOMER); }
  updateTrip(id, f) { return Trip.findByIdAndUpdate(id, f, { new: true }).populate('customerId', CUSTOMER); }
  listTrips({ branchId, customerId, status } = {}) {
    const filter = { ...scope(branchId) };
    if (customerId) filter.customerId = customerId;
    if (status) filter.status = status;
    return Trip.find(filter).sort({ startDate: 1, createdAt: -1 }).limit(200).populate('customerId', CUSTOMER);
  }
  tripsForCustomers(ids) { return Trip.find({ customerId: { $in: ids }, status: { $ne: 'cancelled' } }).sort({ startDate: 1 }); }
  addTripItem(id, item) { return Trip.findByIdAndUpdate(id, { $push: { items: item } }, { new: true }).populate('customerId', CUSTOMER); }
  removeTripItem(id, itemId) { return Trip.findByIdAndUpdate(id, { $pull: { items: { _id: itemId } } }, { new: true }).populate('customerId', CUSTOMER); }

  // ── quotes ──
  createQuote(d) { return Quote.create(d); }
  findQuote(id) { return Quote.findById(id).populate('customerId', CUSTOMER); }
  updateQuote(id, f) { return Quote.findByIdAndUpdate(id, f, { new: true }).populate('customerId', CUSTOMER); }
  listQuotes({ branchId, customerId, status } = {}) {
    const filter = { ...scope(branchId) };
    if (customerId) filter.customerId = customerId;
    if (status) filter.status = status;
    return Quote.find(filter).sort({ createdAt: -1 }).limit(200).populate('customerId', CUSTOMER);
  }
  quotesForCustomers(ids) { return Quote.find({ customerId: { $in: ids }, status: { $in: ['sent', 'accepted', 'declined'] } }).sort({ createdAt: -1 }); }

  // ── bookings ──
  createBooking(d) { return Booking.create(d); }
  findBooking(id) { return Booking.findById(id).populate('customerId', CUSTOMER); }
  updateBooking(id, f) { return Booking.findByIdAndUpdate(id, f, { new: true }).populate('customerId', CUSTOMER); }
  listBookings({ branchId, customerId, status } = {}) {
    const filter = { ...scope(branchId) };
    if (customerId) filter.customerId = customerId;
    if (status) filter.status = status;
    return Booking.find(filter).sort({ createdAt: -1 }).limit(200).populate('customerId', CUSTOMER);
  }
  bookingsForCustomers(ids) { return Booking.find({ customerId: { $in: ids } }).sort({ createdAt: -1 }); }
  findBookingByPaymentRef(reference) { return Booking.findOne({ 'payments.reference': reference }); }
  addPayment(id, payment) { return Booking.findByIdAndUpdate(id, { $push: { payments: payment } }, { new: true }); }
  // Marks a pending payment successful exactly once (safe under webhook retries).
  markPaymentSuccess(id, reference) {
    return Booking.findOneAndUpdate({ _id: id, payments: { $elemMatch: { reference, status: 'pending' } } },
      { $set: { 'payments.$.status': 'success', 'payments.$.at': new Date() } }, { new: true });
  }
  setBookingStatus(id, status) { return Booking.findByIdAndUpdate(id, { status }, { new: true }); }

  // ── reports ──
  quotesBetween(from, to, branchId) { return Quote.find({ ...scope(branchId), createdAt: { $gte: from, $lt: to } }); }
  bookingsBetween(from, to, branchId) { return Booking.find({ ...scope(branchId), createdAt: { $gte: from, $lt: to } }); }

  // Account deletion: customer records, quotes and bookings are the agency's
  // business records, so the link to the app account is removed instead.
  async unlinkUser(userId) { return (await Customer.updateMany({ userId }, { $set: { userId: null } })).modifiedCount; }
}

module.exports = new AgencyRepository();
