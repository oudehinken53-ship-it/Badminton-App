/**
 * Badminton Management System 2.0 - scoring core
 *
 * Pure functions without any access to Google services, the clock or the network. The attendance
 * table is the only source of truth, everything here can be recalculated at any time.
 *
 * Copies that must stay byte-identical (checked by tests/scoring.test.mjs):
 * apps-script/Scoring.gs, src/BMS2_Scoring.js, web/scoring.js (demo mode only).
 */

// Monthly goal: among the last `weeks` offered weeks, whoever trained in at least `from` of them gets
// `goal` weeks for the month. A rule row sets its own in badges.monthlyGoal, without the key this counts.
const BMS_MONTHLY_GOAL = Object.freeze({
  weeks: 8,
  steps: Object.freeze([
    Object.freeze({ from: 0, goal: 1 }),
    Object.freeze({ from: 2, goal: 2 }),
    Object.freeze({ from: 4, goal: 3 })
  ])
});

// Rules of 2027 as decided on 12.12.2026 (DECISIONS 38, docs/ERFOLGE-AM-AVATAR.md): seven levels, four
// stars in bronze, silver and gold, a streak with two jokers. A rule row with badges.activeWeeks keeps the
// badges of version 2027-v1, so old rows count as before.
const BMS_SCORING_DEFAULT_RULES = Object.freeze({
  ruleVersion: '2027-v2',
  attendanceFrom: '2027-01-01',
  validFrom: '2027-01-01',
  enabled: true,
  weekPoints: Object.freeze([10, 5]),
  editWindowHours: 72,
  levels: Object.freeze([
    Object.freeze({ level: 1, name: 'Erster Aufschlag', minPoints: 0 }),
    Object.freeze({ level: 2, name: 'Federball-Rookie', minPoints: 30 }),
    Object.freeze({ level: 3, name: 'Hallen-Stammgast', minPoints: 80 }),
    Object.freeze({ level: 4, name: 'Netz-Profi', minPoints: 150 }),
    Object.freeze({ level: 5, name: 'Smash-Master', minPoints: 240 }),
    Object.freeze({ level: 6, name: 'Hallenlegende', minPoints: 350 }),
    Object.freeze({ level: 7, name: 'Union-Legende', minPoints: 480 })
  ]),
  badges: Object.freeze({
    stars: Object.freeze({
      DOUBLE_WEEKS: Object.freeze([5, 10, 20]),
      GUESTS: Object.freeze([1, 3, 6]),
      TOURNAMENTS: Object.freeze([1, 2, 3]),
      HONOR: Object.freeze([1, 3, 5])
    }),
    jokers: 2,
    flameSteps: Object.freeze([3, 5, 8, 12, 16, 24, 32]),
    monthlyGoal: BMS_MONTHLY_GOAL
  })
});

// The rules of version 2027-v1, for tests and for rows written before 12.12.2026
const BMS_SCORING_RULES_2027_V1 = Object.freeze({
  levels: Object.freeze([
    Object.freeze({ level: 1, name: 'Federball-Rookie', minPoints: 0 }),
    Object.freeze({ level: 2, name: 'Erster Aufschlag', minPoints: 10 }),
    Object.freeze({ level: 3, name: 'Hallen-Stammgast', minPoints: 40 }),
    Object.freeze({ level: 4, name: 'Netz-Profi', minPoints: 100 }),
    Object.freeze({ level: 5, name: 'Smash-Master', minPoints: 180 }),
    Object.freeze({ level: 6, name: 'Hallenlegende', minPoints: 300 })
  ]),
  badges: Object.freeze({ activeWeeks: Object.freeze([10, 20, 35]), doubleWeeks: 5 })
});

const BMS_BADGE_TITLES = Object.freeze({
  FIRST_TRAINING: { title: 'Hallendebüt', description: 'Erste Anwesenheit der Saison' },
  ACTIVE_10_WEEKS: { title: 'Stammgast', description: '10 aktive Wochen in einer Saison' },
  ACTIVE_20_WEEKS: { title: 'Dauerbrenner', description: '20 aktive Wochen in einer Saison' },
  ACTIVE_35_WEEKS: { title: 'Jahres-Stammgast', description: '35 aktive Wochen in einer Saison' },
  DOUBLE_5_WEEKS: { title: 'Doppelpack', description: '5 Wochen mit mindestens 2 Trainingstagen' },
  PERSONAL_MONTH_RECORD: { title: 'Rekordjäger', description: 'Eigenen Monatsbestwert übertroffen' }
});

