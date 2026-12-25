// Problem melden (DECISIONS 36, Wunsch vom 10.12.2026): ein Fehler, eine Frage oder eine Idee als Text oder als
// Sprachnachricht von höchstens zwei Minuten. Die App schickt mit, was beim Suchen hilft (Version, Gerät, Seite,
// letzter Fehler, letzte Ladezeiten), und zeigt vorher, was das ist. Admins lesen alles unter Orga → Meldungen.
// Nur mit dem Schalter "meldungen". Der Server prüft Schalter, Rechte, Jugend und Größe selbst (BMS2_Meldungen.js).
// Läuft nach app.js und nutzt dessen Helfer: callApi, esc, showToast, navigate, showOrgaView, switchTab, state,
// featureOn, isYouthMember, ERROR_MESSAGES, APP_VERSION, lastProblem, bmsTimings, mayLeaveSettings.
// In der Demo und in der Test-App gibt es dazu „Fehler melden“ neben der Rollenauswahl (pageReportAllowed):
// Er öffnet das Formular für die Seite, die gerade offen ist, und hängt mehr Technik an (fb.pageInfo).

['listFeedback', 'getFeedbackAudio'].forEach(action => READ_ACTIONS.add(action));

const FEEDBACK_ERRORS = {
  FEEDBACK_EMPTY: 'Bitte schreib kurz, worum es geht, oder nimm eine Sprachnachricht auf.',
  FEEDBACK_TOO_LONG: 'Die Nachricht ist zu lang, höchstens 2000 Zeichen.',
  FEEDBACK_LIMIT: 'Heute hast du schon fünf Meldungen geschickt. Morgen geht es wieder.',
  INVALID_FEEDBACK: 'Die Meldung passt nicht. Bitte die App neu laden.',
  INVALID_AUDIO: 'Die Aufnahme ließ sich nicht verwenden. Bitte neu aufnehmen.',
  AUDIO_TOO_LONG: 'Die Aufnahme ist zu lang. Bitte kürzer, höchstens zwei Minuten.',
  AUDIO_NOT_FOR_YOUTH: 'In der Jugend geht nur Text. Bitte schreib deine Nachricht.',
  AUDIO_GONE: 'Die Sprachnachricht ist schon gelöscht.',
  FEEDBACK_NOT_FOUND: 'Diese Meldung gibt es nicht mehr.',
  REQUEST_TOO_LARGE: 'Die Aufnahme ist zu groß. Bitte kürzer aufnehmen.'
};
Object.keys(FEEDBACK_ERRORS).forEach(code => { if (!(code in ERROR_MESSAGES)) ERROR_MESSAGES[code] = FEEDBACK_ERRORS[code]; });

const FEEDBACK_KINDS = [['BUG', 'Fehler'], ['QUESTION', 'Frage'], ['IDEA', 'Idee']];
const FEEDBACK_MAX_SECONDS = 120;
// Unter der Grenze des Servers (700.000 Zeichen base64): 510 KB Ton. Gestoppt wird mit etwas Luft, weil die
// Aufnahme in Stücken von einer Sekunde kommt.
const FEEDBACK_MAX_BYTES = 510000;
const FEEDBACK_STOP_BYTES = 470000;
const FEEDBACK_TEXT_MAX = 2000;
const FEEDBACK_ERROR_RECENT_MS = 30 * 60 * 1000;

// page: wo man war, als man das Formular geöffnet hat. error: der Fehler, der mitgehen kann.
// pageInfo: was „Fehler melden“ in der Test-App von der Seite mitnimmt, sonst null.
const fb = { kind: 'BUG', text: '', recording: null, recorder: null, startedAt: 0, timer: null, size: 0, chunks: [],
  sending: false, requestId: null, page: '', error: null, withError: false, sent: false, inbox: null, audioUrls: {}, pageInfo: null };

