/**
 * Badminton Management System 2.0 - trainer claims core (Trainer-Abrechnung)
 *
 * Pure functions without any access to Google services, the clock or the network. They turn sessions,
 * trainer sign-ups, adjustments and manual activities into the lines and sums of a quarterly claim on
 * the club forms (version 2026.1). Concept: docs/TRAINER-ABRECHNUNG-KONZEPT.md.
 *
 * Copies that must stay byte-identical (checked by scripts/check-repo.mjs and
 * tests/trainer-claims.test.mjs): apps-script/Trainerabrechnung.gs, src/BMS2_Trainerabrechnung.js.
 */

// Values of the club for a calendar year. The backend may override them from TRAINER_CLAIM_TEMPLATES.
const BMS_TRAINER_CLAIM_DEFAULTS = Object.freeze({
  UNLICENSED: Object.freeze({ rateCents: 700, quarterCapCents: 60000 }),
  LICENSED: Object.freeze({ rateCents: 1500, quarterCapCents: 82500 }),
  taxFreeMaxCents: 330000,
  stepMinutes: 15,
  maxMinutes: 24 * 60
});

const BMS_TRAINER_CLAIM_KINDS = Object.freeze(['TRAINING', 'HOME_MATCH', 'AWAY_MATCH', 'OTHER']);

const BMS_TRAINER_CLAIM_KIND_LABELS = Object.freeze({
  TRAINING: 'Training',
  HOME_MATCH: 'Heimspiel',
  AWAY_MATCH: 'Auswärtsspiel',
  OTHER: 'Sonstiges'
});

// Which kinds go on which form. Licensed trainers hand in training apart from everything else.
const BMS_TRAINER_CLAIM_FORMS = Object.freeze({
  UNLICENSED: Object.freeze(['TRAINING', 'HOME_MATCH', 'AWAY_MATCH', 'OTHER']),
  LICENSED_TRAINING: Object.freeze(['TRAINING']),
  LICENSED_OTHER: Object.freeze(['HOME_MATCH', 'AWAY_MATCH', 'OTHER'])
});

// --- Calendar, all on local dates in the form YYYY-MM-DD ---

function trainerClaimPad_(number) {
  return (number < 10 ? '0' : '') + number;
}

function trainerClaimIsDate_(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(text || ''))) return false;
  const year = Number(text.substring(0, 4));
  const month = Number(text.substring(5, 7));
  const day = Number(text.substring(8, 10));
  return month >= 1 && month <= 12 && day >= 1 && day <= trainerClaimDaysInMonth_(year, month);
}

function trainerClaimDaysInMonth_(year, month) {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].indexOf(month) >= 0 ? 30 : 31;
}

function trainerClaimQuarter_(year, quarter) {
  const y = Number(year);
  const q = Number(quarter);
  if (!Number.isInteger(y) || y < 2000 || y > 2999) throw new Error('INVALID_YEAR');
  if (!Number.isInteger(q) || q < 1 || q > 4) throw new Error('INVALID_QUARTER');
  const lastMonth = q * 3;
  return {
    year: y,
    quarter: q,
    from: y + '-' + trainerClaimPad_(lastMonth - 2) + '-01',
    to: y + '-' + trainerClaimPad_(lastMonth) + '-' + trainerClaimPad_(trainerClaimDaysInMonth_(y, lastMonth))
  };
}

function trainerClaimQuarterOf_(dateLocal) {
  if (!trainerClaimIsDate_(dateLocal)) throw new Error('INVALID_DATE');
  return { year: Number(dateLocal.substring(0, 4)), quarter: Math.floor((Number(dateLocal.substring(5, 7)) - 1) / 3) + 1 };
}

// The trainer hands in by the 10th of the following month, the department head by the 12th.
function trainerClaimDeadlines_(year, quarter) {
  const range = trainerClaimQuarter_(year, quarter);
  const nextYear = range.quarter === 4 ? range.year + 1 : range.year;
  const nextMonth = range.quarter === 4 ? 1 : range.quarter * 3 + 1;
  const prefix = nextYear + '-' + trainerClaimPad_(nextMonth) + '-';
  return { trainer: prefix + '10', departmentHead: prefix + '12' };
}

// --- Durations ---

function trainerClaimMinutesOfDay_(time) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(time || ''));
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

// Standard duration of a session: end minus start. Null when the times are missing or make no sense.
function trainerClaimSessionMinutes_(startLocal, endLocal) {
  const start = trainerClaimMinutesOfDay_(startLocal);
  const end = trainerClaimMinutesOfDay_(endLocal);
  if (start === null || end === null || end <= start) return null;
  return end - start;
}

// A duration the trainer enters: whole quarter hours, more than zero, at most a day.
function trainerClaimValidMinutes_(value) {
  if (value === '' || value === null || value === undefined) return false;
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes > 0 && minutes <= BMS_TRAINER_CLAIM_DEFAULTS.maxMinutes &&
    minutes % BMS_TRAINER_CLAIM_DEFAULTS.stepMinutes === 0;
}

