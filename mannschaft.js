// Mannschaft: Spieltage, unverbindliche Vorabfrage, Aufstellung und Spielpraxis (docs/MANNSCHAFTSMODUL-KONZEPT.md).
// Nur sichtbar mit dem Schalter "mannschaft". Der Server prüft Schalter und Rechte selbst, die App bietet nur an.
// Läuft nach app.js und nutzt dessen Helfer: callApi, cachedRead, esc, showToast, berlinToday, navigate, ERROR_MESSAGES.

const TEAM_ACTIONS = new Set(['getTeamOverview', 'setMatchAvailability', 'saveLineup', 'publishLineup', 'confirmLineupPlayed',
  'setPlayerRating', 'saveTeamMember', 'importNuligaSchedule', 'updateMatchday', 'listTeams', 'saveTeam', 'listTeamCandidates', 'importTeamPlanning', 'computeTeamStrength']);
const TEAM_CHOICE_KEY = 'bms_team_id';

Object.assign(ERROR_MESSAGES, {
  TEAM_NOT_FOUND: 'Es gibt noch keine Mannschaft in der App.',
  TEAM_REQUIRED: 'Bitte wähle eine Mannschaft.',
  NOT_IN_SQUAD: 'Du stehst nicht im Kader dieser Mannschaft.',
  MATCHDAY_NOT_FOUND: 'Diesen Spieltag gibt es nicht mehr.',
  MATCHDAY_CLOSED: 'Dieser Spieltag ist abgeschlossen oder abgesagt. Nichts wurde gespeichert.',
  MATCHDAY_PAST: 'Der Spieltag ist vorbei. Nichts wurde gespeichert.',
  MATCHDAY_NOT_PLAYED: 'Der Spieltag war noch nicht. Bestätigen geht erst danach.',
  LINEUP_INVALID: 'Die Aufstellung verstößt gegen eine Regel. Nichts wurde gespeichert.',
  LINEUP_NOT_READY: 'Erst eine Aufstellung speichern, dann veröffentlichen.',
  LINEUP_NOT_PUBLISHED: 'Erst veröffentlichen, dann als gespielt bestätigen.',
  NULIGA_URL_MISSING: 'Für die Mannschaft ist kein nuLiga-Link hinterlegt.',
  NULIGA_UNREACHABLE: 'nuLiga war nicht erreichbar. Bitte später noch einmal.',
  NULIGA_NO_GAMES: 'Auf der nuLiga-Seite steht kein Spiel unserer Mannschaft.',
  INVALID_LEVEL: 'Die Stärke geht von 1 bis 5.',
  INVALID_TEAM_NAME: 'Bitte einen Namen für die Mannschaft eingeben.',
  TEAM_NAME_TAKEN: 'Eine Mannschaft mit diesem Namen gibt es schon.',
  INVALID_NULIGA_URL: 'Der nuLiga-Link muss mit https:// beginnen und auf liga.nu zeigen.',
  INVALID_WHATSAPP_URL: 'Der WhatsApp-Link muss so aussehen: https://chat.whatsapp.com/…',
  INVALID_MINIMUM: 'Die Mindestzahl geht von 0 bis 8.',
  INVALID_SEASON: 'Die Saison bitte so schreiben: 2026-27.',
  TOO_MANY_LINKS: 'Höchstens 4 frühere Saisons.',
  CATEGORY_REQUIRED: 'Bitte Herr oder Dame wählen.',
  PLAYER_NOT_FOUND: 'Dieses Mitglied gibt es nicht oder es ist nicht aktiv.',
  PLANNING_NOT_CONFIGURED: 'Die Spieltagsplanung ist noch nicht verbunden (Skripteigenschaft SPIELTAGSPLANUNG_ID).',
  PLANNING_UNREADABLE: 'Die Spieltagsplanung ist für die App nicht lesbar. Bitte Freigabe prüfen.',
  PLANNING_LAYOUT: 'Der Tab sieht anders aus als erwartet. Bitte den Namen des Tabs prüfen.',
  IMPORT_BLOCKED: 'Erst alle Namen zuordnen, dann übernehmen. Nichts wurde gespeichert.',
  VENUE_NOT_FOUND: 'Diese Halle gibt es nicht mehr. Bitte neu wählen.',
  INVALID_VENUE: 'Hallenname bis 80 und Adresse bis 120 Zeichen, ohne = + - @ am Anfang.',
  INVALID_TIME: 'Die Uhrzeit bitte so: 09:30.',
  INVALID_MEETING_DATE: 'Die Besprechung muss vor oder am Spieltag sein.',
  VERSION_CONFLICT: 'Jemand hat den Spieltag gerade geändert. Bitte noch einmal öffnen und neu eintragen.'
});

const TEAM_IMPORT_PROBLEMS = {
  NAME_AMBIGUOUS: 'mehrere Mitglieder passen',
  NAME_UNKNOWN: 'kein Mitglied gefunden',
  CATEGORY_MISSING: 'Herr oder Dame fehlt in Stammdaten_Spieler',
  DATE_MISSING: 'Datum fehlt',
  DATE_DIFFERS: 'Datum im Kopf weicht ab, genommen wird Spieltage_Saison',
  UNKNOWN_ROW: 'Zeile nicht erkannt'
};

const TEAM_ANSWERS = { YES: 'Ja', MAYBE: 'Vielleicht', NO: 'Nein' };
const TEAM_ART = { E: 'Einzel', D: 'Doppel', X: 'Mixed' };
const TEAM_STATE_TEXT = {
  OPEN: 'Vorabfrage läuft',
  DRAFT: 'Aufstellung in Arbeit',
  PUBLISHED: 'Aufstellung steht',
  CONFIRMED: 'Gespielt'
};

// page: null Übersicht, 'md:<id>' Spieltag, 'squad' Kader, 'settings' Mannschaft bearbeiten, 'new' neue Mannschaft
const team = { teams: null, canCreate: false, teamId: null, data: null, page: null, section: 'days', candidates: null, fixtureIdx: 0, draft: null, warnings: [],
  importPreview: null, importNames: {}, importTab: '2026/2027' };

// --- Laden und Navigation ---

function storedTeamId() {
  try { return localStorage.getItem(TEAM_CHOICE_KEY); } catch { return null; }
}

function storeTeamId(teamId) {
  try { localStorage.setItem(TEAM_CHOICE_KEY, teamId); } catch { /* nur eine Bequemlichkeit */ }
}

async function loadTeam() {
  const body = document.getElementById('teamBody');
  if (!team.data) body.innerHTML = '<p class="settings-note">Lädt …</p>';
  try {
    const list = await callApi('listTeams');
    team.teams = list.teams;
    team.canCreate = list.canCreate;
    const known = id => team.teams.some(t => t.teamId === id);
    if (!known(team.teamId)) {
      const stored = storedTeamId();
      const first = team.teams.find(t => t.active);
      team.teamId = known(stored) ? stored : (first ? first.teamId : null);
      team.data = null;
    }
    if (!team.teamId) {
      team.data = null;
      renderTeam();
      return;
    }
    await cachedRead('getTeamOverview', { teamId: team.teamId }, data => {
      if (data.team.teamId !== team.teamId) return;
      team.data = data;
      renderTeam();
    }, { always: true, slot: 'getTeamOverview' });
    if (team.page === 'squad' && team.data && team.data.canPlan) await loadCandidates();
  } catch (err) {
    body.innerHTML = `<p class="settings-note" role="alert">${esc(err.message)}</p>`;
  }
}

async function loadCandidates() {
  try {
    team.candidates = (await callApi('listTeamCandidates', { teamId: team.teamId })).players;
  } catch (err) {
    team.candidates = [];
    showToast(err.message);
  }
  renderTeam();
}

function openTeamPage(page) {
  navigate(() => {
    team.page = page;
    team.fixtureIdx = 0;
    team.draft = null;
    team.warnings = [];
    renderTeam();
  });
  if (page === 'squad') {
    team.candidates = null;
    loadCandidates();
  }
}

function chooseTeam(teamId) {
  if (team.draft && team.draft.dirty && !window.confirm('Die Aufstellung ist nicht gespeichert. Trotzdem wechseln?')) return;
  team.teamId = teamId;
  team.data = null;
  team.page = null;
  team.draft = null;
  storeTeamId(teamId);
  history.replaceState(navSnapshot(), '');
  loadTeam();
}

function renderTeam() {
  const body = document.getElementById('teamBody');
  if (team.page === 'new') {
    body.innerHTML = `<button class="orga-back" data-team-back>${ico('back')} Zurück</button>${teamFormHtml(null)}`;
    return;
  }
  if (!team.teamId) {
    body.innerHTML = team.canCreate
      ? `<p class="settings-note">Es gibt noch keine Mannschaft. Lege die erste an.</p>${teamFormHtml(null)}`
      : '<p class="settings-note">Es gibt noch keine Mannschaft in der App.</p>';
    return;
  }
  if (!team.data) return;
  const switcher = teamSwitcherHtml();
  const md = team.page && team.page.startsWith('md:') && team.data.matchdays.find(m => m.matchdayId === team.page.substring(3));
  if (md) body.innerHTML = switcher + matchdayPageHtml(md);
  else if (team.page === 'squad' && team.data.canPlan) body.innerHTML = switcher + squadPageHtml();
  else if (team.page === 'settings' && team.data.canPlan) body.innerHTML = switcher + `<button class="orga-back" data-team-back>${ico('back')} Zurück</button>${teamFormHtml(team.data)}${team.data.isAdmin ? importHtml() : ''}`;
  else body.innerHTML = switcher + overviewHtml();
}

// Mehrere Mannschaften: eigene zuerst, Wahl bleibt auf dem Gerät gemerkt
function teamSwitcherHtml() {
  const visible = (team.teams || []).filter(t => t.active || t.teamId === team.teamId);
  if (visible.length < 2) return '';
  return `<div class="team-tabs team-switch" role="group" aria-label="Mannschaft">${visible.map(t =>
    `<button class="team-tab" aria-pressed="${t.teamId === team.teamId}" data-team-switch="${esc(t.teamId)}">${esc(t.name)}${t.isMember || t.canPlan ? '' : ' <small>(nur Spielplan)</small>'}${t.active ? '' : ' <small>(stillgelegt)</small>'}</button>`).join('')}</div>`;
}

// --- Hilfen ---

function teamDate(iso, withYear = false) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.toLocaleDateString('de-DE', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit', ...(withYear ? { year: 'numeric' } : {}) });
}

function memberName(playerId) {
  const m = (team.data.members || []).find(x => x.playerId === playerId);
  return m ? m.name : 'Unbekannt';
}

function practiceOf(playerId) {
  return (team.data.practice || []).find(p => p.playerId === playerId) || { games: 0, yes: 0, E: 0, D: 0, X: 0 };
}

function ratingOf(playerId, art) {
  const r = (team.data.ratings || []).find(x => x.playerId === playerId && x.discipline === art);
  return r ? r.level : null;
}

