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
