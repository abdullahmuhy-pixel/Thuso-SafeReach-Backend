// modules/index.js — the module registry.
// Each business area (accounts, safety, flights, appointments, agency, stays…) is a
// self-contained folder that exports { id, name, description, required,
// mounts: [[path, router]], start? }. server.js mounts whatever is enabled
// here, so adding a product line never means editing the server.
//
// MODULES=safety,flights in .env limits which optional modules run.
// Required modules (accounts) always run.
const ALL = [
  require('./accounts'),
  require('./safety'),
  require('./flights'),
  require('./appointments'),
  require('./agency'),
  require('./stays'),
  require('./reminders'),
];

function enabledModules(env = process.env) {
  const wanted = (env.MODULES || '').split(',').map(s => s.trim()).filter(Boolean);
  return ALL.filter(m => m.required || wanted.length === 0 || wanted.includes(m.id));
}

module.exports = { ALL, enabledModules };