// The four stars in the ring of the avatar, clockwise from the top right
const BMS_STAR_ORDER = Object.freeze(['DOUBLE_WEEKS', 'GUESTS', 'TOURNAMENTS', 'HONOR']);
const BMS_STAR_TIERS = Object.freeze(['BRONZE', 'SILVER', 'GOLD']);
const BMS_STAR_TIER_NAMES = Object.freeze({ BRONZE: 'Bronze', SILVER: 'Silber', GOLD: 'Gold' });
const BMS_STAR_TITLES = Object.freeze({
  DOUBLE_WEEKS: { title: 'Doppelpack', one: 'Woche mit 2 Trainingstagen', many: 'Wochen mit 2 Trainingstagen' },
  GUESTS: { title: 'Gastgeber', one: 'Gast mitgebracht', many: 'Gäste mitgebracht' },
  TOURNAMENTS: { title: 'Turnier', one: 'Turnier gespielt', many: 'Turniere gespielt' },
  HONOR: { title: 'Ehrenstern', one: 'Einsatz für den Verein', many: 'Einsätze für den Verein' }
});

// --- Calendar, all on local dates in the form YYYY-MM-DD ---

function scoringAddDays_(dateLocal, days) {
  const d = new Date(dateLocal + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().substring(0, 10);
}

// The Monday of the ISO week identifies the week, also across a change of year
function scoringWeekStart_(dateLocal) {
  const weekday = new Date(dateLocal + 'T12:00:00Z').getUTCDay() || 7;
  return scoringAddDays_(dateLocal, 1 - weekday);
}

function scoringMonthEnd_(yearMonth) {
  const parts = yearMonth.split('-').map(Number);
  return new Date(Date.UTC(parts[0], parts[1], 0, 12)).toISOString().substring(0, 10);
}

function scoringPreviousMonth_(yearMonth) {
  return scoringAddDays_(yearMonth + '-01', -1).substring(0, 7);
}

// --- Rules ---

// One rule version per season: the newest one that is valid at the end of that season.
function scoringRulesForSeason_(rulesList, seasonYear) {
  const end = String(seasonYear) + '-12-31';
  return rulesList
    .filter(r => r.validFrom <= end)
    .sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] || null;
}

function scoringAscending_(values) {
  return Array.isArray(values) && values.length > 0 &&
    values.every((v, i) => Number.isInteger(v) && v > 0 && (i === 0 || v > values[i - 1]));
}

// Returns what is wrong with levels and badges of a rule row, or '' when they can be used
function scoringRulesProblem_(rules) {
  const levels = rules.levels;
  if (!Array.isArray(levels) || levels.length === 0) return 'levels missing';
  const sorted = levels.slice().sort((a, b) => a.minPoints - b.minPoints);
  if (sorted[0].minPoints !== 0) return 'the first level must start at 0 points';
  if (sorted.some((l, i) => !Number.isFinite(l.minPoints) || !l.name || (i > 0 && l.minPoints === sorted[i - 1].minPoints))) return 'level limits must differ';
  const badges = rules.badges || {};
  if (badges.monthlyGoal !== undefined && !scoringGoalStepsValid_(badges.monthlyGoal)) return 'monthly goal needs weeks and rising steps from 0';
  if (badges.stars) {
    const bad = BMS_STAR_ORDER.filter(code => badges.stars[code] !== undefined &&
      !(scoringAscending_(badges.stars[code]) && badges.stars[code].length === BMS_STAR_TIERS.length));
    if (bad.length) return 'stars need three rising limits: ' + bad.join(', ');
    if (!Number.isInteger(badges.jokers) || badges.jokers < 0) return 'jokers must be a whole number';
    if (!scoringAscending_(badges.flameSteps)) return 'flame steps must rise';
    return '';
  }
  if (!scoringAscending_(badges.activeWeeks) || !Number.isInteger(badges.doubleWeeks) || badges.doubleWeeks < 1) return 'badges missing';
  return '';
}

function scoringGoalStepsValid_(config) {
  const steps = config && config.steps;
  if (!config || !Number.isInteger(config.weeks) || config.weeks < 1 || !Array.isArray(steps) || steps.length === 0) return false;
  if (!steps.every(s => s && Number.isInteger(s.from) && Number.isInteger(s.goal) && s.goal >= 1 && s.from <= config.weeks)) return false;
  return steps[0].from === 0 && steps.every((s, i) => i === 0 || (s.from > steps[i - 1].from && s.goal > steps[i - 1].goal));
}

function scoringEarliestStart_(rulesList) {
  return rulesList.map(r => r.validFrom).sort()[0] || null;
}

// --- Points ---

/**
 * visits: [{ playerId, dateLocal, sessionId }] of sessions that may count, in any order.
 * Returns one event per player and local day, the same day twice counts once. The order within a
 * week is the date of the training and never the moment somebody confirmed it. A season is one
 * calendar year, so a week around New Year starts over with the first point value.
 */
