// modules/agency/repositories/FeeRepository.js
const AgencyFee = require('../models/Fee');

class FeeRepository {
  list() { return AgencyFee.find().lean(); }
  find(key) { return AgencyFee.findOne({ key }).lean(); }
  set(key, fields) { return AgencyFee.findOneAndUpdate({ key }, { $set: { key, ...fields } }, { upsert: true, new: true }).lean(); }
  remove(key) { return AgencyFee.deleteOne({ key }); }
}

module.exports = new FeeRepository();