// Wie sicher eine vorgeschlagene Stufe ist, aus der 80-%-Spanne (web/spielstaerke.html, Formel 7)
function strengthCertainty(sug) {
  const low = sug.levelLow || sug.level;
  const high = sug.levelHigh || sug.level;
  const width = high - low;
  if (width <= 1) return '(recht sicher)';
  return `(${width === 2 ? 'mittel' : 'unsicher'}, ${low}–${high})`;
}

// Vorschlag aus nuLiga (nur Planer bekommen ihn vom Server)
function strengthOf(playerId, art) {
  return (team.data.strength || []).find(x => x.playerId === playerId && x.discipline === art) || null;
}

// Grün wenig gespielt, gelb Mitte, rot viel, wie die Spalte „Spielpraxis" im alten Sheet
function practiceColor(games) {
  const all = (team.data.practice || []).map(p => p.games);
  const min = Math.min(...all, games);
  const max = Math.max(...all, games);
  const t = max === min ? 0.5 : (games - min) / (max - min);
  return t < 0.34 ? 'team-low' : t < 0.67 ? 'team-mid' : 'team-high';
}

function nextMatchday() {
  const today = berlinToday();
  return team.data.matchdays.find(m => m.date >= today && m.status !== 'CANCELED' && m.status !== 'MOVED');
}

function myGames(md) {
  const games = [];
  md.fixtures.forEach(f => (f.lineup || []).forEach(l => {
    if (l.playerId === state.currentUser.playerId) {
      const slot = team.data.slots.find(s => s.slot === l.slot);
      games.push(`${slot ? slot.name : l.slot} gegen ${f.opponent}`);
    }
  }));
  return games;
}

function venueLine(md) {
  const parts = [];
  if (md.homeDay) parts.push('Heimspieltag');
  else if (md.host) parts.push('Ausrichter ' + md.host);
  if (md.venue) parts.push(md.venue.name + (md.venue.address ? ', ' + md.venue.address : ''));
  if (md.meetTime) parts.push('Treffen ' + md.meetTime + ' Uhr');
  return parts.join(' · ');
}

// --- Kalender: kommende Spieltage als .ics mit zwei Erinnerungen (Wunsch des Nutzers, 01.12.2026) ---

const TEAM_CALENDAR = Object.freeze({
  REMIND_AT: '18:00',
  // Die Adresse, unter der die App gerade läuft (live oder Test-App)
  APP_URL: typeof location !== 'undefined' ? location.origin + location.pathname.replace(/[^/]*$/, '') : ''
});

function calendarMatchdays(d) {
  const today = berlinToday();
  return d.matchdays.filter(m => m.date >= today && m.status !== 'CANCELED' && m.status !== 'MOVED');
}

// Ortszeit Berlin -> UTC, mit Sommer- und Winterzeit
function berlinToUtc(dateIso, time) {
  const [y, mo, d] = dateIso.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const offsetAt = instant => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
      .formatToParts(new Date(instant)).filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - instant;
  };
  return new Date(guess - offsetAt(guess - offsetAt(guess)));
}

