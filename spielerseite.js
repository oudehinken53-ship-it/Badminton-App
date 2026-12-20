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

function playerStarRow(code, star, limits) {
  const R = window.BmsRing;
  const name = R.STAR_NAMES[code];
  if (!star) {
    return `<li class="player-goal is-soon">${R.starIcon(null, 44)}<div class="player-goal-text"><strong>${esc(name)}</strong>` +
      `<span>${esc(PLAYER_STAR_SOON[code] || '')}</span></div></li>`;
  }
  const top = Array.isArray(limits) ? limits[limits.length - 1] : 0;
  const goal = star.next || top || 1;
  const percent = Math.max(0, Math.min(100, Math.round((star.count / goal) * 100)));
  return `<li class="player-goal">${R.starIcon(star.tier, 44)}<div class="player-goal-text"><strong>${esc(star.title)}</strong>` +
    `<span class="player-goal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-label="${esc(name)}"><span style="width:${percent}%"></span></span>` +
    `<span>${esc(star.description)}</span></div></li>`;
}

function renderPlayerPage(box, page) {
  globalThis.appPerf?.frame('player');
  const R = window.BmsRing;
  const person = { playerId: page.playerId, name: `${page.firstName} ${page.lastName}`, initials: page.initials };
  const stars = new Map((page.stars || []).map(s => [s.star, s]));
  const streak = page.streak || {};
  const flame = streak.current > 0 && page.achv.flameStep >= 0
    ? R.flameIcon(streak.current, page.achv.flameStep, streak.jokerJustUsed === true, 34) : '';
  // Only the own page gets the jokers from the server
  const jokers = typeof streak.jokersLeft === 'number'
    ? `${streak.jokersLeft} von ${streak.jokers} Jokern übrig${streak.jokerJustUsed ? ', letzte Woche hat ein Joker die Serie gerettet' : ''}` : '';
  const cups = (page.cups || []).map(c => `<li>${esc(PLAYER_CUP_TEXT[c] || c)}</li>`).join('');
  box.innerHTML = `
    <div class="player-head">
      <div class="player-ring">${R.html(page.achv, avatarHtml(person, 'avatar-in-ring'), 150)}</div>
      <h2 class="player-name">${esc(page.firstName)} ${esc(page.lastName)}</h2>
      <p class="player-points">${esc(page.points)} Punkte in ${esc(page.seasonYear)}</p>
      ${page.probe ? '<p class="profile-note">Probelauf bis 31.12., zählt nicht für die Wertung 2026.</p>' : ''}
    </div>
    ${typeof achvActionsHtml === 'function' ? achvActionsHtml(page) : ''}
    <div class="pref-card player-card">${levelBarHtml(page.level)}</div>
    <div class="pref-card player-card">
      <h3 class="player-card-title">Cups</h3>
      ${cups ? `<ul class="player-cups">${cups}</ul>` : '<p class="profile-note">Noch kein Platz 1 in dieser Saison. Oben im Ring ist Platz dafür.</p>'}
    </div>
    <div class="pref-card player-card">
      <h3 class="player-card-title">Serie</h3>
      <div class="player-streak">${flame}<div><strong>${esc(streak.current || 0)} ${streak.current === 1 ? 'Woche' : 'Wochen'} in Folge</strong>
        ${jokers ? `<span>${esc(jokers)}</span>` : ''}<span>Längste Serie: ${esc(streak.longest || 0)} ${streak.longest === 1 ? 'Woche' : 'Wochen'}</span></div></div>
    </div>
    <div class="pref-card player-card">
      <h3 class="player-card-title">Sterne</h3>
      <ul class="player-goals">${(page.starOrder || R.STAR_ORDER).map(code => playerStarRow(code, stars.get(code), (page.starLimits || {})[code])).join('')}</ul>
      ${page.firstTraining ? `<p class="profile-note">Hallendebüt am ${esc(formatDate(page.firstTraining))}</p>` : ''}
    </div>
    ${typeof achvClaimsHtml === 'function' ? achvClaimsHtml(page) : ''}
    ${page.own ? `<p class="profile-note">Ob andere deine Erfolge sehen, stellst du unter Ich ein. Gerade: ${page.showAchievements ? 'sichtbar für deine Rangliste' : 'nur für dich'}. Die Ranglisten zeigen deinen Platz in jedem Fall.</p>` : ''}
  `;
  if (typeof bindAchvActions === 'function') bindAchvActions(box, page);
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
    showToast(saved.showAchievements ? 'Deine Rangliste sieht jetzt deinen Ring.' : 'Deinen Ring und deine Erfolgsseite siehst jetzt nur du. In den Ranglisten stehst du weiter.', 6000);
  } catch (err) {
    input.checked = !wanted;
    input.disabled = false;
    showToast(err.message, 6000);
    // No answer does not mean nothing was stored: show what the server has
    if (err.unclear) callApi('getProfile', {}, { quiet: true }).then(renderAchvSwitch, () => {});
  }
});

document.getElementById('myRingCard')?.addEventListener('click', () => openPlayerPage(state.currentUser && state.currentUser.playerId));
