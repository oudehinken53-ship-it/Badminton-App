// Anträge für die Sterne „Turnier“ und „Ehrenstern“ (DECISIONS 38, docs/ERFOLGE-AM-AVATAR.md, Abschnitt 2).
// Mitglieder tragen ein gespieltes Turnier ein oder schlagen einen Einsatz für den Verein vor, für sich oder von
// der Spielerseite aus für andere. Admins geben unter Orga → Turniere & Einsätze frei oder tragen direkt ein.
// Der Server prüft Schalter, Rechte, Datum und Grenzen selbst (BMS2_Erfolge.js).
// Läuft nach app.js und spielerseite.js und nutzt deren Helfer: callApi, esc, showToast, formatDate, loadPlayerPage.

['listAchievementClaims'].forEach(action => READ_ACTIONS.add(action));

const ACHV_CLAIM_ERRORS = {
  CLAIM_TITLE_MISSING: 'Bitte schreib kurz, worum es geht, mindestens drei Zeichen.',
  CLAIM_TEXT_TOO_LONG: 'Der Text ist zu lang. Bitte kürzen.',
  INVALID_CLAIM_DATE: 'Bitte wähle einen Tag in diesem Jahr, der nicht in der Zukunft liegt.',
  INVALID_CLAIM_LINK: 'Der Link passt nicht. Er muss mit https:// beginnen.',
  CLAIM_DUPLICATE: 'Das ist für diesen Tag schon eingetragen.',
  CLAIM_LIMIT: 'Heute hast du schon fünf Einträge geschickt. Morgen geht es wieder.',
  CLAIM_ONLY_OWN_TOURNAMENT: 'Turniere trägt jeder für sich selbst ein.',
  CLAIM_REASON_MISSING: 'Bitte gib einen kurzen Grund an, das Mitglied sieht ihn.',
  CLAIM_CLOSED: 'Diesen Eintrag hat inzwischen schon jemand bearbeitet. Die Liste wurde neu geladen.',
  CLAIM_NOT_FOUND: 'Diesen Eintrag gibt es nicht mehr.',
  INVALID_CLAIM: 'Der Eintrag passt nicht. Bitte die App neu laden.'
};
Object.keys(ACHV_CLAIM_ERRORS).forEach(code => { if (!(code in ERROR_MESSAGES)) ERROR_MESSAGES[code] = ACHV_CLAIM_ERRORS[code]; });

const ACHV_KIND_LABELS = { TOURNAMENT: 'Turnier', HONOR: 'Einsatz' };
const ACHV_STATUS_LABELS = { SUBMITTED: 'Wartet auf Freigabe', APPROVED: 'Freigegeben, zählt', REJECTED: 'Abgelehnt' };
const ACHV_STATUS_ICONS = { SUBMITTED: 'refresh', APPROVED: 'check', REJECTED: 'x' };

// Ein offenes Formular. box: wo es steht. Die Felder leben nur im Formular, ein Fehler lässt sie stehen.
const achvForm = { box: null, kind: '', playerId: '', requestId: null, unclear: false, sending: false, done: null, opener: null };
const achvInbox = { data: null };

function achvFormHasDraft() {
  return Boolean(achvForm.box && achvForm.box.isConnected && achvForm.box.offsetParent !== null &&
    [...achvForm.box.querySelectorAll('input, select')].some(input => input.value.trim()));
}

// Ein getippter, noch nicht abgeschickter Grund unter Orga → Turniere & Einsätze
function achvReasonHasDraft() {
  const box = document.getElementById('achvInbox');
  return Boolean(box && box.offsetParent !== null && [...box.querySelectorAll('[data-achv-reason]')].some(input => input.value.trim()));
}