// 90 -> "1,5", 105 -> "1,75", 120 -> "2"
function trainerClaimHoursText_(minutes) {
  const hundredths = Math.round(minutes * 100 / 60);
  const whole = Math.floor(hundredths / 100);
  const rest = hundredths % 100;
  if (rest === 0) return String(whole);
  return whole + ',' + (rest % 10 === 0 ? String(rest / 10) : trainerClaimPad_(rest));
}

// 48650 -> "486,50"
function trainerClaimEuroText_(cents) {
  const whole = Math.floor(cents / 100);
  return String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + trainerClaimPad_(cents % 100);
}

// --- The lines of a claim ---

function trainerClaimIsTrue_(value) {
  return value === true || String(value).toUpperCase() === 'TRUE';
}

function trainerClaimIsFalse_(value) {
  return value === false || String(value).toUpperCase() === 'FALSE';
}

function trainerClaimTrainingLabel_(session) {
  const group = String(session.group_name || '').trim();
  return group ? 'Training ' + group : 'Training';
}

/**
 * All lines of one trainer in one quarter.
 *
 * input.playerId     the trainer (always taken from the login, never from the request)
 * input.year, input.quarter
 * input.today        local date; sessions count once they lie before today, activities up to today
 * input.sessions     SESSIONS rows
 * input.signups      TRAINER_SIGNUPS rows (youth sessions)
 * input.adjustments  TRAINER_SESSION_ADJUSTMENTS rows (not led, changed duration)
 * input.activities   TRAINER_ACTIVITIES rows (manual entries)
 */
function trainerClaimItems_(input) {
  const range = trainerClaimQuarter_(input.year, input.quarter);
  const playerId = String(input.playerId || '');
  if (!playerId) throw new Error('INVALID_PLAYER');
  if (!trainerClaimIsDate_(input.today)) throw new Error('INVALID_DATE');
  const inQuarter = date => trainerClaimIsDate_(date) && date >= range.from && date <= range.to;

  const sessions = new Map((input.sessions || []).map(s => [String(s.session_id), s]));
  const adjustments = new Map((input.adjustments || [])
    .filter(a => String(a.player_id) === playerId)
    .map(a => [String(a.session_id), a]));

  // One entry per session, whether it came from a youth sign-up or from the trainer of the session
  const led = new Map();
  (input.signups || []).forEach(signup => {
    if (String(signup.player_id) !== playerId || signup.status !== 'ACTIVE') return;
    const id = String(signup.session_id);
    // The session knows a changed time. Without it the row itself still says when the training was.
    const when = sessions.get(id) || signup;
    if (!led.has(id)) led.set(id, { source: 'YOUTH_SIGNUP', session: when });
  });
  (input.sessions || []).forEach(session => {
    const id = String(session.session_id);
    if (String(session.trainer_player_id || '') !== playerId) return;
    if ((session.audience || 'ADULT') === 'YOUTH') return; // youth sessions count by sign-up only
    if (!led.has(id)) led.set(id, { source: 'SESSION_TRAINER', session: session });
  });

  const items = [];
  led.forEach((entry, sessionId) => {
    const session = entry.session;
    if (session.status === 'CANCELED') return;
    if (!inQuarter(session.date_local) || session.date_local >= input.today) return;
    const adjustment = adjustments.get(sessionId);
    if (adjustment && trainerClaimIsFalse_(adjustment.included)) return;
    const standard = trainerClaimSessionMinutes_(session.start_local, session.end_local);
    const adjusted = adjustment && trainerClaimValidMinutes_(adjustment.minutes) ? Number(adjustment.minutes) : null;
    const minutes = adjusted !== null ? adjusted : standard;
    if (minutes === null) return; // without times there is nothing to claim; the overview shows it as a problem
    items.push({
      source: entry.source,
      refId: sessionId,
      kind: 'TRAINING',
      dateLocal: session.date_local,
      startLocal: session.start_local || '',
      minutes: minutes,
      standardMinutes: standard,
      adjusted: adjusted !== null && adjusted !== standard,
      reason: adjustment && adjusted !== null ? String(adjustment.reason || '') : '',
      label: trainerClaimTrainingLabel_(session)
    });
  });

  (input.activities || []).forEach(activity => {
    if (String(activity.player_id) !== playerId || activity.status !== 'ACTIVE') return;
    if (!inQuarter(activity.date_local) || activity.date_local > input.today) return;
    if (BMS_TRAINER_CLAIM_KINDS.indexOf(activity.kind) < 0 || !trainerClaimValidMinutes_(activity.minutes)) return;
    const note = String(activity.note || '').trim();
    if (activity.kind === 'OTHER' && !note) return;
    items.push({
      source: 'ACTIVITY',
      refId: String(activity.activity_id),
      kind: activity.kind,
      dateLocal: activity.date_local,
      startLocal: '',
      minutes: Number(activity.minutes),
      standardMinutes: null,
      adjusted: false,
      reason: '',
      label: note || BMS_TRAINER_CLAIM_KIND_LABELS[activity.kind]
    });
  });

  return items.sort((a, b) => a.dateLocal.localeCompare(b.dateLocal) ||
    a.startLocal.localeCompare(b.startLocal) || a.refId.localeCompare(b.refId));
}

