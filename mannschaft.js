// Mannschaft: Spieltage, unverbindliche Vorabfrage, Aufstellung und Spielpraxis (docs/MANNSCHAFTSMODUL-KONZEPT.md).
// Nur sichtbar mit dem Schalter "mannschaft". Der Server prüft Schalter und Rechte selbst, die App bietet nur an.
// Läuft nach app.js und nutzt dessen Helfer: callApi, cachedRead, esc, showToast, berlinToday, navigate, ERROR_MESSAGES.

const TEAM_ACTIONS = new Set(['getTeamOverview', 'setMatchAvailability', 'saveLineup', 'publishLineup', 'confirmLineupPlayed',
  'setPlayerRating', 'saveTeamMember', 'importNuligaSchedule', 'updateMatchday']);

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
  INVALID_LEVEL: 'Die Stärke geht von 1 bis 5.'
});

const TEAM_ANSWERS = { YES: 'Ja', MAYBE: 'Vielleicht', NO: 'Nein' };
const TEAM_ART = { E: 'Einzel', D: 'Doppel', X: 'Mixed' };
const TEAM_STATE_TEXT = {
  OPEN: 'Vorabfrage läuft',
  DRAFT: 'Aufstellung in Arbeit',
  PUBLISHED: 'Aufstellung steht',
  CONFIRMED: 'Gespielt'
};

const team = { data: null, matchdayId: null, fixtureIdx: 0, draft: null, warnings: [] };

// --- Laden und Navigation ---

async function loadTeam() {
  const body = document.getElementById('teamBody');
  if (!team.data) body.innerHTML = '<p class="settings-note">Lädt …</p>';
  try {
    await cachedRead('getTeamOverview', {}, data => {
      team.data = data;
      renderTeam();
    }, { always: true });
  } catch (err) {
    body.innerHTML = `<p class="settings-note" role="alert">${esc(err.message)}</p>`;
  }
}

function openMatchday(matchdayId) {
  navigate(() => {
    team.matchdayId = matchdayId;
    team.fixtureIdx = 0;
    team.draft = null;
    team.warnings = [];
    renderTeam();
  });
}