// Ein zweiter Tipp auf einen der Knöpfe darf Getipptes nicht still löschen
async function mayReplaceAchvForm(box, options) {
  if (achvForm.sending) {
    showToast('Speichern läuft noch.');
    return false;
  }
  if (!achvFormHasDraft()) return true;
  if (achvForm.box === box && achvForm.kind === options.kind && achvForm.playerId === (options.playerId || '')) {
    box.scrollIntoView?.({ block: 'start' });
    box.querySelector('#achvTitle')?.focus({ preventScroll: true });
    return false;
  }
  return askInPage('Dein Eintrag ist noch nicht abgeschickt. Verwerfen?', 'Verwerfen');
}

function closeAchvForm() {
  if (achvForm.box) achvForm.box.replaceChildren();
  Object.assign(achvForm, { box: null, kind: '', playerId: '', requestId: null, unclear: false, done: null, opener: null });
}

/**
 * options: kind, playerId (leer: aus der Auswahl members), playerName (leer: für einen selbst), members, done().
 */
async function openAchvForm(box, options) {
  const opener = document.activeElement;
  if (!(await mayReplaceAchvForm(box, options))) return;
  closeAchvForm();
  Object.assign(achvForm, { box, kind: options.kind, playerId: options.playerId || '', done: options.done, opener });
  const isAdmin = state.currentUser?.role === 'ADMIN';
  const tournament = options.kind === 'TOURNAMENT';
  const today = berlinToday();
  const title = tournament ? 'Turnier eintragen' : `Einsatz ${isAdmin ? 'eintragen' : 'vorschlagen'}`;
  const members = options.members ? `<label class="feedback-label" for="achvMember">Mitglied</label>
      <select id="achvMember" class="demo-selector"><option value="">Bitte wählen</option>${options.members.map(m => `<option value="${esc(m.playerId)}">${esc(m.name)}</option>`).join('')}</select>` : '';
  box.innerHTML = `<form class="pref-card achv-form" novalidate>
      <h3 class="player-card-title">${title}${options.playerName ? ` für ${esc(options.playerName)}` : ''}</h3>
      <p class="settings-note">${tournament
        ? 'Ranglisten-, Hobby- und Vereinsturniere zählen. Mannschaftsspieltage nicht.'
        : 'Etwas, das dem Verein geholfen hat, zum Beispiel Grillen beim Kinderfest oder Aufbau beim Vereinsturnier.'}</p>
      ${members}
      <label class="feedback-label" for="achvTitle">${tournament ? 'Name des Turniers' : 'Was wurde gemacht?'}</label>
      <input id="achvTitle" class="demo-selector" type="text" maxlength="80" autocomplete="off">
      <label class="feedback-label" for="achvDate">Datum</label>
      <input id="achvDate" class="demo-selector" type="date" min="${today.substring(0, 4)}-01-01" max="${today}">
      ${tournament ? `<label class="feedback-label" for="achvPlace">Ort (freiwillig)</label>
      <input id="achvPlace" class="demo-selector" type="text" maxlength="60" autocomplete="off">
      <label class="feedback-label" for="achvLink">Link zum Turnier (freiwillig)</label>
      <input id="achvLink" class="demo-selector" type="url" maxlength="300" inputmode="url" placeholder="https://" autocomplete="off">` : ''}
      <p class="settings-note">${isAdmin ? 'Als Admin trägst du direkt ein, es zählt sofort.' : 'Ein Admin gibt den Eintrag frei, erst dann zählt er.'}</p>
      <div class="profile-request-actions">
        <button class="btn btn-secondary" type="button" data-achv-cancel>Abbrechen</button>
        <button class="btn btn-primary" type="submit">${isAdmin ? 'Eintragen' : 'Zur Freigabe einreichen'}</button>
      </div>
    </form>`;
  const form = box.querySelector('form');
  // Nach einer klaren Ablehnung ist nichts gespeichert: geänderte Angaben bekommen eine neue Nummer
  form.addEventListener('input', () => { if (!achvForm.unclear) achvForm.requestId = null; });
  form.addEventListener('submit', event => {
    event.preventDefault();
    sendAchvForm(form);
  });
  box.querySelector('[data-achv-cancel]').addEventListener('click', () => {
    const opener = achvForm.opener;
    closeAchvForm();
    if (opener?.isConnected) opener.focus();
  });
  box.scrollIntoView?.({ block: 'start' });
  (document.getElementById('achvMember') || document.getElementById('achvTitle')).focus({ preventScroll: true });
}

