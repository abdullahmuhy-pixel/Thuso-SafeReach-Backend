// modules/appointments/catalog.js — what travellers can watch. Mirrors the
// worker's catalogue (workers/slotwatch/slotwatch/providers/spain_icp/).
// Province codes are Spain's INE codes, used by the ICP portal as ?p=<code>.
const SPAIN_PROVINCES = {
  1: 'Araba/Álava', 2: 'Albacete', 3: 'Alicante', 4: 'Almería', 5: 'Ávila', 6: 'Badajoz',
  7: 'Illes Balears', 8: 'Barcelona', 9: 'Burgos', 10: 'Cáceres', 11: 'Cádiz', 12: 'Castellón',
  13: 'Ciudad Real', 14: 'Córdoba', 15: 'A Coruña', 16: 'Cuenca', 17: 'Girona', 18: 'Granada',
  19: 'Guadalajara', 20: 'Gipuzkoa', 21: 'Huelva', 22: 'Huesca', 23: 'Jaén', 24: 'León',
  25: 'Lleida', 26: 'La Rioja', 27: 'Lugo', 28: 'Madrid', 29: 'Málaga', 30: 'Murcia',
  31: 'Navarra', 32: 'Ourense', 33: 'Asturias', 34: 'Palencia', 35: 'Las Palmas', 36: 'Pontevedra',
  37: 'Salamanca', 38: 'Santa Cruz de Tenerife', 39: 'Cantabria', 40: 'Segovia', 41: 'Sevilla',
  42: 'Soria', 43: 'Tarragona', 44: 'Teruel', 45: 'Toledo', 46: 'Valencia', 47: 'Valladolid',
  48: 'Bizkaia', 49: 'Zamora', 50: 'Zaragoza', 51: 'Ceuta', 52: 'Melilla',
};

const COMMON_TIPS = [
  'Book within minutes: the portal holds offered slots only briefly.',
  'Have your NIE or passport number and full name exactly as on the document.',
];

const SPAIN_PROCEDURES = {
  huellas: {
    label: 'Fingerprints for TIE (initial, renewal, duplicate)',
    checklist: [
      'Form EX-17, filled in and signed',
      'Fee 790 code 012 paid (sede.policia.gob.es/Tasa790_012)',
      'Passport (original and copy) and the favourable resolution',
      'One recent colour passport photo',
      'Padrón certificate if your office asks for it',
      'Since October 2026 the police assign some fingerprint appointments automatically by email or SMS. If none arrives within 20 days of your resolution, book here.',
    ],
  },
  nie: {
    label: 'NIE number assignment',
    checklist: ['Form EX-15, filled in and signed', 'Fee 790 code 012 paid', 'Passport (original and copy)',
      'Document showing why you need a NIE (job offer, property deposit, etc.)'],
  },
  certificado_ue: {
    label: 'EU citizen registration certificate',
    checklist: ['Form EX-18, filled in and signed', 'Fee 790 code 012 paid', 'Passport or national ID (original and copy)',
      'Proof of work, study or means, and health cover'],
  },
  recogida_tie: {
    label: 'TIE card collection',
    checklist: ['Fingerprint receipt (resguardo de huellas)', 'Passport'],
  },
  autorizacion_regreso: {
    label: 'Return authorisation',
    checklist: ['Application form (check the current form number)', 'Fee 790 code 012 paid',
      'Passport and proof of pending renewal or reason for travel'],
  },
  certificados_nie: {
    label: 'Certificates (residence, non-residence, concordance)',
    checklist: ['Form EX-15 or as instructed', 'Fee 790 code 012 paid', 'Passport'],
  },
};

const PROVIDERS = {
  spain_icp: {
    id: 'spain_icp',
    country: 'ES',
    name: 'Spain — Cita Previa Extranjería (police and immigration)',
    bookingUrl: province => `https://icp.administracionelectronica.gob.es/icpplus/citar?p=${province}&locale=es`,
    provinces: SPAIN_PROVINCES,
    procedures: SPAIN_PROCEDURES,
    docTypes: ['nie', 'passport', 'dni'],
    available: true,
  },
};

// Shown in the app as "coming soon" so travellers can register interest.
const COMING = [
  { id: 'uk_ukvcas', country: 'GB', name: 'United Kingdom — UKVCAS biometrics' },
  { id: 'za_dha', country: 'ZA', name: 'South Africa — Home Affairs (Smart ID, passport)' },
  { id: 'za_dirco', country: 'ZA', name: 'South Africa — DIRCO legalisation' },
  { id: 'ng_nis', country: 'NG', name: 'Nigeria — Immigration Service passport capture' },
  { id: 'ng_possap', country: 'NG', name: 'Nigeria — POSSAP police character certificate' },
];

function publicCatalog() {
  return {
    providers: Object.values(PROVIDERS).map(p => ({
      id: p.id, country: p.country, name: p.name, docTypes: p.docTypes,
      provinces: Object.entries(p.provinces).map(([code, name]) => ({ code: Number(code), name })),
      procedures: Object.entries(p.procedures).map(([key, v]) => ({ key, label: v.label })),
    })),
    coming: COMING,
  };
}

function checklist(provider, procedure) {
  const p = PROVIDERS[provider];
  return [...((p && p.procedures[procedure] && p.procedures[procedure].checklist) || []), ...COMMON_TIPS];
}

module.exports = { PROVIDERS, COMING, publicCatalog, checklist };
