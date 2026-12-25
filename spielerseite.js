// Erfolge am Avatar (DECISIONS 38, docs/ERFOLGE-AM-AVATAR.md): the page of a person and the switch under Ich.
// Uses the helpers of app.js (callApi, esc, avatarHtml, levelBarHtml, formatDate, showToast) and web/ring.js.
'use strict';

const PLAYER_CUP_TEXT = { YEAR: 'Platz 1 im Jahrescup', MONTH: 'Platz 1 im Monatscup', STREAK_CUP: 'Platz 1 im Dauerbrenner-Cup' };
// Only while the server is older than the app and does not know the claims yet
const PLAYER_STAR_SOON = { TOURNAMENTS: 'Turniere im Jahr: 1, 2 oder 3. Eintragen kommt bald.', HONOR: 'Einsätze für den Verein: 1, 3 oder 5. Vorschlagen kommt bald.' };

async function loadPlayerPage() {
  const box = document.getElementById('playerPage');
  if (!box) return;
  const playerId = state.playerPageId || (state.currentUser && state.currentUser.playerId);
  // Opened anew: a form left open on the page before is gone
  if (typeof closeAchvForm === 'function') closeAchvForm();
  box.innerHTML = '<p class="player-loading">Lade …</p>';
  const mine = () => (state.playerPageId || (state.currentUser && state.currentUser.playerId)) === playerId;
  // Another person's page only after the server has checked again that it may be seen (Pruefbericht 3.12, P0.2)
  const foreign = playerId !== (state.currentUser && state.currentUser.playerId);
  try {
    // Reuse like the other 3.09 views: the same page draws at once on return, a fresh answer follows.
    // Scoped to viewer identity and role (visibility differs per actor), kept in memory only, invalidated
    // by attendance and scoring writes through scoringReads. The slot keeps a newer player's answer on top.
    await cachedRead('getPlayerAchievements', { playerId }, page => {
      // Another person may have been opened in the meantime
      if (!mine()) return;
      renderPlayerPage(box, page);
    }, { scoped: true, slot: 'player', privateView: foreign });
  } catch (err) {
    // A late failure must not overwrite a more recent player
    if (!mine()) return;
    // Hidden on purpose is no fault: an explanation, no retry button
    if (err.code === 'ACHIEVEMENTS_HIDDEN') {
      box.innerHTML = `<p class="player-error">${esc(err.message)}</p>`;
      return;
    }
    box.innerHTML = `<p class="player-error">${esc(err.message)}</p>
      <div class="player-actions"><button class="btn btn-secondary" type="button" data-player-retry>Erneut laden</button></div>`;
    box.querySelector('[data-player-retry]').addEventListener('click', loadPlayerPage);
  }
}

// --- The page of another person: what they reached, like a small roll of honour (Design-Review 3.12, 9) ---
// Open goals, jokers and missed weeks are the person's own business, the server does not even send them.

function honourStarsHtml(page) {
  const R = window.BmsRing;
  const order = page.starOrder || R.STAR_ORDER;
  const stars = new Map((page.stars || []).map(s => [s.star, s]));
  const earned = order.filter(code => stars.get(code)?.tier);
  const open = order.filter(code => !stars.get(code)?.tier);
  const tiles = earned.map(code => {
    const star = stars.get(code);
    return `<li class="honour-star">${R.starIcon(star.tier, 40)}<span><strong>${esc(R.STAR_NAMES[code])}</strong><small>${esc(R.TIER_NAMES[star.tier] || '')}</small></span></li>`;
  }).join('');
  return `${tiles ? `<ul class="honour-stars">${tiles}</ul>` : '<p class="profile-note">Noch kein Stern in dieser Saison.</p>'}
    ${earned.length && open.length ? `<p class="profile-note">Noch offen: ${open.map(code => esc(R.STAR_NAMES[code])).join(', ')}</p>` : ''}`;
}