// After an unclear outcome the entry may already be stored under this number: the fields stay as they
// were sent until the server has answered, so a resend can never confirm other details (Pruefbericht 3.12, P1.4)
function lockAchvFields(form, locked) {
  form.querySelectorAll('input, select, textarea').forEach(field => {
    if (field.tagName === 'SELECT') field.disabled = locked;
    else field.readOnly = locked;
  });
  let note = form.querySelector('[data-achv-unclear]');
  if (locked && !note) {
    note = document.createElement('p');
    note.className = 'settings-note';
    note.dataset.achvUnclear = '';
    note.setAttribute('role', 'status');
    note.textContent = 'Noch unklar, ob der Eintrag angekommen ist. Schick ihn unverändert noch einmal ab, er kommt nur einmal an. Ändern kannst du ihn danach.';
    form.querySelector('.profile-request-actions')?.before(note);
  }
  if (!locked) note?.remove();
}

async function sendAchvForm(form) {
  if (achvForm.sending) return;
  const value = id => (form.querySelector('#' + id)?.value || '').trim();
  const picker = form.querySelector('#achvMember');
  const data = { kind: achvForm.kind, title: value('achvTitle'), dateLocal: value('achvDate') };
  const playerId = picker ? picker.value : achvForm.playerId;
  if (picker && !playerId) { showToast('Bitte wähle ein Mitglied.', 5000); return; }
  if (data.title.length < 3) { showToast(ERROR_MESSAGES.CLAIM_TITLE_MISSING, 5000); return; }
  if (!data.dateLocal) { showToast(ERROR_MESSAGES.INVALID_CLAIM_DATE, 5000); return; }
  if (playerId) data.playerId = playerId;
  if (achvForm.kind === 'TOURNAMENT') Object.assign(data, { place: value('achvPlace'), link: value('achvLink') });
  if (!achvForm.requestId) {
    achvForm.requestId = crypto.randomUUID();
    achvForm.unclear = false;
  }
  data.requestId = achvForm.requestId;
  const done = achvForm.done;
  const buttons = form.querySelectorAll('button');
  achvForm.sending = true;
  buttons.forEach(b => { b.disabled = true; });
  try {
    const saved = await callApi('submitAchievementClaim', data);
    if (form.isConnected) closeAchvForm();
    showToast(saved.status === 'APPROVED' ? 'Eingetragen, zählt sofort.' : 'Eingereicht. Er steht jetzt unter Meine Einträge und zählt nach der Freigabe.', 6000);
    if (done) await done();
    // Straight to the entry, so its state is seen (Design-Review 3.12, 11.2)
    document.getElementById('erfClaimsCard')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  } catch (err) {
    achvForm.unclear = Boolean(err.unclear);
    if (!err.unclear) achvForm.requestId = null;
    if (form.isConnected) lockAchvFields(form, achvForm.unclear);
    showToast(err.unclear ? 'Keine Antwort vom Server. Bitte gleich noch einmal abschicken, der Eintrag kommt nur einmal an.' : err.message, 6000);
  } finally {
    achvForm.sending = false;
    buttons.forEach(b => { b.disabled = false; });
  }
}

// --- Spielerseite: Knöpfe und eigene Einträge (aufgerufen von renderPlayerPage) ---

// On the page of another person: propose work for the club, admins also enter a tournament. The own
// buttons sit in the star cards of Erfolge → Mein Fortschritt (spielerseite.js).
function achvActionsHtml(page) {
  if (page.own) return '';
  const isAdmin = state.currentUser?.role === 'ADMIN';
  return `<div class="player-actions player-actions-quiet">
      ${isAdmin ? '<button class="btn btn-secondary" type="button" data-achv-kind="TOURNAMENT">Turnier eintragen</button>' : ''}
      <button class="btn btn-secondary" type="button" data-achv-kind="HONOR">Einsatz ${isAdmin ? 'eintragen' : 'vorschlagen'}</button>
    </div>`;
}