function scoringEvents_(visits, rulesList) {
  const byDay = new Map();
  visits.forEach(v => {
    const rules = scoringRulesForSeason_(rulesList, v.dateLocal.substring(0, 4));
    if (!rules || v.dateLocal < rules.validFrom) return;
    const key = v.playerId + '|' + v.dateLocal;
    if (!byDay.has(key)) byDay.set(key, { playerId: v.playerId, dateLocal: v.dateLocal, rules: rules });
  });

  const seen = new Map();
  return Array.from(byDay.values())
    .sort((a, b) => a.dateLocal.localeCompare(b.dateLocal) || a.playerId.localeCompare(b.playerId))
    .map(day => {
      const seasonYear = day.dateLocal.substring(0, 4);
      const weekStart = scoringWeekStart_(day.dateLocal);
      const weekKey = day.playerId + '|' + seasonYear + '|' + weekStart;
      const ordinal = (seen.get(weekKey) || 0) + 1;
      seen.set(weekKey, ordinal);
      return {
        playerId: day.playerId,
        dateLocal: day.dateLocal,
        seasonYear: seasonYear,
        yearMonth: day.dateLocal.substring(0, 7),
        weekStart: weekStart,
        ordinal: ordinal,
        points: day.rules.weekPoints[ordinal - 1] || 0,
        ruleVersion: day.rules.ruleVersion
      };
    });
}

// One event per training day, including days beyond the weekly points cap.
function scoringTrainingYear_(events, playerId, year, previousVisits) {
  const months = new Map();
  const weeks = new Set();
  let visits = 0;
  let doubleWeeks = 0;
  for (const e of events) {
    if (e.playerId !== playerId || e.seasonYear !== year) continue;
    visits++;
    months.set(e.yearMonth, (months.get(e.yearMonth) || 0) + 1);
    weeks.add(e.weekStart);
    if (e.ordinal === 2) doubleWeeks++;
  }
  const peak = Math.max(0, ...months.values());
  return {
    visits, previousVisits, doubleWeeks, activeWeeks: weeks.size, activeMonths: months.size,
    peak, peakMonths: Array.from(months.keys()).filter(month => months.get(month) === peak)
  };
}

// Personal statistics only. Never infer dates or training hours from old point balances.
function scoringTrainingStats_(events, id, year, history, sessions, offered, today, since, pending) {
  const mine = events.filter(e => e.playerId === id && e.seasonYear <= year && e.dateLocal <= today);
  const dates = mine.filter(e => e.seasonYear === year).map(e => e.dateLocal).sort();
  const days = new Set(dates);
  const years = Object.keys(history).filter(y => y < year && Number.isSafeInteger(history[y]));
  const total = years.reduce((sum, y) => sum + history[y], dates.length);
  const record = Math.max(dates.length, ...years.map(y => history[y]));
  const recordYears = years.filter(y => history[y] === record);
  if (record === dates.length) recordYears.push(year);
  const goals = [];
  for (const y of [...years, year]) {
    const prior = history[Number(y) - 1];
    if (!Number.isSafeInteger(prior)) continue;
    const entries = mine.filter(e => e.seasonYear === y).map(e => e.dateLocal).sort();
    if (y !== year && entries.length !== history[y]) continue;
    if (entries[prior]) goals.push(entries[prior]);
  }
  goals.sort((a, b) => a.slice(5).localeCompare(b.slice(5)) || a.localeCompare(b));

  const weekdays = new Map(), venues = new Map(), intervals = new Map();
  function add(map, key, date) {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(date);
  }
  function favorites(map) {
    const count = Math.max(0, ...Array.from(map.values(), set => set.size));
    return { count, keys: Array.from(map.keys()).filter(k => map.get(k).size === count).sort() };
  }
  function minutes(time) {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time);
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  }
  for (const d of dates) add(weekdays, new Date(d + 'T12:00Z').getUTCDay() || 7, d);
  for (const s of sessions) {
    const d = s.dateLocal;
    if (!days.has(d)) continue;
    if (s.venue) add(venues, s.venue, d);
    const start = minutes(s.startLocal), end = minutes(s.endLocal);
    if (!(end > start)) continue;
    if (!intervals.has(d)) intervals.set(d, []);
    intervals.get(d).push([start, end]);
  }
  let duration = 0;
  for (const ranges of intervals.values()) {
    let last = 0;
    for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
      duration += Math.max(0, end - Math.max(start, last));
      last = Math.max(end, last);
    }
  }

  // Closed calendar weeks only. A month also waits for its last offered week.
  const active = new Set(dates.map(scoringWeekStart_));
  const open = new Set(pending.map(scoringWeekStart_));
  const weeks = new Set(), months = new Map();
  for (const d of offered) {
    if (!d.startsWith(year + '-') || (since && d < since)) continue;
    const w = scoringWeekStart_(d);
    add(months, d.slice(0, 7), w);
    if (scoringAddDays_(w, 6) < today && !open.has(w)) weeks.add(w);
  }
  const perfect = Array.from(months.keys()).filter(m => m < today.slice(0, 7) && (!since || since <= m + '-01') &&
    Array.from(months.get(m)).every(w => weeks.has(w) && active.has(w))).sort();
  const milestones = [50, 100, 250, 500, 750, 1000];
  return { weekdays: favorites(weekdays), venues: favorites(venues), duration, timedDays: intervals.size,
    offeredWeeks: weeks.size, attendedWeeks: Array.from(weeks).filter(w => active.has(w)).length, perfect,
    total, record, recordYears, reached: goals.find(d => d.startsWith(year + '-')) || '', earliest: goals[0] || '',
    milestone: milestones.filter(n => n <= total).pop() || 0, next: milestones.find(n => n > total) || 0 };
}