// --- Sums on page 1 ---

// "zu je" on the form: one duration, or a range such as "1-3" as on the paper forms
function trainerClaimPerUnitText_(minutesList) {
  if (minutesList.length === 0) return '';
  const low = Math.min.apply(null, minutesList);
  const high = Math.max.apply(null, minutesList);
  return low === high ? trainerClaimHoursText_(low) : trainerClaimHoursText_(low) + '-' + trainerClaimHoursText_(high);
}

function trainerClaimLine_(kind, items) {
  const minutes = items.map(item => item.minutes);
  const total = minutes.reduce((sum, m) => sum + m, 0);
  return {
    kind: kind,
    label: BMS_TRAINER_CLAIM_KIND_LABELS[kind],
    count: items.length,
    perUnit: trainerClaimPerUnitText_(minutes),
    minutes: total,
    hours: items.length ? trainerClaimHoursText_(total) : ''
  };
}

// The licensed training form has two training lines: two different durations get a line each,
// more than two share one line with a range.
function trainerClaimTrainingLines_(items) {
  const durations = Array.from(new Set(items.map(item => item.minutes))).sort((a, b) => a - b);
  if (durations.length !== 2) return [trainerClaimLine_('TRAINING', items)];
  return durations.map(d => trainerClaimLine_('TRAINING', items.filter(item => item.minutes === d)));
}

function trainerClaimFormsFor_(license) {
  if (license === 'LICENSED') return ['LICENSED_TRAINING', 'LICENSED_OTHER'];
  if (license === 'NONE' || license === '' || license === undefined || license === null) return ['UNLICENSED'];
  throw new Error('INVALID_LICENSE');
}

/**
 * Splits the lines onto the forms of the trainer and computes hours and amounts.
 *
 * license      'NONE' or 'LICENSED'
 * values       optional overrides of BMS_TRAINER_CLAIM_DEFAULTS for the year
 *
 * The quarterly cap limits the amount, the hours stay complete. For licensed trainers the cap is
 * shared by both forms, training first. Waiver and tax exemption are fixed by the club and always set.
 */
function trainerClaimForms_(items, license, values) {
  const formNames = trainerClaimFormsFor_(license);
  const group = license === 'LICENSED' ? 'LICENSED' : 'UNLICENSED';
  const settings = Object.assign({}, BMS_TRAINER_CLAIM_DEFAULTS[group], values && values[group] ? values[group] : {});
  const taxFreeMaxCents = values && values.taxFreeMaxCents !== undefined ? values.taxFreeMaxCents : BMS_TRAINER_CLAIM_DEFAULTS.taxFreeMaxCents;
  let capLeft = settings.quarterCapCents;

  return formNames.map(form => {
    const kinds = BMS_TRAINER_CLAIM_FORMS[form];
    const own = items.filter(item => kinds.indexOf(item.kind) >= 0);
    const lines = [];
    kinds.forEach(kind => {
      const ofKind = own.filter(item => item.kind === kind);
      if (kind === 'TRAINING' && form === 'LICENSED_TRAINING') trainerClaimTrainingLines_(ofKind).forEach(line => lines.push(line));
      else lines.push(trainerClaimLine_(kind, ofKind));
    });
    const totalMinutes = own.reduce((sum, item) => sum + item.minutes, 0);
    const fullCents = Math.round(totalMinutes * settings.rateCents / 60);
    const amountCents = Math.min(fullCents, capLeft);
    capLeft -= amountCents;
    return {
      form: form,
      items: own,
      lines: lines,
      totalMinutes: totalMinutes,
      totalHours: trainerClaimHoursText_(totalMinutes),
      rateCents: settings.rateCents,
      rateText: trainerClaimEuroText_(settings.rateCents),
      fullCents: fullCents,
      amountCents: amountCents,
      amountText: trainerClaimEuroText_(amountCents),
      capped: amountCents < fullCents,
      waiver: true,
      taxExemption: { mode: 'FULL', maxCents: taxFreeMaxCents, maxText: trainerClaimEuroText_(taxFreeMaxCents) }
    };
  }).filter(claim => claim.items.length > 0 || formNames.length === 1);
}

// Stable text over everything that ends up on a claim. The backend hashes it; a signature is bound to it.
function trainerClaimSnapshotText_(claim, header) {
  const ordered = value => {
    if (Array.isArray(value)) return value.map(ordered);
    if (value && typeof value === 'object') {
      const out = {};
      Object.keys(value).sort().forEach(key => { out[key] = ordered(value[key]); });
      return out;
    }
    return value;
  };
  return JSON.stringify(ordered({ header: header || {}, claim: claim }));
}