function renderTeam() {
  const body = document.getElementById('teamBody');
  if (!team.data) return;
  const md = team.matchdayId && team.data.matchdays.find(m => m.matchdayId === team.matchdayId);
  body.innerHTML = md ? matchdayPageHtml(md) : overviewHtml();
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

// --- Übersicht ---

function overviewHtml() {
  const d = team.data;
  const next = nextMatchday();
  const rest = d.matchdays.filter(m => m !== next);
  const parts = [`
    <div class="team-head">
      <div><h3 class="team-title">${esc(d.team.name)}</h3>${d.team.league ? `<p class="settings-note">${esc(d.team.league)}</p>` : ''}</div>
      ${d.whatsappGroupUrl ? `<a class="btn btn-secondary team-wa" href="${esc(d.whatsappGroupUrl)}" target="_blank" rel="noopener">WhatsApp-Gruppe</a>` : ''}
    </div>`];
  if (!d.isMember && !d.canPlan) parts.push('<p class="settings-note">Du stehst nicht im Kader. Du siehst den Spielplan.</p>');
  parts.push(next ? matchdayCardHtml(next, true) : '<p class="settings-note">Kein Spieltag geplant.</p>');
  if (rest.length) {
    parts.push(`<h3 class="team-sub">Alle Spieltage</h3><ul class="team-list">${rest.map(matchdayRowHtml).join('')}</ul>`);
  }
  if (d.practice) parts.push(practiceHtml());
  if (d.canPlan) parts.push(plannerToolsHtml());
  return parts.join('');
}

function matchdayRowHtml(md) {
  const mine = md.mine && md.mine.answer ? `<span class="team-chip team-${md.mine.answer.toLowerCase()}">${TEAM_ANSWERS[md.mine.answer]}</span>` : '';
  const results = md.fixtures.filter(f => f.result).map(f => `${f.result} ${f.opponent}`).join(', ');
  const status = md.status === 'CANCELED' ? 'Abgesagt' : md.status === 'MOVED' ? 'Verschoben' : (results || TEAM_STATE_TEXT[md.lineupState] || '');
  return `<li><button class="team-row" data-team-open="${esc(md.matchdayId)}">
      <span class="team-row-date">${md.number ? esc(md.number) + '. ' : ''}${esc(teamDate(md.date))}</span>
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
        <span class="team-chip">${md.number ? esc(md.number) + '. Spieltag' : 'Spieltag'}</span>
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
      <h3 class="team-sub">Für Planer</h3>
      <button class="btn btn-secondary" id="teamImportBtn">Spielplan aus nuLiga holen</button>
      <p class="settings-note">Holt neue und geänderte Termine. Antworten und Aufstellungen bleiben erhalten.</p>
      ${ratingsHtml()}
    </section>`;
}

function ratingsHtml() {
  const members = team.data.members || [];
  if (!members.length) return '';
  const select = (m, art) => {
    const level = ratingOf(m.playerId, art);
    return `<label class="team-rating"><span>${TEAM_ART[art].charAt(0)}</span><select data-team-rating="${esc(m.playerId)}" data-art="${art}" aria-label="${esc(m.name)} ${TEAM_ART[art]}">
      <option value="">–</option>${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${level === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>`;
  };
  return `<details class="team-ratings"><summary>Spielstärke (nur für Planer sichtbar)</summary>
      <p class="settings-note">1 bis 5 je Einzel, Doppel und Mixed. Hilft beim Ordnen der Positionen. Spieler sehen das nicht.</p>
      ${members.map(m => `<div class="team-rating-row"><span>${esc(m.name)}</span>${['E', 'D', 'X'].map(a => select(m, a)).join('')}</div>`).join('')}
    </details>`;
}

// --- Spieltag (Detail) ---

function matchdayPageHtml(md) {
  const d = team.data;
  const parts = [`<button class="orga-back" data-team-back>‹ Alle Spieltage</button>`, matchdayCardHtml(md, false)];
  if (md.availability) parts.push(availabilityHtml(md));
  if (d.canPlan && md.status !== 'CANCELED') parts.push(lineupEditorHtml(md));
  return parts.join('');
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
    if (games.filter(g => g.art !== 'E').length > 1) out.push(`${name} hätte zwei Doppel oder Doppel und Mixed.`);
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
      const r = ratingOf(m.playerId, art);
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
  const serverHints = team.warnings.map(w => `${memberName(w.playerId)}: ${w.code === 'PLAYER_DECLINED' ? 'hat abgesagt' : 'hat nicht zugesagt'}`);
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
  if (t.dataset.teamOpen) return openMatchday(t.dataset.teamOpen);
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
  const md = team.matchdayId && team.data.matchdays.find(m => m.matchdayId === team.matchdayId);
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
    const r = await teamSave('importNuligaSchedule', {}, null);
    if (r) {
      const neu = r.newOpponents && r.newOpponents.length ? ` Neue Gegner: ${r.newOpponents.join(', ')}.` : '';
      showToast(`${r.matchdaysCreated} neue, ${r.matchdaysUpdated} geänderte, ${r.matchdaysMoved} verschobene Spieltage.${neu}`, 6000);
    }
  }
});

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
  if (el.dataset.teamRating && el.value) {
    teamSave('setPlayerRating', { playerId: el.dataset.teamRating, discipline: el.dataset.art, level: Number(el.value) }, 'Stärke gespeichert.');
  }
});

// --- Demo ohne Server: erfundene Mannschaft, Ben ist Mannschaftsführer ---

