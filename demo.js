// The demo: invented people and a small backend in memory. Only loaded with ?demo on a local server (loadPart in app.js),
// never on the phones of the members.

const DEMO_NOTIFICATION_DEFAULTS = { SYSTEM_ALERT: true, CANCELED: true, CHANGED: true, NEW_SESSION: true, TRAINER_ALERT: true, TEAM: true, REMINDER: false, MONTHLY: false, PROGRESS: false };

// Mock In-Memory Backend (Deterministic Demo/Fallback)
const mockDb = {
  users: {
    anna: { playerId: 'p-anna', firstName: 'Anna', lastName: 'Meier', role: 'PLAYER', sub: '1001' },
    ben: { playerId: 'p-ben', firstName: 'Ben', lastName: 'Schmidt', role: 'PLAYER', sub: '1002' },
    orga: { playerId: 'p-orga', firstName: 'Olaf', lastName: 'Orga', role: 'ORGANIZER', sub: '1003' },
    admin: { playerId: 'p-admin', firstName: 'Ada', lastName: 'Admin', role: 'ADMIN', sub: '1004' },
    clara: { playerId: 'p-clara', firstName: 'Clara', lastName: 'Klein', role: 'PLAYER', sub: '1005', birthYear: '2011', rankingGroup: 'ADULT' },
    david: { playerId: 'p-david', firstName: 'David', lastName: 'Dorn', role: 'PLAYER', sub: '1006', birthYear: '2012' },
    emil: { playerId: 'p-emil', firstName: 'Emil', lastName: 'Ernst', role: 'PLAYER', sub: '1007' },
    // Only in the demo week, so that the pictures of the sign-ups fill a second row
    fiona: { playerId: 'p-fiona', firstName: 'Fiona', lastName: 'Fuchs', role: 'PLAYER', sub: '1008' },
    gustav: { playerId: 'p-gustav', firstName: 'Gustav', lastName: 'Gross', role: 'PLAYER', sub: '1009' },
    hanna: { playerId: 'p-hanna', firstName: 'Hanna', lastName: 'Hahn', role: 'PLAYER', sub: '1010' },
    ida: { playerId: 'p-ida', firstName: 'Ida', lastName: 'Igel', role: 'PLAYER', sub: '1011' }
  },
  // Whom an invitation code signs in, for "Neu hier" in the person picker
  invites: { DEMO1CODE1: 'anna' },
  // Profile pictures by player ID; the demo draws a few itself (demoPhotos)
  photos: null,
  // Mascot avatars by player ID, a few preset in the demo
  avatars: { 'p-david': { colorId: 'teal', faceId: 'round_glasses', headId: 'curls', hairId: 'brown' } },
  profileRequests: [],
  sessions: [],
  templates: [
    { templateId: 'tpl-mo', weekdayIso: 1, venue: 'PARK', startLocal: '19:30', endLocal: '22:30', active: true, audience: 'ADULT', trainerPlayerId: 'p-orga' },
    { templateId: 'tpl-di', weekdayIso: 2, venue: 'MZH', startLocal: '17:30', endLocal: '20:00', active: true, audience: 'ADULT', trainerPlayerId: '' },
    { templateId: 'tpl-do', weekdayIso: 4, venue: 'MZH', startLocal: '20:00', endLocal: '22:00', active: true, audience: 'ADULT', trainerPlayerId: '' },
    { templateId: 'tpl-fr', weekdayIso: 5, venue: 'MZH', startLocal: '17:00', endLocal: '18:30', active: true, audience: 'YOUTH', trainerPlayerId: 'p-orga', groupName: 'Basis' }
  ],
  venues: ['PARK', 'MZH'],
  preferences: {
    'p-anna': { 'tpl-mo': true, 'tpl-di': false, 'tpl-do': true },
    'p-ben': { 'tpl-mo': false, 'tpl-di': true, 'tpl-do': false },
    'p-orga': { 'tpl-mo': true, 'tpl-di': true, 'tpl-do': true },
    'p-admin': { 'tpl-mo': true, 'tpl-di': true, 'tpl-do': true }
  },
  points: {
    'p-anna': 53,
    'p-ben': 48,
    'p-orga': 60,
    'p-admin': 35
  }
};

// Sample data for the demo: everything relative to today, so that the new functions can always be shown
const DEMO_RULES = { ...BMS_SCORING_DEFAULT_RULES, attendanceFrom: '2000-01-01', validFrom: '2000-01-01' };
const demoRules = [DEMO_RULES];
// Like live: sign-ups count, until 09:00 on the morning after the training (DECISIONS 28)
function demoSignupCutoff(session) {
  return new Date(`${scoringAddDays_(session.dateLocal, 1)}T09:00:00`);
}

// Closing in the demo: every confirmed sign-up without an entry becomes attendance, as attendanceFromSignups_
function demoAttendanceFromSignups(session, actorId, at) {
  let added = 0;
  Object.entries(session.registrations).forEach(([playerId, value]) => {
    if (value !== 'CONFIRMED' || session.attendance[playerId]) return;
    session.attendance[playerId] = 'PRESENT';
    session.attendanceMeta[playerId] = { version: 1, by: actorId, at };
    session.audit.push({ playerId, actorId, oldState: 'UNKNOWN', newState: 'PRESENT', reason: 'Zusage bis 9 Uhr', createdAt: at });
    added++;
  });
  return added;
}

// Automatic runs for the demo: one backup is late, so the warning can be seen
function demoJobs() {
  const ago = hours => new Date(Date.now() - hours * 3600000).toISOString();
  const job = (name, group, hours, state = 'OK', tabs) => ({ name, group, state, lastOk: ago(hours), attention: state !== 'OK', tabs });
  return [job('backupApp', 'BACKUP', 52, 'LATE', 31), job('backupTrainer', 'BACKUP', 6, 'OK', 8), job('dailyCloseSessions', 'AUTO', 5), job('dailyGenerateSessions', 'AUTO', 7),
    job('dailyNotifications', 'AUTO', 8), job('processNotificationOutbox', 'AUTO', 0.05), job('hourlySyncRoles', 'AUTO', 0.4)];
}

function buildDemoSessions() {
  const today = berlinToday();
  const templates = [
    { templateId: 'tpl-mo', weekday: 1, venue: 'PARK', startLocal: '19:30', endLocal: '22:30' },
    { templateId: 'tpl-di', weekday: 2, venue: 'MZH', startLocal: '17:30', endLocal: '20:00' },
    { templateId: 'tpl-do', weekday: 4, venue: 'MZH', startLocal: '20:00', endLocal: '22:00' },
    { templateId: 'tpl-fr', weekday: 5, venue: 'MZH', startLocal: '17:00', endLocal: '18:30', audience: 'YOUTH', groupName: 'Basis' }
  ];
  // Who usually comes: invented pattern, one line per synthetic member
  const habits = {
    'p-anna': { 'tpl-mo': 1, 'tpl-do': 3 },
    'p-ben': { 'tpl-di': 1 },
    'p-orga': { 'tpl-mo': 1, 'tpl-di': 2, 'tpl-do': 2 },
    'p-admin': { 'tpl-do': 2 },
    'p-clara': { 'tpl-mo': 1 },
    'p-david': { 'tpl-di': 2 },
    'p-fiona': { 'tpl-mo': 1 },
    'p-gustav': { 'tpl-mo': 1, 'tpl-do': 1 },
    'p-hanna': { 'tpl-mo': 1 },
    'p-ida': { 'tpl-mo': 1 }
  };
  const sessions = [];
  for (let offset = -56; offset <= 14; offset++) {
    const dateLocal = scoringAddDays_(today, offset);
    const weekday = new Date(`${dateLocal}T12:00:00Z`).getUTCDay() || 7;
    templates.filter(t => t.weekday === weekday).forEach(t => {
      const session = {
        sessionId: `ses-${dateLocal}-${t.templateId}`,
        templateId: t.templateId,
        audience: t.audience || 'ADULT',
        groupName: t.groupName || '',
        dateLocal,
        venue: t.venue,
        startLocal: t.startLocal,
        endLocal: t.endLocal,
        status: 'OPEN',
        confirmedCount: 0,
        registrations: {},
        attendance: {},
        attendanceMeta: {},
        audit: [],
        guests: []
      };
      Object.entries(habits).forEach(([playerId, pattern]) => {
        const every = pattern[t.templateId];
        if (!every || Math.abs(offset) % every !== 0) return;
        session.registrations[playerId] = 'CONFIRMED';
        session.signupOrder = (session.signupOrder || []).concat(playerId);
        session.confirmedCount++;
      });
      // Past the cutoff the night run has closed the session and the sign-ups became attendance.
      // Yesterday's session stays open until 09:00, so that a late sign-up can be tried out.
      if (Date.now() >= demoSignupCutoff(session).getTime()) {
        session.status = 'CLOSED';
        demoAttendanceFromSignups(session, 'SYSTEM', demoSignupCutoff(session).toISOString());
        session.audit = [];
      }
      sessions.push(session);
    });
  }
  return sessions;
}