function trainerClaimId_(year, quarter, playerId, form) {
  const range = trainerClaimQuarter_(year, quarter);
  if (!playerId) throw new Error('INVALID_PLAYER');
  if (!BMS_TRAINER_CLAIM_FORMS[form]) throw new Error('INVALID_FORM');
  return 'CLAIM:' + range.year + '-Q' + range.quarter + ':' + playerId + ':' + form;
}

// --- Bank account ---

// Accepts spaces and lower case, checks the length per country and the mod-97 check digits.
function trainerClaimNormalizeIban_(text) {
  const iban = String(text || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return { ok: false, error: 'IBAN_FORMAT' };
  const lengths = { DE: 22, AT: 20, NL: 18, BE: 16, CH: 21, LU: 20, FR: 27, DK: 18, PL: 28 };
  const expected = lengths[iban.substring(0, 2)];
  if (expected && iban.length !== expected) return { ok: false, error: 'IBAN_LENGTH' };
  const rearranged = iban.substring(4) + iban.substring(0, 4);
  let rest = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i);
    const digits = code >= 65 ? String(code - 55) : rearranged.charAt(i);
    for (let j = 0; j < digits.length; j++) rest = (rest * 10 + Number(digits.charAt(j))) % 97;
  }
  if (rest !== 1) return { ok: false, error: 'IBAN_CHECKSUM' };
  return { ok: true, iban: iban };
}

// Only the last four characters ever go back to the app.
function trainerClaimMaskIban_(iban) {
  const clean = String(iban || '').replace(/\s+/g, '');
  return clean ? '*** ' + clean.slice(-4) : '';
}

// --- The claim as a document (step 4): page 1 like the club form, detail pages, protocol page ---

const BMS_TRAINER_CLAIM_DOC = Object.freeze({
  VERSION: '2026.1',
  ROWS_PER_PAGE: 54,
  CLUB: 'SV Union Lohne 1920 e. V.',
  DEPARTMENT: 'Badminton',
  TITLES: Object.freeze({
    UNLICENSED: 'Abrechnung Aufwandsentschädigung – Übungsleiter ohne Lizenz – Zeitaufwand',
    LICENSED_TRAINING: 'Abrechnung – Übungsleiter mit Lizenz – Zeitaufwand für Übungsstunden',
    LICENSED_OTHER: 'Abrechnung – Übungsleiter mit Lizenz – Zeitaufwand außer Übungsstunden'
  }),
  REASON_HEADS: Object.freeze({
    UNLICENSED: 'Grund der Tätigkeit (z. B. Training, Heimspiel, Auswärtsspiel)',
    LICENSED_TRAINING: 'Art der Übungsstunde / der Trainingseinheit',
    LICENSED_OTHER: 'Grund der Tätigkeit (z. B. Heimspiel, Auswärtsspiel, Planung)'
  }),
  LINE_TEXTS: Object.freeze({
    TRAINING: 'Trainings-, Übungseinheiten',
    HOME_MATCH: 'Heimspiel(e)',
    AWAY_MATCH: 'Auswärtsspiel(e)',
    OTHER: 'Sonstiges'
  })
});

