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
  box.innerHTML = '<p class="detail-note">Lade …</p>';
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
      box.innerHTML = `<p class="detail-note">${esc(err.message)}</p>`;
      return;
    }
    box.innerHTML = `<p class="detail-note" role="alert">${esc(err.message)}</p>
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
  const rows = earned.map(code => {
    const star = stars.get(code);
    return erfLine(R.starIcon(star.tier, 40), esc(R.STAR_NAMES[code]), [esc(R.TIER_NAMES[star.tier] || '')], 'li');
  }).join('');
  return `${rows ? `<ul class="orga-rows">${rows}</ul>` : '<p class="detail-note">Noch kein Stern in dieser Saison.</p>'}
    ${earned.length && open.length ? `<p class="detail-note">Noch offen: ${open.map(code => esc(R.STAR_NAMES[code])).join(', ')}</p>` : ''}`;
}

// A row like that of a person: on the left a star or the flame instead of the picture, below the name grey lines
function erfLine(picture, name, lines, tag = 'div') {
  return `<${tag} class="person-row erf-line">${picture ? `<span aria-hidden="true">${picture}</span>` : ''}<span class="person-name"><strong>${name}</strong>${lines.filter(Boolean).map(line => `<small>${line}</small>`).join('')}</span></${tag}>`;
}

function renderPlayerPage(box, page) {
  globalThis.appPerf?.frame('player');
  const R = window.BmsRing;
  const person = { playerId: page.playerId, name: `${page.firstName} ${page.lastName}`, initials: page.initials };
  const streak = page.streak || {};
  const flame = streak.current > 0 && page.achv.flameStep >= 0 ? R.flameIcon(streak.current, page.achv.flameStep, false, 34) : '';
  const cups = (page.cups || []).map(c => `<li class="orga-entry"><strong>${esc(PLAYER_CUP_TEXT[c] || c)}</strong></li>`).join('');
  const weeks = n => `${esc(n)} ${n === 1 ? 'Woche' : 'Wochen'}`;
  box.innerHTML = `
    <div class="player-head">
      <div class="player-ring">${R.html(page.achv, avatarHtml(person, 'avatar-in-ring'), 150)}</div>
      <h2 class="wk-title">${esc(page.firstName)} ${esc(page.lastName)}</h2>
      <p>Level ${esc(page.level.level)} · ${esc(page.level.name)}</p>
      <p class="detail-note">${esc(page.points)} Punkte in ${esc(page.seasonYear)}</p>
      ${page.probe ? '<p class="detail-note">Probelauf bis 31.12., zählt nicht für die Wertung 2026.</p>' : ''}
    </div>
    ${cups ? `<h3 class="orga-group-title">Cups</h3><ul class="orga-rows">${cups}</ul>` : ''}
    <h3 class="orga-group-title">Sterne</h3>
    ${honourStarsHtml(page)}
    <h3 class="orga-group-title">Serie</h3>
    <div class="orga-rows">${erfLine(flame, streak.current > 0 ? `${weeks(streak.current)} in Serie` : 'Gerade keine Serie', [`Längste Serie: ${weeks(streak.longest || 0)}`])}</div>
    ${typeof achvActionsHtml === 'function' ? achvActionsHtml(page) : ''}
  `;
  if (typeof bindAchvActions === 'function') bindAchvActions(box, page, document.getElementById('playerClaimForm'), loadPlayerPage);
}

// --- Erfolge → Mein Fortschritt: one page with the own ring on top (Design-Review 3.12, decision 21.12.2026) ---
// getProgress draws the page at once, the own achievements (ring, streak, stars, entries) follow with
// getPlayerAchievements. Until then they keep their place (erfExpected). Without them (switch off, season not started)
// the page stands without ring and stars.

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
  const step = (done, title, todo, reached) => `<li${done ? ' class="is-ok"' : ''}>${ico(done ? 'check' : 'circle')}<span>${title}<small>${done ? reached : todo}</small></span></li>`;
  return `<h3 class="orga-group-title">Diese Woche</h3>
    <ul class="orga-rows health-rows">
      <li class="${first ? 'erf-done' : 'erf-lead'}">${first ? 'Wochenziel erreicht' : 'Ein Training reicht fürs Wochenziel.'}</li>
      ${step(first, 'Erstes Training', '+10 Punkte', '+10 Punkte erreicht')}
      ${step(second, 'Zweites Training', '+5 Punkte, freiwillig', '+5 Bonuspunkte erreicht')}
    </ul>`;
}

function erfGoalHtml(goal, yearMonth) {
  const month = formatMonth(yearMonth).split(' ')[0];
  const title = `<h3 class="orga-group-title">Dein ${esc(month)}</h3>`;
  if (goal.target === 0) return `${title}<p class="detail-note">In diesem Monat ist kein Ziel offen.</p>`;
  const boxes = Array.from({ length: goal.target }, (_, i) => `<span class="erf-box${i < goal.progress ? ' is-done' : ''}">${i < goal.progress ? ico('check') : ''}</span>`).join('');
  const left = Math.max(0, goal.target - goal.progress);
  return `${title}
    <div class="orga-rows"><div class="orga-entry">
      <strong>${esc(Math.min(goal.progress, goal.target))} von ${esc(goal.target)} Trainingswochen</strong>
      <div class="erf-boxes" aria-hidden="true">${boxes}</div>
      <div class="${goal.achieved ? 'erf-done' : 'erf-lead'}">${goal.achieved ? 'Monatsziel geschafft!' : `Noch ${left} ${left === 1 ? 'Trainingswoche' : 'Trainingswochen'} bis zu deinem Monatsziel.`}</div>
      <p>${goal.bonusAchieved ? 'Auch den freiwilligen Bonus hast du: eine Woche mit zwei Trainings.' : 'Freiwilliger Bonus: einmal im Monat eine Woche mit zwei Trainings.'}</p>
    </div></div>`;
}

function erfPlacesHtml(progress) {
  const row = (board, title, rank, value) => `<button class="orga-menu-item" type="button" data-erf-board="${board}">
      <span class="fold-text"><span>${title}</span><span class="fold-value">${rank ? `${rankText(rank)} · ` : ''}${value}</span></span></button>`;
  const weeks = progress.consistency.activeWeeks;
  return `<h3 class="orga-group-title">Meine Platzierungen</h3>
    <div class="orga-rows">
      ${row('MONTHLY', 'Monatscup', progress.monthly.rank, `${esc(progress.monthly.points)} Punkte`)}
      ${row('CONSISTENCY', 'Dauerbrenner', progress.consistency.rank, `${esc(weeks)} ${weeks === 1 ? 'Woche' : 'Wochen'}`)}
      ${row('ANNUAL', 'Jahrescup', progress.annual.rank, `${esc(progress.annual.points)} Punkte`)}
    </div>`;
}

function erfHeroHtml(progress, page) {
  const R = window.BmsRing;
  const me = state.currentUser || {};
  const person = { playerId: me.playerId, name: `${me.firstName || ''} ${me.lastName || ''}`.trim(), initials: `${(me.firstName || '?').charAt(0)}${(me.lastName || '').charAt(0)}`.toUpperCase() };
  const picture = page && R ? R.html(page.achv, avatarHtml(person, 'avatar-in-ring'), 120) : `<span class="erf-plain">${avatarHtml(person)}</span>`;
  const seen = page && typeof page.showAchievements === 'boolean'
    ? `<button class="erf-visibility" type="button"${page.wait ? '' : ` data-erf-visibility="${page.showAchievements}"`}>${ico(page.showAchievements ? 'users' : 'lock', 'orga-icon')}<span>${page.showAchievements ? 'Sichtbar für deine Rangliste, Trainer und Admins' : 'Dein Ring ist nur für dich sichtbar'}</span><u>Ändern</u></button>`
    : '';
  return `<div class="detail-card erf-hero">
      <div class="erf-hero-top">
        <div class="erf-ring${page?.wait ? ' is-waiting' : ''}">${picture}</div>
        <div class="erf-hero-text">
          <strong>${esc(person.name)}</strong>
          <span>Level ${esc(progress.level.level)} · ${esc(progress.level.name)}</span>
          <span class="erf-points"><strong>${esc(progress.annual.points)}</strong> Punkte in ${esc(progress.seasonYear)}</span>
        </div>
      </div>
      ${erfLevelLine(progress.level)}
      ${progress.probe ? '<p class="probe-hint">Probelauf bis 31.12., zählt nicht für die Wertung 2026.</p>' : ''}
      ${page?.wait || ''}${seen}
      ${page ? erfLegendHtml() : ''}
    </div>`;
}

function erfLevelLine(level) {
  const percent = Math.round(level.fraction * 100);
  return `<div class="level-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-label="Fortschritt zum nächsten Level"><span style="width: ${percent}%"></span></div>
    <p class="detail-note">${level.nextMinPoints === null ? 'Höchstes Level erreicht' : `Noch ${esc(level.pointsToNext)} Punkte bis ${esc(level.nextName)}`}</p>`;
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
  return `<details class="fold erf-legend"><summary>${ico('help', 'orga-icon')}<span class="fold-text">Was bedeutet mein Ring?</span></summary>
      <dl>${rows.map(([what, means]) => `<div><dt>${esc(what)}</dt><dd>${esc(means)}</dd></div>`).join('')}</dl>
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
  return `<h3 class="orga-group-title">Meine Serie</h3>
    ${page.wait || ''}<div class="orga-rows">
      ${erfLine(flame, current > 0 ? `${esc(current)} aktive ${current === 1 ? 'Woche' : 'Wochen'} in Serie` : 'Gerade keine Serie', [
        streak.jokerJustUsed ? 'Letzte Woche hat ein Joker deine Serie geschützt.' : '',
        `Längste Serie: ${esc(streak.longest || 0)} ${streak.longest === 1 ? 'Woche' : 'Wochen'}`,
        next ? `Nächste Flammenstufe in ${esc(next - current)} aktiven ${next - current === 1 ? 'Woche' : 'Wochen'}` : ''])}
      <div class="orga-entry">
        ${jokers ? `<div class="fold-text"><span>Joker: ${esc(streak.jokersLeft)} von ${esc(streak.jokers)} übrig</span><span class="erf-jokers" aria-hidden="true">${jokers}</span></div>` : ''}
        <p>Wochen ohne Training, etwa in den Ferien, unterbrechen die Serie nicht. Eine verpasste Woche fängt ein Joker auf.</p>
      </div>
    </div>`;
}

