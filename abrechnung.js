// Trainer-Abrechnung, Schritt 3: Meine Daten (Anschrift, IBAN, BIC) und die Quartalsübersicht mit erkannten
// Trainings, „nicht geleitet“, geänderter Dauer und manuellen Einträgen (docs/TRAINER-ABRECHNUNG-KONZEPT.md).
// Nur mit dem Schalter "trainerAbrechnung", nur für Trainer und Admins. Der Server prüft Schalter und Rechte selbst.
// Läuft nach app.js und trainerabrechnung.js (Rechenkern, Kopie von src/BMS2_Trainerabrechnung.js) und nutzt
// deren Helfer: callApi, esc, showToast, berlinToday, germanDate, ERROR_MESSAGES, apiError, trainerClaim…_.

const CLAIM_ACTIONS = new Set(['getTrainerClaimProfile', 'setTrainerClaimProfile', 'getTrainerClaimQuarter',
  'saveTrainerActivity', 'deleteTrainerActivity', 'setTrainerSessionAdjustment', 'setTrainerLicense',
  'getTrainerSignature', 'setTrainerSignature', 'previewTrainerClaim', 'submitTrainerClaim', 'withdrawTrainerClaim', 'listTrainerClaims', 'getTrainerClaimDocument', 'approveTrainerClaim', 'markTrainerClaimSent', 'returnTrainerClaim', 'getTrainerClaimPdf']);
// Lesen zeigt keinen Federball (Wunsch vom 09.11.2026), nur Speichern
['getTrainerClaimProfile', 'getTrainerClaimQuarter', 'getTrainerSignature', 'previewTrainerClaim', 'listTrainerClaims',
  'getTrainerClaimDocument', 'getTrainerClaimPdf'].forEach(action => READ_ACTIONS.add(action));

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
// page: null Übersicht, 'sign' Beleg ansehen und unterschreiben, 'review' Prüfliste (Admin), 'doc:<claimId>' ein Beleg
const claim = { profile: null, data: null, year: null, quarter: null, adjust: null, activity: null, busy: false,
  signature: '', drawing: false, page: null, preview: null, review: null, doc: null };

function claimQuarterNow() {
  const today = berlinToday();
  return trainerClaimQuarterOf_(today);
}