function trainerClaimEsc_(value) {
  return String(value === undefined || value === null ? '' : value).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function trainerClaimGermanDate_(dateLocal) {
  const parts = String(dateLocal || '').split('-');
  return parts.length === 3 ? parts[2] + '.' + parts[1] + '.' + parts[0] : '';
}

// Only a PNG data URL ever goes into an <img>; anything else shows as an empty field
function trainerClaimSignatureImage_(image) {
  return /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(String(image || '')) ? image : '';
}

/**
 * The parts of a claim that the signatures cover: form, lines, sums and every item, plus the header with
 * name, address and bank account. The backend hashes trainerClaimSnapshotText_ of exactly this.
 */
function trainerClaimSnapshot_(claimId, range, form, header) {
  return {
    claim: {
      claimId: claimId,
      from: range.from,
      to: range.to,
      form: form.form,
      lines: form.lines,
      totalMinutes: form.totalMinutes,
      rateCents: form.rateCents,
      fullCents: form.fullCents,
      amountCents: form.amountCents,
      capped: form.capped,
      taxFreeMaxCents: form.taxExemption ? form.taxExemption.maxCents : BMS_TRAINER_CLAIM_DEFAULTS.taxFreeMaxCents,
      items: form.items.map(item => ({
        source: item.source, refId: item.refId, kind: item.kind, dateLocal: item.dateLocal, minutes: item.minutes, label: item.label
      }))
    },
    header: {
      name: header.name || '', street: header.street || '', postalCode: header.postalCode || '', city: header.city || '',
      iban: header.iban || '', bic: header.bic || '', group: header.group || ''
    }
  };
}

function trainerClaimSignatureBox_(signature, caption) {
  const s = signature || {};
  const image = trainerClaimSignatureImage_(s.image);
  return '<div class="sig"><div class="sig-line">' +
    (s.place ? trainerClaimEsc_(s.place) + ', ' + trainerClaimEsc_(trainerClaimGermanDate_(s.dateLocal)) : '&nbsp;') +
    (image ? '<img src="' + image + '" alt="Unterschrift">' : '') +
    '</div><div class="sig-caption">' + trainerClaimEsc_(caption) + '</div></div>';
}

/**
 * HTML of one claim, ready for the PDF (Apps Script converts HTML to PDF) and for the preview in the app.
 *
 * snapshot     result of trainerClaimSnapshot_ (the header may carry a masked IBAN for the preview)
 * signatures   { TRAINER: {...}, DEPARTMENT_HEAD: {...} }, each { name, place, dateLocal, timeLocal, image, account }
 * options      { preview: true } prints "Vorschau" across the page, { hash } the state that was signed
 */
function trainerClaimDocumentHtml_(snapshot, signatures, options) {
  const claim = snapshot.claim;
  const h = snapshot.header;
  const opts = options || {};
  const sig = signatures || {};
  const year = claim.from.substring(0, 4);
  const e = trainerClaimEsc_;
  const footer = '<div class="foot">Version ' + BMS_TRAINER_CLAIM_DOC.VERSION + ' · ' + e(claim.claimId) + '</div>';
  const mark = opts.preview ? '<div class="mark">Vorschau</div>' : '';

  const lines = claim.lines.map(line =>
    '<tr><td class="n">' + (line.count || '') + '</td><td>' + e(BMS_TRAINER_CLAIM_DOC.LINE_TEXTS[line.kind] || line.label) + '</td>' +
    '<td class="n">' + (line.count ? 'zu je ' + e(line.perUnit) : '') + '</td><td class="n">' + (line.count ? e(line.hours) : '') + '</td></tr>').join('');
  const total = trainerClaimHoursText_(claim.totalMinutes);
  const rate = trainerClaimEuroText_(claim.rateCents);
  const amount = trainerClaimEuroText_(claim.amountCents);
  const capNote = claim.capped
    ? '<p class="small">Berechnet ' + trainerClaimEuroText_(claim.fullCents) + ' €, ausgezahlt wird höchstens die Quartalsgrenze.</p>' : '';
  const trainerCaption = claim.form === 'LICENSED_TRAINING' ? 'Ort, Datum, Unterschrift (Übungsleiter)' : 'Ort, Datum, Unterschrift (Trainer / Betreuer)';

  const page1 = '<section class="page">' + mark +
    '<p class="to">An<br>' + e(BMS_TRAINER_CLAIM_DOC.CLUB) + '<br>Abteilungsleitung ' + e(BMS_TRAINER_CLAIM_DOC.DEPARTMENT) + '</p>' +
    '<h1>' + e(BMS_TRAINER_CLAIM_DOC.TITLES[claim.form]) + '</h1>' +
    '<table class="head">' +
    '<tr><th>Name, Vorname</th><td>' + e(h.name) + '</td></tr>' +
    '<tr><th>Straße, Hausnummer</th><td>' + e(h.street) + '</td></tr>' +
    '<tr><th>PLZ, Wohnort</th><td>' + e((h.postalCode + ' ' + h.city).trim()) + '</td></tr>' +
    '<tr><th>IBAN</th><td>' + e(h.iban) + '</td></tr>' +
    '<tr><th>BIC</th><td>' + e(h.bic) + '</td></tr>' +
    '<tr><th>Mannschaft / Gruppe</th><td>' + e(h.group) + '</td></tr></table>' +
    '<p>Für die Zeit vom <b>' + e(trainerClaimGermanDate_(claim.from)) + '</b> bis <b>' + e(trainerClaimGermanDate_(claim.to)) + '</b> beantrage ich die Entschädigung für folgenden Zeitaufwand:</p>' +
    '<table class="lines"><tr><th>Anzahl</th><th>für</th><th>Stunden</th><th>= Stunden</th></tr>' + lines +
    '<tr class="sum"><td></td><td>Gesamt</td><td></td><td class="n">' + e(total) + '</td></tr></table>' +
    '<p>Gesamtzeitaufwand <b>' + e(total) + '</b> Stunden zu je <b>' + e(rate) + ' €</b> = <b>' + e(amount) + ' €</b></p>' + capNote +
    '<p class="box">☒ Ich verzichte ausdrücklich auf den Anspruch auf Vergütung bzw. des Aufwandsersatzes.</p>' +
    '<p class="box">☒ Ich nehme die Steuerbefreiung nach § 3 Nr. 26 EStG für das Kalenderjahr ' + e(year) +
    ' für diese Tätigkeit in der gesamten Höhe von ' + e(trainerClaimEuroText_(claim.taxFreeMaxCents)) + ' € in Anspruch.</p>' +
    '<div class="sigs">' + trainerClaimSignatureBox_(sig.TRAINER, trainerCaption) +
    trainerClaimSignatureBox_(sig.DEPARTMENT_HEAD, 'Sachlich richtig: Ort, Datum, Unterschrift (Abteilungsleiter)') + '</div>' +
    footer + '</section>';

  const pages = [];
  const items = claim.items;
  for (let start = 0; start === 0 || start < items.length; start += BMS_TRAINER_CLAIM_DOC.ROWS_PER_PAGE) {
    const rows = items.slice(start, start + BMS_TRAINER_CLAIM_DOC.ROWS_PER_PAGE).map(item =>
      '<tr><td>' + e(trainerClaimGermanDate_(item.dateLocal)) + '</td><td class="n">' + e(trainerClaimHoursText_(item.minutes)) +
      '</td><td>' + e(item.label) + '</td></tr>').join('');
    pages.push('<section class="page">' + mark + '<h2>Details Zeitaufwand' + (start ? ' (Fortsetzung)' : '') + '</h2>' +
      '<p class="small">' + e(h.name) + ' · ' + e(trainerClaimGermanDate_(claim.from)) + ' bis ' + e(trainerClaimGermanDate_(claim.to)) + '</p>' +
      '<table class="items"><tr><th>Datum</th><th>Dauer in h</th><th>' + e(BMS_TRAINER_CLAIM_DOC.REASON_HEADS[claim.form]) + '</th></tr>' +
      (rows || '<tr><td colspan="3">keine Einträge</td></tr>') + '</table>' + footer + '</section>');
  }

  // Who signed when, and which state. No address, no bank account.
  const protocolEntry = (label, s) => s
    ? '<p><b>' + e(label) + ':</b> ' + e(s.name) + ', ' + e(s.account) + ', am ' + e(trainerClaimGermanDate_(s.dateLocal)) +
      ' um ' + e(s.timeLocal) + ' Uhr in ' + e(s.place) + '</p>'
    : '<p><b>' + e(label) + ':</b> noch nicht unterschrieben</p>';
  const protocol = '<section class="page">' + mark + '<h2>Protokoll der elektronischen Unterschriften</h2>' +
    '<p>Dieser Beleg wurde in der BadApp der Badmintonabteilung elektronisch unterschrieben. Jede Unterschrift ist eine eigene ' +
    'Handlung der angemeldeten Person und gilt für genau den unten genannten Belegstand.</p>' +
    protocolEntry('Trainer / Übungsleiter', sig.TRAINER) +
    protocolEntry('Abteilungsleiter (sachlich richtig)', sig.DEPARTMENT_HEAD) +
    '<p><b>Belegstand (SHA-256):</b> <span class="hash">' + e(opts.hash || '–') + '</span></p>' +
    '<p><b>Beleg:</b> ' + e(claim.claimId) + '</p>' + footer + '</section>';

  const style = '<style>@page{size:A4;margin:16mm}body{font-family:Arial,Helvetica,sans-serif;font-size:10.5pt;color:#111}' +
    '.page{position:relative;page-break-after:always}.page:last-child{page-break-after:auto}h1{font-size:14pt;margin:14px 0}' +
    'h2{font-size:12pt}.to{font-size:9.5pt}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #999;padding:3px 6px;text-align:left}' +
    '.head th{width:38%;background:#f3f3f3}.n{text-align:right}.sum td{font-weight:bold}.small{font-size:9pt;color:#444}' +
    '.box{margin:6px 0}.sigs{display:flex;gap:16px;margin-top:24px}.sig{flex:1}.sig-line{min-height:60px;border-bottom:1px solid #111}' +
    '.sig-line img{display:block;max-height:52px;max-width:100%}.sig-caption{font-size:8.5pt;margin-top:3px}' +
    '.items td,.items th{padding:2px 6px;font-size:9.5pt}.foot{margin-top:14px;font-size:8pt;color:#666}' +
    '.mark{position:absolute;top:40%;left:15%;font-size:64pt;color:rgba(225,3,31,.15);transform:rotate(-25deg)}.hash{font-family:monospace;word-break:break-all}' +
    // Only on a narrow screen (preview in the app); the PDF stays A4
    '@media screen and (max-width:560px){body{font-size:9pt;margin:6px}h1{font-size:11.5pt}th,td{padding:2px 3px}.sigs{display:block}' +
    '.sig{margin-bottom:14px}.mark{font-size:40pt}.page{border-bottom:2px dashed #ccc;padding-bottom:12px;margin-bottom:12px}}</style>';
  return '<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + e(BMS_TRAINER_CLAIM_DOC.TITLES[claim.form]) + '</title>' +
    style + '</head><body>' + page1 + pages.join('') + protocol + '</body></html>';
}

// --- The final PDF from the club's own form (Google-Sheets copy of the Excel files, version 2026.1) ---

// Cells of the club forms, read from the Excel files 2026.1. Page 1 is "Seite 1", the items go on "Seite 2"
// (rows 4 to 56). Every value goes in as text, so formulas of the template (some of them wrong, such as
// "=I27*6") never decide a sum. Signature images sit above the line of "Ort, Datum, Unterschrift".
const BMS_TRAINER_CLAIM_SHEET = Object.freeze({
  PAGE1: 'Seite 1',
  PAGE2: 'Seite 2',
  FIRST_ROW: 4,
  ROWS_PER_PAGE: 53,
  COLUMNS: Object.freeze({ count: 'C', perUnit: 'J', hours: 'P' }),
  HEADER: Object.freeze({ department: 'A5', name: 'O3', street: 'O5', city: 'O7', iban: 'O9', bic: 'O11', group: 'O13', from: 'E18', to: 'G18' }),
  // Signatures stand behind "place, date" on the line and may overlap the date a little, like signed by hand.
  // Column widths of the three templates (px): A–I 0–272 for the trainer, the head's line ends at 598/604/608.
  // Measured in the test PDFs: "Wietmarschen, 06.12.2026" ends near 158 px (trainer) and 520 px (head).
  // Per signer: anchor column, offset of the left edge, the right edge the image must not pass (both from the
  // anchor column's left edge) and the base width. The bottom sits near the line under the date row (row above
  // 35 px, date row 25 px). Size and position vary a little with the claim's hash, the same for the same claim.
  SIGNATURE: Object.freeze({
    ratio: 3, bottom: 58, scale: Object.freeze([0.85, 1.15]), jitterX: 8, jitterY: 4,
    TRAINER: Object.freeze({ column: 5, offsetX: 53, limit: 175, width: 120 }),
    DEPARTMENT_HEAD: Object.freeze({
      UNLICENSED: Object.freeze({ column: 18, offsetX: 12, limit: 105, width: 90 }),
      LICENSED_TRAINING: Object.freeze({ column: 18, offsetX: 50, limit: 149, width: 90 }),
      LICENSED_OTHER: Object.freeze({ column: 18, offsetX: 12, limit: 115, width: 90 })
    })
  }),
  FORMS: Object.freeze({
    UNLICENSED: Object.freeze({
      rows: Object.freeze({ TRAINING: [21], HOME_MATCH: [22], AWAY_MATCH: [23], OTHER: [24] }),
      sum: 'P25', total: 'I27', rate: '', amount: 'Q27', waiver: 'B30', year: 'S32', fullAmount: 'H34', signatureRow: 39
    }),
    LICENSED_TRAINING: Object.freeze({
      rows: Object.freeze({ TRAINING: [21, 22], OTHER: [23] }),
      sum: 'P24', total: 'I26', rate: 'P26', amount: 'R26', waiver: 'B29', year: 'T31', fullAmount: 'H33', signatureRow: 38
    }),
    LICENSED_OTHER: Object.freeze({
      rows: Object.freeze({ HOME_MATCH: [21], AWAY_MATCH: [22], OTHER: [23] }),
      sum: 'P24', total: 'I26', rate: '', amount: 'Q26', waiver: 'B29', year: 'S31', fullAmount: 'H33', signatureRow: 38
    })
  })
});

// Where one signature goes: three bytes of the hash from position seed pick size, sideways and up-down shift.
// Without a hash the base spot. The image never passes the end of its line.
function trainerClaimSignatureSpot_(spot, hash, seed) {
  const S = BMS_TRAINER_CLAIM_SHEET.SIGNATURE;
  const byte = i => {
    const hex = hash.substring(seed + i * 2, seed + i * 2 + 2);
    return /^[0-9a-f]{2}$/i.test(hex) ? parseInt(hex, 16) / 255 : 0.5;
  };
  const width = Math.round(spot.width * (S.scale[0] + (S.scale[1] - S.scale[0]) * byte(0)));
  const height = Math.round(width / S.ratio);
  const wanted = spot.offsetX + Math.round((byte(1) * 2 - 1) * S.jitterX);
  const offsetX = Math.max(0, Math.min(wanted, spot.limit - width));
  const offsetY = Math.max(0, S.bottom - height + Math.round((byte(2) * 2 - 1) * S.jitterY));
  return { column: spot.column, width: width, height: height, offsetX: offsetX, offsetY: offsetY };
}

// Who signed when, which state, which form. Same facts as the protocol page of the HTML, without address or IBAN.
function trainerClaimProtocolLines_(claim, signatures, hash) {
  const entry = (label, s) => s
    ? label + ': ' + s.name + ', ' + s.account + ', am ' + trainerClaimGermanDate_(s.dateLocal) + ' um ' + s.timeLocal + ' Uhr in ' + s.place
    : label + ': noch nicht unterschrieben';
  const lines = [
    'Protokoll der elektronischen Unterschriften',
    'Dieser Beleg wurde in der BadApp der Badmintonabteilung elektronisch unterschrieben. Jede Unterschrift ist eine eigene ' +
      'Handlung der angemeldeten Person und gilt für genau den unten genannten Belegstand.',
    entry('Trainer / Übungsleiter', signatures.TRAINER),
    entry('Abteilungsleiter (sachlich richtig)', signatures.DEPARTMENT_HEAD),
    'Belegstand (SHA-256): ' + (hash || '–'),
    'Beleg: ' + claim.claimId,
    'Formular: ' + BMS_TRAINER_CLAIM_DOC.TITLES[claim.form] + ', Version ' + BMS_TRAINER_CLAIM_DOC.VERSION
  ];
  if (claim.capped) {
    lines.push('Berechnet ' + trainerClaimEuroText_(claim.fullCents) + ' €. Ausgezahlt wird höchstens die Quartalsgrenze, auf Seite 1 steht der ausgezahlte Betrag.');
  }
  return lines;
}

/**
 * What goes where in the club's form: a plan for the backend, which fills a copy of the Google-Sheets template.
 * Pure, so every cell can be tested without Google.
 *
 * Returns { pages: [{ name, copyOf, cells: [{ a1, value }], images: [{ row, column, image, width, height, offsetX, offsetY }] }],
 *           protocol: [text lines] }
 * A page with copyOf is a copy of "Seite 2" for more than 53 items.
 */
function trainerClaimSheetPlan_(snapshot, signatures, options) {
  const claim = snapshot.claim;
  const h = snapshot.header;
  const sig = signatures || {};
  const layout = BMS_TRAINER_CLAIM_SHEET.FORMS[claim.form];
  if (!layout) throw new Error('INVALID_FORM');
  const S = BMS_TRAINER_CLAIM_SHEET;
  const col = S.COLUMNS;
  const cells = [];
  const put = (a1, value) => cells.push({ a1: a1, value: String(value === undefined || value === null ? '' : value) });

  put(S.HEADER.department, BMS_TRAINER_CLAIM_DOC.DEPARTMENT);
  put(S.HEADER.name, h.name);
  put(S.HEADER.street, h.street);
  put(S.HEADER.city, (h.postalCode + ' ' + h.city).trim());
  put(S.HEADER.iban, h.iban);
  put(S.HEADER.bic, h.bic);
  put(S.HEADER.group, h.group);
  put(S.HEADER.from, trainerClaimGermanDate_(claim.from));
  put(S.HEADER.to, trainerClaimGermanDate_(claim.to));

  // Every line row is written, empty ones too, so no template formula shows a 0 or a wrong product
  Object.keys(layout.rows).forEach(kind => {
    const own = claim.lines.filter(line => line.kind === kind);
    if (own.length > layout.rows[kind].length) throw new Error('TOO_MANY_LINES');
    layout.rows[kind].forEach((row, i) => {
      const line = own[i];
      const used = line && line.count > 0;
      put(col.count + row, used ? line.count : '');
      put(col.perUnit + row, used ? line.perUnit : '');
      put(col.hours + row, used ? line.hours : '');
    });
  });
  const total = trainerClaimHoursText_(claim.totalMinutes);
  put(layout.sum, total);
  put(layout.total, total);
  if (layout.rate) put(layout.rate, trainerClaimEuroText_(claim.rateCents));
  put(layout.amount, trainerClaimEuroText_(claim.amountCents));
  put(layout.waiver, 'x');
  put(layout.year, claim.from.substring(0, 4));
  put(layout.fullAmount, 'x');

  const images = [];
  const hash = String(options && options.hash || '');
  const sign = (s, cell, spot, seed) => {
    if (!s) return;
    put(cell + layout.signatureRow, s.place + ', ' + trainerClaimGermanDate_(s.dateLocal));
    const image = trainerClaimSignatureImage_(s.image);
    if (image) images.push(Object.assign({ row: layout.signatureRow - 1, image: image }, trainerClaimSignatureSpot_(spot, hash, seed)));
  };
  sign(sig.TRAINER, 'A', S.SIGNATURE.TRAINER, 0);
  sign(sig.DEPARTMENT_HEAD, 'O', S.SIGNATURE.DEPARTMENT_HEAD[claim.form], 6);

  // The sentence before the year runs a few pixels into the year field; half a point smaller keeps it whole
  const yearRow = Number(layout.year.replace(/[A-Z]/g, ''));
  const pages = [{ name: S.PAGE1, copyOf: '', cells: cells, images: images, smaller: [{ row: yearRow, points: 0.5 }] }];
  const items = claim.items;
  for (let start = 0, page = 0; start === 0 || start < items.length; start += S.ROWS_PER_PAGE, page++) {
    const detail = [];
    if (page > 0) detail.push({ a1: 'A1', value: 'Details Zeitaufwand (Fortsetzung)' });
    items.slice(start, start + S.ROWS_PER_PAGE).forEach((item, i) => {
      const row = S.FIRST_ROW + i;
      detail.push({ a1: 'A' + row, value: trainerClaimGermanDate_(item.dateLocal) });
      detail.push({ a1: 'B' + row, value: trainerClaimHoursText_(item.minutes) });
      detail.push({ a1: 'C' + row, value: String(item.label || '') });
    });
    pages.push({ name: page === 0 ? S.PAGE2 : S.PAGE2 + ' (' + (page + 1) + ')', copyOf: page === 0 ? '' : S.PAGE2, cells: detail, images: [], smaller: [] });
  }
  return { pages: pages, protocol: trainerClaimProtocolLines_(claim, sig, options && options.hash) };
}