function demoWindow(session) {
  if (session.status === 'CANCELED') return { state: 'CANCELED', deadline: '' };
  const cutoff = demoSignupCutoff(session);
  return { state: Date.now() < cutoff.getTime() ? 'NOT_YET' : 'LOCKED', deadline: cutoff.toISOString(), opensAt: cutoff.toISOString() };
}

function demoMembers() {
  return new Map(Object.values(mockDb.users).map(u => [u.playerId, { firstName: u.firstName, lastName: u.lastName, birthYear: u.birthYear, rankingGroup: u.rankingGroup }]));
}

function demoCounts(session) {
  return session.status !== 'CANCELED' && session.countsForRanking !== false;
}

// Like shownSessionView_ and goalSessionView_ of the server (DECISIONS 49): the own choice, otherwise members start
// with their group and trainers with all sessions. Streak and goal always fall back to the own group.
function demoSessionView(user, forGoal = false) {
  return user.sessionView || (forGoal || user.role === 'PLAYER' ? scoringRankingGroup_(user, berlinToday().substring(0, 4)) : 'ALL');
}

function demoEvents() {
  const visits = [];
  mockDb.sessions.filter(demoCounts).forEach(session => {
    Object.entries(session.attendance).forEach(([playerId, value]) => {
      if (value === 'PRESENT') visits.push({ playerId, dateLocal: session.dateLocal, sessionId: session.sessionId });
    });
  });
  return scoringEvents_(visits, demoRules);
}

function demoProgress(user, seasonYear) {
  const today = berlinToday();
  const year = seasonYear || today.substring(0, 4);
  const yearMonth = today.substring(0, 7);
  const events = demoEvents();
  const standings = scoringStandings_(events, scoringPlayersOfGroup_(demoMembers(), scoringRankingGroup_(user, year), year), year, yearMonth);
  const annual = standings.annual.find(e => e.playerId === user.playerId);
  const consistency = standings.consistency.find(e => e.playerId === user.playerId);
  const monthly = standings.monthly.find(e => e.playerId === user.playerId);
  const points = annual ? annual.points : 0;
  const goalView = demoSessionView(user, true);
  const mine = new Set(events.filter(e => e.playerId === user.playerId).map(e => e.dateLocal));
  const sessionInfo = mockDb.sessions.filter(s => matchesSessionView(s.audience, goalView) || mine.has(s.dateLocal))
    .map(s => ({ dateLocal: s.dateLocal, templateId: s.templateId, counts: demoCounts(s) }));
  const offered = scoringOfferedDates_(sessionInfo, mockDb.templates.filter(t => t.active && matchesSessionView(t.audience, goalView)), yearMonth, today);
  return {
    active: true,
    seasonYear: year,
    yearMonth,
    rankingGroup: scoringRankingGroup_(user, year),
    seasons: [today.substring(0, 4)],
    week: scoringWeekSummary_(events, user.playerId, today),
    annual: { points, rank: annual ? annual.rank : null },
    consistency: { activeWeeks: consistency ? consistency.activeWeeks : 0, rank: consistency ? consistency.rank : null },
    monthly: { points: monthly ? monthly.points : 0, rank: monthly ? monthly.rank : null },
    level: scoringLevel_(points, DEMO_RULES),
    badges: scoringBadges_(events, user.playerId, year, DEMO_RULES, today),
    trainingYear: scoringTrainingYear_(events, user.playerId, year, 32),
    trainingStats: scoringTrainingStats_(events, user.playerId, year, { [Number(year) - 1]: 32 },
      mockDb.sessions.filter(s => demoCounts(s) && s.attendance[user.playerId] === 'PRESENT'), offered, today, '', []),
    records: scoringRecords_(events, user.playerId, offered, DEMO_RULES, today),
    goal: scoringMonthlyGoal_(events, user.playerId, yearMonth, offered, '', DEMO_RULES)
  };
}

function demoSignupUntil(session) {
  return session.status !== 'CANCELED' ? demoSignupCutoff(session).toISOString() : '';
}

function demoAttendanceInfo(session, playerId) {
  const window = demoWindow(session);
  return { windowState: window.state, deadline: window.deadline, myState: session.attendance[playerId] || 'UNKNOWN' };
}

function demoGetAttendance(user, data) {
  const session = mockDb.sessions.find(s => s.sessionId === data.sessionId);
  if (!session) throw apiError('SESSION_NOT_FOUND');
  const window = demoWindow(session);
  const names = demoMembers();
  const nameOf = id => {
    const p = names.get(id);
    return p ? `${p.firstName} ${p.lastName}`.trim() : '';
  };
  const entries = [];
  const others = [];
  Object.values(mockDb.users).forEach(u => {
    const person = { playerId: u.playerId, firstName: u.firstName, lastName: u.lastName };
    const value = session.attendance[u.playerId];
    if (value || session.registrations[u.playerId] === 'CONFIRMED') {
      const meta = session.attendanceMeta[u.playerId];
      entries.push({
        ...person,
        registrationState: session.registrations[u.playerId] || 'UNDECIDED',
        attendanceState: value || 'UNKNOWN',
        version: meta ? meta.version : 0,
        updatedAt: meta ? meta.at : '',
        updatedByName: meta ? nameOf(meta.by) : ''
      });
    } else {
      others.push(person);
    }
  });
  const byName = (a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName);
  return {
    sharedAttendance: true,
    mode: 'SIGNUP',
    sessionId: session.sessionId,
    windowState: window.state,
    opensAt: window.opensAt,
    deadline: window.deadline,
    canCorrect: window.state === 'LOCKED' && user.role === 'ADMIN',
    entries: entries.sort(byName),
    others: others.sort(byName),
    loadedAt: new Date().toISOString()
  };
}

function demoSetAttendance(user, data) {
  const session = mockDb.sessions.find(s => s.sessionId === data.sessionId);
  if (!session) throw apiError('SESSION_NOT_FOUND');
  if (session.status === 'CANCELED') throw apiError('SESSION_NOT_OPEN');
  if (!Number.isInteger(data.expectedVersion)) throw apiError('CLIENT_UPDATE_REQUIRED');
  const window = demoWindow(session);
  if (window.state === 'NOT_YET') throw apiError('ATTENDANCE_NOT_OPEN');
  const reason = String(data.reason || '').trim();
  if (user.role !== 'ADMIN') throw apiError('ATTENDANCE_WINDOW_CLOSED');
  if (!reason) throw apiError('CORRECTION_REASON_REQUIRED');
  const current = session.attendance[data.playerId] || 'UNKNOWN';
  const meta = session.attendanceMeta[data.playerId] || { version: 0 };
  if (current === data.state) return { sessionId: session.sessionId, playerId: data.playerId, state: current, version: meta.version, unchanged: true };
  if (meta.version !== data.expectedVersion) throw apiError('ATTENDANCE_CONFLICT');
  const version = meta.version + 1;
  const at = new Date().toISOString();
  session.audit.push({ playerId: data.playerId, actorId: user.playerId, oldState: current, newState: data.state, reason, createdAt: at });
  session.attendance[data.playerId] = data.state;
  session.attendanceMeta[data.playerId] = { version, by: user.playerId, at };
  return { sessionId: session.sessionId, playerId: data.playerId, state: data.state, version, updatedAt: at };
}

// Invented pictures for the demo: a colored circle with a figure, drawn once
function demoIsYouth(user) {
  return scoringRankingGroup_(user, berlinToday().substring(0, 4)) === 'YOUTH';
}