// --- Standings ---

// Equal values share a rank (1, 1, 3). Names only sort the display, they never decide a rank.
function scoringRankBy_(entries, field) {
  const sorted = entries.slice().sort((a, b) =>
    (b[field] - a[field]) ||
    String(a.lastName || '').localeCompare(String(b.lastName || '')) ||
    String(a.firstName || '').localeCompare(String(b.firstName || ''))
  );
  let rank = 0;
  return sorted.map((entry, index) => {
    if (index === 0 || entry[field] !== sorted[index - 1][field]) rank = index + 1;
    return Object.assign({}, entry, { rank: rank });
  });
}

function scoringSeasonTotals_(events, seasonYear) {
  const totals = new Map();
  events.filter(e => e.seasonYear === String(seasonYear)).forEach(e => {
    const t = totals.get(e.playerId) || { playerId: e.playerId, points: 0, weeks: new Set() };
    t.points += e.points;
    t.weeks.add(e.weekStart);
    totals.set(e.playerId, t);
  });
  return Array.from(totals.values()).map(t => ({ playerId: t.playerId, points: t.points, activeWeeks: t.weeks.size }));
}

function scoringMonthTotals_(events, yearMonth) {
  const totals = new Map();
  events.filter(e => e.yearMonth === yearMonth).forEach(e => {
    totals.set(e.playerId, (totals.get(e.playerId) || 0) + e.points);
  });
  return Array.from(totals.entries()).map(entry => ({ playerId: entry[0], points: entry[1] }));
}

// players: Map of playerId to { firstName, lastName }. Somebody who is not a member cannot appear.
/**
 * The ranking list somebody appears in. A choice by a trainer or admin wins. Without one the birth year
 * decides by the usual age class: U18 is whoever turns at most 17 in that season, so nobody changes list
 * in the middle of a season. Without a birth year the person counts as an adult.
 */
function scoringRankingGroup_(player, seasonYear) {
  if (!player) return 'ADULT';
  if (player.rankingGroup === 'ADULT' || player.rankingGroup === 'YOUTH') return player.rankingGroup;
  const birthYear = Number(player.birthYear);
  if (!birthYear) return 'ADULT';
  return Number(seasonYear) - birthYear < 18 ? 'YOUTH' : 'ADULT';
}

function scoringPlayersOfGroup_(players, group, seasonYear) {
  return new Map(Array.from(players.entries()).filter(entry => scoringRankingGroup_(entry[1], seasonYear) === group));
}

function scoringStandings_(events, players, seasonYear, yearMonth) {
  const withName = entry => {
    const p = players.get(entry.playerId);
    return p ? Object.assign({}, entry, { firstName: p.firstName, lastName: p.lastName }) : null;
  };
  const season = scoringSeasonTotals_(events, seasonYear).map(withName).filter(Boolean);
  const month = yearMonth ? scoringMonthTotals_(events, yearMonth).map(withName).filter(Boolean) : [];
  return {
    annual: scoringRankBy_(season, 'points'),
    consistency: scoringRankBy_(season, 'activeWeeks'),
    // Medals only for real points: a month with nothing but third visits wins nothing
    monthly: scoringRankBy_(month, 'points').map(e => Object.assign(e, { medal: e.points > 0 && e.rank <= 3 ? e.rank : 0 }))
  };
}

function scoringMonthsOfSeason_(events, seasonYear) {
  return Array.from(new Set(events.filter(e => e.seasonYear === String(seasonYear)).map(e => e.yearMonth))).sort();
}

// --- Personal progress ---