// fresh: ids of decisions the member sees for the first time, marked as new
function achvClaimsHtml(page, fresh = new Set()) {
  if (!Array.isArray(page.claims)) return '';
  const items = page.claims.map(c => `<li class="achv-claim${fresh.has(c.claimId) ? ' is-new' : ''}">
        <strong>${esc(c.title)}${fresh.has(c.claimId) ? ' <span class="achv-new">Neu</span>' : ''}</strong>
        <span>${esc(ACHV_KIND_LABELS[c.kind] || c.kind)}${c.forSelf ? '' : ` für ${esc(c.playerName)}`} · ${esc(formatDate(c.dateLocal))}${c.place ? ` · ${esc(c.place)}` : ''}</span>
        <span class="achv-status achv-status-${esc(c.status)}">${ico(ACHV_STATUS_ICONS[c.status] || 'circle')}${esc(ACHV_STATUS_LABELS[c.status] || c.status)}${c.status === 'REJECTED' && c.reason ? `: ${esc(c.reason)}` : ''}</span>
        ${c.status === 'SUBMITTED' ? '<small>Nach der Freigabe zählt der Eintrag für deinen Stern.</small>' : ''}
      </li>`).join('');
  return `<div class="pref-card player-card" id="erfClaimsCard">
      <h3 class="player-card-title">Meine Einträge</h3>
      ${items ? `<ul class="achv-claims">${items}</ul>` : '<p class="profile-note">Noch keine Turniere oder Einsätze eingetragen. Das geht bei den Sternen Turnier und Ehrenstern.</p>'}
    </div>`;
}

function bindAchvActions(box, page, formBox, done) {
  box.querySelectorAll('[data-achv-kind]').forEach(btn => btn.addEventListener('click', () => {
    openAchvForm(formBox, {
      kind: btn.dataset.achvKind,
      playerId: page.playerId,
      playerName: page.own ? '' : page.firstName,
      done
    });
  }));
}

// --- Orga → Turniere & Einsätze, nur für Admins ---

function showAchvClaimCount(count) {
  state.achvClaimCount = count;
  const label = document.getElementById('orgaMenuAchvCount');
  if (label) label.textContent = count > 0 ? `${count} ${count === 1 ? 'Eintrag wartet' : 'Einträge warten'}` : 'Einträge für die Sterne freigeben';
  if (typeof renderOrgaTodo === 'function') renderOrgaTodo();
}

// Für „Das steht an“ und die Zahl im Menü, still im Hintergrund
async function refreshAchvClaimCount() {
  const isLatest = appPerf.guard('achvCount', true);
  try {
    const inbox = await callApi('listAchievementClaims', {}, { quiet: true });
    if (!isLatest()) return;
    showAchvClaimCount(inbox.open.length);
    return true;
  } catch {
    // Die Zahl ist nur ein Hinweis
  }
}

async function openAchvInbox() {
  const isLatest = appPerf.guard('achvInbox');
  const box = document.getElementById('achvInbox');
  if (!achvInbox.data) box.textContent = 'Lade …';
  try {
    const inbox = await callApi('listAchievementClaims');
    if (!isLatest()) return;
    renderAchvInbox(inbox);
  } catch (err) {
    if (!isLatest()) return;
    box.textContent = `Fehler: ${err.message}`;
  }
}

