// modules/accounts/routes/authRoutes.js — Member-facing registration & login, plus password
// change for any signed-in user (members, coordinators and admins).
// Members are ordinary community beneficiaries, so unlike the coordinator
// side (which is pre-provisioned, see seed/seedCoordinators.js) members
// CAN self-register here. Passwords are hashed with bcrypt at 12 salt
// rounds (Task 1 non-functional requirement: encrypted, access-controlled
// personal data).
const express = require('express');
const rateLimit = require('express-rate-limit');
const UserRepository = require('../repositories/UserRepository');
const AuthService = require('../../../core/services/AuthService');
const { authenticate } = require('../../../core/middleware/auth');
const { validateBody, isValid } = require('../../../core/middleware/validators');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many login attempts — please try again later' },
});

// Tighter than the global limit: a stolen token must not be usable to guess
// the current password.
const passwordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: { error: 'Too many password change attempts — please try again later' },
});

// Individual (books for yourself) or agency (books for several clients).
function checkAccountType(body) {
  const accountType = body.accountType === undefined ? 'individual' : body.accountType;
  if (!['individual', 'agency'].includes(accountType)) return { error: 'accountType must be individual or agency' };
  if (accountType === 'individual') return { accountType, agencyName: null };
  const agencyName = typeof body.agencyName === 'string' ? body.agencyName.trim() : '';
  if (agencyName.length < 2 || agencyName.length > 100) return { error: 'Enter the agency or business name (2 to 100 characters)' };
  return { accountType, agencyName };
}

router.post(
  '/register',
  validateBody(
    { fullName: 'fullName', phoneNumber: 'phoneNumber', password: 'password' },
    ['fullName', 'phoneNumber', 'password']
  ),
  async (req, res) => {
    const { fullName, phoneNumber, password } = req.body;
    const type = checkAccountType(req.body);
    if (type.error) return res.status(400).json({ error: type.error });

    const existing = await UserRepository.findByPhone(phoneNumber);
    if (existing) return res.status(409).json({ error: 'An account with this number already exists' });

    const passwordHash = await AuthService.hashPassword(password);
    const user = await UserRepository.create({
      fullName,
      phoneNumber,
      passwordHash,
      role: 'member',
      accountType: type.accountType,
      agencyName: type.agencyName,
    });

    const token = AuthService.issueToken(user);
    return res.status(201).json({ token, user: user.toSafeJSON() });
  }
);

router.post('/login', loginLimiter, async (req, res) => {
  const { phoneNumber, password } = req.body;

  if (!isValid('phoneNumber', phoneNumber) || typeof password !== 'string' || !password || password.length > 200) {
    return res.status(400).json({ error: 'Invalid phone number or password' });
  }

  const user = await UserRepository.findByPhone(phoneNumber);
  // Members only. Coordinators and admins must use /api/coordinator/auth/login,
  // which is where two-factor authentication is enforced — letting them in here
  // would bypass it.
  if (!user || user.role !== 'member') return res.status(401).json({ error: 'Authentication failed' });

  const match = await AuthService.verifyPassword(password, user.passwordHash);
  if (!match) return res.status(401).json({ error: 'Authentication failed' });

  // Only revealed once the password was right, so it cannot be used to
  // discover which phone numbers have accounts.
  if (user.active === false) {
    return res.status(403).json({ error: 'This account has been deactivated. Contact your administrator.' });
  }

  const token = AuthService.issueToken(user);
  return res.json({ token, user: user.toSafeJSON() });
});

// Change your own password. Needs the current password; on success every
// older session is revoked and a fresh token is returned for this one.
// (A wrong current password is a 400, not 401, so clients don't treat it as
// an expired session and sign the user out.)
router.patch(
  '/password',
  passwordLimiter,
  authenticate,
  validateBody({ newPassword: 'password' }, ['currentPassword', 'newPassword']),
  async (req, res) => {
    const { currentPassword, newPassword } = req.body;

    if (typeof currentPassword !== 'string' || currentPassword.length > 200) {
      return res.status(400).json({ error: 'Invalid current password' });
    }
    const match = await AuthService.verifyPassword(currentPassword, req.user.passwordHash);
    if (!match) return res.status(400).json({ error: 'Current password is incorrect' });

    if (currentPassword === newPassword) {
      return res.status(400).json({ error: 'New password must be different from the current one' });
    }

    const passwordHash = await AuthService.hashPassword(newPassword);
    const updated = await UserRepository.updatePassword(req.user._id, passwordHash);
    const token = AuthService.issueToken(updated);
    return res.json({ success: true, token });
  }
);

// Switch between an individual and an agency account. Clients added as an
// agency are kept if you switch back, and reappear if you switch again.
router.patch('/account', authenticate, async (req, res) => {
  if (req.user.role !== 'member') return res.status(403).json({ error: 'Staff accounts cannot change type' });
  const type = checkAccountType(req.body || {});
  if (type.error) return res.status(400).json({ error: type.error });
  const user = await UserRepository.setAccountType(req.user._id, type.accountType, type.agencyName);
  res.json({ user: user.toSafeJSON() });
});

// Delete your own traveller account and the data the app holds about you
// (required by Google Play and the App Store for apps with sign-up). Each
// module erases its own data; agency booking records are unlinked, not
// deleted, because they are the business's financial records. Staff accounts
// are removed by an admin instead.
router.delete('/me', passwordLimiter, authenticate, async (req, res) => {
  const password = req.body && req.body.password;
  if (typeof password !== 'string' || !password || password.length > 200) {
    return res.status(400).json({ error: 'Enter your password to confirm' });
  }
  if (req.user.role !== 'member') {
    return res.status(403).json({ error: 'Staff accounts are removed by an administrator' });
  }
  const user = await UserRepository.findById(req.user._id);
  if (!user || !(await AuthService.verifyPassword(password, user.passwordHash))) {
    return res.status(400).json({ error: 'That password is not correct' });
  }
  const { enabledModules } = require('../../index'); // required here: the registry requires this file
  for (const m of enabledModules()) {
    if (typeof m.erase === 'function') await m.erase(user._id);
  }
  await UserRepository.remove(user._id);
  res.status(204).end();
});

module.exports = router;