function scoringLevel_(points, rules) {
  const levels = rules.levels.slice().sort((a, b) => a.minPoints - b.minPoints);
  let current = levels[0];
  levels.forEach(l => { if (points >= l.minPoints) current = l; });
  const next = levels.find(l => l.minPoints > current.minPoints) || null;
  return {
    level: current.level,
    name: current.name,
    minPoints: current.minPoints,
    nextName: next ? next.name : '',
    nextMinPoints: next ? next.minPoints : null,
    pointsToNext: next ? next.minPoints - points : 0,
    fraction: next ? (points - current.minPoints) / (next.minPoints - current.minPoints) : 1
  };
}

function scoringWeekSummary_(events, playerId, today) {
  const weekStart = scoringWeekStart_(today);
  const seasonYear = today.substring(0, 4);
  const points = events
    .filter(e => e.playerId === playerId && e.seasonYear === seasonYear && e.weekStart === weekStart)
    .reduce((sum, e) => sum + e.points, 0);
  let hint = 'Einmal pro Woche reicht fürs Wochenziel.';
  if (points >= 15) hint = 'Maximale Wochenpunkte erreicht.';
  else if (points >= 10) hint = 'Wochenziel erreicht; ein zweites Training ist freiwillig (+5 Punkte).';
  return { weekStart: weekStart, points: points, maxPoints: 15, hint: hint };
}

// A month is final once nobody can change its last session any more
function scoringMonthIsClosed_(yearMonth, today, editWindowHours) {
  return today > scoringAddDays_(scoringMonthEnd_(yearMonth), Math.ceil(editWindowHours / 24));
}

function scoringPlayerMonths_(playerEvents) {
  const months = new Map();
  playerEvents.forEach(e => months.set(e.yearMonth, (months.get(e.yearMonth) || 0) + e.points));
  return Array.from(months.entries()).map(m => ({ yearMonth: m[0], points: m[1] }))
    .sort((a, b) => a.yearMonth.localeCompare(b.yearMonth));
}

/**
 * Derived on every read, so a correction also corrects the badges and a new calculation cannot
 * create a duplicate. The date is the training on which the condition was first met.
 */
function scoringBadges_(events, playerId, seasonYear, rules, today, extra) {
  const playerEvents = events.filter(e => e.playerId === playerId);
  const season = playerEvents.filter(e => e.seasonYear === String(seasonYear));
  if (rules.badges && rules.badges.stars) return scoringStarBadges_(season, seasonYear, rules, extra || {});
  const earned = new Map();
  if (season.length > 0) earned.set('FIRST_TRAINING', season[0].dateLocal);

  const weeks = [];
  season.forEach(e => { if (weeks.indexOf(e.weekStart) < 0) weeks.push(e.weekStart); });
  rules.badges.activeWeeks.forEach(count => {
    if (weeks.length >= count) {
      earned.set('ACTIVE_' + count + '_WEEKS', season.find(e => e.weekStart === weeks[count - 1]).dateLocal);
    }
  });

  const doubles = season.filter(e => e.ordinal === 2);
  if (doubles.length >= rules.badges.doubleWeeks) {
    earned.set('DOUBLE_' + rules.badges.doubleWeeks + '_WEEKS', doubles[rules.badges.doubleWeeks - 1].dateLocal);
  }

  // Only finished months compare. All months since the start of the new scoring count as history.
  let best = null;
  scoringPlayerMonths_(playerEvents)
    .filter(m => scoringMonthIsClosed_(m.yearMonth, today, rules.editWindowHours))
    .forEach(m => {
      if (best !== null && m.points > best && m.yearMonth.substring(0, 4) === String(seasonYear) && !earned.has('PERSONAL_MONTH_RECORD')) {
        earned.set('PERSONAL_MONTH_RECORD', scoringMonthEnd_(m.yearMonth));
      }
      if (best === null || m.points > best) best = m.points;
    });

  const codes = ['FIRST_TRAINING']
    .concat(rules.badges.activeWeeks.map(c => 'ACTIVE_' + c + '_WEEKS'))
    .concat(['DOUBLE_' + rules.badges.doubleWeeks + '_WEEKS', 'PERSONAL_MONTH_RECORD']);
  return codes.map(code => {
    const info = BMS_BADGE_TITLES[code] || { title: code, description: '' };
    return { code: code, title: info.title, description: info.description, earned: earned.has(code), earnedOn: earned.get(code) || '' };
  });
}