function achvEntryHtml(c) {
  const kind = ACHV_KIND_LABELS[c.kind] || c.kind;
  const link = /^https:\/\//.test(c.link || '') ? `<div class="profile-request-change"><a href="${esc(c.link)}" target="_blank" rel="noopener noreferrer">Link zum Turnier</a></div>` : '';
  const by = c.forSelf ? '' : `<div class="profile-request-change">${c.status === 'SUBMITTED' ? 'Vorgeschlagen' : 'Eingetragen'} von ${esc(c.proposedBy)}</div>`;
  const label = esc(`${kind} ${c.title}, ${c.playerName}`);
  const reason = hint => `<input class="demo-selector" type="text" maxlength="200" data-achv-reason placeholder="${hint}" aria-label="Grund: ${label}">`;
  let actions = '';
  if (c.status === 'SUBMITTED') {
    // The reason only appears after Ablehnen: approving is the common case (Design-Review 3.12, 12)
    actions = `<div class="achv-reject-reason" hidden>${reason('Grund der Ablehnung, die Person sieht ihn')}</div><div class="profile-request-actions">
        <button class="btn btn-confirm" type="button" data-achv-decide="APPROVE" aria-label="Freigeben: ${label}">Freigeben</button>
        <button class="btn btn-decline" type="button" data-achv-decide="REJECT" aria-label="Ablehnen: ${label}">Ablehnen</button></div>`;
  } else if (c.status === 'APPROVED') {
    actions = `<details class="achv-undo"><summary>Zurücknehmen</summary>${reason('Grund, warum es nicht zählt')}
        <button class="btn btn-decline" type="button" data-achv-decide="REJECT" aria-label="Zurücknehmen: ${label}">Eintrag zurücknehmen</button></details>`;
  }
  const result = c.status === 'SUBMITTED' ? '' : `<div class="profile-request-change achv-status-${esc(c.status)}">${c.status === 'APPROVED' ? 'Zählt' : 'Abgelehnt'}${c.reason ? `: ${esc(c.reason)}` : ''}${c.decidedBy ? ` (${esc(c.decidedBy)})` : ''}</div>`;
  return `<div class="profile-request" data-claim="${esc(c.claimId)}" data-status="${esc(c.status)}">
      <div class="profile-request-name">${esc(c.playerName)}</div>
      <div class="profile-request-change"><strong>${esc(kind)}:</strong> ${esc(c.title)}</div>
      <div class="profile-request-change">${esc(formatDate(c.dateLocal))}${c.place ? `, ${esc(c.place)}` : ''}</div>
      ${link}${by}${result}${actions}
    </div>`;
}

function renderAchvInbox(inbox) {
  achvInbox.data = inbox;
  globalThis.appPerf?.frame('achvClaims');
  showAchvClaimCount(inbox.open.length);
  const box = document.getElementById('achvInbox');
  // Nach einer Entscheidung wird die Liste neu gezeichnet: Gründe, die bei anderen Einträgen stehen, bleiben
  const typed = new Map([...box.querySelectorAll('[data-claim]')]
    .map(row => [`${row.dataset.claim}|${row.dataset.status}`, row.querySelector('[data-achv-reason]')?.value || '']));
  const wasOpen = box.querySelector('.orga-details')?.open;
  const searched = box.querySelector('[data-achv-search]')?.value || '';
  box.innerHTML = `
    <h3 class="profile-subtitle">Wartet auf Freigabe${inbox.open.length ? ` (${inbox.open.length})` : ''}</h3>
    ${inbox.open.length ? inbox.open.map(achvEntryHtml).join('') : '<p class="settings-note">Kein offener Eintrag.</p>'}
    ${inbox.decided.length ? `<details class="orga-details"><summary>Zuletzt entschieden (${inbox.decided.length})</summary>
      <input class="demo-selector achv-search" type="search" data-achv-search placeholder="Name oder Titel suchen" aria-label="Entschiedene Einträge durchsuchen">
      <div data-achv-decided>${inbox.decided.map(achvEntryHtml).join('')}</div>
      <p class="settings-note" data-achv-none hidden>Kein Eintrag passt zur Suche.</p></details>` : ''}`;
  if (wasOpen && box.querySelector('.orga-details')) box.querySelector('.orga-details').open = true;
  box.querySelectorAll('[data-claim]').forEach(row => {
    const value = typed.get(`${row.dataset.claim}|${row.dataset.status}`);
    const input = row.querySelector('[data-achv-reason]');
    if (!value || !input) return;
    input.value = value;
    const undo = input.closest('details');
    if (undo) undo.open = true;
    const hidden = input.closest('.achv-reject-reason');
    if (!hidden) return;
    hidden.hidden = false;
    const reject = row.querySelector('[data-achv-decide="REJECT"]');
    if (reject) reject.textContent = 'Ablehnung senden';
  });
  const search = box.querySelector('[data-achv-search]');
  if (search) {
    search.value = searched;
    search.addEventListener('input', () => filterAchvDecided(box));
    filterAchvDecided(box);
  }
  box.querySelectorAll('[data-achv-decide]').forEach(btn => btn.addEventListener('click', () => decideAchvClaim(btn)));
}

