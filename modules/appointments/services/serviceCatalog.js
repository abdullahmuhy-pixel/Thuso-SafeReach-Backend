// modules/appointments/services/serviceCatalog.js — every appointment service
// the agency offers, by country.
//
// Two kinds of help:
//   alerts    we watch an official portal and alert the traveller when slots
//             open (automated; Spain today)
//   assisted  the traveller asks, an agent books through the official system
//             for them and tracks it (works for any service)
//
// Rules for this file (checked by tests/appointments.catalog.test.js):
// - every service lists official sources with the date they were checked;
// - official fees are always paid on the official portal, never to us, and
//   our own fee is quoted separately;
// - we never promise faster processing or special access. Several agencies
//   (Nigeria Immigration Service, NIMC) warn the public against agents who do.
const CHECKED = '2026-12-01';

const COUNTRIES = {
  ES: { code: 'ES', name: 'Spain', status: 'live' },
  NG: { code: 'NG', name: 'Nigeria', status: 'live' },
  ZA: { code: 'ZA', name: 'South Africa', status: 'coming' },
  GB: { code: 'GB', name: 'United Kingdom', status: 'coming' },
};

const CATEGORIES = {
  id_documents: 'Passports and ID',
  visas: 'Visas',
  police: 'Police certificates',
  transport: 'Driving',
  residence: 'Residence and immigration',
};