// Where a count of stars stands: the tier reached (null below bronze) and the next limit
function scoringStarTier_(count, limits) {
  let index = -1;
  limits.forEach((limit, i) => { if (count >= limit) index = i; });
  const next = index + 1 < limits.length ? limits[index + 1] : null;
  return {
    tier: index >= 0 ? BMS_STAR_TIERS[index] : null,
    count: count,
    next: next,
    nextTier: next === null ? null : BMS_STAR_TIERS[index + 1]
  };
}

/**
 * Hallendebüt plus one entry per star. A star only appears when its source is known: guests and
 * claims come from the caller in extra ({ guestDates, tournamentDates, honorDates }, one local date
 * per counted guest or claim). earnedOn is the date on which the current tier was reached.
 */
function scoringStarBadges_(season, seasonYear, rules, extra) {
  const inSeason = dates => Array.isArray(dates) ? dates.filter(d => String(d).substring(0, 4) === String(seasonYear)).sort() : null;
  const sources = {
    DOUBLE_WEEKS: season.filter(e => e.ordinal === 2).map(e => e.dateLocal),
    GUESTS: inSeason(extra.guestDates),
    TOURNAMENTS: inSeason(extra.tournamentDates),
    HONOR: inSeason(extra.honorDates)
  };
  const first = BMS_BADGE_TITLES.FIRST_TRAINING;
  const badges = [{ code: 'FIRST_TRAINING', title: first.title, description: first.description, earned: season.length > 0, earnedOn: season.length > 0 ? season[0].dateLocal : '' }];
  BMS_STAR_ORDER.forEach(code => {
    const dates = sources[code];
    const limits = rules.badges.stars[code];
    if (!dates || !limits) return;
    const star = scoringStarTier_(dates.length, limits);
    const info = BMS_STAR_TITLES[code];
    const progress = dates.length + ' ' + (dates.length === 1 ? info.one : info.many);
    const ahead = star.next === null ? 'höchste Stufe' : BMS_STAR_TIER_NAMES[star.nextTier] + ' ab ' + star.next;
    badges.push({
      code: 'STAR_' + code,
      star: code,
      tier: star.tier,
      count: star.count,
      next: star.next,
      title: info.title + (star.tier ? ' · ' + BMS_STAR_TIER_NAMES[star.tier] : ''),
      description: progress + ' · ' + ahead,
      earned: star.tier !== null,
      earnedOn: star.tier ? dates[limits[BMS_STAR_TIERS.indexOf(star.tier)] - 1] : ''
    });
  });
  return badges;
}

/**
 * Each guest counts once per season for the member who brought them. guestVisits: [{ invitedBy,
 * dateLocal, guestKey }] of visits to sessions that took place; the caller leaves out removed visits
 * and guests from the sheet. Returns the date of the first visit of each guest, sorted.
 */
function scoringGuestDates_(guestVisits, playerId, seasonYear) {
  const first = new Map();
  guestVisits
    .filter(g => g.invitedBy === playerId && String(g.dateLocal).substring(0, 4) === String(seasonYear) && g.guestKey)
    .forEach(g => {
      if (!first.has(g.guestKey) || g.dateLocal < first.get(g.guestKey)) first.set(g.guestKey, g.dateLocal);
    });
  return Array.from(first.values()).sort();
}

// Index of the flame colour (0 red up to 6 violet), -1 below the first step: no flame
function scoringFlameStep_(weeks, steps) {
  let index = -1;
  (steps || []).forEach((step, i) => { if (weeks >= step) index = i; });
  return index;
}

// --- Achievements at the avatar (DECISIONS 38, docs/ERFOLGE-AM-AVATAR.md) ---

// Only one cup emblem in the ring: the year cup before the month cup before the Dauerbrenner-Cup
const BMS_ACHV_CUP_ORDER = Object.freeze(['YEAR', 'MONTH', 'STREAK_CUP']);

/**
 * Ring, cup, stars and flame for everybody of one ranking group, computed once per request. Only for rules
 * with stars. players: Map of the members of the group (as for scoringStandings_). offeredOf(playerId): the
 * offered dates of the view of that person. extraOf(playerId): guests and claims for the stars.
 * unsettledDates: see scoringStreak_. A cup goes to every rank 1 with real points; a month without points yet shows no month cup.
 * Returns a Map of playerId to { level, levelName, points, cup, cups, stars, streak, flameStep, pale, jokersLeft }.
 */
