// Trainer-Abrechnung, Schritt 3: Meine Daten (Anschrift, IBAN, BIC) und die Quartalsübersicht mit erkannten
// Trainings, „nicht geleitet“, geänderter Dauer und manuellen Einträgen (docs/TRAINER-ABRECHNUNG-KONZEPT.md).
// Nur mit dem Schalter "trainerAbrechnung", nur für Trainer und Admins. Der Server prüft Schalter und Rechte selbst.
// Läuft nach app.js und trainerabrechnung.js (Rechenkern, Kopie von src/BMS2_Trainerabrechnung.js) und nutzt
// deren Helfer: callApi, esc, showToast, berlinToday, germanDate, ERROR_MESSAGES, apiError, trainerClaim…_.

const CLAIM_ACTIONS = new Set(['getTrainerClaimProfile', 'setTrainerClaimProfile', 'getTrainerClaimQuarter',
  'saveTrainerActivity', 'deleteTrainerActivity', 'setTrainerSessionAdjustment', 'setTrainerLicense']);
// Lesen zeigt keinen Federball (Wunsch vom 09.11.2026), nur Speichern
['getTrainerClaimProfile', 'getTrainerClaimQuarter'].forEach(action => READ_ACTIONS.add(action));

// Nur Codes, die es noch nicht gibt: bestehende Meldungen anderer Bereiche bleiben, wie sie sind
const CLAIM_ERRORS = {
  TRAINER_DATA_NOT_CONFIGURED: 'Die Abrechnung ist noch nicht eingerichtet (eigene Tabelle fehlt). Bitte bei Albert melden.',
  INVALID_ADDRESS: 'Bitte Straße mit Hausnummer, eine fünfstellige PLZ und den Ort eintragen.',
  INVALID_IBAN: 'Diese IBAN stimmt nicht. Bitte noch einmal genau abschreiben.',
  INVALID_BIC: 'Diese BIC stimmt nicht. Sie hat 8 oder 11 Zeichen, du kannst sie auch leer lassen.',
  VERSION_REQUIRED: 'Bitte die Seite neu laden und noch einmal versuchen.',
  SESSION_NOT_LED: 'Diesen Termin hast du laut App nicht geleitet.',
  DATE_IN_FUTURE: 'Das geht erst nach dem Termin.',
  DATE_TOO_OLD: 'So weit zurück geht es nicht mehr. Bitte bei Albert melden.',
  INVALID_KIND: 'Bitte eine Art wählen.',
  INVALID_MINUTES: 'Die Dauer bitte in Viertelstunden.',
  NOTE_REQUIRED: 'Bei „Sonstiges“ bitte kurz schreiben, was es war.',
  NOTE_TOO_LONG: 'Die Notiz ist zu lang, höchstens 200 Zeichen.',
  REASON_TOO_LONG: 'Der Grund ist zu lang, höchstens 200 Zeichen.',
  ACTIVITY_NOT_FOUND: 'Diesen Eintrag gibt es nicht mehr.',
  INVALID_INCLUDED: 'Bitte die App neu laden.',
  INVALID_LICENSE: 'Bitte „ohne Lizenz“ oder „mit Lizenz“ wählen.',
  TRAINER_NOT_FOUND: 'Diese Person ist kein Trainer in der App.'
};
Object.keys(CLAIM_ERRORS).forEach(code => { if (!(code in ERROR_MESSAGES)) ERROR_MESSAGES[code] = CLAIM_ERRORS[code]; });
const CLAIM_CONFLICT_TEXT = 'Das wurde gerade auf einem anderen Gerät geändert. Die Anzeige ist neu geladen, bitte noch einmal.';

const CLAIM_WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const CLAIM_FORM_TITLES = {
  UNLICENSED: 'Ohne Lizenz',
  LICENSED_TRAINING: 'Mit Lizenz: Übungsstunden',
  LICENSED_OTHER: 'Mit Lizenz: außer Übungsstunden'
};

// adjust: Termin, dessen Dauer gerade geändert wird; activity: 'new' oder ID des Eintrags im Formular
const claim = { profile: null, data: null, year: null, quarter: null, adjust: null, activity: null, busy: false };

function claimQuarterNow() {
  const today = berlinToday();
  return trainerClaimQuarterOf_(today);
}

function claimDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${CLAIM_WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${germanDate(iso).substring(0, 6)}`;
}

function claimHours(minutes) {
  return `${trainerClaimHoursText_(minutes)} Std.`;
}

// Viertelstunden bis 10 Stunden, ein ganzer Spieltag kann länger dauern: bis 24 Stunden in halben Stunden
function claimDurationOptions(selected) {
  const values = [];
  for (let m = 15; m <= 600; m += 15) values.push(m);
  for (let m = 630; m <= 1440; m += 30) values.push(m);
  if (selected && !values.includes(selected)) values.push(selected);
  return values.sort((a, b) => a - b)
    .map(m => `<option value="${m}"${m === selected ? ' selected' : ''}>${esc(claimHours(m))}</option>`).join('');
}

function claimFail(err) {
  if (err.code === 'VERSION_CONFLICT') {
    showToast(CLAIM_CONFLICT_TEXT, 6000);
    loadClaims();
    return;
  }
  showToast(`Fehler: ${err.message}`, err.unclear ? 8000 : 4000);
  if (err.unclear) loadClaims();
}

// --- Laden ---

async function loadClaims() {
  const body = document.getElementById('claimBody');
  if (!claim.year) Object.assign(claim, claimQuarterNow());
  if (!claim.data) body.innerHTML = '<p class="settings-note">Lädt …</p>';
  try {
    const [profile, data] = await Promise.all([
      callApi('getTrainerClaimProfile'),
      callApi('getTrainerClaimQuarter', { year: claim.year, quarter: claim.quarter })
    ]);
    claim.profile = profile;
    claim.data = data;
    renderClaims();
  } catch (err) {
    body.innerHTML = `<p class="settings-note" role="alert">${esc(err.message)}</p>`;
  }
}

function claimShiftQuarter(step) {
  let { year, quarter } = claim;
  quarter += step;
  if (quarter === 0) { quarter = 4; year -= 1; }
  if (quarter === 5) { quarter = 1; year += 1; }
  Object.assign(claim, { year, quarter, adjust: null, activity: null });
  loadClaims();
}

// --- Anzeige ---

function renderClaims() {
  const body = document.getElementById('claimBody');
  const d = claim.data;
  const p = claim.profile;
  const now = claimQuarterNow();
  const isNewest = d.quarter.year > now.year || (d.quarter.year === now.year && d.quarter.quarter >= now.quarter);
  const running = d.today <= d.quarter.to;

  const sessions = d.sessions.map(renderClaimSession).join('') ||
    '<p class="settings-note">In diesem Quartal hat die App keine Trainings von dir erkannt.</p>';
  const activities = d.activities.map(renderClaimActivity).join('') ||
    '<p class="settings-note">Noch keine weiteren Einsätze eingetragen.</p>';

  body.innerHTML = `
    <div class="claim-quarter" role="group" aria-label="Quartal wählen">
      <button type="button" class="btn btn-secondary claim-nav" data-claim-shift="-1" aria-label="Voriges Quartal">‹</button>
      <div class="claim-quarter-title"><strong>${d.quarter.quarter}. Quartal ${d.quarter.year}</strong>
        <span>${running ? 'läuft noch' : `Abgabe bis ${germanDate(d.deadlines.trainer)}`}</span></div>
      <button type="button" class="btn btn-secondary claim-nav" data-claim-shift="1" aria-label="Nächstes Quartal"${isNewest ? ' disabled' : ''}>›</button>
    </div>

    ${p.complete ? '' : '<p class="claim-hint" role="status">Für den Beleg fehlt noch deine Anschrift. Bitte unten unter „Meine Daten“ eintragen.</p>'}

    <article class="session-card claim-sum">
      <div class="claim-sum-row"><span>Stunden</span><strong>${esc(d.totalHours)}</strong></div>
      <div class="claim-sum-row"><span>Betrag</span><strong>${esc(d.amountText)} €</strong></div>
      ${d.forms.map(renderClaimForm).join('')}
      ${d.capped ? '<p class="claim-hint">Die Quartalsgrenze ist erreicht. Mehr zahlt der Verein in einem Quartal nicht aus, die Stunden stehen trotzdem vollständig auf dem Beleg.</p>' : ''}
      <p class="settings-note">Vorschau. Einreichen und Unterschreiben kommen mit dem nächsten Schritt.</p>
    </article>

    <h3 class="team-sub">Trainings</h3>
    <div class="claim-list">${sessions}</div>

    <h3 class="team-sub">Weitere Einsätze</h3>
    <div class="claim-list">${activities}</div>
    ${claim.activity === 'new' ? renderClaimActivityForm(null) : (d.editable ? '<button type="button" class="btn btn-secondary claim-add" data-claim-new>+ Eintrag hinzufügen</button>' : '')}

    ${renderClaimProfile(p)}
  `;
  bindClaims(body);
}

function renderClaimForm(form) {
  const title = claim.data.forms.length > 1 || form.form !== 'UNLICENSED' ? `<p class="claim-form-title">${esc(CLAIM_FORM_TITLES[form.form] || form.form)}</p>` : '';
  const lines = form.lines.filter(line => line.count > 0).map(line =>
    `<li><span>${esc(line.count)} × ${esc(TRAINER_KIND_TEXT[line.kind] || line.kind)}${line.perUnit ? ` zu je ${esc(line.perUnit)} Std.` : ''}</span><span>${esc(line.hours)} Std.</span></li>`).join('');
  return `${title}<ul class="claim-lines">${lines}</ul>
    <div class="claim-sum-row claim-sum-small"><span>${esc(form.totalHours)} Std. zu je ${esc(form.rateText)} €</span><span>${esc(form.amountText)} €</span></div>`;
}

const TRAINER_KIND_TEXT = { TRAINING: 'Training', HOME_MATCH: 'Heimspiel', AWAY_MATCH: 'Auswärtsspiel', OTHER: 'Sonstiges' };

function claimSessionEditable(s) {
  return claim.data.editable && s.dateLocal >= claim.data.earliestDate && !claim.busy;
}

function renderClaimSession(s) {
  const editable = claimSessionEditable(s);
  const time = s.startLocal ? `${s.startLocal}${s.endLocal ? '–' + s.endLocal : ''}` : '';
  const changed = s.adjusted ? ` <span class="claim-changed">statt ${esc(claimHours(s.standardMinutes))}</span>` : '';
  const reason = s.adjusted && s.reason ? `<p class="team-note">${esc(s.reason)}</p>` : '';
  const form = claim.adjust === s.refId ? `
    <div class="claim-form">
      <label class="claim-label" for="claimMinutes">Dauer</label>
      <select id="claimMinutes" class="demo-selector">${claimDurationOptions(s.minutes)}</select>
      <label class="claim-label" for="claimReason">Grund (freiwillig)</label>
      <input id="claimReason" class="demo-selector" type="text" maxlength="200" autocomplete="off" value="${esc(s.adjusted ? s.reason : '')}" placeholder="z. B. Turniervorbereitung">
      <div class="claim-buttons">
        <button type="button" class="btn btn-primary" data-claim-adjust-save="${esc(s.refId)}">Speichern</button>
        ${s.adjusted ? `<button type="button" class="btn btn-secondary" data-claim-adjust-reset="${esc(s.refId)}">Wie geplant (${esc(claimHours(s.standardMinutes))})</button>` : ''}
        <button type="button" class="btn btn-secondary" data-claim-cancel>Abbrechen</button>
      </div>
    </div>` : '';
  return `
    <div class="claim-row${s.included ? '' : ' is-off'}">
      <div class="claim-row-main">
        <div><strong>${esc(claimDay(s.dateLocal))}</strong> ${esc(time)} ${esc(s.venue)}</div>
        <div class="team-note">${esc(s.label)}${s.included ? ` · ${esc(claimHours(s.minutes))}${changed}` : ' · nicht geleitet'}</div>
        ${reason}
      </div>
      <div class="claim-row-actions">
        <label class="claim-toggle"><input type="checkbox" data-claim-led="${esc(s.refId)}"${s.included ? ' checked' : ''}${editable ? '' : ' disabled'}> geleitet</label>
        ${s.included && editable && claim.adjust !== s.refId ? `<button type="button" class="btn btn-secondary claim-small" data-claim-adjust="${esc(s.refId)}">Dauer ändern</button>` : ''}
      </div>
      ${form}
    </div>`;
}

function renderClaimActivity(a) {
  if (claim.activity === a.activityId) return renderClaimActivityForm(a);
  const editable = claim.data.editable && a.dateLocal >= claim.data.earliestDate && !claim.busy;
  return `
    <div class="claim-row">
      <div class="claim-row-main">
        <div><strong>${esc(claimDay(a.dateLocal))}</strong> ${esc(a.kindLabel)} · ${esc(claimHours(a.minutes))}</div>
        ${a.note ? `<div class="team-note">${esc(a.note)}</div>` : ''}
      </div>
      ${editable ? `<div class="claim-row-actions">
        <button type="button" class="btn btn-secondary claim-small" data-claim-edit="${esc(a.activityId)}">Ändern</button>
        <button type="button" class="btn btn-secondary claim-small" data-claim-delete="${esc(a.activityId)}">Löschen</button>
      </div>` : ''}
    </div>`;
}

function renderClaimActivityForm(a) {
  const d = claim.data;
  const max = d.today < d.quarter.to ? d.today : d.quarter.to;
  const min = d.earliestDate > d.quarter.from ? d.earliestDate : d.quarter.from;
  const kind = a ? a.kind : 'HOME_MATCH';
  const kinds = Object.keys(TRAINER_KIND_TEXT).map(k => `<option value="${k}"${k === kind ? ' selected' : ''}>${esc(TRAINER_KIND_TEXT[k])}</option>`).join('');
  return `
    <div class="claim-row claim-form" data-claim-form="${a ? esc(a.activityId) : 'new'}">
      <label class="claim-label" for="claimActDate">Datum</label>
      <input id="claimActDate" class="demo-selector" type="date" min="${esc(min)}" max="${esc(max)}" value="${esc(a ? a.dateLocal : max)}">
      <label class="claim-label" for="claimActKind">Art</label>
      <select id="claimActKind" class="demo-selector">${kinds}</select>
      <label class="claim-label" for="claimActMinutes">Dauer</label>
      <select id="claimActMinutes" class="demo-selector">${claimDurationOptions(a ? a.minutes : 240)}</select>
      <label class="claim-label" for="claimActNote">Notiz <span id="claimActNoteHint">${kind === 'OTHER' ? '(Pflicht)' : '(freiwillig)'}</span></label>
      <input id="claimActNote" class="demo-selector" type="text" maxlength="200" autocomplete="off" value="${esc(a ? a.note : '')}" placeholder="z. B. Bezirksliga gegen SV Musterdorf">
      <div class="claim-buttons">
        <button type="button" class="btn btn-primary" data-claim-activity-save>Speichern</button>
        <button type="button" class="btn btn-secondary" data-claim-cancel>Abbrechen</button>
      </div>
    </div>`;
}

function renderClaimProfile(p) {
  const name = `${p.firstName || ''} ${p.lastName || ''}`.trim();
  return `
    <details class="orga-details claim-profile"${p.complete ? '' : ' open'}>
      <summary>Meine Daten für den Beleg${p.complete ? ' ✓' : ''}</summary>
      <p class="settings-note">Nur für die Abrechnung. Name aus deinem Profil: ${esc(name)}.</p>
      <label class="claim-label" for="claimStreet">Straße und Hausnummer</label>
      <input id="claimStreet" class="demo-selector" type="text" maxlength="100" autocomplete="street-address" value="${esc(p.street)}">
      <div class="claim-pair">
        <div><label class="claim-label" for="claimPostal">PLZ</label>
          <input id="claimPostal" class="demo-selector" type="text" inputmode="numeric" maxlength="5" autocomplete="postal-code" value="${esc(p.postalCode)}"></div>
        <div><label class="claim-label" for="claimCity">Ort</label>
          <input id="claimCity" class="demo-selector" type="text" maxlength="60" autocomplete="address-level2" value="${esc(p.city)}"></div>
      </div>
      <label class="claim-label" for="claimIban">IBAN (freiwillig)</label>
      ${p.ibanMasked ? `<p class="settings-note claim-masked">Gespeichert: <strong>${esc(p.ibanMasked)}</strong>. Zum Ändern neu eingeben.</p>` : ''}
      <input id="claimIban" class="demo-selector" type="text" maxlength="42" autocomplete="off" spellcheck="false" placeholder="${p.ibanMasked ? 'neue IBAN' : 'DE…'}" value="">
      ${p.ibanMasked ? '<label class="claim-toggle"><input id="claimIbanRemove" type="checkbox"> Gespeicherte IBAN und BIC entfernen</label>' : ''}
      <label class="claim-label" for="claimBic">BIC (freiwillig)</label>
      <input id="claimBic" class="demo-selector" type="text" maxlength="11" autocomplete="off" spellcheck="false" value="${esc(p.bic)}">
      <p class="claim-label">Vorgaben des Vereins</p>
      <label class="claim-toggle claim-fixed"><input type="checkbox" checked disabled> Ich verzichte ausdrücklich auf den Anspruch auf Vergütung bzw. des Aufwandsersatzes.</label>
      <label class="claim-toggle claim-fixed"><input type="checkbox" checked disabled> Steuerbefreiung nach § 3 Nr. 26 EStG in der gesamten Höhe von ${esc(p.taxExemption ? p.taxExemption.maxText : '3.300,00')} €</label>
      <p class="settings-note">Die IBAN zeigt die App nach dem Speichern nur noch als *** und die letzten vier Zeichen. Vollständig steht sie nur auf dem Beleg.</p>
      <button type="button" class="btn btn-primary claim-wide" data-claim-profile-save>Meine Daten speichern</button>
    </details>`;
}

// --- Aktionen ---

function bindClaims(body) {
  body.querySelectorAll('[data-claim-shift]').forEach(btn => btn.addEventListener('click', () => claimShiftQuarter(Number(btn.dataset.claimShift))));
  body.querySelectorAll('[data-claim-led]').forEach(box => box.addEventListener('change', () => claimSetLed(box.dataset.claimLed, box.checked, box)));
  body.querySelectorAll('[data-claim-adjust]').forEach(btn => btn.addEventListener('click', () => { claim.adjust = btn.dataset.claimAdjust; claim.activity = null; renderClaims(); }));
  body.querySelectorAll('[data-claim-adjust-save]').forEach(btn => btn.addEventListener('click', () => claimSaveAdjust(btn.dataset.claimAdjustSave, false)));
  body.querySelectorAll('[data-claim-adjust-reset]').forEach(btn => btn.addEventListener('click', () => claimSaveAdjust(btn.dataset.claimAdjustReset, true)));
  body.querySelectorAll('[data-claim-cancel]').forEach(btn => btn.addEventListener('click', () => { claim.adjust = null; claim.activity = null; renderClaims(); }));
  body.querySelectorAll('[data-claim-new]').forEach(btn => btn.addEventListener('click', () => { claim.activity = 'new'; claim.adjust = null; renderClaims(); }));
  body.querySelectorAll('[data-claim-edit]').forEach(btn => btn.addEventListener('click', () => { claim.activity = btn.dataset.claimEdit; claim.adjust = null; renderClaims(); }));
  body.querySelectorAll('[data-claim-delete]').forEach(btn => btn.addEventListener('click', () => claimDeleteActivity(btn.dataset.claimDelete)));
  body.querySelectorAll('[data-claim-activity-save]').forEach(btn => btn.addEventListener('click', claimSaveActivity));
  body.querySelectorAll('[data-claim-profile-save]').forEach(btn => btn.addEventListener('click', claimSaveProfile));
  const kind = body.querySelector('#claimActKind');
  if (kind) kind.addEventListener('change', () => { body.querySelector('#claimActNoteHint').textContent = kind.value === 'OTHER' ? '(Pflicht)' : '(freiwillig)'; });
}

// Erst nach der Antwort des Servers zeigt die App den neuen Stand, und zwar den gespeicherten
// Bei einer Ablehnung bleiben die Eingaben stehen, damit man sie nur korrigieren muss
async function claimWrite(action, data, done) {
  if (claim.busy) return;
  claim.busy = true;
  const controls = Array.from(document.querySelectorAll('#claimBody button, #claimBody input, #claimBody select')).filter(el => !el.disabled);
  controls.forEach(el => { el.disabled = true; });
  try {
    await callApi(action, data);
    claim.adjust = null;
    claim.activity = null;
    showToast(done);
  } catch (err) {
    claim.busy = false;
    claimFail(err);
    if (err.code !== 'VERSION_CONFLICT' && !err.unclear) {
      controls.forEach(el => { el.disabled = false; });
      // Ein Haken, der nicht gespeichert wurde, springt zurück
      if (action === 'setTrainerSessionAdjustment' && !claim.adjust) renderClaims();
    }
    return;
  }
  claim.busy = false;
  await loadClaims();
}

function claimSessionById(id) {
  return claim.data.sessions.find(s => s.refId === id);
}

function claimSetLed(sessionId, included) {
  const s = claimSessionById(sessionId);
  if (!s) return;
  const minutes = s.adjusted ? s.minutes : '';
  claimWrite('setTrainerSessionAdjustment',
    { sessionId, included, minutes, reason: s.adjusted ? s.reason : '', expectedVersion: s.adjustmentVersion || undefined },
    included ? 'Als geleitet gezählt ✓' : 'Als nicht geleitet markiert ✓');
}

function claimSaveAdjust(sessionId, reset) {
  const s = claimSessionById(sessionId);
  if (!s) return;
  const minutes = reset ? '' : Number(document.getElementById('claimMinutes').value);
  const reason = reset ? '' : document.getElementById('claimReason').value;
  claimWrite('setTrainerSessionAdjustment',
    { sessionId, included: true, minutes: minutes === s.standardMinutes ? '' : minutes, reason, expectedVersion: s.adjustmentVersion || undefined },
    'Dauer gespeichert ✓');
}

function claimSaveActivity() {
  const form = document.querySelector('[data-claim-form]');
  const id = form.dataset.claimForm;
  const current = id === 'new' ? null : claim.data.activities.find(a => a.activityId === id);
  const data = {
    dateLocal: document.getElementById('claimActDate').value,
    kind: document.getElementById('claimActKind').value,
    minutes: Number(document.getElementById('claimActMinutes').value),
    note: document.getElementById('claimActNote').value
  };
  if (current) Object.assign(data, { activityId: current.activityId, expectedVersion: current.version });
  claimWrite('saveTrainerActivity', data, 'Eintrag gespeichert ✓');
}

function claimDeleteActivity(id) {
  const a = claim.data.activities.find(x => x.activityId === id);
  if (!a || !confirm(`Eintrag vom ${germanDate(a.dateLocal)} (${a.kindLabel}) löschen?`)) return;
  claimWrite('deleteTrainerActivity', { activityId: id, expectedVersion: a.version }, 'Eintrag gelöscht ✓');
}

function claimSaveProfile() {
  const p = claim.profile;
  const data = {
    street: document.getElementById('claimStreet').value,
    postalCode: document.getElementById('claimPostal').value,
    city: document.getElementById('claimCity').value,
    bic: document.getElementById('claimBic').value,
    expectedVersion: p.version
  };
  const iban = document.getElementById('claimIban').value.trim();
  const remove = document.getElementById('claimIbanRemove');
  // Ein leeres Feld lässt die gespeicherte IBAN stehen; entfernt wird sie nur mit dem Haken
  if (remove && remove.checked) Object.assign(data, { iban: '', bic: '' });
  else if (iban) data.iban = iban;
  claimWrite('setTrainerClaimProfile', data, 'Meine Daten gespeichert ✓');
}

// --- Demo ohne Server: erfundene Termine im laufenden und im vorigen Quartal, Olaf und Ada leiten ---

const claimDemo = { profiles: {}, adjustments: [], activities: [], sessions: null, signups: null, seq: 0 };

function claimDemoBuild() {
  if (claimDemo.sessions) return;
  const today = berlinToday();
  const now = trainerClaimQuarterOf_(today);
  const prev = now.quarter === 1 ? { year: now.year - 1, quarter: 4 } : { year: now.year, quarter: now.quarter - 1 };
  const from = trainerClaimQuarter_(prev.year, prev.quarter).from;
  const sessions = [];
  const signups = [];
  const day = new Date(from + 'T00:00:00Z');
  while (day.toISOString().substring(0, 10) < today) {
    const iso = day.toISOString().substring(0, 10);
    const weekday = day.getUTCDay();
    if (weekday === 1) sessions.push({ session_id: 'demo-mo-' + iso, date_local: iso, venue: 'PARK', start_local: '19:30', end_local: '22:30', status: 'CLOSED', trainer_player_id: 'p-orga', audience: 'ADULT', group_name: '' });
    if (weekday === 2) {
      sessions.push({ session_id: 'demo-di-' + iso, date_local: iso, venue: 'MZH', start_local: '17:30', end_local: '19:00', status: 'CLOSED', trainer_player_id: '', audience: 'YOUTH', group_name: 'Basis' });
      ['p-orga', 'p-admin'].forEach(id => signups.push({ session_id: 'demo-di-' + iso, player_id: id, status: 'ACTIVE', date_local: iso, start_local: '17:30', end_local: '19:00', venue: 'MZH' }));
    }
    if (weekday === 4) sessions.push({ session_id: 'demo-do-' + iso, date_local: iso, venue: 'MZH', start_local: '20:00', end_local: '22:00', status: 'CLOSED', trainer_player_id: 'p-admin', audience: 'ADULT', group_name: '' });
    day.setUTCDate(day.getUTCDate() + 1);
  }
  claimDemo.sessions = sessions;
  claimDemo.signups = signups;
  // Ein Heimspieltag im vorigen Quartal, damit die Übersicht auch einen manuellen Eintrag zeigt
  claimDemo.activities.push({ activity_id: 'demo-act-1', player_id: 'p-orga', date_local: from.substring(0, 8) + '15', kind: 'HOME_MATCH', session_id: '',
    minutes: '300', note: 'Heimspieltag Bezirksliga', status: 'ACTIVE', created_at: from, updated_at: from, version: '1' });
}

function claimDemoProfile(user) {
  return claimDemo.profiles[user.playerId] || { street: '', postal_code: '', city: '', iban: '', bic: '', license: 'NONE', version: 0 };
}

function claimDemoProfileView(user) {
  const p = claimDemoProfile(user);
  return {
    street: p.street, postalCode: p.postal_code, city: p.city, ibanMasked: trainerClaimMaskIban_(p.iban), bic: p.bic,
    license: p.license, complete: Boolean(p.street && p.postal_code && p.city), version: Number(p.version), updatedAt: '',
    firstName: user.firstName, lastName: user.lastName, waiver: true,
    taxExemption: { mode: 'FULL', maxText: trainerClaimEuroText_(BMS_TRAINER_CLAIM_DEFAULTS.taxFreeMaxCents) }
  };
}

function claimDemoEarliest(today) {
  const own = trainerClaimQuarterOf_(today);
  return own.quarter === 1 ? trainerClaimQuarter_(own.year - 1, 4).from : trainerClaimQuarter_(own.year, own.quarter - 1).from;
}

function claimDemoCheckDate(date, today, allowToday) {
  if (!trainerClaimIsDate_(date)) throw apiError('INVALID_DATE');
  if (date > today || (!allowToday && date === today)) throw apiError('DATE_IN_FUTURE');
  if (date < claimDemoEarliest(today)) throw apiError('DATE_TOO_OLD');
}

function claimMockApi(action, data, user) {
  if (user.role !== 'ORGANIZER' && user.role !== 'ADMIN') throw apiError('FORBIDDEN');
  claimDemoBuild();
  const today = berlinToday();
  const playerId = user.playerId;
  switch (action) {
    case 'getTrainerClaimProfile':
      return claimDemoProfileView(user);
    case 'setTrainerClaimProfile': {
      const current = claimDemoProfile(user);
      if (Number(data.expectedVersion) !== Number(current.version)) throw apiError('VERSION_CONFLICT');
      const street = String(data.street || '').trim();
      const postal = String(data.postalCode || '').trim();
      const city = String(data.city || '').trim();
      if (street.length < 3 || !/^\d{5}$/.test(postal) || city.length < 2) throw apiError('INVALID_ADDRESS');
      let iban = current.iban;
      if (data.iban !== undefined) {
        if (!String(data.iban).trim()) iban = '';
        else {
          const checked = trainerClaimNormalizeIban_(data.iban);
          if (!checked.ok) throw apiError('INVALID_IBAN');
          iban = checked.iban;
        }
      }
      const bic = String(data.bic || '').replace(/\s+/g, '').toUpperCase();
      if (bic && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) throw apiError('INVALID_BIC');
      claimDemo.profiles[playerId] = { ...current, street, postal_code: postal, city, iban, bic, version: Number(current.version) + 1 };
      return claimDemoProfileView(user);
    }
    case 'getTrainerClaimQuarter': {
      const range = trainerClaimQuarter_(data.year, data.quarter);
      const profile = claimDemoProfile(user);
      const adjustments = claimDemo.adjustments.filter(a => a.player_id === playerId);
      const input = { playerId, year: range.year, quarter: range.quarter, today, sessions: claimDemo.sessions, signups: claimDemo.signups, adjustments, activities: claimDemo.activities };
      const items = trainerClaimItems_(input);
      const all = trainerClaimItems_({ ...input, adjustments: adjustments.map(a => ({ ...a, included: 'TRUE' })) });
      const counted = new Set(items.map(i => i.refId));
      const forms = trainerClaimForms_(items, profile.license);
      const totalMinutes = items.reduce((sum, i) => sum + i.minutes, 0);
      const amountCents = forms.reduce((sum, f) => sum + f.amountCents, 0);
      const earliest = claimDemoEarliest(today);
      return {
        quarter: range, deadlines: trainerClaimDeadlines_(range.year, range.quarter), today,
        editable: range.to >= earliest && range.from <= today, earliestDate: earliest,
        license: profile.license, profileComplete: Boolean(profile.street && profile.postal_code && profile.city),
        sessions: all.filter(i => i.source !== 'ACTIVITY').map(i => {
          const s = claimDemo.sessions.find(x => x.session_id === i.refId) || {};
          const adj = adjustments.find(a => a.session_id === i.refId);
          return { ...i, included: counted.has(i.refId), venue: s.venue || '', endLocal: s.end_local || '', adjustmentVersion: adj ? adj.version : 0 };
        }),
        activities: claimDemo.activities.filter(a => a.player_id === playerId && a.status === 'ACTIVE' && a.date_local >= range.from && a.date_local <= range.to)
          .sort((a, b) => a.date_local.localeCompare(b.date_local))
          .map(a => ({ activityId: a.activity_id, dateLocal: a.date_local, kind: a.kind, kindLabel: TRAINER_KIND_TEXT[a.kind], minutes: Number(a.minutes),
            hours: trainerClaimHoursText_(Number(a.minutes)), note: a.note, version: Number(a.version) })),
        forms: forms.map(f => ({ form: f.form, lines: f.lines, totalMinutes: f.totalMinutes, totalHours: f.totalHours, rateText: f.rateText,
          amountCents: f.amountCents, amountText: f.amountText, fullText: trainerClaimEuroText_(f.fullCents), capped: f.capped })),
        totalMinutes, totalHours: trainerClaimHoursText_(totalMinutes), amountCents, amountText: trainerClaimEuroText_(amountCents),
        capped: forms.some(f => f.capped)
      };
    }
    case 'saveTrainerActivity': {
      claimDemoCheckDate(data.dateLocal, today, true);
      if (!TRAINER_KIND_TEXT[data.kind]) throw apiError('INVALID_KIND');
      if (!trainerClaimValidMinutes_(data.minutes)) throw apiError('INVALID_MINUTES');
      const note = String(data.note || '').trim();
      if (note.length > 200) throw apiError('NOTE_TOO_LONG');
      if (data.kind === 'OTHER' && !note) throw apiError('NOTE_REQUIRED');
      if (!data.activityId) {
        const id = 'demo-act-' + (++claimDemo.seq + 100);
        claimDemo.activities.push({ activity_id: id, player_id: playerId, date_local: data.dateLocal, kind: data.kind, session_id: '',
          minutes: String(data.minutes), note, status: 'ACTIVE', created_at: today, updated_at: today, version: '1' });
        return { activityId: id, version: 1 };
      }
      const a = claimDemo.activities.find(x => x.activity_id === data.activityId && x.player_id === playerId && x.status === 'ACTIVE');
      if (!a) throw apiError('ACTIVITY_NOT_FOUND');
      if (Number(data.expectedVersion) !== Number(a.version)) throw apiError('VERSION_CONFLICT');
      Object.assign(a, { date_local: data.dateLocal, kind: data.kind, minutes: String(data.minutes), note, version: String(Number(a.version) + 1) });
      return { activityId: a.activity_id, version: Number(a.version) };
    }
    case 'deleteTrainerActivity': {
      const a = claimDemo.activities.find(x => x.activity_id === data.activityId && x.player_id === playerId && x.status === 'ACTIVE');
      if (!a) throw apiError('ACTIVITY_NOT_FOUND');
      if (Number(data.expectedVersion) !== Number(a.version)) throw apiError('VERSION_CONFLICT');
      Object.assign(a, { status: 'DELETED', version: String(Number(a.version) + 1) });
      return { activityId: a.activity_id, version: Number(a.version) };
    }
    case 'setTrainerSessionAdjustment': {
      const s = claimDemo.sessions.find(x => x.session_id === data.sessionId);
      const led = s && (s.audience === 'YOUTH'
        ? claimDemo.signups.some(x => x.session_id === s.session_id && x.player_id === playerId)
        : s.trainer_player_id === playerId);
      if (!led) throw apiError('SESSION_NOT_LED');
      claimDemoCheckDate(s.date_local, today, false);
      if (data.minutes !== '' && !trainerClaimValidMinutes_(data.minutes)) throw apiError('INVALID_MINUTES');
      let a = claimDemo.adjustments.find(x => x.session_id === s.session_id && x.player_id === playerId);
      if (a && Number(data.expectedVersion) !== a.version) throw apiError('VERSION_CONFLICT');
      if (!a) { a = { session_id: s.session_id, player_id: playerId, version: 0 }; claimDemo.adjustments.push(a); }
      Object.assign(a, { included: data.included ? 'TRUE' : 'FALSE', minutes: data.minutes === '' ? '' : String(data.minutes), reason: String(data.reason || '').trim(), version: a.version + 1 });
      return { sessionId: s.session_id, version: a.version };
    }
    default:
      throw apiError('FORBIDDEN');
  }
}