// demand: how hard slots usually are to get. 'high' = slots scarce,
// 'medium' = can be busy, 'low' = usually available.
const SERVICES = [
  // ── Spain ───────────────────────────────────────────────────────────────
  {
    id: 'es_extranjeria', country: 'ES', category: 'residence', demand: 'high',
    name: 'Police and immigration appointments (Cita Previa Extranjería)',
    authority: 'Policía Nacional / Ministerio de Política Territorial',
    modes: ['alerts', 'assisted'],
    summary: 'Fingerprints for the TIE card, NIE numbers, EU registration certificates and related police appointments, booked through the national Cita Previa portal.',
    officialFee: 'Government fee 790 code 012 is paid separately to the Spanish state.',
    officialUrl: 'https://icp.administracionelectronica.gob.es/icpplus/index.html',
    weDo: ['Watch the portal and alert you when slots open (Appointments, My alerts)', 'Or book the appointment for you with your details', 'Check your documents before the day'],
    youDo: ['Give us your NIE or passport details', 'Attend in person with the original documents'],
    documents: ['Passport', 'Completed application form for the procedure', 'Fee 790 code 012 receipt'],
    notes: ['Since October 2026 the police assign some fingerprint appointments automatically by email or SMS; book through the portal if none arrives.'],
    sources: [{ title: 'Cita Previa Extranjería portal', url: 'https://icp.administracionelectronica.gob.es/icpplus/index.html', checkedOn: CHECKED }],
    locations: [],
  },

  // ── Nigeria ─────────────────────────────────────────────────────────────
  {
    id: 'ng_passport', country: 'NG', category: 'id_documents', demand: 'medium',
    name: 'Nigerian passport: new or renewal (in Nigeria)',
    authority: 'Nigeria Immigration Service (NIS)',
    modes: ['assisted'],
    summary: 'Apply and pay on the NIS passport portal, then attend biometric capture at the immigration office you choose.',
    officialFee: 'Paid online on the NIS portal. Fees changed on 1 September 2025; the portal shows the current amount.',
    officialUrl: 'https://passport.immigration.gov.ng',
    weDo: ['Check that your NIN record matches your documents before you apply', 'Fill in the online form with you and book a capture date at your chosen office', 'Remind you before the appointment and help you track the application'],
    youDo: ['Pay the official fee on the NIS portal in your own name', 'Attend biometric capture in person'],
    documents: ['NIN slip', 'Birth certificate or declaration of age', 'Certificate of origin from your Local Government Area', 'For renewal: your current or old passport', 'Printed application form, payment receipt and appointment slip'],
    notes: ['NIS publishes official links for appointment date availability (appointments.immigration.gov.ng/availability) and tracking (track.immigration.gov.ng).', 'NIS advises applicants not to pay agents to influence their application. We do not, and cannot, speed up NIS processing.'],
    sources: [
      { title: 'Nigeria Immigration Service', url: 'https://immigration.gov.ng', checkedOn: CHECKED },
      { title: 'NIS passport portal', url: 'https://passport.immigration.gov.ng', checkedOn: CHECKED },
    ],
    locations: [],
  },
  {
    id: 'ng_passport_abroad', country: 'NG', category: 'id_documents', demand: 'medium',
    name: 'Nigerian passport renewal for Nigerians abroad',
    authority: 'Nigeria Immigration Service (NIS) and Nigerian missions',
    modes: ['assisted'],
    summary: 'Nigerians abroad can renew through the NIS passport portal. Some applicants qualify for contactless renewal; others book an appointment at a Nigerian embassy or high commission.',
    officialFee: 'Paid online on the NIS portal.',
    officialUrl: 'https://passport.immigration.gov.ng',
    weDo: ['Check whether you qualify for contactless renewal', 'Guide you through the online steps, or book a mission appointment if you are not eligible', 'Track the application with you'],
    youDo: ['Pay the official fee on the NIS portal', 'Complete any capture the portal asks for'],
    documents: ['Current or old Nigerian passport', 'NIN', 'Proof of residence abroad if the mission asks for it'],
    notes: ['The portal decides eligibility for contactless renewal; we cannot change that decision.'],
    sources: [
      { title: 'Nigeria Immigration Service', url: 'https://immigration.gov.ng', checkedOn: CHECKED },
      { title: 'NIS passport portal', url: 'https://passport.immigration.gov.ng', checkedOn: CHECKED },
    ],
    locations: [],
  },
  {
    id: 'ng_police_certificate', country: 'NG', category: 'police', demand: 'medium',
    name: 'Police Character Certificate (POSSAP)',
    authority: 'Nigeria Police Force',
    modes: ['assisted'],
    summary: 'Apply and pay on the POSSAP portal, then attend biometric capture at your chosen police command or criminal registry on your appointment date. Often asked for in visa and immigration applications.',
    officialFee: 'A non-refundable application fee, paid only through the POSSAP portal.',
    officialUrl: 'https://possap.gov.ng',
    weDo: ['Pick the right certificate category for where it will be used (for example "International")', 'Complete the application with you and book the capture appointment', 'Help with any authentication the receiving country needs'],
    youDo: ['Pay through the POSSAP portal', 'Attend biometric capture in person on the appointment date'],
    documents: ['POSSAP payment receipt and application slip', 'A valid means of identification (the command confirms which)'],
    notes: ['Missing the capture appointment stalls the application.', 'Some immigration authorities also require the certificate to be authenticated; check the receiving country\'s rules.'],
    sources: [{ title: 'POSSAP portal (Nigeria Police Force)', url: 'https://possap.gov.ng', checkedOn: CHECKED }],
    locations: [],
  },
  {
    id: 'ng_drivers_licence', country: 'NG', category: 'transport', demand: 'low',
    name: "Driver's licence: new, renewal or reissue (FRSC)",
    authority: 'Federal Road Safety Corps (FRSC)',
    modes: ['assisted'],
    summary: 'Apply on the FRSC portal, choose a Driver\'s Licence Centre and book biometric capture, then pay through the portal. Some renewals qualify for bypass capture with no visit.',
    officialFee: 'Paid on the FRSC portal or at participating banks.',
    officialUrl: 'https://nigeriadriverslicence.frsc.gov.ng',
    weDo: ['Check whether your renewal qualifies for bypass capture', 'Complete the application and book a capture date at your chosen centre', 'Track the licence until it is ready for collection'],
    youDo: ['For a new licence, finish training at an accredited driving school first', 'Pay the official fee', 'Attend capture, and the driving test if required'],
    documents: ['Driving school certificate number (new licence)', 'Existing licence number (renewal or reissue)', 'Payment confirmation'],
    notes: ['New applicants need a certificate number from an accredited driving school.'],
    sources: [
      { title: 'FRSC Driver\'s Licence portal', url: 'https://nigeriadriverslicence.frsc.gov.ng', checkedOn: CHECKED },
      { title: 'FRSC Driver\'s Licence FAQ', url: 'https://nigeriadriverslicence.frsc.gov.ng/faq', checkedOn: CHECKED },
    ],
    locations: [],
  },
  {
    id: 'ng_nin', country: 'NG', category: 'id_documents', demand: 'low',
    name: 'National Identification Number (NIN) enrolment',
    authority: 'National Identity Management Commission (NIMC)',
    modes: ['assisted'],
    free: true,
    summary: 'NIN enrolment is free and done only at NIMC-approved centres, including ward-level centres opened from February 2026. A NIN is needed for passports and many other services.',
    officialFee: 'Free. NIMC does not charge for enrolment.',
    officialUrl: 'https://nimc.gov.ng',
    weDo: ['Help you find your nearest approved enrolment centre', 'Help you use the NIMC pre-enrolment portal to book a time', 'We do not charge for NIN help'],
    youDo: ['Enrol in person at an approved NIMC centre'],
    documents: ['Ask your enrolment centre what to bring; requirements are set by NIMC'],
    notes: ['NIMC warns against illegal enrolment points and anyone charging for enrolment. Only use approved centres.', 'Your NIN slip can be downloaded free through NIMC\'s official app after enrolment.'],
    sources: [{ title: 'NIMC official website', url: 'https://nimc.gov.ng', checkedOn: CHECKED }],
    locations: [],
  },
  {
    id: 'ng_uk_visa', country: 'NG', category: 'visas', demand: 'medium',
    name: 'UK visa biometrics appointment (from Nigeria)',
    authority: 'UK Visas and Immigration, through VFS Global',
    modes: ['assisted'],
    summary: 'Apply and pay online on GOV.UK, then book biometrics at a UK visa application centre run by VFS Global.',
    officialFee: 'The visa fee (and the Immigration Health Surcharge where it applies) is paid online to the UK government.',
    officialUrl: 'https://www.gov.uk/apply-to-come-to-the-uk',
    weDo: ['Help you choose the right visa and prepare the online application', 'Book your biometrics appointment at the centre you prefer', 'Check your supporting documents before submission'],
    youDo: ['Pay the UK government fees in your own name', 'Attend the biometrics appointment in person'],
    documents: ['Valid passport', 'Supporting documents for your visa type', 'Appointment confirmation'],
    notes: ['UK visa centres in Nigeria moved from TLScontact to VFS Global between 2024 and 2025.'],
    sources: [
      { title: 'GOV.UK: Apply to come to the UK', url: 'https://www.gov.uk/apply-to-come-to-the-uk', checkedOn: CHECKED },
      { title: 'VFS Global: UK visa services in Nigeria', url: 'https://visa.vfsglobal.com/nga/en/gbr/', checkedOn: CHECKED },
    ],
    locations: ['Abuja', 'Lagos (Ikeja)', 'Lagos (Victoria Island)', 'Enugu (premium)', 'Port Harcourt (premium)', 'Kano (premium)'],
  },
  {
    id: 'ng_us_visa', country: 'NG', category: 'visas', demand: 'high',
    name: 'US visa interview (from Nigeria)',
    authority: 'U.S. Mission in Nigeria (Department of State)',
    modes: ['assisted'],
    restricted: true,
    summary: 'Routine US visa processing for Nigeria is at the U.S. Consulate General in Lagos. Since 1 January 2026 a presidential proclamation partially suspends visitor (B1/B2), student and exchange (F, M, J) and immigrant visas for Nigerian nationals who did not already hold a valid visa.',
    officialFee: 'Visa fees, and any visa bond a consular officer requires, are paid to the US government as instructed by the consulate.',
    officialUrl: 'https://travel.state.gov',
    weDo: ['Check with you first whether your visa category is affected by the current restrictions', 'For categories still processed, help with the DS-160 and book the Lagos interview', 'Prepare you for the interview and document checks'],
    youDo: ['Pay US government fees as instructed', 'Attend the interview in Lagos'],
    documents: ['Valid passport', 'DS-160 confirmation', 'Fee receipt and appointment confirmation', 'Supporting documents for your visa type'],
    notes: [
      'Visa categories and rules for Nigerians changed several times in 2026. An agent confirms what currently applies before you pay anything.',
      'Eligible B1/B2 applicants may be required to post a visa bond of up to USD 15,000; paying a bond without a consular officer\'s instruction is not refunded.',
      'Routine visa services at the U.S. Embassy in Abuja ended on 1 August 2026; applicants go to Lagos.',
    ],
    sources: [{ title: 'U.S. Department of State: Visas', url: 'https://travel.state.gov', checkedOn: CHECKED }],
    locations: ['Lagos'],
  },
];

const byId = id => SERVICES.find(s => s.id === id) || null;

function publicServices(country) {
  return SERVICES.filter(s => !country || s.country === country);
}

module.exports = { COUNTRIES, CATEGORIES, SERVICES, byId, publicServices, CHECKED };