function filterAchvDecided(box) {
  const words = (box.querySelector('[data-achv-search]')?.value || '').toLowerCase().split(/\s+/).filter(Boolean);
  let shown = 0;
  box.querySelectorAll('[data-achv-decided] [data-claim]').forEach(row => {
    const text = row.textContent.toLowerCase();
    row.hidden = !words.every(word => text.includes(word));
    if (!row.hidden) shown += 1;
  });
  const none = box.querySelector('[data-achv-none]');
  if (none) none.hidden = shown > 0;
}

async function decideAchvClaim(btn) {
  const row = btn.closest('[data-claim]');
  const decision = btn.dataset.achvDecide;
  const reason = (row.querySelector('[data-achv-reason]')?.value || '').trim();
  const reasonBox = row.querySelector('.achv-reject-reason');
  if (decision === 'REJECT' && reasonBox && reasonBox.hidden) {
    reasonBox.hidden = false;
    btn.textContent = 'Ablehnung senden';
    row.querySelector('[data-achv-reason]').focus();
    return;
  }
  if (decision === 'REJECT' && reason.length < 3) {
    showToast(ERROR_MESSAGES.CLAIM_REASON_MISSING, 5000);
    row.querySelector('[data-achv-reason]')?.focus();
    return;
  }
  const buttons = row.querySelectorAll('button');
  buttons.forEach(b => { b.disabled = true; });
  // Eine Liste, die noch vom Stand davor unterwegs ist, darf diese Entscheidung nicht überschreiben
  const isLatest = appPerf.guard('achvInbox');
  try {
    const inbox = await callApi('decideAchievementClaim', { claimId: row.dataset.claim, decision, expected: row.dataset.status, reason: decision === 'REJECT' ? reason : '' });
    showToast(decision === 'APPROVE' ? 'Freigegeben, zählt jetzt.' : row.dataset.status === 'APPROVED' ? 'Eintrag zurückgenommen.' : 'Abgelehnt.');
    if (isLatest()) renderAchvInbox(inbox);
    else openAchvInbox();
  } catch (err) {
    buttons.forEach(b => { b.disabled = false; });
    showToast(err.message, 6000);
    // Zeigt immer, was der Server gespeichert hat
    if (err.unclear || err.code === 'CLAIM_CLOSED' || err.code === 'CLAIM_NOT_FOUND') openAchvInbox();
  }
}

document.querySelectorAll('[data-achv-direct]').forEach(btn => btn.addEventListener('click', () => {
  if (!achvInbox.data) return;
  openAchvForm(document.getElementById('achvDirectForm'), { kind: btn.dataset.achvDirect, members: achvInbox.data.members, done: openAchvInbox });
}));

// --- Demo: wie der Server, nur im Speicher ---

const ACHV_CLAIM_ACTIONS = new Set(['submitAchievementClaim', 'listAchievementClaims', 'decideAchievementClaim']);
const achvDemo = [
  { claimId: 'ac-demo-1', playerId: 'p-clara', proposedById: 'p-ben', kind: 'HONOR', title: 'Grillen beim Kinderfest', dateLocal: `${berlinToday().substring(0, 4)}-01-01`,
    place: '', link: '', status: 'SUBMITTED', reason: '', createdAt: new Date().toISOString(), decidedAt: '', decidedById: '' }
];

