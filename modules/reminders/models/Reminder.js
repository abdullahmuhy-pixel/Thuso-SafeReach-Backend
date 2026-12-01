// modules/reminders/models/Reminder.js — one row per reminder sent, so each
// is sent once even though the jobs run every hour.
const mongoose = require('mongoose');

module.exports = mongoose.model('Reminder', new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  at: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 400 }, // forgotten after about a year
}));