function scoringAchievements_(events, players, seasonYear, yearMonth, rules, today, offeredOf, extraOf, unsettledDates) {
  const result = new Map();
  if (!rules || !rules.badges || !rules.badges.stars) return result;
  const season = String(seasonYear);
  const own = events.filter(e => e.seasonYear === season && players.has(e.playerId));
  const standings = scoringStandings_(own, players, season, yearMonth);
  const firsts = (list, field) => new Set(list.filter(e => e.rank === 1 && e[field] > 0).map(e => e.playerId));
  const winners = { YEAR: firsts(standings.annual, 'points'), MONTH: firsts(standings.monthly, 'points'), STREAK_CUP: firsts(standings.consistency, 'activeWeeks') };
  const points = new Map(standings.annual.map(e => [e.playerId, e.points]));
  const byPlayer = new Map();
  own.forEach(e => {
    if (!byPlayer.has(e.playerId)) byPlayer.set(e.playerId, []);
    byPlayer.get(e.playerId).push(e);
  });
  players.forEach((member, playerId) => {
    const mine = byPlayer.get(playerId) || [];
    const total = points.get(playerId) || 0;
    const level = scoringLevel_(total, rules);
    const stars = {};
    scoringStarBadges_(mine, season, rules, extraOf ? extraOf(playerId) || {} : {})
      .filter(b => b.star)
      .forEach(b => { stars[b.star] = b.tier; });
    const streak = scoringStreak_(mine, playerId, offeredOf ? offeredOf(playerId) || [] : [], rules, today, unsettledDates);
    const cups = BMS_ACHV_CUP_ORDER.filter(cup => winners[cup].has(playerId));
    result.set(playerId, {
      level: level.level,
      levelName: level.name,
      points: total,
      cup: cups[0] || null,
      cups: cups,
      stars: BMS_STAR_ORDER.map(code => stars[code] || null),
      streak: streak.current,
      flameStep: streak.flameStep,
      pale: streak.jokerJustUsed,
      jokersLeft: streak.jokersLeft
    });
  });
  return result;
}

/**
 * Weeks in a row of the season of today with at least one visit. Weeks without an offer neither count
 * nor break the streak. A missed week uses up one of the jokers of the season while a streak runs: the
 * streak goes on, the week itself does not count. The running week only counts once it has a visit.
 * unsettledDates: dates whose attendance is not final yet. Their week is treated like the running one, so
 * a Sunday training costs no joker on Monday morning before it is closed (Pruefbericht 3.12, P1.6).
 */
function scoringStreak_(events, playerId, offeredDates, rules, today, unsettledDates) {
  const seasonYear = today.substring(0, 4);
  const jokers = rules.badges && Number.isInteger(rules.badges.jokers) ? rules.badges.jokers : 0;
  const undecided = new Set((unsettledDates || []).filter(d => d <= today).map(scoringWeekStart_).concat([scoringWeekStart_(today)]));
  const active = new Set(events.filter(e => e.playerId === playerId && e.seasonYear === seasonYear && e.dateLocal <= today).map(e => e.weekStart));
  const offered = offeredDates.filter(d => d.substring(0, 4) === seasonYear && d <= today).map(scoringWeekStart_);
  const weeks = Array.from(new Set(offered.concat(Array.from(active)))).sort();

  let current = 0;
  let longest = 0;
  let jokersLeft = jokers;
  let jokerWeek = '';
  weeks.forEach(week => {
    if (active.has(week)) {
      current++;
      longest = Math.max(longest, current);
    } else if (undecided.has(week)) {
      // still running or not closed yet, ends nothing and uses no joker
    } else if (current > 0 && jokersLeft > 0) {
      jokersLeft--;
      jokerWeek = week;
    } else {
      current = 0;
      jokerWeek = '';
    }
  });
  const lastDecided = weeks.filter(w => !undecided.has(w) || active.has(w)).pop() || '';
  return {
    current: current,
    longest: longest,
    jokers: jokers,
    jokersLeft: jokersLeft,
    // The flame is pale while the last finished week was saved by a joker
    jokerJustUsed: current > 0 && jokerWeek !== '' && jokerWeek === lastDecided,
    flameStep: scoringFlameStep_(current, rules.badges && rules.badges.flameSteps)
  };
}

/**
 * offeredDates: local dates of sessions that took place or are planned, without canceled ones and
 * without sessions that do not count. Weeks without any offer never break a streak.
 * unsettledDates: see scoringStreak_.
 */
