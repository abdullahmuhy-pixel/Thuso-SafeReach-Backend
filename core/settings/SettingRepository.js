// core/settings/SettingRepository.js
const Setting = require('./Setting');

class SettingRepository {
  async get(key) { const s = await Setting.findOne({ key }).lean(); return s ? s.value : null; }
  async set(key, value) { await Setting.findOneAndUpdate({ key }, { $set: { key, value } }, { upsert: true }); return value; }
}

module.exports = new SettingRepository();