function renderPlayerPage(box, page) {
  globalThis.appPerf?.frame('player');
  const R = window.BmsRing;
  const person = { playerId: page.playerId, name: `${page.firstName} ${page.lastName}`, initials: page.initials };
  const streak = page.streak || {};
  const flame = streak.current > 0 && page.achv.flameStep >= 0 ? R.flameIcon(streak.current, page.achv.flameStep, false, 34) : '';
  const cups = (page.cups || []).map(c => `<li>${esc(PLAYER_CUP_TEXT[c] || c)}</li>`).join('');
  const weeks = n => `${esc(n)} ${n === 1 ? 'Woche' : 'Wochen'}`;
  box.innerHTML = `
    <div class="player-head">
      <div class="player-ring">${R.html(page.achv, avatarHtml(person, 'avatar-in-ring'), 150)}</div>
      <h2 class="player-name">${esc(page.firstName)} ${esc(page.lastName)}</h2>
      <p class="player-level">Level ${esc(page.level.level)} · ${esc(page.level.name)}</p>
      <p class="player-points">${esc(page.points)} Punkte in ${esc(page.seasonYear)}</p>
      ${page.probe ? '<p class="profile-note">Probelauf bis 31.12., zählt nicht für die Wertung 2026.</p>' : ''}
    </div>
    ${cups ? `<div class="pref-card player-card"><h3 class="player-card-title">Cups</h3><ul class="player-cups">${cups}</ul></div>` : ''}
    <div class="pref-card player-card">
      <h3 class="player-card-title">Sterne</h3>
      ${honourStarsHtml(page)}
    </div>
    <div class="pref-card player-card">
      <h3 class="player-card-title">Serie</h3>
      <div class="player-streak">${flame}<div>
        <strong>${streak.current > 0 ? `${weeks(streak.current)} in Serie` : 'Gerade keine Serie'}</strong>
        <span>Längste Serie: ${weeks(streak.longest || 0)}</span></div></div>
    </div>
    ${typeof achvActionsHtml === 'function' ? achvActionsHtml(page) : ''}
  `;
  if (typeof bindAchvActions === 'function') bindAchvActions(box, page, document.getElementById('playerClaimForm'), loadPlayerPage);
}

// --- Erfolge → Mein Fortschritt: one page with the own ring on top (Design-Review 3.12, decision 21.12.2026) ---
// getProgress draws the page at once, the own achievements (ring, streak, stars, entries) follow with
// getPlayerAchievements. Without them (switch off, season not started) the page stays as it is.

const ERF_SEEN_KEY = 'bms_seen_claim_decisions';
const ERF_STAR_ACTIONS = {
  DOUBLE_WEEKS: { label: 'Zu den Trainings', tab: 'sessions' },
  GUESTS: { label: 'Gast mitbringen', tab: 'sessions' },
  TOURNAMENTS: { label: 'Turnier eintragen', kind: 'TOURNAMENT' },
  HONOR: { label: 'Einsatz vorschlagen', kind: 'HONOR' }
};

function erfWeekHtml(week) {
  const first = week.points >= 10;
  const second = week.points >= 15;
  const step = (done, title, todo, reached) => `<li class="${done ? 'is-done' : ''}">${ico(done ? 'check' : 'circle')}<span><strong>${title}</strong><small>${done ? reached : todo}</small></span></li>`;
  return `<div class="pref-card erf-card">
      <h3 class="player-card-title">Diese Woche</h3>
      <p class="${first ? 'erf-done' : 'erf-lead'}">${first ? 'Wochenziel erreicht' : 'Ein Training reicht fürs Wochenziel.'}</p>
      <ul class="erf-steps">
        ${step(first, 'Erstes Training', '+10 Punkte', '+10 Punkte erreicht')}
        ${step(second, 'Zweites Training', '+5 Punkte, freiwillig', '+5 Bonuspunkte erreicht')}
      </ul>
    </div>`;
}

function erfGoalHtml(goal, yearMonth) {
  const month = formatMonth(yearMonth).split(' ')[0];
  if (goal.target === 0) return `<div class="pref-card erf-card"><h3 class="player-card-title">Dein ${esc(month)}</h3><p class="profile-note">In diesem Monat ist kein Ziel offen.</p></div>`;
  const boxes = Array.from({ length: goal.target }, (_, i) => `<span class="erf-box${i < goal.progress ? ' is-done' : ''}">${i < goal.progress ? ico('check') : ''}</span>`).join('');
  const left = Math.max(0, goal.target - goal.progress);
  return `<div class="pref-card erf-card">
      <h3 class="player-card-title">Dein ${esc(month)}</h3>
      <p class="erf-count"><strong>${esc(Math.min(goal.progress, goal.target))} von ${esc(goal.target)}</strong> Trainingswochen</p>
      <div class="erf-boxes" aria-hidden="true">${boxes}</div>
      <p class="${goal.achieved ? 'erf-done' : 'erf-lead'}">${goal.achieved ? 'Monatsziel geschafft!' : `Noch ${left} ${left === 1 ? 'Trainingswoche' : 'Trainingswochen'} bis zu deinem Monatsziel.`}</p>
      <p class="profile-note">${goal.bonusAchieved ? 'Auch den freiwilligen Bonus hast du: eine Woche mit zwei Trainings.' : 'Freiwilliger Bonus: einmal im Monat eine Woche mit zwei Trainings.'}</p>
    </div>`;
}

