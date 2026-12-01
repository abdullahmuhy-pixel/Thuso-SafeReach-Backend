// modules/reminders/repositories/ReminderRepository.js — the few lookups the
// reminder jobs need, across the other modules' records.
const Reminder = require('../models/Reminder');
const { Customer, Trip, Quote, Booking } = require('../../agency/models/Agency');
const ServiceRequest = require('../../appointments/models/ServiceRequest');
const StayRequest = require('../../stays/models/StayRequest');
const User = require('../../accounts/models/User');

class ReminderRepository {
  // true the first time a key is claimed, false after that.
  async claim(key) {
    try { await Reminder.create({ key }); return true; } catch (e) { if (e && e.code === 11000) return false; throw e; }
  }
  quotesExpiringOn(date) {
    return Quote.find({ status: 'sent', validUntil: date }).populate('customerId', 'userId fullName').lean();
  }
  customersWithPassportExpiring(beforeDate) {
    return Customer.find({ userId: { $ne: null }, passportExpiry: { $ne: null, $lte: beforeDate } }).limit(500).lean();
  }
  tripsStartingOn(date) {
    return Trip.find({ startDate: date, status: { $ne: 'cancelled' } }).populate('customerId', 'userId').lean();
  }
  staysBookedFrom(date) {
    return StayRequest.find({ status: 'booked', $or: [{ 'hotel.checkIn': date }, { 'car.pickupDate': date }] }).lean();
  }
  appointmentsOn(date) {
    return ServiceRequest.find({ status: 'booked', 'appointment.date': date }).lean();
  }
  // Requests nobody has answered: new, no quote, older than the time given.
  async waiting(before) {
    const q = { status: 'new', quoteId: null, createdAt: { $lte: before } };
    const [services, stays] = await Promise.all([ServiceRequest.find(q).lean(), StayRequest.find(q).lean()]);
    return { services, stays };
  }
  async weekCounts(from, to) {
    const between = { createdAt: { $gte: from, $lt: to } };
    const [services, stays, quotes, bookings, agencies] = await Promise.all([
      ServiceRequest.countDocuments(between), StayRequest.countDocuments(between), Quote.countDocuments({ ...between, status: { $ne: 'draft' } }),
      Booking.find({ 'payments.at': { $gte: from, $lt: to } }).lean(),
      User.countDocuments({ ...between, accountType: 'agency' }),
    ]);
    return { services, stays, quotes, bookings, agencies };
  }
}

module.exports = new ReminderRepository();
