// modules/appointments/services/serviceCatalog.js — every appointment service
// the agency offers, by country.
//
// Two kinds of help:
//   alerts    we watch an official portal and alert the traveller when slots
//             open (automated; Spain today)
//   assisted  the traveller asks, an agent books through the official system
//             for them and tracks it (works for any service)
//   guide     we explain the official process and the traveller books it
//             themselves. Used where the law says only the applicant may book
//             (UK driving tests) or where helping is regulated (UK immigration
//             advice and services may only be given by regulated advisers).
//
// bookWith: 'you' marks systems where the booking must be made on the
// traveller's own profile (linked to their ID number, email or phone). The
// agent then books together with the traveller rather than for them.
//
// Rules for this file (checked by tests/appointments.catalog.test.js):
// - every service lists official sources with the date they were checked;
// - official fees are always paid on the official portal, never to us, and
//   our own fee is quoted separately;
// - we never promise faster processing or special access;
// - alsoIn lists other countries whose page should show the service (for
//   example Nigerian passports for Nigerians living in the UK). Several agencies
//   (Nigeria Immigration Service, NIMC) warn the public against agents who do.
const CHECKED = '2026-12-01';
const UK_ADVICE = 'We are not regulated UK immigration advisers, so we do not advise on which visa to choose or how to answer the application. Use GOV.UK or an adviser regulated by the Immigration Advice Authority for that.';

const COUNTRIES = {
  ES: { code: 'ES', name: 'Spain', status: 'live' },
  NG: { code: 'NG', name: 'Nigeria', status: 'live' },
  ZA: { code: 'ZA', name: 'South Africa', status: 'live' },
  GB: { code: 'GB', name: 'United Kingdom', status: 'live' },
};