function erfPlacesHtml(progress) {
  const tile = (board, title, rank, value) => `<button class="erf-place" type="button" data-erf-board="${board}">
      <span>${title}</span><strong>${rankText(rank)}</strong><small>${value}</small></button>`;
  const weeks = progress.consistency.activeWeeks;
  return `<div class="pref-card erf-card">
      <h3 class="player-card-title">Meine Platzierungen</h3>
      <div class="erf-places">
        ${tile('MONTHLY', 'Monatscup', progress.monthly.rank, `${esc(progress.monthly.points)} Punkte`)}
        ${tile('CONSISTENCY', 'Dauerbrenner', progress.consistency.rank, `${esc(weeks)} ${weeks === 1 ? 'Woche' : 'Wochen'}`)}
        ${tile('ANNUAL', 'Jahrescup', progress.annual.rank, `${esc(progress.annual.points)} Punkte`)}
      </div>
    </div>`;
}

function erfHeroHtml(progress, page) {
  const R = window.BmsRing;
  const me = state.currentUser || {};
  const person = { playerId: me.playerId, name: `${me.firstName || ''} ${me.lastName || ''}`.trim(), initials: `${(me.firstName || '?').charAt(0)}${(me.lastName || '').charAt(0)}`.toUpperCase() };
  const picture = page && R ? R.html(page.achv, avatarHtml(person, 'avatar-in-ring'), 120) : `<span class="erf-plain">${avatarHtml(person)}</span>`;
  const seen = page && typeof page.showAchievements === 'boolean'
    ? `<button class="erf-visibility" type="button" data-erf-visibility>${ico(page.showAchievements ? 'users' : 'lock')}<span>${page.showAchievements ? 'Sichtbar für deine Rangliste, Trainer und Admins' : 'Dein Ring ist nur für dich sichtbar'}</span><u>Ändern</u></button>`
    : '';
  return `<div class="erf-hero">
      <div class="erf-hero-top">
        <div class="erf-ring">${picture}</div>
        <div class="erf-hero-text">
          <strong class="erf-name">${esc(person.name)}</strong>
          <span>Level ${esc(progress.level.level)} · ${esc(progress.level.name)}</span>
          <span class="erf-points"><strong>${esc(progress.annual.points)}</strong> Punkte in ${esc(progress.seasonYear)}</span>
        </div>
      </div>
      ${erfLevelLine(progress.level)}
      ${progress.probe ? '<p class="probe-hint">Probelauf bis 31.12., zählt nicht für die Wertung 2026.</p>' : ''}
      ${seen}
      ${page ? erfLegendHtml() : ''}
    </div>`;
}

function erfLevelLine(level) {
  const percent = Math.round(level.fraction * 100);
  return `<div class="level-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-label="Fortschritt zum nächsten Level"><span style="width: ${percent}%"></span></div>
    <div class="level-next">${level.nextMinPoints === null ? 'Höchstes Level erreicht' : `Noch ${esc(level.pointsToNext)} Punkte bis ${esc(level.nextName)}`}</div>`;
}

function erfLegendHtml() {
  const R = window.BmsRing;
  const rows = [
    ['Farbe des Rings', 'dein Level, von Weiß bis zur Union-Legende'],
    ['Oben', 'dein höchster Cup in dieser Saison, das ∞ steht für den Dauerbrenner-Cup'],
    [`Oben rechts`, R.STAR_NAMES.DOUBLE_WEEKS], [`Unten rechts`, R.STAR_NAMES.GUESTS],
    [`Unten links`, R.STAR_NAMES.TOURNAMENTS], [`Oben links`, R.STAR_NAMES.HONOR],
    ['Sterne', 'Bronze, Silber oder Gold, ein heller Stern ist noch offen'],
    ['Flamme unten', 'deine Serie in Wochen, blass nach einem Joker']
  ];
  return `<details class="erf-legend"><summary>${ico('help')} Was bedeutet mein Ring?</summary>
      <dl>${rows.map(([what, means]) => `<dt>${esc(what)}</dt><dd>${esc(means)}</dd>`).join('')}</dl>
    </details>`;
}