function feedbackAudioSupported() {
  return typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

function feedbackRecordingAllowed() {
  return feedbackAudioSupported() && !isYouthMember();
}

// Android nimmt webm oder ogg (Opus) auf, das iPhone mp4 (AAC)
function feedbackMime() {
  const types = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'];
  return types.find(type => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(type)) || '';
}

const FEEDBACK_PAGE_NAMES = { sessions: 'Training', preferences: 'Automatische Zusagen', leaderboard: 'Erfolge: Rangliste', profile: 'Erfolge',
  knowledge: 'Wissen', team: 'Mannschaft', news: 'News', settings: 'Ich', admin: 'Orga' };

function feedbackCurrentPage() {
  const name = FEEDBACK_PAGE_NAMES[state.activeTab] || state.activeTab || '';
  const sub = state.orgaView && state.orgaView !== 'menu' && state.orgaView !== 'feedback' ? ' / ' + state.orgaView : '';
  return name + sub + (state.detailSessionId && state.activeTab === 'sessions' ? ' / Terminseite' : '');
}

function feedbackRecentError() {
  return lastProblem && Date.now() - lastProblem.atMs < FEEDBACK_ERROR_RECENT_MS ? lastProblem : null;
}

// Nur diese Angaben, nie Namen anderer, nie Schlüssel. Genau das steht vor dem Senden im Formular.
function feedbackContext() {
  const context = {
    appVersion: APP_VERSION,
    page: fb.page,
    device: navigator.userAgent,
    screen: `${window.innerWidth}x${window.innerHeight}`,
    installed: window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
    online: navigator.onLine,
    timings: bmsTimings().slice(-10).map(t => ({ action: t.action, ms: t.ms }))
  };
  if (fb.withError && fb.error) context.lastError = { code: fb.error.code, at: fb.error.at, message: fb.error.message };
  if (fb.pageInfo) context.test = fb.pageInfo;
  return context;
}

function feedbackResetDraft() {
  feedbackDiscardRecording();
  fb.kind = 'BUG';
  fb.text = '';
  fb.requestId = null;
  fb.sent = false;
}

// Vom Eintrag unter Ich → Hilfe
function openFeedback() {
  if (fb.sent) feedbackResetDraft();
  fb.page = fb.page || 'Ich';
  fb.error = feedbackRecentError();
  fb.withError = false;
  fb.pageInfo = null;
  renderFeedback();
}

// Vom Knopf „Melden“ in einer Fehlermeldung: der Fehler und die Seite gehen mit
async function openFeedbackFromError() {
  const page = feedbackCurrentPage();
  const error = lastProblem;
  if (!(await mayLeaveSettings())) return;
  navigate(() => {
    switchTab('settings');
    showOrgaView('feedback');
  });
  if (fb.sent) feedbackResetDraft();
  fb.page = page;
  fb.error = error;
  fb.withError = Boolean(error);
  fb.kind = 'BUG';
  fb.pageInfo = null;
  renderFeedback();
}

function feedbackHasDraft() {
  return !fb.sent && (Boolean(fb.text.trim()) || Boolean(fb.recording) || Boolean(fb.recorder));
}

function feedbackTime(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function renderFeedback() {
  const body = document.getElementById('feedbackBody');
  if (fb.sent) {
    body.innerHTML = `<div class="pref-card"><p class="feedback-thanks"><strong>Danke!</strong> Deine Meldung ist bei den Admins angekommen.</p>
      <button id="fbAgain" class="btn btn-secondary" type="button" style="width: 100%;">Noch etwas melden</button></div>`;
    document.getElementById('fbAgain').addEventListener('click', () => {
      feedbackResetDraft();
      renderFeedback();
    });
    return;
  }
  const kinds = FEEDBACK_KINDS.map(([value, label]) => `<label><input type="radio" name="fbKind" value="${value}"${fb.kind === value ? ' checked' : ''}>${label}</label>`).join('');
  const context = feedbackContext();
  const facts = [
    `App-Version ${esc(context.appVersion)}`,
    `Seite: ${esc(context.page || 'Ich')}`,
    `Gerät und Browser: ${esc(context.device)}`,
    `Bildschirm ${esc(context.screen)}, ${context.installed ? 'als App installiert' : 'im Browser'}`,
    `Die letzten ${context.timings.length} Ladezeiten (nur Dauer, keine Inhalte)`,
    ...pageReportFacts(context.test)
  ].map(text => `<li>${text}</li>`).join('');
  const raw = context.test ? `<details class="feedback-context"><summary>Alles ansehen (Technik)</summary><pre class="feedback-json">${esc(JSON.stringify(context.test, null, 1))}</pre></details>` : '';
  const errorBox = fb.error ? `<label class="feedback-error"><input id="fbWithError" type="checkbox"${fb.withError ? ' checked' : ''}>
    <span>Letzte Fehlermeldung mitschicken: „${esc(fb.error.message)}“</span></label>` : '';
  body.innerHTML = `
    <p class="settings-note">Etwas klappt nicht, ist unklar, oder du hast eine Idee? Die Admins lesen jede Meldung.</p>
    <div class="pref-card">
      <fieldset class="settings-group"><legend class="feedback-label">Worum geht es?</legend><div class="segmented">${kinds}</div></fieldset>
      <label for="fbText" class="feedback-label">Deine Nachricht</label>
      <textarea id="fbText" class="feedback-text" rows="5" maxlength="${FEEDBACK_TEXT_MAX}" placeholder="z. B. Beim Zusagen kam eine Fehlermeldung"></textarea>
      <p class="settings-note feedback-hint">Lieber sprechen? Tipp im Textfeld auf das Mikrofon deiner Tastatur, dann wird aus deiner Sprache Text.</p>
      <div id="fbVoice"></div>
      ${errorBox}
      <details class="feedback-context"><summary>Wird automatisch mitgeschickt</summary><ul>${facts}</ul>
        <p class="settings-note">Damit finden die Admins einen Fehler schneller. Namen anderer und Zugangsdaten gehen nie mit.</p></details>
      ${raw}
      <button id="fbSend" class="btn btn-primary" type="button" style="width: 100%; margin-top: 12px;">Senden</button>
    </div>`;
  const text = document.getElementById('fbText');
  text.value = fb.text;
  text.addEventListener('input', () => {
    fb.text = text.value;
    feedbackDraftChanged();
  });
  body.querySelectorAll('input[name="fbKind"]').forEach(input => input.addEventListener('change', () => {
    fb.kind = input.value;
  }));
  const withError = document.getElementById('fbWithError');
  if (withError) withError.addEventListener('change', () => { fb.withError = withError.checked; });
  document.getElementById('fbSend').addEventListener('click', sendFeedback);
  renderFeedbackVoice();
}

// Die Zeilen zu „Fehler melden“ aus der Test-App, im Formular und im Eingang der Admins
function pageReportFacts(t) {
  if (!t || typeof t !== 'object') return [];
  const view = t.view || {};
  const where = ['tab', 'orgaView', 'teamPage', 'teamSection', 'claimPage'].map(key => view[key]).filter(Boolean).join(' / ');
  const ids = [view.sessionId ? `Termin ${view.sessionId}` : '', view.playerId ? `Person ${view.playerId}` : ''].filter(Boolean).join(', ');
  const calls = Array.isArray(t.calls) ? t.calls : [];
  const failed = calls.filter(c => c.failed);
  const errors = Array.isArray(t.errors) ? t.errors : [];
  const jsErrors = Array.isArray(t.jsErrors) ? t.jsErrors : [];
  return [
    `Gemeldet aus der ${t.env === 'demo' ? 'Demo' : 'Test-App'}, Rolle ${esc(t.role || '?')}${t.youth ? ', Jugend' : ''}${t.serverVersion ? `, Server ${esc(t.serverVersion)}` : ''}`,
    `Ansicht: ${esc(where || '?')}${ids ? ` (${esc(ids)})` : ''}, Fenster ${esc(t.viewport || '?')}`,
    `Die letzten ${calls.length} Aufrufe${failed.length ? `, davon ${failed.length} mit Fehler: ${failed.map(c => `${esc(c.action)} ${esc(c.code || '')}`).join(', ')}` : ', alle ohne Fehler'}`,
    errors.length ? `Fehlercodes: ${errors.map(e => esc(e.code)).join(', ')}` : 'Keine Fehlercodes',
    jsErrors.length ? `Skriptfehler: ${jsErrors.map(e => `„${esc(e.message)}“ ${esc(e.file || '')}:${esc(e.line || 0)}`).join('; ')}` : 'Keine Skriptfehler'
  ];
}

// Nach einer klaren Ablehnung ist die Meldung nicht da: eine geänderte Meldung bekommt eine neue Nummer.
// Nach einer unklaren Antwort bleibt die Nummer, sonst käme die Meldung womöglich doppelt an.
function feedbackDraftChanged() {
  if (fb.requestId && !fb.requestUnclear) fb.requestId = null;
}

function renderFeedbackVoice() {
  const box = document.getElementById('fbVoice');
  if (!box) return;
  if (!feedbackRecordingAllowed()) {
    box.innerHTML = '';
    return;
  }
  if (fb.recorder) {
    const seconds = (Date.now() - fb.startedAt) / 1000;
    box.innerHTML = `<div class="feedback-recording" role="status"><span class="feedback-dot" aria-hidden="true"></span>
      Aufnahme läuft <span id="fbClock">${feedbackTime(seconds)} / ${feedbackTime(FEEDBACK_MAX_SECONDS)}</span></div>
      <button id="fbStop" class="btn btn-decline" type="button" style="width: 100%;">Aufnahme beenden</button>`;
    document.getElementById('fbStop').addEventListener('click', () => fb.recorder && fb.recorder.stop());
    return;
  }
  if (fb.recording) {
    box.innerHTML = `<p class="feedback-label">Deine Sprachnachricht (${feedbackTime(fb.recording.seconds)})</p>
      <audio controls src="${fb.recording.url}" style="width: 100%;"></audio>
      <button id="fbDiscard" class="btn btn-secondary" type="button" style="width: 100%; margin-top: 8px;">Löschen und neu aufnehmen</button>`;
    document.getElementById('fbDiscard').addEventListener('click', () => {
      feedbackDiscardRecording();
      feedbackDraftChanged();
      renderFeedbackVoice();
    });
    return;
  }
  box.innerHTML = `<button id="fbRecord" class="btn btn-secondary" type="button" style="width: 100%;">
      <svg class="i" aria-hidden="true"><use href="#i-mic"/></svg> Sprachnachricht aufnehmen</button>
    <p class="settings-note feedback-hint">Höchstens 2 Minuten. Nur Admins hören sie. Sie wird gelöscht, sobald die Meldung erledigt ist, spätestens nach 90 Tagen.</p>`;
  document.getElementById('fbRecord').addEventListener('click', startFeedbackRecording);
}

function feedbackDiscardRecording() {
  if (fb.recorder) {
    fb.discardOnStop = true;
    fb.recorder.stop();
  }
  if (fb.recording) URL.revokeObjectURL(fb.recording.url);
  fb.recording = null;
}

async function startFeedbackRecording() {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch {
    showToast('Kein Zugriff aufs Mikrofon. Bitte in den Einstellungen des Handys für diese App erlauben.', 6000);
    return;
  }
  const mime = feedbackMime();
  let recorder;
  try {
    recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : { audioBitsPerSecond: 32000 });
  } catch {
    stream.getTracks().forEach(track => track.stop());
    showToast('Aufnehmen geht auf diesem Gerät nicht. Bitte schreib deine Nachricht.', 6000);
    return;
  }
  fb.chunks = [];
  fb.size = 0;
  fb.discardOnStop = false;
  recorder.ondataavailable = event => {
    if (!event.data || event.data.size === 0) return;
    fb.chunks.push(event.data);
    fb.size += event.data.size;
    // Manche Handys nehmen lauter auf als bestellt: dann endet die Aufnahme vor zwei Minuten
    if (fb.size > FEEDBACK_STOP_BYTES && recorder.state === 'recording') recorder.stop();
  };
  recorder.onstop = () => {
    stream.getTracks().forEach(track => track.stop());
    clearInterval(fb.timer);
    fb.recorder = null;
    const seconds = Math.min(FEEDBACK_MAX_SECONDS, Math.max(1, Math.round((Date.now() - fb.startedAt) / 1000)));
    const blob = new Blob(fb.chunks, { type: recorder.mimeType || mime || 'audio/webm' });
    fb.chunks = [];
    if (fb.discardOnStop) {
      fb.discardOnStop = false;
    } else if (blob.size > FEEDBACK_MAX_BYTES) {
      showToast(ERROR_MESSAGES.AUDIO_TOO_LONG, 6000);
    } else if (blob.size > 0) {
      fb.recording = { blob, mime: blob.type, seconds, url: URL.createObjectURL(blob) };
      feedbackDraftChanged();
    }
    renderFeedbackVoice();
  };
  recorder.start(1000);
  fb.recorder = recorder;
  fb.startedAt = Date.now();
  fb.timer = setInterval(() => {
    const seconds = (Date.now() - fb.startedAt) / 1000;
    if (seconds >= FEEDBACK_MAX_SECONDS && recorder.state === 'recording') recorder.stop();
    const clock = document.getElementById('fbClock');
    if (clock) clock.textContent = `${feedbackTime(seconds)} / ${feedbackTime(FEEDBACK_MAX_SECONDS)}`;
  }, 250);
  renderFeedbackVoice();
}

function feedbackBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function sendFeedback() {
  if (fb.sending) return;
  if (fb.recorder) {
    showToast('Bitte zuerst die Aufnahme beenden.');
    return;
  }
  const text = fb.text.trim();
  if (!text && !fb.recording) {
    showToast(ERROR_MESSAGES.FEEDBACK_EMPTY, 5000);
    return;
  }
  const button = document.getElementById('fbSend');
  fb.sending = true;
  button.disabled = true;
  if (!fb.requestId) {
    fb.requestId = crypto.randomUUID();
    fb.requestUnclear = false;
  }
  try {
    const data = { kind: fb.kind, text, requestId: fb.requestId, context: feedbackContext() };
    if (fb.recording) data.audio = { mime: fb.recording.mime, seconds: fb.recording.seconds, base64: await feedbackBase64(fb.recording.blob) };
    await callApi('sendFeedback', data);
    feedbackDiscardRecording();
    fb.sent = true;
    fb.text = '';
    fb.requestId = null;
    fb.page = '';
    fb.pageInfo = null;
    renderFeedback();
  } catch (err) {
    fb.requestUnclear = Boolean(err.unclear);
    if (!err.unclear) fb.requestId = null;
    showToast(err.unclear ? 'Keine Antwort vom Server. Bitte gleich noch einmal auf „Senden“ tippen, die Meldung kommt nur einmal an.' : err.message, 6000);
  } finally {
    fb.sending = false;
    if (document.getElementById('fbSend')) document.getElementById('fbSend').disabled = false;
  }
}

// --- Demo: wie der Server, nur im Speicher ---

const FEEDBACK_ACTIONS = new Set(['sendFeedback', 'listFeedback', 'getFeedbackAudio', 'setFeedbackStatus']);
const feedbackDemo = [];

function feedbackMockApi(action, data, user) {
  const view = r => ({ ...r, hasAudio: Boolean(r.audio) && r.status !== 'DONE', audioDeleted: Boolean(r.audio) && r.status === 'DONE' });
  const list = () => ({ open: feedbackDemo.filter(r => r.status !== 'DONE').map(view), done: feedbackDemo.filter(r => r.status === 'DONE').map(view), keepDays: 90 });
  if (action === 'sendFeedback') {
    if (!String(data.text || '').trim() && !data.audio) throw apiError('FEEDBACK_EMPTY');
    if (data.audio && isYouthMember()) throw apiError('AUDIO_NOT_FOR_YOUTH');
    const feedbackId = 'fb-' + data.requestId;
    if (!feedbackDemo.some(r => r.feedbackId === feedbackId)) {
      feedbackDemo.unshift({ feedbackId, kind: data.kind, text: String(data.text || '').trim(), status: 'NEW', createdAt: new Date().toISOString(),
        playerName: `${user.firstName} ${user.lastName}`, audio: data.audio || null, audioSeconds: data.audio ? data.audio.seconds : 0, context: data.context || {} });
    }
    return { feedbackId, repeated: false };
  }
  if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
  if (action === 'listFeedback') return list();
  const row = feedbackDemo.find(r => r.feedbackId === data.feedbackId);
  if (!row) throw apiError('FEEDBACK_NOT_FOUND');
  if (action === 'getFeedbackAudio') {
    if (!row.audio || row.status === 'DONE') throw apiError('AUDIO_GONE');
    return { mime: row.audio.mime, base64: row.audio.base64 };
  }
  row.status = data.status;
  row.doneAt = data.status === 'DONE' ? new Date().toISOString() : '';
  row.doneBy = data.status === 'DONE' ? `${user.firstName} ${user.lastName}` : '';
  return list();
}

// --- Eingang für Admins: Orga → Meldungen ---

async function openFeedbackInbox() {
  const isLatest = appPerf.guard('inbox');
  const box = document.getElementById('feedbackInbox');
  if (!fb.inbox) box.textContent = 'Lade …';
  try {
    const inbox = await callApi('listFeedback');
    if (!isLatest()) return;
    fb.inbox = inbox;
    state.feedbackOpenCount = fb.inbox.open.length;
    renderFeedbackInbox();
  } catch (err) {
    if (!isLatest()) return;
    box.textContent = `Fehler: ${err.message}`;
  }
}

// Für „Das steht an“ und die Zahl im Menü, still im Hintergrund
async function refreshFeedbackCount() {
  const isLatest = appPerf.guard('inboxCount', true);
  try {
    const inbox = await callApi('listFeedback', {}, { quiet: true });
    if (!isLatest()) return;
    state.feedbackOpenCount = inbox.open.length;
    const count = document.getElementById('orgaMenuFeedbackCount');
    if (count) count.textContent = inbox.open.length > 0 ? `${inbox.open.length} neu` : 'Fehler, Fragen und Ideen';
    if (typeof renderOrgaTodo === 'function') renderOrgaTodo();
    return true;
  } catch {
    // Die Zahl ist nur ein Hinweis
  }
}

function feedbackWhen(iso) {
  const date = new Date(iso);
  if (isNaN(date)) return '';
  return date.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' Uhr';
}

function feedbackEntryHtml(entry) {
  const kind = (FEEDBACK_KINDS.find(([value]) => value === entry.kind) || [, entry.kind])[1];
  const c = entry.context || {};
  const facts = [
    c.appVersion ? `App-Version ${esc(c.appVersion)}` : '',
    c.page ? `Seite: ${esc(c.page)}` : '',
    c.device ? `Gerät: ${esc(c.device)}` : '',
    c.screen ? `Bildschirm ${esc(c.screen)}, ${c.installed ? 'installiert' : 'im Browser'}${c.online === false ? ', offline' : ''}` : '',
    c.lastError ? `Letzter Fehler: ${esc(c.lastError.code)}, „${esc(c.lastError.message || '')}“, ${esc(feedbackWhen(c.lastError.at))}` : '',
    Array.isArray(c.timings) && c.timings.length ? `Ladezeiten: ${c.timings.map(t => `${esc(t.action)} ${esc((t.ms / 1000).toFixed(1))} s`).join(', ')}` : '',
    ...pageReportFacts(c.test)
  ].filter(Boolean).map(text => `<li>${text}</li>`).join('');
  const raw = c.test ? `<pre class="feedback-json">${esc(JSON.stringify(c.test, null, 1))}</pre>` : '';
  const audio = entry.hasAudio
    ? `<div class="feedback-audio" data-audio="${esc(entry.feedbackId)}"><button class="btn btn-secondary" type="button" data-play="${esc(entry.feedbackId)}" style="width: 100%;">
        <svg class="i" aria-hidden="true"><use href="#i-mic"/></svg> Sprachnachricht anhören (${feedbackTime(entry.audioSeconds)})</button></div>`
    : entry.audioDeleted ? '<p class="settings-note">Die Sprachnachricht ist gelöscht.</p>' : '';
  const done = entry.status === 'DONE';
  const action = done
    ? `<button class="btn btn-secondary" type="button" data-status="NEW" data-id="${esc(entry.feedbackId)}" style="width: 100%; margin-top: 8px;">Wieder öffnen</button>`
    : `<button class="btn btn-primary" type="button" data-status="DONE" data-id="${esc(entry.feedbackId)}" data-has-audio="${entry.hasAudio}" style="width: 100%; margin-top: 8px;">Erledigt</button>`;
  return `<div class="pref-card feedback-entry">
    <p class="feedback-head"><span class="feedback-kind feedback-kind-${esc(entry.kind)}">${esc(kind)}</span> <strong>${esc(entry.playerName)}</strong>
      <span class="feedback-date">${esc(feedbackWhen(entry.createdAt))}</span></p>
    ${entry.text ? `<p class="feedback-message">${esc(entry.text)}</p>` : ''}
    ${audio}
    ${facts ? `<details class="feedback-context"><summary>Technik${c.test ? ' (Testmeldung)' : ''}</summary><ul>${facts}</ul>${raw}</details>` : ''}
    ${done && entry.doneAt ? `<p class="settings-note">Erledigt ${esc(feedbackWhen(entry.doneAt))}${entry.doneBy ? ' von ' + esc(entry.doneBy) : ''}</p>` : ''}
    ${action}
  </div>`;
}

function renderFeedbackInbox() {
  globalThis.appPerf?.frame('feedbackInbox');
  const box = document.getElementById('feedbackInbox');
  const { open, done, keepDays } = fb.inbox;
  const count = document.getElementById('orgaMenuFeedbackCount');
  if (count) count.textContent = open.length > 0 ? `${open.length} neu` : 'Fehler, Fragen und Ideen';
  box.innerHTML = `
    ${open.length ? open.map(feedbackEntryHtml).join('') : '<p class="settings-note">Keine offene Meldung.</p>'}
    ${done.length ? `<details class="settings-section"><summary>Erledigt (${done.length})</summary><div class="settings-section-body">${done.map(feedbackEntryHtml).join('')}</div></details>` : ''}
    <p class="settings-note">Sprachnachrichten werden beim Erledigen gelöscht, spätestens nach ${esc(keepDays)} Tagen. Der Text bleibt.</p>`;
  box.querySelectorAll('[data-play]').forEach(btn => btn.addEventListener('click', () => playFeedbackAudio(btn.dataset.play)));
  box.querySelectorAll('[data-status]').forEach(btn => btn.addEventListener('click', () => setFeedbackStatus(btn)));
}

async function playFeedbackAudio(feedbackId) {
  const holder = document.querySelector(`[data-audio="${CSS.escape(feedbackId)}"]`);
  if (!holder) return;
  let url = fb.audioUrls[feedbackId];
  if (!url) {
    holder.querySelector('button').disabled = true;
    try {
      const audio = await callApi('getFeedbackAudio', { feedbackId });
      const bytes = Uint8Array.from(atob(audio.base64), ch => ch.charCodeAt(0));
      url = URL.createObjectURL(new Blob([bytes], { type: audio.mime }));
      fb.audioUrls[feedbackId] = url;
    } catch (err) {
      holder.querySelector('button').disabled = false;
      showToast(err.message, 5000);
      return;
    }
  }
  holder.innerHTML = `<audio controls autoplay src="${url}" style="width: 100%;"></audio>`;
}

async function setFeedbackStatus(btn) {
  const status = btn.dataset.status;
  if (status === 'DONE' && btn.dataset.hasAudio === 'true' && !(await askInPage('Als erledigt markieren? Die Sprachnachricht wird dabei gelöscht.', 'Erledigt'))) return;
  btn.disabled = true;
  try {
    fb.inbox = await callApi('setFeedbackStatus', { feedbackId: btn.dataset.id, status });
    state.feedbackOpenCount = fb.inbox.open.length;
    if (fb.audioUrls[btn.dataset.id] && status === 'DONE') {
      URL.revokeObjectURL(fb.audioUrls[btn.dataset.id]);
      delete fb.audioUrls[btn.dataset.id];
    }
    renderFeedbackInbox();
    showToast(status === 'DONE' ? 'Erledigt.' : 'Wieder offen.');
  } catch (err) {
    btn.disabled = false;
    showToast(err.message, 5000);
  }
}

// --- „Fehler melden“ in der Demo und in der Test-App (Wunsch vom 22.12.2026) ---
// Nur dort: die Test-App setzt testApp in ihrer config.js (test-env/app.mjs), die Live-App nie.
// Mit dabei ist nur Technik: Ansicht mit IDs, Rolle, Schalter, Fehlercodes, Aufrufe mit Dauer und Code,
// Skriptfehler. Nie Namen, Texte der Seite, Antworten des Servers oder der Geräteschlüssel.
const PAGE_REPORT_CALLS = 15;
const PAGE_REPORT_ERRORS = 5;
// Zeichen JSON, der Server nimmt höchstens 4000 (BMS_FEEDBACK.TEST_CONTEXT_MAX)
const PAGE_REPORT_MAX = 3500;
const pageReportJsErrors = [];

function pageReportAllowed() {
  return demoMode || cfg.testApp === true;
}

// IDs, Codes und Zeiten: nur Buchstaben, Ziffern und _ : . -
const reportId = (value, max = 60) => String(value === undefined || value === null || typeof value === 'object' ? '' : value).replace(/[^A-Za-z0-9_:.\-]/g, '').slice(0, max);
// Namen der Aufrufe, z. B. „Termin angezeigt“
const reportWord = value => String(value === undefined || value === null || typeof value === 'object' ? '' : value).replace(/[^A-Za-z0-9ÄÖÜäöüß _:.\-]/g, '').slice(0, 40);
const reportNumber = value => Math.max(0, Math.round(Number(value) || 0));
// Lange Zeichenketten sehen aus wie Schlüssel, Adressen mit @ wie E-Mails: beides fällt weg
const reportRedact = value => String(value === undefined || value === null ? '' : value)
  .replace(/\S+@\S+/g, '…').replace(/[A-Za-z0-9+/_=-]{32,}/g, '…').slice(0, 160);

function pageReportSnapshot() {
  const nav = navSnapshot();
  const user = state.currentUser || {};
  const view = {};
  // Das Menü von Orga ist keine eigene Ansicht
  [['tab', nav.tab], ['orgaView', nav.orgaView === 'menu' ? '' : nav.orgaView], ['sessionId', nav.sessionId], ['playerId', nav.playerId], ['teamPage', nav.teamPage],
    ['teamSection', typeof team !== 'undefined' && nav.tab === 'team' ? team.section : ''], ['claimPage', nav.claimPage]]
    .forEach(([key, value]) => { if (reportId(value)) view[key] = reportId(value); });
  return {
    env: demoMode ? 'demo' : 'test',
    view,
    role: reportId(user.role, 20),
    youth: isYouthMember(),
    serverVersion: reportId(state.serverVersion, 20),
    features: state.features ? [...state.features].map(name => reportId(name, 30)).filter(Boolean).slice(0, 30) : [],
    viewport: `${window.innerWidth}x${window.innerHeight}@${Math.round((window.devicePixelRatio || 1) * 100) / 100}`,
    scrollY: reportNumber(window.scrollY),
    language: reportId(navigator.language, 20),
    visible: reportId(document.visibilityState, 10),
    uptimeS: reportNumber(performance.now() / 1000),
    takenAt: new Date().toISOString(),
    errors: recentProblems.slice(-PAGE_REPORT_ERRORS).map(p => ({ code: reportId(p.code, 40), at: reportId(p.at, 30) })),
    jsErrors: pageReportJsErrors.slice(-PAGE_REPORT_ERRORS),
    calls: bmsTimings().slice(-PAGE_REPORT_CALLS).map(t => {
      const call = { action: reportWord(t.action), ms: reportNumber(t.ms), failed: t.failed === true, at: reportId(t.at, 30) };
      if (t.code) call.code = reportId(t.code, 40);
      if (t.upstreamMs !== undefined) call.upstreamMs = reportNumber(t.upstreamMs);
      if (t.scriptMs !== undefined) call.scriptMs = reportNumber(t.scriptMs);
      if (t.bytes) call.bytes = reportNumber(t.bytes);
      if (reportId(t.transport, 20)) call.transport = reportId(t.transport, 20);
      return call;
    })
  };
}

// Zu groß: zuerst die ältesten Aufrufe, dann Skriptfehler und Schalter weglassen
function pageReportFit(info) {
  const size = () => JSON.stringify(info).length;
  while (size() > PAGE_REPORT_MAX && info.calls.length) info.calls.shift();
  if (size() > PAGE_REPORT_MAX) info.jsErrors = [];
  if (size() > PAGE_REPORT_MAX) info.features = [];
  return info;
}

function pageReportNoteJsError(message, file, line) {
  pageReportJsErrors.push({ message: reportRedact(message), file: reportId(String(file || '').split('/').pop().split('?')[0], 40),
    line: reportNumber(line), at: new Date().toISOString() });
  if (pageReportJsErrors.length > PAGE_REPORT_ERRORS) pageReportJsErrors.shift();
}

// Vom Knopf neben der Rollenauswahl: die Seite wird festgehalten, bevor das Formular sie verdeckt
async function openPageReport() {
  if (!pageReportAllowed()) return;
  if (!state.currentUser) {
    showToast('Bitte zuerst oben eine Testperson wählen.');
    return;
  }
  if (!(await mayLeaveSettings())) return;
  const info = pageReportFit(pageReportSnapshot());
  const page = feedbackCurrentPage();
  const error = feedbackRecentError();
  navigate(() => {
    switchTab('settings');
    showOrgaView('feedback');
  });
  if (fb.sent) feedbackResetDraft();
  fb.page = page;
  fb.error = error;
  fb.withError = Boolean(error);
  fb.kind = 'BUG';
  fb.pageInfo = info;
  renderFeedback();
  if (!featureOn('meldungen')) showToast('Der Schalter „meldungen“ ist für diese Rolle aus. Senden klappt erst, wenn er an ist.', 6000);
}

if (pageReportAllowed()) {
  document.querySelectorAll('[data-page-report]').forEach(btn => {
    btn.hidden = false;
    btn.addEventListener('click', openPageReport);
  });
  window.addEventListener('error', event => pageReportNoteJsError(event.message, event.filename, event.lineno));
  window.addEventListener('unhandledrejection', event => pageReportNoteJsError(event.reason && event.reason.message ? event.reason.message : 'Promise abgelehnt', '', 0));
}