const CATEGORIES = {
  id_documents: 'Passports and ID',
  visas: 'Visas',
  police: 'Police certificates',
  documents: 'Documents and legalisation',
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
    id: 'ng_passport_abroad', country: 'NG', alsoIn: ['GB', 'ZA', 'ES'], category: 'id_documents', demand: 'medium',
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
    weDo: ['Book your biometrics appointment at the centre you prefer', 'Give you the official GOV.UK checklist for your visa type and check your documents are complete and readable', 'Remind you of the appointment and what to bring'],
    youDo: ['Pay the UK government fees in your own name', 'Attend the biometrics appointment in person'],
    documents: ['Valid passport', 'Supporting documents for your visa type', 'Appointment confirmation'],
    notes: ['UK visa centres in Nigeria moved from TLScontact to VFS Global between 2024 and 2025.', UK_ADVICE],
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
    sources: [
      { title: 'U.S. Department of State: Visas', url: 'https://travel.state.gov', checkedOn: CHECKED },
      { title: 'U.S. Department of State: Realignment of visa services in Africa', url: 'https://travel.state.gov/content/travel/en/News/visas-news/realignment-of-us-visa-services-in-africa-to-regional-hubs.html', checkedOn: CHECKED },
    ],
    locations: ['Lagos'],
  },
  // ── South Africa ────────────────────────────────────────────────────────
  {
    id: 'za_smart_id_passport', country: 'ZA', category: 'id_documents', demand: 'high',
    name: 'Smart ID card or passport (Home Affairs)',
    authority: 'Department of Home Affairs (DHA)',
    modes: ['assisted'], bookWith: 'you',
    summary: 'Home Affairs offices take Smart ID and passport applications by booking on MyHomeAffairsOnline. Bookings need a profile linked to your own South African ID number and email, so we book together with you. Participating bank branches also offer Smart ID replacement.',
    officialFee: 'Paid to Home Affairs at the office or bank branch. Current amounts are on the DHA website.',
    officialUrl: 'https://myhomeaffairsonline.dha.gov.za',
    weDo: ['Help you create your MyHomeAffairsOnline profile and find an open slot at a branch that suits you', 'Check whether a participating bank branch near you can do it instead', 'Check your documents before the visit'],
    youDo: ['Use your own ID number, email and phone for the profile', 'Attend in person for photos and fingerprints'],
    documents: ['Your green ID book, Smart ID card or birth certificate', 'For a passport: your current or old passport if you have one'],
    notes: ['Never pay anyone for a Home Affairs booking slot. The department upgraded the booking system in 2026 to stop people blocking and selling slots.', 'Smart ID replacement at participating bank branches needs no booking; use the branch finder on MyHomeAffairsOnline.'],
    sources: [
      { title: 'Home Affairs: upgraded online booking system', url: 'https://www.gov.za/news/media-statements/home-affairs-launches-upgraded-online-booking-system-combat-fraud-and-0', checkedOn: CHECKED },
      { title: 'Home Affairs: bank branch finder launched', url: 'https://www.gov.za/news/media-statements/minister-leon-schreiber-launches-new-home-affairs-online-services-03-aug-2026', checkedOn: CHECKED },
    ],
    locations: [],
  },
  {
    id: 'za_dirco_legalisation', country: 'ZA', category: 'documents', demand: 'high',
    name: 'Apostille or legalisation of documents (DIRCO)',
    authority: 'Department of International Relations and Cooperation (DIRCO), Legalisation Section, Pretoria',
    modes: ['assisted'], free: true,
    summary: 'Public documents for use abroad (birth, marriage and police certificates, qualifications) are legalised by DIRCO in Pretoria. Individuals book through DIRCO\'s online booking system; daily slots are limited.',
    officialFee: 'Free. DIRCO does not charge for legalisation.',
    officialUrl: 'https://dirco.gov.za/legalisation-bookings/',
    weDo: ['Check which route your document needs: DIRCO, or a High Court for documents signed by notaries, attorneys or sworn translators', 'Arrange any verification that must happen first (for example SAQA or Umalusi for qualifications)', 'Book the DIRCO slot with you and check the documents before the day'],
    youDo: ['Bring the original documents and proof of identity', 'Arrive no earlier than 30 minutes before your slot'],
    documents: ['Original documents to be legalised', 'Any verification letter the issuing body must provide first', 'Proof of identity', 'Booking confirmation email'],
    notes: ['DIRCO lists 60 booking slots a day except Wednesdays and only a few walk-ins, none after 11:00.', 'South African embassies abroad cannot issue apostilles.'],
    sources: [
      { title: 'DIRCO: Legalisation services', url: 'https://dirco.gov.za/legalisation-services/', checkedOn: CHECKED },
      { title: 'DIRCO: Legalisation bookings', url: 'https://dirco.gov.za/legalisation-bookings/', checkedOn: CHECKED },
    ],
    locations: ['Pretoria'],
  },
  {
    id: 'za_police_clearance', country: 'ZA', category: 'police', demand: 'low',
    name: 'Police Clearance Certificate (SAPS)',
    authority: 'South African Police Service, Criminal Record Centre',
    modes: ['assisted'],
    summary: 'Needed to emigrate, work or study abroad. Fingerprints are taken in person at a police station in South Africa, or abroad at a local police station or South African embassy, and sent to the SAPS Criminal Record Centre.',
    officialFee: 'A non-refundable fee paid to SAPS. The current amount is on the SAPS website.',
    officialUrl: 'https://www.saps.gov.za',
    weDo: ['Prepare the application with you and explain the payment', 'Tell you which station or embassy to use if you are abroad', 'Track the certificate and arrange legalisation if the receiving country needs it'],
    youDo: ['Have your fingerprints taken in person', 'Pay the SAPS fee'],
    documents: ['Your ID or passport', 'Proof of payment of the SAPS fee', 'Fingerprints taken by the police'],
    notes: ['Many countries also want the certificate apostilled; see Apostille or legalisation of documents.'],
    sources: [{ title: 'gov.za: Apply for a Police Clearance Certificate', url: 'https://www.gov.za/services/travel-outside-sa/how-apply-police-clearance-certificate-pcc', checkedOn: CHECKED }],
    locations: [],
  },
  {
    id: 'za_driving_licence', country: 'ZA', category: 'transport', demand: 'high',
    name: "Driving licence renewal, learner's or driving test booking (NaTIS)",
    authority: 'Road Traffic Management Corporation (RTMC) and driving licence testing centres',
    modes: ['assisted'], bookWith: 'you',
    summary: 'Bookings for driving licence card renewal, learner\'s licence tests, driving tests and professional driving permits are made on the NaTIS online portal, which sends one-time PINs to your phone.',
    officialFee: 'Paid on the NaTIS portal or at the testing centre. Fees vary by province.',
    officialUrl: 'https://online.natis.gov.za',
    weDo: ['Book with you on your own NaTIS profile at a centre that suits you', 'Remind you to renew in good time before your card expires', 'Check the forms and photos you need'],
    youDo: ['Have your phone with you for the one-time PIN', 'Attend the centre in person'],
    documents: ['Your ID', 'Your current driving licence card (renewal)', 'Form DL1 for renewal (available at the centre or online)'],
    notes: ['Online booking is required for renewals in Gauteng.'],
    sources: [
      { title: 'gov.za: Renew driving licence', url: 'https://www.gov.za/services/driving-licence/renew-driving-licence', checkedOn: CHECKED },
      { title: 'NaTIS online', url: 'https://online.natis.gov.za', checkedOn: CHECKED },
    ],
    locations: [],
  },
  {
    id: 'za_visa_permit', country: 'ZA', category: 'residence', demand: 'medium',
    name: 'South African visa or permit (for foreign nationals in South Africa)',
    authority: 'Department of Home Affairs, through VFS Global',
    modes: ['assisted'],
    summary: 'Temporary residence visas (work, study, relatives, life partner and others), extensions, waivers and appeals are submitted at VFS Global Visa and Permit Facilitation Centres in South Africa and decided by Home Affairs in Pretoria.',
    officialFee: 'A Home Affairs fee and a VFS service fee, paid as VFS instructs.',
    officialUrl: 'https://www.vfsglobal.com/dha/southafrica',
    weDo: ['Help you pick the right visa category and prepare the documents', 'Book your VFS appointment', 'Track the application and remind you of renewal dates'],
    youDo: ['Attend the VFS appointment in person', 'Pay the official fees'],
    documents: ['Valid passport', 'Current visa or permit', 'Supporting documents for the category'],
    notes: ['Apply to extend a temporary residence visa at least 60 days before it expires.', 'Immigration Directive 7 of 2026 extended protections for some pending applications; ask your agent whether it applies to you.'],
    sources: [
      { title: 'VFS Global: Home Affairs visa and permit centres', url: 'https://www.vfsglobal.com/dha/southafrica', checkedOn: CHECKED },
      { title: 'VFS Global: South Africa visa information', url: 'https://visa.vfsglobal.com/one-pager/dha/southafrica/english/', checkedOn: CHECKED },
    ],
    locations: [],
  },
  {
    id: 'za_uk_visa', country: 'ZA', category: 'visas', demand: 'medium',
    name: 'UK visa biometrics appointment (from South Africa)',
    authority: 'UK Visas and Immigration, through VFS Global',
    modes: ['assisted'],
    summary: 'Apply and pay online on GOV.UK, then book biometrics at a UK visa application centre run by VFS Global.',
    officialFee: 'The visa fee (and the Immigration Health Surcharge where it applies) is paid online to the UK government.',
    officialUrl: 'https://www.gov.uk/apply-to-come-to-the-uk',
    weDo: ['Book your biometrics appointment at the centre you prefer', 'Give you the official GOV.UK checklist for your visa type and check your documents are complete and readable', 'Remind you of the appointment and what to bring'],
    youDo: ['Pay the UK government fees in your own name', 'Attend the biometrics appointment in person'],
    documents: ['Valid passport', 'Supporting documents for your visa type', 'Appointment confirmation'],
    notes: ['Most successful UK visa applications from 25 February 2026 receive an eVisa instead of a sticker in the passport.', UK_ADVICE],
    sources: [
      { title: 'GOV.UK: Apply to come to the UK', url: 'https://www.gov.uk/apply-to-come-to-the-uk', checkedOn: CHECKED },
      { title: 'VFS Global: UK visa services in South Africa', url: 'https://www.vfsglobal.com/en/pdf/media-releases/2024/MR-UK-in-SA.pdf', checkedOn: CHECKED },
    ],
    locations: ['Pretoria', 'Johannesburg', 'Cape Town', 'Durban', 'Gqeberha'],
  },
  {
    id: 'za_us_visa', country: 'ZA', category: 'visas', demand: 'high',
    name: 'US visa interview (from South Africa)',
    authority: 'U.S. Mission to South Africa (Department of State)',
    modes: ['assisted'],
    summary: 'Complete the DS-160, pay the fee and book an interview. Since 1 August 2026 routine US visa services are at the consulates in Johannesburg and Cape Town; Durban no longer takes routine visa appointments.',
    officialFee: 'Visa fees are paid to the US government before you can book.',
    officialUrl: 'https://travel.state.gov',
    weDo: ['Help with the DS-160 and fee payment', 'Book the earliest interview at Johannesburg or Cape Town, whichever suits you', 'Prepare you for the interview'],
    youDo: ['Pay the US government fee', 'Attend the interview in person'],
    documents: ['Valid passport', 'DS-160 confirmation', 'Fee receipt and appointment confirmation', 'Supporting documents for your visa type'],
    notes: ['Waits for visitor visa interviews can be months; the State Department publishes current estimates on its global visa wait times page.'],
    sources: [
      { title: 'U.S. Department of State: Realignment of visa services in Africa', url: 'https://travel.state.gov/content/travel/en/News/visas-news/realignment-of-us-visa-services-in-africa-to-regional-hubs.html', checkedOn: CHECKED },
      { title: 'U.S. Department of State: Global visa wait times', url: 'https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/global-visa-wait-times.html', checkedOn: CHECKED },
    ],
    locations: ['Johannesburg', 'Cape Town'],
  },
  // ── United Kingdom ──────────────────────────────────────────────────────
  {
    id: 'gb_passport_urgent', country: 'GB', category: 'id_documents', demand: 'high',
    name: 'British passport urgently (1 week Fast Track or 1 day Premium)',
    authority: 'HM Passport Office',
    modes: ['assisted'], bookWith: 'you',
    summary: 'For renewals, replacements and some changes, HM Passport Office offers two urgent services with an appointment at a passport office. Appointments are booked on GOV.UK as part of your own application.',
    officialFee: 'Set in law and paid to HM Passport Office when you apply. GOV.UK lists the current fees.',
    officialUrl: 'https://www.gov.uk/get-a-passport-urgently',
    weDo: ['Check with you which urgent service your application qualifies for', 'Find the earliest appointment together with you at a passport office you can reach', 'Check your documents and photo before the appointment'],
    youDo: ['Apply and pay on GOV.UK in your own name', 'Attend the appointment in person'],
    documents: ['Your current or old passport', 'Digital photo or photos meeting the rules', 'Supporting documents for name or detail changes'],
    notes: ['The 1 day Premium service is only for adult renewals; first adult passports normally cannot use Fast Track.', 'Book only through GOV.UK. HM Passport Office does not sell appointments through third parties.'],
    sources: [{ title: 'GOV.UK: Get a passport urgently', url: 'https://www.gov.uk/get-a-passport-urgently', checkedOn: CHECKED }],
    locations: [],
  },
  {
    id: 'gb_driving_test', country: 'GB', category: 'transport', demand: 'high',
    name: 'Practical car driving test (DVSA)',
    authority: 'Driver and Vehicle Standards Agency (DVSA)',
    modes: ['guide'],
    summary: 'Car driving tests in England, Scotland and Wales are booked on GOV.UK. Since 12 May 2026 only the learner may book or change their own test, and it is against the law to do it for someone else, so we explain the steps and you book yourself.',
    officialFee: 'Paid to DVSA when you book.',
    officialUrl: 'https://www.gov.uk/book-driving-test',
    weDo: ['Explain the booking rules and the checks to make before you book', 'Point you to the official booking service only'],
    youDo: ['Book, change or cancel your test yourself on GOV.UK'],
    documents: ['Your provisional driving licence', 'Your theory test pass certificate number'],
    notes: ['You can change a booked test only twice (since 31 March 2026) and, since 9 June 2026, move it only to nearby centres.', 'Never buy a test from a reseller; third-party booking is now illegal.'],
    sources: [{ title: 'GOV.UK: Changes to driving test booking rules in 2026', url: 'https://www.gov.uk/guidance/changes-to-driving-test-booking-rules-in-2026', checkedOn: CHECKED }],
    locations: [],
  },
  {
    id: 'gb_ukvcas', country: 'GB', category: 'residence', demand: 'high',
    name: 'Biometrics for a UK visa, settlement or citizenship application made in the UK (UKVCAS)',
    authority: 'UK Visas and Immigration, through TLScontact',
    modes: ['guide'],
    summary: 'Most in-country applications need a biometrics appointment with UK Visa and Citizenship Application Services, booked after you apply on GOV.UK. Free appointments exist but go quickly; paid tiers buy a sooner slot, not a faster decision. Some applicants can use the UK Immigration: ID Check app instead.',
    officialFee: 'Application fees are paid to the Home Office. Standard appointments are free; optional paid appointments cost extra.',
    officialUrl: 'https://www.gov.uk/government/organisations/uk-visas-and-immigration',
    weDo: ['Explain how the appointment step works and when the ID Check app may replace it', 'Remind you of your appointment and what to bring'],
    youDo: ['Make the application and book the appointment yourself, or with a regulated immigration adviser'],
    documents: ['The documents listed in your own application'],
    notes: [UK_ADVICE],
    sources: [
      { title: 'GOV.UK: UK Visas and Immigration', url: 'https://www.gov.uk/government/organisations/uk-visas-and-immigration', checkedOn: CHECKED },
      { title: 'GOV.UK: Risks of unregulated immigration advice', url: 'https://gov.uk/government/publications/risks-of-receiving-immigration-advice-from-an-unregulated-person/risks-of-unregulated-immigration-advice', checkedOn: CHECKED },
    ],
    locations: [],
  },
  {
    id: 'gb_life_in_uk_test', country: 'GB', category: 'residence', demand: 'low',
    name: 'Life in the UK Test',
    authority: 'Home Office',
    modes: ['guide'],
    summary: 'Needed for settlement or British citizenship. Booked only through the official GOV.UK service, at least 3 days ahead, at one of over 30 test centres.',
    officialFee: 'Paid by card when you book on GOV.UK.',
    officialUrl: 'https://www.gov.uk/life-in-the-uk-test',
    weDo: ['Explain which ID you can book with and what to bring', 'Point you to the official handbook and practice material'],
    youDo: ['Book and pay yourself on GOV.UK with your own email and ID'],
    documents: ['The ID you used to book', 'Proof of your postcode if asked'],
    notes: ['Your name and details must match your ID exactly, or you can be turned away and lose the fee.'],
    sources: [{ title: 'GOV.UK: Life in the UK Test', url: 'https://www.gov.uk/life-in-the-uk-test', checkedOn: CHECKED }],
    locations: [],
  },
  {
    id: 'gb_za_passport', country: 'GB', category: 'id_documents', demand: 'medium',
    name: 'South African passport in the UK (VFS Global)',
    authority: 'Department of Home Affairs, through VFS Global and the South African High Commission',
    modes: ['assisted'],
    summary: 'South Africans in the UK who already have a 13-digit ID book or Smart ID card apply for adult passports, and child passports where the birth is registered, through VFS Global in London, Manchester or Edinburgh.',
    officialFee: 'Home Affairs and VFS fees, paid as VFS instructs.',
    officialUrl: 'https://visa.vfsglobal.com/ppt/en/zaf/apply-passport',
    weDo: ['Book your VFS appointment at the centre you prefer', 'Check your forms and documents against the High Commission\'s list', 'Track the passport until it is ready'],
    youDo: ['Attend the appointment in person', 'Pay the official fees'],
    documents: ['Your South African ID book or Smart ID card', 'Your current or old South African passport', 'For a child: the unabridged birth certificate'],
    notes: ['South Africans, including dual citizens, must use a South African passport to enter and leave South Africa.', 'First IDs, birth registration and ID book replacement are booked with the High Commission instead; Smart ID cards are only issued in South Africa.'],
    sources: [
      { title: 'SA High Commission London: Home Affairs', url: 'https://dirco.gov.za/uk/home-affairs/', checkedOn: CHECKED },
      { title: 'SA High Commission London: Civic services', url: 'https://dirco.gov.za/uk/civic-services/', checkedOn: CHECKED },
    ],
    locations: ['London', 'Manchester', 'Edinburgh'],
  },
  {
    id: 'gb_za_civic', country: 'GB', category: 'id_documents', demand: 'medium',
    name: 'South African birth registration, first ID or ID book replacement (London)',
    authority: 'South African High Commission, Home Affairs section',
    modes: ['assisted'],
    summary: 'The Home Affairs section of the High Commission in London takes these by appointment through its bookings calendar: notice of birth with a first passport, a first ID and first adult passport, and ID book replacement.',
    officialFee: 'Paid to the High Commission as its instructions say, with printed proof of payment.',
    officialUrl: 'https://dirco.gov.za/uk/home-affairs/',
    weDo: ['Book one appointment covering the combined services (for example birth registration and first passport)', 'Prepare the two sets of forms and documents with you', 'Track the application, which can take months'],
    youDo: ['Attend in person with the originals', 'Pay the official fees and bring proof of payment'],
    documents: ['The forms for the service', 'Original supporting documents and copies', 'Printed proof of payment'],
    notes: ['If you cannot attend, cancel in time so the slot goes to someone else.', 'Smart ID cards are only issued and replaced in South Africa.'],
    sources: [
      { title: 'SA High Commission London: Home Affairs', url: 'https://dirco.gov.za/uk/home-affairs/', checkedOn: CHECKED },
      { title: 'SA High Commission London: Civic services', url: 'https://dirco.gov.za/uk/civic-services/', checkedOn: CHECKED },
    ],
    locations: ['London'],
  },
];

const byId = id => SERVICES.find(s => s.id === id) || null;

const shownIn = (s, country) => s.country === country || (s.alsoIn || []).includes(country);

function publicServices(country) {
  return SERVICES.filter(s => !country || shownIn(s, country));
}

module.exports = { COUNTRIES, CATEGORIES, SERVICES, byId, publicServices, shownIn, CHECKED };