function icsStamp(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function icsText(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

// Zeilen über 75 Zeichen werden nach RFC 5545 umbrochen
function icsFold(line) {
  const out = [];
  let rest = line;
  while (rest.length > 74) { out.push(rest.slice(0, 74)); rest = ' ' + rest.slice(74); }
  out.push(rest);
  return out.join('\r\n');
}

function addDays(dateIso, n) {
  const [y, m, d] = dateIso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().substring(0, 10);
}

// Montag vor dem Spieltag. Ist der Spieltag selbst ein Montag, der Montag eine Woche vorher.
function mondayBefore(dateIso) {
  const [y, m, d] = dateIso.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
  return addDays(dateIso, -(weekday === 1 ? 7 : weekday - 1));
}

// Erinnerung als Abstand zum Beginn, das verstehen die meisten Kalender (absolute Zeiten nicht alle)
function icsAlarm(start, remindAt, text) {
  const minutes = Math.round((start.getTime() - remindAt.getTime()) / 60000);
  if (minutes <= 0) return [];
  return ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(text), `TRIGGER:-PT${minutes}M`, 'END:VALARM'];
}

function teamCalendarIcs(d, now = new Date()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SV Union Lohne//BadApp Mannschaft//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:' + icsText('Badminton ' + d.team.name)];
  calendarMatchdays(d).forEach(md => {
    const starts = md.fixtures.map(f => f.start).filter(t => /^\d{1,2}:\d{2}$/.test(t)).sort();
    const startTime = md.meetTime || starts[0] || '10:00';
    const start = berlinToUtc(md.date, startTime);
    const lastStart = starts.length ? berlinToUtc(md.date, starts[starts.length - 1]) : start;
    const end = new Date(Math.max(start.getTime(), lastStart.getTime()) + 2 * 3600000);
    const title = `Badminton: ${md.number ? md.number + '. Spieltag' : 'Spieltag'}${md.rescheduled ? ' (verlegtes Spiel)' : ''} ${d.team.name}${md.homeDay ? ' (Heim)' : ''}`;
    const games = md.fixtures.map(f => `${f.start ? f.start + ' ' : ''}${f.home ? 'gegen' : 'bei'} ${f.opponent}`);
    const place = md.venue ? [md.venue.name, md.venue.address].filter(Boolean).join(', ') : (md.homeDay ? '' : md.host ? 'bei ' + md.host : '');
    const description = [...games, md.meetTime ? 'Treffen ' + md.meetTime + ' Uhr' : '',
      'Aufstellung wird am ' + teamDate(md.meetingDate) + ' besprochen.', 'Zu- und Absage in der BadApp' + (TEAM_CALENDAR.APP_URL ? ': ' + TEAM_CALENDAR.APP_URL : '.')].filter(Boolean).join('\n');
    const monday = mondayBefore(md.date);
    const dayBefore = addDays(md.date, -1);
    const alarms = [...icsAlarm(start, berlinToUtc(monday, TEAM_CALENDAR.REMIND_AT), `Am ${teamDate(md.date)} ist Spieltag. Hast du Zeit? Bitte in der BadApp antworten.`),
      ...(dayBefore !== monday ? icsAlarm(start, berlinToUtc(dayBefore, TEAM_CALENDAR.REMIND_AT), `Morgen ist Spieltag: ${games.join(', ')}`) : [])];
    lines.push('BEGIN:VEVENT', `UID:${md.matchdayId}@badapp-union-lohne`, 'DTSTAMP:' + icsStamp(now),
      'DTSTART:' + icsStamp(start), 'DTEND:' + icsStamp(end), 'SUMMARY:' + icsText(title),
      ...(place ? ['LOCATION:' + icsText(place)] : []), 'DESCRIPTION:' + icsText(description), ...(TEAM_CALENDAR.APP_URL ? ['URL:' + TEAM_CALENDAR.APP_URL] : []),
      ...alarms, 'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.map(icsFold).join('\r\n') + '\r\n';
}

function downloadTeamCalendar() {
  const text = teamCalendarIcs(team.data);
  const name = 'spieltage-' + team.data.team.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.ics';
  const blob = new Blob([text], { type: 'text/calendar;charset=utf-8' });
  // Am Handy öffnet das Teilen-Menü den Kalender direkt, sonst wird die Datei geladen
  const file = typeof File === 'function' ? new File([blob], name, { type: 'text/calendar' }) : null;
  if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: 'Spieltage ' + team.data.team.name }).catch(() => {});
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  showToast('Kalenderdatei geladen. Öffne sie, um die Spieltage zu übernehmen.', 6000);
}

// --- Übersicht ---

// Navigation 2.0, Phase 4 (DECISIONS 34): Spieltage, Kader, Statistik and Verwaltung instead of one long page.
// Switching needs no history entry, like Erfolge; the choice stays while the app is open.
function teamSections(d) {
  const sections = [['days', 'Spieltage']];
  if ((d.members || []).length || d.canPlan) sections.push(['squad', 'Kader']);
  if (d.practice || d.canPlan) sections.push(['stats', 'Statistik']);
  if (d.canPlan) sections.push(['admin', 'Verwaltung']);
  return sections;
}

function overviewHtml() {
  const d = team.data;
  const sections = teamSections(d);
  if (!sections.some(([key]) => key === team.section)) team.section = 'days';
  const head = `
    <div class="team-head">
      <div><h3 class="team-title">${esc(d.team.name)}</h3>${d.team.league ? `<p class="settings-note">${esc(d.team.league)}</p>` : ''}</div>
      ${d.whatsappGroupUrl ? `<a class="btn btn-secondary team-wa" href="${esc(d.whatsappGroupUrl)}" target="_blank" rel="noopener">WhatsApp-Gruppe</a>` : ''}
    </div>`;
  const switcher = sections.length > 1
    ? `<div class="ranking-tabs team-sections" role="group" aria-label="Bereich">${sections.map(([key, label]) =>
        `<button type="button" data-team-section="${key}" aria-pressed="${team.section === key}">${label}</button>`).join('')}</div>`
    : '';
  const body = { days: teamDaysHtml, squad: teamSquadHtml, stats: teamStatsHtml, admin: plannerToolsHtml }[team.section]();
  return head + switcher + body;
}

function teamDaysHtml() {
  const d = team.data;
  const next = nextMatchday();
  const rest = d.matchdays.filter(m => m !== next);
  const parts = [];
  if (!d.isMember && !d.canPlan) parts.push('<p class="settings-note">Du stehst nicht im Kader. Du siehst den Spielplan.</p>');
  parts.push(next ? matchdayCardHtml(next, true) : '<p class="settings-note">Kein Spieltag geplant.</p>');
  if (rest.length) {
    parts.push(`<h3 class="team-sub">Alle Spieltage</h3><ul class="team-list">${rest.map(matchdayRowHtml).join('')}</ul>`);
  }
  if (calendarMatchdays(d).length) {
    parts.push(`<div class="team-calendar">
      <button class="btn btn-secondary" id="teamCalendarBtn">Spieltage in meinen Kalender</button>
      <p class="settings-note">Legt alle kommenden Spieltage als Termine an, mit Erinnerung am Montag davor und am Tag davor,
        jeweils um ${TEAM_CALENDAR.REMIND_AT} Uhr. Ändert sich ein Termin, einfach noch einmal übernehmen.</p>
    </div>`);
  }
  return parts.join('');
}

// Who is in the squad, for everybody in it; planners change it on the page Kader bearbeiten
function teamSquadHtml() {
  const d = team.data;
  const members = d.members || [];
  const roleText = { CAPTAIN: 'Mannschaftsführer', RESERVE: 'Ersatz' };
  const group = (cat, title) => {
    const list = members.filter(m => m.category === cat);
    if (!list.length) return '';
    return `<p class="team-group">${title}</p><ul class="team-squad">${list.map(m => `<li class="team-squad-row">
      <span class="team-squad-name">${esc(m.name)}</span>${roleText[m.role] ? `<span class="team-chip">${roleText[m.role]}</span>` : ''}</li>`).join('')}</ul>`;
  };
  const list = group('M', 'Herren') + group('W', 'Damen') || '<p class="settings-note">Noch niemand im Kader.</p>';
  return `<h3 class="team-sub">Kader (${members.length})</h3>${list}
    ${d.canPlan ? '<button class="btn btn-secondary claim-wide" data-team-page="squad">Kader bearbeiten</button>' : ''}`;
}

function teamStatsHtml() {
  const d = team.data;
  const parts = [];
  if (d.practice) parts.push(practiceHtml());
  // Spielstärke only for planners (DECISIONS 30), the server sends it only to them
  if (d.canPlan) parts.push(ratingsHtml());
  return parts.join('') || '<p class="settings-note">Noch keine Statistik.</p>';
}

function matchdayRowHtml(md) {
  const mine = md.mine && md.mine.answer ? `<span class="team-chip team-${md.mine.answer.toLowerCase()}">${TEAM_ANSWERS[md.mine.answer]}</span>` : '';
  const results = md.fixtures.filter(f => f.result).map(f => `${f.result} ${f.opponent}`).join(', ');
  const status = md.status === 'CANCELED' ? 'Abgesagt' : md.status === 'MOVED' ? 'Verschoben' : (results || TEAM_STATE_TEXT[md.lineupState] || '');
  return `<li><button class="team-row" data-team-open="${esc(md.matchdayId)}">
      <span class="team-row-date">${md.number ? esc(md.number) + '. ' : ''}${esc(teamDate(md.date))}${md.rescheduled ? '<small>verlegt</small>' : ''}</span>
      <span class="team-row-text">${esc(md.fixtures.map(f => f.opponent).join(' · ') || 'Begegnungen folgen')}<small>${esc(status)}</small></span>
      ${mine}
    </button></li>`;
}

function matchdayCardHtml(md, withOpen) {
  const published = md.lineupState === 'PUBLISHED' || md.lineupState === 'CONFIRMED';
  const past = md.date < berlinToday();
  const closed = md.status === 'CANCELED' || md.lineupState === 'CONFIRMED';
  let action = '';
  if (md.status === 'CANCELED') {
    action = '<p class="team-note">Dieser Spieltag ist abgesagt.</p>';
  } else if (md.mine && !published && !past) {
    action = `
      <p class="team-question">Hättest du Zeit?</p>
      ${answerButtonsHtml(md)}
      <p class="team-note">Unverbindlich. Die Aufstellung wird am ${esc(teamDate(md.meetingDate))} besprochen.</p>`;
  } else if (md.mine && published && !closed) {
    const games = myGames(md);
    action = games.length
      ? `<p class="team-playing">Du spielst: ${games.map(esc).join(', ')}</p>`
      : `<p class="team-note">Diesmal nicht aufgestellt. Mitfahren und anfeuern ist willkommen.</p>
         <p class="team-question">Ich fahre mit</p>${tripButtonsHtml(md)}`;
  }
  return `
    <article class="session-card team-card">
      <div class="team-card-top">
        <span class="team-chip">${md.number ? esc(md.number) + '. Spieltag' : 'Spieltag'}${md.rescheduled ? ' · verlegtes Spiel' : ''}</span>
        <span class="team-state">${esc(TEAM_STATE_TEXT[md.lineupState] || '')}</span>
      </div>
      <h3 class="team-date">${esc(teamDate(md.date, true))}</h3>
      ${venueLine(md) ? `<p class="team-venue">${esc(venueLine(md))}</p>` : ''}
      <ul class="team-fixtures">${md.fixtures.map(f => `
        <li><span>${esc(f.start || '')}</span><span>${f.home ? 'gegen' : 'bei'} ${esc(f.opponent)}</span>${f.result ? `<strong>${esc(f.result)}</strong>` : ''}</li>`).join('')}
      </ul>
      ${action}
      ${published ? lineupReadHtml(md) : ''}
      ${withOpen && (team.data.canPlan || md.availability) ? `<button class="btn btn-secondary team-more" data-team-open="${esc(md.matchdayId)}">${team.data.canPlan ? 'Planen' : 'Wer hätte Zeit'}</button>` : ''}
    </article>`;
}

function answerButtonsHtml(md) {
  const current = md.mine ? md.mine.answer : '';
  return `<div class="team-answers" role="group" aria-label="Hättest du Zeit?">${['YES', 'MAYBE', 'NO'].map(a =>
    `<button class="btn team-answer${current === a ? ' is-on' : ''}" aria-pressed="${current === a}" data-team-answer="${a}" data-md="${esc(md.matchdayId)}">${TEAM_ANSWERS[a]}</button>`).join('')}</div>`;
}

function tripButtonsHtml(md) {
  const current = md.mine ? md.mine.joinsTrip : '';
  return `<div class="team-answers" role="group" aria-label="Ich fahre mit">${[['YES', 'Ja'], ['NO', 'Nein']].map(([v, label]) =>
    `<button class="btn team-answer${current === v ? ' is-on' : ''}" aria-pressed="${current === v}" data-team-trip="${v}" data-md="${esc(md.matchdayId)}">${label}</button>`).join('')}</div>`;
}

function lineupReadHtml(md) {
  return md.fixtures.map(f => {
    if (!f.lineup || !f.lineup.length) return '';
    const rows = team.data.slots.map(s => {
      const names = f.lineup.filter(l => l.slot === s.slot).sort((a, b) => a.position - b.position).map(l => l.name);
      return names.length ? `<li><span>${esc(s.name)}</span><span>${esc(names.join(' / '))}</span></li>` : '';
    }).join('');
    return `<details class="team-lineup-read"><summary>Aufstellung gegen ${esc(f.opponent)}</summary><ul>${rows}</ul></details>`;
  }).join('');
}

function practiceHtml() {
  const members = team.data.members || [];
  const max = Math.max(1, ...(team.data.practice || []).map(p => p.games));
  const group = (cat, title) => {
    const list = members.filter(m => m.category === cat);
    if (!list.length) return '';
    return `<p class="team-group">${title}</p>` + list.map(m => {
      const p = practiceOf(m.playerId);
      return `<div class="team-bar-row">
        <span>${esc(m.name)}</span>
        <span class="team-bar"><i class="${practiceColor(p.games)}" style="width:${(p.games / max) * 100}%"></i></span>
        <span class="team-bar-num"><strong>${p.games}</strong> · ${p.yes}× Ja</span>
      </div>`;
    }).join('');
  };
  return `<section class="team-practice">
      <h3 class="team-sub">Spielpraxis der Saison</h3>
      <p class="settings-note">Gespielte Spiele und wie oft jemand Zeit hatte. Damit jeder zum Zug kommt.</p>
      ${group('M', 'Herren')}${group('W', 'Damen')}
    </section>`;
}

function plannerToolsHtml() {
  return `<section class="team-tools">
      <h3 class="team-sub">Verwaltung</h3>
      <div class="team-tool-buttons">
        <button class="btn btn-secondary" data-team-page="settings">Mannschaft bearbeiten</button>
        <button class="btn btn-secondary" id="teamImportBtn">Spielplan aus nuLiga holen</button>
        ${team.canCreate ? '<button class="btn btn-secondary" data-team-page="new">Neue Mannschaft anlegen</button>' : ''}
      </div>
      <p class="settings-note">nuLiga holt neue und geänderte Termine. Antworten und Aufstellungen bleiben erhalten.</p>
    </section>`;
}

// --- Kader ---

function squadPageHtml() {
  const d = team.data;
  const members = d.members || [];
  const roleText = { PLAYER: 'Spieler', RESERVE: 'Ersatz', CAPTAIN: 'Mannschaftsführer' };
  const row = m => {
    // Den Mannschaftsführer ernennt und ändert nur ein Admin
    const role = d.isAdmin
      ? `<select data-team-role="${esc(m.playerId)}" aria-label="Rolle von ${esc(m.name)}">${['PLAYER', 'RESERVE', 'CAPTAIN'].map(r =>
          `<option value="${r}"${m.role === r ? ' selected' : ''}>${roleText[r]}</option>`).join('')}</select>`
      : m.role === 'CAPTAIN'
        ? '<span class="team-chip">Mannschaftsführer</span>'
        : `<select data-team-role="${esc(m.playerId)}" aria-label="Rolle von ${esc(m.name)}">${['PLAYER', 'RESERVE'].map(r =>
            `<option value="${r}"${m.role === r ? ' selected' : ''}>${roleText[r]}</option>`).join('')}</select>`;
    const remove = m.role === 'CAPTAIN' && !d.isAdmin ? '' : `<button class="team-link" data-team-remove="${esc(m.playerId)}">Aus dem Kader nehmen</button>`;
    return `<li class="team-squad-row">
      <span class="team-squad-name">${esc(m.name)}</span>
      <select data-team-cat="${esc(m.playerId)}" aria-label="Herr oder Dame: ${esc(m.name)}">
        <option value="M"${m.category === 'M' ? ' selected' : ''}>Herr</option><option value="W"${m.category === 'W' ? ' selected' : ''}>Dame</option></select>
      ${role}${remove}
    </li>`;
  };
  const candidates = team.candidates;
  const addForm = candidates === null
    ? '<p class="settings-note">Mitglieder werden geladen …</p>'
    : candidates.length
      ? `<div class="team-add">
          <select id="teamAddPlayer" aria-label="Mitglied"><option value="">Mitglied wählen</option>${candidates.map(p => `<option value="${esc(p.playerId)}">${esc(p.name)}</option>`).join('')}</select>
          <select id="teamAddCat" aria-label="Herr oder Dame"><option value="">Herr/Dame</option><option value="M">Herr</option><option value="W">Dame</option></select>
          <button class="btn btn-primary" id="teamAddBtn">Aufnehmen</button>
        </div>`
      : '<p class="settings-note">Alle aktiven Mitglieder sind schon im Kader.</p>';
  const former = d.formerMembers || [];
  return `<button class="orga-back" data-team-back>${ico('back')} Zurück</button>
    <h3 class="team-sub">Kader ${esc(d.team.name)}</h3>
    <p class="settings-note">Herr oder Dame zählt nur für die Plätze in der Aufstellung. Wer den Kader verlässt, bleibt mit seinen Spielen in der Statistik.</p>
    <ul class="team-squad">${members.map(row).join('') || '<li class="settings-note">Noch niemand im Kader.</li>'}</ul>
    <h3 class="team-sub">Mitglied aufnehmen</h3>
    ${addForm}
    ${former.length ? `<h3 class="team-sub">Früher im Kader</h3><ul class="team-squad">${former.map(m => `<li class="team-squad-row">
        <span class="team-squad-name">${esc(m.name)}</span>
        <button class="team-link" data-team-readd="${esc(m.playerId)}" data-cat="${esc(m.category)}">Wieder aufnehmen</button></li>`).join('')}</ul>` : ''}`;
}

// --- Mannschaft anlegen oder bearbeiten ---

function teamFormHtml(d) {
  const isNew = !d;
  const s = d ? (d.settings || {}) : {};
  const t = d ? d.team : {};
  const canRename = isNew || d.isAdmin;
  const field = (id, label, value, attrs = '') => `<label class="team-field"><span>${label}</span><input id="${id}" value="${esc(value || '')}" ${attrs}></label>`;
  return `<section class="team-form">
      <h3 class="team-sub">${isNew ? 'Neue Mannschaft' : 'Mannschaft bearbeiten'}</h3>
      ${field('teamFormName', 'Name', t.name, `maxlength="60" ${canRename ? '' : 'disabled'} placeholder="SV Union Lohne 2"`)}
      ${canRename ? '' : '<p class="settings-note">Den Namen ändert ein Admin.</p>'}
      ${field('teamFormLeague', 'Liga', t.league, 'maxlength="60" placeholder="Bezirksliga"')}
      ${isNew ? '' : `
      ${field('teamFormSeason', 'Saison', s.leagueSeasonId, 'maxlength="7" placeholder="2026-27"')}
      ${field('teamFormNuliga', 'nuLiga-Link der Staffel', s.nuligaUrl, 'type="url" placeholder="https://…liga.nu/…groupPage?…"')}
      ${field('teamFormNuligaName', 'Name in nuLiga', s.nuligaTeamName, 'maxlength="60" placeholder="SV Union Lohne 1"')}
      <label class="team-field"><span>nuLiga-Links früherer Saisons (für die Spielstärke, einer pro Zeile)</span>
        <textarea id="teamFormHistory" rows="3" placeholder="https://…liga.nu/…groupPage?…">${esc((s.nuligaHistoryUrls || []).join('\n'))}</textarea></label>
      ${field('teamFormWhatsapp', 'WhatsApp-Gruppe (Einladungslink)', d.whatsappGroupUrl, 'type="url" placeholder="https://chat.whatsapp.com/…"')}
      <p class="settings-note">Den WhatsApp-Link sieht nur der Kader.</p>
      <div class="team-form-row">
        ${field('teamFormMinMen', 'Mindestens Herren', t.minMen, 'type="number" min="0" max="8" inputmode="numeric"')}
        ${field('teamFormMinWomen', 'Mindestens Damen', t.minWomen, 'type="number" min="0" max="8" inputmode="numeric"')}
      </div>`}
      <div class="action-buttons"><button class="btn btn-primary" id="${isNew ? 'teamCreateBtn' : 'teamSettingsSaveBtn'}">${isNew ? 'Anlegen' : 'Speichern'}</button></div>
      ${!isNew && d.isAdmin ? '<button class="team-link team-danger" id="teamRetireBtn">Mannschaft stilllegen</button><p class="settings-note">Stilllegen löscht nichts. Spieltage, Aufstellungen und Spielpraxis bleiben erhalten.</p>' : ''}
    </section>`;
}

// --- Übernahme aus der Google-Tabelle „Spieltagsplanung“ (nur Admins, einmalig) ---

function importHtml() {
  const p = team.importPreview;
  const people = [...(team.data.members || []), ...(team.candidates || [])];
  const nameRows = p ? p.names.filter(n => !n.playerId || team.importNames[n.name]).map(n => `
      <li class="team-squad-row"><span class="team-squad-name">${esc(n.name)}</span>
        <select data-team-import-name="${esc(n.name)}" aria-label="Mitglied für ${esc(n.name)}">
          <option value="">Mitglied wählen</option>
          ${people.map(m => `<option value="${esc(m.playerId)}"${team.importNames[n.name] === m.playerId ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}
        </select></li>`).join('') : '';
  const hints = p ? p.problems.filter(x => x.code !== 'NAME_AMBIGUOUS' && x.code !== 'NAME_UNKNOWN')
    .map(x => `${x.name || (x.date ? teamDate(x.date) : 'Spalte ' + (x.column || x.row))}: ${TEAM_IMPORT_PROBLEMS[x.code] || x.code}`) : [];
  const warnings = p ? p.warnings.map(w => `${teamDate(w.date)} gegen ${w.opponent}: ${w.code}`) : [];
  const open = p ? p.names.filter(n => !n.playerId && !team.importNames[n.name]).length : 0;
  const summary = p ? `<ul class="team-import-summary">
      <li>${p.membersAdded.length} in den Kader</li>
      <li>${p.matchdaysFound} Spieltage schon da, ${p.matchdaysCreated} neu, ${p.fixturesCreated} neue Begegnungen</li>
      <li>${p.answers} Antworten, ${p.lineupPlaces} Plätze in Aufstellungen</li>
      <li>${p.confirmed} gespielte Spieltage zählen sofort zur Spielpraxis</li>
      ${(p.movedFixtures || []).map(m => `<li>${esc(m.opponent)}: in der Tabelle am ${esc(teamDate(m.date))}, in nuLiga am ${esc(teamDate(m.to))}. Die Aufstellung kommt zum nuLiga-Termin.</li>`).join('')}</ul>` : '';
  return `<section class="team-form team-import">
      <h3 class="team-sub">Übernahme aus der Spieltagsplanung</h3>
      <p class="settings-note">Liest den Saisonplan aus der Google-Tabelle und legt Kader, Spieltage, Antworten und Aufstellungen an.
        Die Tabelle wird nur gelesen. Was in der App schon steht, bleibt. Ein zweiter Lauf ändert nichts.</p>
      <label class="team-field"><span>Tab der Saison</span><input id="teamImportTab" value="${esc(team.importTab)}" maxlength="40"></label>
      <div class="action-buttons"><button class="btn btn-secondary" id="teamImportPreviewBtn">Vorschau</button></div>
      ${p ? `${p.dryRun ? '<p class="team-count">Vorschau, noch nichts gespeichert</p>' : '<p class="team-count">Übernommen</p>'}${summary}
        ${nameRows ? `<p class="team-group">Namen zuordnen</p><ul class="team-squad">${nameRows}</ul>` : ''}
        ${hints.map(h => `<p class="team-msg">${esc(h)}</p>`).join('')}
        ${warnings.length ? `<p class="team-msg">Regelverstöße in alten Aufstellungen (werden trotzdem übernommen): ${esc(warnings.join(' · '))}</p>` : ''}
        ${p.dryRun ? `<div class="action-buttons"><button class="btn btn-primary" id="teamImportApplyBtn" ${open ? 'disabled' : ''}>Übernehmen</button></div>
          ${open ? `<p class="settings-note">Noch ${open} ${open === 1 ? 'Name' : 'Namen'} zuordnen.</p>` : ''}` : ''}` : ''}
    </section>`;
}

async function runImport(dryRun) {
  team.importTab = formValue('teamImportTab') || '2026/2027';
  if (!dryRun && !window.confirm('Jetzt übernehmen? Danach stehen Kader, Spieltage, Antworten und Aufstellungen in der App.')) return;
  try {
    if (team.candidates === null) team.candidates = (await callApi('listTeamCandidates', { teamId: team.teamId })).players;
    team.importPreview = await callApi('importTeamPlanning', { teamId: team.teamId, tab: team.importTab, dryRun, names: team.importNames });
    if (!dryRun) {
      showToast('Übernommen.');
      await loadTeam();
    }
  } catch (err) {
    showToast(err.message, 6000);
  }
  renderTeam();
}

function formValue(id) {
  const el = document.getElementById(id);
  return el ? el.value.trim() : undefined;
}

function ratingsHtml() {
  const members = team.data.members || [];
  if (!members.length) return '';
  const select = (m, art) => {
    const level = ratingOf(m.playerId, art);
    return `<label class="team-rating"><span>${TEAM_ART[art].charAt(0)}</span><select data-team-rating="${esc(m.playerId)}" data-art="${art}" aria-label="${esc(m.name)} ${TEAM_ART[art]}">
      <option value="">–</option>${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${level === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>`;
  };
  const suggestion = m => {
    const parts = ['E', 'D', 'X'].map(a => {
      const sug = strengthOf(m.playerId, a);
      if (!sug) return '';
      return `${TEAM_ART[a]} ${sug.level} ${strengthCertainty(sug)} · ${String(sug.share).replace('.', ',')} % · ${sug.games}+${sug.gamesPrev} Sp.`;
    }).filter(Boolean);
    return parts.length ? `<small class="team-suggest">nuLiga: ${esc(parts.join(' · '))}</small>` : '';
  };
  const when = team.data.strengthComputedAt
    ? `Zuletzt berechnet am ${new Date(team.data.strengthComputedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })} Uhr.`
    : 'Noch nicht berechnet.';
  return `<details class="team-ratings"${team.ratingsOpen ? ' open' : ''}><summary>Spielstärke (nur für Planer sichtbar)</summary>
      <p class="settings-note">1 bis 5 je Einzel, Doppel und Mixed. Hilft beim Ordnen der Positionen. Spieler sehen das nicht.
        Darunter steht der Vorschlag aus den nuLiga-Spielberichten: Stufe, wie sicher sie ist, erwarteter Anteil der
        Ballpunkte gegen den Durchschnitt der eigenen Gruppe (Herren oder Damen), Spiele dieser Saison + früherer Saisons.
        Der Vorschlag kommt nur aus den Spielen, deine Stufe fließt nicht ein. Wie gerechnet wird, mit Formeln und Test:
        <a href="spielstaerke.html" target="_blank" rel="noopener">So wird die Spielstärke berechnet</a>.</p>
      <div class="action-buttons"><button class="btn btn-secondary" id="teamStrengthBtn">Aus nuLiga berechnen</button></div>
      <p class="settings-note">${esc(when)} Ohne eigene Einschätzung zeigt die Aufstellung den Vorschlag mit ~.</p>
      ${members.map(m => `<div class="team-rating-row"><span>${esc(m.name)}</span>${['E', 'D', 'X'].map(a => select(m, a)).join('')}</div>${suggestion(m)}`).join('')}
    </details>`;
}

// --- Spieltag (Detail) ---

function matchdayPageHtml(md) {
  const d = team.data;
  const parts = [`<button class="orga-back" data-team-back>${ico('back')} Alle Spieltage</button>`, matchdayCardHtml(md, false)];
  if (md.availability) parts.push(availabilityHtml(md));
  if (d.canPlan) parts.push(matchdayEditHtml(md));
  if (d.canPlan && md.status !== 'CANCELED') parts.push(lineupEditorHtml(md));
  return parts.join('');
}

// Halle, Treffpunkt und Besprechung von Hand (nur Planer). Termine selbst kommen aus nuLiga.
function matchdayEditHtml(md) {
  const venues = team.data.venues || [];
  const canceled = md.status === 'CANCELED';
  const past = md.date < berlinToday();
  return `<details class="team-ratings team-md-edit"${team.editOpen === md.matchdayId ? ' open' : ''}><summary>Spieltag bearbeiten</summary>
      <section class="team-form">
        <label class="team-field"><span>Halle</span>
          <select id="teamMdVenue"><option value="">keine Angabe</option>${venues.map(v =>
            `<option value="${esc(v.venueId)}"${v.venueId === md.venueId ? ' selected' : ''}>${esc(v.name)}${v.address ? ' · ' + esc(v.address) : ''}</option>`).join('')}</select></label>
        <p class="settings-note">Nicht in der Liste? Dann hier eintragen, das gilt statt der Auswahl:</p>
        <div class="team-form-row">
          <label class="team-field"><span>Neue Halle</span><input id="teamMdVenueName" maxlength="80" placeholder="Sporthalle am See"></label>
          <label class="team-field"><span>Adresse</span><input id="teamMdVenueAddress" maxlength="120" placeholder="Seeweg 1, 49835 Wietmarschen"></label>
        </div>
        <div class="team-form-row">
          <label class="team-field"><span>Treffen um</span><input id="teamMdMeet" type="time" value="${esc(md.meetTime || '')}"></label>
          <label class="team-field"><span>Besprechung am</span><input id="teamMdMeeting" type="date" value="${esc(md.meetingDate || '')}" max="${esc(md.date)}"></label>
        </div>
        <p class="settings-note">Wer im Kader die Nachrichten für die Mannschaft eingeschaltet hat, bekommt die Änderung aufs Handy.</p>
        <div class="action-buttons"><button class="btn btn-primary" id="teamMdSaveBtn" data-md="${esc(md.matchdayId)}"${canceled ? ' disabled' : ''}>Speichern</button></div>
        ${past ? '' : `<button class="team-link${canceled ? '' : ' team-danger'}" id="teamMdCancelBtn" data-md="${esc(md.matchdayId)}" data-canceled="${canceled}">${canceled ? 'Spieltag wieder planen' : 'Spieltag absagen'}</button>`}
      </section>
    </details>`;
}

async function saveMatchdayEdit(md) {
  const data = { matchdayId: md.matchdayId, version: md.version };
  const name = formValue('teamMdVenueName');
  if (name) data.venue = { name, address: formValue('teamMdVenueAddress') || '' };
  else if ((formValue('teamMdVenue') || '') !== (md.venueId || '')) data.venueId = formValue('teamMdVenue') || '';
  if ((formValue('teamMdMeet') || '') !== (md.meetTime || '')) data.meetTime = formValue('teamMdMeet') || '';
  const meeting = formValue('teamMdMeeting') || '';
  if (meeting !== (md.meetingDate || '')) data.meetingDate = meeting;
  if (Object.keys(data).length === 2) return showToast('Nichts geändert.');
  team.editOpen = md.matchdayId;
  const r = await teamSave('updateMatchday', data, null);
  if (r) showToast(r.changed ? 'Gespeichert.' : 'Nichts geändert.');
}

function availabilityHtml(md) {
  const members = team.data.members || [];
  const answer = id => (md.availability.find(a => a.playerId === id) || {}).answer || '';
  const trip = id => (md.availability.find(a => a.playerId === id) || {}).joinsTrip === 'YES';
  const count = cat => members.filter(m => m.category === cat && answer(m.playerId) === 'YES').length;
  const men = count('M');
  const women = count('W');
  const enough = men >= team.data.team.minMen && women >= team.data.team.minWomen;
  const canEdit = team.data.canPlan && md.lineupState !== 'CONFIRMED';
  const row = m => {
    const a = answer(m.playerId);
    const control = canEdit
      ? `<select data-team-for="${esc(m.playerId)}" data-md="${esc(md.matchdayId)}" aria-label="Antwort von ${esc(m.name)}">
          <option value=""${a ? '' : ' selected'} disabled>keine Antwort</option>
          ${['YES', 'MAYBE', 'NO'].map(v => `<option value="${v}"${a === v ? ' selected' : ''}>${TEAM_ANSWERS[v]}</option>`).join('')}</select>`
      : `<span class="team-chip${a ? ' team-' + a.toLowerCase() : ''}">${a ? TEAM_ANSWERS[a] : 'keine Antwort'}</span>`;
    return `<li><span>${esc(m.name)}${trip(m.playerId) ? ' <small>fährt mit</small>' : ''}</span>${control}</li>`;
  };
  return `<section class="team-avail">
      <h3 class="team-sub">Wer hätte Zeit</h3>
      <p class="team-count ${enough ? '' : 'team-short'}">${men} Herren, ${women} Damen mit Ja${enough ? '' : ` · mindestens ${team.data.team.minMen} und ${team.data.team.minWomen} nötig`}</p>
      <p class="team-group">Herren</p><ul class="team-avail-list">${members.filter(m => m.category === 'M').map(row).join('')}</ul>
      <p class="team-group">Damen</p><ul class="team-avail-list">${members.filter(m => m.category === 'W').map(row).join('')}</ul>
    </section>`;
}

// Entwurf der aktuellen Begegnung: { "HE1:1": playerId, … }
function draftFor(md) {
  const f = md.fixtures[team.fixtureIdx];
  if (!f) return {};
  if (!team.draft || team.draft.fixtureId !== f.fixtureId) {
    const places = {};
    (f.lineup || []).forEach(l => { places[l.slot + ':' + l.position] = l.playerId; });
    team.draft = { fixtureId: f.fixtureId, places, dirty: false };
  }
  return team.draft.places;
}

// Spiele dieses Spieltags: gespeicherte Aufstellung der anderen Begegnungen plus Entwurf der aktuellen
function gamesToday(md, playerId) {
  let n = 0;
  md.fixtures.forEach((f, i) => {
    if (i === team.fixtureIdx) n += Object.values(team.draft ? team.draft.places : {}).filter(id => id === playerId).length;
    else n += (f.lineup || []).filter(l => l.playerId === playerId).length;
  });
  return n;
}

// Regeln wie auf dem Server, damit der Planer Fehler sieht, bevor er speichert
function draftProblems(md) {
  const places = draftFor(md);
  const per = new Map();
  Object.entries(places).forEach(([key, id]) => {
    if (!id) return;
    const slot = team.data.slots.find(s => s.slot === key.split(':')[0]);
    if (!per.has(id)) per.set(id, []);
    per.get(id).push(slot);
  });
  const out = [];
  per.forEach((games, id) => {
    const name = memberName(id);
    if (games.length > 2) out.push(`${name} hätte mehr als zwei Spiele.`);
    if (games.filter(g => g.art === 'E').length > 1) out.push(`${name} hätte zwei Einzel.`);
    if (games.filter(g => g.art === 'D').length > 1) out.push(`${name} hätte zwei Doppel.`);
    if (games.filter(g => g.art === 'X').length > 1) out.push(`${name} hätte zweimal Mixed.`);
    if (new Set(games.map(g => g.slot)).size < games.length) out.push(`${name} steht zweimal im selben Spiel.`);
  });
  return out;
}

// Höchstens zwei freundliche Hinweise: wer zugesagt hat, wenig spielt und noch nicht aufgestellt ist
function fairnessHints(md) {
  const answer = id => (md.availability || []).find(a => a.playerId === id);
  const free = (team.data.members || [])
    .filter(m => (answer(m.playerId) || {}).answer === 'YES' && gamesToday(md, m.playerId) === 0)
    .map(m => ({ m, p: practiceOf(m.playerId) }))
    .sort((a, b) => a.p.games - b.p.games);
  const avg = (team.data.practice || []).reduce((s, p) => s + p.games, 0) / Math.max(1, (team.data.practice || []).length);
  return free.filter(x => x.p.games <= avg).slice(0, 2)
    .map(x => `${x.m.name} hat Zeit, hat bisher ${x.p.games} ${x.p.games === 1 ? 'Spiel' : 'Spiele'} und ist noch nicht aufgestellt.`);
}

function lineupEditorHtml(md) {
  if (!md.fixtures.length) return '<p class="settings-note">Noch keine Begegnungen, erst den Spielplan aus nuLiga holen.</p>';
  const places = draftFor(md);
  const members = team.data.members || [];
  const answers = new Map((md.availability || []).map(a => [a.playerId, a.answer]));
  const rank = { YES: 0, MAYBE: 1, '': 2, NO: 3 };
  const locked = md.lineupState === 'CONFIRMED';
  const options = (cat, art, current) => members.filter(m => m.category === cat)
    .map(m => ({ m, a: answers.get(m.playerId) || '', g: practiceOf(m.playerId).games + gamesToday(md, m.playerId) }))
    .sort((x, y) => rank[x.a] - rank[y.a] || x.g - y.g || x.m.name.localeCompare(y.m.name))
    .map(({ m, a, g }) => {
      // Eigene Einschätzung des Mannschaftsführers geht vor, sonst der Vorschlag aus nuLiga mit ~
      const own = ratingOf(m.playerId, art);
      const sug = strengthOf(m.playerId, art);
      const r = own ? String(own) : sug ? '~' + sug.level : '';
      const label = `${m.name} · ${g} Sp.${a ? ' · ' + TEAM_ANSWERS[a] : ''}${r ? ' · ' + TEAM_ART[art].charAt(0) + r : ''}`;
      return `<option value="${esc(m.playerId)}"${current === m.playerId ? ' selected' : ''}>${esc(label)}</option>`;
    }).join('');
  const slotRows = team.data.slots.map(s => `
    <div class="team-slot">
      <span class="team-slot-name">${esc(s.name)}</span>
      <span class="team-slot-places">${s.places.map((cat, i) => {
        const key = s.slot + ':' + (i + 1);
        const current = places[key] || '';
        const declined = current && answers.get(current) === 'NO';
        return `<select class="${declined ? 'team-declined' : ''}" data-team-place="${key}" ${locked ? 'disabled' : ''} aria-label="${esc(s.name)} Platz ${i + 1}">
          <option value="">${cat === 'M' ? 'Herr' : 'Dame'} wählen</option>${options(cat, s.art, current)}</select>`;
      }).join('')}</span>
    </div>`).join('');
  const problems = draftProblems(md);
  const hints = fairnessHints(md);
  // Je Person nur einmal, auch wenn sie in zwei Spielen steht
  const serverHints = [...new Set(team.warnings.map(w => `${memberName(w.playerId)}: ${w.code === 'PLAYER_DECLINED' ? 'hat abgesagt' : 'hat nicht zugesagt'}`))];
  const past = md.date <= berlinToday();
  return `<section class="team-editor">
      <h3 class="team-sub">Aufstellung</h3>
      <div class="team-tabs" role="group" aria-label="Begegnung">${md.fixtures.map((f, i) =>
        `<button class="team-tab" aria-pressed="${i === team.fixtureIdx}" data-team-fixture="${i}">${esc(f.opponent)}</button>`).join('')}</div>
      ${problems.map(p => `<p class="team-msg team-error">${esc(p)}</p>`).join('')}
      ${hints.map(h => `<p class="team-msg">${esc(h)}</p>`).join('')}
      ${serverHints.length ? `<p class="team-msg">${esc(serverHints.join(' · '))}</p>` : ''}
      <p class="settings-note">Auswahl sortiert nach Zusage und wenig Spielpraxis. „Sp." sind die Spiele der Saison mit heute.</p>
      <div class="team-slots">${slotRows}</div>
      ${locked ? '<p class="settings-note">Gespielt und bestätigt. Die Aufstellung zählt jetzt zur Spielpraxis.</p>' : `
      <div class="action-buttons">
        <button class="btn btn-secondary" id="teamSaveBtn" ${problems.length ? 'disabled' : ''}>Speichern</button>
        ${md.lineupState === 'PUBLISHED' && past
          ? '<button class="btn btn-primary" id="teamConfirmBtn">Als gespielt bestätigen</button>'
          : `<button class="btn btn-primary" id="teamPublishBtn" ${md.lineupState === 'OPEN' ? 'disabled' : ''}>${md.lineupState === 'PUBLISHED' ? 'Erneut veröffentlichen' : 'Veröffentlichen'}</button>`}
      </div>
      <p class="settings-note">${md.lineupState === 'PUBLISHED' ? 'Veröffentlicht: der Kader sieht die Aufstellung. Änderungen nach dem Speichern sieht er sofort.' : 'Erst nach „Veröffentlichen" sieht der Kader die Aufstellung.'}</p>`}
    </section>`;
}

// --- Aktionen ---

async function teamSave(action, data, okText) {
  try {
    const result = await callApi(action, data);
    if (okText) showToast(okText);
    return result;
  } catch (err) {
    showToast(err.message, 5000);
    return null;
  } finally {
    await loadTeam();
  }
}

async function saveDraft(md) {
  const f = md.fixtures[team.fixtureIdx];
  const entries = Object.entries(team.draft.places).map(([key, playerId]) => {
    const [slot, position] = key.split(':');
    return { slot, position: Number(position), playerId };
  });
  const result = await teamSave('saveLineup', { fixtureId: f.fixtureId, entries }, 'Aufstellung gespeichert.');
  if (result) {
    team.warnings = result.warnings || [];
    team.draft = null;
    renderTeam();
  }
  return result;
}

document.addEventListener('click', async event => {
  const root = document.getElementById('tab-team');
  if (!root || !root.contains(event.target)) return;
  const t = event.target.closest('button');
  if (!t) return;
  if (t.dataset.teamOpen) return openTeamPage('md:' + t.dataset.teamOpen);
  if (t.dataset.teamPage) return openTeamPage(t.dataset.teamPage);
  if (t.dataset.teamSwitch) return chooseTeam(t.dataset.teamSwitch);
  if (t.dataset.teamSection) {
    team.section = t.dataset.teamSection;
    renderTeam();
    return;
  }
  if (t.id === 'teamAddBtn') {
    const playerId = formValue('teamAddPlayer');
    const category = formValue('teamAddCat');
    if (!playerId) return showToast('Bitte ein Mitglied wählen.');
    if (!category) return showToast('Bitte Herr oder Dame wählen.');
    const r = await teamSave('saveTeamMember', { teamId: team.teamId, playerId, category }, 'Aufgenommen.');
    if (r) await loadCandidates();
    return;
  }
  if (t.dataset.teamRemove) {
    if (!window.confirm(`${memberName(t.dataset.teamRemove)} aus dem Kader nehmen? Die Spiele bleiben in der Statistik.`)) return;
    const r = await teamSave('saveTeamMember', { teamId: team.teamId, playerId: t.dataset.teamRemove, active: false }, 'Aus dem Kader genommen.');
    if (r) await loadCandidates();
    return;
  }
  if (t.dataset.teamReadd) {
    const r = await teamSave('saveTeamMember', { teamId: team.teamId, playerId: t.dataset.teamReadd, active: true, ...(t.dataset.cat ? {} : { category: 'M' }) }, 'Wieder im Kader.');
    if (r) await loadCandidates();
    return;
  }
  if (t.id === 'teamCreateBtn') {
    const r = await teamSave('saveTeam', { name: formValue('teamFormName'), league: formValue('teamFormLeague') }, 'Mannschaft angelegt.');
    if (r) {
      team.page = null;
      chooseTeam(r.teamId);
    }
    return;
  }
  if (t.id === 'teamSettingsSaveBtn') {
    const data = {
      teamId: team.teamId, league: formValue('teamFormLeague'), leagueSeasonId: formValue('teamFormSeason'),
      nuligaUrl: formValue('teamFormNuliga'), nuligaTeamName: formValue('teamFormNuligaName'), whatsappGroupUrl: formValue('teamFormWhatsapp'),
      minMen: Number(formValue('teamFormMinMen')), minWomen: Number(formValue('teamFormMinWomen')),
      nuligaHistoryUrls: (formValue('teamFormHistory') || '').split(/\s+/).filter(Boolean)
    };
    if (team.data.isAdmin) data.name = formValue('teamFormName');
    const r = await teamSave('saveTeam', data, 'Gespeichert.');
    if (r) history.back();
    return;
  }
  if (t.id === 'teamCalendarBtn') return downloadTeamCalendar();
  if (t.id === 'teamMdSaveBtn') return saveMatchdayEdit(team.data.matchdays.find(m => m.matchdayId === t.dataset.md));
  if (t.id === 'teamMdCancelBtn') {
    const md = team.data.matchdays.find(m => m.matchdayId === t.dataset.md);
    const cancel = t.dataset.canceled !== 'true';
    if (cancel && !window.confirm(`${md.number ? md.number + '. Spieltag' : 'Spieltag'} am ${teamDate(md.date)} absagen? Der Kader bekommt eine Nachricht. Antworten und Aufstellung bleiben erhalten.`)) return;
    team.editOpen = md.matchdayId;
    return teamSave('updateMatchday', { matchdayId: md.matchdayId, version: md.version, canceled: cancel }, cancel ? 'Abgesagt.' : 'Wieder geplant.');
  }
  if (t.id === 'teamStrengthBtn') {
    const r = await teamSave('computeTeamStrength', { teamId: team.teamId }, null);
    if (r) {
      const extra = r.notInSquad && r.notInSquad.length ? ` Nicht im Kader: ${r.notInSquad.join(', ')}.` : '';
      showToast(`Berechnet aus ${r.games} Spielen von ${r.persons} Personen (${r.seasons} ${r.seasons === 1 ? 'Saison' : 'Saisons'}).${extra}`, 7000);
    }
    return;
  }
  if (t.id === 'teamImportPreviewBtn') return runImport(true);
  if (t.id === 'teamImportApplyBtn') return runImport(false);
  if (t.id === 'teamRetireBtn') {
    if (!window.confirm(`${team.data.team.name} stilllegen? Für Spieler verschwindet sie aus der App, gelöscht wird nichts.`)) return;
    const r = await teamSave('saveTeam', { teamId: team.teamId, active: false }, 'Stillgelegt.');
    if (r) {
      team.teamId = null;
      team.page = null;
      history.replaceState(navSnapshot(), '');
      loadTeam();
    }
    return;
  }
  if (t.hasAttribute('data-team-back')) return history.back();
  if (t.dataset.teamAnswer) {
    return teamSave('setMatchAvailability', { matchdayId: t.dataset.md, answer: t.dataset.teamAnswer }, `Gespeichert: ${TEAM_ANSWERS[t.dataset.teamAnswer]}.`);
  }
  if (t.dataset.teamTrip) {
    return teamSave('setMatchAvailability', { matchdayId: t.dataset.md, joinsTrip: t.dataset.teamTrip === 'YES' }, t.dataset.teamTrip === 'YES' ? 'Du fährst mit.' : 'Gespeichert.');
  }
  if (t.dataset.teamFixture !== undefined) {
    if (team.draft && team.draft.dirty && !window.confirm('Die Änderungen an dieser Begegnung sind nicht gespeichert. Trotzdem wechseln?')) return;
    team.fixtureIdx = Number(t.dataset.teamFixture);
    team.draft = null;
    team.warnings = [];
    return renderTeam();
  }
  const md = team.page && team.page.startsWith('md:') && team.data.matchdays.find(m => m.matchdayId === team.page.substring(3));
  if (t.id === 'teamSaveBtn' && md) return saveDraft(md);
  if (t.id === 'teamPublishBtn' && md) {
    if (team.draft && team.draft.dirty && !(await saveDraft(md))) return;
    const fresh = team.data.matchdays.find(m => m.matchdayId === md.matchdayId) || md;
    const empty = fresh.fixtures.filter(f => !(f.lineup || []).length).map(f => f.opponent);
    const note = empty.length ? `\n\nNoch ohne Aufstellung: ${empty.join(', ')}.` : '';
    if (!window.confirm('Aufstellung veröffentlichen? Der ganze Kader sieht sie dann.' + note)) return;
    return teamSave('publishLineup', { matchdayId: md.matchdayId }, 'Veröffentlicht.');
  }
  if (t.id === 'teamConfirmBtn' && md) {
    if (!window.confirm('Bestätigen, dass so gespielt wurde? Dann zählt es zur Spielpraxis.')) return;
    return teamSave('confirmLineupPlayed', { matchdayId: md.matchdayId }, 'Bestätigt.');
  }
  if (t.id === 'teamImportBtn') {
    const r = await teamSave('importNuligaSchedule', { teamId: team.teamId }, null);
    if (r) {
      const neu = r.newOpponents && r.newOpponents.length ? ` Neue Gegner: ${r.newOpponents.join(', ')}.` : '';
      showToast(`${r.matchdaysCreated} neue, ${r.matchdaysUpdated} geänderte, ${r.matchdaysMoved} verschobene Spieltage.${neu}`, 6000);
    }
  }
});

// Der Bereich Spielstärke bleibt nach dem Speichern offen
document.addEventListener('toggle', event => {
  if (event.target.classList && event.target.classList.contains('team-ratings')) team.ratingsOpen = event.target.open;
}, true);

document.addEventListener('change', event => {
  const root = document.getElementById('tab-team');
  if (!root || !root.contains(event.target)) return;
  const el = event.target;
  if (el.dataset.teamPlace) {
    team.draft.places[el.dataset.teamPlace] = el.value;
    team.draft.dirty = true;
    renderTeam();
    const again = document.querySelector(`[data-team-place="${el.dataset.teamPlace}"]`);
    if (again) again.focus();
    return;
  }
  if (el.dataset.teamFor) {
    teamSave('setMatchAvailability', { matchdayId: el.dataset.md, playerId: el.dataset.teamFor, answer: el.value }, 'Antwort eingetragen.');
    return;
  }
  if (el.dataset.teamImportName !== undefined) {
    if (el.value) team.importNames[el.dataset.teamImportName] = el.value;
    else delete team.importNames[el.dataset.teamImportName];
    renderTeam();
    return;
  }
  if (el.dataset.teamCat) {
    teamSave('saveTeamMember', { teamId: team.teamId, playerId: el.dataset.teamCat, category: el.value }, 'Gespeichert.');
    return;
  }
  if (el.dataset.teamRole) {
    teamSave('saveTeamMember', { teamId: team.teamId, playerId: el.dataset.teamRole, role: el.value }, 'Rolle gespeichert.');
    return;
  }
  if (el.dataset.teamRating && el.value) {
    teamSave('setPlayerRating', { teamId: team.teamId, playerId: el.dataset.teamRating, discipline: el.dataset.art, level: Number(el.value) }, 'Stärke gespeichert.');
  }
});

// --- Demo ohne Server: zwei erfundene Mannschaften. Ben führt die 1., Olaf die 2. Admins dürfen alles. ---

const TEAM_DEMO_SLOTS = [
  { slot: 'HE1', name: 'Herren 1', art: 'E', places: ['M'] }, { slot: 'HE2', name: 'Herren 2', art: 'E', places: ['M'] },
  { slot: 'HE3', name: 'Herren 3', art: 'E', places: ['M'] }, { slot: 'HD1', name: 'Herren Doppel 1', art: 'D', places: ['M', 'M'] },
  { slot: 'HD2', name: 'Herren Doppel 2', art: 'D', places: ['M', 'M'] }, { slot: 'MX', name: 'Mixed', art: 'X', places: ['M', 'W'] },
  { slot: 'DE', name: 'Damen 1', art: 'E', places: ['W'] }, { slot: 'DD', name: 'Damen Doppel', art: 'D', places: ['W', 'W'] }
];

const teamDemo = (() => {
  const today = new Date(berlinToday() + 'T00:00:00Z');
  const day = n => new Date(today.getTime() + n * 86400000).toISOString().substring(0, 10);
  const member = ([playerId, category, role]) => ({ playerId, category, role: role || 'PLAYER', active: true });
  const md = (id, n, date, state, fixtures, extra = {}) => ({ matchdayId: id, number: n, date, status: 'PLANNED', lineupState: state,
    meetingDate: thursdayBefore(date), meetingSet: false, meetTime: '', venueId: '', version: 1, homeDay: false, host: '', venue: null, fixtures, ...extra });
  const fx = (id, opponent, home, start, result = '') => ({ fixtureId: id, opponent, home, start, result, lineup: [] });

  const first = {
    teamId: 't-demo-1', name: 'SV Union Lohne 1', league: 'Bezirksliga (Demo)', active: true, minMen: 4, minWomen: 2,
    settings: { nuligaUrl: '', nuligaTeamName: 'SV Union Lohne 1', leagueSeasonId: '2026-27' }, whatsappGroupUrl: 'https://chat.whatsapp.com/Demo',
    members: [['p-ben', 'M', 'CAPTAIN'], ['p-david', 'M'], ['p-emil', 'M'], ['p-orga', 'M'], ['p-demo-jonas', 'M'],
      ['p-anna', 'W'], ['p-clara', 'W'], ['p-demo-lena', 'W']].map(member),
    matchdays: [
      md('md-1', 1, day(-60), 'CONFIRMED', [fx('fx-1a', 'TV Musterstadt 1', false, '10:00', '5:3'), fx('fx-1b', 'SC Beispiel 2', false, '12:00', '3:5')], { host: 'TV Musterstadt' }),
      md('md-2', 2, day(10), 'OPEN', [fx('fx-2a', 'TSV Irgendwo 1', true, '10:00'), fx('fx-2b', 'SC Beispiel 2', true, '12:00')], { homeDay: true, host: 'SV Union Lohne 1', venueId: 'mv-demo-lohne', venue: { name: 'Halle Lohne', address: '' } }),
      md('md-3', 3, day(45), 'OPEN', [fx('fx-3a', 'TV Musterstadt 1', false, '10:00'), fx('fx-3b', 'TSV Irgendwo 1', false, '12:00')], { host: 'SC Beispiel' })
    ],
    availability: { 'md-1': {}, 'md-2': { 'p-ben': 'YES', 'p-david': 'YES', 'p-orga': 'MAYBE', 'p-demo-jonas': 'YES', 'p-anna': 'YES', 'p-clara': 'NO', 'p-demo-lena': 'YES' }, 'md-3': {} },
    trips: {}, ratings: []
  };
  const lineup = [['HE1', 1, 'p-ben'], ['HE2', 1, 'p-david'], ['HE3', 1, 'p-emil'], ['HD1', 1, 'p-ben'], ['HD1', 2, 'p-orga'],
    ['HD2', 1, 'p-david'], ['HD2', 2, 'p-demo-jonas'], ['MX', 1, 'p-emil'], ['MX', 2, 'p-anna'], ['DE', 1, 'p-clara'], ['DD', 1, 'p-anna'], ['DD', 2, 'p-demo-lena']];
  first.matchdays[0].fixtures.forEach(f => { f.lineup = lineup.map(([slot, position, playerId]) => ({ slot, position, playerId })); });
  first.members.forEach(m => { first.availability['md-1'][m.playerId] = 'YES'; });

  const second = {
    teamId: 't-demo-2', name: 'SV Union Lohne 2', league: 'Kreisliga (Demo)', active: true, minMen: 4, minWomen: 2,
    settings: { nuligaUrl: '', nuligaTeamName: 'SV Union Lohne 2', leagueSeasonId: '2026-27' }, whatsappGroupUrl: '',
    members: [['p-orga', 'M', 'CAPTAIN'], ['p-demo-jonas', 'M'], ['p-demo-tim', 'M'], ['p-demo-paul', 'M'], ['p-anna', 'W'], ['p-demo-mia', 'W']].map(member),
    matchdays: [md('md-21', 1, day(17), 'OPEN', [fx('fx-21a', 'TV Musterstadt 2', false, '14:00'), fx('fx-21b', 'SC Beispiel 3', false, '16:00')], { host: 'TV Musterstadt' })],
    availability: { 'md-21': { 'p-orga': 'YES', 'p-demo-tim': 'YES' } }, trips: {}, ratings: []
  };
  const venues = [{ venueId: 'mv-demo-lohne', name: 'Halle Lohne', address: '' }, { venueId: 'mv-demo-muster', name: 'Sporthalle Musterstadt', address: 'Hallenweg 1, 12345 Musterstadt' }];
  return { teams: [first, second], venues };
})();

function thursdayBefore(iso) {
  const date = new Date(iso + 'T00:00:00Z');
  const weekday = date.getUTCDay() || 7;
  let back = (weekday - 4 + 7) % 7;
  if (back === 0) back = 7;
  return new Date(date.getTime() - back * 86400000).toISOString().substring(0, 10);
}

// Namen der Demo: Personen aus app.js, dazu erfundene Kaderspieler
function teamDemoName(playerId) {
  const extra = { 'p-demo-jonas': 'Jonas K.', 'p-demo-lena': 'Lena B.', 'p-demo-tim': 'Tim R.', 'p-demo-paul': 'Paul W.', 'p-demo-mia': 'Mia S.' };
  if (extra[playerId]) return extra[playerId];
  const u = typeof mockDb !== 'undefined' ? Object.values(mockDb.users).find(x => x.playerId === playerId) : null;
  return u ? `${u.firstName} ${u.lastName.charAt(0)}.` : playerId;
}

function teamMockApi(action, data, user) {
  const isAdmin = user.role === 'ADMIN';
  const active = t => t.members.filter(m => m.active);
  const canPlan = t => isAdmin || active(t).some(m => m.playerId === user.playerId && m.role === 'CAPTAIN');
  const visibleTeams = () => teamDemo.teams.filter(t => t.active || isAdmin);
  const findTeam = () => {
    const list = teamDemo.teams.filter(t => t.active || isAdmin);
    const t = data.teamId ? list.find(x => x.teamId === data.teamId) : (list.filter(x => x.active).length === 1 ? list[0] : null);
    if (!t) throw apiError(data.teamId ? 'TEAM_NOT_FOUND' : 'TEAM_REQUIRED');
    return t;
  };
  const teamOfMd = id => {
    const t = teamDemo.teams.find(x => x.matchdays.some(m => m.matchdayId === id));
    if (!t) throw apiError('MATCHDAY_NOT_FOUND');
    return [t, t.matchdays.find(m => m.matchdayId === id)];
  };
  const practice = t => active(t).map(m => {
    const p = { playerId: m.playerId, games: 0, E: 0, D: 0, X: 0, yes: 0 };
    t.matchdays.forEach(md => {
      if (md.lineupState === 'CONFIRMED') md.fixtures.forEach(f => f.lineup.forEach(l => {
        if (l.playerId === m.playerId) { p.games++; p[TEAM_DEMO_SLOTS.find(s => s.slot === l.slot).art]++; }
      }));
      if ((md.date < berlinToday() || md.lineupState === 'CONFIRMED') && (t.availability[md.matchdayId] || {})[m.playerId] === 'YES') p.yes++;
    });
    return p;
  });
  switch (action) {
    case 'listTeams':
      return {
        canCreate: isAdmin,
        teams: visibleTeams().map(t => ({ teamId: t.teamId, name: t.name, league: t.league, active: t.active,
          isMember: active(t).some(m => m.playerId === user.playerId), canPlan: canPlan(t) }))
          .sort((a, b) => Number(b.active) - Number(a.active) || Number(b.isMember) - Number(a.isMember) || a.name.localeCompare(b.name))
      };
    case 'getTeamOverview': {
      const t = findTeam();
      const planner = canPlan(t);
      const member = active(t).some(m => m.playerId === user.playerId);
      const inSquad = planner || member;
      const out = {
        team: { teamId: t.teamId, name: t.name, league: t.league, minMen: t.minMen, minWomen: t.minWomen },
        isAdmin, canPlan: planner, isMember: member, slots: TEAM_DEMO_SLOTS,
        matchdays: t.matchdays.map(md => {
          const visible = planner || (inSquad && (md.lineupState === 'PUBLISHED' || md.lineupState === 'CONFIRMED'));
          const row = { ...md, fixtures: md.fixtures.map(f => ({ ...f, lineup: visible ? f.lineup.filter(l => l.playerId).map(l => ({ ...l, name: teamDemoName(l.playerId) })) : undefined })) };
          const answers = t.availability[md.matchdayId] || {};
          const trips = t.trips[md.matchdayId] || {};
          if (member) row.mine = { answer: answers[user.playerId] || '', joinsTrip: trips[user.playerId] || '' };
          if (inSquad) row.availability = Object.entries(answers).map(([playerId, answer]) => ({ playerId, answer, joinsTrip: trips[playerId] || '' }));
          return row;
        })
      };
      if (inSquad) {
        out.members = active(t).map(m => ({ playerId: m.playerId, name: teamDemoName(m.playerId), category: m.category, role: m.role }));
        out.practice = practice(t);
        out.whatsappGroupUrl = t.whatsappGroupUrl;
      }
      if (planner) {
        out.strength = t.strength || [];
        out.strengthComputedAt = t.strengthComputedAt || '';
        out.ratings = t.ratings.slice();
        out.settings = { ...t.settings };
        out.venues = teamDemo.venues.slice();
        out.formerMembers = t.members.filter(m => !m.active).map(m => ({ playerId: m.playerId, name: teamDemoName(m.playerId), category: m.category }));
      }
      return out;
    }
    case 'listTeamCandidates': {
      const t = findTeam();
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      const inSquad = new Set(active(t).map(m => m.playerId));
      const all = [...Object.values(mockDb.users).map(u => u.playerId), 'p-demo-jonas', 'p-demo-lena', 'p-demo-tim', 'p-demo-paul', 'p-demo-mia'];
      return { teamId: t.teamId, players: [...new Set(all)].filter(id => !inSquad.has(id)).map(id => ({ playerId: id, name: teamDemoName(id) })).sort((a, b) => a.name.localeCompare(b.name)) };
    }
    case 'saveTeamMember': {
      const t = findTeam();
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      if (data.role === 'CAPTAIN' && !isAdmin) throw apiError('FORBIDDEN');
      let m = t.members.find(x => x.playerId === data.playerId);
      if (!m) {
        if (!data.category) throw apiError('CATEGORY_REQUIRED');
        m = { playerId: data.playerId, category: data.category, role: 'PLAYER', active: true };
        t.members.push(m);
      }
      if (m.role === 'CAPTAIN' && !isAdmin && data.role && data.role !== 'CAPTAIN') throw apiError('FORBIDDEN');
      if (data.category) m.category = data.category;
      if (data.role) m.role = data.role;
      m.active = data.active !== false;
      return { playerId: m.playerId, active: m.active, role: m.role, category: m.category };
    }
    case 'saveTeam': {
      if (!data.teamId) {
        if (!isAdmin) throw apiError('FORBIDDEN');
        if (!data.name) throw apiError('INVALID_TEAM_NAME');
        if (teamDemo.teams.some(t => t.active && t.name.toLowerCase() === data.name.toLowerCase())) throw apiError('TEAM_NAME_TAKEN');
        const t = { teamId: 't-demo-' + Date.now(), name: data.name, league: data.league || '', active: true, minMen: 4, minWomen: 2,
          settings: { nuligaUrl: '', nuligaTeamName: data.name, leagueSeasonId: '' }, whatsappGroupUrl: '', members: [], matchdays: [], availability: {}, trips: {}, ratings: [] };
        teamDemo.teams.push(t);
        return { teamId: t.teamId, name: t.name, active: true };
      }
      const t = findTeam();
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      if (data.active !== undefined && !isAdmin) throw apiError('FORBIDDEN');
      if (data.name !== undefined && !isAdmin && data.name !== t.name) throw apiError('FORBIDDEN');
      if (data.whatsappGroupUrl && !/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/.test(data.whatsappGroupUrl)) throw apiError('INVALID_WHATSAPP_URL');
      if (data.nuligaUrl && !/^https:\/\/[a-z0-9.-]*liga\.nu\//i.test(data.nuligaUrl)) throw apiError('INVALID_NULIGA_URL');
      if (data.leagueSeasonId && !/^\d{4}-\d{2}$/.test(data.leagueSeasonId)) throw apiError('INVALID_SEASON');
      for (const key of ['minMen', 'minWomen']) if (data[key] !== undefined && !(Number.isInteger(data[key]) && data[key] >= 0 && data[key] <= 8)) throw apiError('INVALID_MINIMUM');
      if (data.name) t.name = data.name;
      if (data.league !== undefined) t.league = data.league;
      if (data.minMen !== undefined) t.minMen = data.minMen;
      if (data.minWomen !== undefined) t.minWomen = data.minWomen;
      if (data.whatsappGroupUrl !== undefined) t.whatsappGroupUrl = data.whatsappGroupUrl;
      ['nuligaUrl', 'nuligaTeamName', 'leagueSeasonId'].forEach(k => { if (data[k] !== undefined) t.settings[k] = data[k]; });
      if (data.active !== undefined) t.active = data.active !== false;
      return { teamId: t.teamId, name: t.name, active: t.active };
    }
    case 'setMatchAvailability': {
      const [t, md] = teamOfMd(data.matchdayId);
      const playerId = data.playerId || user.playerId;
      if (playerId !== user.playerId && !canPlan(t)) throw apiError('FORBIDDEN');
      if (!active(t).some(m => m.playerId === playerId)) throw apiError('NOT_IN_SQUAD');
      if (md.lineupState === 'CONFIRMED') throw apiError('MATCHDAY_CLOSED');
      t.availability[md.matchdayId] = t.availability[md.matchdayId] || {};
      if (data.answer) t.availability[md.matchdayId][playerId] = data.answer;
      if (data.joinsTrip !== undefined) (t.trips[md.matchdayId] = t.trips[md.matchdayId] || {})[playerId] = data.joinsTrip ? 'YES' : 'NO';
      return { matchdayId: md.matchdayId, playerId, answer: t.availability[md.matchdayId][playerId] || '' };
    }
    case 'saveLineup': {
      const t = teamDemo.teams.find(x => x.matchdays.some(m => m.fixtures.some(f => f.fixtureId === data.fixtureId)));
      if (!t) throw apiError('FIXTURE_NOT_FOUND');
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      const md = t.matchdays.find(m => m.fixtures.some(f => f.fixtureId === data.fixtureId));
      const f = md.fixtures.find(x => x.fixtureId === data.fixtureId);
      f.lineup = data.entries.filter(e => e.playerId).map(e => ({ slot: e.slot, position: e.position, playerId: e.playerId }));
      if (md.lineupState === 'OPEN') md.lineupState = 'DRAFT';
      const answers = t.availability[md.matchdayId] || {};
      const warnings = f.lineup.filter(l => answers[l.playerId] !== 'YES').map(l => ({ code: answers[l.playerId] === 'NO' ? 'PLAYER_DECLINED' : 'PLAYER_NOT_CONFIRMED', slot: l.slot, playerId: l.playerId }));
      return { fixtureId: f.fixtureId, warnings, lineupState: md.lineupState };
    }
    case 'publishLineup': {
      const [t, md] = teamOfMd(data.matchdayId);
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      if (md.lineupState === 'OPEN') throw apiError('LINEUP_NOT_READY');
      md.lineupState = 'PUBLISHED';
      return { matchdayId: md.matchdayId, lineupState: 'PUBLISHED' };
    }
    case 'confirmLineupPlayed': {
      const [t, md] = teamOfMd(data.matchdayId);
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      if (md.date > berlinToday()) throw apiError('MATCHDAY_NOT_PLAYED');
      md.lineupState = 'CONFIRMED';
      return { matchdayId: md.matchdayId, lineupState: 'CONFIRMED' };
    }
    case 'setPlayerRating': {
      const t = findTeam();
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      t.ratings = t.ratings.filter(r => !(r.playerId === data.playerId && r.discipline === data.discipline));
      t.ratings.push({ playerId: data.playerId, discipline: data.discipline, level: data.level, note: '' });
      return { playerId: data.playerId, discipline: data.discipline, level: data.level };
    }
    case 'importTeamPlanning': {
      if (!isAdmin) throw apiError('FORBIDDEN');
      const t = findTeam();
      const names = ['Ben', 'David', 'Emil', 'Olaf', 'Jonas', 'Anna', 'Clara', 'Lena'];
      const ids = { Ben: 'p-ben', David: 'p-david', Emil: 'p-emil', Olaf: 'p-orga', Jonas: 'p-demo-jonas', Anna: 'p-anna', Clara: 'p-clara' };
      const chosen = data.names || {};
      const list = names.map(n => ({ name: n, playerId: ids[n] || chosen[n] || '' }));
      const open = list.filter(n => !n.playerId);
      if (!data.dryRun && open.length) throw apiError('IMPORT_BLOCKED');
      const first = t.teamId === 't-demo-1' && t.imported;
      if (!data.dryRun) t.imported = true;
      return {
        dryRun: data.dryRun !== false, names: list, membersAdded: [], matchdaysFound: 3, matchdaysCreated: first ? 0 : 3,
        fixturesCreated: first ? 0 : 6, answers: first ? 0 : 41, lineupPlaces: first ? 0 : 60, confirmed: first ? 0 : 3, warnings: [],
        problems: [...open.map(n => ({ code: 'NAME_AMBIGUOUS', name: n.name })), { code: 'DATE_DIFFERS', column: 2, date: '2026-10-04' }]
      };
    }
    case 'computeTeamStrength': {
      const t = findTeam();
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      t.strength = active(t).flatMap((m, i) => ['E', 'D', 'X'].map((d, j) => ({ playerId: m.playerId, discipline: d,
        level: 1 + ((i + j) % 5), share: 42 + ((i * 7 + j * 3) % 20), games: (i + j) % 4, gamesPrev: (i * 3 + j) % 7 })))
        .filter(x => x.games + x.gamesPrev > 0)
        .map(x => Object.assign(x, { levelLow: Math.max(1, x.level - (x.games + x.gamesPrev < 4 ? 2 : 0)), levelHigh: Math.min(5, x.level + (x.games + x.gamesPrev < 6 ? 1 : 0)) }));
      t.strengthComputedAt = new Date().toISOString();
      return { games: 546, persons: 106, predicted: 500, seasons: 2, values: t.strength.length, notInSquad: [], computedAt: t.strengthComputedAt };
    }
    case 'updateMatchday': {
      const [t, md] = teamOfMd(data.matchdayId);
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      if (data.version !== undefined && data.version !== md.version) throw apiError('VERSION_CONFLICT');
      const next = { venueId: md.venueId, meetTime: md.meetTime, meetingDate: md.meetingDate, status: md.status };
      if (data.venue) {
        const name = String(data.venue.name || '').trim();
        if (!name || /^[=+\-@]/.test(name)) throw apiError('INVALID_VENUE');
        let v = teamDemo.venues.find(x => x.name.toLowerCase() === name.toLowerCase());
        if (!v) { v = { venueId: 'mv-demo-' + Date.now(), name, address: data.venue.address || '' }; teamDemo.venues.push(v); }
        next.venueId = v.venueId;
      } else if (data.venueId !== undefined) {
        if (data.venueId && !teamDemo.venues.some(v => v.venueId === data.venueId)) throw apiError('VENUE_NOT_FOUND');
        next.venueId = data.venueId;
      }
      if (data.meetTime !== undefined) {
        if (data.meetTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.meetTime)) throw apiError('INVALID_TIME');
        next.meetTime = data.meetTime;
      }
      if (data.meetingDate !== undefined) {
        if (data.meetingDate && data.meetingDate > md.date) throw apiError('INVALID_MEETING_DATE');
        next.meetingDate = data.meetingDate || thursdayBefore(md.date);
      }
      if (data.canceled !== undefined) next.status = data.canceled ? 'CANCELED' : 'PLANNED';
      const changed = Object.keys(next).some(k => next[k] !== (k === 'status' ? md.status : md[k]));
      if (!changed) return { matchdayId: md.matchdayId, version: md.version, changed: false };
      const v = teamDemo.venues.find(x => x.venueId === next.venueId);
      Object.assign(md, next, { venue: v ? { name: v.name, address: v.address } : null, version: md.version + 1 });
      return { matchdayId: md.matchdayId, version: md.version, changed: true };
    }
    case 'importNuligaSchedule': {
      const t = findTeam();
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      if (!t.settings.nuligaUrl) throw apiError('NULIGA_URL_MISSING');
      return { matchdaysCreated: 0, matchdaysUpdated: 0, matchdaysMoved: 0, fixturesCreated: 0, fixturesUpdated: 0, newOpponents: [] };
    }
    default:
      throw apiError('FORBIDDEN');
  }
}
