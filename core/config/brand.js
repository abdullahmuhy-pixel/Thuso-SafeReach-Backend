// core/config/brand.js — the one place the business name lives.
// Every page and message reads the brand from here (or from GET /api/platform),
// so renaming the business is a change to .env, not a code change.
function brand(env = process.env) {
  return {
    name: env.BRAND_NAME || 'Boardright',
    shortName: env.BRAND_SHORT_NAME || 'Boardright',
    tagline: env.BRAND_TAGLINE || 'Find it. Book it. Travel safe.',
    supportEmail: env.BRAND_SUPPORT_EMAIL || null,
    supportPhone: env.BRAND_SUPPORT_PHONE || null,
    // The registered company behind the brand, shown on the website and policies.
    legalName: env.BRAND_LEGAL_NAME || null,
    legalRegistration: env.BRAND_LEGAL_REGISTRATION || null,
    legalAddress: env.BRAND_LEGAL_ADDRESS || null,
    country: env.BRAND_COUNTRY || 'ZA',
    currency: env.BRAND_CURRENCY || 'ZAR',
  };
}

module.exports = { brand };