function erfStreakHtml(page) {
  const R = window.BmsRing;
  const streak = page.streak || {};
  const current = streak.current || 0;
  const steps = page.flameSteps || [];
  const next = steps.find(step => step > current);
  const flame = current > 0 && page.achv.flameStep >= 0 ? R.flameIcon(current, page.achv.flameStep, streak.jokerJustUsed === true, 40) : '';
  const jokers = Array.from({ length: streak.jokers || 0 }, (_, i) => `<span class="erf-joker${i < streak.jokersLeft ? '' : ' is-used'}" title="${i < streak.jokersLeft ? 'Joker übrig' : 'Joker eingesetzt'}"></span>`).join('');
  return `<div class="pref-card erf-card">
      <h3 class="player-card-title">Meine Serie</h3>
      <div class="player-streak">${flame}<div>
        <strong>${current > 0 ? `${esc(current)} aktive ${current === 1 ? 'Woche' : 'Wochen'} in Serie` : 'Gerade keine Serie'}</strong>
        ${streak.jokerJustUsed ? '<span>Letzte Woche hat ein Joker deine Serie geschützt.</span>' : ''}
        <span>Längste Serie: ${esc(streak.longest || 0)} ${streak.longest === 1 ? 'Woche' : 'Wochen'}</span>
        ${next ? `<span>Nächste Flammenstufe in ${esc(next - current)} aktiven ${next - current === 1 ? 'Woche' : 'Wochen'}</span>` : ''}
      </div></div>
      ${jokers ? `<div class="erf-jokers"><span>Joker: ${esc(streak.jokersLeft)} von ${esc(streak.jokers)} übrig</span><span class="erf-joker-row" aria-hidden="true">${jokers}</span></div>` : ''}
      <p class="profile-note">Wochen ohne Training, etwa in den Ferien, unterbrechen die Serie nicht. Eine verpasste Woche fängt ein Joker auf.</p>
    </div>`;
}