function demoPhotos() {
  if (mockDb.photos) return mockDb.photos;
  mockDb.photos = {};
  const canvas = document.createElement('canvas');
  if (!canvas.getContext) return mockDb.photos;
  const css = getComputedStyle(document.documentElement);
  [['p-orga', '--success-green'], ['p-clara', '--gray-500'], ['p-fiona', '--warning-amber'], ['p-hanna', '--info-blue'], ['p-admin', '--gray-800']].forEach(([playerId, color]) => {
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.globalAlpha = 1;
    ctx.fillStyle = css.getPropertyValue(color);
    ctx.fillRect(0, 0, 128, 128);
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = css.getPropertyValue('--union-white');
    ctx.beginPath();
    ctx.arc(64, 50, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(64, 128, 46, 40, 0, Math.PI, 0);
    ctx.fill();
    mockDb.photos[playerId] = canvas.toDataURL('image/jpeg', 0.8);
  });
  return mockDb.photos;
}

// One session of the week, the same after a sign-up as in the list (like savedSessionCard_ of the server)
function demoWeekSession(s, user) {
  const myReg = s.registrations[user.playerId] || 'UNDECIDED';
  return {
    sessionId: s.sessionId,
    templateId: s.templateId,
    dateLocal: s.dateLocal,
    venue: s.venue,
    startLocal: s.startLocal,
    endLocal: s.endLocal,
    status: s.status,
    confirmedCount: s.confirmedCount,
    signups: demoSignups(s),
    ...demoTrainers(s, user),
    guestCount: (s.guests || []).length,
    keyCovered: demoKeyCovered(s),
    audience: s.audience || 'ADULT',
    trainerName: s.trainerName || '',
    groupName: s.groupName || '',
    myRegistration: myReg,
    myRegistrationVersion: s.regVersions?.[user.playerId] || (myReg === 'UNDECIDED' ? 0 : 1),
    attendance: demoAttendanceInfo(s, user.playerId),
    signupUntil: demoSignupUntil(s)
  };
}

function demoSignups(session) {
  const order = (session.signupOrder || []).concat(Object.keys(session.registrations));
  return [...new Set(order)]
    .filter(id => session.registrations[id] === 'CONFIRMED')
    .map(demoPlayer)
    .filter(Boolean)
    .map(u => {
      const entry = { playerId: u.playerId, name: `${u.firstName} ${u.lastName}`, initials: `${u.firstName.charAt(0)}${u.lastName.charAt(0)}`.toUpperCase() };
      const achv = demoAchv(u);
      if (achv) entry.achv = achv;
      return entry;
    });
}

// Example rings for the demo (Erfolge am Avatar): one of each kind. David is young and keeps his to himself.
const DEMO_ACHV_START = { level: 1, cup: null, stars: [null, null, null, null], streak: 0, flameStep: -1, pale: false };
const DEMO_ACHV = {
  'p-anna': { level: 4, cup: 'STREAK_CUP', stars: ['SILVER', 'BRONZE', null, null], streak: 6, flameStep: 1, pale: false },
  'p-ben': { level: 5, cup: 'YEAR', stars: ['GOLD', 'SILVER', 'SILVER', 'BRONZE'], streak: 26, flameStep: 5, pale: false },
  'p-clara': { level: 3, cup: null, stars: ['BRONZE', null, null, null], streak: 3, flameStep: 0, pale: true },
  'p-emil': { level: 1, cup: null, stars: [null, null, null, null], streak: 0, flameStep: -1, pale: false },
  'p-fiona': { level: 2, cup: null, stars: [null, 'BRONZE', null, null], streak: 2, flameStep: -1, pale: false },
  'p-gustav': { level: 6, cup: 'MONTH', stars: ['GOLD', 'GOLD', 'BRONZE', 'SILVER'], streak: 12, flameStep: 3, pale: false },
  'p-hanna': { level: 7, cup: null, stars: ['GOLD', 'GOLD', 'GOLD', 'GOLD'], streak: 34, flameStep: 6, pale: false },
  'p-ida': { level: 2, cup: null, stars: [null, null, null, null], streak: 8, flameStep: 2, pale: false },
  'p-orga': { level: 1, cup: null, stars: [null, null, null, null], streak: 0, flameStep: -1, pale: false },
  'p-admin': { level: 1, cup: null, stars: [null, null, null, null], streak: 0, flameStep: -1, pale: false }
};
const DEMO_LEVELS = ['Erster Aufschlag', 'Federball-Rookie', 'Hallen-Stammgast', 'Netz-Profi', 'Smash-Master', 'Hallenlegende', 'Union-Legende'];
const DEMO_LEVEL_POINTS = [0, 30, 80, 150, 240, 350, 480];

function demoAchv(u) {
  const me = mockDb.users[state.persona];
  const own = me && me.playerId === u.playerId;
  // Like the server, the own page is always there, also without an example ring
  const base = DEMO_ACHV[u.playerId] || (own ? DEMO_ACHV_START : null);
  if (!base) return null;
  if (!own && u.showAchievements === false) return null;
  const stars = base.stars.slice();
  [['TOURNAMENTS', 2], ['HONOR', 3]].forEach(([code, i]) => { stars[i] = demoStarTier(code, demoStarCount(u.playerId, base, code, i)); });
  if (own) {
    // The own ring shows the same as "Mein Fortschritt", the others stay examples
    const { level, records, badges, annual, monthly, consistency } = demoProgress(u);
    stars[0] = badges.find(b => b.star === 'DOUBLE_WEEKS')?.tier || null;
    const cup = annual.rank === 1 ? 'YEAR' : monthly.rank === 1 ? 'MONTH' : consistency.rank === 1 ? 'STREAK_CUP' : null;
    const steps = DEMO_RULES.badges.flameSteps;
    const { current, jokerJustUsed } = records.streak;
    return { ...base, stars, cup, level: level.level, levelName: level.name, streak: current,
      flameStep: steps.filter(step => current >= step).length - 1, pale: jokerJustUsed === true };
  }
  return { ...base, stars, levelName: DEMO_LEVELS[base.level - 1] };
}

const DEMO_STAR_LIMITS = { DOUBLE_WEEKS: [5, 10, 20], GUESTS: [1, 3, 6], TOURNAMENTS: [1, 2, 3], HONOR: [1, 3, 5] };
const DEMO_TIERS = ['BRONZE', 'SILVER', 'GOLD'];

function demoStarTier(code, count) {
  return DEMO_TIERS[DEMO_STAR_LIMITS[code].filter(limit => count >= limit).length - 1] || null;
}

// The example ring plus what was approved in the demo (web/antraege.js)
function demoStarCount(playerId, base, code, i) {
  const start = base.stars[i] ? DEMO_STAR_LIMITS[code][DEMO_TIERS.indexOf(base.stars[i])] : 0;
  const kind = { TOURNAMENTS: 'TOURNAMENT', HONOR: 'HONOR' }[code];
  return start + (kind && typeof achvDemoCount === 'function' ? achvDemoCount(playerId, kind) : 0);
}

function demoPlayerAchievements(user, playerId) {
  const target = demoPlayer(playerId || user.playerId);
  if (!target) throw apiError('PLAYER_NOT_FOUND');
  const achv = demoAchv(target);
  if (!achv) throw apiError('ACHIEVEMENTS_HIDDEN');
  const own = target.playerId === user.playerId;
  const progress = own ? demoProgress(target) : null;
  const points = own ? progress.annual.points : DEMO_LEVEL_POINTS[achv.level - 1] + 12;
  const next = DEMO_LEVEL_POINTS[achv.level];
  const limits = DEMO_STAR_LIMITS;
  const texts = { DOUBLE_WEEKS: ['Doppelpack', 'Woche mit 2 Trainingstagen', 'Wochen mit 2 Trainingstagen'], GUESTS: ['Gastgeber', 'Gast mitgebracht', 'Gäste mitgebracht'],
    TOURNAMENTS: ['Turnier', 'Turnier gespielt', 'Turniere gespielt'], HONOR: ['Ehrenstern', 'Einsatz für den Verein', 'Einsätze für den Verein'] };
  const stars = ['DOUBLE_WEEKS', 'GUESTS', 'TOURNAMENTS', 'HONOR'].map((code, i) => {
    const tier = achv.stars[i];
    const count = own && code === 'DOUBLE_WEEKS' ? progress.badges.find(b => b.star === code)?.count || 0
      : demoStarCount(target.playerId, DEMO_ACHV[target.playerId] || DEMO_ACHV_START, code, i);
    const nextIndex = tier ? DEMO_TIERS.indexOf(tier) + 1 : 0;
    const nextLimit = limits[code][nextIndex] || null;
    const names = { BRONZE: 'Bronze', SILVER: 'Silber', GOLD: 'Gold' };
    return { star: code, tier, count, next: nextLimit, title: texts[code][0] + (tier ? ` · ${names[tier]}` : ''),
      description: `${count} ${count === 1 ? texts[code][1] : texts[code][2]} · ${nextLimit ? `${['Bronze', 'Silber', 'Gold'][nextIndex]} ab ${nextLimit}` : 'höchste Stufe'}` };
  });
  return {
    playerId: target.playerId, own, firstName: target.firstName, lastName: target.lastName,
    initials: `${target.firstName.charAt(0)}${target.lastName.charAt(0)}`.toUpperCase(),
    seasonYear: berlinToday().substring(0, 4), probe: false,
    showAchievements: own ? target.showAchievements !== false : undefined,
    achv, points,
    level: { level: achv.level, name: achv.levelName, minPoints: DEMO_LEVEL_POINTS[achv.level - 1], nextName: DEMO_LEVELS[achv.level] || '',
      nextMinPoints: next === undefined ? null : next, pointsToNext: next === undefined ? 0 : next - points,
      fraction: next === undefined ? 1 : (points - DEMO_LEVEL_POINTS[achv.level - 1]) / (next - DEMO_LEVEL_POINTS[achv.level - 1]) },
    cups: achv.cup ? [achv.cup] : [],
    streak: own ? { current: achv.streak, longest: progress.records.streak.longest, jokers: 2, jokersLeft: progress.records.streak.jokersLeft, jokerJustUsed: achv.pale }
      : { current: achv.streak, longest: Math.max(achv.streak, 9) },
    flameSteps: [3, 5, 8, 12, 16, 24, 32],
    stars, starOrder: ['DOUBLE_WEEKS', 'GUESTS', 'TOURNAMENTS', 'HONOR'], starLimits: limits,
    firstTraining: own ? (progress.badges.find(b => b.code === 'FIRST_TRAINING')?.earnedOn || '') : '',
    claims: own && typeof achvDemoOwn === 'function' ? achvDemoOwn(target.playerId) : undefined
  };
}

function demoPlayer(playerId) {
  return Object.values(mockDb.users).find(u => u.playerId === playerId);
}

function demoProfileValues(player, requested) {
  const birthYear = requested.birthDate ? requested.birthDate.substring(0, 4) : (player.birthDate ? '' : player.birthYear);
  return { ...requested, birthYear };
}

function demoAskProfileChange(target, data, requestedById) {
  const values = { firstName: String(data.firstName || '').trim(), lastName: String(data.lastName || '').trim(), birthDate: String(data.birthDate || '').trim() };
  if (!/^\p{L}/u.test(values.firstName) || !/^\p{L}/u.test(values.lastName) || (values.birthDate && !/^\d{4}-\d{2}-\d{2}$/.test(values.birthDate))) throw apiError('INVALID_PROFILE_DATA');
  if (values.firstName === target.firstName && values.lastName === target.lastName && values.birthDate === (target.birthDate || '')) throw apiError('PROFILE_NO_CHANGE');
  mockDb.profileRequests = mockDb.profileRequests.filter(r => r.playerId !== target.playerId);
  mockDb.profileRequests.push({ requestId: `prq-${Date.now()}`, playerId: target.playerId, requestedById, createdAt: new Date().toISOString(), requested: values });
}

function demoProfile(u) {
  const pending = mockDb.profileRequests.find(r => r.playerId === u.playerId);
  return {
    firstName: u.firstName,
    lastName: u.lastName,
    birthDate: u.birthDate || '',
    email: u.email || '',
    showAchievements: u.showAchievements !== false,
    pending: pending ? { ...pending.requested, createdAt: pending.createdAt } : null,
    lastDecision: u.demoLastDecision || null
  };
}

function demoRankingMember(u, seasonYear) {
  return { playerId: u.playerId, firstName: u.firstName, lastName: u.lastName, birthYear: u.birthYear || '', birthDate: u.birthDate || '', rankingGroup: u.rankingGroup || 'AUTO', effectiveGroup: scoringRankingGroup_(u, seasonYear) };
}

function demoRankings(user, data) {
  const today = berlinToday();
  const seasonYear = today.substring(0, 4);
  const events = demoEvents();
  const canViewAllLists = user.role !== 'PLAYER';
  const group = canViewAllLists && RANKING_GROUP_LABELS[data.rankingGroup] ? data.rankingGroup : scoringRankingGroup_(user, seasonYear);
  const yearMonth = /^\d{4}-\d{2}$/.test(String(data.yearMonth || '')) ? data.yearMonth : today.substring(0, 7);
  const months = scoringMonthsOfSeason_(events, seasonYear);
  if (!months.includes(today.substring(0, 7))) months.push(today.substring(0, 7));
  const standings = scoringStandings_(events, scoringPlayersOfGroup_(demoMembers(), group, seasonYear), seasonYear, yearMonth);
  // Like markOpenablePages_ of the server: a name opens the page, if its ring may be seen
  const openable = id => id === user.playerId || (mockDb.users[Object.keys(mockDb.users).find(k => mockDb.users[k].playerId === id)] || {}).showAchievements !== false;
  ['annual', 'monthly', 'consistency'].forEach(list => (standings[list] || []).forEach(entry => {
    if (openable(entry.playerId)) entry.canOpen = true;
  }));
  return {
    active: true,
    seasonYear,
    myPlayerId: user.playerId,
    finalized: false,
    ruleVersion: 'demo',
    yearMonth,
    months,
    rankingGroup: group,
    canViewAllLists,
    myRankingGroup: scoringRankingGroup_(user, seasonYear),
    ...standings
  };
}

function demoArchive(user, data) {
  const year = String(Number(berlinToday().substring(0, 4)) - 1);
  const annual = scoringRankBy_(Object.values(mockDb.users).map(u => ({
    playerId: u.playerId, firstName: u.firstName, lastName: u.lastName, points: mockDb.points[u.playerId] || 0, activeWeeks: 0
  })), 'points');
  return {
    seasons: [{ seasonYear: year, oldRules: true }],
    selected: { seasonYear: year, oldRules: true, source: 'Beispieldaten', sourceDate: `${Number(year) + 1}-01-02`, yearMonth: '', months: [], annual, consistency: [], monthly: [] },
    myPlayerId: user.playerId
  };
}

// Mock Engine
function demoTeamAccess(user) {
  const level = mockDb.teamLevel || 'all';
  return level === 'all' || (level !== 'off' && user.role === 'ADMIN') ||
    (level === 'alpha' && user.alphaTester) || (level === 'trainers' && user.role === 'ORGANIZER');
}

// Trainer duty of a youth session, the same fields as the server sends
let demoKnowledgeStore = null;

function demoKnowledge(action, data, user) {
  if (user.role !== 'ORGANIZER' && user.role !== 'ADMIN') throw apiError('FORBIDDEN');
  if (!demoKnowledgeStore) {
    const article = (id, title, category, body, links = [], status = 'ACTIVE') => ({ id, title, category, body, links, status, version: '1',
      updatedAt: new Date(Date.now() - 20 * 86400000).toISOString(), updatedByName: 'Olaf Orga' });
    const articles = [
      article('kb-1', 'Bei Verletzungen', 'Jugend', '# Zuerst\n1. Erste Hilfe leisten\n2. Bei Bedarf 112 rufen\n3. Eltern anrufen\n\n# Danach\n- Unfall dem Vorstand melden\n- Verbandskasten auffüllen', [{ label: 'Unfallmeldung (Beispiel)', url: 'https://example.org/unfall' }]),
      article('kb-2', 'Neue Kinder im Probetraining', 'Jugend', 'Neue Kinder dürfen zum Kennenlernen mitspielen.\n\nVor dem Training\n- Eltern kurz begrüßen\n- Leihschläger bereitlegen'),
      article('kb-3', 'Aufbau und Abbau in der Halle', 'Training', 'Vor dem Training\n1. Halle aufschließen\n2. Netze aufbauen\n3. Bälle bereitlegen\n\nDanach\n- Netze abbauen\n- Licht aus und abschließen', [{ label: 'Hallenplan (Beispiel)', url: 'https://example.org/halle' }]),
      article('kb-4', 'Bälle nachbestellen', 'Training', 'Wenn nur noch drei Rollen im Schrank liegen, dem Vorstand Bescheid geben.'),
      article('kb-5', 'So gehen wir miteinander um', 'Verein', '1. Vorbild sein\n- Fair und respektvoll bleiben\n- Pünktlich da sein\n\n2. Alle mitnehmen\n- Jeden gleich behandeln\n- Lob vor Kritik'),
      article('kb-6', 'Alter Hallenplan', 'Training', 'Gilt nicht mehr.', [], 'ARCHIVED')
    ];
    demoKnowledgeStore = { articles, history: articles.map(item => ({ ...item, action: 'CREATE' })), requests: new Map() };
  }
  const store = demoKnowledgeStore;
  const find = id => store.articles.find(item => item.id === id);
  const keep = (item, change) => {
    Object.assign(item, { updatedAt: new Date().toISOString(), updatedByName: `${user.firstName} ${user.lastName}` });
    store.history.push({ ...item, action: change });
    return { article: { ...item } };
  };
  if (action === 'listKnowledgeArticles') {
    return { articles: store.articles.map(item => ({ ...item })).sort((a, b) => a.category.localeCompare(b.category, 'de') || a.title.localeCompare(b.title, 'de')) };
  }
  if (action === 'getKnowledgeHistory') {
    return { entries: store.history.filter(item => item.id === data.articleId).reverse()
      .map(item => ({ version: item.version, action: item.action, title: item.title, category: item.category, body: item.body, links: item.links, editedAt: item.updatedAt, editedByName: item.updatedByName })) };
  }
  if (action === 'archiveKnowledgeArticle') {
    const item = find(data.articleId);
    if (!item) throw apiError('KNOWLEDGE_NOT_FOUND');
    if (String(data.expectedVersion) !== item.version) throw apiError('KNOWLEDGE_CONFLICT');
    Object.assign(item, { status: data.archived ? 'ARCHIVED' : 'ACTIVE', version: String(Number(item.version) + 1) });
    return keep(item, data.archived ? 'ARCHIVE' : 'RESTORE');
  }
  if (store.requests.has(data.requestId)) return { article: { ...find(store.requests.get(data.requestId)) }, repeated: true };
  if (!data.title.trim() || !data.category.trim() || !data.links.every(link => /^https?:\/\/\S+$/i.test(link.url))) throw apiError('INVALID_KNOWLEDGE_DATA');
  const content = { title: data.title.trim(), category: data.category.trim(), body: data.body, links: data.links };
  if (!data.articleId) {
    const item = { id: `kb-${Date.now()}`, ...content, status: 'ACTIVE', version: '1' };
    store.articles.push(item);
    store.requests.set(data.requestId, item.id);
    return keep(item, 'CREATE');
  }
  const item = find(data.articleId);
  if (!item) throw apiError('KNOWLEDGE_NOT_FOUND');
  if (item.status !== 'ACTIVE') throw apiError('KNOWLEDGE_ARCHIVED');
  if (String(data.expectedVersion) !== item.version) throw apiError('KNOWLEDGE_CONFLICT');
  Object.assign(item, content, { version: String(Number(item.version) + 1) });
  store.requests.set(data.requestId, item.id);
  return keep(item, 'EDIT');
}

// Like trainerDutyFields_ of the server: the names always, "needs one" only for a coming session
function demoTrainers(session, user) {
  if (session.audience !== 'YOUTH') return {};
  const ids = session.trainerIds || [];
  const names = Object.values(mockDb.users).filter(u => ids.includes(u.playerId)).map(u => `${u.firstName} ${u.lastName}`);
  const coming = session.status === 'OPEN' && session.dateLocal >= berlinToday();
  return { trainerNames: names, iAmTrainer: ids.includes(user.playerId), ...(coming ? { needsTrainer: names.length === 0 } : {}) };
}

// In the demo Olaf and Ada have a hall key; only open sessions from today on, like the server
function demoKeyCovered(session) {
  if (session.status !== 'OPEN' || session.dateLocal < berlinToday()) return null;
  return ['p-orga', 'p-admin'].some(id => session.registrations[id] === 'CONFIRMED');
}

const demoPersonOf = playerId => Object.keys(mockDb.users).find(key => mockDb.users[key].playerId === playerId);

async function runMockApi(action, data) {
  await new Promise(r => setTimeout(r, 120)); // slight realistic network latency
  // The start asks before the other files have run. Without them the answer would miss the team.
  if (document.readyState === 'loading') await new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true }));
  const user = mockDb.users[state.persona] || mockDb.users.anna;
  // Mannschaft (web/mannschaft.js) hat ihre eigenen Demo-Daten
  if (typeof TEAM_ACTIONS !== 'undefined' && TEAM_ACTIONS.has(action)) {
    if (!demoTeamAccess(user)) throw apiError('FEATURE_OFF');
    return teamMockApi(action, data, user);
  }
  // Trainer-Abrechnung (web/abrechnung.js) ebenso
  if (typeof CLAIM_ACTIONS !== 'undefined' && CLAIM_ACTIONS.has(action)) return claimMockApi(action, data, user);
  // Problem melden (web/meldung.js) ebenso
  if (typeof FEEDBACK_ACTIONS !== 'undefined' && FEEDBACK_ACTIONS.has(action)) return feedbackMockApi(action, data, user);
  // Turniere und Einsätze (web/antraege.js) ebenso
  if (typeof ACHV_CLAIM_ACTIONS !== 'undefined' && ACHV_CLAIM_ACTIONS.has(action)) return achvClaimMockApi(action, data, user);
  // Urkunden (web/urkunden.js) ebenso
  if (typeof CERT_ACTIONS !== 'undefined' && CERT_ACTIONS.has(action)) return certMockApi(action, data, user);
  // News (web/news.js) ebenso
  if (action === 'listNews' && typeof newsMockApi === 'function') return newsMockApi();

  switch (action) {
    // Afterwards the demo goes on as this person, like the live app does with the new device key
    case 'redeemInvite': {
      const person = mockDb.invites[plainCode(data.code)];
      if (!person) throw apiError('INVALID_INVITE');
      state.persona = dom.personaSelect.value = person;
      const { playerId, firstName, lastName, role } = mockDb.users[person];
      return { playerId, firstName, lastName, role };
    }

    case 'whoami':
      // Die Demo zeigt Mannschaft und Abrechnung, damit man sie ohne Server ausprobieren kann
      return { features: [...(demoTeamAccess(user) ? ['mannschaft'] : []), 'trainerAbrechnung', 'meldungen', 'gaesteliste', 'erfolge', 'urkunden', 'news'], serverVersion: 'Demo', ...user,
        sessionView: demoSessionView(user), rankingGroup: scoringRankingGroup_(user, berlinToday().substring(0, 4)),
        canKnowledge: user.role === 'ORGANIZER' || user.role === 'ADMIN',
        // Like actorInTeam_: admins and whoever stands in an active squad
        inTeam: user.role === 'ADMIN' || (typeof teamDemo !== 'undefined' && teamDemo.teams.some(t => t.active && t.members.some(m => m.playerId === user.playerId && m.active))) };

    // The demo has no switched functions
    case 'listFeatures':
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      return { levels: ['off', 'admins', 'trainers', 'all'], features: [
        { name: 'mannschaft', label: 'Mannschaft', levels: Object.keys(FEATURE_LEVEL_LABELS), level: mockDb.teamLevel || 'all' }
      ] };

    case 'setFeature':
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      if (data.name !== 'mannschaft' || !Object.keys(FEATURE_LEVEL_LABELS).includes(data.level)) throw apiError('INVALID_FEATURE');
      mockDb.teamLevel = data.level;
      return data;

    case 'setAlphaTester': {
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      const target = Object.values(mockDb.users).find(u => u.playerId === data.playerId);
      if (!target || typeof data.enabled !== 'boolean') throw apiError('INVALID_FEATURE');
      target.alphaTester = data.enabled;
      return data;
    }

    case 'listRankingMembers': {
      if (user.role === 'PLAYER') throw apiError('FORBIDDEN');
      const seasonYear = berlinToday().substring(0, 4);
      return { seasonYear, players: Object.values(mockDb.users).filter(u => !u.demoInactive).map(u => ({ ...demoRankingMember(u, seasonYear), ...(user.role === 'ADMIN' ? { email: u.email || '', alphaTester: Boolean(u.alphaTester) } : {}) })).sort((a, b) => a.lastName.localeCompare(b.lastName)) };
    }

    case 'setPlayerRanking': {
      if (user.role === 'PLAYER') throw apiError('FORBIDDEN');
      const target = Object.values(mockDb.users).find(u => u.playerId === data.playerId);
      if (!target) throw apiError('PLAYER_NOT_FOUND');
      if (data.rankingGroup !== 'AUTO' && !RANKING_GROUP_LABELS[data.rankingGroup]) throw apiError('INVALID_RANKING_DATA');
      if (data.birthYear !== undefined) {
        const year = String(data.birthYear).trim();
        if (year !== '' && !/^\d{4}$/.test(year)) throw apiError('INVALID_RANKING_DATA');
        if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
        target.birthYear = year;
      }
      target.rankingGroup = data.rankingGroup === 'AUTO' ? '' : data.rankingGroup;
      return demoRankingMember(target, berlinToday().substring(0, 4));
    }

    case 'getNotificationSettings':
      return { settings: { ...DEMO_NOTIFICATION_DEFAULTS, ...user.notificationSettings }, activeDevices: user.demoDevice ? 1 : 0 };

    case 'setNotificationSettings':
      user.notificationSettings = { ...DEMO_NOTIFICATION_DEFAULTS, ...user.notificationSettings, ...data.settings };
      return { settings: user.notificationSettings };

    case 'savePushSubscription':
      user.demoDevice = true;
      return { active: true };

    case 'removePushSubscription':
      user.demoDevice = false;
      return { active: false };

    case 'getProfile':
      return demoProfile(user);

    case 'getPlayerAchievements':
      return demoPlayerAchievements(user, data.playerId);

    case 'setShowAchievements':
      if (data.show !== true && data.show !== false) throw apiError('INVALID_SHOW_ACHIEVEMENTS');
      user.showAchievements = data.show;
      return { showAchievements: data.show };

    case 'requestProfileChange':
      demoAskProfileChange(user, data, user.playerId);
      return demoProfile(user);

    case 'setEmail': {
      const email = String(data.email || '').trim();
      if (email && !/^[^\s@<>"'=,;]+@[^\s@<>"'=,;]+\.[^\s@<>"'=,;.]{2,}$/.test(email)) throw apiError('INVALID_EMAIL');
      user.email = email;
      return demoProfile(user);
    }

    case 'getPhotos': {
      // Like the server: no photos of young people, mascots only of young people
      const youth = id => { const u = Object.values(mockDb.users).find(x => x.playerId === id); return Boolean(u) && demoIsYouth(u); };
      const pick = (all, keep) => Object.fromEntries(Object.entries(all).filter(([id]) => keep(id)));
      return { photos: pick(demoPhotos(), id => !youth(id)), avatars: pick(mockDb.avatars, youth) };
    }

    case 'setAvatar': {
      // Like the server: only the own mascot, only for young people, only catalog values
      const A = window.BmsAvatar;
      const colorId = String(data.colorId || '');
      const faceId = String(data.faceId || 'none');
      const headId = String(data.headId || '');
      const hairId = String(data.hairId || '');
      if (colorId && !demoIsYouth(user)) throw apiError('AVATAR_YOUTH_ONLY');
      if (colorId && (!A.colorHex(colorId) || !A.CATALOG.pilot.face.includes(faceId) || !(A.CATALOG.head[headId] && A.CATALOG.head[headId].figure)
        || !A.CATALOG.hair.some(h => h.id === hairId))) throw apiError('INVALID_AVATAR');
      const avatar = colorId ? { colorId, faceId, headId, hairId } : null;
      if (avatar) mockDb.avatars[user.playerId] = avatar;
      else delete mockDb.avatars[user.playerId];
      return { playerId: user.playerId, avatar };
    }

    case 'setPhoto': {
      // Like the server: only the own picture, only small JPEG, PNG or WebP
      const photo = String(data.photo || '');
      const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(photo);
      const magic = { jpeg: '/9j/', png: 'iVBORw0KGgo', webp: 'UklGR' };
      if (photo && (!match || photo.length > 16000 || !match[2].startsWith(magic[match[1]]))) throw apiError('INVALID_PHOTO');
      if (photo && demoIsYouth(user)) throw apiError('PHOTO_NOT_FOR_YOUTH');
      if (photo) demoPhotos()[user.playerId] = photo;
      else delete demoPhotos()[user.playerId];
      return { playerId: user.playerId, photo };
    }

    case 'withdrawProfileRequest':
      if (!mockDb.profileRequests.some(r => r.playerId === user.playerId)) throw apiError('PROFILE_REQUEST_CLOSED');
      mockDb.profileRequests = mockDb.profileRequests.filter(r => r.playerId !== user.playerId);
      return demoProfile(user);

    case 'listProfileRequests': {
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      const seasonYear = berlinToday().substring(0, 4);
      const nameOf = id => { const u = demoPlayer(id); return `${u.firstName} ${u.lastName}`; };
      return {
        requests: mockDb.profileRequests.map(r => {
          const target = demoPlayer(r.playerId);
          return {
            ...r,
            requestedBy: r.requestedById === r.playerId ? '' : nameOf(r.requestedById),
            current: { firstName: target.firstName, lastName: target.lastName, birthDate: target.birthDate || '' },
            listNow: scoringRankingGroup_(target, seasonYear),
            listAfter: scoringRankingGroup_({ ...target, ...demoProfileValues(target, r.requested) }, seasonYear)
          };
        }),
        syncProblems: [],
        orga: { claims: typeof claimDemoOpenQuarters === 'function' ? claimDemoOpenQuarters() : [], jobs: demoJobs().filter(job => job.attention) }
      };
    }

    case 'decideProfileRequest': {
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      const request = mockDb.profileRequests.find(r => r.requestId === data.requestId);
      if (!request) throw apiError('PROFILE_REQUEST_CLOSED');
      const target = demoPlayer(request.playerId);
      if (data.decision === 'APPROVE') Object.assign(target, demoProfileValues(target, request.requested));
      target.demoLastDecision = { status: data.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', decidedAt: new Date().toISOString(), note: data.note || '' };
      mockDb.profileRequests = mockDb.profileRequests.filter(r => r !== request);
      return { requestId: request.requestId, status: target.demoLastDecision.status, syncStatus: 'OFF' };
    }

    case 'listInactiveMembers':
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      return { players: Object.values(mockDb.users).filter(u => u.demoInactive).map(u => ({ playerId: u.playerId, firstName: u.firstName, lastName: u.lastName })) };

    case 'setMemberActive': {
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      const target = demoPlayer(data.playerId);
      if (!target) throw apiError('PLAYER_NOT_FOUND');
      if (target.playerId === user.playerId) throw apiError('SELF_LOCKOUT');
      target.demoInactive = !data.active;
      return { playerId: target.playerId, active: data.active, syncStatus: 'OFF' };
    }

    case 'syncRoles':
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      return { status: 'OFF', changed: 0, numbered: 0 };

    case 'editMemberProfile': {
      if (user.role === 'PLAYER') throw apiError('FORBIDDEN');
      const target = demoPlayer(data.playerId);
      if (!target) throw apiError('PLAYER_NOT_FOUND');
      demoAskProfileChange(target, data, user.playerId);
      if (user.role !== 'ADMIN') return { applied: false };
      const request = mockDb.profileRequests.find(r => r.playerId === target.playerId);
      Object.assign(target, demoProfileValues(target, request.requested));
      mockDb.profileRequests = mockDb.profileRequests.filter(r => r !== request);
      return { applied: true, syncStatus: 'OFF', member: demoRankingMember(target, berlinToday().substring(0, 4)) };
    }

    case 'setSessionView': {
      if (!SESSION_VIEW_LABELS[data.view]) throw apiError('INVALID_SESSION_VIEW');
      user.sessionView = data.view;
      return { sessionView: data.view };
    }

    case 'listSessions': {
      const today = berlinToday();
      // Like listClosedSessions_ of the server: admins only, newest first, one more than a page
      if (data.closed === true) {
        if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
        const skip = data.skip || 0;
        return mockDb.sessions.filter(s => s.status === 'CLOSED')
          .sort((a, b) => b.dateLocal.localeCompare(a.dateLocal) || b.startLocal.localeCompare(a.startLocal))
          .slice(skip, skip + CLOSED_PAGE + 1)
          .map(s => ({ sessionId: s.sessionId, dateLocal: s.dateLocal, venue: s.venue, startLocal: s.startLocal, endLocal: s.endLocal, status: s.status,
            audience: s.audience || 'ADULT', groupName: s.groupName || '', presentCount: Object.values(s.attendance).filter(value => value === 'PRESENT').length }));
      }
      const view = data.allAudiences === true && user.role !== 'PLAYER' ? 'ALL' : demoSessionView(user);
      const visible = mockDb.sessions
        .filter(s => s.dateLocal >= today || s.status === 'OPEN' || demoWindow(s).state === 'OPEN')
        .filter(s => matchesSessionView(s.audience, view) || s.registrations[user.playerId] === 'CONFIRMED' || s.attendance[user.playerId] === 'PRESENT');
      return visible.map(s => demoWeekSession(s, user));
    }

    case 'setRegistration': {
      const session = mockDb.sessions.find(s => s.sessionId === data.sessionId);
      if (!session) throw apiError('SESSION_NOT_FOUND');
      if (session.status !== 'OPEN') throw apiError('SESSION_NOT_OPEN');
      if (Date.now() >= demoSignupCutoff(session).getTime()) throw apiError('SESSION_NOT_OPEN');

      const who = data.playerId === undefined ? user.playerId : data.playerId;
      if (who !== user.playerId && user.role === 'PLAYER') throw apiError('FORBIDDEN');
      if (!Object.values(mockDb.users).some(u => u.playerId === who)) throw apiError('PLAYER_NOT_FOUND');
      const current = session.registrations[who];
      const newState = data.state;
      const version = session.regVersions?.[who] || (current ? 1 : 0);
      if (data.expectedVersion !== undefined && current !== newState && data.expectedVersion !== version) throw apiError('REGISTRATION_CONFLICT');
      if (current !== newState) session.regVersions = { ...session.regVersions, [who]: version + 1 };

      if (newState === 'CONFIRMED' && current !== 'CONFIRMED') {
        session.confirmedCount++;
      } else if (newState === 'DECLINED' && current === 'CONFIRMED') {
        session.confirmedCount = Math.max(0, session.confirmedCount - 1);
      }

      session.registrations[who] = newState;
      // A new sign-up comes last, so it shows furthest left
      session.signupOrder = (session.signupOrder || []).filter(id => id !== who).concat(newState === 'CONFIRMED' ? [who] : []);
      return { sessionId: session.sessionId, playerId: who, state: newState, version: session.regVersions?.[who] || 1, session: demoWeekSession(session, user) };
    }

    case 'getPreferences': {
      return mockDb.preferences[user.playerId] || { 'tpl-mo': false, 'tpl-di': false, 'tpl-do': false };
    }

    case 'setPreferences': {
      mockDb.preferences[user.playerId] = { ...mockDb.preferences[user.playerId], ...data };
      return mockDb.preferences[user.playerId];
    }

    case 'getProgress':
      return demoProgress(user, data.seasonYear);

    case 'getRankings':
      return demoRankings(user, data);

    case 'getAttendance':
      return demoGetAttendance(user, data);

    case 'setAttendance':
      return demoSetAttendance(user, data);

    case 'setAttendanceBulk': {
      const saved = [];
      const conflicts = [];
      data.entries.forEach(entry => {
        try {
          saved.push(demoSetAttendance(user, { sessionId: data.sessionId, reason: data.reason, ...entry }));
        } catch (err) {
          if (err.code !== 'ATTENDANCE_CONFLICT') throw err;
          conflicts.push(entry.playerId);
        }
      });
      return { sessionId: data.sessionId, saved, conflicts, missing: [] };
    }

    case 'createInvitesBulk': {
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      const invites = Object.values(mockDb.users).filter(u => !u.invitePending && u.playerId !== user.playerId && !u.demoInactive).map((u, i) => {
        u.invitePending = true;
        mockDb.invites[`DEMO${i}CODE${i}`] = demoPersonOf(u.playerId);
        return { playerId: u.playerId, firstName: u.firstName, lastName: u.lastName, role: u.role, code: `DEMO${i}-CODE${i}` };
      });
      return { invites, expiresAt: new Date(Date.now() + 7 * 86400000).toISOString() };
    }

    case 'getAttendanceAudit': {
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      const session = mockDb.sessions.find(s => s.sessionId === data.sessionId);
      if (!session) throw apiError('SESSION_NOT_FOUND');
      const members = demoMembers();
      const label = id => {
        const p = members.get(id);
        return p ? `${p.firstName} ${p.lastName}` : '';
      };
      return {
        sessionId: session.sessionId,
        entries: session.audit.map(a => ({ playerName: label(a.playerId), actorName: label(a.actorId), oldState: a.oldState, newState: a.newState, reason: a.reason, createdAt: a.createdAt }))
      };
    }

    case 'getSeasonArchive':
      return demoArchive(user, data);

    case 'archiveSeason':
      return { seasonYear: data.seasonYear, oldRules: true, source: 'Beispieldaten', participants: 0, totalPoints: 0, blockers: ['SEASON_NOT_OVER'], unmatchedKeys: [], invalidKeys: [], canApply: false };

    case 'getLeaderboard': {
      if (String(data.seasonYear) === berlinToday().substring(0, 4)) {
        return { seasonYear: data.seasonYear, totalEvents: 0, scoring: 'ATTENDANCE', standings: demoRankings(user, data).annual };
      }
      const standings = Object.keys(mockDb.users).map(k => {
        const u = mockDb.users[k];
        return {
          playerId: u.playerId,
          firstName: u.firstName,
          lastName: u.lastName,
          points: mockDb.points[u.playerId] || 0
        };
      });
      standings.sort((a, b) => b.points - a.points);
      standings.forEach((s, idx) => s.rank = idx + 1);
      return { seasonYear: data.seasonYear, standings };
    }

    case 'getSessionRoster': {
      const session = mockDb.sessions.find(s => s.sessionId === data.sessionId);
      if (!session) throw apiError('SESSION_NOT_FOUND');
      const isListed = u => session.registrations[u.playerId] || session.attendance[u.playerId];
      const users = Object.values(mockDb.users);
      const roster = users.filter(isListed).map(u => ({
        playerId: u.playerId,
        firstName: u.firstName,
        lastName: u.lastName,
        registrationState: session.registrations[u.playerId] || 'UNDECIDED',
        registrationVersion: session.regVersions?.[u.playerId] || (session.registrations[u.playerId] ? 1 : 0),
        attendanceState: session.attendance[u.playerId] || 'UNKNOWN'
      }));
      const otherPlayers = users.filter(u => !isListed(u)).map(u => ({
        playerId: u.playerId,
        firstName: u.firstName,
        lastName: u.lastName
      }));
      return { session: { ...session, sharedAttendance: true, attendanceMode: 'SIGNUP' }, roster, otherPlayers };
    }

    case 'closeSession': {
      const session = mockDb.sessions.find(s => s.sessionId === data.sessionId);
      if (!session) throw apiError('SESSION_NOT_FOUND');
      // „Zusage zählt“: closing turns the confirmed sign-ups into attendance (DECISIONS 28)
      const awardedCount = demoAttendanceFromSignups(session, user.playerId, new Date().toISOString());
      session.status = 'CLOSED';
      return { sessionId: session.sessionId, status: 'CLOSED', awardedCount };
    }

    case 'setTrainerSignup': {
      if (user.role === 'PLAYER') throw apiError('FORBIDDEN');
      const session = mockDb.sessions.find(s => s.sessionId === data.sessionId);
      if (!session) throw apiError('SESSION_NOT_FOUND');
      if (session.audience !== 'YOUTH') throw apiError('TRAINER_SIGNUP_YOUTH_ONLY');
      if (session.status !== 'OPEN') throw apiError('SESSION_NOT_OPEN');
      const others = (session.trainerIds || []).filter(id => id !== user.playerId);
      session.trainerIds = data.active === true ? [...others, user.playerId] : others;
      return { sessionId: session.sessionId, active: data.active === true };
    }

    case 'cancelSession': {
      if (user.role === 'PLAYER') throw apiError('FORBIDDEN');
      const session = mockDb.sessions.find(s => s.sessionId === data.sessionId);
      if (!session) throw apiError('SESSION_NOT_FOUND');
      if (!String(data.reason || '').trim()) throw apiError('INVALID_CANCEL_DATA');
      if (session.status !== 'OPEN' && session.status !== 'CLOSED') throw apiError('SESSION_NOT_OPEN');
      session.status = 'CANCELED';
      return { sessionId: session.sessionId, status: 'CANCELED' };
    }

    case 'listPlayerLinks': {
      const players = Object.values(mockDb.users).map(u => {
        const role = u.linked === false ? '' : u.role;
        return { playerId: u.playerId, firstName: u.firstName, lastName: u.lastName, linked: u.linked !== false, role, deviceCount: u.linked === false ? 0 : 1, invitePending: u.invitePending === true };
      });
      return { players };
    }

    case 'createInvite': {
      const target = Object.values(mockDb.users).find(u => u.playerId === data.playerId);
      if (!target) throw apiError('PLAYER_NOT_FOUND');
      if (target.playerId === user.playerId && data.role !== user.role) throw apiError('SELF_LOCKOUT');
      target.invitePending = true;
      mockDb.invites.DEMO2CODE3 = demoPersonOf(target.playerId);
      return {
        playerId: target.playerId,
        role: data.role,
        code: 'DEMO2-CODE3',
        expiresAt: new Date(Date.now() + 7 * 86400000).toISOString()
      };
    }

    case 'unlinkIdentity': {
      const target = Object.values(mockDb.users).find(u => u.playerId === data.playerId);
      if (!target) throw apiError('PLAYER_NOT_FOUND');
      if (target.playerId === user.playerId) throw apiError('SELF_LOCKOUT');
      if (target.linked === false && !target.invitePending) throw apiError('IDENTITY_NOT_LINKED');
      target.linked = false;
      target.invitePending = false;
      return { playerId: target.playerId, linked: false };
    }

    case 'getSessionPage': {
      const page = { detail: await runMockApi('getSessionDetail', data) };
      if (page.detail.session.attendance) page.attendance = await runMockApi('getAttendance', data);
      if (user.role === 'ORGANIZER' || user.role === 'ADMIN') page.roster = await runMockApi('getSessionRoster', data);
      return page;
    }

    case 'getSessionDetail': {
      const session = mockDb.sessions.find(s => s.sessionId === data.sessionId);
      if (!session) throw apiError('SESSION_NOT_FOUND');
      const names = Object.values(mockDb.users).filter(u => session.registrations[u.playerId] === 'CONFIRMED').map(u => u.firstName + ' ' + u.lastName);
      const canManage = user.role !== 'PLAYER';
      return {
        session: { ...session, ...demoTrainers(session, user), keyCovered: demoKeyCovered(session), attendance: demoAttendanceInfo(session, user.playerId), signupUntil: demoSignupUntil(session) },
        myRegistration: session.registrations[user.playerId] || 'UNDECIDED',
        myRegistrationVersion: session.regVersions?.[user.playerId] || (session.registrations[user.playerId] ? 1 : 0),
        participants: names,
        guests: (session.guests || []).map(g => ({ ...g, canRemove: canManage || g.invitedBy === user.playerId }))
      };
    }

    case 'addGuest': {
      const session = mockDb.sessions.find(s => s.sessionId === data.sessionId);
      if (!session) throw apiError('SESSION_NOT_FOUND');
      mockDb.guestList = mockDb.guestList || [];
      let known = data.guestId ? mockDb.guestList.find(g => g.guestId === data.guestId && g.status === 'ACTIVE') : null;
      if (data.guestId && !known) throw apiError('GUEST_NOT_FOUND');
      const label = known ? known.name : String(data.label || '').trim().replace(/\s+/g, ' ');
      if (!label) throw apiError('INVALID_GUEST_DATA');
      if (!known) known = mockDb.guestList.find(g => g.status === 'ACTIVE' && g.name.toLowerCase() === label.toLowerCase());
      session.guests = session.guests || [];
      if (session.guests.some(g => g.label.toLowerCase() === label.toLowerCase())) throw apiError('GUEST_ALREADY_ADDED');
      if (!known) {
        known = { guestId: 'gl-demo-' + Date.now(), name: label, status: 'ACTIVE' };
        mockDb.guestList.push(known);
      }
      const guest = { guestId: 'gst-demo-' + Date.now(), listGuestId: known.guestId, label, invitedBy: user.playerId, invitedByName: user.firstName + ' ' + user.lastName };
      session.guests.push(guest);
      return { guestId: guest.guestId };
    }

    case 'listGuests': {
      const canClose = user.role !== 'PLAYER';
      const today = berlinToday();
      const guests = (mockDb.guestList || []).filter(g => g.status === 'ACTIVE').map(g => {
        const dates = mockDb.sessions.filter(s => s.dateLocal <= today && (s.guests || []).some(v => v.listGuestId === g.guestId)).map(s => s.dateLocal).sort();
        return { guestId: g.guestId, name: g.name, visits: dates.length, lastVisit: dates[dates.length - 1] || '', joinHint: canClose && dates.length >= 3 };
      });
      guests.sort((a, b) => b.lastVisit.localeCompare(a.lastVisit));
      return { guests, canClose, joinHintVisits: 3 };
    }

    case 'closeGuest': {
      if (user.role === 'PLAYER') throw apiError('FORBIDDEN');
      const guest = (mockDb.guestList || []).find(g => g.guestId === data.guestId && g.status === 'ACTIVE');
      if (!guest) throw apiError('GUEST_NOT_FOUND');
      guest.status = data.reason;
      return { guestId: guest.guestId, status: data.reason };
    }

    case 'removeGuest': {
      for (const session of mockDb.sessions) {
        const index = (session.guests || []).findIndex(g => g.guestId === data.guestId);
        if (index >= 0) {
          session.guests.splice(index, 1);
          return { guestId: data.guestId };
        }
      }
      throw apiError('GUEST_NOT_FOUND');
    }

    case 'listTemplates': {
      const canManage = user.role !== 'PLAYER';
      const trainers = Object.values(mockDb.users).filter(u => u.role !== 'PLAYER').map(u => ({ playerId: u.playerId, name: u.firstName + ' ' + u.lastName }));
      return { templates: mockDb.templates.filter(t => canManage || t.active), venues: [...mockDb.venues], trainers: canManage ? trainers : [] };
    }

    case 'saveTemplate': {
      if (user.role === 'PLAYER') throw apiError('FORBIDDEN');
      if (!mockDb.venues.includes(data.venue) || !data.startLocal || !data.endLocal || data.endLocal <= data.startLocal) throw apiError('INVALID_TEMPLATE_DATA');
      const { templateId, applyToExisting, ...fields } = data;
      const existing = mockDb.templates.find(t => t.templateId === templateId);
      if (existing && existing.weekdayIso !== data.weekdayIso) throw apiError('INVALID_TEMPLATE_DATA');
      let updatedSessions = 0;
      if (existing) {
        Object.assign(existing, fields);
        if (applyToExisting) {
          mockDb.sessions.filter(s => s.templateId === templateId && s.status === 'OPEN').forEach(s => {
            const trainer = Object.values(mockDb.users).find(u => u.playerId === data.trainerPlayerId);
            Object.assign(s, { venue: data.venue, startLocal: data.startLocal, endLocal: data.endLocal, audience: data.audience, groupName: data.groupName || '', trainerName: trainer ? trainer.firstName + ' ' + trainer.lastName : '' });
            updatedSessions++;
          });
        }
        return { templateId, updatedSessions, generatedCount: 0 };
      }
      const created = { templateId: 'tpl-demo-' + mockDb.templates.length, ...fields };
      mockDb.templates.push(created);
      return { templateId: created.templateId, updatedSessions, generatedCount: 4 };
    }

    case 'createSession': {
      if (user.role === 'PLAYER') throw apiError('FORBIDDEN');
      if (!data.dateLocal || !data.venue || !data.startLocal || !data.endLocal || data.endLocal <= data.startLocal) throw apiError('INVALID_SESSION_DATA');
      const sessionId = 'ses-demo-' + mockDb.sessions.length;
      mockDb.sessions.push({ sessionId, templateId: '', audience: data.audience || 'ADULT', groupName: (data.groupName || '').trim(), dateLocal: data.dateLocal, venue: data.venue, startLocal: data.startLocal, endLocal: data.endLocal, status: 'OPEN', confirmedCount: 0, registrations: {}, attendance: {}, attendanceMeta: {}, audit: [], guests: [], countsForRanking: data.countsForRanking !== false });
      mockDb.sessions.sort((a, b) => a.dateLocal.localeCompare(b.dateLocal));
      return { sessionId };
    }

    case 'updateSession': {
      if (user.role === 'PLAYER') throw apiError('FORBIDDEN');
      const session = mockDb.sessions.find(s => s.sessionId === data.sessionId);
      if (!session) throw apiError('SESSION_NOT_FOUND');
      if (session.status !== 'OPEN') throw apiError('SESSION_NOT_OPEN');
      if (!data.venue || !data.startLocal || !data.endLocal || data.endLocal <= data.startLocal) throw apiError('INVALID_SESSION_DATA');
      Object.assign(session, { venue: data.venue, startLocal: data.startLocal, endLocal: data.endLocal });
      return { sessionId: session.sessionId };
    }

    // Trainer- und Vereinswissen: invented articles, the same rules as the server (canUseKnowledge_)
    case 'listKnowledgeArticles':
    case 'saveKnowledgeArticle':
    case 'archiveKnowledgeArticle':
    case 'getKnowledgeHistory':
      return demoKnowledge(action, data, user);

    // Like handleGetTrainerSignups_: Jugendtermine des Jahres mit Trainer, ohne abgesagte (externe Prüfung B12)
    case 'getTrainerSignups': {
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      const year = String(data.year || '');
      if (!/^\d{4}$/.test(year)) throw apiError('INVALID_YEAR');
      const today = berlinToday();
      const names = new Map(Object.values(mockDb.users).map(u => [u.playerId, u.firstName + ' ' + u.lastName]));
      const entries = mockDb.sessions
        .filter(s => s.audience === 'YOUTH' && s.status !== 'CANCELED' && s.dateLocal.startsWith(year))
        .flatMap(s => {
          const template = mockDb.templates.find(t => t.templateId === s.templateId);
          const trainerId = template && template.trainerPlayerId;
          return trainerId ? [{ dateLocal: s.dateLocal, startLocal: s.startLocal, endLocal: s.endLocal, venue: s.venue, name: names.get(trainerId) || '', done: s.dateLocal < today }] : [];
        })
        .sort((a, b) => a.dateLocal.localeCompare(b.dateLocal) || a.startLocal.localeCompare(b.startLocal));
      const totals = new Map();
      entries.forEach(entry => {
        const total = totals.get(entry.name) || { name: entry.name, done: 0, planned: 0 };
        total[entry.done ? 'done' : 'planned']++;
        totals.set(entry.name, total);
      });
      return { year, entries, totals: [...totals.values()].sort((a, b) => a.name.localeCompare(b.name, 'de')) };
    }

    case 'getSystemHealth': {
      return { status: 'ATTENTION_REQUIRED', allTablesPresent: true, missingTables: [], unresolvedCloseBatches: 0, outbox: { pending: 2, sending: 0, stuck: 0, failed: 0 },
        oldestPendingAt: new Date(Date.now() - 20 * 60000).toISOString(), jobs: demoJobs(), cacheWritable: true, timestamp: new Date().toISOString() };
    }

    default:
      throw apiError('UNKNOWN_ACTION');
  }
}