function scoringRecords_(events, playerId, offeredDates, rules, today, unsettledDates) {
  const playerEvents = events.filter(e => e.playerId === playerId);
  const months = scoringPlayerMonths_(playerEvents);
  const closed = months.filter(m => scoringMonthIsClosed_(m.yearMonth, today, rules.editWindowHours));
  const bestMonth = closed.reduce((best, m) => (!best || m.points > best.points ? m : best), null);

  const currentMonth = today.substring(0, 7);
  const current = months.find(m => m.yearMonth === currentMonth);
  const currentPoints = current ? current.points : 0;

  const thisYear = today.substring(0, 4);
  const perSeason = new Map();
  playerEvents.forEach(e => {
    const s = perSeason.get(e.seasonYear) || { weeks: new Set(), doubles: 0 };
    s.weeks.add(e.weekStart);
    if (e.ordinal === 2) s.doubles++;
    perSeason.set(e.seasonYear, s);
  });
  let bestSeasonWeeks = null;
  let mostDoubleWeeks = 0;
  perSeason.forEach((s, year) => {
    if (year < thisYear) bestSeasonWeeks = Math.max(bestSeasonWeeks || 0, s.weeks.size);
    mostDoubleWeeks = Math.max(mostDoubleWeeks, s.doubles);
  });

  const activeWeeks = new Set(playerEvents.map(e => e.weekStart));
  const offeredWeeks = Array.from(new Set(offeredDates.filter(d => d <= today).map(scoringWeekStart_))).sort();
  let streak = 0;
  let longestStreak = 0;
  offeredWeeks.forEach(week => {
    streak = activeWeeks.has(week) ? streak + 1 : 0;
    longestStreak = Math.max(longestStreak, streak);
  });

  const withStars = Boolean(rules.badges && rules.badges.stars);
  const run = withStars ? scoringStreak_(events, playerId, offeredDates, rules, today, unsettledDates) : null;

  const records = {
    bestMonth: bestMonth,
    firstRecordPending: bestMonth === null,
    provisionalBest: bestMonth !== null && currentPoints > bestMonth.points && !closed.some(m => m.yearMonth === currentMonth),
    bestSeasonActiveWeeks: bestSeasonWeeks,
    longestStreakWeeks: run ? run.longest : longestStreak,
    mostDoubleWeeks: mostDoubleWeeks
  };
  // Only rules with stars know jokers and the flame
  if (run) records.streak = run;
  return records;
}

/**
 * A goal is recognition only and never adds points. Based on the last offered weeks before the month
 * (eight, and the steps 1, 2 and 3, unless the rules set badges.monthlyGoal), limited to the weeks offered in the month since the player joined. So cancellations can only
 * lower a goal, and somebody who can only come once a week reaches the highest goal as well.
 */
function scoringMonthlyGoal_(events, playerId, yearMonth, offeredDates, memberSince, rules) {
  const config = (rules && rules.badges && rules.badges.monthlyGoal) || BMS_MONTHLY_GOAL;
  const monthStart = yearMonth + '-01';
  const monthEnd = scoringMonthEnd_(yearMonth);
  const playerEvents = events.filter(e => e.playerId === playerId);

  const pastWeeks = Array.from(new Set(offeredDates.filter(d => d < monthStart).map(scoringWeekStart_))).sort().slice(-config.weeks);
  const activeBefore = new Set(playerEvents.filter(e => e.dateLocal < monthStart).map(e => e.weekStart));
  const activeInWindow = pastWeeks.filter(w => activeBefore.has(w)).length;

  const from = memberSince && memberSince > monthStart ? memberSince : monthStart;
  const availableWeeks = new Set(offeredDates.filter(d => d >= from && d <= monthEnd).map(scoringWeekStart_)).size;
  const target = Math.min(config.steps.filter(s => activeInWindow >= s.from).pop().goal, availableWeeks);

  const inMonth = playerEvents.filter(e => e.yearMonth === yearMonth);
  const perWeek = new Map();
  inMonth.forEach(e => perWeek.set(e.weekStart, (perWeek.get(e.weekStart) || 0) + 1));
  const progress = perWeek.size;

  return {
    yearMonth: yearMonth,
    target: target,
    progress: progress,
    achieved: target > 0 && progress >= target,
    availableWeeks: availableWeeks,
    bonusAchieved: Array.from(perWeek.values()).some(count => count >= 2)
  };
}

/**
 * Dates offered in a month: real sessions where they exist, the active standard sessions for days the
 * generator has not reached yet. sessions: [{ dateLocal, templateId, counts }], counts is false for
 * canceled sessions and those that do not count. templates: [{ templateId, weekdayIso }].
 */
function scoringOfferedDates_(sessions, templates, yearMonth, today) {
  const offered = new Set(sessions.filter(s => s.counts).map(s => s.dateLocal));
  const taken = new Set(sessions.map(s => s.templateId + '|' + s.dateLocal));
  const end = scoringMonthEnd_(yearMonth);
  for (let d = yearMonth + '-01'; d <= end; d = scoringAddDays_(d, 1)) {
    if (d <= today) continue;
    const weekday = new Date(d + 'T12:00:00Z').getUTCDay() || 7;
    templates.forEach(t => {
      if (Number(t.weekdayIso) === weekday && !taken.has(t.templateId + '|' + d)) offered.add(d);
    });
  }
  return Array.from(offered).sort();
}
