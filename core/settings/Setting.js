// core/settings/Setting.js — values the owner changes on the desk.
const mongoose = require('mongoose');

module.exports = mongoose.model('Setting', new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  value: { type: mongoose.Schema.Types.Mixed, default: null },
}, { timestamps: true }));