const teamDemo = (() => {
  const today = new Date(berlinToday() + 'T00:00:00Z');
  const day = n => new Date(today.getTime() + n * 86400000).toISOString().substring(0, 10);
  const members = [
    ['p-ben', 'Ben S.', 'M', 'CAPTAIN'], ['p-david', 'David D.', 'M'], ['p-emil', 'Emil E.', 'M'], ['p-orga', 'Olaf O.', 'M'],
    ['p-demo-jonas', 'Jonas K.', 'M'], ['p-anna', 'Anna M.', 'W'], ['p-clara', 'Clara K.', 'W'], ['p-demo-lena', 'Lena B.', 'W']
  ].map(([playerId, name, category, role]) => ({ playerId, name, category, role: role || 'PLAYER' }));
  const md = (id, n, date, state, fixtures, extra = {}) => ({ matchdayId: id, number: n, date, status: 'PLANNED', lineupState: state,
    meetingDate: '', meetTime: '', homeDay: false, host: '', venue: null, fixtures, ...extra });
  const fx = (id, opponent, home, start, result = '') => ({ fixtureId: id, opponent, home, start, result, lineup: [] });
  const matchdays = [
    md('md-1', 1, day(-60), 'CONFIRMED', [fx('fx-1a', 'TV Musterstadt 1', false, '10:00', '5:3'), fx('fx-1b', 'SC Beispiel 2', false, '12:00', '3:5')], { host: 'TV Musterstadt' }),
    md('md-2', 2, day(10), 'OPEN', [fx('fx-2a', 'TSV Irgendwo 1', true, '10:00'), fx('fx-2b', 'SC Beispiel 2', true, '12:00')], { homeDay: true, host: 'SV Union Lohne 1', venue: { name: 'Halle Lohne', address: '' } }),
    md('md-3', 3, day(45), 'OPEN', [fx('fx-3a', 'TV Musterstadt 1', false, '10:00'), fx('fx-3b', 'TSV Irgendwo 1', false, '12:00')], { host: 'SC Beispiel' })
  ];
  matchdays.forEach(m => { m.meetingDate = thursdayBefore(m.date); });
  const lineup = [['HE1', 1, 'p-ben'], ['HE2', 1, 'p-david'], ['HE3', 1, 'p-emil'], ['HD1', 1, 'p-ben'], ['HD1', 2, 'p-orga'],
    ['HD2', 1, 'p-david'], ['HD2', 2, 'p-demo-jonas'], ['MX', 1, 'p-emil'], ['MX', 2, 'p-anna'], ['DE', 1, 'p-clara'], ['DD', 1, 'p-anna'], ['DD', 2, 'p-demo-lena']];
  matchdays[0].fixtures.forEach(f => { f.lineup = lineup.map(([slot, position, playerId]) => ({ slot, position, playerId })); });
  const availability = { 'md-1': {}, 'md-2': { 'p-ben': 'YES', 'p-david': 'YES', 'p-orga': 'MAYBE', 'p-demo-jonas': 'YES', 'p-anna': 'YES', 'p-clara': 'NO', 'p-demo-lena': 'YES' }, 'md-3': {} };
  members.forEach(m => { availability['md-1'][m.playerId] = 'YES'; });
  return { members, matchdays, availability, trips: {}, ratings: [] };
})();

function thursdayBefore(iso) {
  const date = new Date(iso + 'T00:00:00Z');
  const weekday = date.getUTCDay() || 7;
  let back = (weekday - 4 + 7) % 7;
  if (back === 0) back = 7;
  return new Date(date.getTime() - back * 86400000).toISOString().substring(0, 10);
}