function erfStarCardHtml(code, star, limits, isAdmin) {
  const R = window.BmsRing;
  const name = R.STAR_NAMES[code];
  const action = ERF_STAR_ACTIONS[code];
  const label = code === 'HONOR' && isAdmin ? 'Einsatz eintragen' : action.label;
  const button = action.kind
    ? `<button class="btn btn-secondary erf-star-action" type="button" data-achv-kind="${action.kind}">${label}</button>`
    : `<button class="btn btn-secondary erf-star-action" type="button" data-erf-tab="${action.tab}">${label}</button>`;
  if (!star) {
    return `<li class="erf-star">${R.starIcon(null, 40)}<strong>${esc(name)}</strong><small>${esc(PLAYER_STAR_SOON[code] || '')}</small></li>`;
  }
  const steps = Array.isArray(limits) ? limits : [];
  const gold = star.tier === 'GOLD';
  const goal = star.next || steps[steps.length - 1] || 1;
  const percent = Math.max(0, Math.min(100, Math.round((star.count / goal) * 100)));
  const tiers = ['BRONZE', 'SILVER', 'GOLD'].map((tier, i) => steps[i] === undefined ? '' :
    `<span class="${star.count >= steps[i] ? 'is-done' : ''}">${esc(R.TIER_NAMES[tier])} ${esc(steps[i])}</span>`).join('');
  return `<li class="erf-star${gold ? ' is-gold' : ''}">
      ${R.starIcon(star.tier, 40)}
      <strong>${esc(name)}</strong>
      ${gold ? '<span class="erf-gold">Gold erreicht</span>' : `<span class="player-goal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-label="${esc(name)}"><span style="width:${percent}%"></span></span>`}
      <small>${esc(String(star.description || '').split(' · ')[0])}</small>
      <span class="erf-tiers" aria-label="Stufen: ${esc(['BRONZE', 'SILVER', 'GOLD'].filter((t, i) => steps[i] !== undefined).map((t, i) => `${R.TIER_NAMES[t]} ab ${steps[i]}`).join(', '))}">${tiers}</span>
      ${button}
    </li>`;
}

function erfStarsHtml(page) {
  const R = window.BmsRing;
  const stars = new Map((page.stars || []).map(s => [s.star, s]));
  const isAdmin = state.currentUser?.role === 'ADMIN';
  const canClaim = Array.isArray(page.claims);
  return `<div class="pref-card erf-card">
      <h3 class="player-card-title">Meine Sterne</h3>
      <ul class="erf-stars">${(page.starOrder || R.STAR_ORDER).map(code => erfStarCardHtml(code, stars.get(code), (page.starLimits || {})[code], isAdmin)).join('')}</ul>
      ${page.firstTraining ? `<p class="profile-note">Hallendebüt am ${esc(formatDate(page.firstTraining))}</p>` : ''}
      ${canClaim ? '' : '<p class="profile-note">Turniere und Einsätze kannst du bald eintragen.</p>'}
    </div>`;
}

function erfSeenDecisions() {
  try { return new Set(JSON.parse(localStorage.getItem(ERF_SEEN_KEY) || '[]')); } catch { return new Set(); }
}

// A decision the member has not seen yet: marked once, also without a push (Pruefbericht 3.12, P1.3)
function erfNewDecisions(claims) {
  const seen = erfSeenDecisions();
  return (claims || []).filter(c => c.status !== 'SUBMITTED' && !seen.has(`${c.claimId}:${c.status}`));
}

function erfMarkDecisionsSeen(claims) {
  const keys = (claims || []).filter(c => c.status !== 'SUBMITTED').map(c => `${c.claimId}:${c.status}`);
  try { localStorage.setItem(ERF_SEEN_KEY, JSON.stringify(keys)); } catch {}
}

async function loadMyAchievements(progress) {
  const me = state.currentUser && state.currentUser.playerId;
  const hero = document.getElementById('erfHero');
  if (!me || !hero || !featureOn('erfolge')) return;
  try {
    await cachedRead('getPlayerAchievements', { playerId: me }, page => {
      if (!document.getElementById('erfHero') || state.currentUser?.playerId !== me) return;
      renderMyAchievements(progress, page);
    }, { scoped: true, slot: 'myAchievements' });
  } catch {
    // Switch off or the season has not started: the page stays without ring and stars
  }
}

function renderMyAchievements(progress, page) {
  const fresh = erfNewDecisions(page.claims);
  document.getElementById('erfHero').innerHTML = erfHeroHtml(progress, page);
  document.getElementById('erfStreak').innerHTML = erfStreakHtml(page);
  document.getElementById('erfStars').innerHTML = erfStarsHtml(page);
  document.getElementById('erfClaims').innerHTML = typeof achvClaimsHtml === 'function' ? achvClaimsHtml(page, new Set(fresh.map(c => c.claimId))) : '';
  const news = document.getElementById('erfNews');
  news.innerHTML = fresh.length
    ? `<button class="erf-news" type="button" data-erf-news>${ico('bell')}<span>${fresh.length === 1 ? 'Neue Entscheidung zu einem Eintrag' : `${fresh.length} neue Entscheidungen zu deinen Einträgen`}</span>${ico('chev')}</button>`
    : '';
  news.querySelector('[data-erf-news]')?.addEventListener('click', () => document.getElementById('erfClaims').scrollIntoView({ block: 'start', behavior: 'smooth' }));
  erfMarkDecisionsSeen(page.claims);
  const body = dom.profileBody;
  if (typeof bindAchvActions === 'function') bindAchvActions(document.getElementById('erfStars'), page, document.getElementById('erfClaimForm'), () => loadProfile());
  bindErfolgeLinks(body);
}

function bindErfolgeLinks(root) {
  root.querySelectorAll('[data-erf-board]').forEach(btn => btn.onclick = () => openLeaderboard(btn.dataset.erfBoard));
  root.querySelectorAll('[data-erf-tab]').forEach(btn => btn.onclick = () => navigate(() => switchTab(btn.dataset.erfTab)));
  root.querySelectorAll('[data-erf-visibility]').forEach(btn => btn.onclick = () => navigate(() => {
    switchTab('settings');
    const box = document.getElementById('achvBox');
    if (box) { box.open = true; box.scrollIntoView({ block: 'start' }); }
  }));
}

// --- Ich: "Meine Erfolge anderen zeigen" ---

function renderAchvSwitch(profile) {
  const box = document.getElementById('achvBox');
  const input = document.getElementById('achvShowInput');
  if (!box || !input) return;
  const known = profile && typeof profile.showAchievements === 'boolean';
  box.hidden = !(known && featureOn('erfolge'));
  if (!known) return;
  input.checked = profile.showAchievements;
  input.disabled = false;
  const value = document.getElementById('achvValue');
  if (value) value.textContent = profile.showAchievements ? 'An' : 'Aus';
}

document.getElementById('achvShowInput')?.addEventListener('change', async event => {
  const input = event.target;
  const wanted = input.checked;
  input.disabled = true;
  try {
    // Shows what the server stored, never the guess
    const saved = await callApi('setShowAchievements', { show: wanted });
    renderAchvSwitch({ showAchievements: saved.showAchievements });
    showToast(saved.showAchievements ? 'Deine Rangliste sieht jetzt deinen Ring.' : 'Deinen Ring und deine Erfolgsseite siehst jetzt nur du. In den Ranglisten stehst du weiter.' + lateNote(saved), 6000);
  } catch (err) {
    input.checked = !wanted;
    input.disabled = false;
    showToast(err.message, 6000);
    // No answer does not mean nothing was stored: show what the server has
    if (err.unclear) callApi('getProfile', {}, { quiet: true }).then(renderAchvSwitch, () => {});
  }
});

