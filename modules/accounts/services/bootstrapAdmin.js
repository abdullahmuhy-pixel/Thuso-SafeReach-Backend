// modules/accounts/services/bootstrapAdmin.js — creates the first admin from
// BOOTSTRAP_ADMIN_* settings when the database has no admin yet. Runs at
// start-up, so a new server can be set up without a shell. Remove
// BOOTSTRAP_ADMIN_PASSWORD from the settings once you have signed in.
const UserRepository = require('../repositories/UserRepository');
const AuthService = require('../../../core/services/AuthService');
const { bootstrapAdminInput } = require('../../../core/config/production');

async function bootstrapAdmin(env = process.env, log = console) {
  const input = bootstrapAdminInput(env);
  if (input.skip) return { created: false, reason: 'not configured' };
  if (input.error) { log.warn('[bootstrap] ' + input.error); return { created: false, reason: input.error }; }
  const admins = await UserRepository.list({ role: 'admin' });
  if (admins.length) return { created: false, reason: 'an admin already exists' };
  if (await UserRepository.findByPhone(input.phone)) return { created: false, reason: 'that phone number already has an account' };
  const user = await UserRepository.create({
    fullName: input.name, phoneNumber: input.phone, role: 'admin',
    passwordHash: await AuthService.hashPassword(input.password),
  });
  log.log(`[bootstrap] Created the first admin (${input.phone}). Remove BOOTSTRAP_ADMIN_PASSWORD from the settings now.`);
  return { created: true, id: user._id };
}

module.exports = { bootstrapAdmin };