function teamMockApi(action, data, user) {
  const demo = teamDemo;
  const slots = [
    { slot: 'HE1', name: 'Herren 1', art: 'E', places: ['M'] }, { slot: 'HE2', name: 'Herren 2', art: 'E', places: ['M'] },
    { slot: 'HE3', name: 'Herren 3', art: 'E', places: ['M'] }, { slot: 'HD1', name: 'Herren Doppel 1', art: 'D', places: ['M', 'M'] },
    { slot: 'HD2', name: 'Herren Doppel 2', art: 'D', places: ['M', 'M'] }, { slot: 'MX', name: 'Mixed', art: 'X', places: ['M', 'W'] },
    { slot: 'DE', name: 'Damen 1', art: 'E', places: ['W'] }, { slot: 'DD', name: 'Damen Doppel', art: 'D', places: ['W', 'W'] }
  ];
  const planner = user.role === 'ADMIN' || demo.members.some(m => m.playerId === user.playerId && m.role === 'CAPTAIN');
  const member = demo.members.some(m => m.playerId === user.playerId);
  const findMd = id => {
    const md = demo.matchdays.find(m => m.matchdayId === id);
    if (!md) throw apiError('MATCHDAY_NOT_FOUND');
    return md;
  };
  const practice = () => demo.members.map(m => {
    const p = { playerId: m.playerId, games: 0, E: 0, D: 0, X: 0, yes: 0 };
    demo.matchdays.forEach(md => {
      if (md.lineupState === 'CONFIRMED') md.fixtures.forEach(f => f.lineup.forEach(l => {
        if (l.playerId === m.playerId) { p.games++; p[slots.find(s => s.slot === l.slot).art]++; }
      }));
      if ((md.date < berlinToday() || md.lineupState === 'CONFIRMED') && demo.availability[md.matchdayId][m.playerId] === 'YES') p.yes++;
    });
    return p;
  });
  switch (action) {
    case 'getTeamOverview': {
      const inSquad = planner || member;
      const name = id => (demo.members.find(m => m.playerId === id) || {}).name || '';
      const out = {
        team: { teamId: 't-demo', name: 'SV Union Lohne 1', league: 'Bezirksliga (Demo)', minMen: 4, minWomen: 2 },
        canPlan: planner, isMember: member, slots,
        matchdays: demo.matchdays.map(md => {
          const visible = planner || (inSquad && (md.lineupState === 'PUBLISHED' || md.lineupState === 'CONFIRMED'));
          const row = { ...md, fixtures: md.fixtures.map(f => ({ ...f, lineup: visible ? f.lineup.filter(l => l.playerId).map(l => ({ ...l, name: name(l.playerId) })) : undefined })) };
          if (member) row.mine = { answer: demo.availability[md.matchdayId][user.playerId] || '', joinsTrip: (demo.trips[md.matchdayId] || {})[user.playerId] || '' };
          if (inSquad) row.availability = Object.entries(demo.availability[md.matchdayId]).map(([playerId, answer]) => ({ playerId, answer, joinsTrip: (demo.trips[md.matchdayId] || {})[playerId] || '' }));
          return row;
        })
      };
      if (inSquad) {
        out.members = demo.members;
        out.practice = practice();
        out.whatsappGroupUrl = 'https://chat.whatsapp.com/';
      }
      if (planner) out.ratings = demo.ratings.slice();
      return out;
    }
    case 'setMatchAvailability': {
      const md = findMd(data.matchdayId);
      const playerId = data.playerId || user.playerId;
      if (playerId !== user.playerId && !planner) throw apiError('FORBIDDEN');
      if (!demo.members.some(m => m.playerId === playerId)) throw apiError('NOT_IN_SQUAD');
      if (md.lineupState === 'CONFIRMED') throw apiError('MATCHDAY_CLOSED');
      if (data.answer) demo.availability[md.matchdayId][playerId] = data.answer;
      if (data.joinsTrip !== undefined) (demo.trips[md.matchdayId] = demo.trips[md.matchdayId] || {})[playerId] = data.joinsTrip ? 'YES' : 'NO';
      return { matchdayId: md.matchdayId, playerId, answer: demo.availability[md.matchdayId][playerId] || '' };
    }
    case 'saveLineup': {
      if (!planner) throw apiError('FORBIDDEN');
      const md = demo.matchdays.find(m => m.fixtures.some(f => f.fixtureId === data.fixtureId));
      if (!md) throw apiError('FIXTURE_NOT_FOUND');
      const f = md.fixtures.find(x => x.fixtureId === data.fixtureId);
      f.lineup = data.entries.filter(e => e.playerId).map(e => ({ slot: e.slot, position: e.position, playerId: e.playerId }));
      if (md.lineupState === 'OPEN') md.lineupState = 'DRAFT';
      const answers = demo.availability[md.matchdayId];
      const warnings = f.lineup.filter(l => answers[l.playerId] !== 'YES').map(l => ({ code: answers[l.playerId] === 'NO' ? 'PLAYER_DECLINED' : 'PLAYER_NOT_CONFIRMED', slot: l.slot, playerId: l.playerId }));
      return { fixtureId: f.fixtureId, warnings, lineupState: md.lineupState };
    }
    case 'publishLineup': {
      if (!planner) throw apiError('FORBIDDEN');
      const md = findMd(data.matchdayId);
      if (md.lineupState === 'OPEN') throw apiError('LINEUP_NOT_READY');
      md.lineupState = 'PUBLISHED';
      return { matchdayId: md.matchdayId, lineupState: 'PUBLISHED' };
    }
    case 'confirmLineupPlayed': {
      if (!planner) throw apiError('FORBIDDEN');
      const md = findMd(data.matchdayId);
      if (md.date > berlinToday()) throw apiError('MATCHDAY_NOT_PLAYED');
      md.lineupState = 'CONFIRMED';
      return { matchdayId: md.matchdayId, lineupState: 'CONFIRMED' };
    }
    case 'setPlayerRating': {
      if (!planner) throw apiError('FORBIDDEN');
      demo.ratings = demo.ratings.filter(r => !(r.playerId === data.playerId && r.discipline === data.discipline));
      demo.ratings.push({ playerId: data.playerId, discipline: data.discipline, level: data.level, note: '' });
      return { playerId: data.playerId, discipline: data.discipline, level: data.level };
    }
    case 'importNuligaSchedule':
      if (!planner) throw apiError('FORBIDDEN');
      return { matchdaysCreated: 0, matchdaysUpdated: 0, matchdaysMoved: 0, fixturesCreated: 0, fixturesUpdated: 0, newOpponents: [] };
    default:
      throw apiError('FORBIDDEN');
  }
}