function erfStarCardHtml(code, star, limits, isAdmin) {
  const R = window.BmsRing;
  const name = R.STAR_NAMES[code];
  const action = ERF_STAR_ACTIONS[code];
  const label = code === 'HONOR' && isAdmin ? 'Einsatz eintragen' : action.label;
  const button = `<button class="team-link" type="button" ${action.kind ? `data-achv-kind="${action.kind}"` : `data-erf-tab="${action.tab}"`}>${label}</button>`;
  if (!star) return erfLine(R.starIcon(null, 40), esc(name), [esc(PLAYER_STAR_SOON[code] || '')], 'li');
  const steps = Array.isArray(limits) ? limits : [];
  const gold = star.tier === 'GOLD';
  const goal = star.next || steps[steps.length - 1] || 1;
  const percent = Math.max(0, Math.min(100, Math.round((star.count / goal) * 100)));
  const tiers = ['BRONZE', 'SILVER', 'GOLD'].map((tier, i) => steps[i] === undefined ? '' :
    `<span${star.count >= steps[i] ? ' class="is-done"' : ''}>${esc(R.TIER_NAMES[tier])} ${esc(steps[i])}</span>`).filter(Boolean).join(' · ');
  return `<li class="person-row erf-line erf-star">
      <span aria-hidden="true">${R.starIcon(star.tier, 40)}</span>
      <span class="person-name"><strong>${esc(name)}</strong>
      ${gold ? '<span class="erf-gold">Gold erreicht</span>' : `<span class="level-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-label="${esc(name)}"><span style="width:${percent}%"></span></span>`}
      <small>${esc(String(star.description || '').split(' · ')[0])}</small>
      <small class="erf-tiers" aria-label="Stufen: ${esc(['BRONZE', 'SILVER', 'GOLD'].filter((t, i) => steps[i] !== undefined).map((t, i) => `${R.TIER_NAMES[t]} ab ${steps[i]}`).join(', '))}">${tiers}</small>
      ${button}</span>
    </li>`;
}

function erfStarsHtml(page) {
  const R = window.BmsRing;
  const stars = new Map((page.stars || []).map(s => [s.star, s]));
  const isAdmin = state.currentUser?.role === 'ADMIN';
  const canClaim = Array.isArray(page.claims);
  return `<h3 class="orga-group-title">Meine Sterne</h3>
      ${page.wait || ''}<ul class="orga-rows">${(page.starOrder || R.STAR_ORDER).map(code => erfStarCardHtml(code, stars.get(code), (page.starLimits || {})[code], isAdmin)).join('')}</ul>
      ${page.firstTraining ? `<p class="detail-note">Hallendebüt am ${esc(formatDate(page.firstTraining))}</p>` : ''}
      ${canClaim ? '' : '<p class="detail-note">Turniere und Einsätze kannst du bald eintragen.</p>'}`;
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

// The page as it will most likely be, from what getProgress knows already. The same forms with it keep the place, so
// nothing moves when the answer comes. Of all that comes after wait nothing is seen or read out (.erf-wait in styles.css).
function erfExpected(progress) {
  const rules = BMS_SCORING_DEFAULT_RULES.badges;
  const streak = progress.records.streak || {};
  const badge = (key, value) => progress.badges.find(b => b[key] === value);
  return {
    wait: '<p class="detail-note erf-wait">Lade …</p>',
    achv: streak,
    showAchievements: !isYouthMember(),
    streak,
    flameSteps: rules.flameSteps,
    stars: window.BmsRing.STAR_ORDER.map(star => badge('star', star) || { star, count: 0, description: '0' }),
    starLimits: rules.stars,
    firstTraining: badge('code', 'FIRST_TRAINING')?.earnedOn,
    claims: []
  };
}

async function loadMyAchievements(progress) {
  const me = state.currentUser && state.currentUser.playerId;
  const hero = document.getElementById('erfHero');
  if (!me || !hero || !featureOn('erfolge')) return;
  let drawn = false;
  drawMyAchievements(progress, erfExpected(progress));
  try {
    await cachedRead('getPlayerAchievements', { playerId: me }, page => {
      if (!document.getElementById('erfHero') || state.currentUser?.playerId !== me) return;
      drawn = true;
      renderMyAchievements(progress, page);
    }, { scoped: true, slot: 'myAchievements' });
  } catch {
    // Switch off or the season has not started: the page stands without ring and stars
  }
  // Only the page this call belongs to, a newer one has its own answer on the way
  if (!drawn && document.getElementById('erfHero') === hero) drawMyAchievements(progress, null);
}

// page: the achievements, what is expected of them, or null for the page without ring and stars
function drawMyAchievements(progress, page, fresh) {
  document.getElementById('erfHero').innerHTML = erfHeroHtml(progress, page);
  document.getElementById('erfStreak').innerHTML = page ? erfStreakHtml(page) : '';
  document.getElementById('erfStars').innerHTML = page ? erfStarsHtml(page) : '';
  document.getElementById('erfClaims').innerHTML = page && typeof achvClaimsHtml === 'function' ? achvClaimsHtml(page, fresh) : '';
}

function renderMyAchievements(progress, page) {
  const fresh = erfNewDecisions(page.claims);
  drawMyAchievements(progress, page, new Set(fresh.map(c => c.claimId)));
  const news = document.getElementById('erfNews');
  news.innerHTML = fresh.length
    ? `<div class="orga-rows"><button class="orga-menu-item" type="button" data-erf-news>${ico('bell', 'orga-icon')} ${fresh.length === 1 ? 'Neue Entscheidung zu einem Eintrag' : `${fresh.length} neue Entscheidungen zu deinen Einträgen`}</button></div>`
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
  root.querySelectorAll('[data-erf-visibility]').forEach(btn => btn.onclick = () => openAchvSwitch(btn.dataset.erfVisibility === 'true'));
}

// "Ändern" next to the ring leads straight to the switch under Ich. On the first visit its row comes with the answer of
// the server. What it says is known here already, so the row stands at once, to be changed as soon as the server has
// confirmed it (renderAchvSwitch).
function openAchvSwitch(shown) {
  navigate(() => switchTab('settings'));
  const box = document.getElementById('achvBox');
  if (!box) return;
  if (box.hidden) {
    renderAchvSwitch({ showAchievements: shown });
    document.getElementById('achvShowInput').disabled = true;
  }
  box.open = true;
  // Only now: a change of page ends at its top
  box.scrollIntoView({ block: 'start' });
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