// The last finished quarter: only finished ones can be handed in, so in January it is the fourth of last year
function claimQuarterDue() {
  const { year, quarter } = claimQuarterNow();
  return quarter === 1 ? { year: year - 1, quarter: 4 } : { year, quarter: quarter - 1 };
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

// Aus dem Orga-Menü: immer die Übersicht, ohne halb offene Formulare von vorher
// Meine Abrechnung lies under Ich, the review of all claims under Orga → Trainer (Navigation 2.0, DECISIONS 34)
function claimBodyEl() {
  return document.getElementById(state.orgaView === 'claimReview' ? 'claimReviewBody' : 'claimBody');
}

function openClaimReview() {
  Object.assign(claim, { page: null, adjust: null, activity: null, drawing: false, preview: null, review: null, doc: null });
  // From "Das steht an" the quarter of the task, otherwise the oldest one with something to do
  const target = state.claimTarget || state.orgaOverview?.claims?.[0] || claimQuarterDue();
  state.claimTarget = null;
  Object.assign(claim, { year: target.year, quarter: target.quarter });
  claimOpenPage('review');
}

function openClaims() {
  Object.assign(claim, { page: null, adjust: null, activity: null, drawing: false, preview: null, review: null, doc: null });
  loadClaims();
}

async function loadClaims() {
  const isLatest = appPerf.guard('claims');
  const body = claimBodyEl();
  if (!claim.year) Object.assign(claim, claimQuarterNow());
  if (!claim.data) body.innerHTML = '<p class="settings-note">Lädt …</p>';
  try {
    const [data, signature] = await Promise.all([
      callApi('getTrainerClaimQuarter', { year: claim.year, quarter: claim.quarter, includeProfile: true }),
      callApi('getTrainerSignature')
    ]);
    if (!isLatest()) return;
    // Older servers and the offline demo still return the profile separately.
    const { ownProfile, ...quarter } = data;
    const profile = ownProfile || await callApi('getTrainerClaimProfile');
    if (!isLatest()) return;
    claim.profile = profile;
    claim.data = quarter;
    claim.signature = signature.image || '';
    if (claim.page) await loadClaimPage(isLatest);
    if (!isLatest()) return;
    renderClaims();
  } catch (err) {
    if (!isLatest()) return;
    body.innerHTML = `<p class="settings-note" role="alert">${esc(err.message)}</p>`;
  }
}

function claimShiftQuarterOnly(step) {
  let { year, quarter } = claim;
  quarter += step;
  if (quarter === 0) { quarter = 4; year -= 1; }
  if (quarter === 5) { quarter = 1; year += 1; }
  Object.assign(claim, { year, quarter, adjust: null, activity: null });
}

function claimShiftQuarter(step) {
  claimShiftQuarterOnly(step);
  loadClaims();
}

// --- Anzeige ---

function renderClaims() {
  globalThis.appPerf?.frame(state.orgaView === 'claimReview' ? 'claimReview' : 'claims');
  const body = claimBodyEl();
  if (claim.page) {
    body.innerHTML = renderClaimPage();
    bindClaims(body);
    bindSignaturePad(body);
    return;
  }
  const d = claim.data;
  const p = claim.profile;
  const now = claimQuarterNow();
  const isNewest = d.quarter.year > now.year || (d.quarter.year === now.year && d.quarter.quarter >= now.quarter);
  const running = d.today <= d.quarter.to;

  const sessions = d.sessions.map(renderClaimSession).join('') ||
    '<p class="settings-note">In diesem Quartal hat die App keine Trainings von dir erkannt.</p>';
  const activities = d.activities.map(renderClaimActivity).join('') ||
    '<p class="settings-note">Noch keine weiteren Einsätze eingetragen.</p>';
  const off = d.sessions.filter(s => !s.included).length;
  const count = d.sessions.length;

  // Oben das Ergebnis und der eine nächste Schritt, alles zum Nachsehen darunter eingeklappt
  body.innerHTML = `
    <div class="claim-quarter" role="group" aria-label="Quartal wählen">
      <button type="button" class="btn btn-secondary claim-nav" data-claim-shift="-1" aria-label="Voriges Quartal">${ico('back')}</button>
      <div class="claim-quarter-title"><strong>${d.quarter.quarter}. Quartal ${d.quarter.year}</strong>
        <span>${running ? 'läuft noch' : `Abgabe bis ${germanDate(d.deadlines.trainer)}`}</span></div>
      <button type="button" class="btn btn-secondary claim-nav" data-claim-shift="1" aria-label="Nächstes Quartal"${isNewest ? ' disabled' : ''}>${ico('chev')}</button>
    </div>

    <article class="session-card claim-sum">
      <div class="claim-sum-row claim-sum-hours"><span>Stunden</span><strong>${esc(d.totalHours)}</strong></div>
      <div class="claim-sum-row"><span>Rechenbetrag</span><span>${esc(d.amountText)} €</span></div>
      ${p.waiver ? '<p class="settings-note">Du verzichtest auf die Auszahlung.</p>' : ''}
      ${d.capped ? '<p class="claim-hint">Die Quartalsgrenze ist erreicht. Mehr zahlt der Verein in einem Quartal nicht aus, die Stunden stehen trotzdem vollständig auf dem Beleg.</p>' : ''}
      ${p.complete ? '' : '<p class="claim-hint" role="status">Für den Beleg fehlt noch deine Anschrift. <a href="#claimProfile" class="claim-link" data-claim-goto-profile>Jetzt eintragen</a></p>'}
      ${renderClaimStatus(d)}
    </article>

    ${claimFold('sessions', count === 0 ? 'Trainings' : count === 1 ? '1 Training' : `${count} Trainings`, count === 0 ? 'keine' : off ? `${off} nicht geleitet` : 'alle geleitet',
      `${d.forms.map(renderClaimForm).join('')}<div class="claim-list">${sessions}</div>`)}
    ${claimFold('activities', 'Weitere Einsätze', d.activities.length ? String(d.activities.length) : 'keine', `<div class="claim-list">${activities}</div>`)}
    ${claim.activity === 'new' ? renderClaimActivityForm(null) : (d.editable ? '<button type="button" class="btn btn-secondary claim-add" data-claim-new>+ Einsatz hinzufügen</button>' : '')}

    ${renderClaimProfile(p)}
  `;
  bindClaims(body);
  bindSignaturePad(body);
}

// Eingeklappter Bereich. Was offen ist, bleibt nach dem Speichern offen (claimFoldsOpen).
const claimFoldsOpen = new Set();

function claimFold(key, title, value, inner, id = '') {
  return `
    <details${id ? ` id="${id}"` : ''} class="settings-section claim-fold" data-claim-fold="${key}"${claimFoldsOpen.has(key) ? ' open' : ''}>
      <summary><span class="me-row"><span>${esc(title)}</span><span class="settings-section-value">${esc(value)}</span></span></summary>
      <div class="settings-section-body">${inner}</div>
    </details>`;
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
  return `${claimFold('profile', 'Meine Abrechnungsdaten', p.complete ? 'vollständig' : 'Anschrift fehlt', `<div class="claim-profile">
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
      <button type="button" class="btn btn-primary claim-wide" data-claim-profile-save>Abrechnungsdaten speichern</button>
      </div>`, 'claimProfile')}
    ${claimFold('signature', 'Meine Unterschrift', claim.signature ? 'gespeichert' : 'noch keine', renderSignatureBox())}`;
}

// --- Aktionen ---

function bindClaims(body) {
  body.querySelectorAll('[data-claim-fold]').forEach(fold => fold.addEventListener('toggle', () => {
    // Ein ersetzter Bereich meldet sich noch einmal, der zählt nicht mehr
    if (!fold.isConnected) return;
    if (fold.open) claimFoldsOpen.add(fold.dataset.claimFold);
    else claimFoldsOpen.delete(fold.dataset.claimFold);
  }));
  body.querySelectorAll('[data-claim-fix-profile]').forEach(btn => btn.addEventListener('click', () => { claimFoldsOpen.add('profile'); claimGo(null); }));
  body.querySelectorAll('[data-claim-shift]').forEach(btn => btn.addEventListener('click', () => claimShiftQuarter(Number(btn.dataset.claimShift))));
  body.querySelectorAll('[data-claim-led]').forEach(box => box.addEventListener('change', () => claimSetLed(box.dataset.claimLed, box.checked, box)));
  body.querySelectorAll('[data-claim-adjust]').forEach(btn => btn.addEventListener('click', () => { claim.adjust = btn.dataset.claimAdjust; claim.activity = null; renderClaims(); }));
  body.querySelectorAll('[data-claim-adjust-save]').forEach(btn => btn.addEventListener('click', () => claimSaveAdjust(btn.dataset.claimAdjustSave, false)));
  body.querySelectorAll('[data-claim-adjust-reset]').forEach(btn => btn.addEventListener('click', () => claimSaveAdjust(btn.dataset.claimAdjustReset, true)));
  body.querySelectorAll('[data-claim-cancel]').forEach(btn => btn.addEventListener('click', () => { claim.adjust = null; claim.activity = null; renderClaims(); }));
  body.querySelectorAll('[data-claim-goto-profile]').forEach(link => link.addEventListener('click', event => {
    event.preventDefault();
    const target = body.querySelector('#claimProfile');
    if (!target) return;
    claimFoldsOpen.add('profile');
    target.open = true;
    // Below the sticky header, whatever its height (demo bar, user line)
    const header = document.querySelector('header');
    const top = target.getBoundingClientRect().top + window.scrollY - (header ? header.getBoundingClientRect().bottom : 0) - 12;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }));
  body.querySelectorAll('[data-claim-new]').forEach(btn => btn.addEventListener('click', () => { claim.activity = 'new'; claim.adjust = null; claimFoldsOpen.add('activities'); renderClaims(); }));
  body.querySelectorAll('[data-claim-edit]').forEach(btn => btn.addEventListener('click', () => { claim.activity = btn.dataset.claimEdit; claim.adjust = null; renderClaims(); }));
  body.querySelectorAll('[data-claim-delete]').forEach(btn => btn.addEventListener('click', () => claimDeleteActivity(btn.dataset.claimDelete)));
  body.querySelectorAll('[data-claim-activity-save]').forEach(btn => btn.addEventListener('click', claimSaveActivity));
  body.querySelectorAll('[data-claim-profile-save]').forEach(btn => btn.addEventListener('click', claimSaveProfile));
  body.querySelectorAll('[data-claim-page]').forEach(btn => btn.addEventListener('click', () => claimGo(btn.dataset.claimPage)));
  body.querySelectorAll('[data-claim-overview]').forEach(btn => btn.addEventListener('click', () => claimGo(null)));
  body.querySelectorAll('[data-claim-submit]').forEach(btn => btn.addEventListener('click', claimSubmit));
  body.querySelectorAll('[data-claim-withdraw]').forEach(btn => btn.addEventListener('click', claimWithdraw));
  body.querySelectorAll('[data-claim-pdf]').forEach(btn => btn.addEventListener('click', () => claimDownloadPdf(btn.dataset.claimPdf, btn)));
  body.querySelectorAll('[data-claim-approve]').forEach(btn => btn.addEventListener('click', () => claimApprove(btn.dataset.claimApprove)));
  body.querySelectorAll('[data-claim-sent]').forEach(btn => btn.addEventListener('click', () => claimMarkSent(btn.dataset.claimSent, btn.dataset.sent === 'true')));
  body.querySelectorAll('[data-claim-return]').forEach(btn => btn.addEventListener('click', () => claimReturn(btn.dataset.claimReturn)));
  body.querySelectorAll('[data-claim-review-shift]').forEach(btn => btn.addEventListener('click', () => {
    claimShiftQuarterOnly(Number(btn.dataset.claimReviewShift));
    claimOpenPage('review');
  }));
  const confirmBox = body.querySelector('#claimConfirm');
  if (confirmBox) confirmBox.addEventListener('change', () => {
    const btn = body.querySelector('[data-claim-submit]');
    if (btn) btn.disabled = !confirmBox.checked;
  });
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

async function claimDeleteActivity(id) {
  const a = claim.data.activities.find(x => x.activityId === id);
  if (!a || !(await askInPage(`Eintrag vom ${germanDate(a.dateLocal)} (${a.kindLabel}) löschen?`, 'Löschen'))) return;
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
  claimWrite('setTrainerClaimProfile', data, 'Abrechnungsdaten gespeichert ✓');
}

// --- Schritt 4: Beleg ansehen, unterschreiben, einreichen; Prüfliste des Abteilungsleiters ---

const CLAIM_STEP4_ERRORS = {
  CONFIRM_REQUIRED: 'Bitte bestätigen, dass die Angaben stimmen.',
  QUARTER_NOT_OVER: 'Einreichen geht erst, wenn das Quartal vorbei ist.',
  PROFILE_INCOMPLETE: 'Für den Beleg fehlt noch deine Anschrift (Meine Abrechnungsdaten).',
  SIGNATURE_MISSING: 'Bitte erst unter „Meine Unterschrift“ eine Unterschrift zeichnen und speichern.',
  NOTHING_TO_CLAIM: 'In diesem Quartal gibt es nichts abzurechnen.',
  CLAIM_CHANGED: 'Seit dem Öffnen hat sich am Beleg etwas geändert. Bitte noch einmal ansehen und dann unterschreiben.',
  CLAIM_LOCKED: 'Der Beleg für dieses Quartal ist eingereicht. Ändern geht erst nach dem Zurückziehen.',
  CLAIM_INCOMPLETE: 'Beim Einreichen fehlt noch ein Beleg dieses Quartals. Gegenzeichnen geht, sobald der Trainer das Einreichen abgeschlossen hat.',
  CLAIM_APPROVED: 'Der Beleg ist schon gegengezeichnet. Ändern geht nur, wenn die Abteilungsleitung ihn zurückschickt.',
  CLAIM_NOT_SUBMITTED: 'Dieser Beleg ist nicht eingereicht.',
  CLAIM_NOT_FOUND: 'Diesen Beleg gibt es nicht.',
  CLAIM_NOT_APPROVED: 'Erst gegenzeichnen, dann als verschickt markieren.',
  INVALID_SENT: 'Bitte die App neu laden.',
  CLAIM_SENT: 'Dieser Beleg ist schon an die Geschäftsstelle gegangen.',
  CLAIM_DAMAGED: 'Der Beleg wurde nach dem Unterschreiben in der Tabelle verändert. Bitte zurückschicken.',
  CLAIM_FOLDER_NOT_CONFIGURED: 'Der Ablageordner für die PDFs ist noch nicht eingerichtet (TRAINER_CLAIM_FOLDER_ID).',
  CLAIM_TEMPLATE_NOT_CONFIGURED: 'Die Vorlage des Vereinsformulars ist noch nicht eingerichtet (TRAINER_CLAIM_TEMPLATES).',
  CLAIM_TEMPLATE_INVALID: 'Die Vorlage des Vereinsformulars hat nicht die Blätter „Seite 1“ und „Seite 2“.',
  PDF_EXPORT_FAILED: 'Das PDF ließ sich gerade nicht erzeugen. Bitte gleich noch einmal gegenzeichnen.',
  INVALID_SIGNATURE: 'Die Unterschrift ist zu groß oder kein Bild. Bitte noch einmal etwas einfacher zeichnen.',
  INVALID_PLACE: 'Bitte einen Ort eintragen, höchstens 60 Zeichen.',
  REASON_REQUIRED: 'Bitte kurz schreiben, was zu ändern ist.',
  PDF_NOT_READY: 'Das PDF gibt es erst nach der Gegenzeichnung.',
  PDF_DAMAGED: 'Das PDF im Archiv passt nicht mehr zum Beleg. Bitte bei Albert melden.'
};
Object.keys(CLAIM_STEP4_ERRORS).forEach(code => { if (!(code in ERROR_MESSAGES)) ERROR_MESSAGES[code] = CLAIM_STEP4_ERRORS[code]; });
// Das PDF holt ein Knopf, die Antwort kommt als Datei: dabei soll man sehen, dass etwas passiert
LOUD_READS.add('getTrainerClaimPdf');

const CLAIM_STATUS_TEXT = {
  NEW: 'Noch nicht eingereicht',
  DRAFT: 'Noch nicht eingereicht',
  SUBMITTED: 'Eingereicht, wartet auf die Gegenzeichnung',
  APPROVED: 'Gegengezeichnet',
  SENT: 'An die Geschäftsstelle geschickt',
  WITHDRAWN: 'Zurückgezogen'
};
const CLAIM_FROZEN = ['SUBMITTED', 'APPROVED', 'SENT'];
const CLAIM_PROBLEM_TEXT = {
  QUARTER_NOT_OVER: 'Das Quartal läuft noch.',
  PROFILE_INCOMPLETE: 'Deine Anschrift fehlt (Meine Abrechnungsdaten).',
  SIGNATURE_MISSING: 'Du hast noch keine Unterschrift gespeichert (Meine Unterschrift in der Übersicht).',
  NOTHING_TO_CLAIM: 'In diesem Quartal gibt es nichts abzurechnen.'
};

function claimWhen(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function claimDayAfter(iso) {
  const day = new Date(iso + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().substring(0, 10);
}

// Der Beleg läuft ohne Skripte in einem eigenen Rahmen: nichts darin kann die App erreichen
function claimFrame(html) {
  return `<iframe class="claim-doc" sandbox="" title="Beleg" srcdoc="${esc(html)}"></iframe>`;
}

function claimPdfButtons(claims) {
  return claims.filter(c => c.hasPdf).map(c =>
    `<button type="button" class="btn btn-secondary claim-wide" data-claim-pdf="${esc(c.claimId)}">PDF herunterladen${claims.length > 1 ? ` (${esc(CLAIM_FORM_TITLES[c.form] || c.form)})` : ''}</button>`).join('');
}

function renderClaimStatus(d) {
  const claims = d.claims || [];
  const frozen = claims.filter(c => CLAIM_FROZEN.includes(c.status));
  const returned = claims.find(c => c.status === 'DRAFT' && c.returnReason);
  const incomplete = frozen.some(c => c.incomplete);
  let inner;
  if (frozen.length) {
    inner = (incomplete ? '<p class="claim-hint" role="status">Das Einreichen wurde unterbrochen, ein Beleg fehlt noch. Bitte noch einmal unterschreiben.</p>' : '') + frozen.map(c => `
      <div class="claim-sum-row"><span>${frozen.length > 1 ? esc(CLAIM_FORM_TITLES[c.form] || c.form) + ': ' : ''}${esc(CLAIM_STATUS_TEXT[c.status])}</span>${frozen.length > 1 ? `<strong>${esc(c.amountText)} €</strong>` : ''}</div>
      <p class="settings-note">${esc(c.totalHours)} Std. · eingereicht am ${esc(claimWhen(c.submittedAt))}${c.approvedAt ? ` · gegengezeichnet am ${esc(claimWhen(c.approvedAt))}` : ''}</p>`).join('') +
      '<button type="button" class="btn btn-secondary claim-wide" data-claim-page="sign">' + (incomplete ? 'Einreichen abschließen' : 'Beleg ansehen') + '</button>' +
      (frozen.every(c => c.status === 'SUBMITTED') ? '<button type="button" class="btn btn-secondary claim-wide" data-claim-withdraw>Zurückziehen und ändern</button>' : '') +
      claimPdfButtons(frozen);
  } else if (d.quarterOver) {
    const late = d.today > d.deadlines.trainer;
    inner = `${late ? `<p class="claim-hint">Die Frist war der ${esc(germanDate(d.deadlines.trainer))}. Bitte jetzt prüfen und unterschreiben.</p>` : ''}
      <button type="button" class="btn btn-primary claim-wide" data-claim-page="sign">Beleg prüfen</button>
      <p class="settings-note">Unterschreiben kommt erst nach der Vorschau.</p>`;
  } else {
    inner = `<p class="settings-note">Unterschreiben und Einreichen geht ab dem ${esc(germanDate(claimDayAfter(d.quarter.to)))}.</p>`;
  }
  return `<div class="claim-status">
      ${returned ? `<p class="claim-hint" role="status">Zurückgeschickt: ${esc(returned.returnReason)}. Bitte korrigieren und neu unterschreiben.</p>` : ''}
      ${inner}
    </div>`;
}

// A tap on a sub page gets a history entry, so the back button of the phone goes back one page (Navigation 2.0, Phase 5)
function claimGo(page) {
  navigate(() => { claim.page = page; });
  claimOpenPage(page);
}

async function claimOpenPage(page) {
  const isLatest = appPerf.guard('claims');
  claim.page = page;
  claim.adjust = null;
  claim.activity = null;
  window.scrollTo(0, 0);
  if (!page) {
    loadClaims();
    return;
  }
  claimBodyEl().innerHTML = '<p class="settings-note">Lädt …</p>';
  try {
    await loadClaimPage(isLatest);
    if (!isLatest()) return;
    renderClaims();
  } catch (err) {
    if (!isLatest()) return;
    claim.page = null;
    showToast(`Fehler: ${err.message}`, 4000);
    loadClaims();
  }
}

async function loadClaimPage(isLatest) {
  const q = { year: claim.year, quarter: claim.quarter };
  const page = claim.page;
  let key, value;
  if (page === 'sign') {
    key = 'preview';
    value = await callApi('previewTrainerClaim', q);
  } else if (page === 'review') {
    key = 'review';
    value = await callApi('listTrainerClaims', q);
  } else if (page?.startsWith('doc:')) {
    key = 'doc';
    // The own signature is needed to countersign, also when "Meine Abrechnung" was not open before
    const [doc, signature] = await Promise.all([
      callApi('getTrainerClaimDocument', { claimId: page.substring(4) }),
      claim.signature ? null : callApi('getTrainerSignature')
    ]);
    value = doc;
    if (signature && isLatest()) claim.signature = signature.image || '';
  }
  if (key && isLatest() && page === claim.page) claim[key] = value;
}

function renderClaimPage() {
  if (claim.page === 'sign') return renderClaimSignPage();
  if (claim.page === 'review') return renderClaimReviewPage();
  return renderClaimDocPage();
}

function renderClaimSignPage() {
  const pv = claim.preview;
  const forms = pv.forms.map(f => `
    ${pv.forms.length > 1 ? `<h3 class="team-sub">${esc(CLAIM_FORM_TITLES[f.form] || f.form)}</h3>` : ''}
    <p class="settings-note">${esc(CLAIM_STATUS_TEXT[f.status] || f.status)} · ${esc(f.totalHours)} Std. · ${esc(f.amountText)} €</p>
    ${claimFrame(f.html)}`).join('');
  // Eine fehlende Unterschrift ist kein Umweg: das Feld dafür steht unter der Vorschau
  const open = pv.problems.filter(p => p !== 'SIGNATURE_MISSING');
  const problems = open.length
    ? `<div class="claim-hint" role="status"><strong>Unterschreiben geht noch nicht:</strong><ul>${open.map(p => `<li>${esc(CLAIM_PROBLEM_TEXT[p] || p)}</li>`).join('')}</ul>
      ${open.includes('PROFILE_INCOMPLETE') ? '<button type="button" class="btn btn-secondary claim-wide" data-claim-fix-profile>Anschrift eintragen</button>' : ''}</div>` : '';
  const draw = pv.problems.includes('SIGNATURE_MISSING') ? `
    <article class="session-card claim-form">
      <h3 class="claim-card-title">Deine Unterschrift fehlt noch</h3>
      ${renderSignatureBox()}
    </article>` : '';
  const sign = pv.canSubmit ? `
    <article class="session-card claim-form">
      <label class="claim-label" for="claimPlace">Ort</label>
      <input id="claimPlace" class="demo-selector" type="text" maxlength="60" autocomplete="address-level2" value="${esc(pv.placeDefault)}">
      <p class="claim-label">Deine gespeicherte Unterschrift</p>
      ${claimSignatureImg(claim.signature)}
      <label class="claim-toggle"><input id="claimConfirm" type="checkbox"> Ich bestätige, dass die Angaben stimmen.</label>
      <button type="button" class="btn btn-primary claim-wide" data-claim-submit disabled>Mit meiner gespeicherten Unterschrift unterschreiben</button>
      <p class="settings-note">Danach ist das Quartal eingefroren. Bis zur Gegenzeichnung kannst du den Beleg zurückziehen.</p>
    </article>` : '';
  const frozen = pv.frozen ? (pv.forms.every(f => f.status === 'SUBMITTED') ? '<button type="button" class="btn btn-secondary claim-wide" data-claim-withdraw>Zurückziehen und ändern</button>' : '') + claimPdfButtons(pv.forms) : '';
  return `
    <button type="button" class="btn btn-secondary claim-small" data-claim-overview>${ico('back')} Übersicht</button>
    <h3 class="team-sub">Beleg ${pv.quarter.quarter}. Quartal ${pv.quarter.year}</h3>
    ${pv.incomplete ? `<p class="claim-hint" role="status">Das Einreichen wurde unterbrochen, ein Beleg fehlt noch. ${pv.canSubmit ? 'Bitte noch einmal unterschreiben, es wird nur ergänzt.' : pv.frozen ? 'Bitte zurückziehen und neu einreichen.' : ''}</p>` : ''}
    ${problems}
    ${forms || '<p class="settings-note">Kein Beleg für dieses Quartal.</p>'}
    ${draw}${sign}${frozen}`;
}

function renderClaimReviewPage() {
  const rv = claim.review;
  const row = c => `
    <button type="button" class="team-row claim-review-row" data-claim-page="doc:${esc(c.claimId)}">
      <span><strong>${esc(c.name)}</strong>${c.outsideApp ? ' <span class="team-chip">eigene Abrechnung</span>' : ''}<br>
        <span class="team-note">${esc(CLAIM_FORM_TITLES[c.form] || c.form)}, ${esc(c.amountText)} €<br>${claimReviewNote(c)}${c.incomplete ? ' · unvollständig' : ''}</span></span>
      ${ico('chev')}
    </button>`;
  const sendRow = (c, sent) => `<div class="claim-sent-row">${row(c)}
      <button type="button" class="btn btn-secondary" data-claim-sent="${esc(c.claimId)}" data-sent="${sent}" aria-label="${esc(c.name)}, ${esc(CLAIM_FORM_TITLES[c.form] || c.form)}: ${sent ? 'als verschickt markieren' : 'doch nicht verschickt'}">${sent ? 'Verschickt' : 'Zurück'}</button></div>`;
  // The three steps handed in, countersigned, sent stay apart (H12)
  const group = (title, statuses, draw) => {
    const list = rv.claims.filter(c => statuses.includes(c.status));
    return list.length ? `<h3 class="orga-group-title">${title} (${list.length})</h3><div class="orga-rows">${list.map(draw).join('')}</div>` : '';
  };
  const rowsHtml = group('Zu prüfen', ['SUBMITTED'], row) +
    group('Versand offen', ['APPROVED'], c => sendRow(c, true)) +
    group('Verschickt', ['SENT'], c => sendRow(c, false)) +
    group('Beim Trainer', ['DRAFT', 'NEW'], c => `<div class="team-row claim-review-row"><span><strong>${esc(c.name)}</strong><br><span class="team-note">${esc(CLAIM_FORM_TITLES[c.form] || c.form)}${c.returnReason ? ' · zurückgeschickt' : ' · noch nicht eingereicht'}</span></span></div>`) ||
    '<p class="settings-note">Noch kein Beleg für dieses Quartal.</p>';
  const missing = rv.missing.length
    ? `<h3 class="orga-group-title">Noch nicht eingereicht (${rv.missing.length})</h3><p class="settings-note">${rv.missing.map(m => esc(m.name) + (m.outsideApp ? ' (eigene Abrechnung)' : '')).join(', ')}</p>` : '';
  // Under Orga → Abrechnungen prüfen the list is the page itself, the own claim is under Ich
  const back = state.orgaView === 'claimReview' ? '' : `<button type="button" class="btn btn-secondary claim-small" data-claim-overview>${ico('back')} Übersicht</button>`;
  return `
    ${back}
    <div class="claim-quarter" role="group" aria-label="Quartal wählen">
      <button type="button" class="btn btn-secondary claim-nav" data-claim-review-shift="-1" aria-label="Voriges Quartal">${ico('back')}</button>
      <div class="claim-quarter-title"><strong>Belege ${rv.quarter.quarter}. Quartal ${rv.quarter.year}</strong>
        <span>Gegenzeichnen bis ${esc(germanDate(rv.deadlines.departmentHead))}</span></div>
      <button type="button" class="btn btn-secondary claim-nav" data-claim-review-shift="1" aria-label="Nächstes Quartal">${ico('chev')}</button>
    </div>
    ${rowsHtml}
    ${missing}`;
}

function claimReviewNote(c) {
  if (c.status === 'SENT') return `Verschickt am ${esc(claimWhen(c.sentAt).substring(0, 6))}`;
  if (c.status === 'APPROVED') return `Gegengezeichnet am ${esc(claimWhen(c.approvedAt).substring(0, 6))}`;
  return `Eingereicht am ${esc(claimWhen(c.submittedAt).substring(0, 6))}`;
}

function renderClaimDocPage() {
  const doc = claim.doc;
  const canApprove = doc.status === 'SUBMITTED' && !doc.incomplete;
  const canReturn = doc.status === 'SUBMITTED' || doc.status === 'APPROVED';
  return `
    <button type="button" class="btn btn-secondary claim-small" data-claim-page="review">${ico('back')} Prüfliste</button>
    <h3 class="team-sub">${esc(doc.name || '')} · ${esc(CLAIM_FORM_TITLES[doc.form] || doc.form)}</h3>
    <p class="settings-note">${esc(CLAIM_STATUS_TEXT[doc.status] || doc.status)} · ${esc(doc.totalHours)} Std. · ${esc(doc.amountText)} €</p>
    ${doc.incomplete ? `<p class="claim-hint" role="status">${esc(CLAIM_STEP4_ERRORS.CLAIM_INCOMPLETE)}</p>` : ''}
    ${claimFrame(doc.html)}
    ${canApprove ? `
    <article class="session-card claim-form">
      ${claim.signature ? claimSignatureImg(claim.signature) : '<p class="claim-hint">Bitte erst unter Ich → Meine Abrechnung bei „Meine Unterschrift“ eine Unterschrift speichern.</p>'}
      <label class="claim-label" for="claimHeadPlace">Ort</label>
      <input id="claimHeadPlace" class="demo-selector" type="text" maxlength="60" value="Wietmarschen">
      <button type="button" class="btn btn-primary claim-wide" data-claim-approve="${esc(doc.claimId)}"${claim.signature ? '' : ' disabled'}>Sachlich richtig: gegenzeichnen</button>
    </article>` : ''}
    ${canReturn ? `
    <details class="orga-details">
      <summary>Zurückschicken</summary>
      <label class="claim-label" for="claimReturnReason">Was ist zu ändern?</label>
      <input id="claimReturnReason" class="demo-selector" type="text" maxlength="300" autocomplete="off" placeholder="z. B. Heimspiel am 14.03. fehlt">
      <button type="button" class="btn btn-secondary claim-wide" data-claim-return="${esc(doc.claimId)}">An den Trainer zurückschicken</button>
    </details>` : ''}
    ${claimPdfButtons([doc])}
    ${doc.status === 'APPROVED' ? `<p class="claim-hint" role="status">Versand offen: PDF herunterladen, per Mail an die Geschäftsstelle schicken, dann hier bestätigen.</p>
    <button type="button" class="btn btn-primary claim-wide" data-claim-sent="${esc(doc.claimId)}" data-sent="true">Als verschickt markieren</button>` : ''}`;
}

// Erst nach der Antwort des Servers zeigt die Seite den neuen Stand
async function claimAct(action, data, done, nextPage) {
  if (claim.busy) return;
  claim.busy = true;
  const controls = Array.from(claimBodyEl().querySelectorAll('button, input')).filter(el => !el.disabled);
  controls.forEach(el => { el.disabled = true; });
  try {
    await callApi(action, data);
    showToast(done);
  } catch (err) {
    claim.busy = false;
    controls.forEach(el => { el.disabled = false; });
    if (err.code === 'CLAIM_CHANGED' || err.unclear) {
      showToast(err.message, 6000);
      claimOpenPage(claim.page);
      return;
    }
    claimFail(err);
    return;
  }
  claim.busy = false;
  claimOpenPage(nextPage);
  return true;
}

function claimSubmit() {
  const pv = claim.preview;
  const hashes = Object.fromEntries(pv.forms.map(f => [f.claimId, f.snapshotHash]));
  claimAct('submitTrainerClaim', {
    year: pv.quarter.year, quarter: pv.quarter.quarter, hashes,
    place: document.getElementById('claimPlace').value,
    confirm: document.getElementById('claimConfirm').checked
  }, 'Unterschrieben und eingereicht ✓', 'sign');
}

async function claimWithdraw() {
  if (!(await askInPage('Beleg zurückziehen? Deine Unterschrift verfällt, danach kannst du ändern und neu unterschreiben.', 'Zurückziehen'))) return;
  claimAct('withdrawTrainerClaim', { year: claim.year, quarter: claim.quarter }, 'Zurückgezogen ✓', null);
}

// After a step of the review "Das steht an" has to know it too
async function claimReviewAct(...args) {
  if (await claimAct(...args) && typeof refreshProfileRequestCount === 'function') refreshProfileRequestCount();
}

async function claimMarkSent(claimId, sent) {
  const row = claim.page === 'review' ? claim.review.claims.find(c => c.claimId === claimId) : claim.doc;
  if (!sent && !(await askInPage(`Beleg von ${row.name} wieder auf „Versand offen“ setzen?`, 'Zurücksetzen'))) return;
  claimReviewAct('markTrainerClaimSent', { claimId, snapshotHash: row.snapshotHash, sent }, sent ? 'Als verschickt vermerkt ✓' : 'Wieder auf „Versand offen“ ✓', 'review');
}

function claimApprove(claimId) {
  claimReviewAct('approveTrainerClaim', {
    claimId, snapshotHash: claim.doc.snapshotHash, place: document.getElementById('claimHeadPlace').value
  }, 'Gegengezeichnet, PDF liegt im Archiv ✓', 'doc:' + claimId);
}

function claimReturn(claimId) {
  const reason = document.getElementById('claimReturnReason').value;
  claimReviewAct('returnTrainerClaim', { claimId, reason }, 'Zurückgeschickt ✓', 'review');
}

async function claimDownloadPdf(claimId, btn) {
  btn.disabled = true;
  try {
    const file = await callApi('getTrainerClaimPdf', { claimId });
    const bytes = Uint8Array.from(atob(file.base64), c => c.charCodeAt(0));
    const type = /\.pdf$/i.test(file.fileName) ? 'application/pdf' : 'text/html';
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = file.fileName;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (err) {
    claimFail(err);
  } finally {
    btn.disabled = false;
  }
}

// --- Meine Unterschrift: einmal mit dem Finger zeichnen, dann mit einem Tipp verwenden ---

const CLAIM_SIGNATURE_MAX = 15500;

function claimSignatureImg(image) {
  return /^data:image\/png;base64,/.test(image || '')
    ? `<img class="claim-signature-img" src="${esc(image)}" alt="Deine gespeicherte Unterschrift">` : '';
}

function renderSignatureBox() {
  const drawing = claim.drawing || !claim.signature;
  return `
    <div class="claim-signature">
      <p class="settings-note">Einmal zeichnen, danach unterschreibst du jeden Beleg mit einem Tipp. Jede Verwendung hält die App mit Uhrzeit fest. Bereits unterschriebene Belege behalten ihre Unterschrift.</p>
      ${drawing ? `
        <canvas id="claimPad" class="claim-pad" width="600" height="200" aria-label="Feld zum Unterschreiben mit dem Finger"></canvas>
        <div class="claim-buttons">
          <button type="button" class="btn btn-primary" data-claim-sig-save>Unterschrift speichern</button>
          <button type="button" class="btn btn-secondary" data-claim-sig-clear>Leeren</button>
          ${claim.signature ? '<button type="button" class="btn btn-secondary" data-claim-sig-cancel>Abbrechen</button>' : ''}
        </div>` : `
        ${claimSignatureImg(claim.signature)}
        <div class="claim-buttons">
          <button type="button" class="btn btn-secondary" data-claim-sig-new>Neu zeichnen</button>
          <button type="button" class="btn btn-secondary" data-claim-sig-delete>Löschen</button>
        </div>`}
    </div>`;
}

function bindSignaturePad(body) {
  const on = (sel, fn) => body.querySelectorAll(sel).forEach(btn => btn.addEventListener('click', fn));
  on('[data-claim-sig-new]', () => { claim.drawing = true; renderClaims(); });
  on('[data-claim-sig-cancel]', () => { claim.drawing = false; renderClaims(); });
  on('[data-claim-sig-delete]', async () => {
    if (!(await askInPage('Gespeicherte Unterschrift löschen? Unterschriebene Belege behalten ihre.', 'Löschen'))) return;
    claimWrite('setTrainerSignature', { image: '' }, 'Unterschrift gelöscht ✓');
  });
  const pad = body.querySelector('#claimPad');
  if (!pad) return;
  const ctx = pad.getContext('2d');
  let drawn = false;
  let last = null;
  const point = event => {
    const box = pad.getBoundingClientRect();
    return { x: (event.clientX - box.left) * pad.width / box.width, y: (event.clientY - box.top) * pad.height / box.height };
  };
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#111';
  pad.addEventListener('pointerdown', event => {
    pad.setPointerCapture(event.pointerId);
    last = point(event);
    ctx.beginPath();
    ctx.arc(last.x, last.y, 1.5, 0, Math.PI * 2);
    ctx.fillStyle = '#111';
    ctx.fill();
    drawn = true;
  });
  pad.addEventListener('pointermove', event => {
    if (!last) return;
    const next = point(event);
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(next.x, next.y);
    ctx.stroke();
    last = next;
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(type => pad.addEventListener(type, () => { last = null; }));
  on('[data-claim-sig-clear]', () => { ctx.clearRect(0, 0, pad.width, pad.height); drawn = false; });
  on('[data-claim-sig-save]', () => {
    if (!drawn) { showToast('Bitte erst im Feld unterschreiben.'); return; }
    const image = claimSignatureExport(pad);
    if (!image) { showToast(ERROR_MESSAGES.INVALID_SIGNATURE, 5000); return; }
    claim.drawing = false;
    claimWrite('setTrainerSignature', { image }, 'Unterschrift gespeichert ✓');
  });
}

// Als PNG, bei Bedarf kleiner, damit die Anfrage klein bleibt
function claimSignatureExport(pad) {
  let image = pad.toDataURL('image/png');
  for (const width of [450, 330]) {
    if (image.length <= CLAIM_SIGNATURE_MAX) break;
    const small = document.createElement('canvas');
    small.width = width;
    small.height = Math.round(width / 3);
    small.getContext('2d').drawImage(pad, 0, 0, small.width, small.height);
    image = small.toDataURL('image/png');
  }
  return image.length <= CLAIM_SIGNATURE_MAX ? image : '';
}

// --- Demo ohne Server: erfundene Termine im laufenden und im vorigen Quartal, Olaf und Ada leiten ---

const claimDemo = { profiles: {}, adjustments: [], activities: [], sessions: null, signups: null, seq: 0, signatures: {}, claims: {} };

const CLAIM_DEMO_OTHERS = { 'p-demo-tina': ['Tina', 'Test'], 'p-demo-timo': ['Timo', 'Trainer'] };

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
  // Zwei erfundene Belege, damit die Prüfliste beide Schritte zeigt: einer zu prüfen, einer zu verschicken
  Object.keys(CLAIM_DEMO_OTHERS).forEach((id, i) => {
    const user = claimDemoUser(id);
    claimDemo.activities.push({ activity_id: 'demo-other-' + i, player_id: id, date_local: from.substring(0, 8) + '20', kind: 'HOME_MATCH', session_id: '',
      minutes: '240', note: '', status: 'ACTIVE', created_at: from, updated_at: from, version: '1' });
    claimDemoDrafts(user, trainerClaimQuarter_(prev.year, prev.quarter), today).forEach(d => {
      const at = new Date(Date.now() - (i + 1) * 86400000).toISOString();
      claimDemo.claims[d.claimId] = { claimId: d.claimId, playerId: id, year: prev.year, quarter: prev.quarter, form: d.form.form, status: i ? 'APPROVED' : 'SUBMITTED',
        snapshot: d.snapshot, hash: d.hash, submittedAt: at, approvedAt: i ? at : '', version: 1, sigs: {} };
    });
  });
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

function claimDemoCheckDate(date, today, allowToday, playerId) {
  if (!trainerClaimIsDate_(date)) throw apiError('INVALID_DATE');
  if (date > today || (!allowToday && date === today)) throw apiError('DATE_IN_FUTURE');
  if (date < claimDemoEarliest(today)) throw apiError('DATE_TOO_OLD');
  if (playerId && claimDemoLocked(playerId, date)) throw apiError('CLAIM_LOCKED');
}

// Demo für Schritt 4: Unterschrift, Einreichen, Gegenzeichnen. Das "PDF" ist in der Demo die HTML-Seite.
function claimDemoHash(text) {
  let out = '';
  for (let seed = 0; seed < 8; seed++) {
    let h = (0x811c9dc5 ^ seed) >>> 0;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
    out += h.toString(16).padStart(8, '0');
  }
  return out;
}

function claimDemoUser(playerId) {
  const other = CLAIM_DEMO_OTHERS[playerId];
  if (other) return { playerId, firstName: other[0], lastName: other[1], role: 'ORGANIZER' };
  return Object.values(mockDb.users).find(u => u.playerId === playerId) || { firstName: '', lastName: playerId };
}

function claimDemoDrafts(user, range, today) {
  const profile = claimDemoProfile(user);
  const adjustments = claimDemo.adjustments.filter(a => a.player_id === user.playerId);
  const items = trainerClaimItems_({ playerId: user.playerId, year: range.year, quarter: range.quarter, today,
    sessions: claimDemo.sessions, signups: claimDemo.signups, adjustments, activities: claimDemo.activities });
  const groups = [...new Set(items.filter(i => i.source !== 'ACTIVITY')
    .map(i => (claimDemo.sessions.find(s => s.session_id === i.refId) || {}).group_name).filter(Boolean))];
  const header = { name: `${user.lastName}, ${user.firstName}`, street: profile.street, postalCode: profile.postal_code, city: profile.city,
    iban: profile.iban, bic: profile.bic, group: groups.join(', ') };
  return trainerClaimForms_(items, profile.license).filter(f => f.items.length > 0).map(form => {
    const claimId = trainerClaimId_(range.year, range.quarter, user.playerId, form.form);
    const snapshot = trainerClaimSnapshot_(claimId, range, form, header);
    return { claimId, form, snapshot, hash: claimDemoHash(trainerClaimSnapshotText_(snapshot.claim, snapshot.header)) };
  });
}

function claimDemoMasked(snapshot) {
  return { claim: snapshot.claim, header: { ...snapshot.header, iban: trainerClaimMaskIban_(snapshot.header.iban) } };
}

function claimDemoRows(playerId, range) {
  return Object.values(claimDemo.claims).filter(c => c.playerId === playerId && c.year === range.year && c.quarter === range.quarter);
}

function claimDemoView(c) {
  return { claimId: c.claimId, form: c.form, status: c.status, snapshotHash: c.hash, totalHours: trainerClaimHoursText_(c.snapshot.claim.totalMinutes),
    amountText: trainerClaimEuroText_(c.snapshot.claim.amountCents), submittedAt: c.submittedAt, approvedAt: c.approvedAt || '', sentAt: c.sentAt || '',
    returnReason: c.returnReason || '', hasPdf: c.status === 'APPROVED' || c.status === 'SENT', version: c.version };
}

function claimDemoHtml(c, masked) {
  return trainerClaimDocumentHtml_(masked ? claimDemoMasked(c.snapshot) : c.snapshot, c.sigs, { hash: c.hash });
}

function claimDemoSign(user, place, image) {
  const now = new Date();
  return { name: `${user.firstName} ${user.lastName}`, place, dateLocal: berlinToday(),
    timeLocal: now.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }),
    image, account: `angemeldet in der BadApp (Kennung ${user.playerId})` };
}

function claimDemoLocked(playerId, date) {
  const q = trainerClaimQuarterOf_(date);
  return claimDemoRows(playerId, trainerClaimQuarter_(q.year, q.quarter)).some(c => CLAIM_FROZEN.includes(c.status));
}

function claimDemoFor(user, claimId) {
  const c = claimDemo.claims[claimId];
  if (!c || (c.playerId !== user.playerId && user.role !== 'ADMIN')) throw apiError('CLAIM_NOT_FOUND');
  return c;
}

function claimMockStep4(action, data, user, today) {
  const playerId = user.playerId;
  switch (action) {
    case 'getTrainerSignature':
      return { image: claimDemo.signatures[playerId] || '', updatedAt: '' };
    case 'setTrainerSignature': {
      const image = String(data.image || '');
      if (image && (!/^data:image\/png;base64,iVBORw0KGgo/.test(image) || image.length > 16000)) throw apiError('INVALID_SIGNATURE');
      claimDemo.signatures[playerId] = image;
      return { image, updatedAt: '' };
    }
    case 'previewTrainerClaim': {
      const range = trainerClaimQuarter_(data.year, data.quarter);
      const rows = claimDemoRows(playerId, range);
      const frozen = rows.filter(c => CLAIM_FROZEN.includes(c.status));
      const profile = claimDemoProfile(user);
      const forms = frozen.length
        ? frozen.map(c => ({ ...claimDemoView(c), html: claimDemoHtml(c, true) }))
        : claimDemoDrafts(user, range, today).map(d => {
          const row = rows.find(c => c.claimId === d.claimId);
          return { claimId: d.claimId, form: d.form.form, status: row ? row.status : 'NEW', snapshotHash: d.hash, totalHours: d.form.totalHours,
            amountText: d.form.amountText, returnReason: row ? row.returnReason || '' : '', hasPdf: false,
            html: trainerClaimDocumentHtml_(claimDemoMasked(d.snapshot), {}, { preview: true, hash: d.hash }) };
        });
      const problems = [];
      if (!frozen.length) {
        if (today <= range.to) problems.push('QUARTER_NOT_OVER');
        if (!(profile.street && profile.postal_code && profile.city)) problems.push('PROFILE_INCOMPLETE');
        if (!claimDemo.signatures[playerId]) problems.push('SIGNATURE_MISSING');
        if (!forms.length) problems.push('NOTHING_TO_CLAIM');
      }
      return { quarter: range, deadlines: trainerClaimDeadlines_(range.year, range.quarter), frozen: frozen.length > 0,
        canSubmit: !frozen.length && !problems.length, problems, placeDefault: profile.city, forms };
    }
    case 'submitTrainerClaim': {
      if (data.confirm !== true) throw apiError('CONFIRM_REQUIRED');
      const range = trainerClaimQuarter_(data.year, data.quarter);
      if (today <= range.to) throw apiError('QUARTER_NOT_OVER');
      const profile = claimDemoProfile(user);
      if (!(profile.street && profile.postal_code && profile.city)) throw apiError('PROFILE_INCOMPLETE');
      if (!claimDemo.signatures[playerId]) throw apiError('SIGNATURE_MISSING');
      const place = String(data.place || '').trim() || profile.city;
      if (place.length > 60) throw apiError('INVALID_PLACE');
      if (claimDemoRows(playerId, range).some(c => CLAIM_FROZEN.includes(c.status))) throw apiError('CLAIM_LOCKED');
      const drafts = claimDemoDrafts(user, range, today);
      if (!drafts.length) throw apiError('NOTHING_TO_CLAIM');
      if (drafts.some(d => (data.hashes || {})[d.claimId] !== d.hash)) throw apiError('CLAIM_CHANGED');
      const submittedAt = new Date().toISOString();
      drafts.forEach(d => {
        const before = claimDemo.claims[d.claimId];
        claimDemo.claims[d.claimId] = { claimId: d.claimId, playerId, year: range.year, quarter: range.quarter, form: d.form.form,
          status: 'SUBMITTED', snapshot: d.snapshot, hash: d.hash, submittedAt, version: (before ? before.version : 0) + 1,
          sigs: { TRAINER: claimDemoSign(user, place, claimDemo.signatures[playerId]) } };
      });
      return { claims: drafts.map(d => claimDemoView(claimDemo.claims[d.claimId])), repeated: false };
    }
    case 'withdrawTrainerClaim': {
      const rows = claimDemoRows(playerId, trainerClaimQuarter_(data.year, data.quarter));
      if (rows.some(c => c.status === 'APPROVED' || c.status === 'SENT')) throw apiError('CLAIM_APPROVED');
      const submitted = rows.filter(c => c.status === 'SUBMITTED');
      if (!submitted.length) throw apiError('CLAIM_NOT_SUBMITTED');
      submitted.forEach(c => Object.assign(c, { status: 'DRAFT', sigs: {}, version: c.version + 1 }));
      return { claims: rows.map(claimDemoView) };
    }
    case 'listTrainerClaims': {
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      const range = trainerClaimQuarter_(data.year, data.quarter);
      const claims = Object.values(claimDemo.claims).filter(c => c.year === range.year && c.quarter === range.quarter)
        .map(c => { const u = claimDemoUser(c.playerId); return { ...claimDemoView(c), playerId: c.playerId, name: `${u.firstName} ${u.lastName}`, outsideApp: false }; });
      const handed = new Set(claims.filter(c => CLAIM_FROZEN.includes(c.status)).map(c => c.playerId));
      const missing = Object.values(mockDb.users).filter(u => (u.role === 'ORGANIZER' || u.role === 'ADMIN') && !handed.has(u.playerId))
        .map(u => ({ playerId: u.playerId, name: `${u.firstName} ${u.lastName}`, outsideApp: false }));
      return { quarter: range, deadlines: trainerClaimDeadlines_(range.year, range.quarter), claims, missing };
    }
    case 'getTrainerClaimDocument': {
      const c = claimDemoFor(user, data.claimId);
      if (!CLAIM_FROZEN.includes(c.status)) throw apiError('CLAIM_NOT_SUBMITTED');
      const u = claimDemoUser(c.playerId);
      return { ...claimDemoView(c), playerId: c.playerId, name: `${u.firstName} ${u.lastName}`, html: claimDemoHtml(c, true) };
    }
    case 'approveTrainerClaim': {
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      const c = claimDemoFor(user, data.claimId);
      if (c.status === 'APPROVED' || c.status === 'SENT') return { ...claimDemoView(c), repeated: true };
      if (c.status !== 'SUBMITTED') throw apiError('CLAIM_NOT_SUBMITTED');
      if (data.snapshotHash !== c.hash) throw apiError('CLAIM_CHANGED');
      if (!claimDemo.signatures[playerId]) throw apiError('SIGNATURE_MISSING');
      const place = String(data.place || '').trim() || 'Wietmarschen';
      c.sigs.DEPARTMENT_HEAD = claimDemoSign(user, place, claimDemo.signatures[playerId]);
      Object.assign(c, { status: 'APPROVED', approvedAt: new Date().toISOString(), version: c.version + 1 });
      return { ...claimDemoView(c), repeated: false };
    }
    case 'markTrainerClaimSent': {
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      if (typeof data.sent !== 'boolean') throw apiError('INVALID_SENT');
      const c = claimDemoFor(user, data.claimId);
      if (data.snapshotHash !== c.hash) throw apiError('CLAIM_CHANGED');
      if (c.status !== 'APPROVED' && c.status !== 'SENT') throw apiError('CLAIM_NOT_APPROVED');
      const status = data.sent ? 'SENT' : 'APPROVED';
      if (c.status === status) return { ...claimDemoView(c), repeated: true };
      Object.assign(c, { status, sentAt: data.sent ? new Date().toISOString() : '', version: c.version + 1 });
      return { ...claimDemoView(c), repeated: false };
    }
    case 'returnTrainerClaim': {
      if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
      const c = claimDemoFor(user, data.claimId);
      const reason = String(data.reason || '').trim();
      if (reason.length < 3) throw apiError('REASON_REQUIRED');
      if (c.status === 'SENT') throw apiError('CLAIM_SENT');
      if (!CLAIM_FROZEN.includes(c.status)) throw apiError('CLAIM_NOT_SUBMITTED');
      claimDemoRows(c.playerId, trainerClaimQuarter_(c.year, c.quarter)).filter(x => CLAIM_FROZEN.includes(x.status))
        .forEach(x => Object.assign(x, { status: 'DRAFT', returnReason: reason, sigs: {}, approvedAt: '', version: x.version + 1 }));
      return { claims: claimDemoRows(c.playerId, trainerClaimQuarter_(c.year, c.quarter)).map(claimDemoView) };
    }
    case 'getTrainerClaimPdf': {
      const c = claimDemoFor(user, data.claimId);
      if (c.status !== 'APPROVED' && c.status !== 'SENT') throw apiError('PDF_NOT_READY');
      const html = claimDemoHtml(c, false);
      return { fileName: `${c.year}-Q${c.quarter} Abrechnung (Demo).html`, base64: btoa(unescape(encodeURIComponent(html))) };
    }
  }
  return null;
}

// For "Das steht an", like trainerClaimOpenQuarters_ of the backend
function claimDemoOpenQuarters() {
  claimDemoBuild();
  const quarters = new Map();
  Object.values(claimDemo.claims).filter(c => c.status === 'APPROVED' || (c.status === 'SUBMITTED' && !c.incomplete)).forEach(c => {
    const key = `${c.year}-${c.quarter}`;
    if (!quarters.has(key)) quarters.set(key, { year: c.year, quarter: c.quarter, deadline: trainerClaimDeadlines_(c.year, c.quarter).departmentHead, toReview: 0, toSend: 0 });
    quarters.get(key)[c.status === 'SUBMITTED' ? 'toReview' : 'toSend'] += 1;
  });
  return [...quarters.values()].sort((a, b) => a.year - b.year || a.quarter - b.quarter);
}

function claimMockApi(action, data, user) {
  if (user.role !== 'ORGANIZER' && user.role !== 'ADMIN') throw apiError('FORBIDDEN');
  claimDemoBuild();
  const today = berlinToday();
  const playerId = user.playerId;
  const step4 = claimMockStep4(action, data, user, today);
  if (step4) return step4;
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
        editable: !claimDemoLocked(playerId, range.from) && range.to >= earliest && range.from <= today, earliestDate: earliest,
        locked: claimDemoLocked(playerId, range.from), quarterOver: today > range.to, claims: claimDemoRows(playerId, range).map(claimDemoView),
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
      claimDemoCheckDate(data.dateLocal, today, true, playerId);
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
      claimDemoCheckDate(s.date_local, today, false, playerId);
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