function achvDemoName(playerId) {
  const u = playerId && demoPlayer(playerId);
  return u ? `${u.firstName} ${u.lastName}` : '';
}

function achvDemoView(c) {
  return { ...c, playerName: achvDemoName(c.playerId), proposedBy: achvDemoName(c.proposedById), decidedBy: achvDemoName(c.decidedById), forSelf: c.proposedById === c.playerId };
}

function achvDemoCount(playerId, kind) {
  return achvDemo.filter(c => c.playerId === playerId && c.kind === kind && c.status === 'APPROVED').length;
}

function achvDemoOwn(playerId) {
  // Like ownClaims_ of the server: a taken back approval stays visible to the person it was for
  return achvDemo.filter(c => c.proposedById === playerId || (c.playerId === playerId && (c.status === 'APPROVED' || c.wasApproved)))
    .map(c => ({ ...achvDemoView(c), forSelf: c.playerId === playerId }));
}

function achvClaimMockApi(action, data, user) {
  const list = () => ({
    open: achvDemo.filter(c => c.status === 'SUBMITTED').map(achvDemoView),
    decided: achvDemo.filter(c => c.status !== 'SUBMITTED').map(achvDemoView),
    members: Object.values(mockDb.users).filter(u => !u.demoInactive).map(u => ({ playerId: u.playerId, name: `${u.firstName} ${u.lastName}` })).sort((a, b) => a.name.localeCompare(b.name))
  });
  const isAdmin = user.role === 'ADMIN';
  if (action === 'submitAchievementClaim') {
    const claimId = `ac-${data.requestId}`;
    const known = achvDemo.find(c => c.claimId === claimId);
    if (known) return { claimId, status: known.status, repeated: true };
    const playerId = data.playerId || user.playerId;
    const title = String(data.title || '').trim();
    const today = berlinToday();
    if (title.length < 3) throw apiError('CLAIM_TITLE_MISSING');
    if (!data.dateLocal || data.dateLocal > today || data.dateLocal.substring(0, 4) !== today.substring(0, 4)) throw apiError('INVALID_CLAIM_DATE');
    if (data.link && !/^https:\/\/\S+\.\S+$/.test(data.link)) throw apiError('INVALID_CLAIM_LINK');
    if (playerId !== user.playerId && !isAdmin && data.kind === 'TOURNAMENT') throw apiError('CLAIM_ONLY_OWN_TOURNAMENT');
    if (achvDemo.some(c => c.playerId === playerId && c.kind === data.kind && c.dateLocal === data.dateLocal && c.status !== 'REJECTED' && c.title.toLowerCase() === title.toLowerCase())) throw apiError('CLAIM_DUPLICATE');
    const now = new Date().toISOString();
    const status = isAdmin ? 'APPROVED' : 'SUBMITTED';
    achvDemo.unshift({ claimId, playerId, proposedById: user.playerId, kind: data.kind, title, dateLocal: data.dateLocal, place: data.place || '', link: data.link || '',
      status, reason: '', createdAt: now, decidedAt: isAdmin ? now : '', decidedById: isAdmin ? user.playerId : '' });
    return { claimId, status, repeated: false };
  }
  if (!isAdmin) throw apiError('FORBIDDEN');
  if (action === 'listAchievementClaims') return list();
  const row = achvDemo.find(c => c.claimId === data.claimId);
  if (!row) throw apiError('CLAIM_NOT_FOUND');
  if (row.status !== data.expected) throw apiError('CLAIM_CLOSED');
  if (data.decision === 'REJECT' && String(data.reason || '').trim().length < 3) throw apiError('CLAIM_REASON_MISSING');
  Object.assign(row, { status: data.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', reason: data.reason || '', decidedAt: new Date().toISOString(), decidedById: user.playerId,
    wasApproved: row.wasApproved || row.status === 'APPROVED' });
  return list();
}
