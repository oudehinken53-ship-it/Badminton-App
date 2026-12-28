/**
 * Badminton Management System 2.0 - Mobile Frontend
 * Supports both Live API (via Gateway) and Mock Transport (for instant preview & test).
 */

// Service Worker Registration for PWA
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(err => {
      console.warn('SW registration failed:', err);
    });
  });
}

const cfg = window.BADMINTON_CONFIG || {};

// The version of the code that is running, shown under Ich → Hilfe. Must match CACHE_NAME in sw.js
// (tests/app-version.test.mjs), so testers can say which version they have.
const APP_VERSION = '3.33';

// Demo data only by explicit config, or on a local dev server with ?demo=1. Never the default.
const isLocalHost = ['localhost', '127.0.0.1'].includes(location.hostname);
const demoMode = cfg.demoMode === true || (isLocalHost && new URLSearchParams(location.search).has('demo'));
const isConfigured = Boolean(cfg.gatewayUrl) && !/YOUR-WORKER/.test(cfg.gatewayUrl);

// The device key keeps a phone signed in. Storage can be unavailable, then the code is asked for again.
const DEVICE_TOKEN_KEY = 'bms_device_token';
const INSTALL_HINT_CLOSED_KEY = 'bms_install_hint_closed';

function loadDeviceToken() {
  try {
    return localStorage.getItem(DEVICE_TOKEN_KEY);
  } catch {
    return null;
  }
}

function saveDeviceToken(token) {
  // Another person or nobody on this device: reads still on their way belong to the one before (outside review B10)
  if (token !== state.deviceToken) {
    markWritten();
    forgetOwnWrites();
  }
  state.deviceToken = token;
  try {
    if (token) localStorage.setItem(DEVICE_TOKEN_KEY, token);
    else localStorage.removeItem(DEVICE_TOKEN_KEY);
  } catch {
    // Stays signed in until the page is closed
  }
}

const ROLE_LABELS = { PLAYER: 'Spieler', ORGANIZER: 'Trainer', ADMIN: 'Admin' };
const RANKING_GROUP_LABELS = { ADULT: 'Erwachsene', YOUTH: 'Jugend' };
const DEMO_NOTIFICATION_DEFAULTS = { SYSTEM_ALERT: true, CANCELED: true, CHANGED: true, NEW_SESSION: true, TRAINER_ALERT: true, TEAM: true, REMINDER: false, MONTHLY: false, PROGRESS: false };
const NOTIFICATION_LABELS = {
  SYSTEM_ALERT: 'Störung der Automatik (nur Admins)',
  CANCELED: 'Training abgesagt',
  CHANGED: 'Training geändert (Halle oder Uhrzeit)',
  NEW_SESSION: 'Zusätzliches Training',
  REMINDER: 'Erinnerung am Trainingstag (12 Uhr)',
  MONTHLY: 'Ergebnis im Monatscup',
  PROGRESS: 'Neues Level oder Abzeichen',
  TRAINER_ALERT: 'Trainer: wenige Zusagen am Trainingstag (12 Uhr)',
  TEAM: 'Mannschaft: Erinnerung an die Vorabfrage, Aufstellung, Änderungen am Spieltag'
};
const SESSION_VIEW_LABELS = { ALL: 'Alle Termine', ADULT: 'Nur Erwachsene', YOUTH: 'Nur Jugend' };
const SESSION_VIEW_SHORT = { ALL: 'Alle', ADULT: 'Erwachsene', YOUTH: 'Jugend' };
const matchesSessionView = (audience, view) => !view || view === 'ALL' || (audience || 'ADULT') === view;
const WEEKDAYS = ['', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

// Global App State
// The mascot is for young people only (DECISIONS 35): the server hands out no other, so the app shows
// whatever it gets. Adults show their photo or initials.

const state = {
  activeTab: 'sessions',
  persona: demoMode ? 'anna' : 'live', // 'anna' | 'ben' | 'orga' | 'admin' | 'live'
  currentUser: null,
  deviceToken: loadDeviceToken(),
  sessions: [],
  // Sign-ups on their way, sessionId -> { want, ... }, sent one after the other through regChain (AT-001)
  regPending: new Map(),
  regChain: Promise.resolve(),
  preferences: {},
  leaderboard: [],
  orgaRoster: [],
  // The standard sessions, null until they are loaded. templateId: the row that is open, '' a new one, null none
  templates: null,
  templateId: null,
  trainers: [],
  orgaView: 'menu',
  detailSessionId: null,
  attendance: null,
  rankings: null,
  rankingBoard: 'LEGACY',
  photos: {},
  // Mascots of young people by player ID: { colorId, faceId, headId, hairId }
  avatars: {},
  avatarDraft: null,
  rankingMonth: '',
  // The page of a person with their achievements (web/spielerseite.js)
  playerPageId: null,
  archive: null,
  sharedSession: false,
  // Unter „Zusage zählt“: Beim Abschluss werden die Zusagen zur Anwesenheit
  signupSession: false
};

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

// UI Elements
const dom = {
  toast: document.getElementById('toast'),
  roleBadge: document.getElementById('roleBadge'),
  userName: document.getElementById('userName'),
  userAvatar: document.getElementById('userAvatar'),
  personaSelect: document.getElementById('personaSelect'),
  personaWrap: document.getElementById('personaWrap'),
  demoBanner: document.getElementById('demoBanner'),
  currentYear: document.getElementById('currentYear'),
  welcomeBody: document.getElementById('welcomeBody'),
  welcomeTitle: document.getElementById('welcomeTitle'),
  welcomeNote: document.getElementById('welcomeNote'),
  welcomeSteps: document.getElementById('welcomeSteps'),
  welcomeCodeBtn: document.getElementById('welcomeCodeBtn'),
  welcomeInstallLater: document.getElementById('welcomeInstallLater'),
  welcomeStepsBtn: document.getElementById('welcomeStepsBtn'),
  welcomeInstallBtn: document.getElementById('welcomeInstallBtn'),
  welcomePoints: document.getElementById('welcomePoints'),
  welcomeHelpLink: document.getElementById('welcomeHelpLink'),
  loginBox: document.getElementById('loginBox'),
  inviteError: document.getElementById('inviteError'),
  inviteCode: document.getElementById('inviteCode'),
  redeemBtn: document.getElementById('redeemBtn'),
  playerRankSummary: document.getElementById('playerRankSummary'),
  sessionList: document.getElementById('sessionList'),
  refreshSessionsBtn: document.getElementById('refreshSessionsBtn'),
  weekTitle: document.getElementById('weekTitle'),
  laterBox: document.getElementById('laterBox'),
  laterTitle: document.getElementById('laterTitle'),
  laterList: document.getElementById('laterList'),
  savePreferencesBtn: document.getElementById('savePreferencesBtn'),
  refreshLeaderboardBtn: document.getElementById('refreshLeaderboardBtn'),
  leaderboardBody: document.getElementById('leaderboardBody'),
  adminNavTab: document.getElementById('adminNavTab'),
  orgaMenuAccess: document.getElementById('orgaMenuAccess'),
  orgaMenuSystem: document.getElementById('orgaMenuSystem'),
  trainingList: document.getElementById('trainingList'),
  trainingDetail: document.getElementById('trainingDetail'),
  detailCard: document.getElementById('detailCard'),
  detailHead: document.getElementById('detailHead'),
  detailMyState: document.getElementById('detailMyState'),
  detailMyNote: document.getElementById('detailMyNote'),
  detailRegBtn: document.getElementById('detailRegBtn'),
  detailTrainerSection: document.getElementById('detailTrainerSection'),
  detailTrainerText: document.getElementById('detailTrainerText'),
  detailPeople: document.getElementById('detailPeople'),
  detailPeopleTitle: document.getElementById('detailPeopleTitle'),
  detailParticipants: document.getElementById('detailParticipants'),
  detailGuests: document.getElementById('detailGuests'),
  guestToggle: document.getElementById('guestToggle'),
  guestBox: document.getElementById('guestBox'),
  guestName: document.getElementById('guestName'),
  guestAddBtn: document.getElementById('guestAddBtn'),
  guestListBox: document.getElementById('guestListBox'),
  guestList: document.getElementById('guestList'),
  guestJoinNote: document.getElementById('guestJoinNote'),
  orgaSessionTools: document.getElementById('orgaSessionTools'),
  orgaSessionHint: document.getElementById('orgaSessionHint'),
  orgaSessionList: document.getElementById('orgaSessionList'),
  closeBox: document.getElementById('closeBox'),
  orgaRosterContainer: document.getElementById('orgaRosterContainer'),
  closeSessionBtn: document.getElementById('closeSessionBtn'),
  systemHealthBtn: document.getElementById('systemHealthBtn'),
  walkInBox: document.getElementById('walkInBox'),
  walkInSelect: document.getElementById('walkInSelect'),
  walkInBtn: document.getElementById('walkInBtn'),
  cancelSessionBox: document.getElementById('cancelSessionBox'),
  cancelReason: document.getElementById('cancelReason'),
  cancelSessionBtn: document.getElementById('cancelSessionBtn'),
  syncRolesBtn: document.getElementById('syncRolesBtn'),
  navTabs: document.querySelectorAll('.nav-tab'),
  tabContents: document.querySelectorAll('.tab-content'),
  prefList: document.getElementById('prefList'),
  sessionEditBox: document.getElementById('sessionEditBox'),
  editStart: document.getElementById('editStart'),
  editEnd: document.getElementById('editEnd'),
  editVenue: document.getElementById('editVenue'),
  saveSessionBtn: document.getElementById('saveSessionBtn'),
  newSessionCard: document.getElementById('newSessionCard'),
  newDate: document.getElementById('newDate'),
  newStart: document.getElementById('newStart'),
  newEnd: document.getElementById('newEnd'),
  newVenue: document.getElementById('newVenue'),
  createSessionBtn: document.getElementById('createSessionBtn'),
  newAudience: document.getElementById('newAudience'),
  newGroup: document.getElementById('newGroup'),
  settingsBtn: document.getElementById('settingsBtn'),
  settingsPage: document.getElementById('tab-settings'),
  emailBox: document.getElementById('emailBox'),
  profileEmail: document.getElementById('profileEmail'),
  photoBox: document.getElementById('photoBox'),
  profilePhotoPreview: document.getElementById('profilePhotoPreview'),
  profilePhotoBtn: document.getElementById('profilePhotoBtn'),
  profilePhotoRemoveBtn: document.getElementById('profilePhotoRemoveBtn'),
  profilePhotoInput: document.getElementById('profilePhotoInput'),
  avatarBox: document.getElementById('avatarBox'),
  avatarPreview: document.getElementById('avatarPreview'),
  avatarFigures: document.getElementById('avatarFigures'),
  avatarHeads: document.getElementById('avatarHeads'),
  avatarHairs: document.getElementById('avatarHairs'),
  avatarColors: document.getElementById('avatarColors'),
  avatarFaces: document.getElementById('avatarFaces'),
  avatarTitle: document.getElementById('avatarTitle'),
  avatarDirty: document.getElementById('avatarDirty'),
  avatarSaveBtn: document.getElementById('avatarSaveBtn'),
  avatarRemoveBtn: document.getElementById('avatarRemoveBtn'),
  installBox: document.getElementById('installBox'),
  installText: document.getElementById('installText'),
  installBtn: document.getElementById('installBtn'),
  installGearBtn: document.getElementById('installGearBtn'),
  installCloseBtn: document.getElementById('installCloseBtn'),
  profileBox: document.getElementById('profileBox'),
  profileFirstName: document.getElementById('profileFirstName'),
  profileLastName: document.getElementById('profileLastName'),
  profileBirthDate: document.getElementById('profileBirthDate'),
  profileStatus: document.getElementById('profileStatus'),
  profileSaveBtn: document.getElementById('profileSaveBtn'),
  profileWithdrawBtn: document.getElementById('profileWithdrawBtn'),
  orgaMenuProfiles: document.getElementById('orgaMenuProfiles'),
  orgaMenuProfilesCount: document.getElementById('orgaMenuProfilesCount'),
  profileRequestList: document.getElementById('profileRequestList'),
  profileAdminArea: document.getElementById('profileAdminArea'),
  profileSyncProblems: document.getElementById('profileSyncProblems'),
  profileInactiveList: document.getElementById('profileInactiveList'),
  profileEditNote: document.getElementById('profileEditNote'),
  profileMemberSearch: document.getElementById('profileMemberSearch'),
  profileMemberList: document.getElementById('profileMemberList'),
  settingsViewGroup: document.getElementById('settingsViewGroup'),
  notificationDirty: document.getElementById('notificationDirty'),
  saveNotificationsBtn: document.getElementById('saveNotificationsBtn'),
  sessionViewHint: document.getElementById('sessionViewHint'),
  sessionViewToggle: document.getElementById('sessionViewToggle'),
  sessionViewPanel: document.getElementById('sessionViewPanel'),
  sessionViewCurrent: document.getElementById('sessionViewCurrent'),
  notificationBox: document.getElementById('notificationBox'),
  notificationStatus: document.getElementById('notificationStatus'),
  notificationToggleBtn: document.getElementById('notificationToggleBtn'),
  notificationCategories: document.getElementById('notificationCategories'),
  syncHint: document.getElementById('syncHint'),
  dataState: document.getElementById('dataState'),
  detailDataState: document.getElementById('detailDataState'),
  prefDirty: document.getElementById('prefDirty'),
  settingsRankingNote: document.getElementById('settingsRankingNote'),
  rankingGroupTabs: document.getElementById('rankingGroupTabs'),
  rankingMemberSearch: document.getElementById('rankingMemberSearch'),
  rankingMemberList: document.getElementById('rankingMemberList'),
  templateForm: document.getElementById('templateForm'),
  templateWeekday: document.getElementById('templateWeekday'),
  templateStart: document.getElementById('templateStart'),
  templateEnd: document.getElementById('templateEnd'),
  templateVenue: document.getElementById('templateVenue'),
  templateTrainer: document.getElementById('templateTrainer'),
  templateAudience: document.getElementById('templateAudience'),
  templateGroup: document.getElementById('templateGroup'),
  templateActive: document.getElementById('templateActive'),
  templateApply: document.getElementById('templateApply'),
  templateApplyWrap: document.getElementById('templateApplyWrap'),
  saveTemplateBtn: document.getElementById('saveTemplateBtn'),
  attendanceDue: document.getElementById('attendanceDue'),
  attendanceBox: document.getElementById('attendanceBox'),
  attendanceWhen: document.getElementById('attendanceWhen'),
  attendanceUntil: document.getElementById('attendanceUntil'),
  attendanceTools: document.getElementById('attendanceTools'),
  attendanceStatus: document.getElementById('attendanceStatus'),
  attendanceSelf: document.getElementById('attendanceSelf'),
  attendanceSelfPresent: document.getElementById('attendanceSelfPresent'),
  attendanceSelfAbsent: document.getElementById('attendanceSelfAbsent'),
  attendanceReasonWrap: document.getElementById('attendanceReasonWrap'),
  attendanceReason: document.getElementById('attendanceReason'),
  attendanceList: document.getElementById('attendanceList'),
  attendanceBulk: document.getElementById('attendanceBulk'),
  attendanceConfirmedBtn: document.getElementById('attendanceConfirmedBtn'),
  attendanceSelectionBar: document.getElementById('attendanceSelectionBar'),
  attendanceSelectionCount: document.getElementById('attendanceSelectionCount'),
  attendanceSelectedPresent: document.getElementById('attendanceSelectedPresent'),
  attendanceSelectedAbsent: document.getElementById('attendanceSelectedAbsent'),
  bulkInviteBtn: document.getElementById('bulkInviteBtn'),
  bulkInviteResult: document.getElementById('bulkInviteResult'),
  bulkInviteInfo: document.getElementById('bulkInviteInfo'),
  bulkInviteCopyBtn: document.getElementById('bulkInviteCopyBtn'),
  bulkInviteList: document.getElementById('bulkInviteList'),
  attendanceAddBox: document.getElementById('attendanceAddBox'),
  attendanceSearch: document.getElementById('attendanceSearch'),
  attendanceSearchResults: document.getElementById('attendanceSearchResults'),
  attendanceStand: document.getElementById('attendanceStand'),
  attendanceRefreshBtn: document.getElementById('attendanceRefreshBtn'),
  attendanceAuditBox: document.getElementById('attendanceAuditBox'),
  attendanceAuditList: document.getElementById('attendanceAuditList'),
  profileBody: document.getElementById('profileBody'),
  rankingTabs: document.getElementById('rankingTabs'),
  rankingMonthWrap: document.getElementById('rankingMonthWrap'),
  rankingMonth: document.getElementById('rankingMonth'),
  rankingSeasonWrap: document.getElementById('rankingSeasonWrap'),
  rankingSeason: document.getElementById('rankingSeason'),
  rankingHint: document.getElementById('rankingHint'),
  rankingInfo: document.getElementById('rankingInfo'),
  rankingMe: document.getElementById('rankingMe'),
  leaderboardValueHead: document.getElementById('leaderboardValueHead'),
  newCounts: document.getElementById('newCounts'),
  archiveYear: document.getElementById('archiveYear'),
  archiveInfo: document.getElementById('archiveInfo'),
  archivePreviewBtn: document.getElementById('archivePreviewBtn'),
  archiveApplyBtn: document.getElementById('archiveApplyBtn')
};

// Toast Notification. An error message of the server just now gets a button "Melden" (web/meldung.js).
let toastTimer = null;
// A question inside the page instead of confirm(): some browsers answer confirm() on their own with
// "Abbrechen", among them the browser built into the Claude app. Resolves true only after a tap on okLabel.
function askInPage(question, okLabel = 'OK', cancelLabel = 'Abbrechen') {
  const dialog = document.createElement('dialog');
  if (typeof dialog.showModal !== 'function') return Promise.resolve(window.confirm(question));
  dialog.className = 'settings-dialog ask-dialog';
  const text = document.createElement('p');
  text.textContent = question;
  const actions = document.createElement('div');
  actions.className = 'ask-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn btn-secondary';
  cancel.textContent = cancelLabel;
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'btn btn-primary';
  ok.textContent = okLabel;
  actions.append(cancel, ok);
  dialog.append(text, actions);
  document.body.append(dialog);
  return new Promise(resolve => {
    let done = false;
    // Answers at once on a tap, the close event of the browser may come later
    const finish = answer => {
      if (done) return;
      done = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(answer);
    };
    ok.addEventListener('click', () => finish(true));
    cancel.addEventListener('click', () => finish(false));
    // Escape and the back gesture close it as "no"
    dialog.addEventListener('close', () => finish(false));
    dialog.showModal();
    cancel.focus();
  });
}

function showToast(message, duration = 3000) {
  const report = Boolean(lastProblem) && Date.now() - lastProblem.atMs < 2000 && String(message).includes(lastProblem.message) &&
    Boolean(state.currentUser) && featureOn('meldungen') && typeof openFeedbackFromError === 'function';
  dom.toast.replaceChildren(document.createTextNode(message));
  dom.toast.classList.toggle('with-action', report);
  if (report) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = 'Melden';
    btn.addEventListener('click', () => {
      dom.toast.classList.remove('show');
      openFeedbackFromError();
    });
    dom.toast.append(btn);
    duration = Math.max(duration, 7000);
  }
  dom.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.remove('show'), duration);
}

// Everything that ends up in innerHTML goes through here
function esc(value) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, c => map[c]);
}

// The last error message of the server, for "Melden" (web/meldung.js). Code, text and time only.
let lastProblem = null;
// The last ten error codes with their time, for "Fehler melden" in the test app (web/meldung.js). No text.
const recentProblems = [];

const ERROR_MESSAGES = {
  UNAUTHENTICATED: 'Bitte melde dich mit deinem Einladungscode an.',
  UNLINKED_ACCOUNT: 'Dieser Zugang ist nicht aktiv. Bitte hol dir beim Admin einen neuen Einladungscode.',
  INVALID_INVITE: 'Dieser Code ist ungültig, abgelaufen oder wurde schon benutzt.',
  RATE_LIMITED: 'Zu viele falsche Codes. Bitte versuche es in einer Viertelstunde noch einmal.',
  FORBIDDEN: 'Dafür fehlt dir die Berechtigung.',
  SESSION_NOT_OPEN: 'Dieser Termin ist nicht mehr offen. Nichts wurde gespeichert.',
  SESSION_ALREADY_CLOSED: 'Dieser Termin ist bereits abgeschlossen. Nichts wurde gespeichert.',
  SESSION_NOT_FOUND: 'Dieser Termin wurde nicht gefunden.',
  PLAYER_NOT_FOUND: 'Dieser Spieler wurde nicht gefunden oder ist nicht aktiv.',
  INVALID_SESSION_DATA: 'Bitte prüfe Datum, Halle und Uhrzeiten. Das Ende muss nach dem Beginn liegen.',
  INVALID_TEMPLATE_DATA: 'Bitte prüfe Halle und Uhrzeiten. Der Wochentag eines Standardtermins lässt sich nicht ändern.',
  TEMPLATE_NOT_FOUND: 'Dieser Standardtermin wurde nicht gefunden.',
  INVALID_GUEST_DATA: 'Bitte gib einen gültigen Namen für den Gast an.',
  GUEST_ALREADY_ADDED: 'Dieser Gast ist für den Termin schon angemeldet.',
  GUEST_NOT_FOUND: 'Dieser Gast wurde nicht gefunden.',
  INVALID_CORRECTION_DATA: 'Bitte wähle einen Spieler und gib ganze Punkte ungleich 0 sowie eine Begründung an.',
  INVALID_CANCEL_DATA: 'Bitte gib einen Grund für die Absage an.',
  INVALID_INVITE_DATA: 'Bitte prüfe Spieler und Rolle.',
  IDENTITY_NOT_LINKED: 'Dieser Spieler hat keinen aktiven Zugang.',
  SELF_LOCKOUT: 'Deine eigene Rolle und deinen eigenen Zugang kannst du nicht ändern.',
  RECOVERY_REQUIRED: 'Der Abschluss ist unvollständig und wurde gestoppt. Punkte prüfen, bitte den Admin informieren.',
  ATTENDANCE_CONFLICT: 'Jemand anderes hat diesen Eintrag gerade geändert. Die Liste wurde neu geladen, bitte prüfen. Nichts wurde überschrieben.',
  ATTENDANCE_NOT_OPEN: 'Die Anwesenheit kann erst ab Beginn des Termins eingetragen werden.',
  INVALID_SESSION_VIEW: 'Diese Auswahl gibt es nicht.',
  INVALID_PUSH_SUBSCRIPTION: 'Dieses Gerät konnte nicht angemeldet werden.',
  INVALID_NOTIFICATION_SETTINGS: 'Diese Auswahl gibt es nicht.',
  INVALID_RANKING_DATA: 'Bitte prüfe den Jahrgang und die Rangliste.',
  BUSY: 'Gerade speichern sehr viele gleichzeitig. Bitte versuch es gleich noch einmal, nichts wurde gespeichert.',
  INVALID_PROFILE_DATA: 'Bitte prüfe Name und Geburtsdatum. Namen beginnen mit einem Buchstaben.',
  INVALID_PHOTO: 'Das Bild passt nicht. Bitte nimm ein JPEG, PNG oder WebP.',
  PHOTO_NOT_FOR_YOUTH: 'In der Jugend gibt es kein Foto. Wähle stattdessen dein Maskottchen.',
  ACHIEVEMENTS_HIDDEN: 'Diese Person zeigt ihre Erfolge nicht.',
  ACHIEVEMENTS_NOT_ACTIVE: 'Die Erfolge zählen ab dem Start der neuen Wertung.',
  INVALID_SHOW_ACHIEVEMENTS: 'Diese Auswahl gibt es nicht.',
  AVATAR_YOUTH_ONLY: 'Das Maskottchen gibt es nur in der Jugend.',
  INVALID_AVATAR: 'Dieses Maskottchen gibt es nicht. Bitte neu wählen.',
  INVALID_EMAIL: 'Bitte gib eine gültige E-Mail-Adresse ein, zum Beispiel name@beispiel.de.',
  PROFILE_NO_CHANGE: 'Du hast nichts geändert.',
  PROFILE_REQUEST_CLOSED: 'Diese Anfrage ist schon erledigt.',
  PROFILE_REQUEST_NOT_FOUND: 'Diese Anfrage gibt es nicht mehr.',
  ATTENDANCE_WINDOW_CLOSED: 'Die Frist für diesen Termin ist vorbei. Korrekturen macht ein Admin.',
  CORRECTION_REASON_REQUIRED: 'Bitte gib eine Begründung für die Korrektur an.',
  CLIENT_UPDATE_REQUIRED: 'Deine App ist nicht aktuell. Bitte lade die Seite neu. Nichts wurde gespeichert.',
  FEATURE_DISABLED: 'Die Anwesenheit ist gerade abgeschaltet. Nichts wurde gespeichert.',
  POINTS_ARE_DERIVED: 'Punkte dieser Saison ergeben sich aus der Anwesenheit. Bitte die Anwesenheit des Termins korrigieren.',
  SEASON_FINALIZED: 'Diese Saison ist archiviert und kann nicht mehr geändert werden.',
  SEASON_NOT_OVER: 'Diese Saison läuft noch oder ihre Korrekturfrist ist nicht vorbei.',
  LEGACY_TRIGGER_ACTIVE: 'Der alte Zeittrigger MainStart läuft noch. Bitte zuerst abschalten, sonst wächst der Endstand weiter.',
  OPEN_SESSIONS: 'In dieser Saison sind noch Termine offen.',
  NO_SOURCE_FOR_SEASON: 'Für diese Saison liegen keine Daten vor.',
  ALREADY_ARCHIVED: 'Diese Saison ist bereits archiviert.',
  TRAINER_SIGNUP_YOUTH_ONLY: 'Als Trainer zusagen geht nur bei Jugendterminen.',
  INVALID_KNOWLEDGE_DATA: 'Bitte Titel und Kategorie ausfüllen. Links müssen mit http:// oder https:// beginnen. Text höchstens 6000 Zeichen, höchstens 10 Links mit je 300 Zeichen.',
  KNOWLEDGE_NOT_FOUND: 'Dieser Artikel wurde nicht gefunden.',
  KNOWLEDGE_ARCHIVED: 'Dieser Artikel ist archiviert. Stelle ihn zuerst wieder her.',
  REGISTRATION_CONFLICT: 'Deine Zusage wurde inzwischen geändert, zum Beispiel auf einem anderen Gerät. Bitte prüfe den neuen Stand. Nichts wurde überschrieben.',
  KNOWLEDGE_CONFLICT: 'Jemand hat diesen Artikel inzwischen geändert.',
  ARCHIVE_VERIFY_FAILED: 'Die Kontrolle des Archivs ist fehlgeschlagen. Die Saison ist noch nicht abgeschlossen, bitte noch einmal archivieren.',
  ARCHIVE_CHANGED: 'Seit dem Prüfen haben sich Zahlen oder Zuordnungen geändert. Es wurde nichts archiviert. Bitte noch einmal „Prüfen“ und die neuen Zahlen ansehen.',
  UNMATCHED_PLAYERS: 'Punkte können nicht allen Mitgliedern zugeordnet werden.',
  INVALID_LEGACY_ROWS: 'In der Punkteliste stehen ungültige oder doppelte Zeilen.',
  INVALID_SCORING_RULES: 'Die Wertungsregeln im Sheet sind ungültig. Bitte den Admin informieren.',
  UPSTREAM_UNAVAILABLE: 'Der Server ist gerade nicht erreichbar.',
  READ_TIMEOUT: 'Die Abfrage dauert zu lange. Bitte öffne die Seite erneut.',
  NETWORK: 'Keine Verbindung zum Server.',
  FEATURE_OFF: 'Diese Funktion ist für dich noch nicht freigegeben.',
  NOT_IN_SHEET: 'Dieser Termin steht noch nicht in der Teilnehmerliste. Zusagen geht, sobald die neue Woche angelegt ist.',
  NOT_IN_SHEET_LIST: 'Du stehst nicht in der Teilnehmerliste im Sheet. Bitte beim Organisationsteam melden.',
  SHEET_WRITE_FAILED: 'Die Teilnehmerliste im Sheet hat sich gerade geändert. Nichts wurde gespeichert, bitte noch einmal tippen.',
  NO_GUEST_SLOT: 'In der Teilnehmerliste ist Platz für zwei Gäste, beide sind schon vergeben.',
  INVALID_FEATURE: 'Diesen Schalter gibt es nicht. Bitte die App neu laden.'
};

// When the answer to a save is lost, the save may have arrived anyway (outside review 21.11.2026, M1).
// So the message never claims that nothing was saved.
const UNCLEAR_WRITE_CODES = new Set(['NETWORK', 'UPSTREAM_UNAVAILABLE', 'BACKEND_ERROR']);
const UNCLEAR_WRITE_MESSAGE = 'Keine Antwort vom Server. Ob gespeichert wurde, ist unklar. Die Anzeige wird neu geladen, bitte dort nachsehen.';

function apiError(code, writing = false) {
  const unclear = writing && UNCLEAR_WRITE_CODES.has(code);
  const err = new Error(unclear ? UNCLEAR_WRITE_MESSAGE : (ERROR_MESSAGES[code] || `Unerwarteter Fehler (${code}). Nichts wurde gespeichert.`));
  err.code = code;
  err.unclear = unclear;
  lastProblem = { code, message: err.message, at: new Date().toISOString(), atMs: Date.now() };
  recentProblems.push({ code, at: lastProblem.at });
  if (recentProblems.length > 10) recentProblems.shift();
  return err;
}

// The on-screen keyboard lies over the page without making it smaller, so what is fixed at the bottom ends up behind
// it. After a wrong code and "Enter" there was nothing to see at all (emulator, 27.12.2026). Message and shuttle are
// told how much is covered, the distance itself is in styles.css. Measured at the message itself and not with
// innerHeight, which Safari and Chrome do not understand the same way.
function keepAboveKeyboard() {
  const view = window.visualViewport;
  if (!view) return;
  const place = () => {
    const pageBottom = dom.toast.getBoundingClientRect().bottom + parseFloat(getComputedStyle(dom.toast).bottom);
    const covered = Math.max(0, Math.round(pageBottom - view.offsetTop - view.height));
    for (const el of [dom.toast, loadingIndicator]) el.style.setProperty('--covered', `${covered}px`);
  };
  view.addEventListener('resize', place);
  view.addEventListener('scroll', place);
}

// Shown while waiting for the server. A short delay, so that a quick answer does not make it flicker.
// It never blocks the page, the buttons of an action are disabled by the action itself.
// Wish of the operator (09.11.2026): the shuttle only while saving, and only when it takes a moment. Reading
// never shows it, the page shows what it has or "Lade …" where it is empty. Except reads started by a button
// whose answer comes as a message, there one would otherwise not see that something happens.
const LOADING_DELAY_MS = 300;
const LOUD_READS = new Set(['getSystemHealth', 'exportBackup', 'previewMigration']);
const loadingIndicator = document.getElementById('loadingIndicator');
const loadingText = document.getElementById('loadingText');
const waiting = new Set();

function renderLoading() {
  const list = Array.from(waiting);
  const shown = list.filter(entry => entry.visible);
  loadingIndicator.hidden = shown.length === 0;
  if (shown.length > 0) loadingText.textContent = shown.some(entry => entry.signIn) ? 'Du wirst angemeldet …' : shown.some(entry => entry.saving) ? 'Wird gespeichert …' : 'Lädt …';
}

function startLoading(action) {
  const entry = { saving: !READ_ACTIONS.has(action), signIn: action === 'redeemInvite', visible: false };
  waiting.add(entry);
  const timer = setTimeout(() => {
    entry.visible = true;
    renderLoading();
  }, LOADING_DELAY_MS);
  return () => {
    clearTimeout(timer);
    waiting.delete(entry);
    renderLoading();
  };
}

// API Dispatcher (Mock vs Gateway). Only saving shows the shuttle, see LOUD_READS for the exceptions.
async function callApi(action, data = {}, options = {}) {
  const saving = !READ_ACTIONS.has(action);
  const shows = !options.quiet && (saving || LOUD_READS.has(action));
  const stopLoading = shows ? startLoading(action) : () => {};
  if (saving) appPerf.startSave();
  try {
    return await sendApi(action, data);
  } finally {
    if (saving) appPerf.endSave();
    stopLoading();
  }
}

// The last durations, to look at in the browser console with bmsTimings() (docs/KI-BEWERTUNG-LADEZEITEN.md).
// Only durations, view names and table sources, never row contents.
const timings = [];
function noteTiming(entry) {
  timings.push({ at: new Date().toISOString(), ...entry });
  if (timings.length > 100) timings.shift();
}
globalThis.bmsTimings = () => timings.slice();

// A read that is still on its way is not sent a second time: the second caller gets the same answer
// (docs/KI-BEWERTUNG-LADEZEITEN.md, proposal H). Only with the same data, the same device and no save in
// between: a read from before a save is never handed to somebody who asks after it.
const runningReads = new Map();

async function sendApi(action, data) {
  if (!READ_ACTIONS.has(action)) return sendApiOnce(action, data);
  const key = [action, JSON.stringify(data), writeGeneration, state.persona, state.deviceToken || ''].join('|');
  const running = runningReads.get(key);
  if (running) {
    const done = globalThis.appPerf?.join();
    try { return await running; } finally { done?.(); }
  }
  const request = sendApiOnce(action, data).finally(() => {
    if (runningReads.get(key) === request) runningReads.delete(key);
  });
  runningReads.set(key, request);
  return request;
}

async function sendApiOnce(action, data) {
  // Demo Mode: run local mock backend
  if (state.persona !== 'live') {
    // The demo notes its calls too, so that "Fehler melden" shows them like in the test app
    const started = Date.now();
    try {
      const result = await runMockApi(action, data);
      noteTiming({ action, ms: Date.now() - started, bytes: 0, failed: false, transport: 'demo' });
      return result;
    } catch (err) {
      noteTiming({ action, ms: Date.now() - started, bytes: 0, failed: true, code: err.code, transport: 'demo' });
      throw err;
    }
  }

  // Live Gateway Mode
  if (!state.deviceToken && action !== 'redeemInvite') {
    throw apiError('UNAUTHENTICATED');
  }

  const writing = !READ_ACTIONS.has(action);
  let result;
  // A save whose answer is lost may have changed data: older answers must not be trusted any more
  const unclear = code => {
    const err = apiError(code, writing);
    if (err.unclear) {
      markWritten();
      if (!result?.written) noteOwnWrite();
    }
    return err;
  };
  let response;
  const started = Date.now();
  const finish = appPerf.request();
  const owner = state.deviceToken;
  let bytes = 0;
  let failed = true;
  // Include body download. Never abort a write or automatically replay it.
  const controller = !writing && typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeout = controller && setTimeout(() => controller.abort(),
    ['exportBackup','previewMigration','getSystemHealth','previewTrainerClaim'].includes(action) ? 90000 : 15000);
  try {
    response = await fetch(cfg.gatewayUrl.replace(/\/$/, '') + '/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, data, deviceToken: state.deviceToken, own: writing ? undefined : ownWritesToSend() }),
      ...(controller ? { signal: controller.signal } : {}),
      cache: 'no-store'
    });
  } catch {
    if (controller) clearTimeout(timeout);
    finish(0, true);
    if (owner === state.deviceToken) noteTiming({ action, ms: Date.now() - started, bytes: 0, failed: true, code: controller?.signal.aborted ? 'READ_TIMEOUT' : 'NETWORK' });
    if (controller?.signal.aborted) throw apiError('READ_TIMEOUT');
    throw unclear('NETWORK');
  }

  try {
    const payload = await response.arrayBuffer();
    bytes = payload.byteLength;
    result = JSON.parse(new TextDecoder().decode(payload));
    failed = !response.ok || !result?.ok;
  } catch {
    if (controller?.signal.aborted) throw apiError('READ_TIMEOUT');
    throw unclear('BACKEND_ERROR');
  } finally {
    if (controller) clearTimeout(timeout);
    finish(bytes, failed);
    const info = result?.timing;
    const timing = { action, ms: Date.now() - started, bytes, failed,
      // Only the code of a refusal, never the answer itself
      code: failed ? String(result?.code || (result ? '' : 'BACKEND_ERROR')) : undefined,
      upstreamMs: info?.upstreamMs, scriptMs: info?.totalMs,
      transport: info?.transport, tables: info?.tables, steps: info?.steps };
    if (action === 'getTeamOverview' && info) {
      timing.view = ['days','plan','stats','pairs','manage','partners'].includes(data.view) ? data.view : 'full';
      timing.delta = !!result.data?.delta;
      timing.reusedParts = result.data?.parts?.filter(part => part === null).length || 0;
    }
    if (owner === state.deviceToken) noteTiming(timing);
  }
  if (owner !== state.deviceToken) throw apiError('UNAUTHENTICATED');
  if (!result || typeof result.ok !== 'boolean') throw unclear('BACKEND_ERROR');
  // Also with an error: a part of it may be saved
  if (result.written) noteOwnWrite(result.written);
  if (!response.ok || !result.ok) {
    // The key is useless now (blocked or replaced by a new device), ask for a code again
    if (result.code === 'UNAUTHENTICATED' || result.code === 'UNLINKED_ACCOUNT') {
      saveDeviceToken(null);
      showSignedOut(ERROR_MESSAGES[result.code]);
    }
    throw unclear(result.code || 'BACKEND_ERROR');
  }
  if (result.data && typeof result.data === 'object') {
    if (result.timing?.ageMs > 0) answerAges.set(result.data, result.timing.ageMs);
    if (result.written?.lateMinutes > 0) lateMinutes.set(result.data, result.written.lateMinutes);
  }
  if (result.deviceToken) saveDeviceToken(result.deviceToken);
  if (writing) markWritten(action);
  return result.data;
}

// When this device saved last, per area of the Worker's cache, as the Worker said it ("written"). It goes along with
// every read ("own"), so that no copy from before an own save comes back, even when the Worker could not throw it
// away (docs/WORKER-LESE-CACHE-KONZEPT.md). Only times. Kept over a restart, forgotten once no such copy can exist.
const OWN_WRITES_KEY = 'bms_own_writes';
const OWN_WRITES_MAX_AGE_MS = 65 * 60000;
let ownWritesHere = null;

function ownWrites() {
  let marks = ownWritesHere;
  try { marks = JSON.parse(localStorage.getItem(OWN_WRITES_KEY)) || marks; } catch {}
  return marks && marks.since && Math.abs(Date.now() - marks.at) < OWN_WRITES_MAX_AGE_MS ? marks : null;
}

// Without "written" the answer got lost: any area may have changed
function noteOwnWrite(written) {
  const marks = ownWrites() || { since: {} };
  marks.at = Date.now();
  if (written) written.areas.forEach(area => { marks.since[area] = Math.max(marks.since[area] || 0, written.at); });
  else marks.lostAt = marks.at;
  ownWritesHere = marks;
  try { localStorage.setItem(OWN_WRITES_KEY, JSON.stringify(marks)); } catch {}
}

function ownWritesToSend() {
  const marks = ownWrites();
  if (!marks) return undefined;
  return { since: marks.since, lostMs: marks.lostAt ? Date.now() - marks.lostAt : undefined };
}

function forgetOwnWrites() {
  ownWritesHere = null;
  try { localStorage.removeItem(OWN_WRITES_KEY); } catch {}
}

// Answers to a save that others may not see at once, with the minutes it can take
const lateMinutes = new WeakMap();
// For whoever removes or hides something: said only when it is so
function lateNote(saved) {
  const minutes = lateMinutes.get(saved);
  return minutes ? ` Bei anderen kann es noch bis zu ${minutes} Minuten zu sehen sein.` : '';
}

// The last answer of a read is shown at once and replaced as soon as the server has answered. Anything
// that changes data invalidates dependent reads. Attendance and
// rosters are never cached, their version numbers have to be current. Only what a member sees about
// themselves survives a reload on the device; lists of other people stay in memory.
const STORED_READS = new Set(['whoami', 'listSessions', 'listTemplates', 'getPreferences', 'getProgress']);
const MEMORY_READS = new Set(['getRankings', 'getLeaderboard', 'getSessionDetail', 'getSessionPage', 'getPhotos']);
const READ_ACTIONS = new Set([...STORED_READS, ...MEMORY_READS, 'listGuests', 'listTeams', 'listTeamCandidates', 'getAttendance', 'getSessionRoster', 'getSeasonArchive',
  'getProfile', 'listProfileRequests', 'listInactiveMembers', 'getNotificationSettings', 'getCloseStatus', 'listPlayerLinks', 'listRankingMembers', 'getAttendanceAudit', 'getSystemHealth', 'exportBackup', 'previewMigration', 'listKnowledgeArticles', 'getKnowledgeHistory', 'getTrainerSignups', 'getTeamOverview', 'listFeatures', 'getPlayerAchievements']);
// v2 since 3.14: older copies may hold other people's rings (Pruefbericht 3.12, P0.2) and are dropped
const READ_CACHE_KEY = 'bms_read_cache_v2';
const OLD_READ_CACHE_KEYS = ['bms_read_cache'];
const READ_CACHE_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const readCache = new Map();
const latestRead = new Map();
// Age of an answer the Worker handed out as its old state (STALE), so that it is not shown as of now
const answerAges = new WeakMap();
const answerTime = data => Date.now() - ((data && typeof data === 'object' && answerAges.get(data)) || 0);
let pendingRefreshes = 0;
// Counts saves. A read that started before a save may carry the state from before it.
let writeGeneration = 0;

// Only explicitly reviewed operations may preserve unrelated cache entries.
// Unknown writes, identity/role changes and unclear outcomes always clear everything.
const trainingReads = ['listSessions', 'getSessionDetail', 'getSessionPage'];
const scoringReads = [...trainingReads, 'getRankings', 'getProgress', 'getLeaderboard', 'getPlayerAchievements'];
const invalidations = new Map([
  ['saveKnowledgeArticle', []], ['archiveKnowledgeArticle', []],
  ['setRegistration', trainingReads],
  ['setPreferences', [...trainingReads, 'getPreferences']],
  ['setAttendance', scoringReads], ['setAttendanceBulk', scoringReads],
  ['submitAchievementClaim', scoringReads], ['decideAchievementClaim', scoringReads],
  ['setPhoto', ['getPhotos']], ['setAvatar', ['getPhotos']],
  ...['setNotificationSettings','savePushSubscription','removePushSubscription',
    'sendFeedback','setFeedbackStatus',
    'setMatchAvailability','saveLineup','publishLineup','savePartnerRating',
    'saveTrainerActivity','deleteTrainerActivity','setTrainerSignature'].map(action => [action, []])
]);
function markWritten(action) {
  const affected = invalidations.get(action);
  const old = writeGeneration++;
  if (!affected) {
    clearReadCache();
    return;
  }
  if (!affected.includes('listSessions') && state.sessionsGeneration === old) {
    state.sessionsGeneration = writeGeneration;
  }
  if (!affected.length) return;
  for (const key of readCache.keys()) {
    if (affected.includes(key.split('{', 1)[0])) readCache.delete(key);
  }
  // Drop the persisted copy first, even if rewriting storage fails.
  try { localStorage.removeItem(READ_CACHE_KEY); } catch {}
  storeReads();
}

function loadStoredReads() {
  try { OLD_READ_CACHE_KEYS.forEach(k => localStorage.removeItem(k)); } catch {}
  try {
    const stored = JSON.parse(localStorage.getItem(READ_CACHE_KEY) || '{}');
    Object.entries(stored).forEach(([key, entry]) => {
      if (Date.now() - entry.at < READ_CACHE_MAX_AGE_MS) readCache.set(key, entry);
    });
  } catch {
    readCache.clear();
  }
}

function storeReads() {
  try {
    const stored = {};
    readCache.forEach((entry, key) => {
      if (entry.stored) stored[key] = key.startsWith('listSessions{') ? { ...entry, data: withoutOthersRings(entry.data) } : entry;
    });
    localStorage.setItem(READ_CACHE_KEY, JSON.stringify(stored));
  } catch {
    // Without storage the app just loads as before
  }
}

// Other people's rings stay in memory only: on the device a hidden ring must not outlive a restart
function withoutOthersRings(sessions) {
  if (!Array.isArray(sessions)) return sessions;
  const own = state.currentUser && state.currentUser.playerId;
  return sessions.map(s => !s || !Array.isArray(s.signups) ? s : {
    ...s,
    signups: s.signups.map(p => {
      if (!p || !p.achv || p.playerId === own) return p;
      const { achv, ...rest } = p;
      return rest;
    })
  });
}

function clearReadCache() {
  readCache.clear();
  try {
    localStorage.removeItem(READ_CACHE_KEY);
  } catch {
    // Nothing stored then
  }
}

function setRefreshing(change) {
  pendingRefreshes += change;
  dom.syncHint.hidden = pendingRefreshes === 0;
}

/**
 * apply(data, isOldAnswer, isCurrent) draws a page. isCurrent: no save happened since the request started. With a stored answer it runs at once, and again when the server
 * has something else to say. options.always: also when nothing changed, options.slot: only the newest
 * request of this slot may draw, so a slow older answer cannot replace a newer page.
 * options.verified(): the latest live response arrived, even when unchanged. Never called on a cache hit alone.
 * options.keep(data): the part of an answer that may be kept in the cache, the rest always comes fresh.
 * options.freshness({ at, stale }) is told how old the shown data is; then a failed refresh stays visible
 * there instead of a short message.
 */
async function cachedRead(action, data, apply, options = {}) {
  const tell = options.freshness || (() => {});
  if (state.persona !== 'live') {
    const answer = await callApi(action, data);
    await apply(answer, false, true);
    tell({ at: Date.now(), stale: false });
    return answer;
  }
  // Ranking snapshots are bound to actor, role and group.
  const scope = () => options.scoped ? JSON.stringify([state.currentUser?.playerId,state.currentUser?.role,state.currentUser?.rankingGroup]) : '';
  const ownerScope = scope();
  const key = action + JSON.stringify(data) + ownerScope;
  const slot = options.slot || action;
  const ticket = {};
  const identity = state.deviceToken;
  latestRead.set(slot, ticket);
  const candidate = options.privateView ? null : readCache.get(key);
  const hit = candidate && (!options.scoped || Date.now() - candidate.at < 300000) ? candidate : null;
  if (hit) {
    globalThis.appPerf?.hit();
    Promise.resolve(apply(hit.data, true, true)).catch(err => console.warn(err));
    tell({ at: hit.at, stale: false });
    if (options.reuseMs && Date.now() - hit.at < options.reuseMs && Date.now() >= hit.at) return hit.data;
  }

  setRefreshing(1);
  const generation = writeGeneration;
  try {
    const fresh = await callApi(action, data, { quiet: Boolean(hit) });
    // A save in between: this answer may be from before it, so it is not kept (outside review, M1)
    const current = generation === writeGeneration;
    if (ownerScope !== scope() || identity !== state.deviceToken || state.persona !== 'live' || latestRead.get(slot) !== ticket) return;
    // Started before a save: retry at most twice. Never render an obsolete response.
    if (!current && latestRead.get(slot) === ticket && (options.retries || 0) < 2) {
      return cachedRead(action, data, apply, Object.assign({}, options, { retries: (options.retries || 0) + 1 }));
    }
    if (!current) return;
    if (!options.privateView) {
      const entry = { data: options.keep ? options.keep(fresh) : fresh, at: answerTime(fresh), stored: STORED_READS.has(action) };
      readCache.set(key, entry);
      const alias = options.alias?.(fresh);
      if (alias) readCache.set(action + JSON.stringify(alias) + ownerScope, entry);
      if (entry.stored) storeReads();
    }
    const changed = !hit || JSON.stringify(hit.data) !== JSON.stringify(fresh);
    if (latestRead.get(slot) === ticket && (changed || options.always)) await apply(fresh, false, current);
    if (identity !== state.deviceToken || generation !== writeGeneration) return;
    if (latestRead.get(slot) === ticket && current) options.verified?.();
    if (latestRead.get(slot) === ticket) tell({ at: answerTime(fresh), stale: false });
    return fresh;
  } catch (err) {
    if (ownerScope !== scope() || identity !== state.deviceToken || latestRead.get(slot) !== ticket) return;
    if (generation !== writeGeneration) return;
    // A refusal is final: the old answer goes, it is never shown as "the last state"
    if (['FEATURE_OFF','FORBIDDEN','ACHIEVEMENTS_HIDDEN'].includes(err.code)) {
      for (const k of readCache.keys()) if (k.startsWith(action + '{')) readCache.delete(k);
      storeReads();
      throw err;
    }
    if (!hit || err.code === 'UNAUTHENTICATED' || err.code === 'UNLINKED_ACCOUNT') throw err;
    if (options.freshness) tell({ at: hit.at, stale: true });
    else showToast('Konnte nicht aktualisieren, du siehst den letzten Stand.', 6000);
    return hit.data;
  } finally {
    setRefreshing(-1);
  }
}

// "Stand: 16:02 Uhr", with the day when it is not today. Stale: stays until a refresh works.
function dataStateText(at, stale) {
  const date = new Date(at);
  const time = date.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  const today = date.toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' }) === berlinToday();
  const day = today ? '' : `${date.toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit' })}, `;
  const stand = `Stand: ${day}${time} Uhr`;
  return stale ? `Nicht aktualisiert. ${stand}. Zusagen und Schlüssel können inzwischen abweichen.` : stand;
}

function renderDataState(element, info) {
  if (!element || !info) return;
  element.textContent = dataStateText(info.at, info.stale);
  element.classList.toggle('data-stale', Boolean(info.stale));
}

loadStoredReads();

// Sample data for the demo: everything relative to today, so that the new functions can always be shown
const DEMO_RULES = { ...BMS_SCORING_DEFAULT_RULES, attendanceFrom: '2000-01-01', validFrom: '2000-01-01' };
const demoRules = [DEMO_RULES];
// Like live: sign-ups count, until 09:00 on the morning after the training (DECISIONS 28)
const DEMO_ATTENDANCE_MODE = 'SIGNUP';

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

function berlinToday() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' });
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
  if (DEMO_ATTENDANCE_MODE === 'SIGNUP') {
    const cutoff = demoSignupCutoff(session);
    return { state: Date.now() < cutoff.getTime() ? 'NOT_YET' : 'LOCKED', deadline: cutoff.toISOString(), opensAt: cutoff.toISOString() };
  }
  const start = new Date(`${session.dateLocal}T${session.startLocal}:00`);
  const end = new Date(`${session.dateLocal}T${session.endLocal}:00`);
  const deadline = new Date(end.getTime() + DEMO_RULES.editWindowHours * 3600000);
  const now = new Date();
  const windowState = now < start ? 'NOT_YET' : now > deadline ? 'LOCKED' : 'OPEN';
  return { state: windowState, deadline: deadline.toISOString(), opensAt: start.toISOString() };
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
    records: scoringRecords_(events, user.playerId, offered, DEMO_RULES, today),
    goal: scoringMonthlyGoal_(events, user.playerId, yearMonth, offered, '', DEMO_RULES)
  };
}

function demoSignupUntil(session) {
  return DEMO_ATTENDANCE_MODE === 'SIGNUP' && session.status !== 'CANCELED' ? demoSignupCutoff(session).toISOString() : '';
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
    mode: DEMO_ATTENDANCE_MODE,
    sessionId: session.sessionId,
    windowState: window.state,
    opensAt: window.opensAt,
    deadline: window.deadline,
    canEdit: window.state === 'OPEN',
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
  if (window.state === 'LOCKED') {
    if (user.role !== 'ADMIN') throw apiError('ATTENDANCE_WINDOW_CLOSED');
    if (!reason) throw apiError('CORRECTION_REASON_REQUIRED');
  }
  const current = session.attendance[data.playerId] || 'UNKNOWN';
  const meta = session.attendanceMeta[data.playerId] || { version: 0 };
  if (current === data.state) return { sessionId: session.sessionId, playerId: data.playerId, state: current, version: meta.version, unchanged: true };
  if (meta.version !== data.expectedVersion) throw apiError('ATTENDANCE_CONFLICT');
  const version = meta.version + 1;
  const at = new Date().toISOString();
  session.audit.push({ playerId: data.playerId, actorId: user.playerId, oldState: current, newState: data.state, reason: window.state === 'LOCKED' ? reason : '', createdAt: at });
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
  [['p-orga', '#2f6f4f'], ['p-clara', '#7a4fb0'], ['p-fiona', '#b85c1e'], ['p-hanna', '#1f5f8f'], ['p-admin', '#8a6d1d']].forEach(([playerId, color]) => {
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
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
  // The start asks before the files after this one have run. Without them the answer would miss the team.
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

    case 'syncTeilnehmerliste':
      return { status: 'OFF' };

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
      if (DEMO_ATTENDANCE_MODE === 'SIGNUP' && Date.now() >= demoSignupCutoff(session).getTime()) throw apiError('SESSION_NOT_OPEN');

      const current = session.registrations[user.playerId];
      const newState = data.state;
      const version = session.regVersions?.[user.playerId] || (current ? 1 : 0);
      if (data.expectedVersion !== undefined && current !== newState && data.expectedVersion !== version) throw apiError('REGISTRATION_CONFLICT');
      if (current !== newState) session.regVersions = { ...session.regVersions, [user.playerId]: version + 1 };

      if (newState === 'CONFIRMED' && current !== 'CONFIRMED') {
        session.confirmedCount++;
      } else if (newState === 'DECLINED' && current === 'CONFIRMED') {
        session.confirmedCount = Math.max(0, session.confirmedCount - 1);
      }

      session.registrations[user.playerId] = newState;
      // A new sign-up comes last, so it shows furthest left
      session.signupOrder = (session.signupOrder || []).filter(id => id !== user.playerId).concat(newState === 'CONFIRMED' ? [user.playerId] : []);
      return { sessionId: session.sessionId, playerId: user.playerId, state: newState, version: session.regVersions?.[user.playerId] || 1, session: demoWeekSession(session, user) };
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
        attendanceState: session.attendance[u.playerId] || 'UNKNOWN'
      }));
      const otherPlayers = users.filter(u => !isListed(u)).map(u => ({
        playerId: u.playerId,
        firstName: u.firstName,
        lastName: u.lastName
      }));
      return { session: { ...session, sharedAttendance: true, attendanceMode: DEMO_ATTENDANCE_MODE }, roster, otherPlayers };
    }

    case 'closeSession': {
      const session = mockDb.sessions.find(s => s.sessionId === data.sessionId);
      if (!session) throw apiError('SESSION_NOT_FOUND');
      // „Zusage zählt“: closing turns the confirmed sign-ups into attendance (DECISIONS 28)
      const awardedCount = DEMO_ATTENDANCE_MODE === 'SIGNUP' ? demoAttendanceFromSignups(session, user.playerId, new Date().toISOString()) : 0;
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

// Navigation & Tab Switching
// Navigation 2.0 (DECISIONS 34): pages without a tab of their own mark the tab they belong to
const NAV_HOME = { preferences: 'sessions', leaderboard: 'profile', knowledge: 'admin', player: 'profile' };

function switchTab(tabName) {
  globalThis.appPerf?.begin(tabName);
  state.activeTab = tabName;
  const home = NAV_HOME[tabName] || tabName;
  dom.navTabs.forEach(tab => {
    tab.classList.toggle('active', tab.dataset.tab === home);
    if (tab.dataset.tab === home) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  // Ich has no tab below, there the picture in the header is marked (DECISIONS 50)
  if (home === 'settings') dom.settingsBtn.setAttribute('aria-current', 'page');
  else dom.settingsBtn.removeAttribute('aria-current');
  document.querySelectorAll('[data-erfolge]').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.erfolge === tabName)));
  dom.tabContents.forEach(content => {
    content.classList.toggle('active', content.id === `tab-${tabName}`);
  });

  // The start from the device shows the menu before the files after this one have run (team, News, claims). A tap
  // in that moment gets its page as soon as they are there, not an empty one (test environment, 25.12.2026).
  if (document.readyState === 'loading' && tabName !== 'sessions') {
    document.addEventListener('DOMContentLoaded', () => {
      if (state.activeTab === tabName) switchTab(tabName);
    }, { once: true });
    return;
  }
  if (!state.currentUser) return;
  if (tabName === 'sessions') loadSessions(true);
  if (tabName === 'preferences') loadPreferences();
  if (tabName === 'leaderboard') {
    // Opening the page starts with the Monatscup, unless a place asked for its own list
    state.rankingBoard = state.nextRankingBoard || 'MONTHLY';
    state.nextRankingBoard = null;
    showKnownRankings();
    loadLeaderboard();
  }
  if (tabName === 'profile') loadProfile();
  if (tabName === 'admin') loadOrgaTab();
  if (tabName === 'knowledge') loadKnowledge();
  if (tabName === 'team') showTeamView();
  if (tabName === 'news' && typeof loadNews === 'function') loadNews();
  if (tabName === 'settings') openSettings();
  if (tabName === 'player' && typeof loadPlayerPage === 'function') loadPlayerPage();
}

// Sub pages get a history entry, so that the back button of the phone stays inside the app
function navSnapshot() {
  return { tab: state.activeTab, orgaView: state.orgaView, sessionId: state.detailSessionId, playerId: state.playerPageId, teamPage: typeof team !== 'undefined' ? team.page : null,
    knowledgePage: state.activeTab === 'knowledge' ? state.knowledgePage || null : null,
    // Sub pages of the claims (sign, review, a document) get their own history entry (Navigation 2.0, Phase 5)
    claimPage: typeof claim !== 'undefined' ? claim.page : null };
}

function navigate(change) {
  history.replaceState(navSnapshot(), '');
  change();
  history.pushState(navSnapshot(), '');
  window.scrollTo(0, 0);
  focusPage();
}

// After a change of page the keyboard and screen readers start at its top (outside review, M4)
function focusPage() {
  const page = document.querySelector('.tab-content.active');
  if (!page) return;
  const target = state.detailSessionId && state.activeTab === 'sessions'
    ? dom.detailHead
    : [...page.querySelectorAll('h1, h2, h3, .orga-back')].find(el => el.checkVisibility ? el.checkVisibility() : el.offsetParent !== null);
  if (!target) return;
  if (!target.hasAttribute('tabindex') && !/^(BUTTON|A)$/.test(target.tagName)) target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
}

const leave = { asking: false, agreed: false };
window.addEventListener('popstate', event => {
  const target = event.state || { tab: 'sessions', orgaView: 'menu', sessionId: null };
  // Back button of the phone on the settings page with unsent data: stay when the member says so
  const leavesTeamPage = state.activeTab === 'team' && typeof team !== 'undefined' && team.page !== (target.teamPage || null);
  // Within Orga (a reason for a rejection) and from one person's page to another's (an entry) too (Pruefbericht 3.12, P1.9)
  const leavesOrgaView = state.activeTab === 'admin' && (target.orgaView || 'menu') !== state.orgaView;
  const leavesPlayer = state.activeTab === 'player' && (target.playerId || null) !== state.playerPageId;
  // From the form of an article back to the article or the list
  const inKnowledge = state.activeTab === 'knowledge' && target.tab === 'knowledge';
  const leaves = target.tab !== state.activeTab || leavesTeamPage || leavesOrgaView || leavesPlayer || (inKnowledge && knowledge.editing);
  // The question cannot hold up the browser: stay on the page, ask there, and go back again after a yes
  if (leaves && !leave.agreed && (teamIsSaving() || unsavedWork())) {
    history.pushState(navSnapshot(), '');
    if (leave.asking) return;
    leave.asking = true;
    mayLeaveSettings().then(yes => {
      leave.asking = false;
      if (!yes) return;
      leave.agreed = true;
      history.back();
    });
    return;
  }
  leave.agreed = false;
  if (leaves) dropLeftDrafts();
  const otherKnowledgePage = inKnowledge && (target.knowledgePage || null) !== (state.knowledgePage || null);
  state.knowledgePage = target.knowledgePage || null;
  const leavesSessionPage = state.detailSessionId && !target.sessionId;
  const sameTab = target.tab === state.activeTab;
  const otherPlayer = target.tab === 'player' && (target.playerId || null) !== state.playerPageId;
  state.playerPageId = target.playerId || null;
  if (!sameTab || otherPlayer) switchTab(target.tab);
  showOrgaView(target.orgaView || 'menu');
  showSessionPage(target.sessionId || null);
  if (otherKnowledgePage) showKnowledgePage();
  // Mannschaft: zurück vom Spieltag zur Übersicht
  if (typeof team !== 'undefined' && team.page !== (target.teamPage || null)) {
    team.page = target.teamPage || null;
    team.draft = null;
    if (state.activeTab === 'team') showTeamView();
  }
  // Abrechnung: back from a document to the list, from signing to the quarter
  const inClaims = state.orgaView === 'claims' || state.orgaView === 'claimReview';
  if (inClaims && typeof claim !== 'undefined' && (target.claimPage || null) !== claim.page) {
    claimOpenPage(target.claimPage || (state.orgaView === 'claimReview' ? 'review' : null));
  }
  // Changes made on the session page have to show up in the list
  if (leavesSessionPage && sameTab && state.currentUser) loadSessions(true);
});

dom.navTabs.forEach(tab => {
  tab.addEventListener('click', async () => {
    if (!(await mayLeaveSettings())) return;
    showOrgaView('menu');
    showSessionPage(null);
    if (typeof team !== 'undefined') { team.page = null; team.draft = null; }
    switchTab(tab.dataset.tab);
    history.replaceState(navSnapshot(), '');
    window.scrollTo(0, 0);
    focusPage();
  });
});

// board: open this ranking list instead of the Monatscup, e.g. from a place on Mein Fortschritt
function openLeaderboard(board) {
  state.nextRankingBoard = typeof board === 'string' ? board : null;
  navigate(() => switchTab('leaderboard'));
}

// Cards that lead to the home of a function, e.g. Automatische Zusagen from Training and from Ich
document.querySelectorAll('[data-open-tab]').forEach(btn => {
  btn.addEventListener('click', async () => {
    if (!(await mayLeaveSettings())) return;
    navigate(() => {
      showOrgaView('menu');
      if (btn.id==='teamStartPreview' && typeof team!=='undefined') {
        team.page=null;
        team.section='days';
        team.draft=null;
      }
      switchTab(btn.dataset.openTab);
    });
  });
});

// Erfolge: progress and rankings are two views of one page, switching needs no history entry
document.querySelectorAll('[data-erfolge]').forEach(btn => {
  btn.addEventListener('click', () => {
    if (state.activeTab === btn.dataset.erfolge) return;
    switchTab(btn.dataset.erfolge);
    history.replaceState(navSnapshot(), '');
    focusPage();
  });
});

// The page of a person with their achievements, from a ring on the card or from Erfolge
function openPlayerPage(playerId) {
  if (!playerId) return;
  // The own ring leads to the own page of achievements, the page of a person is for the others
  if (playerId === state.currentUser?.playerId) {
    navigate(() => switchTab('profile'));
    return;
  }
  navigate(() => {
    state.playerPageId = playerId;
    switchTab('player');
  });
}

function openSession(sessionId) {
  navigate(() => {
    if (state.activeTab !== 'sessions') switchTab('sessions');
    showSessionPage(sessionId);
  });
}

// --- From a message to its place (Umsetzungsplan 6.1) ---
// A message names one of these places and never an address. Whoever may not go there, or a name nobody knows, gets the
// start page. The server checks every action itself anyway.
const isAdminHere = () => state.currentUser?.role === 'ADMIN';
const MESSAGE_ORGA = { achvClaims: () => isAdminHere() && featureOn('erfolge'), feedbackInbox: isAdminHere, health: isAdminHere, profiles: isAdminHere };
const MESSAGE_PAGES = {
  leaderboard: { may: () => true, open: () => switchTab('leaderboard') },
  profile: { may: () => true, open: () => switchTab('profile') },
  claims: { may: () => canManageSessions() && featureOn('trainerAbrechnung'), open: () => switchTab('settings'), then: '#meClaimsCard' }
};

function messagePlace(text) {
  const [, kind, id, extra] = /^([a-z]+):([A-Za-z0-9_-]{1,80})(?::([A-Za-z0-9_-]{1,80}))?$/.exec(String(text)) || [];
  const own = (list, name) => (Object.hasOwn(list, name) ? list[name] : null);
  if (kind === 'matchday') return { may: () => featureOn('mannschaft') && state.currentUser?.inTeam !== false && typeof showMatchdayOf === 'function', open: () => showMatchdayOf(id, extra) };
  if (extra) return null;
  if (kind === 'session') return { open: () => { if (state.activeTab !== 'sessions') switchTab('sessions'); showSessionPage(id); }, may: () => true };
  if (kind === 'orga' && own(MESSAGE_ORGA, id)) return { may: MESSAGE_ORGA[id], open: () => switchTab('admin'), then: `#orga-menu [data-orga-view="${id}"]` };
  return kind === 'page' ? own(MESSAGE_PAGES, id) : null;
}

async function openFromMessage(text) {
  // Not signed in yet, or the files after this one have not run: initUser and DOMContentLoaded come back for it
  if (!state.currentUser || document.readyState === 'loading') {
    state.messageTarget = text;
    return;
  }
  state.messageTarget = null;
  const place = messagePlace(text);
  if (place && text === `session:${state.detailSessionId}` && state.activeTab === 'sessions') return loadSessionPage(state.detailSessionId);
  // An open question comes first, its page stays
  if (document.querySelector('dialog[open]') || !(await mayLeaveSettings())) return;
  const allowed = place && place.may();
  if (!allowed && state.activeTab === 'sessions' && !state.detailSessionId) return;
  navigate(() => {
    showOrgaView('menu');
    showSessionPage(null);
    if (typeof team !== 'undefined') { team.page = null; team.draft = null; }
    if (allowed) place.open();
    else switchTab('sessions');
  });
  if (allowed && place.then) document.querySelector(place.then)?.click();
}

function openWaitingMessage() {
  if (state.messageTarget) openFromMessage(state.messageTarget);
}
document.addEventListener('DOMContentLoaded', openWaitingMessage);

// The app was closed: sw.js opens it with #open=…. Taken out of the address at once, a reload stays where it is.
function takeMessageFromAddress() {
  const found = /^#open=(.+)$/.exec(location.hash);
  if (!found) return;
  history.replaceState(history.state, '', location.pathname + location.search);
  openFromMessage(found[1]);
}
window.addEventListener('hashchange', takeMessageFromAddress);
// The app was open: sw.js brings it to the front and names the place
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener?.('message', event => {
    if (event.data?.type === 'bms-open') openFromMessage(event.data.open);
  });
}

function showSessionPage(sessionId) {
  if (state.activeTab === 'sessions' && (sessionId || state.detailSessionId)) {
    globalThis.appPerf?.begin(sessionId ? 'detail' : 'sessions');
  }
  state.detailSessionId = sessionId;
  dom.trainingList.hidden = Boolean(sessionId);
  dom.trainingDetail.hidden = !sessionId;
  if (!sessionId) return;
  dom.detailCard.className = 'wk-card wk-big detail-own';
  dom.detailHead.textContent = 'Lade …';
  // How old the data is belongs to this page, not to the one opened before
  dom.detailDataState.textContent = '';
  dom.detailDataState.classList.remove('data-stale');
  dom.detailRegBtn.hidden = true;
  dom.detailMyState.textContent = '';
  dom.detailMyNote.hidden = true;
  dom.detailTrainerSection.hidden = true;
  dom.detailPeople.hidden = true;
  dom.orgaSessionTools.hidden = true;
  dom.guestName.value = '';
  openGuestBox(false);
  [dom.walkInBox, dom.sessionEditBox, dom.closeBox, dom.cancelSessionBox].forEach(box => { box.open = false; });
  resetAttendanceBox();
  state.detailPage = null;
  state.rosterShown = null;
  state.detailOpenedAt = Date.now();
  state.detailFirstDraw = null;
  const preview = sessionPreview(sessionId);
  if (preview) {
    drawSessionPage(preview);
    state.detailShownAt = state.sessionsInfo ? state.sessionsInfo.at : Date.now();
    renderDataState(dom.detailDataState, state.sessionsInfo);
    noteFirstDraw(sessionId, 'Terminliste');
  }
  loadSessionPage(sessionId);
}

// The list of sessions already holds most of a session page: date, hall, key, my sign-up and who signed up.
// The page shows that at once and the full answer replaces it (outside review 05.12.2026, proposal A).
// Only a list from after the last own save may do that, otherwise it could hide that save (invariant 10).
// Guest names and attendance are not in the list: they show as "loading", never as empty.
function sessionPreview(sessionId) {
  if (state.sessionsGeneration !== writeGeneration || !Array.isArray(state.sessions)) return null;
  // With a stored full answer cachedRead draws that one at once
  if (readCache.has('getSessionPage' + JSON.stringify({ sessionId }))) return null;
  const session = state.sessions.find(s => s.sessionId === sessionId);
  if (!session || !Array.isArray(session.signups)) return null;
  return {
    session,
    myRegistration: session.myRegistration,
    myRegistrationVersion: session.myRegistrationVersion,
    participants: session.signups.map(s => s.name).filter(Boolean).sort((a, b) => a.localeCompare(b)),
    guests: null,
    guestCount: session.guestCount || 0
  };
}

// How long it took from the tap to the first picture of the page, and where it came from
function noteFirstDraw(sessionId, source) {
  if (state.detailSessionId !== sessionId || state.detailFirstDraw) return;
  state.detailFirstDraw = source;
  noteTiming({ action: 'Termin angezeigt', source, ms: Date.now() - state.detailOpenedAt });
}

const HALLS_URL = 'https://www.wietmarschen.de/tourismus-freizeit/sport-und-freizeitanlagen/sporthallen-und-sportplaetze/';

// The name of a training group, for instance Basis (DECISIONS 23). Empty when the session has none.
function groupLabel(item) {
  return item && item.groupName ? esc(item.groupName) : '';
}

// A line symbol from the sprite in index.html, decorative, the text next to it carries the meaning
function ico(name, cls = '') {
  return `<svg class="i${cls ? ' ' + cls : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

function hallChipHtml(venue) {
  const hallClasses = { PARK: 'hall-park', MZH: 'hall-mzh' };
  if (!hallClasses[venue]) return `<span class="hall-chip hall-other">${ico('pin')} ${esc(venue)}</span>`;
  return `<a class="hall-chip ${hallClasses[venue]}" href="${HALLS_URL}" target="_blank" rel="noopener noreferrer" aria-label="Halle ${esc(venue)}: Sporthallen der Gemeinde, öffnet in neuem Tab">${ico('pin')} ${esc(venue)} ${ico('ext')}</a>`;
}

// Only a forecast from the confirmations. No state from the backend means nothing to show, for instance a canceled session.
function trainerChipHtml(session) {
  if (session.trainerNames && session.trainerNames.length > 0) return `<span class="trainer-chip trainer-yes">${ico('whistle')} ${esc(session.trainerNames.join(', '))}</span>`;
  if (session.needsTrainer === true) return `<span class="trainer-chip trainer-no">${ico('whistle')} Noch kein Trainer</span>`;
  return '';
}

// Group and trainer of a session in words, the same on the big card of the week and on the page
function sessionWhere(session) {
  return [
    session.audience === 'YOUTH' ? 'Jugend' : '',
    groupLabel(session),
    session.trainerName ? `Trainer: ${esc(session.trainerName)}` : ''
  ].filter(Boolean);
}

const canManageSessions = () => state.currentUser?.role === 'ORGANIZER' || state.currentUser?.role === 'ADMIN';

// Like the big card of the week, with the whole date and the end of the training
function sessionHeadHtml(session) {
  const key = keyIconHtml(session);
  const where = sessionWhere(session);
  // Who leads: for trainers at an open youth session the part "Training leiten" says it right below.
  // Afterwards it matters for the billing, so trainers and admins also see that nobody was entered.
  const nobody = Array.isArray(session.trainerNames) && session.trainerNames.length === 0 && canManageSessions() && session.status !== 'CANCELED';
  const trainer = leadsYouth(session) ? ''
    : trainerChipHtml(session) || (nobody ? `<span class="trainer-chip trainer-yes">${ico('whistle')} Kein Trainer eingetragen</span>` : '');
  return `
    ${key ? `<div class="wk-corner">${key}</div>` : ''}
    <h2><span class="wk-tag">${esc(formatDate(session.dateLocal))}${attendanceSettled(session) ? '&nbsp;· abgeschlossen' : ''}</span>
      <span class="wk-when${session.status === 'CANCELED' ? ' wk-struck' : ''}">${esc(session.startLocal)}–${esc(session.endLocal)} Uhr</span></h2>
    <div class="wk-where">${hallChipHtml(session.venue)}${where.length ? `<span>${where.join('&nbsp;· ')}</span>` : ''}</div>
    ${trainer ? `<div class="wk-trainer">${trainer}</div>` : ''}
  `;
}

async function loadSessionPage(sessionId) {
  const freshness = info => {
    if (state.detailSessionId === sessionId) renderDataState(dom.detailDataState, info);
  };
  // The hall list for editing is loaded once, alongside
  const templates = loadManageTemplates();
  try {
    // Details, attendance and the trainer roster in one request (proposal G): measured 05.12.2026 as fast as
    // three requests at once in the median, without their outliers of 14 and 22 s. Only the details are kept
    // in the cache: attendance and roster carry versions and always come fresh.
    await cachedRead('getSessionPage', { sessionId }, (page, old) => {
      if (state.detailSessionId !== sessionId) return;
      drawSessionPage(page.detail);
      noteFirstDraw(sessionId, old ? 'Zwischenspeicher' : 'Server');
      if (page.attendance && page.attendance.sharedAttendance) {
        state.attendance = page.attendance;
        renderAttendance();
      }
      if (page.roster) renderRoster(sessionId, page.roster.roster, page.roster.session, page.roster.otherPlayers || []);
    }, { slot: 'sessionDetail', freshness, always: true, keep: page => ({ detail: page.detail }) });
    await templates;
  } catch (err) {
    // A page already on screen stays, with a lasting note that it is not current
    if (state.detailSessionId === sessionId && state.detailShown === sessionId) {
      renderDataState(dom.detailDataState, { at: state.detailShownAt, stale: true });
    } else {
      dom.detailHead.textContent = `Fehler: ${err.message}`;
    }
  }
}

// The one word on every sign-up button. "Abmelden" sounded like signing out of the app.
function registrationLabel(target) {
  return target === 'CONFIRMED' ? 'Zusagen' : 'Absagen';
}

// Trainers and admins at an open youth session: leading comes first, playing along is a separate choice
function leadsYouth(session) {
  return canManageSessions() && session.audience === 'YOUTH' && session.status === 'OPEN';
}

// From here on it is about who was there, no longer about who signed up: once the session is closed, or in the
// mode SHARED after the time for entries. Under the old rules the page does not know it.
function attendanceSettled(session) {
  if (!session.attendance) return false;
  return session.signupUntil ? session.status === 'CLOSED' : session.attendance.windowState === 'LOCKED';
}

// My own part in one line, and a second one only where something has to be explained
function ownStateText(session, myRegistration) {
  if (attendanceSettled(session)) {
    if (session.attendance.myState === 'PRESENT') return { cls: 'wk-yes', text: '✓ Du warst dabei' };
    return session.iAmTrainer ? { cls: 'wk-yes', text: '✓ Du hast das Training geleitet' } : { cls: 'wk-no', text: 'Du warst nicht dabei' };
  }
  const mine = sessionStateText({ ...session, myRegistration }, true);
  if (session.status === 'CANCELED') return { ...mine, note: 'Der Termin fällt aus und zählt nicht für die Wertung.' };
  if (session.status !== 'OPEN') return mine;
  if (leadsYouth(session)) mine.text = myRegistration === 'CONFIRMED' ? '✓ Du spielst mit' : 'Du spielst nicht mit';
  if (session.signupWaits === 'NOT_IN_SHEET') mine.note = 'Zusagen geht, sobald der Termin in der Teilnehmerliste im Sheet steht.';
  else if (!canChangeRegistration_(session, berlinToday())) mine.note = 'Der Termin ist vorbei.';
  return mine;
}

// My own sign-up and its one button, also drawn at once from the answer of a save
function drawMyRegistration(session, myRegistration, version) {
  const mine = ownStateText(session, myRegistration);
  const lead = leadsYouth(session);
  // The same edge as on the card of the week: green only with a sign-up for a session that is still open
  dom.detailCard.className = `wk-card wk-big detail-own${session.status !== 'OPEN' ? ' wk-closed' : ''}${session.status === 'OPEN' && myRegistration === 'CONFIRMED' ? ' wk-in' : ''}`;
  dom.detailMyState.className = `wk-state ${mine.cls}`;
  dom.detailMyState.textContent = mine.text;
  dom.detailMyNote.textContent = mine.note || '';
  dom.detailMyNote.hidden = !mine.note;
  // One part needs no heading, two do. For screen readers it is always there.
  const title = document.getElementById('detailMineTitle');
  title.textContent = lead ? 'Meine Teilnahme' : 'Meine Zusage';
  title.classList.toggle('sr-only', !lead);
  const waits = session.signupWaits === 'NOT_IN_SHEET';
  dom.detailRegBtn.hidden = waits || !canChangeRegistration_(session, berlinToday());
  dom.detailRegBtn.disabled = false;
  dom.detailRegBtn.dataset.version = version ?? '';
  dom.detailRegBtn.dataset.saved = myRegistration || '';
  drawMyButton(session);
}

// The button and the line above it: the last tap while it is being saved, also one from the week, otherwise what the
// server said. "Du hast nicht zugesagt" above "Absagen" would contradict itself, so the line waits.
function drawMyButton(session) {
  const button = dom.detailRegBtn;
  const lead = leadsYouth(session);
  const saved = button.dataset.saved;
  const wish = wishedRegistration(session.sessionId, saved);
  const target = registrationTarget_(wish);
  const mine = target === registrationTarget_(saved) ? ownStateText(session, saved) : { cls: 'wk-no', text: 'Wird gespeichert …' };
  dom.detailMyState.className = `wk-state ${mine.cls}`;
  dom.detailMyState.textContent = mine.text;
  button.dataset.target = target;
  button.className = `btn wk-btn ${target === 'CONFIRMED' ? 'wk-join' : 'wk-leave'}${lead ? ' wk-quiet' : ''}`;
  button.textContent = lead ? (target === 'CONFIRMED' ? 'Ich spiele mit' : 'Ich spiele nicht mit') : registrationLabel(target);
}

// The server confirmed it: the own state shows at once. The answer also names who comes. Without it, and for trainers with
// their roster, the page is loaded again. Only for the session it was sent for, another page may be open by then (B02).
async function savedOnPage(sessionId, res) {
  if (state.detailSessionId !== sessionId) return;
  if (state.detailSession && state.detailSession.sessionId === sessionId) drawMyRegistration(state.detailSession, res.state, res.version);
  if (!showSavedOnPage(res.session)) await loadSessionPage(sessionId);
}

// After a sign-up the page takes the card from the answer and saves the second request. Guests and the row about the
// attendance stay as loaded. Not for trainers and admins, their roster has versions, and not while members enter who was
// there themselves (mode SHARED). false: load the page.
function showSavedOnPage(session) {
  const detail = state.detailPage;
  const data = state.attendance;
  if (!session || !Array.isArray(session.signups) || !detail || detail.session.sessionId !== session.sessionId || detail.guests === null || canManageSessions()) return false;
  if (session.attendance && !(data && data.sessionId === session.sessionId && data.mode === 'SIGNUP' && session.status === 'OPEN')) return false;
  if (data) {
    const known = new Map([...data.entries, ...data.others].map(p => [p.playerId, p]));
    const here = new Set(session.signups.map(p => p.playerId));
    const left = data.entries.filter(e => !here.has(e.playerId));
    state.attendance = { ...data,
      entries: session.signups.map(p => ({ attendanceState: 'UNKNOWN', version: 0, ...(known.get(p.playerId) || { playerId: p.playerId, firstName: p.name, lastName: '' }), registrationState: 'CONFIRMED' }))
        .concat(left.filter(e => e.version > 0).map(e => ({ ...e, registrationState: 'DECLINED' }))),
      others: data.others.filter(p => !here.has(p.playerId)).concat(left.filter(e => !(e.version > 0)).map(({ playerId, firstName, lastName }) => ({ playerId, firstName, lastName }))) };
  }
  drawSessionPage({ ...detail, session, myRegistration: session.myRegistration, myRegistrationVersion: session.myRegistrationVersion,
    participants: session.signups.map(p => p.name).filter(Boolean).sort((a, b) => a.localeCompare(b)) });
  return true;
}

// Trainer duty for the youth is a separate thing and does not count as taking part (behind the info symbol)
function drawTrainerDuty(session) {
  const lead = leadsYouth(session);
  dom.detailTrainerSection.hidden = !lead;
  if (!lead) return;
  const names = session.trainerNames || [];
  // The own name is in the list too: once taken out, the others are left
  const others = names.slice();
  if (session.iAmTrainer) others.splice(Math.max(0, others.indexOf(fullName(state.currentUser))), 1);
  const list = others.join(' und ');
  dom.detailTrainerText.className = `wk-state ${session.iAmTrainer ? 'wk-yes' : others.length ? 'wk-no' : 'wk-warn'}`;
  dom.detailTrainerText.textContent = session.iAmTrainer ? `✓ Du leitest das Training${list ? `, zusammen mit ${list}` : ''}`
    : list ? `${list} ${others.length === 1 ? 'leitet' : 'leiten'} das Training` : 'Noch kein Trainer eingetragen';
  const button = document.getElementById('detailTrainerBtn');
  button.textContent = session.iAmTrainer ? 'Ich leite das Training nicht' : 'Ich leite das Training';
  // Green only while somebody is still missing
  const missing = names.length === 0;
  button.className = `btn wk-btn ${session.iAmTrainer ? 'wk-leave' : 'wk-join'}${missing || session.iAmTrainer ? '' : ' wk-quiet'}`;
  button.dataset.active = session.iAmTrainer ? 'true' : 'false';
}

function drawSessionPage(detail) {
  globalThis.appPerf?.frame('detail');
  const { session, myRegistration, myRegistrationVersion } = detail;
  dom.detailHead.innerHTML = sessionHeadHtml(session);
  state.sharedSession = Boolean(session.attendance);
  state.detailSession = session;
  state.detailShown = session.sessionId;
  state.detailShownAt = Date.now();
  state.detailPage = detail;

  // The same one button as on the start page
  drawMyRegistration(session, myRegistration, myRegistrationVersion);
  drawTrainerDuty(session);
  // The attendance comes last and never from the cache. Until when a sign-up counts is known before that,
  // so the row stands there from the start and the names below do not move.
  if (session.signupUntil && session.attendance && !state.attendance) {
    const topic = attendanceTopic({ mode: 'SIGNUP', ...session.attendance }, session.status);
    drawAttendanceTopic(topic);
    dom.attendanceBox.hidden = !topic;
  }
  drawPeople();
  if (detail.guests !== null && !dom.guestBox.hidden) loadGuestList();
  // Editing and closing need the roster of exactly this session, it only comes from the server (renderRoster)
  dom.orgaSessionTools.hidden = !canManageSessions() || state.rosterShown !== session.sessionId;
  // Under the old rules the list to confirm is in there, so it starts open
  const manage = document.getElementById('manageBox');
  if (manage.dataset.session !== session.sessionId) {
    manage.dataset.session = session.sessionId;
    manage.open = !state.sharedSession;
  }
}

// --- Who comes, or after the close who was there: one list with picture and name (Umsetzungsplan, Runde B) ---

const byName = (a, b) => a.name.localeCompare(b.name, 'de');

function nameInitials(name) {
  const words = String(name || '').trim().split(/\s+/);
  return `${words[0].charAt(0)}${words.length > 1 ? words[words.length - 1].charAt(0) : ''}`.toUpperCase();
}

// The details name the sign-ups without an id. The attendance knows it, until that is loaded the week does:
// with the id come the picture and "Du". Two people of the same name are taken one after the other.
function sessionPeople({ session, participants, myRegistration }) {
  const data = state.attendance && state.attendance.sessionId === session.sessionId ? state.attendance : null;
  if (data) {
    const settled = attendanceSettled(session);
    return data.entries
      .filter(e => e.registrationState === 'CONFIRMED' || (settled && e.attendanceState === 'PRESENT'))
      .map(e => ({ playerId: e.playerId, name: fullName(e), initials: nameInitials(fullName(e)), attendanceState: settled ? e.attendanceState : '' }));
  }
  const listed = (state.sessions || []).find(s => s.sessionId === session.sessionId);
  const known = ((listed && listed.signups) || []).slice();
  const me = state.currentUser;
  if (me && myRegistration === 'CONFIRMED' && !known.some(p => p.playerId === me.playerId)) known.push({ playerId: me.playerId, name: fullName(me) });
  return participants.map(name => {
    const at = known.findIndex(p => p.name === name);
    return { ...(at < 0 ? {} : known.splice(at, 1)[0]), name, initials: nameInitials(name), attendanceState: '' };
  });
}

// One row: picture, name, a second line only where there is something to say, on the right a word or a button
function personRow(person, { note = '', more = '', tag = 'li' } = {}) {
  const row = document.createElement(tag);
  row.className = 'person-row';
  // The name stands right next to the picture, so screen readers skip the picture
  row.innerHTML = `<span aria-hidden="true">${avatarHtml(person)}</span><span class="person-name">${esc(person.name)}${note ? `<small>${esc(note)}</small>` : ''}</span>${more ? `<span class="person-more">${esc(more)}</span>` : ''}`;
  return row;
}

function drawPeople() {
  const detail = state.detailPage;
  if (!detail) return;
  const { session, guests } = detail;
  const isMe = p => Boolean(p.playerId) && p.playerId === state.currentUser?.playerId;
  const settled = attendanceSettled(session) && Boolean(state.attendance);
  const there = p => !settled || p.attendanceState === 'PRESENT';
  // You first, the others by name. After the close whoever signed up and was not there stands at the end.
  const people = sessionPeople(detail).sort((a, b) => there(b) - there(a) || isMe(b) - isMe(a) || byName(a, b));
  // Under the old rules trainers see the same people with actions in "Termin verwalten"
  const elsewhere = canManageSessions() && !state.sharedSession;
  const shown = elsewhere ? [] : people;
  dom.detailParticipants.replaceChildren(...shown.map(p => personRow({ ...p, name: isMe(p) ? 'Du' : p.name },
    { more: there(p) ? '' : p.attendanceState !== 'ABSENT' ? 'ungeklärt' : isMe(p) ? 'warst nicht da' : 'war nicht da' })));

  const guestCount = guests === null ? detail.guestCount : guests.length;
  const n = shown.filter(there).length;
  const guestWords = guestText({ guestCount });
  dom.detailPeopleTitle.textContent = elsewhere ? (guestWords ? guestWords.replace(' + ', '') : 'Gäste')
    : settled ? `${n}\u00a0${n === 1 ? 'war' : 'waren'} dabei${guestWords}`
      : session.status === 'CANCELED' ? `${n}\u00a0${n === 1 ? 'hatte' : 'hatten'} zugesagt${guestWords}`
        : countText({ confirmedCount: n, guestCount });
  if (guests === null) renderGuestsLoading(guestCount);
  else renderGuests(guests, session.status === 'OPEN');
  // Nobody to name and nothing to do: no empty card
  dom.detailPeople.hidden = !shown.length && guestCount === 0 && (elsewhere ? session.status !== 'OPEN' : session.status === 'CANCELED');
}

async function loadManageTemplates() {
  const canManage = state.currentUser?.role === 'ORGANIZER' || state.currentUser?.role === 'ADMIN';
  if (canManage && dom.editVenue.options.length === 0) await loadTemplates();
}

// The list knows how many guests there are, not who: never shown as "no guests"
function renderGuestsLoading(count) {
  const row = document.createElement('li');
  row.className = 'person-row person-loading';
  row.textContent = `${count === 1 ? 'Name des Gastes wird' : 'Namen der Gäste werden'} geladen …`;
  dom.detailGuests.replaceChildren(...(count > 0 ? [row] : []));
  dom.guestToggle.hidden = true;
}

function renderGuests(guests, isOpen) {
  state.detailGuestListIds = new Set(guests.map(g => g.listGuestId).filter(Boolean));
  const own = state.currentUser ? fullName(state.currentUser) : '';
  dom.detailGuests.replaceChildren(...guests.map(guest => {
    const by = guest.invitedByName;
    const row = personRow({ name: guest.label, initials: nameInitials(guest.label) }, { note: !by ? 'Gast' : by === own ? 'Dein Gast' : `Gast von ${by}` });
    if (isOpen && guest.canRemove) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'team-link';
      btn.textContent = 'Entfernen';
      btn.setAttribute('aria-label', `Gast ${guest.label} entfernen`);
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await callApi('removeGuest', { guestId: guest.guestId });
          // The week shows the guests too: reloaded alongside, so it may stand in for a page again
          loadSessions();
          await loadSessionPage(state.detailSessionId);
        } catch (err) {
          showToast(`Fehler: ${err.message}`);
          btn.disabled = false;
        }
      });
      row.append(btn);
    }
    return row;
  }));
  dom.guestToggle.hidden = !isOpen;
  if (!isOpen) openGuestBox(false);
}

// The form for a guest opens below the heading of the list, the button there says whether it is open
function openGuestBox(open) {
  dom.guestBox.hidden = !open;
  dom.guestToggle.setAttribute('aria-expanded', String(open));
}

// --- Guest list (docs/GAESTELISTE.md): pick a known guest, the server counts the visits ---
const guestListOn = () => featureOn('gaesteliste');

async function loadGuestList() {
  const isLatest = appPerf.guard('loadGuestList');
  const on = guestListOn();
  dom.guestListBox.hidden = !on;
  dom.guestJoinNote.hidden = !on;
  dom.guestName.placeholder = on ? 'z. B. Lea K.' : 'Name';
  if (!on) return;
  if (!state.guestList) {
    dom.guestList.replaceChildren(Object.assign(document.createElement('p'), { className: 'detail-note', textContent: 'Gästeliste wird geladen …' }));
  }
  try {
    const guests = await callApi('listGuests', {}, { quiet: true });
    if (!isLatest()) return;
    state.guestList = guests;
  } catch (err) {
    if (!isLatest()) return;
    dom.guestList.replaceChildren(Object.assign(document.createElement('p'), { className: 'detail-note', textContent: `Gästeliste nicht geladen: ${err.message}` }));
    return;
  }
  renderGuestList();
}

function renderGuestList() {
  const data = state.guestList;
  if (!data) return;
  const typed = dom.guestName.value.trim().toLowerCase();
  const here = state.detailGuestListIds || new Set();
  const shown = data.guests.filter(g => !typed || g.name.toLowerCase().includes(typed));
  dom.guestList.replaceChildren();
  if (shown.length === 0) {
    const note = document.createElement('p');
    note.className = 'detail-note';
    note.textContent = data.guests.length === 0 ? 'Noch keine Gäste. Ein neuer Gast landet automatisch hier.' : 'Kein bekannter Gast mit diesem Namen.';
    dom.guestList.append(note);
    return;
  }
  shown.forEach(guest => {
    const row = document.createElement('div');
    row.className = 'guest-list-row';
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'guest-pick';
    const already = here.has(guest.guestId);
    pick.disabled = already;
    const meta = document.createElement('small');
    meta.textContent = already ? 'schon angemeldet'
      : guest.visits === 0 ? 'noch kein Besuch' : `${guest.visits}× da, zuletzt ${formatDate(guest.lastVisit)}`;
    pick.append(guest.name, meta);
    if (guest.joinHint) {
      const hint = document.createElement('span');
      hint.className = 'wk-warn';
      hint.textContent = 'Beitritt anbieten?';
      pick.append(hint);
    }
    pick.setAttribute('aria-label', already ? `${guest.name}, schon angemeldet` : `${guest.name} anmelden`);
    pick.addEventListener('click', () => addGuest({ guestId: guest.guestId }, pick));
    row.append(pick);
    if (data.canClose) {
      const joined = document.createElement('button');
      joined.type = 'button';
      joined.className = 'team-link';
      joined.textContent = 'Eingetreten';
      joined.setAttribute('aria-label', `${guest.name} ist eingetreten, aus der Gästeliste nehmen`);
      joined.addEventListener('click', () => closeListGuest(guest, 'JOINED', joined));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'team-link';
      remove.textContent = 'Entfernen';
      remove.setAttribute('aria-label', `${guest.name} aus der Gästeliste entfernen`);
      remove.addEventListener('click', () => closeListGuest(guest, 'REMOVED', remove));
      row.append(joined, remove);
    }
    dom.guestList.append(row);
  });
}

async function closeListGuest(guest, reason, button) {
  const question = reason === 'JOINED'
    ? `${guest.name} ist eingetreten? Der Eintrag verschwindet aus der Gästeliste, die Besuche bleiben.`
    : `${guest.name} aus der Gästeliste entfernen? Die Besuche bleiben.`;
  if (!(await askInPage(question, reason === 'JOINED' ? 'Ist eingetreten' : 'Entfernen'))) return;
  button.disabled = true;
  try {
    await callApi('closeGuest', { guestId: guest.guestId, reason });
    showToast(reason === 'JOINED' ? `${guest.name} ist jetzt Mitglied. Code unter Orga → Mitglieder.` : `${guest.name} entfernt.`);
    await loadGuestList();
  } catch (err) {
    showToast(`Fehler: ${err.message}`);
    button.disabled = false;
  }
}

dom.guestToggle.addEventListener('click', () => {
  openGuestBox(dom.guestBox.hidden);
  if (!dom.guestBox.hidden) loadGuestList();
});
dom.guestName.addEventListener('input', renderGuestList);

dom.detailRegBtn.addEventListener('click', async () => {
  const button = dom.detailRegBtn;
  // The answer belongs to this session, even if another page is open by then (outside review B02)
  const sessionId = state.detailSessionId;
  const seen = button.dataset.version;
  // Through the same queue as the week, so card and page never write the same session at once (AT-001)
  const run = queueRegistration(sessionId, button.dataset.target, seen ? Number(seen) : undefined);
  const entry = state.regPending.get(sessionId);
  const session = state.detailSession;
  const redraw = () => { if (state.detailSessionId === sessionId && session && state.detailSession === session) drawMyButton(session); };
  redraw();
  // Another tap on the same save: the first one brings the answer to the page
  if (entry.page) return;
  entry.page = true;
  try {
    await savedOnPage(sessionId, await run);
  } catch (err) {
    // The queue has already shown the message. What is saved now, only the server knows after two tries or a lost answer.
    redraw();
    if (state.detailSessionId === sessionId) loadSessionPage(sessionId);
  }
});
document.getElementById('detailTrainerBtn').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  const sessionId = state.detailSessionId;
  try {
    await callApi('setTrainerSignup', { sessionId, active: button.dataset.active !== 'true' });
    showToast(button.dataset.active === 'true' ? 'Zusage als Trainer zurückgenommen.' : 'Als Trainer zugesagt.');
    // The week shows who trains: reloaded alongside, so it may stand in for a page again
    loadSessions();
    if (state.detailSessionId === sessionId) await loadSessionPage(sessionId);
  } catch (err) {
    showToast(err.message);
  } finally {
    button.disabled = false;
  }
});

async function loadTrainerSignups() {
  const isLatest = appPerf.guard('loadTrainerSignups');
  const box = document.getElementById('trainerSignupList');
  box.replaceChildren();
  try {
    const report = await callApi('getTrainerSignups', { year: String(new Date().getFullYear()) });
    if (!isLatest()) return;
    appPerf.frame('trainers');
    renderTrainerSignups(box, report);
  } catch (err) {
    if (!isLatest()) return;
    box.replaceChildren(orgaNote(err.message, true));
  }
}

// Trainerplanung, lower part: who leads what is still to come, then the year per person. What is over waits behind a row.
function renderTrainerSignups(box, report) {
  const title = text => Object.assign(document.createElement('h3'), { className: 'orga-group-title', textContent: text });
  const line = (tag, e) => Object.assign(document.createElement('li'), { innerHTML: `<${tag}>${esc(sessionLabel(e))}</${tag}><small>${esc(e.name)}</small>` });
  const coming = report.entries.filter(e => !e.done), past = report.entries.filter(e => e.done).reverse();
  box.replaceChildren(title('Eingetragen'), coming.length ? orgaCard(coming.map(e => Object.assign(line('strong', e), { className: 'orga-entry' })), 'ul') : orgaNote('Noch keine kommenden Zusagen.'));
  if (report.totals.length === 0) return;
  // The answer names the trainers without an id. The list for the selection fields knows it, with it comes the picture.
  const ids = new Map((state.trainers || []).map(t => [t.name, t.playerId]));
  box.append(title(`Im Jahr ${report.year}`), orgaCard(report.totals.map(t => personRow(
    { playerId: ids.get(t.name), name: t.name, initials: nameInitials(t.name) }, { note: `${t.done} stattgefunden · ${t.planned} geplant` })), 'ul'));
  if (past.length === 0) return;
  const fold = orgaFold('Vergangene Termine', { value: String(past.length) });
  const list = Object.assign(document.createElement('ul'), { className: 'audit-list' });
  list.append(...past.map(e => line('span', e)));
  fold.append(list);
  box.append(orgaCard([fold]));
}

async function addGuest(picked, pickButton) {
  const label = dom.guestName.value.trim();
  if (!picked && !label) {
    showToast(ERROR_MESSAGES.INVALID_GUEST_DATA);
    return;
  }
  const button = pickButton || dom.guestAddBtn;
  button.disabled = true;
  try {
    await callApi('addGuest', Object.assign({ sessionId: state.detailSessionId }, picked || { label }));
    dom.guestName.value = '';
    showToast('Gast angemeldet.');
    // The week shows the guests too: reloaded alongside, so it may stand in for a page again
    loadSessions();
    await loadSessionPage(state.detailSessionId);
  } catch (err) {
    showToast(`Fehler: ${err.message}`, 6000);
  } finally {
    button.disabled = false;
  }
}

dom.guestAddBtn.addEventListener('click', () => addGuest());
dom.guestName.addEventListener('keydown', e => {
  if (e.key === 'Enter') addGuest();
});

// Persona Change (demo only)
dom.personaSelect.addEventListener('change', async e => {
  state.persona = e.target.value;
  if (!mockDb.users[state.persona]) {
    showSignedOut('Demo: Mit dem Code DEMO1-CODE1 meldest du dich als Anna an.');
    return;
  }
  await initUser();
});

// Nobody signed in: no data on screen, a clear message instead
function resetTeamView() {
  if (typeof team === 'undefined') return;
  clearTeamPreview();
  Object.assign(team, { teams: null, teamId: null, data: null, page: null, section: 'days',
    fixtureIdx: 0, draft: null, answerDraft:null, answerNotice:null, candidates: null, scope: {}, saving: false, answering: false, editOpen: null, ratingsOpen: false, importTab: '2026/2027', importPreview: null, importNames: {}, canCreate: false });
  document.getElementById('teamBody').replaceChildren();
  resetPartnerPanel();
  document.getElementById('teamNavTab').style.display = 'none';
  if (state.activeTab === 'team') switchTab('sessions');
}

// Only reuse the existing DOM or article list, never a second copy of private data.
function resetPrivateViews() {
  state.profileReady = state.knowledgeReady = null;
  state.orgaReady = {};
  state.orgaChecks = {};
  state.orgaTodoAll = false;
  state.orgaOverview = null;
  state.orgaSyncProblems = 0;
  state.profileRequestCount = state.feedbackOpenCount = state.achvClaimCount = 0;
  state.orgaSessions = null;
  state.orgaClosed = null;
  if (state.orgaSessionFilter === 'CLOSED') setOrgaSessionFilter('COMING');
  knowledge.articles = [];
  knowledge.editing = knowledge.conflict = null;
  knowledge.query = knowledge.category = '';
  knowledge.showArchived = false;
  state.knowledgePage = null;
  document.getElementById('knowledgeBody').replaceChildren();
  dom.profileBox.hidden = true;
  clearProfileFields();
}

function clearProfileFields() {
  for (const field of [dom.profileFirstName, dom.profileLastName, dom.profileBirthDate, dom.profileEmail]) field.value = '';
  delete dom.profileBox.dataset.shown;
  delete dom.emailBox.dataset.shown;
  dom.profileStatus.textContent = '';
  dom.profileWithdrawBtn.hidden = true;
}

// --- No connection ---
// No answer from the server is no sign-out: the device key is still there, so the welcome page with the code field
// does not appear (Umsetzungsplan 2.3). Only the server can refuse a key, see sendApiOnce. The app tries again by itself: as
// soon as the phone reports a network or somebody comes back to the app, and in between with growing pauses.
const RECONNECT_PAUSES_MS = [5000, 15000, 30000, 60000];
const reconnecting = { waiting: false, running: false, tries: 0, timer: 0 };

function showNoConnection(err) {
  if (!state.currentUser) {
    dom.userName.textContent = '';
    dom.roleBadge.hidden = true;
  }
  // A week that is on screen stays, the line above it says how old it is
  if (!state.sessionsInfo) {
    const noNet = err.code === 'NETWORK' || err.code === 'READ_TIMEOUT';
    dom.sessionList.innerHTML = `<div class="no-connection">
      <h3>${noNet ? 'Keine Verbindung' : 'Das hat gerade nicht geklappt'}</h3>
      <p>${noNet ? 'Du bist weiter angemeldet. Sobald wieder Netz da ist, lädt die App von selbst.' : `${esc(err.message)} Du bist weiter angemeldet, die App versucht es von selbst noch einmal.`}</p>
      <button type="button" class="btn btn-primary" data-reconnect>Erneut versuchen</button>
    </div>`;
  }
  // Profile and week fail together, that is one try
  if (reconnecting.waiting) return;
  reconnecting.waiting = true;
  clearTimeout(reconnecting.timer);
  reconnecting.timer = setTimeout(reconnect, RECONNECT_PAUSES_MS[Math.min(reconnecting.tries++, RECONNECT_PAUSES_MS.length - 1)]);
}

function stopReconnecting() {
  clearTimeout(reconnecting.timer);
  reconnecting.waiting = false;
  reconnecting.tries = 0;
}

async function reconnect() {
  // In the background nothing is tried, coming back does it (visibilitychange)
  if (!reconnecting.waiting || reconnecting.running || document.visibilityState === 'hidden') return;
  clearTimeout(reconnecting.timer);
  reconnecting.waiting = false;
  reconnecting.running = true;
  const btn = dom.sessionList.querySelector('[data-reconnect]');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Wird versucht …';
  }
  try {
    await (state.currentUser ? loadSessions() : initUser());
  } finally {
    reconnecting.running = false;
    if (!reconnecting.waiting) reconnecting.tries = 0;
  }
}

dom.sessionList.addEventListener('click', event => {
  if (event.target.closest('[data-reconnect]')) reconnect();
});
window.addEventListener('online', () => {
  if (reconnecting.waiting) reconnect();
  else if (state.currentUser && state.activeTab === 'sessions' && state.sessionsInfo?.stale) refreshTraining();
});

function showSignedOut(message) {
  stopReconnecting();
  resetPrivateViews();
  resetTeamView();
  markWritten();
  // The next person who signs in here is not sent to the message of this one
  state.messageTarget = null;
  // Nothing stays of the week of the person before, neither on the page nor as the one on screen
  state.sessions = [];
  state.sessionsInfo = null;
  dom.dataState.textContent = '';
  renderSessions(state.sessions);
  globalThis.appPerf?.reset();
  timings.length = 0;
  state.currentUser = null;
  dom.userName.textContent = '';
  state.photos = {};
  state.avatars = {};
  renderHeaderAvatar();
  dom.roleBadge.hidden = true;
  dom.adminNavTab.style.display = 'none';
  // Without a person there is no Ich, no News and nothing to sign up automatically (Navigation 2.0)
  document.getElementById('newsNavTab').style.display = 'none';
  document.getElementById('autoSignupCard').hidden = true;
  dom.settingsViewGroup.hidden = true;
  dom.sessionViewToggle.hidden = true;
  dom.settingsBtn.disabled = true;
  dom.settingsBtn.setAttribute('aria-label', 'Ich: Profil und Einstellungen');
  if (['settings', 'preferences', 'news'].includes(state.activeTab)) switchTab('sessions');
  dom.playerRankSummary.replaceChildren();
  if (state.activeTab === 'admin') switchTab('sessions');
  showWelcome(message);
}

// Init User Profile
// since: when this start began to ask the server
function applyUser(me, since) {
  const previous = state.currentUser;
  if (previous && (previous.playerId !== me.playerId || previous.role !== me.role ||
      previous.canKnowledge !== me.canKnowledge || previous.inTeam !== me.inTeam ||
      JSON.stringify(previous.features) !== JSON.stringify(me.features))) {
    // What this start has fetched already belongs to the person and role of now. It stays, or the next start would know
    // neither who it is nor the week until the server answers, and without a network not at all.
    const fetched = [...readCache].filter(([key, entry]) => key === 'whoami{}' || entry.at >= since);
    resetPrivateViews();
    markWritten();
    fetched.forEach(([key, entry]) => readCache.set(key, entry));
    storeReads();
    globalThis.appPerf?.reset();
    resetTeamView();
  }
  state.currentUser = me;
  // Switched new functions this person sees (Stufe 5). An older backend sends none.
  state.features = new Set(Array.isArray(me.features) ? me.features : []);
  // The web app version on the server (recordWebAppVersion), shown under Hilfe next to the app version
  state.serverVersion = /^\d{1,5}$/.test(String(me.serverVersion || '')) ? String(me.serverVersion) : '';
  showAppVersion();
  // Only the first name, the header has little room. The full name is under Einstellungen.
  dom.userName.textContent = me.firstName;
  renderHeaderAvatar();
  dom.roleBadge.textContent = ROLE_LABELS[me.role] || me.role;
  // Members need no label, it would only push the name and the gear into a second row
  dom.roleBadge.hidden = me.role === 'PLAYER';
  // An older backend does not know the setting, then there is no filter to offer
  dom.settingsViewGroup.hidden = !me.sessionView;
  dom.sessionViewToggle.hidden = !me.sessionView;
  syncSettingsDialog();
  const newsTab = featureOn('news');
  document.getElementById('newsNavTab').style.display = newsTab ? 'flex' : 'none';
  if (!newsTab && state.activeTab === 'news') switchTab('sessions');
  document.getElementById('autoSignupCard').hidden = false;
  dom.settingsBtn.disabled = false;
  // The visible name belongs to the spoken one, otherwise voice control does not find the button
  dom.settingsBtn.setAttribute('aria-label', `Ich: Profil und Einstellungen, ${me.firstName}`);
  dom.settingsRankingNote.hidden = !me.rankingGroup;
  if (me.rankingGroup) dom.settingsRankingNote.textContent = `Du wirst in der Rangliste „${RANKING_GROUP_LABELS[me.rankingGroup]}" gewertet. Das legt dein Trainer oder Admin fest.`;
  state.rankingGroup = null;

  // The Orga tab: trainers and admins see all of it, the board only the group "Verein" (Team-Wissen,
  // Turniermanager, Beitrag). The server checks every action itself, this only decides what is offered.
  const canManage = me.role === 'ORGANIZER' || me.role === 'ADMIN';
  dom.adminNavTab.style.display = canManage || me.canKnowledge ? 'flex' : 'none';
  // Mannschaft nur mit dem Schalter, der Server prüft ihn bei jeder Aktion selbst
  // Mannschaft nur für Kader und Planer (DECISIONS 34). An older backend sends no inTeam, then as before.
  const teamTab = featureOn('mannschaft') && me.inTeam !== false;
  document.getElementById('partnerBox').hidden = !teamTab;
  document.getElementById('teamNavTab').style.display = teamTab ? 'flex' : 'none';
  if (!teamTab) resetTeamView();
  document.querySelectorAll('.orga-manager-only').forEach(el => { el.hidden = !canManage; });
  // Abrechnung nur mit dem Schalter, für Trainer und Admins
  document.getElementById('meClaimsCard').hidden = !(canManage && featureOn('trainerAbrechnung'));
  document.getElementById('feedbackCard').hidden = !featureOn('meldungen');
  document.getElementById('helpTitle').textContent = featureOn('meldungen') ? 'Hilfe und Problem melden' : 'Hilfe';
  document.getElementById('orgaMenuClaimReview').hidden = !(me.role === 'ADMIN' && featureOn('trainerAbrechnung'));
  document.getElementById('orgaMenuKnowledge').hidden = !me.canKnowledge;
  // Same group as Team-Wissen: trainers, board and admins. The tournament app has its own club key for writing.
  ['orgaMenuTournament'].forEach(id => { document.getElementById(id).hidden = !me.canKnowledge; });
}

async function initUser() {
  hideWelcome();
  globalThis.appPerf?.begin('sessions');
  const since = Date.now();
  // The week and the pictures do not need the answer of whoami: all three start together. Before, the list
  // waited for whoami, about 2 s more on a start without stored answers (measured 05.12.2026).
  const week = loadSessions();
  const photos = loadPhotos();
  try {
    let confirmed;
    await cachedRead('whoami', {}, me => {
      applyUser(me, since);
      if (typeof showTeamPreview==='function') showTeamPreview();
      // A week drawn before the person was known gets the hint of the own view now
      if (state.sessionsInfo && !state.detailSessionId) {
        renderSessionViewHint();
        renderSessions(state.sessions);
      }
      if (state.messageTarget) openFromMessage(state.messageTarget);
    }, { verified:()=>{ confirmed=state.currentUser; } });
    if (confirmed && typeof prepareTeamStart==='function') {
      week.then(()=>prepareTeamStart(confirmed));
    }
  } catch (err) {
    if (err.code !== 'UNLINKED_ACCOUNT' && err.code !== 'UNAUTHENTICATED') showNoConnection(err);
  }
  await Promise.all([week, photos]);
}

// Sessions & Personal Rank Rendering
async function loadSessions(returning = false) {
  const freshness = info => {
    state.sessionsInfo = info;
    renderDataState(dom.dataState, info);
  };
  try {
    await cachedRead('listSessions', {}, (sessions, old, current) => {
      state.sessions = sessions;
      // Only such a list may stand in for a session page (sessionPreview)
      state.sessionsGeneration = current ? writeGeneration : -1;
      renderSessionViewHint();
      renderSessions(sessions);
    }, { freshness, reuseMs: returning && !state.sessionsInfo?.stale ? 10000 : 0 });
  } catch (err) {
    // Signed out: sendApi already shows why, that message stays
    if (err.code === 'UNAUTHENTICATED' || err.code === 'UNLINKED_ACCOUNT') return;
    // The week on screen stays, with a lasting note that it is not current
    if (state.sessions && state.sessionsInfo) freshness({ at: state.sessionsInfo.at, stale: true });
    else showNoConnection(err);
  }
}

// Back in the app after a while: the week is loaded again, no polling in the background (outside review)
const STALE_AFTER_MS = 5 * 60 * 1000;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && reconnecting.waiting) {
    reconnect();
    return;
  }
  if (document.visibilityState !== 'visible' || !state.currentUser) return;
  // Back from sending a code: it may have been redeemed in the meantime
  if (state.activeTab === 'admin' && state.orgaView === 'profiles') refreshPlayerLinks(0);
  if (state.activeTab !== 'sessions') return;
  const at = state.sessionsInfo ? state.sessionsInfo.at : 0;
  if (Date.now() - at < STALE_AFTER_MS) return;
  refreshTraining();
});

// The week, or the session page that is open
function refreshTraining() {
  const id = state.detailSessionId;
  appPerf.refresh('sessions', () => state.activeTab === 'sessions' && state.detailSessionId === id,
    () => id ? loadSessionPage(id) : loadSessions());
}

// --- Info symbol ---
// Explanations stand behind a small "i" next to the heading. Tapping opens the text right below it,
// tapping again or Escape closes it. Status and error messages never go there.
function infoButtonFor(text) {
  return document.querySelector(`.info-btn[aria-controls="${text.id}"]`);
}

function setInfoText(text, value) {
  text.textContent = value || '';
  const btn = infoButtonFor(text);
  if (!value) {
    text.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
  if (btn) btn.hidden = !value;
}

function toggleInfo(btn, open) {
  const text = document.getElementById(btn.getAttribute('aria-controls'));
  if (!text) return;
  text.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
}

document.addEventListener('click', event => {
  const btn = event.target.closest('.info-btn');
  if (!btn) return;
  // A button in a legend or heading must not trigger anything around it
  event.preventDefault();
  toggleInfo(btn, btn.getAttribute('aria-expanded') !== 'true');
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  const btn = event.target.closest?.('.info-btn[aria-expanded="true"]') ||
    (event.target.closest?.('.info-text') && infoButtonFor(event.target.closest('.info-text')));
  if (!btn) return;
  toggleInfo(btn, false);
  btn.focus();
});

// The filter stands on the training page itself now (Navigation 2.0), no extra hint needed
function renderSessionViewHint() {
  dom.sessionViewHint.hidden = true;
  syncSettingsDialog();
}

function syncSettingsDialog() {
  const view = state.currentUser?.sessionView || 'ALL';
  dom.settingsViewGroup.querySelectorAll('input[name="sessionView"]').forEach(input => {
    input.checked = input.value === view;
  });
  // The folded line names the choice. Marked only while the trainings of the own group are hidden: members start
  // with their own group (DECISIONS 49), that is no reason for a warning.
  dom.sessionViewCurrent.textContent = SESSION_VIEW_SHORT[view] || view;
  dom.sessionViewToggle.classList.toggle('is-filtered', view !== 'ALL' && view !== state.currentUser?.rankingGroup);
}

function setSessionViewOpen(open) {
  dom.sessionViewPanel.hidden = !open;
  dom.sessionViewToggle.setAttribute('aria-expanded', String(open));
}
dom.sessionViewToggle.addEventListener('click', () => setSessionViewOpen(dom.sessionViewPanel.hidden));

// Name and picture in the header are the way to "Ich" (DECISIONS 50), with a history entry for the back button of
// the phone. From a sub page of Ich they lead back to its start, as the tab below used to.
dom.settingsBtn.addEventListener('click', async () => {
  if (state.activeTab === 'settings' && (state.orgaView || 'menu') === 'menu') {
    window.scrollTo(0, 0);
    return;
  }
  if (!(await mayLeaveSettings())) return;
  navigate(() => {
    showOrgaView('menu');
    showSessionPage(null);
    switchTab('settings');
  });
});

function openSettings() {
  syncSettingsDialog();
  loadProfileBox();
  loadNotificationBox();
  loadPrefValue();
  if (typeof loadCertificatesBox === 'function') loadCertificatesBox();
}

// The days of the automatic sign-ups next to their row on Ich, "Mo, Do". Without an answer the row just stays without a value.
async function loadPrefValue() {
  const parts = {};
  const draw = () => {
    if (!parts.templates || !parts.prefs || !state.currentUser) return;
    document.getElementById('mePrefValue').textContent = prefDaysText(parts.templates, parts.prefs);
  };
  // Own slots: the page itself may read the same at the same time. setPreferences drops the kept answer.
  const options = slot => ({ always: true, slot, reuseMs: 10 * 60 * 1000, freshness: () => {} });
  await Promise.all([
    cachedRead('listTemplates', {}, data => { parts.templates = data.templates; draw(); }, options('mePrefTemplates')),
    cachedRead('getPreferences', {}, data => { parts.prefs = data; draw(); }, options('mePrefs'))
  ]).catch(() => {});
}

function prefDaysText(templates, prefs) {
  const days = new Set(templates.filter(t => t.active && prefs[t.templateId] === true).map(t => Number(t.weekdayIso)));
  return [...days].sort((a, b) => a - b).map(day => ['', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'][day]).join(', ') || 'Keine';
}

// Typed into "Meine Daten" but not sent: leaving asks first
function profileIsDirty() {
  if (!dom.emailBox.hidden && dom.profileEmail.value.trim() !== (dom.emailBox.dataset.shown || '')) return true;
  if (dom.profileBox.hidden || !dom.profileBox.dataset.shown) return false;
  return dom.profileBox.dataset.shown !== JSON.stringify([dom.profileFirstName.value, dom.profileLastName.value, dom.profileBirthDate.value]);
}

// One check for every way of leaving a page: tabs, back button, links (Navigation 2.0, UX-Analyse 17.1)
function unsavedWork() {
  if (state.activeTab === 'settings' && profileIsDirty()) return 'Deine Änderung an den Profildaten ist noch nicht gesendet.';
  if (state.activeTab === 'settings' && notificationsDirty()) return 'Deine Benachrichtigungen sind noch nicht gespeichert.';
  if (state.activeTab === 'knowledge' && knowledgeDirty()) return 'Dein Artikel ist noch nicht gespeichert.';
  if (state.activeTab === 'preferences' && dom.prefDirty && !dom.prefDirty.hidden) return 'Deine automatischen Zusagen sind noch nicht gespeichert.';
  if (state.activeTab === 'team' && typeof team !== 'undefined' && team.answerDraft) return team.draft?.dirty ? 'Antworten und Aufstellung sind nicht gespeichert.' : 'Die Antworten sind noch nicht gespeichert.';
  if (state.activeTab === 'team' && typeof team !== 'undefined' && team.draft && team.draft.dirty) return 'Die Aufstellung ist nicht gespeichert.';
  if (state.orgaView === 'feedback' && typeof feedbackHasDraft === 'function' && feedbackHasDraft()) return 'Deine Meldung ist noch nicht gesendet.';
  if (typeof achvFormHasDraft === 'function' && achvFormHasDraft()) return 'Dein Eintrag ist noch nicht abgeschickt.';
  if (typeof achvReasonHasDraft === 'function' && achvReasonHasDraft()) return 'Dein Grund ist noch nicht abgeschickt.';
  if (state.orgaView === 'certificates' && typeof certVolunteersDirty === 'function' && certVolunteersDirty()) return 'Das Ehrenamt ist noch nicht gespeichert.';
  return '';
}

const teamIsSaving = () => state.activeTab === 'team' && typeof team !== 'undefined' && team.saving;

async function mayLeaveSettings() {
  if (teamIsSaving()) {
    showToast('Speichern läuft noch.');
    return false;
  }
  const unsaved = unsavedWork();
  if (unsaved && !(await askInPage(`${unsaved} Verwerfen?`, 'Verwerfen'))) return false;
  dropLeftDrafts();
  return true;
}

function dropLeftDrafts() {
  if (state.activeTab === 'team' && typeof team !== 'undefined') team.answerDraft = null;
  if (state.activeTab === 'knowledge') knowledge.editing = knowledge.conflict = null;
}

function germanDate(iso) {
  const [year, month, day] = iso.split('-');
  return `${day}.${month}.${year}`;
}

function renderProfileBox(profile) {
  globalThis.appPerf?.frame('settings');
  if (typeof renderAchvSwitch === 'function') renderAchvSwitch(profile);
  const shown = profile.pending || profile;
  dom.profileFirstName.value = shown.firstName;
  dom.profileLastName.value = shown.lastName;
  dom.profileBirthDate.value = shown.birthDate;
  dom.profileBirthDate.max = berlinToday();
  dom.profileBox.dataset.shown = JSON.stringify([dom.profileFirstName.value, dom.profileLastName.value, dom.profileBirthDate.value]);
  // An older backend sends no address, then the field stays away
  dom.emailBox.hidden = typeof profile.email !== 'string';
  dom.profileEmail.value = profile.email || '';
  dom.emailBox.dataset.shown = dom.profileEmail.value;
  dom.profileWithdrawBtn.hidden = !profile.pending;
  dom.profileSaveBtn.textContent = profile.pending ? 'Anfrage ändern' : 'Speichern';
  const decision = profile.lastDecision;
  if (profile.pending) {
    dom.profileStatus.textContent = `Deine Anfrage vom ${formatDate(profile.pending.createdAt.substring(0, 10))} wartet auf die Freigabe. Bis dahin gelten deine bisherigen Daten: ${profile.firstName} ${profile.lastName}${profile.birthDate ? `, geboren am ${germanDate(profile.birthDate)}` : ''}.`;
  } else if (decision) {
    const reason = decision.note ? ` Begründung: ${decision.note}` : '';
    dom.profileStatus.textContent = `Deine letzte Anfrage wurde ${decision.status === 'APPROVED' ? 'freigegeben' : 'abgelehnt'}.${reason}`;
  } else {
    dom.profileStatus.textContent = '';
  }
  // An approved name is the one to show from now on
  if (state.currentUser && (state.currentUser.firstName !== profile.firstName || state.currentUser.lastName !== profile.lastName)) {
    state.currentUser.firstName = profile.firstName;
    state.currentUser.lastName = profile.lastName;
    dom.userName.textContent = profile.firstName;
    renderMeCard();
  }
}

function setProfileBusy(busy) {
  [dom.profileFirstName, dom.profileLastName, dom.profileBirthDate, dom.profileEmail, dom.profileSaveBtn, dom.profileWithdrawBtn].forEach(el => { el.disabled = busy; });
}

// --- The own profile picture ---

// Ranking group youth: no photo, the mascot instead (DECISIONS 35). The server checks the same.
function isYouthMember() {
  return Boolean(state.currentUser) && state.currentUser.rankingGroup === 'YOUTH';
}

function renderProfilePhoto() {
  const me = state.currentUser;
  if (!me) return;
  if (isYouthMember()) dom.photoBox.hidden = true;
  const has = Boolean(state.photos[me.playerId]);
  dom.profilePhotoPreview.innerHTML = avatarHtml({ playerId: me.playerId, name: `${me.firstName} ${me.lastName}`, initials: `${(me.firstName || '').charAt(0)}${(me.lastName || '').charAt(0)}`.toUpperCase() }, 'avatar-big');
  dom.profilePhotoRemoveBtn.hidden = !has;
  dom.profilePhotoBtn.textContent = has ? 'Bild ändern' : 'Bild wählen';
}

// Square from the middle, 128 px, JPEG: a few kilobytes, well below what a request may carry
const PHOTO_SIZE = 128;
const PHOTO_MAX_CHARS = 16000;
// Read without a blob: address, the Content-Security-Policy only allows data: pictures
async function openPhoto(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap, width: bitmap.width, height: bitmap.height };
    } catch {
      // Then the slower way below
    }
  }
  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Das Bild lässt sich nicht öffnen.'));
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Das Bild lässt sich nicht öffnen.'));
    el.src = url;
  });
  return { source: img, width: img.naturalWidth, height: img.naturalHeight };
}

async function shrinkPhoto(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error('Bitte wähle ein Bild.');
  const picture = await openPhoto(file);
  const side = Math.min(picture.width, picture.height);
  if (!side) throw new Error('Das Bild lässt sich nicht öffnen.');
  const canvas = document.createElement('canvas');
  canvas.width = PHOTO_SIZE;
  canvas.height = PHOTO_SIZE;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
  ctx.drawImage(picture.source, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
  if (typeof picture.source.close === 'function') picture.source.close();
  for (const quality of [0.8, 0.65, 0.5, 0.35]) {
    const data = canvas.toDataURL('image/jpeg', quality);
    if (data.length <= PHOTO_MAX_CHARS) return data;
  }
  throw new Error('Das Bild ist zu groß.');
}

async function savePhoto(photo, message) {
  [dom.profilePhotoBtn, dom.profilePhotoRemoveBtn].forEach(el => { el.disabled = true; });
  try {
    const saved = await callApi('setPhoto', { photo });
    // The server confirmed it: shown at once, everywhere
    state.photos = { ...state.photos };
    if (saved.photo) state.photos[saved.playerId] = saved.photo;
    else delete state.photos[saved.playerId];
    renderHeaderAvatar();
    renderProfilePhoto();
    if (Array.isArray(state.sessions)) renderSessions(state.sessions);
    const text = message(saved);
    showToast(text, text.length > 40 ? 8000 : 3000);
  } catch (err) {
    showToast(`Fehler: ${err.message}`, 6000);
  } finally {
    [dom.profilePhotoBtn, dom.profilePhotoRemoveBtn].forEach(el => { el.disabled = false; });
  }
}

dom.profilePhotoBtn.addEventListener('click', () => dom.profilePhotoInput.click());
dom.profilePhotoInput.addEventListener('change', async () => {
  const file = dom.profilePhotoInput.files && dom.profilePhotoInput.files[0];
  dom.profilePhotoInput.value = '';
  if (!file) return;
  let photo;
  try {
    photo = await shrinkPhoto(file);
  } catch (err) {
    showToast(err.message, 6000);
    return;
  }
  await savePhoto(photo, () => 'Bild gespeichert.');
});
dom.profilePhotoRemoveBtn.addEventListener('click', async () => {
  if (await askInPage('Dein Bild entfernen?', 'Entfernen')) savePhoto('', saved => 'Bild entfernt.' + lateNote(saved));
});

// --- The own mascot of young people: figure by hairstyle, hair colour, feather colour, glasses ---

const AVATAR_FIGURES = [['girl', 'Mädchen'], ['boy', 'Junge']];

function avatarChoice() {
  const me = state.currentUser;
  const saved = me && state.avatars[me.playerId];
  return state.avatarDraft || saved || null;
}

function figureHeads(figure) {
  const head = window.BmsAvatar.CATALOG.head;
  return Object.keys(head).filter(id => head[id].figure === figure);
}

// A first tap on a figure starts a whole mascot, so the preview shows something at once
function avatarStart(figure) {
  return { colorId: 'red', faceId: 'none', headId: figureHeads(figure)[0], hairId: 'brown' };
}

function radioHtml(attr, id, label, on, extra = '') {
  return `<button type="button" class="avatar-face${on ? ' is-on' : ''}" role="radio" aria-checked="${on ? 'true' : 'false'}" ${attr}="${esc(id)}"${extra}>${esc(label)}</button>`;
}

function swatchHtml(attr, id, label, hex, on, disabled) {
  return `<button type="button" class="avatar-color${on ? ' is-on' : ''}" role="radio" aria-checked="${on ? 'true' : 'false'}" ${attr}="${esc(id)}" title="${esc(label)}" aria-label="${esc(label)}" style="background:${esc(hex)}"${disabled ? ' disabled' : ''}></button>`;
}

function renderAvatarBox() {
  const A = window.BmsAvatar;
  const me = state.currentUser;
  if (!dom.avatarBox) return;
  dom.avatarBox.hidden = !A || !me || !isYouthMember() || (state.persona === 'live' && !state.avatarsKnown);
  if (dom.avatarBox.hidden) return;
  const saved = state.avatars[me.playerId] || null;
  const choice = avatarChoice();
  const figure = choice && A.CATALOG.head[choice.headId] ? A.CATALOG.head[choice.headId].figure : '';
  dom.avatarPreview.innerHTML = (choice && mascotHtml(choice, 'avatar-big'))
    || '<span class="avatar avatar-big avatar-initials" aria-hidden="true">?</span>';
  dom.avatarFigures.innerHTML = AVATAR_FIGURES.map(([id, label]) => radioHtml('data-figure', id, label, figure === id)).join('');
  dom.avatarHeads.innerHTML = figure
    ? figureHeads(figure).map(id => radioHtml('data-head', id, A.CATALOG.head[id].label, choice.headId === id)).join('')
    : '<span class="settings-note">Erst Mädchen oder Junge wählen.</span>';
  dom.avatarHairs.innerHTML = A.CATALOG.hair.map(h => swatchHtml('data-hair', h.id, h.label, h.hex, choice && choice.hairId === h.id, !choice)).join('');
  dom.avatarColors.innerHTML = A.CATALOG.colors.map(c => swatchHtml('data-color', c.id, c.label, c.hex, choice && choice.colorId === c.id, !choice)).join('');
  dom.avatarFaces.innerHTML = A.CATALOG.pilot.face.map(id =>
    radioHtml('data-face', id, id === 'none' ? 'Keine' : A.CATALOG.face[id].label, (choice ? choice.faceId : 'none') === id, choice ? '' : ' disabled')).join('');
  const changed = Boolean(state.avatarDraft) && JSON.stringify(state.avatarDraft) !== JSON.stringify(saved);
  // One line at a time: the preview keeps its height, so it never slides over the choice that was just tapped
  dom.avatarTitle.hidden = changed;
  dom.avatarDirty.hidden = !changed;
  dom.avatarSaveBtn.disabled = !changed;
  dom.avatarRemoveBtn.hidden = !saved;
}

// One handler for all choices: each button names the one part it changes
dom.avatarBox.addEventListener('click', event => {
  const button = event.target.closest('[data-figure], [data-head], [data-hair], [data-color], [data-face]');
  if (!button || button.disabled) return;
  const current = avatarChoice();
  if (button.dataset.figure) {
    const head = current && window.BmsAvatar.CATALOG.head[current.headId];
    if (head && head.figure === button.dataset.figure) return;
    state.avatarDraft = current ? { ...current, headId: figureHeads(button.dataset.figure)[0] } : avatarStart(button.dataset.figure);
  } else if (current) {
    const part = button.dataset.head ? { headId: button.dataset.head } : button.dataset.hair ? { hairId: button.dataset.hair }
      : button.dataset.color ? { colorId: button.dataset.color } : { faceId: button.dataset.face };
    state.avatarDraft = { ...current, ...part };
  }
  renderAvatarBox();
  // All choices are drawn anew, the keyboard goes on where it was
  const [part, id] = Object.entries(button.dataset)[0];
  dom.avatarBox.querySelector(`[data-${part}="${id}"]`)?.focus({ preventScroll: true });
});

// The red header keeps its place while a page scrolls. What stays below it, like the preview of the mascot, needs to
// know how high it is: large text makes it higher.
const appHeader = document.querySelector('header.app-header');
new ResizeObserver(() => document.documentElement.style.setProperty('--head-height', `${Math.floor(appHeader.getBoundingClientRect().height)}px`)).observe(appHeader);

async function saveAvatar(avatar, message) {
  [dom.avatarSaveBtn, dom.avatarRemoveBtn].forEach(el => { el.disabled = true; });
  try {
    const saved = await callApi('setAvatar', avatar || { colorId: '' });
    state.avatars = { ...state.avatars };
    if (saved.avatar) state.avatars[saved.playerId] = saved.avatar;
    else delete state.avatars[saved.playerId];
    state.avatarDraft = null;
    renderHeaderAvatar();
    renderProfilePhoto();
    if (Array.isArray(state.sessions)) renderSessions(state.sessions);
    showToast(message);
  } catch (err) {
    showToast(`Fehler: ${err.message}`, 6000);
  } finally {
    renderAvatarBox();
  }
}

dom.avatarSaveBtn.addEventListener('click', () => {
  if (state.avatarDraft) saveAvatar(state.avatarDraft, 'Maskottchen gespeichert.');
});
dom.avatarRemoveBtn.addEventListener('click', async () => {
  if (await askInPage('Dein Maskottchen entfernen?', 'Entfernen')) saveAvatar(null, 'Maskottchen entfernt.');
});

async function loadProfileBox() {
  const isLatest = appPerf.guard('loadProfileBox');
  dom.profileBox.hidden = false;
  // The pictures need a backend that knows them
  dom.photoBox.hidden = (state.persona === 'live' && !state.photosKnown) || isYouthMember();
  renderProfilePhoto();
  state.avatarDraft = null;
  renderAvatarBox();
  const reuse = state.profileReady?.() && !profileIsDirty();
  if (!reuse) clearProfileFields();
  else appPerf.frame('settings');
  dom.profileStatus.textContent = reuse ? 'Letzter Stand · wird geprüft …' : 'Lade …';
  setProfileBusy(true);
  try {
    const profile = await callApi('getProfile');
    if (!isLatest()) return;
    renderProfileBox(profile);
    state.profileReady = appPerf.guard('shownProfile', true);
    setProfileBusy(false);
  } catch (err) {
    if (!isLatest()) return;
    // The app can be newer than the backend, then there is nothing to offer yet
    if (['INVALID_ACTION','UNKNOWN_ACTION','FORBIDDEN','FEATURE_OFF'].includes(err.code)) {
      state.profileReady = null;
      clearProfileFields();
      dom.profileBox.hidden = true;
    }
    else dom.profileStatus.textContent = `Fehler: ${err.message}`;
  }
}

async function submitProfile(action, data, message) {
  setProfileBusy(true);
  try {
    // Always shows what the server has stored
    renderProfileBox(await callApi(action, data));
    showToast(message);
  } catch (err) {
    showToast(`Fehler: ${err.message}`, 6000);
  }
  setProfileBusy(false);
}

// One button for all of "Meine Daten": name and birth date go to the admins, the e-mail address counts at once.
// The values are taken first, every answer of the server would otherwise overwrite what was typed.
dom.profileSaveBtn.addEventListener('click', async () => {
  if (dom.profileSaveBtn.disabled) return;
  const values = { firstName: dom.profileFirstName.value, lastName: dom.profileLastName.value, birthDate: dom.profileBirthDate.value };
  const email = dom.profileEmail.value.trim();
  const dataChanged = dom.profileBox.dataset.shown !== JSON.stringify([values.firstName, values.lastName, values.birthDate]);
  const emailChanged = !dom.emailBox.hidden && email !== (dom.emailBox.dataset.shown || '');
  if (!dataChanged && !emailChanged) {
    showToast('Nichts geändert.');
    return;
  }
  setProfileBusy(true);
  const done = [];
  try {
    let profile = null;
    if (dataChanged) {
      profile = await callApi('requestProfileChange', values);
      done.push('Anfrage an die Admins geschickt.');
    }
    if (emailChanged) {
      profile = await callApi('setEmail', { email: email });
      done.push(profile.email ? 'E-Mail gespeichert.' : 'E-Mail entfernt.');
    }
    // Always shows what the server has stored
    renderProfileBox(profile);
    showToast(done.join(' '));
  } catch (err) {
    showToast(`${done.length ? done.join(' ') + ' ' : ''}Fehler: ${err.message}`, 6000);
  }
  setProfileBusy(false);
});
dom.profileWithdrawBtn.addEventListener('click', () => submitProfile('withdrawProfileRequest', {}, 'Anfrage zurückgezogen.'));

// In the demo there is no real device, the switch only shows how the page behaves
function pushIsAvailable() {
  if (state.persona !== 'live') return true;
  return Boolean(cfg.vapidPublicKey) && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function currentPushSubscription() {
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

async function loadNotificationBox() {
  const isLatest = appPerf.guard('loadNotificationBox');
  // Without a key the feature is not switched on yet and nothing is offered
  if (state.persona === 'live' && !cfg.vapidPublicKey) {
    dom.notificationBox.hidden = true;
    return;
  }
  dom.notificationBox.hidden = false;
  dom.notificationCategories.replaceChildren();
  dom.notificationToggleBtn.hidden = true;
  document.getElementById('notificationValue').textContent = '';
  if (!pushIsAvailable()) {
    dom.notificationStatus.textContent = 'Auf diesem Gerät nicht möglich. Auf dem iPhone geht es nur in der über Safari installierten App, siehe Anleitung.';
    return;
  }
  // The last known state at once, the fresh one replaces it (AT-002: it took 15-20 seconds every time)
  const known = readNotificationCache();
  if (known) {
    state.notificationSettings = known.settings;
    renderNotificationBox(known.settings, known.on);
  }
  else dom.notificationStatus.textContent = 'Lade …';
  try {
    const { settings, activeDevices } = await callApi('getNotificationSettings');
    const subscription = state.persona === 'live' ? await currentPushSubscription() : null;
    if (!isLatest()) return;
    const on = state.persona === 'live' ? Boolean(subscription) : activeDevices > 0;
    writeNotificationCache(settings, on);
    // Drawn against the old state first, so choices made meanwhile stay; then the server's state is the base
    renderNotificationBox(settings, on);
    state.notificationSettings = settings;
    renderNotificationDirty();
    // A phone can change hands: what this browser receives always belongs to whoever is signed in here. Sent in
    // the background and only when it is new for this person or the server knows no device of theirs, no longer
    // a write under the lock before the switches show.
    if (subscription) {
      const json = subscription.toJSON();
      const mark = `${state.currentUser?.playerId || ''}|${json.endpoint}`;
      if (storedPushMark() !== mark || !(activeDevices > 0)) {
        callApi('savePushSubscription', { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth }, { quiet: true })
          .then(() => storePushMark(mark), () => {});
      }
    }
  } catch (err) {
    if (!isLatest()) return;
    dom.notificationStatus.textContent = known ? `Nicht aktualisiert: ${err.message}` : `Fehler: ${err.message}`;
  }
}

// Only on/off per kind, nothing personal; per person, a shared phone shows nobody else's choice
const NOTIFICATION_CACHE_KEY = 'bms_notification_settings';
const PUSH_MARK_KEY = 'bms_push_saved';

function readNotificationCache() {
  try {
    const stored = JSON.parse(localStorage.getItem(NOTIFICATION_CACHE_KEY) || 'null');
    return stored && stored.playerId === state.currentUser?.playerId ? stored : null;
  } catch {
    return null;
  }
}

function writeNotificationCache(settings, on) {
  try {
    localStorage.setItem(NOTIFICATION_CACHE_KEY, JSON.stringify({ playerId: state.currentUser?.playerId, settings, on }));
  } catch {
    // Then the next opening waits for the server again
  }
}

function storedPushMark() {
  try {
    return localStorage.getItem(PUSH_MARK_KEY) || '';
  } catch {
    return '';
  }
}

function storePushMark(mark) {
  try {
    localStorage.setItem(PUSH_MARK_KEY, mark);
  } catch {
    // Then it is sent again next time, which does no harm
  }
}

// The switches only change what is shown; one button saves them together, like the automatic sign-ups
function notificationChoices() {
  const choices = {};
  dom.notificationCategories.querySelectorAll('input[data-kind]').forEach(input => {
    choices[input.dataset.kind] = input.checked;
  });
  return choices;
}

function notificationsDirty() {
  const saved = state.notificationSettings || {};
  return Object.entries(notificationChoices()).some(([key, value]) => value !== (saved[key] === true));
}

function renderNotificationDirty() {
  const dirty = notificationsDirty();
  dom.notificationDirty.hidden = !dirty;
  dom.saveNotificationsBtn.disabled = !dirty;
}

dom.saveNotificationsBtn.addEventListener('click', async () => {
  const choices = notificationChoices();
  dom.saveNotificationsBtn.disabled = true;
  dom.saveNotificationsBtn.setAttribute('aria-busy', 'true');
  try {
    const saved = await callApi('setNotificationSettings', { settings: choices });
    state.notificationSettings = saved.settings;
    writeNotificationCache(saved.settings, true);
    dom.notificationCategories.querySelectorAll('input[data-kind]').forEach(input => {
      input.checked = saved.settings[input.dataset.kind] === true;
    });
    showToast('Benachrichtigungen gespeichert ✓');
  } catch (err) {
    // The choices stay on screen and stay marked as not saved
    showToast(`Fehler: ${err.message}`, 6000);
  }
  dom.saveNotificationsBtn.removeAttribute('aria-busy');
  renderNotificationDirty();
});

// On or off in one row: the text first, below it a grey line if there is one, the switch on the right. The whole row reacts
function switchRow(text, checked, note) {
  const row = document.createElement('label');
  row.className = 'switch-row';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.className = 'switch-input';
  input.checked = checked;
  const label = document.createElement('span');
  label.className = 'switch-text';
  if (note) label.innerHTML = `<strong>${esc(text)}</strong><small>${esc(note)}</small>`;
  else label.textContent = text;
  const track = document.createElement('span');
  track.className = 'switch-track';
  track.setAttribute('aria-hidden', 'true');
  row.append(label, input, track);
  return { row, input };
}

function renderNotificationBox(settings, on) {
  const denied = state.persona === 'live' && Notification.permission === 'denied';
  // The switch shows on or off itself, the status line only speaks when something blocks it
  dom.notificationStatus.textContent = denied
    ? 'Du hast Benachrichtigungen für diese App abgelehnt. Erlauben kannst du sie nur in den Einstellungen deines Handys.'
    : '';
  dom.notificationToggleBtn.hidden = denied;
  dom.notificationToggleBtn.setAttribute('aria-checked', String(on));
  dom.notificationToggleBtn.dataset.on = String(on);
  document.getElementById('notificationValue').textContent = denied ? 'Abgelehnt' : on ? 'Ein' : 'Aus';
  // Choices not saved yet survive a fresh answer of the server
  const pending = notificationsDirty() ? notificationChoices() : {};
  dom.notificationCategories.replaceChildren();
  dom.saveNotificationsBtn.hidden = !on;
  if (!on) {
    dom.notificationDirty.hidden = true;
    return;
  }
  const role = state.currentUser?.role;
  Object.keys(NOTIFICATION_LABELS)
    .filter(key => (key !== 'TRAINER_ALERT' || role === 'ORGANIZER' || role === 'ADMIN') && (key !== 'SYSTEM_ALERT' || role === 'ADMIN') &&
      (key !== 'TEAM' || featureOn('mannschaft')))
    .forEach(key => {
      const { row, input } = switchRow(NOTIFICATION_LABELS[key], key in pending ? pending[key] : settings[key] === true);
      input.dataset.kind = key;
      input.addEventListener('change', renderNotificationDirty);
      dom.notificationCategories.append(row);
    });
  renderNotificationDirty();
}

async function switchPushOn() {
  if (state.persona !== 'live') return callApi('savePushSubscription', {});
  if (await Notification.requestPermission() !== 'granted') throw apiError('PUSH_NOT_ALLOWED');
  const registration = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(cfg.vapidPublicKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const json = subscription.toJSON();
  try {
    return await callApi('savePushSubscription', { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth });
  } catch (err) {
    // Without the server's acknowledgement the device must not look switched on
    await subscription.unsubscribe();
    throw err;
  }
}

async function switchPushOff() {
  if (state.persona !== 'live') return callApi('removePushSubscription', {});
  const subscription = await currentPushSubscription();
  if (!subscription) return null;
  await callApi('removePushSubscription', { endpoint: subscription.endpoint });
  return subscription.unsubscribe();
}

dom.notificationToggleBtn.addEventListener('click', async () => {
  dom.notificationToggleBtn.disabled = true;
  try {
    if (dom.notificationToggleBtn.dataset.on === 'true') await switchPushOff();
    else await switchPushOn();
  } catch (err) {
    showToast(err.code === 'PUSH_NOT_ALLOWED' ? 'Benachrichtigungen wurden nicht erlaubt.' : `Fehler: ${err.message}`, 6000);
  }
  dom.notificationToggleBtn.disabled = false;
  await loadNotificationBox();
});
// --- Installing the app ---
// Only some browsers let a page start the installation, and only they fire this event. The others get
// the step that works there. iPhones keep the storage of the app apart from Safari, so a new code is needed.
let installPrompt = null;

function installIsRunningAsApp() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

// The demo shows the welcome page of an iPhone on any device (person picker). An iPad says it is a Mac.
function isIphone() {
  return state.persona === 'neuIphone' || /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function installHintText() {
  const agent = navigator.userAgent;
  if (installPrompt) return 'Nutze das Training als App auf deinem Gerät, mit eigenem Symbol und ohne Browserleiste.';
  if (isIphone()) {
    return 'Als App nutzen: In Safari auf „Teilen“ tippen, dann „Zum Home-Bildschirm“. In der App meldest du dich neu an und brauchst dafür einen neuen Einladungscode.';
  }
  if (/Android/.test(agent) && /Firefox/.test(agent)) return 'Als App nutzen: In Firefox geht das über das Browser-Menü, die Anleitung zeigt die Schritte.';
  return '';
}

function installHintWasClosed() {
  try {
    return localStorage.getItem(INSTALL_HINT_CLOSED_KEY) === '1';
  } catch {
    return false;
  }
}

function renderInstallHint() {
  const running = installIsRunningAsApp();
  const text = running ? '' : installHintText();
  dom.installText.textContent = text;
  dom.installBox.hidden = !text || installHintWasClosed();
  dom.installBtn.hidden = !installPrompt;
  dom.installGearBtn.hidden = running || !installPrompt;
  if (!dom.welcomeBody.hidden) drawWelcome();
}

async function startInstall() {
  if (!installPrompt) return;
  const prompt = installPrompt;
  // Works only once, the browser offers it again on a later visit if it was declined
  installPrompt = null;
  await prompt.prompt();
  await prompt.userChoice;
  renderInstallHint();
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  renderInstallHint();
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  renderInstallHint();
});
dom.installBtn.addEventListener('click', startInstall);
dom.installGearBtn.addEventListener('click', startInstall);
dom.welcomeInstallBtn.addEventListener('click', startInstall);
dom.installCloseBtn.addEventListener('click', () => {
  try {
    localStorage.setItem(INSTALL_HINT_CLOSED_KEY, '1');
  } catch {
    // Then it comes back on the next visit
  }
  dom.installBox.hidden = true;
});
renderInstallHint();

dom.settingsViewGroup.addEventListener('change', async event => {
  const view = event.target.value;
  dom.settingsViewGroup.disabled = true;
  try {
    const saved = await callApi('setSessionView', { view });
    state.currentUser.sessionView = saved.sessionView;
    showToast(`Angezeigte Trainings: ${SESSION_VIEW_LABELS[saved.sessionView] || saved.sessionView}`);
    // Saved: fold the choice away again, the line above names it
    setSessionViewOpen(false);
    await loadSessions();
    if (document.getElementById('tab-preferences').classList.contains('active')) await loadPreferences();
  } catch (err) {
    showToast(`Fehler: ${err.message}`, 6000);
  } finally {
    // Always shows what the server has stored
    syncSettingsDialog();
    dom.settingsViewGroup.disabled = false;
  }
});

// User Personal Rank in Current Year
async function loadPlayerRank() {
  if (!dom.playerRankSummary || !state.currentUser) return;
  try {
    // The app can be newer than the backend, then the old card stays
    let active = false;
    await cachedRead('getProgress', {}, progress => {
      active = Boolean(progress && progress.active);
      // With the new scoring Mein Fortschritt shows everything itself, the old card goes
      if (active) dom.playerRankSummary.innerHTML = '';
    }).catch(() => null);
    if (active) return;
    const currentYear = String(new Date().getFullYear());
    await cachedRead('getLeaderboard', { seasonYear: currentYear }, data => {
      state.leaderboard = data.standings || [];
      renderPlayerRankSummary(state.leaderboard, currentYear);
    }, { slot: 'rankCard' });
  } catch (err) {
    console.warn('Ranglisten-Platzierung konnte nicht geladen werden:', err);
  }
}

function renderPlayerRankSummary(standings, currentYear) {
  if (!dom.playerRankSummary) return;
  const myId = state.currentUser ? state.currentUser.playerId : null;
  const myEntry = standings.find(s => s.playerId === myId);

  const medal = myEntry ? medalFor(myEntry.rank) : '';
  const icon = medal ? `<span class="orga-icon" aria-hidden="true">${medal}</span>` : ico(myEntry ? 'award' : 'trophy', 'orga-icon');
  const visits = `${myEntry ? myEntry.points : 0} ${myEntry?.points === 1 ? 'Teilnahme' : 'Teilnahmen'}`;

  dom.playerRankSummary.innerHTML = `
    <div class="orga-rows"><button id="openLeaderboardCard" class="orga-menu-item" type="button" aria-label="Rangliste öffnen. Deine Platzierung: ${myEntry ? `Platz ${esc(myEntry.rank)} mit ${esc(visits)}` : 'Noch keine Wertung'}">
      ${icon} Deine Trainingswertung ${currentYear}<span>${myEntry ? `Platz ${esc(myEntry.rank)}` : 'Noch keine Wertung'} · ${esc(visits)}</span></button></div>
  `;
  dom.playerRankSummary.querySelector('#openLeaderboardCard').addEventListener('click', openLeaderboard);
}

function formatDate(isoDate) {
  const [yyyy, mm, dd] = isoDate.split('-');
  const dateObj = new Date(`${isoDate}T12:00:00`);
  const weekdays = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const dayName = weekdays[dateObj.getDay()];
  return `${dayName} ${dd}.${mm}.${yyyy}`;
}

// --- The training week on the start page (DECISIONS 22, docs/ux/WOCHENANSICHT-VORSCHLAG.md) ---

function shortDate(isoDate) {
  return formatDate(isoDate).slice(0, 9);
}

function guestText(session) {
  const g = Number(session.guestCount) || 0;
  return g > 0 ? ` + ${g}\u00a0${g === 1 ? 'Gast' : 'Gäste'}` : '';
}

function countText(session) {
  const n = Number(session.confirmedCount) || 0;
  return `${n}\u00a0${n === 1 ? 'Zusage' : 'Zusagen'}${guestText(session)}`;
}

// Two states from the server, nothing when it sends none (past, canceled, older backend). Never red by guess.
// Only the symbol, plain grey or red and struck through (DECISIONS 51), the words are for screen readers.
function keyIconHtml(session) {
  if (session.keyCovered !== true && session.keyCovered !== false) return '';
  const label = session.keyCovered ? 'Schlüssel dabei' : 'Kein Schlüssel dabei';
  return `<span class="wk-key ${session.keyCovered ? 'wk-key-yes' : 'wk-key-no'}" title="${label}"><span class="wk-key-icon" role="img" aria-label="${label}">${ico('key')}</span></span>`;
}

// --- Profile pictures: round, the own one in the header, the sign-ups on the card ---

// A member without a picture gets the initials in a circle
function avatarHtml(person, cls = '') {
  const photo = person && state.photos[person.playerId];
  const name = person && person.name ? person.name : '';
  if (photo) return `<img class="avatar ${cls}" src="${esc(photo)}" alt="${esc(name)}" title="${esc(name)}" loading="lazy" decoding="async">`;
  const mascot = person && mascotHtml(state.avatars[person.playerId], cls, name);
  if (mascot) return mascot;
  return `<span class="avatar avatar-initials ${cls}" title="${esc(name)}" aria-label="${esc(name)}">${esc(person && person.initials ? person.initials : '?')}</span>`;
}

// Picture and name of a member in the lists of Orga
function memberLine(member, options = {}) {
  const name = fullName(member);
  const line = personRow({ playerId: member.playerId, name, initials: nameInitials(name) }, { tag: 'span', ...options });
  Object.assign(line.children[0].dataset, { photoOf: member.playerId, photoName: name });
  return line;
}

// The pictures may arrive after the list: only they are drawn again, an open member file stays as it is
function drawMemberPhotos() {
  document.querySelectorAll('[data-photo-of]').forEach(spot => {
    const { photoOf, photoName } = spot.dataset;
    spot.innerHTML = avatarHtml({ playerId: photoOf, name: photoName, initials: nameInitials(photoName) });
  });
}

// A small card stays one row high: five heads, then the number of the others (DECISIONS 51)
const FACES_ON_SMALL_CARD = 5;

// Yourself first, the others in the order of their sign-ups. All names are on the session page.
function facesHtml(session, size) {
  const signups = Array.isArray(session.signups) ? session.signups : [];
  if (signups.length === 0) return '';
  // Erfolge am Avatar: on the big card the ring shows level, cup, stars and streak, a tap opens the page
  if (size === 'big' && window.BmsRing && signups.some(p => p.achv)) return ringFacesHtml(signups);
  const ownId = state.currentUser?.playerId;
  const people = [...signups.filter(p => p.playerId === ownId), ...signups.filter(p => p.playerId !== ownId)];
  const shown = size === 'big' ? people : people.slice(0, FACES_ON_SMALL_CARD);
  const rest = people.length - shown.length;
  const more = rest > 0
    ? `<span role="listitem"><span class="avatar avatar-initials wk-more" aria-hidden="true">+${rest}</span><span class="sr-only">und ${rest} weitere ${rest === 1 ? 'Zusage' : 'Zusagen'}</span></span>` : '';
  return `<div class="wk-faces" role="list" aria-label="Zusagen">${shown.map(p => `<span role="listitem">${avatarHtml(p)}</span>`).join('')}${more}</div>`;
}

const RING_ON_CARD = 84;
// Where somebody has swiped to stays, also when the week is drawn again
const ringScroll = new Map();

// Yourself first, then the highest level first, without a ring at the end (user decision 24.12.2026).
// On the same level the order of the sign-ups stays.
function ringOrder(signups, ownId) {
  const rank = p => (p.playerId === ownId ? 100 : Number(p.achv && p.achv.level) || 0);
  return signups.slice().sort((a, b) => rank(b) - rank(a));
}

// First names, with the initial of the last name when two are called the same
function ringName(person, signups) {
  const parts = p => String(p.name || '').trim().split(/\s+/);
  const [first, ...rest] = parts(person);
  const twice = signups.some(p => p !== person && parts(p)[0] === first);
  return twice && rest.length ? `${first} ${rest[rest.length - 1].charAt(0)}.` : first;
}

function ringFacesHtml(signups) {
  const ownId = state.currentUser ? state.currentUser.playerId : null;
  const items = ringOrder(signups, ownId).map(p => {
    const name = p.name || '';
    const label = `<span class="ring-name" aria-hidden="true">${esc(p.playerId === ownId ? 'Du' : ringName(p, signups))}</span>`;
    if (!p.achv) return `<span role="listitem"><span class="ring-plain">${avatarHtml(p)}</span>${label}</span>`;
    const ring = window.BmsRing.html(p.achv, avatarHtml(p, 'avatar-in-ring'), RING_ON_CARD);
    return `<span role="listitem"><button class="ring-btn" type="button" data-player="${esc(p.playerId)}" aria-label="${esc(`${name} ansehen: ${window.BmsRing.describe(p.achv)}`)}">${ring}${label}</button></span>`;
  });
  return `<div class="wk-rings" role="list" aria-label="Zusagen">${items.join('')}</div>`;
}

// The card has its width only once it is on the page: then the old place comes back and the hint shows if needed
function wireRingRow(card, sessionId) {
  const row = card.querySelector('.wk-rings');
  if (!row) return;
  requestAnimationFrame(() => {
    row.scrollLeft = ringScroll.get(sessionId) || 0;
    const hint = card.querySelector('.wk-swipe');
    if (hint) hint.hidden = row.scrollWidth <= row.clientWidth + 1;
    row.addEventListener('scroll', () => ringScroll.set(sessionId, row.scrollLeft), { passive: true });
  });
}

// The mascot of the pilot: the coloured base picture, glasses on top as SVG on the same 256 area.
// Only catalog values get here (BmsAvatar.normalize), so the markup never carries anything from outside.
// Small circles (cards, header) show the head view, the whole figure would be too small to see there.
function mascotHtml(avatar, cls = '', name = '') {
  const view = /\bavatar-big\b/.test(cls) ? 'full' : 'head';
  const A = window.BmsAvatar;
  if (!A || !avatar || !avatar.headId) return '';
  const pilot = A.CATALOG.pilot;
  const head = A.CATALOG.head[avatar.headId];
  const config = A.normalize({ colorId: avatar.colorId, faceId: pilot.face.includes(avatar.faceId) ? avatar.faceId : 'none',
    headId: head && head.figure ? avatar.headId : 'none', hairId: avatar.hairId });
  if (!config) return '';
  const layers = A.layers(config, view).map(l => l.kind === 'base'
    ? `<img src="${esc(A.baseSrc(config, view === 'head' ? 'avatar/v1/head/' : 'avatar/v1/'))}" alt="" loading="lazy" decoding="async" draggable="false">`
    : l.markup).join('');
  const label = name ? ` role="img" title="${esc(name)}" aria-label="${esc(name)}"` : ' aria-hidden="true"';
  // In the head view the feathers barely show, so the circle carries the colour: that is what tells members apart
  const tint = view === 'head' ? ` style="background:color-mix(in srgb, ${esc(A.colorHex(config.colorId))} 55%, #fff)"` : '';
  return `<span class="avatar avatar-mascot ${cls}"${label}${tint}>${layers}</span>`;
}

// Top of Ich: picture, mascot or initials with the full name. Always drawn together with the header.
function renderMeCard() {
  const me = state.currentUser;
  const name = me ? `${me.firstName} ${me.lastName}`.trim() : '';
  document.getElementById('meName').textContent = name;
  document.getElementById('meCardHint').textContent = isYouthMember() ? 'Maskottchen und Profildaten' : 'Bild und Profildaten';
  document.getElementById('meAvatar').innerHTML = me ? avatarHtml({ playerId: me.playerId, name, initials: `${(me.firstName || '').charAt(0)}${(me.lastName || '').charAt(0)}`.toUpperCase() }) : '';
  if (!me) document.getElementById('mePrefValue').textContent = '';
}

function renderHeaderAvatar() {
  renderMeCard();
  const me = state.currentUser;
  const photo = me && state.photos[me.playerId];
  const mascot = me && !photo && mascotHtml(state.avatars[me.playerId], 'avatar-head');
  dom.userAvatar.replaceChildren();
  if (mascot) {
    dom.userAvatar.innerHTML = mascot;
  } else if (photo) {
    const img = document.createElement('img');
    img.className = 'avatar avatar-head';
    img.src = photo;
    img.alt = '';
    dom.userAvatar.append(img);
  } else {
    dom.userAvatar.innerHTML = ico('user');
  }
}

// Every member sees the pictures of the others. They stay in memory only, never in the stored reads.
async function loadPhotos() {
  try {
    await cachedRead('getPhotos', {}, data => {
      state.photos = (data && data.photos) || {};
      // An older backend sends no avatars: then the pilot stays hidden
      state.avatarsKnown = Boolean(data && data.avatars);
      state.avatars = (data && data.avatars) || {};
      state.photosKnown = true;
      if (dom.photoBox) dom.photoBox.hidden = false;
      renderHeaderAvatar();
      renderProfilePhoto();
      renderAvatarBox();
      drawMemberPhotos();
      if (state.detailSessionId) drawPeople();
      else if (Array.isArray(state.sessions)) renderSessions(state.sessions);
    });
  } catch {
    // An older backend has no pictures: initials and the symbol stay
  }
}

// Variant B (wish of the operator): on the cards the sign-up shows as a green edge, the words only for screen readers
function signedUpText(session) {
  return session.myRegistration === 'CONFIRMED' ? 'Du hast zugesagt' : 'Du hast nicht zugesagt';
}

function sessionStateText(session, long) {
  if (session.status === 'CANCELED') return { cls: 'wk-off', text: 'Abgesagt' };
  if (session.status === 'CLOSING') return { cls: 'wk-off', text: 'Wird abgeschlossen' };
  if (session.status === 'CLOSED') return { cls: 'wk-off', text: 'Abgeschlossen' };
  if (session.myRegistration === 'CONFIRMED') return { cls: 'wk-yes', text: long ? '✓ Du hast zugesagt' : '✓ zugesagt' };
  return { cls: 'wk-no', text: long ? '○ Du hast nicht zugesagt' : 'nicht zugesagt' };
}

// One button. It sends the target state, so an old picture from the cache cannot send the opposite.
function registrationButtonHtml(session) {
  if (!canChangeRegistration_(session, berlinToday())) return '';
  // Until 29.12. the Teilnehmerliste in the sheet decides, a session without its column waits for it
  if (session.signupWaits === 'NOT_IN_SHEET') return '<span class="wk-wait">Zusage ab Wochenbeginn</span>';
  // While a sign-up is on its way the button already offers the way back, also after a reload of the list
  const target = registrationTarget_(wishedRegistration(session.sessionId, session.myRegistration));
  return `<button class="btn wk-btn ${target === 'CONFIRMED' ? 'wk-join' : 'wk-leave'}" type="button" data-target="${target}" data-reg-session="${esc(session.sessionId)}">${registrationLabel(target)}</button>`;
}

function attendanceLinkHtml(session) {
  if (!session.attendance || session.attendance.windowState !== 'OPEN') return '';
  return `<span class="wk-attend">Wer war da? ${ico('chev')}</span>`;
}

function weekCard(session, size, tag) {
  const card = document.createElement('article');
  const state = sessionStateText(session, size === 'big');
  const struck = session.status === 'CANCELED' ? ' wk-struck' : '';
  const signedUp = session.status === 'OPEN' && session.myRegistration === 'CONFIRMED';
  card.className = `wk-card wk-${size}${session.status !== 'OPEN' ? ' wk-closed' : ''}${signedUp ? ' wk-in' : ''}`;
  // Closed or canceled sessions still say so in words, the own sign-up only as the edge
  const stateHtml = session.status === 'OPEN'
    ? `<span class="sr-only">${esc(signedUpText(session))}</span>`
    : `<span class="${state.cls}">${esc(state.text)}</span>`;
  // The start is enough on the cards, the session page shows the end too
  const time = `ab ${esc(session.startLocal)}`;
  if (size === 'big') {
    const where = sessionWhere(session).join(' · ');
    const n = Number(session.confirmedCount) || 0;
    card.innerHTML = `
      <span class="wk-tag${tag === 'Heute' ? ' wk-today' : ''}">${esc(tag)}</span>
      ${keyIconHtml(session) ? `<div class="wk-corner">${keyIconHtml(session)}</div>` : ''}
      <div class="wk-when${struck}">${esc(shortDate(session.dateLocal))} · ${time}</div>
      <div class="wk-where">${hallChipHtml(session.venue)}${where ? `<span>${where}</span>` : ''}</div>
      ${trainerChipHtml(session) ? `<div class="wk-trainer">${trainerChipHtml(session)}</div>` : ''}
      <div class="wk-state">${stateHtml}</div>
      ${registrationButtonHtml(session)}
      ${attendanceLinkHtml(session)}
      <div class="wk-count-row"><span class="wk-count"><strong>${n}</strong> ${n === 1 ? 'Zusage' : 'Zusagen'}${esc(guestText(session))}</span><span class="wk-swipe" aria-hidden="true" hidden>wischen →</span></div>
      ${facesHtml(session, 'big')}
    `;
  } else {
    // A line break comes after a dot, never before one, and never between a number and its word
    const facts = [esc(session.venue), session.audience === 'YOUTH' ? 'Jugend' : '', groupLabel(session), esc(countText(session)),
      session.status === 'OPEN' ? '' : stateHtml, session.needsTrainer === true ? '<span class="wk-warn">kein Trainer</span>' : ''].filter(Boolean);
    card.innerHTML = `
      <div class="wk-text">
        <div class="wk-l1${struck}">${esc(shortDate(session.dateLocal))} · ${time}</div>
        <div class="wk-l2">${facts.join('&nbsp;· ')}${session.status === 'OPEN' ? stateHtml : ''}</div>
      </div>
      <div class="wk-side">${keyIconHtml(session)}${registrationButtonHtml(session)}</div>
      ${facesHtml(session)}
    `;
  }
  wireWeekCard(card, session);
  return card;
}

function pastRow(session) {
  const row = document.createElement('div');
  const open = session.attendance && session.attendance.windowState === 'OPEN';
  row.className = 'wk-past';
  // Until 09:00 the next morning one still signs up or declines (DECISIONS 28)
  const late = canChangeRegistration_(session, berlinToday());
  const what = session.status === 'CANCELED' ? 'abgesagt' : late ? `Zusage bis ${formatDeadline(session.signupUntil)}` : 'vorbei';
  row.innerHTML = `
    <span>${esc(shortDate(session.dateLocal))} · ${esc(session.startLocal)} · ${esc(what)}${late && session.myRegistration === 'CONFIRMED' ? ' · <span class="wk-yes">✓ dabei</span>' : ''}</span>
    ${late ? registrationButtonHtml(session) : `<span class="wk-past-link">${open ? 'Wer war da?' : 'Details'} ${ico('chev')}</span>`}
  `;
  if (open && session.attendance.deadline) row.title = `Eintragen bis ${formatDeadline(session.attendance.deadline)}`;
  wireWeekCard(row, session);
  return row;
}

// The card opens the session page, only the button saves. Never both on one tap.
function wireWeekCard(card, session) {
  card.dataset.clickable = 'true';
  card.dataset.weekSession = session.sessionId;
  card.tabIndex = 0;
  card.setAttribute('aria-label', `Details zu ${formatDate(session.dateLocal)}, ${session.startLocal} Uhr`);
  card.addEventListener('click', event => {
    if (event.target.closest('button, a')) return;
    openSession(session.sessionId);
  });
  card.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target === card) openSession(session.sessionId);
  });
  const button = card.querySelector('[data-target]');
  if (button) button.addEventListener('click', () => saveRegistration(button, session));
  card.querySelectorAll('[data-player]').forEach(ring => ring.addEventListener('click', () => openPlayerPage(ring.dataset.player)));
  wireRingRow(card, session.sessionId);
}

// Sign-ups one after the other without waiting (AT-001, a member ticks three trainings in a row). Each click goes into
// a queue and is sent in turn: the server writes under its lock anyway, and one at a time no request waits there
// for long. The button changes at once and stays free, the last tap counts. That something is still being saved says the
// shuttle ("Wird gespeichert …"), from the first tap until the server has everything. Edge, count and faces of the card
// show the sign-up only once the server has confirmed it (AGENTS.md, rule 10). The answer replaces the card. Where it
// cannot, the week is loaded once when the queue is empty, not once per click.
async function saveRegistration(button, session) {
  try {
    // The version of the state this button shows, kept up to date by every answer of the server
    const shown = (state.sessions || []).find(s => s.sessionId === session.sessionId) || session;
    const run = queueRegistration(session.sessionId, button.dataset.target, shown.myRegistrationVersion);
    const entry = state.regPending.get(session.sessionId);
    const res = await run;
    // Its page was opened in the meantime
    if (!entry.page) await savedOnPage(session.sessionId, res);
  } catch {
    // The queue has shown the message and drawn the button again
  }
}

// expectedVersion: what the button was drawn from. The server refuses a tap on an old picture (REGISTRATION_CONFLICT).
// The same session again while it is on its way: only the wish changes, the answer is the one for the last wish.
const DOUBLE_TAP_MS = 400;
function queueRegistration(sessionId, target, expectedVersion) {
  const open = state.regPending.get(sessionId);
  if (open) {
    // The second half of a double tap is no change of mind
    if (Date.now() - open.at >= DOUBLE_TAP_MS) {
      open.want = target;
      open.at = Date.now();
      paintRegistration(sessionId);
    }
    return open.run;
  }
  const entry = { want: target, at: Date.now(), page: false, who: state.persona + (state.deviceToken || '') };
  state.regPending.set(sessionId, entry);
  // One shuttle from the tap to the last answer, so the calls themselves are quiet
  const stopLoading = startLoading('setRegistration');
  paintRegistration(sessionId);
  const run = state.regChain.then(() => sendRegistration(sessionId, entry, expectedVersion));
  state.regChain = run.catch(() => {});
  entry.run = run.then(res => {
    stopLoading();
    showToast(res.state === 'CONFIRMED' ? 'Zugesagt ✓' : 'Abgesagt');
    afterRegistrations();
    return res;
  }, err => {
    stopLoading();
    state.regPending.delete(sessionId);
    const conflict = err.code === 'REGISTRATION_CONFLICT';
    // Another device was faster: what this one remembers of the week is old
    if (conflict) markWritten('setRegistration');
    // Only this session goes back to what the server last said, the other clicks stay in the queue
    showToast(err.code === 'SESSION_NOT_OPEN' ? 'Dieser Termin ist nicht mehr offen.' : conflict ? err.message : `Fehler: ${err.message}`, err.unclear || conflict ? 8000 : 3000);
    paintRegistration(sessionId);
    state.regReload = true;
    afterRegistrations();
    throw err;
  });
  return entry.run;
}

// Sends the wish, and once more if it changed while the answer was on its way. Each time with the version of the answer
// before, so a tap on another device in between is still noticed.
async function sendRegistration(sessionId, entry, expectedVersion) {
  let version = expectedVersion;
  for (;;) {
    const target = entry.want;
    const res = await callApi('setRegistration', { sessionId, state: target, ...(Number.isInteger(version) ? { expectedVersion: version } : {}) }, { quiet: true });
    // Somebody else signed in on this phone: the wish was not theirs
    const done = entry.want === target || entry.who !== state.persona + (state.deviceToken || '');
    if (done) state.regPending.delete(sessionId);
    if (!swapSession(res.session)) {
      // An older script, or a week from before another save: the card shows it at once, the counts come with the reload
      state.regReload = true;
      if (Array.isArray(state.sessions)) {
        state.sessions = state.sessions.map(s => (s.sessionId === sessionId ? { ...s, myRegistration: res.state, myRegistrationVersion: res.version } : s));
      }
      paintRegistration(sessionId);
    }
    if (done) return res;
    version = res.version;
  }
}

// What the member wants right now: the last tap, otherwise what the server said
function wishedRegistration(sessionId, saved) {
  const open = state.regPending.get(sessionId);
  return open ? open.want : saved;
}

// Redraws only the buttons of this session in place, so a button the user is about to tap is not replaced
function paintRegistration(sessionId) {
  const session = (state.sessions || []).find(s => s.sessionId === sessionId);
  document.querySelectorAll('[data-reg-session]').forEach(button => {
    if (button.dataset.regSession !== sessionId) return;
    const target = registrationTarget_(wishedRegistration(sessionId, session ? session.myRegistration : registrationTarget_(button.dataset.target)));
    button.dataset.target = target;
    button.className = `btn wk-btn ${target === 'CONFIRMED' ? 'wk-join' : 'wk-leave'}`;
    button.textContent = registrationLabel(target);
    const card = button.closest('.wk-card');
    if (card && session) {
      const signedUp = session.status === 'OPEN' && session.myRegistration === 'CONFIRMED';
      card.classList.toggle('wk-in', signedUp);
      const hidden = card.querySelector('.sr-only');
      if (hidden) hidden.textContent = signedUpText(session);
    }
  });
}

// The answer to a sign-up brings its session along: only this card changes, the week is not loaded again
// (Umsetzungsplan 5.1). Only into a week that was up to date right before this save. false: load it as before.
function swapSession(session) {
  if (!session || !Array.isArray(state.sessions) || state.sessionsInfo?.stale || !(state.sessionsGeneration >= writeGeneration - 1)) return false;
  if (!state.sessions.some(s => s.sessionId === session.sessionId)) return false;
  state.sessions = state.sessions.map(s => (s.sessionId === session.sessionId ? session : s));
  state.sessionsGeneration = writeGeneration;
  if (state.persona === 'live' && state.sessionsInfo) {
    // The save has thrown the stored week away. It keeps its age, the other cards are as old as before.
    readCache.set('listSessions{}', { data: state.sessions, at: state.sessionsInfo.at, stored: true });
    storeReads();
  }
  drawWeekCard(session);
  return true;
}

// The others stay as they are, so no button is replaced that somebody is about to tap
function drawWeekCard(session) {
  const old = [...document.querySelectorAll('[data-week-session]')].find(el => el.dataset.weekSession === session.sessionId);
  if (!old) return;
  const hadFocus = old.contains(document.activeElement);
  const size = old.classList.contains('wk-big') ? 'big' : 'compact';
  const card = old.classList.contains('wk-past') ? pastRow(session) : weekCard(session, size, old.querySelector('.wk-tag')?.textContent || '');
  old.replaceWith(card);
  if (hadFocus) (card.querySelector('[data-reg-session]') || card).focus({ preventScroll: true });
}

function afterRegistrations() {
  if (state.regPending.size === 0 && state.regReload) {
    state.regReload = false;
    loadSessions();
  }
}

// Leaving the app while a sign-up is still on its way: the browser asks first, where it can
window.addEventListener('beforeunload', event => {
  if (state.regPending.size === 0 && !(typeof team !== 'undefined' && (team.draft?.dirty || team.answerDraft || team.saving)) && !(state.activeTab === 'knowledge' && knowledgeDirty())) return;
  event.preventDefault();
  event.returnValue = '';
});

function renderSessions(allSessions) {
  globalThis.appPerf?.frame('sessions');
  const plan = planTrainingWeek_(allSessions, berlinToday());
  dom.weekTitle.textContent = `${plan.isCurrentWeek ? 'Diese Woche' : 'Nächste Woche'}`;
  dom.attendanceDue.replaceChildren(...plan.past.map(pastRow));
  dom.sessionList.replaceChildren();

  if (plan.featured.length === 0) {
    dom.sessionList.innerHTML = '<p class="wk-empty">Keine anstehenden Termine.</p>';
  } else {
    const tag = plan.featuredIsToday ? 'Heute' : 'Nächstes Training';
    plan.featured.forEach(session => dom.sessionList.append(weekCard(session, 'big', tag)));
    plan.week.forEach(session => dom.sessionList.append(weekCard(session, 'compact')));
  }

  dom.laterBox.hidden = plan.later.length === 0;
  dom.laterTitle.textContent = `Weitere Termine (${plan.later.length})`;
  dom.laterList.replaceChildren(...plan.later.map(session => weekCard(session, 'compact')));
}

dom.refreshSessionsBtn.addEventListener('click', async () => {
  if (reconnecting.waiting) {
    reconnect();
    return;
  }
  // While the sheet decides, the button takes its ticks over first. A failure only means the 5-minute run does it.
  if (featureOn('teilnehmerlisteAbgleich')) await callApi('syncTeilnehmerliste', {}, { quiet: true }).catch(() => null);
  loadSessions();
});

// Preferences Tab
async function loadPreferences() {
  // Older answers can be looked at, but changed only once the current state is known
  const parts = {};
  const draw = () => {
    if (!parts.templates || !parts.prefs) return;
    state.preferences = parts.prefs;
    const view = state.currentUser?.sessionView;
    // A standing date that is already on stays listed, otherwise it could not be switched off
    renderPreferences(parts.templates.filter(t => t.active && (matchesSessionView(t.audience, view) || parts.prefs[t.templateId] === true)), parts.prefs);
    const locked = parts.templatesOld || parts.prefsOld;
    dom.prefList.querySelectorAll('input').forEach(input => { input.disabled = locked; });
    dom.savePreferencesBtn.disabled = locked;
  };
  try {
    await Promise.all([
      cachedRead('listTemplates', {}, (data, old) => { parts.templates = data.templates; parts.templatesOld = old; draw(); }, { always: true, slot: 'prefTemplates' }),
      cachedRead('getPreferences', {}, (data, old) => { parts.prefs = data; parts.prefsOld = old; draw(); }, { always: true })
    ]);
  } catch (err) {
    showToast(`Fehler beim Laden der Präferenzen: ${err.message}`);
  }
}

function renderPreferences(templates, prefs) {
  globalThis.appPerf?.frame('preferences');
  document.getElementById('prefSheetHint').hidden = !featureOn('teilnehmerlisteAbgleich');
  dom.prefList.replaceChildren();
  templates
    .sort((a, b) => a.weekdayIso - b.weekdayIso || a.startLocal.localeCompare(b.startLocal))
    .forEach(t => {
      const name = `${WEEKDAYS[t.weekdayIso]} (${t.venue})${t.audience === 'YOUTH' ? ', Jugend' : ''}${t.groupName ? `, ${t.groupName}` : ''}`;
      const { row, input } = switchRow(name, prefs[t.templateId] === true, `${t.startLocal} – ${t.endLocal} Uhr`);
      input.setAttribute('aria-label', `${WEEKDAYS[t.weekdayIso]} ${t.startLocal} automatisch vormerken`);
      input.dataset.templateId = t.templateId;
      input.addEventListener('change', renderPrefDirty);
      dom.prefList.append(row);
    });
  renderPrefDirty();
}

// "Noch nicht gespeichert" as long as a switch differs from what the server has
function prefsDirty() {
  return [...dom.prefList.querySelectorAll('input[type=checkbox]')]
    .some(input => input.checked !== (state.preferences?.[input.dataset.templateId] === true));
}

function renderPrefDirty() {
  dom.prefDirty.hidden = !prefsDirty();
}

dom.savePreferencesBtn.addEventListener('click', async () => {
  dom.savePreferencesBtn.disabled = true;
  try {
    const payload = {};
    dom.prefList.querySelectorAll('input[type=checkbox]').forEach(input => {
      payload[input.dataset.templateId] = input.checked;
    });
    await callApi('setPreferences', payload);
    state.preferences = { ...(state.preferences || {}), ...payload };
    renderPrefDirty();
    showToast('Automatische Zusagen gespeichert ✓');
  } catch (err) {
    showToast(`Fehler: ${err.message}`);
  } finally {
    dom.savePreferencesBtn.disabled = false;
  }
});

// Leaderboard Tab

// Right after opening: the list known already stands at once. On the first visit everything that is certain stands, and
// what is still missing has its place, so nothing moves when the answer comes.
function showKnownRankings() {
  // Somebody else on this phone: nothing of the person before
  if (state.rankings?.active && state.rankings.myPlayerId !== state.currentUser.playerId) state.rankings = null;
  if (state.rankings) {
    // Before the new rating has started there is only the running season
    if (!state.rankings.active) state.rankingBoard = 'LEGACY';
  } else {
    const month = state.rankingMonth || berlinToday().substring(0, 7);
    fillSelect(dom.rankingMonth, [[month, formatMonth(month)]]);
    dom.rankingMe.textContent = 'Lade …';
    leaderboardNote('Lade …');
  }
  setBoard(state.rankingBoard);
}

async function loadLeaderboard() {
  try {
    const seasonYear = String(new Date().getFullYear());
    dom.currentYear.textContent = seasonYear;
    const request = { seasonYear, yearMonth: state.rankingMonth };
    if (state.rankingGroup) request.rankingGroup = state.rankingGroup;
    let drawn = false;
    const applyRankings = async rankings => {
      drawn = true;
    state.rankings = rankings;
    document.getElementById('probeHintRankings').hidden = !(rankings && rankings.probe);
    const active = Boolean(rankings && rankings.active);
    if (active && rankings.rankingGroup) {
      state.rankingGroup = rankings.rankingGroup;
      state.myRankingGroup = rankings.myRankingGroup;
    }

    document.querySelectorAll('#tab-leaderboard [data-board]').forEach(btn => {
      btn.hidden = btn.dataset.board === 'LEGACY' ? active : (!active && btn.dataset.board !== 'ARCHIVE');
    });
    dom.rankingTabs.querySelector('[data-board="LEGACY"]').textContent = `Saison ${seasonYear}`;

    if (active) {
      fillSelect(dom.rankingMonth, rankings.months.map(month => [month, formatMonth(month)]));
      dom.rankingMonth.value = rankings.yearMonth;
      state.rankingMonth = rankings.yearMonth;
      if (state.rankingBoard === 'LEGACY') state.rankingBoard = 'MONTHLY';
    } else {
      await cachedRead('getLeaderboard', { seasonYear }, data => {
        state.leaderboard = data.standings;
        if (state.rankingBoard !== 'ARCHIVE') state.rankingBoard = 'LEGACY';
        setBoard(state.rankingBoard);
      });
      return;
    }
    setBoard(state.rankingBoard);
    };
    // The app can be newer than the backend, then the old list stays
    await cachedRead('getRankings', request, applyRankings, {
      scoped: true,
      alias: r => r.active && r.yearMonth && r.rankingGroup ?
        { seasonYear, yearMonth: r.yearMonth, rankingGroup: r.rankingGroup } : null
    }).catch(err => {
      if (!['INVALID_ACTION','UNKNOWN_ACTION'].includes(err.code)) throw err;
      if (!drawn) return applyRankings(null);
    });
  } catch (err) {
    if (['FEATURE_OFF','FORBIDDEN'].includes(err.code)) {
      state.rankings = null;
      state.leaderboard = [];
      syncRankingGroupTabs(false);
    }
    if (!state.rankings?.active) dom.rankingMe.textContent = '';
    leaderboardNote(`Fehler: ${err.message}`, true);
  }
}

// One sentence in place of the rows: it loads, there is nothing, something went wrong
function leaderboardNote(text, failed = false) {
  dom.leaderboardBody.innerHTML = `<tr><td colspan="3"${failed ? ' role="alert"' : ''}>${esc(text)}</td></tr>`;
}

function renderLeaderboard(standings, field = 'points') {
  globalThis.appPerf?.frame('leaderboard');
  dom.leaderboardBody.replaceChildren();
  if (standings.length === 0) {
    leaderboardNote('Noch keine Einträge.');
    return;
  }

  standings.forEach(item => {
    const tr = document.createElement('tr');
    const isMe = state.currentUser && item.playerId === state.currentUser.playerId;
    if (isMe) tr.className = 'highlight-me';

    // Medals need real points, a shared place shows the same medal
    const rewarded = item.medal === undefined ? item.rank <= 3 : item.medal > 0;
    const medal = rewarded ? medalFor(item.rank) : '';

    // A name opens the page of the person, where the server allows it (markOpenablePages_). The last name, "(Du)" and
    // the arrow move to the next line together
    const opens = item.canOpen && featureOn('erfolge');
    const name = `${esc(item.firstName)} <span class="ranking-last">${esc(item.lastName)}${isMe ? ' (Du)' : ''}${opens ? ico('chev') : ''}</span>`;
    tr.innerHTML = `
      <td><span class="rank-badge${medal ? ' is-medal' : ''}">${medal || esc(item.rank)}</span></td>
      <td>${opens ? `<button class="ranking-name" type="button" data-open-player="${esc(item.playerId)}">${name}</button>` : name}</td>
      <td>${esc(item[field])}</td>
    `;
    dom.leaderboardBody.append(tr);
  });
  dom.leaderboardBody.querySelectorAll('[data-open-player]').forEach(btn => btn.addEventListener('click', () => openPlayerPage(btn.dataset.openPlayer)));
}

dom.refreshLeaderboardBtn.addEventListener('click', () => loadLeaderboard());

// Shared attendance: every signed-in member, the server decides what is allowed
const ATTENDANCE_LABELS = {
  PRESENT: '✓ War da',
  ABSENT: '✗ War nicht da',
  UNKNOWN: '? Ungeklärt'
};
const BERLIN = 'Europe/Berlin';

function formatDeadline(iso) {
  const date = new Date(iso);
  const day = date.toLocaleDateString('de-DE', { timeZone: BERLIN, weekday: 'short', day: '2-digit', month: '2-digit' });
  const time = date.toLocaleTimeString('de-DE', { timeZone: BERLIN, hour: '2-digit', minute: '2-digit' });
  return `${day}, ${time} Uhr`;
}

function fullName(person) {
  return [person.firstName, person.lastName].join(' ').trim();
}

function resetAttendanceBox() {
  state.attendancePicks = new Set();
  state.attendance = null;
  dom.attendanceBox.hidden = dom.attendanceTools.hidden = dom.attendanceAuditBox.hidden = true;
  delete dom.attendanceWhen.dataset.shown;
  dom.attendanceAddBox.open = false;
  dom.attendanceAuditBox.open = false;
  dom.attendanceSearch.value = '';
  dom.attendanceReason.value = '';
  dom.attendanceList.replaceChildren();
  dom.attendanceSearchResults.replaceChildren();
  dom.attendanceAuditList.replaceChildren();
}

async function loadAttendance(sessionId) {
  const isLatest = appPerf.guard('attendance');
  try {
    const data = await callApi('getAttendance', { sessionId });
    if (!isLatest() || state.detailSessionId !== sessionId) return;
    if (!data.sharedAttendance) return;
    state.attendance = data;
    renderAttendance();
  } catch (err) {
    if (!isLatest() || state.detailSessionId !== sessionId) return;
    dom.attendanceBox.hidden = dom.attendanceWhen.hidden = false;
    dom.attendanceWhen.open = true;
    dom.attendanceStatus.textContent = `Fehler: ${err.message}`;
  }
}

// What the row above the list of people says. Nothing when there is nothing to explain and nothing to do: who was
// there stands in the list itself, that a session is closed or canceled in the card at the top.
function attendanceTopic(data, sessionStatus) {
  const until = data.deadline ? formatDeadline(data.deadline) : '';
  if (data.canCorrect) return { title: 'Anwesenheit korrigieren', text: 'Jede Korrektur braucht eine Begründung und wird mit deinem Namen gespeichert.' };
  // „Zusage zählt“: nobody enters who was there, the sign-ups decide (DECISIONS 28). Closed early by a trainer
  // there is nothing left to wait for.
  if (data.mode === 'SIGNUP') {
    return data.windowState === 'NOT_YET' && sessionStatus === 'OPEN'
      // The day stands in the card above, so weekday and hour are enough: "bis Di., 9 Uhr"
      ? { title: 'Wann zählt meine Zusage?', until: `bis ${until.replace(/\d\d\.\d\d\., /, '').replace(/0?(\d+):00 Uhr/, '$1 Uhr')}`, text: `Wer bis ${until} zugesagt hat, bekommt die Punkte. Bis dahin kannst du oben zu- und absagen.` }
      : null;
  }
  if (data.windowState === 'NOT_YET') return { title: 'Wer war da?', until: 'ab Trainingsbeginn', text: `Ab Trainingsbeginn kannst du hier eintragen, wer tatsächlich da ist, bis ${until}.` };
  if (data.windowState !== 'OPEN') return null;
  return { title: 'Wer war da?', until: `bis ${until}`, open: true,
    text: data.canEdit ? 'Trage ein, wer tatsächlich da war. Eine Zusage allein zählt nicht.' : 'Die Liste kann gerade nicht bearbeitet werden.' };
}

function drawAttendanceTopic(topic) {
  dom.attendanceWhen.hidden = !topic;
  if (!topic) return;
  document.getElementById('attendanceTitle').textContent = topic.title;
  dom.attendanceUntil.textContent = topic.until || '';
  dom.attendanceStatus.textContent = topic.text;
  // Open by itself only while everybody enters who was there. A redraw leaves it as it is.
  if (dom.attendanceWhen.dataset.shown !== topic.title) {
    dom.attendanceWhen.dataset.shown = topic.title;
    dom.attendanceWhen.open = Boolean(topic.open);
  }
}

function renderAttendance() {
  const data = state.attendance;
  if (!data) return;
  const canChange = data.canEdit || data.canCorrect;
  const me = state.currentUser ? state.currentUser.playerId : null;
  const mine = data.entries.find(e => e.playerId === me);
  const myState = mine ? mine.attendanceState : 'UNKNOWN';

  const topic = attendanceTopic(data, state.detailSession && state.detailSession.sessionId === data.sessionId ? state.detailSession.status : '');
  drawAttendanceTopic(topic);
  // Who was there: in here only to change it, or in the mode SHARED to follow the entries of the others
  const collecting = data.windowState === 'OPEN';
  dom.attendanceTools.hidden = !canChange && !collecting;
  dom.attendanceStand.textContent = `Stand: ${new Date(data.loadedAt).toLocaleTimeString('de-DE', { timeZone: BERLIN, hour: '2-digit', minute: '2-digit' })} Uhr`;
  dom.attendanceStand.parentElement.hidden = !collecting;
  dom.attendanceReasonWrap.hidden = !data.canCorrect;
  dom.attendanceAddBox.hidden = !canChange;
  const entered = data.entries.some(e => e.attendanceState !== 'UNKNOWN');
  dom.attendanceAuditBox.hidden = state.currentUser?.role !== 'ADMIN' || !(canChange || entered);
  dom.attendanceBox.hidden = !topic && dom.attendanceAuditBox.hidden;

  dom.attendanceSelf.hidden = !data.canEdit;
  dom.attendanceSelfPresent.disabled = myState === 'PRESENT';
  dom.attendanceSelfAbsent.disabled = myState === 'ABSENT';

  const rows = dom.attendanceTools.hidden ? [] : data.entries.map(entry => ({ entry, name: fullName(entry) })).sort(byName);
  dom.attendanceList.replaceChildren(...rows.map(({ entry }) => attendanceRow(entry, canChange)));
  if (rows.length === 0) dom.attendanceList.append(listNote('Noch niemand auf der Liste.'));
  renderAttendanceBulk(canChange);
  renderAttendanceSearch();
  drawPeople();
}

// Who has confirmed but is not entered yet. One tap selects them, a second one saves: so the list is seen
// and missing people can be taken out before (user decision 21.11.2026, outside review M5).
function attendanceOpenConfirmed() {
  return (state.attendance?.entries || []).filter(e => e.registrationState === 'CONFIRMED' && e.attendanceState === 'UNKNOWN');
}

function attendancePicked() {
  const data = state.attendance;
  if (!data || !state.attendancePicks) return [];
  const others = data.others.map(p => ({ ...p, attendanceState: 'UNKNOWN', version: 0 }));
  return [...data.entries, ...others].filter(e => state.attendancePicks.has(e.playerId));
}

function renderAttendanceBulk(canChange) {
  const open = attendanceOpenConfirmed();
  const picked = attendancePicked();
  dom.attendanceBulk.hidden = !canChange || (open.length === 0 && picked.length === 0);
  const unpicked = open.filter(e => !state.attendancePicks?.has(e.playerId));
  dom.attendanceConfirmedBtn.hidden = unpicked.length === 0;
  dom.attendanceConfirmedBtn.textContent = `Alle ${open.length} Zugesagten auswählen`;
  dom.attendanceSelectionBar.hidden = picked.length === 0;
  dom.attendanceSelectionCount.textContent = `${picked.length} ausgewählt. Bestätige nur, wer tatsächlich da war.`;
  dom.attendanceSelectedPresent.textContent = `${picked.length} ${picked.length === 1 ? 'Person' : 'Personen'}: War da`;
}

function attendancePickBox(person, label) {
  const wrap = document.createElement('label');
  wrap.className = 'attendance-pick';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = Boolean(state.attendancePicks?.has(person.playerId));
  box.setAttribute('aria-label', `${fullName(person)} auswählen`);
  box.addEventListener('change', () => {
    if (!state.attendancePicks) state.attendancePicks = new Set();
    if (box.checked) state.attendancePicks.add(person.playerId);
    else state.attendancePicks.delete(person.playerId);
    renderAttendanceBulk(true);
  });
  wrap.append(box, label);
  return wrap;
}

// After closing nothing changes without a reason. Said first, before anybody is asked whether they are sure.
function attendanceReasonMissing(data) {
  if (!data.canCorrect || dom.attendanceReason.value.trim()) return false;
  showToast(ERROR_MESSAGES.CORRECTION_REASON_REQUIRED);
  dom.attendanceReason.focus();
  return true;
}

async function saveAttendanceBulk(people, nextState) {
  const data = state.attendance;
  if (!data || people.length === 0 || attendanceReasonMissing(data)) return;
  const sessionId = data.sessionId;
  const me = state.currentUser?.playerId;
  const takenBack = people.filter(p => p.playerId !== me && p.attendanceState === 'PRESENT' && nextState !== 'PRESENT');
  if (takenBack.length > 0 && !(await askInPage(`${takenBack.length} ${takenBack.length === 1 ? 'Person ist' : 'Personen sind'} als anwesend bestätigt. Wirklich ändern? Die Änderung wird mit deinem Namen gespeichert.`, 'Ändern'))) return;

  const buttons = [dom.attendanceConfirmedBtn, dom.attendanceSelectedPresent, dom.attendanceSelectedAbsent];
  buttons.forEach(b => { b.disabled = true; });
  try {
    const result = await callApi('setAttendanceBulk', {
      sessionId,
      entries: people.map(p => ({ playerId: p.playerId, state: nextState, expectedVersion: p.version || 0 })),
      requestId: crypto.randomUUID(),
      reason: dom.attendanceReason.value.trim()
    });
    dom.attendanceReason.value = '';
    state.attendancePicks = new Set();
    result.saved.forEach(saved => mergeSavedAttendance(sessionId, people.find(p => p.playerId === saved.playerId), saved));
    if (result.conflicts.length > 0 || result.missing.length > 0) {
      showToast(`${result.saved.length} gespeichert. Bei ${result.conflicts.length + result.missing.length} hat jemand anderes inzwischen geändert, bitte prüfen.`, 6000);
      await loadAttendance(sessionId);
    } else {
      showToast(`${result.saved.length} gespeichert: ${ATTENDANCE_LABELS[nextState]}`);
      renderAttendance();
    }
  } catch (err) {
    showToast(`Fehler: ${err.message}`, 6000);
    await loadAttendance(sessionId);
  }
  buttons.forEach(b => { b.disabled = false; });
  if (people.some(p => p.playerId === me)) loadPlayerRank();
}

dom.attendanceConfirmedBtn.addEventListener('click', () => {
  if (!state.attendancePicks) state.attendancePicks = new Set();
  attendanceOpenConfirmed().forEach(e => state.attendancePicks.add(e.playerId));
  renderAttendance();
  dom.attendanceSelectedPresent.focus({ preventScroll: true });
});
dom.attendanceSelectedPresent.addEventListener('click', () => saveAttendanceBulk(attendancePicked(), 'PRESENT'));
dom.attendanceSelectedAbsent.addEventListener('click', () => saveAttendanceBulk(attendancePicked(), 'ABSENT'));

// One line in a list instead of its rows: loading, empty or not reachable
function listNote(text) {
  return Object.assign(document.createElement('li'), { className: 'person-row person-loading', textContent: text });
}

// A state always has a sign and a word, never just a color. Only what would change something gets a button.
function attendanceRow(entry, canChange) {
  const row = document.createElement('li');
  row.className = 'person-row attendance-row';
  const name = fullName(entry);
  // Came from the sign-up by itself, nobody touched it: then who stored it and taking it back are of no use
  const bySignup = state.attendance?.mode === 'SIGNUP' && entry.registrationState === 'CONFIRMED' && entry.attendanceState === 'PRESENT';

  const info = document.createElement('span');
  info.className = 'person-name';
  info.textContent = name;
  const line = (text, className = '') => info.append(Object.assign(document.createElement('small'), { className, textContent: text }));
  line(ATTENDANCE_LABELS[entry.attendanceState] || entry.attendanceState, `attendance-${entry.attendanceState.toLowerCase()}`);
  if (entry.updatedByName && !bySignup) line(`Zuletzt von ${entry.updatedByName}`);
  row.append(canChange ? attendancePickBox(entry, info) : info);

  if (canChange) {
    const actions = document.createElement('div');
    actions.className = 'attendance-actions';
    const button = (label, nextState, className = 'btn btn-secondary') => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = className;
      btn.textContent = label;
      btn.setAttribute('aria-label', `${label}: ${name}`);
      btn.addEventListener('click', () => changeAttendance(entry, nextState, actions));
      return btn;
    };
    if (entry.attendanceState !== 'PRESENT') actions.append(button('War da', 'PRESENT'));
    if (entry.attendanceState !== 'ABSENT') actions.append(button('War nicht da', 'ABSENT'));
    if (entry.attendanceState !== 'UNKNOWN' && !bySignup) actions.append(button('Zurücksetzen', 'UNKNOWN', 'team-link'));
    row.append(actions);
  }
  return row;
}

function renderAttendanceSearch() {
  const data = state.attendance;
  dom.attendanceSearchResults.replaceChildren();
  if (!data) return;
  const term = dom.attendanceSearch.value.trim().toLowerCase();
  data.others
    .filter(person => !term || fullName(person).toLowerCase().includes(term))
    .slice(0, 30)
    .forEach(person => {
      const row = document.createElement('li');
      row.className = 'person-row attendance-row';
      const name = document.createElement('span');
      name.className = 'person-name';
      name.textContent = fullName(person);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary';
      btn.textContent = 'War da';
      btn.setAttribute('aria-label', `War da: ${fullName(person)}`);
      btn.addEventListener('click', () => changeAttendance({ ...person, attendanceState: 'UNKNOWN', version: 0 }, 'PRESENT', row));
      row.append(attendancePickBox(person, name), btn);
      dom.attendanceSearchResults.append(row);
    });
}

async function changeAttendance(entry, nextState, controls) {
  const data = state.attendance;
  if (!data || attendanceReasonMissing(data)) return;
  const sessionId = data.sessionId;
  const me = state.currentUser ? state.currentUser.playerId : null;

  // Taking back somebody else's confirmed attendance has to be a conscious step
  if (entry.playerId !== me && entry.attendanceState === 'PRESENT' &&
      !(await askInPage(`${fullName(entry)} ist als anwesend bestätigt. Wirklich ändern? Die Änderung wird mit deinem Namen gespeichert.`, 'Ändern'))) {
    return;
  }

  const reason = dom.attendanceReason.value.trim();
  const buttons = controls ? [...controls.querySelectorAll('button')] : [];
  buttons.forEach(b => { b.disabled = true; });
  try {
    const saved = await callApi('setAttendance', {
      sessionId,
      playerId: entry.playerId,
      state: nextState,
      expectedVersion: entry.version,
      requestId: crypto.randomUUID(),
      reason
    });
    showToast(`Gespeichert: ${fullName(entry)}, ${ATTENDANCE_LABELS[nextState]}`);
    dom.attendanceReason.value = '';
    // The answer already holds what the server stored for this person. Loading the whole list again
    // would cost several seconds per entry, the version check still catches changes by others.
    applySavedAttendance(sessionId, entry, saved);
  } catch (err) {
    showToast(`Fehler: ${err.message}`, 6000);
    // After an error or a conflict the own picture may be outdated
    await loadAttendance(sessionId);
  }
  if (state.currentUser && entry.playerId === me) loadPlayerRank();
}

function applySavedAttendance(sessionId, entry, saved) {
  if (mergeSavedAttendance(sessionId, entry, saved)) renderAttendance();
}

function mergeSavedAttendance(sessionId, entry, saved) {
  const data = state.attendance;
  if (!data || data.sessionId !== sessionId || state.detailSessionId !== sessionId) return false;
  let row = data.entries.find(e => e.playerId === entry.playerId);
  if (!row) {
    row = { playerId: entry.playerId, firstName: entry.firstName, lastName: entry.lastName, registrationState: 'UNDECIDED' };
    data.entries.push(row);
    data.entries.sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
    data.others = data.others.filter(p => p.playerId !== entry.playerId);
  }
  row.attendanceState = saved.state;
  row.version = saved.version;
  if (!saved.unchanged) {
    row.updatedAt = saved.updatedAt || new Date().toISOString();
    row.updatedByName = fullName(state.currentUser);
  }
  return true;
}

function setMyAttendance(nextState) {
  const data = state.attendance;
  const me = state.currentUser;
  if (!data || !me) return;
  const entry = data.entries.find(e => e.playerId === me.playerId) ||
    { playerId: me.playerId, firstName: me.firstName, lastName: me.lastName, attendanceState: 'UNKNOWN', version: 0 };
  changeAttendance(entry, nextState, dom.attendanceSelf);
}

dom.attendanceSelfPresent.addEventListener('click', () => setMyAttendance('PRESENT'));
dom.attendanceSelfAbsent.addEventListener('click', () => setMyAttendance('ABSENT'));
dom.attendanceSearch.addEventListener('input', renderAttendanceSearch);
dom.attendanceRefreshBtn.addEventListener('click', () => {
  if (state.detailSessionId) loadAttendance(state.detailSessionId);
});

dom.attendanceAuditBox.addEventListener('toggle', async () => {
  if (!dom.attendanceAuditBox.open || !state.attendance) return;
  dom.attendanceAuditList.replaceChildren(listNote('Lade …'));
  try {
    const { entries } = await callApi('getAttendanceAudit', { sessionId: state.attendance.sessionId });
    dom.attendanceAuditList.replaceChildren(...entries.map(e => {
      const row = document.createElement('li');
      row.textContent = `${e.playerName}: ${ATTENDANCE_LABELS[e.oldState] || e.oldState} → ${ATTENDANCE_LABELS[e.newState] || e.newState}`;
      const by = document.createElement('small');
      // The close at 9 o'clock has no name
      by.textContent = `${e.actorName || 'Automatisch'}, ${formatDeadline(e.createdAt)}${e.reason ? `, Grund: ${e.reason}` : ''}`;
      row.append(by);
      return row;
    }));
    if (entries.length === 0) dom.attendanceAuditList.append(listNote('Noch keine Änderungen.'));
  } catch (err) {
    dom.attendanceAuditList.replaceChildren(listNote(`Fehler: ${err.message}`));
  }
});

// Personal progress in the profile, never more than one message at a time
function levelBarHtml(level) {
  const percent = Math.round(level.fraction * 100);
  const next = level.nextMinPoints === null
    ? 'Höchstes Level erreicht'
    : `Noch ${esc(level.pointsToNext)} Punkte bis ${esc(level.nextName)}`;
  return `
    <strong>Level ${esc(level.level)}: ${esc(level.name)}</strong>
    <div class="level-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-label="Fortschritt zum nächsten Level">
      <span style="width: ${percent}%"></span>
    </div>
    <p class="detail-note">${next}</p>
  `;
}

function rankText(rank) {
  return rank ? `Platz ${esc(rank)}` : '–';
}

// Profile: level, goal, badges and records
function formatMonth(yearMonth) {
  return new Date(`${yearMonth}-15T12:00:00Z`).toLocaleDateString('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function goalHtml(goal) {
  if (goal.target === 0) return '<p>In diesem Monat ist kein Ziel offen.</p>';
  const weekWord = goal.target === 1 ? 'Woche' : 'Wochen';
  const base = goal.achieved
    ? `<p><strong>✓ Monatsziel erreicht:</strong> in ${esc(goal.progress)} von ${esc(goal.target)} ${weekWord} trainiert.</p>`
    : `<p><strong>Monatsziel:</strong> in ${esc(goal.target)} ${weekWord} trainieren, bisher ${esc(goal.progress)}.</p>`;
  const bonus = goal.bonusAchieved
    ? '<p>✓ Freiwilliger Bonus geschafft: in einer Woche zweimal da.</p>'
    : '<p>Freiwilliger Bonus: einmal im Monat in einer Woche ein zweites Training.</p>';
  return base + bonus;
}

function recordsHtml(progress) {
  const r = progress.records;
  const lines = [];
  if (r.bestMonth) lines.push(`Bester Monat: ${esc(formatMonth(r.bestMonth.yearMonth))}, ${esc(r.bestMonth.points)} Punkte`);
  if (r.firstRecordPending) lines.push('Dein erster Bestwert entsteht.');
  if (r.provisionalBest) lines.push(`Vorläufig neuer Bestwert in diesem Monat: ${esc(progress.monthly.points)} Punkte`);
  if (r.bestSeasonActiveWeeks !== null) lines.push(`Meiste aktive Wochen in einer Saison: ${esc(r.bestSeasonActiveWeeks)}`);
  // Rules with stars (DECISIONS 38): the running streak with its jokers
  if (r.streak) {
    const jokers = r.streak.jokersLeft === 1 ? '1 Joker' : `${esc(r.streak.jokersLeft)} Joker`;
    lines.push(`Aktuelle Serie: ${esc(r.streak.current)} ${r.streak.current === 1 ? 'Woche' : 'Wochen'} in Folge, ${jokers} übrig${r.streak.jokerJustUsed ? ' (letzte Woche hat ein Joker gerettet)' : ''}`);
  }
  lines.push(`Längste Serie: ${esc(r.longestStreakWeeks)} ${r.longestStreakWeeks === 1 ? 'Woche' : 'Wochen'}`);
  lines.push(`Meiste Wochen mit zwei Trainings: ${esc(r.mostDoubleWeeks)}`);
  return lines.map(line => `<p class="detail-note">${line}</p>`).join('');
}

// Earned badges first. The open ones are folded away, so they do not push the records down.
function badgeSectionsHtml(badges) {
  const earned = badges.filter(b => b.earned);
  const open = badges.filter(b => !b.earned);
  return `
    ${earned.length ? badgesHtml(earned) : '<p class="detail-note">Noch kein Abzeichen in dieser Saison.</p>'}
    ${open.length ? `<details class="fold"><summary>Noch offen (${open.length})</summary>${badgesHtml(open)}</details>` : ''}
  `;
}

function badgesHtml(badges) {
  return `<ul class="person-list">${badges.map(badge => `
    <li class="person-row">
      <span aria-hidden="true">${ico(badge.earned ? 'award' : 'circle', 'orga-icon')}</span>
      <span class="person-name"><strong>${esc(badge.title)}</strong>
        <small>${esc(badge.description)}</small>
        <small>${badge.earned ? `Erreicht am ${esc(formatDate(badge.earnedOn))}` : 'Noch offen'}</small></span>
    </li>
  `).join('')}</ul>`;
}

async function loadProfile(seasonYear) {
  dom.profileBody.textContent = 'Lade …';
  try {
    await cachedRead('getProgress', seasonYear ? { seasonYear } : {}, renderProfile, { slot: 'profile' });
  } catch (err) {
    dom.profileBody.textContent = `Fehler: ${err.message}`;
  }
}

function renderProfile(progress) {
  globalThis.appPerf?.frame('profile');
  // The old card above only while the new scoring has not started (it shows the old ranking then)
  if (!progress.active) loadPlayerRank();
  else dom.playerRankSummary.innerHTML = '';
  if (!progress.active) {
    dom.profileBody.innerHTML = `
      <div class="detail-card erf-hero">
        <p>Die neue Wertung mit Level, Abzeichen und Monatszielen startet am <strong>${esc(formatDate(progress.startsOn))}</strong>.</p>
        <p class="detail-note">Bis dahin läuft die bisherige Teilnahmewertung unverändert weiter.</p>
      </div>
    `;
    return;
  }
  const thisYear = String(new Date().getFullYear());
  const isCurrent = progress.seasonYear === thisYear;
  const season = `<label class="field-label">${isCurrent ? 'Frühere Saison ansehen' : 'Saison'}: <select id="profileSeason" class="field"></select></label>`;
  // One page for the own achievements (Design-Review 3.12, decision 21.12.2026): first what one can be
  // proud of, then what comes next, then the comparison with others
  dom.profileBody.innerHTML = isCurrent ? `
    <div id="erfNews"></div>
    <div id="erfHero">${typeof erfHeroHtml === 'function' ? erfHeroHtml(progress, null) : levelBarHtml(progress.level)}</div>
    ${typeof erfWeekHtml === 'function' ? erfWeekHtml(progress.week) : ''}
    <div id="erfStreak"></div>
    ${typeof erfGoalHtml === 'function' ? erfGoalHtml(progress.goal, progress.yearMonth) : `<div class="detail-card erf-hero">${goalHtml(progress.goal)}</div>`}
    <div id="erfClaimForm" class="achv-form-box"></div>
    <div id="erfStars"></div>
    ${typeof erfPlacesHtml === 'function' ? erfPlacesHtml(progress) : ''}
    <div id="erfClaims"></div>
    <div class="orga-rows"><details class="fold"><summary>Bestwerte und Abzeichen</summary>
      <h3 class="detail-label">Bestwerte</h3>${recordsHtml(progress)}
      <h3 class="detail-label">Abzeichen</h3>${badgeSectionsHtml(progress.badges)}
    </details></div>
    ${season}
  ` : `
    ${season}
    <div class="detail-card erf-hero">${levelBarHtml(progress.level)}<p class="detail-note">${esc(progress.annual.points)} Punkte in ${esc(progress.seasonYear)}, Level gelten pro Saison.</p></div>
    <h3 class="orga-group-title">Abzeichen</h3>
    <div class="orga-rows"><div class="orga-entry">${badgeSectionsHtml(progress.badges)}</div></div>
    <h3 class="orga-group-title">Bestwerte</h3>
    <div class="orga-rows"><div class="orga-entry">${recordsHtml(progress)}</div></div>
  `;
  if (isCurrent && typeof bindErfolgeLinks === 'function') {
    bindErfolgeLinks(dom.profileBody);
    loadMyAchievements(progress);
  }
  const select = dom.profileBody.querySelector('#profileSeason');
  fillSelect(select, progress.seasons.map(year => [year, year]));
  select.value = progress.seasonYear;
  select.addEventListener('change', () => loadProfile(select.value));
}

// Rankings: three competitions with equal weight, plus the archive
const BOARD_LABELS = { ANNUAL: 'Punkte', CONSISTENCY: 'Aktive Wochen', MONTHLY: 'Punkte', LEGACY: 'Teilnahmen', ARCHIVE: 'Punkte' };

function medalFor(rank) {
  return { 1: '🥇', 2: '🥈', 3: '🥉' }[rank] || '';
}

// The heading may break inside its long word: with large text the names need the room more than "Teilnahmen"
function setValueHead(text) {
  dom.leaderboardValueHead.textContent = text.replace('nahmen', '\u00adnahmen');
}

function setBoard(board) {
  state.rankingBoard = board;
  document.querySelectorAll('#tab-leaderboard [data-board]').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.board === board)));
  renderBoard();
}

document.querySelectorAll('#tab-leaderboard [data-board]').forEach(btn => {
  btn.addEventListener('click', () => {
    setBoard(btn.dataset.board);
    if (btn.dataset.board === 'ARCHIVE') loadArchive();
  });
});

dom.rankingGroupTabs.querySelectorAll('button').forEach(btn => {
  btn.addEventListener('click', async () => {
    state.rankingGroup = btn.dataset.group;
    await loadLeaderboard();
    if (state.rankingBoard === 'ARCHIVE') await loadArchive(state.archive?.selected?.seasonYear);
  });
});

function syncRankingGroupTabs(visible) {
  // Before the first answer the own list is the one that will come
  const group = state.rankingGroup || state.currentUser?.rankingGroup;
  dom.rankingGroupTabs.hidden = !visible;
  dom.rankingGroupTabs.querySelectorAll('button').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.group === group)));
}

dom.rankingMonth.addEventListener('change', () => {
  state.rankingMonth = dom.rankingMonth.value;
  loadLeaderboard();
});

dom.rankingSeason.addEventListener('change', () => loadArchive(dom.rankingSeason.value));

function renderBoard() {
  const board = state.rankingBoard;
  const r = state.rankings;
  dom.rankingMonthWrap.hidden = board !== 'MONTHLY';
  dom.rankingSeasonWrap.hidden = board !== 'ARCHIVE';
  setValueHead(BOARD_LABELS[board]);
  dom.rankingHint.textContent = '';
  setInfoText(dom.rankingInfo, '');
  // Without an answer the place keeps what stands there, "Lade …" or nothing after an error
  if (r || board === 'ARCHIVE') dom.rankingMe.textContent = '';
  // Trainers and admins see both lists, the server decides the same
  syncRankingGroupTabs(board !== 'LEGACY' && board !== 'ARCHIVE' && (r ? Boolean(r.active && r.canViewAllLists) : state.currentUser?.role !== 'PLAYER'));

  if (board === 'ARCHIVE') {
    renderArchive();
    return;
  }
  if (board === 'LEGACY') {
    setInfoText(dom.rankingInfo, r && r.startsOn
      ? `Laufende Saison nach den bisherigen Regeln. Die neue Wertung startet am ${formatDate(r.startsOn)}.`
      : 'Laufende Saison nach den bisherigen Regeln.');
    renderStandings(state.leaderboard, 'points', '');
    return;
  }
  // Visible right away, not behind the i (Design-Review 3.12, 10)
  const hints = {
    ANNUAL: 'Alle Wochenpunkte der Saison: 10 für das erste, 5 für das zweite Training einer Woche.',
    CONSISTENCY: 'Wochen mit mindestens einem Training. Ein zweites Training in derselben Woche zählt hier nicht extra.',
    MONTHLY: 'Nur die Punkte dieses Monats. Jeden Monat beginnt der Cup neu.'
  };
  dom.rankingHint.textContent = hints[board];
  if (!r || !r.active) return;
  const rows = { ANNUAL: r.annual, CONSISTENCY: r.consistency, MONTHLY: r.monthly }[board];
  const field = board === 'CONSISTENCY' ? 'activeWeeks' : 'points';
  renderStandings(rows, field, r.myPlayerId);
}

function renderStandings(rows, field, myId) {
  const me = myId || state.currentUser?.playerId;
  const mine = rows.find(item => item.playerId === me);
  const otherList = state.rankingBoard !== 'LEGACY' && state.myRankingGroup && state.rankingGroup !== state.myRankingGroup;
  dom.rankingMe.textContent = mine
    ? `Dein Platz: ${mine.rank} von ${rows.length} · ${mine[field]} ${BOARD_LABELS[state.rankingBoard]}`
    : otherList
      ? `Du wirst in der Rangliste „${RANKING_GROUP_LABELS[state.myRankingGroup]}" gewertet.`
      : 'Du bist hier noch nicht eingetragen.';
  renderLeaderboard(rows, field);
}

async function loadArchive(seasonYear) {
  const isLatest = appPerf.guard('loadArchive');
  leaderboardNote('Lade …');
  try {
    const request = seasonYear ? { seasonYear } : {};
    if (state.rankingGroup) request.rankingGroup = state.rankingGroup;
    const archive = await callApi('getSeasonArchive', request);
    if (!isLatest()) return;
    state.archive = archive;
    if (state.archive.rankingGroup) {
      state.rankingGroup = state.archive.rankingGroup;
      state.myRankingGroup = state.archive.myRankingGroup;
    }
    if (state.rankingBoard === 'ARCHIVE') renderArchive();
  } catch (err) {
    if (!isLatest()) return;
    leaderboardNote(`Fehler: ${err.message}`, true);
  }
}

function renderArchive() {
  globalThis.appPerf?.frame('leaderboard');
  const archive = state.archive;
  if (!archive) return;
  fillSelect(dom.rankingSeason, archive.seasons.map(s => [s.seasonYear, s.oldRules ? `${s.seasonYear} (alte Regeln)` : s.seasonYear]));
  const selected = archive.selected;
  if (!selected) {
    dom.rankingSeasonWrap.hidden = true;
    dom.rankingHint.textContent = 'Noch keine Saison archiviert. Die Saison 2026 kommt erst mit ihrem endgültigen Stand hierher.';
    renderLeaderboard([], 'points');
    return;
  }
  dom.rankingSeason.value = selected.seasonYear;
  // The seasons of the old rules have one list for everybody
  syncRankingGroupTabs(!selected.oldRules && Boolean(archive.canViewAllLists));
  setValueHead(selected.oldRules ? 'Teilnahmen' : 'Punkte');
  dom.rankingHint.textContent = selected.oldRules
    ? `Historische Wertung ${selected.seasonYear}, alte Regeln: nur Gesamtsummen, keine einzelnen Trainingstage. Stand ${formatDate(selected.sourceDate)}.`
    : `Abgeschlossene Saison ${selected.seasonYear}, Stand ${formatDate(selected.sourceDate)}.`;
  const rows = selected.annual.filter(e => e.points > 0);
  const mine = rows.find(e => e.playerId === archive.myPlayerId);
  if (mine) dom.rankingMe.textContent = `Dein Platz: ${mine.rank}, ${mine.points} ${selected.oldRules ? 'Teilnahmen' : 'Punkte'}`;
  renderLeaderboard(rows, 'points');
}


// Organizer & Admin Tab, split into sub pages
const STATUS_LABELS = { OPEN: 'Offen', CLOSING: 'Wird abgeschlossen', CLOSED: 'Abgeschlossen', CANCELED: 'Abgesagt', PLANNED: 'Geplant' };

function showOrgaView(view) {
  if (view !== 'menu') globalThis.appPerf?.begin(view);
  state.orgaView = view;
  document.querySelectorAll('.orga-view').forEach(el => {
    el.hidden = el.id !== `orga-${view}`;
  });
  // Meine Abrechnung is a sub page of Ich (Navigation 2.0)
  document.getElementById('meMain').hidden = view === 'claims' || view === 'feedback';
}

// The settings page has its own back button, it asks first when data is not sent yet
document.querySelectorAll('.orga-back').forEach(btn => {
  btn.addEventListener('click', () => history.back());
});

document.querySelectorAll('[data-orga-view]').forEach(btn => {
  btn.addEventListener('click', () => {
    navigate(() => showOrgaView(btn.dataset.orgaView));
    if (btn.dataset.orgaView === 'sessions' && state.orgaSessionFilter === 'CLOSED') loadClosedSessions();
    // Whoever comes in sees the list, no form
    if (btn.dataset.orgaView === 'templates') openTemplate(null);
    if (btn.dataset.orgaView === 'ranking') loadRankingMembers();
    if (btn.dataset.orgaView === 'profiles') loadProfilesView(new Set());
    if (btn.dataset.orgaView === 'trainers') loadTrainerSignups();
    if (btn.dataset.orgaView === 'health') loadSystemHealth();
    if (btn.dataset.orgaView === 'features') loadFeatures();
    if (btn.dataset.orgaView === 'claims' && typeof openClaims === 'function') openClaims();
    if (btn.dataset.orgaView === 'claimReview' && typeof openClaimReview === 'function') openClaimReview();
    if (btn.dataset.orgaView === 'feedback' && typeof openFeedback === 'function') openFeedback();
    if (btn.dataset.orgaView === 'feedbackInbox' && typeof openFeedbackInbox === 'function') openFeedbackInbox();
    if (btn.dataset.orgaView === 'achvClaims' && typeof openAchvInbox === 'function') openAchvInbox();
    if (btn.dataset.orgaView === 'certificates' && typeof openCertAdmin === 'function') openCertAdmin();
  });
});

// --- Switches for new functions (Stufe 5) ---

// In the code of a new function: if (featureOn('name')) { … }. The server checks the same itself.
function featureOn(name) {
  return Boolean(state.features && state.features.has(name));
}

const FEATURE_LEVEL_LABELS = { off: 'Aus', admins: 'Nur Admins', alpha: 'Alphatester und Admins', trainers: 'Trainer und Admins', all: 'Alle' };

async function loadFeatures() {
  const isLatest = appPerf.guard('loadFeatures');
  const box = document.getElementById('featureList');
  box.replaceChildren(orgaNote('Lade …'));
  try {
    const { levels, features } = await callApi('listFeatures');
    if (!isLatest()) return;
    appPerf.frame('features');
    if (features.length === 0) {
      box.replaceChildren(orgaNote('Gerade gibt es keine neue Funktion zum Freigeben.'));
      return;
    }
    box.replaceChildren(orgaCard(features.map(feature => {
      const row = document.createElement('label');
      row.className = 'orga-entry';
      row.innerHTML = `<strong>${esc(feature.label)}</strong><small>Sichtbar für</small>`;
      const select = document.createElement('select');
      select.className = 'field';
      select.setAttribute('aria-label', `${feature.label}: sichtbar für`);
      (feature.levels || levels).forEach(level => select.append(new Option(FEATURE_LEVEL_LABELS[level] || level, level, false, level === feature.level)));
      select.addEventListener('change', async () => {
        select.disabled = true;
        try {
          const saved = await callApi('setFeature', { name: feature.name, level: select.value });
          feature.level = saved.level;
          showToast(`${feature.label}: ${FEATURE_LEVEL_LABELS[saved.level]} ✓`);
        } catch (err) {
          select.value = feature.level;
          showToast(`Fehler: ${err.message}`, err.unclear ? 8000 : 3000);
        } finally {
          select.disabled = false;
        }
      });
      row.append(select);
      return row;
    })));
  } catch (err) {
    if (!isLatest()) return;
    box.replaceChildren(orgaNote(err.message, true));
  }
}

function showProfileRequestCount(count) {
  dom.orgaMenuProfilesCount.textContent = count > 0 ? `${count} ${count === 1 ? 'Anfrage wartet' : 'Anfragen warten'}` : 'Eine Person: Daten, Wertung, Code';
  state.profileRequestCount = count;
  renderOrgaTodo();
}

// Claims and automatic runs travel with this answer, for "Das steht an"
function keepOrgaOverview(answer) {
  state.orgaOverview = answer.orga || null;
  state.orgaSyncProblems = (answer.syncProblems || []).length;
  noteOrgaCheck('profiles', 'ok');
}

async function refreshProfileRequestCount() {
  const isLatest = appPerf.guard('count', true);
  try {
    const answer = await callApi('listProfileRequests');
    if (!isLatest()) return;
    const { requests } = answer;
    keepOrgaOverview(answer);
    showProfileRequestCount(requests.length);
    return true;
  } catch (err) {
    if (!isLatest()) return;
    // The app can be newer than the backend, then there is nothing to offer yet
    if (err.code === 'INVALID_ACTION' || err.code === 'UNKNOWN_ACTION') dom.orgaMenuProfiles.hidden = true;
  }
}

async function loadProfileRequests() {
  const isLatest = appPerf.guard('loadProfileRequests');
  dom.profileRequestList.replaceChildren(orgaNote('Lade …'));
  try {
    const answer = await callApi('listProfileRequests');
    if (!isLatest()) return;
    const { requests, syncProblems } = answer;
    keepOrgaOverview(answer);
    showProfileRequestCount(requests.length);
    renderProfileRequests(requests);
    renderSyncProblems(syncProblems);
  } catch (err) {
    if (!isLatest()) return;
    dom.profileRequestList.replaceChildren(orgaNote(`Fehler: ${err.message}`, true));
  }
}

async function loadProfilesView(opened = openMembers()) {
  const isLatest = appPerf.guard('loadProfilesView');
  const isAdmin = state.currentUser?.role === 'ADMIN';
  dom.profileAdminArea.hidden = !isAdmin;
  dom.profileEditNote.textContent = isAdmin
    ? 'Deine Änderung gilt sofort.'
    : 'Deine Änderung geht als Anfrage an die Admins und gilt erst nach der Freigabe.';
  dom.profileMemberList.replaceChildren(orgaNote('Lade …'));
  if (isAdmin) {
    loadProfileRequests();
    loadInactiveMembers();
    refreshPlayerLinks();
  }
  try {
    // Read fresh every time: the member list carries other people's master data (birth dates, ranking)
    // and must not stay on the device or go stale for an editing admin (tests/web-static.test.mjs).
    const { players } = await callApi('listRankingMembers');
    if (!isLatest()) return;
    state.profileMembers = players;
    renderProfileMembers(opened);
  } catch (err) {
    if (!isLatest()) return;
    dom.profileMemberList.replaceChildren(orgaNote(`Fehler: ${err.message}`, true));
  }
}

async function setMemberActive(member, active) {
  try {
    const { syncStatus } = await callApi('setMemberActive', { playerId: member.playerId, active });
    const notice = SYNC_NOTICE[syncStatus] ? ` ${SYNC_NOTICE[syncStatus]} Bitte den Status dort selbst ändern.` : '';
    showToast(`${member.firstName} ${member.lastName}: ${active ? 'wieder aktiv' : 'ruhend'}.${notice}`, notice ? 6000 : undefined);
  } catch (err) {
    showToast(`Fehler: ${err.message}`, 6000);
  }
  // Always shows what the server has stored
  await loadProfilesView();
}

async function loadInactiveMembers() {
  const isLatest = appPerf.guard('loadInactiveMembers');
  dom.profileInactiveList.replaceChildren(orgaNote('Lade …'));
  try {
    const { players } = await callApi('listInactiveMembers');
    if (!isLatest()) return;
    if (players.length === 0) {
      dom.profileInactiveList.replaceChildren(orgaNote('Niemand ruht gerade.'));
      return;
    }
    const list = Object.assign(document.createElement('ul'), { className: 'person-list' });
    list.append(...players.map(member => {
      const row = memberLine(member, { tag: 'li' });
      row.classList.add('attendance-row');
      const on = document.createElement('button');
      on.type = 'button';
      on.className = 'btn btn-secondary';
      on.textContent = 'Wieder aktivieren';
      on.setAttribute('aria-label', `${fullName(member)} wieder aktivieren`);
      on.addEventListener('click', () => {
        on.disabled = true;
        setMemberActive(member, true);
      });
      row.append(on);
      return row;
    }));
    dom.profileInactiveList.replaceChildren(list);
  } catch (err) {
    if (!isLatest()) return;
    dom.profileInactiveList.replaceChildren(orgaNote(`Fehler: ${err.message}`, true));
  }
}

const SYNC_NOTICE = {
  FAILED: 'In die Teilnehmerverwaltung konnte das nicht übertragen werden.',
  NOT_FOUND: 'In der Teilnehmerverwaltung gibt es keine eindeutige Zeile mit dieser Spieler-ID.'
};

function renderSyncProblems(problems) {
  const rows = problems.map(problem => {
    const row = document.createElement('div');
    row.className = 'orga-entry';
    row.innerHTML = `<strong>${esc(problem.name)}</strong><small>${esc(SYNC_NOTICE[problem.syncStatus])} In der App ist die Änderung gespeichert.</small>`;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn btn-secondary btn-wide';
    retry.textContent = 'Erneut übertragen';
    retry.addEventListener('click', async () => {
      retry.disabled = true;
      try {
        const { syncStatus } = await callApi('retryParticipantSync', { requestId: problem.requestId });
        showToast(SYNC_NOTICE[syncStatus] || 'Übertragen.', SYNC_NOTICE[syncStatus] ? 6000 : undefined);
      } catch (err) {
        showToast(`Fehler: ${err.message}`, 6000);
      }
      await loadProfileRequests();
    });
    row.append(retry);
    return row;
  });
  dom.profileSyncProblems.replaceChildren(...(rows.length ? [orgaCard(rows)] : []));
}

// Who is open stays open when the list is drawn anew, for instance after saving or a decision on a request
const openMembers = () => new Set([...dom.profileMemberList.querySelectorAll('details')].filter(row => row.open).map(row => row.dataset.member));

function renderProfileMembers(opened = openMembers()) {
  globalThis.appPerf?.frame('profiles');
  const needle = dom.profileMemberSearch.value.trim().toLowerCase();
  const isAdmin = state.currentUser?.role === 'ADMIN';
  const rows = (state.profileMembers || []).filter(m => fullName(m).toLowerCase().includes(needle)).map(member => {
    const row = document.createElement('details');
    row.className = 'fold';
    row.dataset.member = member.playerId;
    const title = document.createElement('summary');
    title.append(memberLine(member));
    if (isAdmin) {
      const access = document.createElement('small');
      access.dataset.accessOf = member.playerId;
      title.querySelector('.person-name').append(access);
    }
    row.append(title);
    // Built when opened: the list can hold many people and most rows are never opened
    const fill = () => {
      if (!row.open || row.querySelector('.member-file')) return;
      row.append(memberFile(member, isAdmin));
    };
    row.addEventListener('toggle', () => {
      fill();
      if (row.open) refreshPlayerLinks();
    });
    row.open = opened.has(member.playerId);
    fill();
    return row;
  });
  dom.profileMemberList.replaceChildren(rows.length ? orgaCard(rows) : orgaNote(needle ? 'Niemand gefunden.' : 'Noch keine Mitglieder.'));
  markMemberAccess();
}

// Who is still missing in the app: visible in the list, without opening anybody. Who has it needs no word.
// Fills the marks and the part "App-Zugang" of open files, the files stay open.
function markMemberAccess() {
  const links = new Map((state.playerLinks || []).map(p => [p.playerId, p]));
  document.querySelectorAll('[data-access-of]').forEach(mark => {
    const link = links.get(mark.dataset.accessOf);
    mark.textContent = !link || link.linked ? '' : link.invitePending ? 'Code offen' : 'Kein Zugang';
    mark.hidden = !mark.textContent;
  });
  document.querySelectorAll('.member-access').forEach(box => box.refresh());
}

// Somebody may have redeemed a code in the meantime. Asked when an admin looks, never on a timer.
function refreshPlayerLinks(ttl = 10000) {
  if (state.currentUser?.role !== 'ADMIN' || state.orgaChecks?.links?.state === 'pending') return undefined;
  return orgaRefresh('links', ttl, loadPlayerLinks);
}

// A field below its label
function labelled(text, field, id) {
  const wrap = document.createElement('div');
  const label = document.createElement('label');
  label.className = 'field-label';
  label.htmlFor = field.id = id;
  label.textContent = text;
  field.classList.add('field');
  wrap.append(label, field);
  return wrap;
}

// Mitgliederakte (Navigation 2.0, Phase 3): one person, everything the actor may do with her in one place.
// The lists Wertungszuordnung and Einladungen & Rollen stay as views over everybody; all three use the same functions.
// Red stays with the two steps that take something away: resting and blocking (Umsetzungsplan, Runde E).
function memberFile(member, isAdmin) {
  const file = document.createElement('div');
  file.className = 'member-file';
  const part = (title, ...content) => {
    const section = document.createElement('div');
    section.className = 'detail-part';
    const h = document.createElement('h4');
    h.className = 'detail-label';
    h.textContent = title;
    section.append(h, ...content);
    file.append(section);
  };
  part('Stammdaten', profileMemberForm(member, isAdmin));
  if (isAdmin && typeof member.alphaTester === 'boolean') {
    const { row, input } = switchRow('Alphatester', member.alphaTester);
    input.addEventListener('change', async () => {
      input.disabled = true;
      const enabled = input.checked;
      input.checked = member.alphaTester;
      try {
        const saved = await callApi('setAlphaTester', { playerId: member.playerId, enabled });
        member.alphaTester = input.checked = saved.enabled;
        showToast(saved.enabled ? 'In der Testgruppe.' : 'Aus der Testgruppe entfernt.');
      } catch (err) {
        showToast(err.message, 5000);
      } finally {
        input.disabled = false;
      }
    });
    part('Testgruppe', row, orgaNote('Gilt für Funktionen mit Freigabe „Alphatester und Admins“. Die Rolle bleibt gleich.'));
  }
  const ranking = document.createElement('div');
  ranking.className = 'field-row ranking-fields';
  const drawRanking = () => {
    const [year, select] = rankingMemberControls(member, drawRanking);
    ranking.replaceChildren(labelled('Jahrgang', year, `Jahrgang-${member.playerId}`), labelled('Rangliste', select, `Rangliste-${member.playerId}`));
  };
  drawRanking();
  part('Wertung', ranking);
  if (isAdmin) part('App-Zugang', memberAccess(member));
  if (isAdmin) {
    const points = document.createElement('button');
    points.type = 'button';
    points.className = 'btn btn-secondary btn-wide';
    points.textContent = 'Anwesenheit korrigieren';
    points.addEventListener('click', openClosedSessions);
    part('Punkte', orgaNote('Punkte kommen aus der Anwesenheit. Öffne den Termin und korrigiere sie dort.'), points);
  }
  return file;
}

// The box stays the same as long as the file is open. refresh() only brings status, role and the red button up to
// date, so a code that is on screen stays there.
function memberAccess(member) {
  const box = document.createElement('div');
  box.className = 'member-access';
  const status = orgaNote('');
  status.setAttribute('role', 'status');
  const role = document.createElement('select');
  fillSelect(role, Object.entries(ROLE_LABELS));
  let picked = false;
  role.addEventListener('change', () => { picked = true; });
  const code = document.createElement('div');
  code.className = 'member-invite';
  code.setAttribute('role', 'status');
  code.hidden = true;
  const button = (cls, text) => Object.assign(document.createElement('button'), { type: 'button', className: `btn ${cls} btn-wide`, textContent: text });
  const make = button('btn-secondary', 'Code erzeugen');
  const block = button('btn-decline', 'Zugang sperren');
  // One after the other: a block also withdraws a code that is still open
  const run = async task => {
    make.disabled = block.disabled = true;
    try {
      await task();
    } catch (err) {
      showToast(`Fehler: ${err.message}`);
    }
    make.disabled = block.disabled = false;
  };
  make.addEventListener('click', () => run(async () => {
    const invite = await createInviteFor(member.playerId, role.value);
    code.innerHTML = `Einladungscode, wird nur jetzt angezeigt: <strong>${esc(invite.code)}</strong>${esc(invite.expiry)}`;
    code.append(inviteCopyButton(member.firstName, invite.code, invite.expiresAt));
    code.hidden = false;
  }));
  block.addEventListener('click', () => run(async () => {
    if (await blockAccessFor(member.playerId)) code.hidden = true;
  }));
  box.refresh = () => {
    const link = (state.playerLinks || []).find(p => p.playerId === member.playerId);
    const text = !link ? 'Stand des Zugangs wird geladen …'
      : link.linked ? `${ROLE_LABELS[link.role] || link.role}, ${link.deviceCount === 1 ? '1 Gerät' : `${link.deviceCount} Geräte`}`
        : (link.invitePending ? 'Code offen, noch kein Gerät' : 'Kein Zugang');
    // Read aloud only when it changed
    if (status.textContent !== text) status.textContent = text;
    if (!picked) role.value = link && link.role ? link.role : 'PLAYER';
    // Locking oneself out from here would be one tap too easy
    block.hidden = !link || !link.linked || member.playerId === state.currentUser?.playerId;
  };
  box.refresh();
  box.append(status, labelled('Rolle für den neuen Code', role, `Rolle-${member.playerId}`), make, code, block);
  return box;
}

function profileMemberForm(member, isAdmin) {
  const form = document.createElement('div');
  const field = (label, type, value, maxLength) => {
    const input = document.createElement('input');
    input.type = type;
    input.value = value;
    if (maxLength) input.maxLength = maxLength;
    form.append(labelled(label, input, `${label}-${member.playerId}`));
    return input;
  };
  const first = field('Vorname', 'text', member.firstName, 50);
  const last = field('Nachname', 'text', member.lastName, 50);
  const birth = field('Geburtsdatum', 'date', member.birthDate, 0);
  birth.min = '1900-01-01';
  birth.max = berlinToday();
  // Only admins get the address. The member sets it alone, so it is shown here but not editable.
  if (typeof member.email === 'string') {
    const mail = orgaNote(member.email ? `E-Mail: ${member.email}` : 'Keine E-Mail hinterlegt.');
    mail.classList.add('member-email');
    form.append(mail);
  }
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'btn btn-secondary btn-wide';
  save.textContent = isAdmin ? 'Speichern' : 'Anfrage an Admins senden';
  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      const result = await callApi('editMemberProfile', { playerId: member.playerId, firstName: first.value, lastName: last.value, birthDate: birth.value });
      if (result.applied) {
        Object.assign(member, result.member);
        showToast(SYNC_NOTICE[result.syncStatus] ? `Gespeichert. ${SYNC_NOTICE[result.syncStatus]}` : 'Gespeichert.', SYNC_NOTICE[result.syncStatus] ? 6000 : undefined);
        // Always shows what the server has stored. The person stays open, the keyboard goes on with the name.
        renderProfileMembers();
        dom.profileMemberList.querySelector(`[data-member="${member.playerId}"]`)?.querySelector('summary').focus({ preventScroll: true });
        loadProfileRequests();
      } else {
        showToast('Anfrage an die Admins geschickt.');
      }
    } catch (err) {
      showToast(`Fehler: ${err.message}`, 6000);
    }
    save.disabled = false;
  });
  form.append(save);
  if (isAdmin && member.playerId !== state.currentUser?.playerId) {
    const rest = document.createElement('button');
    rest.type = 'button';
    rest.className = 'btn btn-decline btn-wide';
    rest.textContent = 'Auf ruhend setzen';
    rest.addEventListener('click', async () => {
      if (!(await askInPage(`${member.firstName} ${member.lastName} auf ruhend setzen? Die Person kann sich dann nicht mehr anmelden, ihre Punkte bleiben.`, 'Auf ruhend setzen'))) return;
      rest.disabled = true;
      setMemberActive(member, false);
    });
    form.append(rest);
  }
  return form;
}

dom.profileMemberSearch.addEventListener('input', () => renderProfileMembers());

function profileChangeLines(request) {
  const { current, requested } = request;
  const lines = [];
  if (current.firstName !== requested.firstName || current.lastName !== requested.lastName) {
    lines.push(`Name: ${current.firstName} ${current.lastName} → ${requested.firstName} ${requested.lastName}`);
  }
  if (current.birthDate !== requested.birthDate) {
    const shown = value => (value ? germanDate(value) : 'leer');
    lines.push(`Geburtsdatum: ${shown(current.birthDate)} → ${shown(requested.birthDate)}`);
  }
  if (request.requestedBy) lines.push(`Beantragt von ${request.requestedBy}`);
  if (request.listNow !== request.listAfter) {
    lines.push(`Wechselt damit in die Rangliste ${RANKING_GROUP_LABELS[request.listAfter]}, die ganze laufende Saison zieht mit.`);
  }
  return lines;
}

function renderProfileRequests(requests) {
  if (requests.length === 0) {
    dom.profileRequestList.replaceChildren(orgaNote('Keine offenen Anfragen.'));
    return;
  }
  dom.profileRequestList.replaceChildren(orgaCard(requests.map(request => {
    const row = document.createElement('div');
    row.className = 'orga-entry';
    const name = `${request.current.firstName} ${request.current.lastName}`;
    row.innerHTML = `<strong>${esc(name)}, ${esc(formatDate(request.createdAt.substring(0, 10)))}</strong>${profileChangeLines(request).map(text => `<p>${esc(text)}</p>`).join('')}`;
    const note = document.createElement('input');
    note.type = 'text';
    note.className = 'field';
    note.maxLength = 200;
    note.placeholder = 'Begründung (optional)';
    note.setAttribute('aria-label', `Begründung zur Anfrage von ${name}`);
    const actions = document.createElement('div');
    actions.className = 'player-actions';
    const approve = document.createElement('button');
    approve.type = 'button';
    approve.className = 'btn btn-confirm';
    approve.textContent = 'Freigeben';
    const reject = document.createElement('button');
    reject.type = 'button';
    reject.className = 'btn btn-secondary';
    reject.textContent = 'Ablehnen';
    const decide = async decision => {
      approve.disabled = true;
      reject.disabled = true;
      try {
        const { syncStatus } = await callApi('decideProfileRequest', { requestId: request.requestId, decision, note: note.value });
        if (decision !== 'APPROVE') showToast('Anfrage abgelehnt.');
        else if (SYNC_NOTICE[syncStatus]) showToast(`Freigegeben. ${SYNC_NOTICE[syncStatus]}`, 6000);
        else showToast('Änderung freigegeben.');
      } catch (err) {
        showToast(`Fehler: ${err.message}`, 6000);
      }
      // Always shows what the server has stored
      await loadProfilesView();
    };
    approve.addEventListener('click', () => decide('APPROVE'));
    reject.addEventListener('click', () => decide('REJECT'));
    actions.append(approve, reject);
    row.append(note, actions);
    return row;
  })));
}

async function loadRankingMembers() {
  const isLatest = appPerf.guard('loadRankingMembers');
  dom.rankingMemberList.replaceChildren(orgaNote('Lade …'));
  try {
    const { players } = await callApi('listRankingMembers');
    if (!isLatest()) return;
    appPerf.frame('ranking');
    state.rankingMembers = players;
    renderRankingMembers();
  } catch (err) {
    if (!isLatest()) return;
    dom.rankingMemberList.replaceChildren(orgaNote(`Fehler: ${err.message}`, true));
  }
}

function autoGroupLabel(member) {
  // What automatic means for this person, so the choice is not a guess
  const group = scoringRankingGroup_({ birthYear: member.birthYear }, new Date().getFullYear());
  return `Automatisch (${RANKING_GROUP_LABELS[group]})`;
}

function renderRankingMembers() {
  const needle = dom.rankingMemberSearch.value.trim().toLowerCase();
  // Set by hand first, those are the ones somebody decided. The order inside stays by name.
  const byHand = m => (m.rankingGroup && m.rankingGroup !== 'AUTO' ? 0 : 1);
  const rows = (state.rankingMembers || [])
    .filter(m => fullName(m).toLowerCase().includes(needle))
    .slice().sort((a, b) => byHand(a) - byHand(b))
    .map(member => {
      const row = document.createElement('div');
      row.className = 'orga-entry';
      const line = memberLine(member, { note: byHand(member) === 0 ? 'von Hand' : '' });
      const [year, select] = rankingMemberControls(member, renderRankingMembers);
      year.placeholder = 'Jahrgang';
      select.classList.add('field');
      line.append(year);
      row.append(line, select);
      return row;
    });
  dom.rankingMemberList.replaceChildren(rows.length ? orgaCard(rows) : orgaNote(needle ? 'Niemand gefunden.' : 'Noch keine Mitglieder.'));
}

// Jahrgang and ranking of one person: in the list Wertungszuordnung and in the member file (Navigation 2.0, Phase 3)
function rankingMemberControls(member, redraw) {
  const year = document.createElement('input');
  year.type = 'text';
  year.inputMode = 'numeric';
  year.maxLength = 4;
  year.setAttribute('aria-label', `Jahrgang von ${member.firstName} ${member.lastName}`);
  year.value = member.birthYear;
  // A trainer asks through the member data, and a known birth date already gives the year
  const yearEditable = state.currentUser?.role === 'ADMIN' && !member.birthDate;
  year.disabled = !yearEditable;
  const select = document.createElement('select');
  select.setAttribute('aria-label', `Rangliste von ${member.firstName} ${member.lastName}`);
  fillSelect(select, [['AUTO', autoGroupLabel(member)], ['ADULT', RANKING_GROUP_LABELS.ADULT], ['YOUTH', RANKING_GROUP_LABELS.YOUTH]]);
  select.value = member.rankingGroup;
  const save = async () => {
    year.disabled = true;
    select.disabled = true;
    try {
      const saved = await callApi('setPlayerRanking', { playerId: member.playerId, rankingGroup: select.value, ...(yearEditable ? { birthYear: year.value.trim() } : {}) });
      Object.assign(member, saved);
      showToast(`${member.firstName} ${member.lastName}: Rangliste ${RANKING_GROUP_LABELS[saved.effectiveGroup]}`);
      state.rankingGroup = null;
    } catch (err) {
      showToast(`Fehler: ${err.message}`, 6000);
    }
    // Always shows what the server has stored
    redraw();
  };
  year.addEventListener('change', save);
  select.addEventListener('change', save);
  return [year, select];
}

dom.rankingMemberSearch.addEventListener('input', renderRankingMembers);

function sessionLabel(s) {
  return `${formatDate(s.dateLocal)}, ${s.startLocal}–${s.endLocal}, ${s.venue}`;
}

// Only successful loads may suppress a repeat. Keep the existing UI, no extra member lists.
async function orgaRefresh(slot, ttl, load) {
  const ready = state.orgaReady ||= {};
  const last = ready[slot];
  const age = Date.now() - last?.at;
  if (age >= 0 && age < ttl && last.current()) return;
  const current = appPerf.guard('orga:' + slot, true);
  noteOrgaCheck(slot, 'pending');
  const loaded = await load();
  if (loaded && current()) ready[slot] = { at: Date.now(), current };
  // A newer load of the same slot reports for itself
  if (loaded || current()) noteOrgaCheck(slot, loaded ? 'ok' : 'failed');
  else if (state.orgaChecks?.[slot]?.state === 'pending') noteOrgaCheck(slot, 'failed');
}

// "Das steht an" must tell "nothing to do" from "not looked yet" (H12). A check that worked once stays valid
// while it is repeated, so the block does not flicker.
function noteOrgaCheck(slot, result) {
  const checks = state.orgaChecks ||= {};
  if (result === 'pending' && checks[slot]?.state === 'ok') return;
  checks[slot] = { state: result, at: Date.now() };
  renderOrgaTodo();
}

async function loadOrgaTab() {
  const isAdmin = state.currentUser?.role === 'ADMIN';
  const canManage = isAdmin || state.currentUser?.role === 'ORGANIZER';
  dom.orgaMenuAccess.hidden = !isAdmin;
  document.getElementById('orgaMenuTrainers').hidden = !isAdmin;
  dom.orgaMenuSystem.hidden = !isAdmin;
  document.getElementById('orgaMenuHealth').hidden = !isAdmin;
  document.getElementById('orgaMenuFeatures').hidden = !isAdmin;
  // Admins keep their inbox also with the switch off: what was sent before stays readable
  document.getElementById('orgaMenuFeedback').hidden = !isAdmin;
  if (isAdmin && typeof refreshFeedbackCount === 'function') orgaRefresh('feedback', 30000, refreshFeedbackCount);
  const achvClaims = isAdmin && featureOn('erfolge');
  document.getElementById('orgaMenuAchv').hidden = !achvClaims;
  document.getElementById('orgaMenuCerts').hidden = !(isAdmin && featureOn('urkunden'));
  if (achvClaims && typeof refreshAchvClaimCount === 'function') orgaRefresh('achvClaims', 30000, refreshAchvClaimCount);
  dom.orgaMenuProfiles.hidden = !canManage;
  document.getElementById('orgaFilterClosed').hidden = !isAdmin;
  // Codes are for admins only
  if (canManage && !isAdmin) dom.orgaMenuProfilesCount.textContent = 'Eine Person: Daten und Wertung';
  // The board only gets the group "Verein", nothing to load for that
  if (!canManage) return;
  if (isAdmin) orgaRefresh('profiles', 30000, refreshProfileRequestCount);
  // Back from a session: a corrected attendance or a new trainer shows at once
  if (isAdmin && state.orgaView === 'sessions' && state.orgaSessionFilter === 'CLOSED') loadClosedSessions();
  if (isAdmin && state.orgaView === 'trainers') loadTrainerSignups();

  noteOrgaCheck('sessions', 'pending');
  // Says that something is coming, the first load can take some seconds
  if (!state.orgaSessions && state.orgaSessionFilter !== 'CLOSED') dom.orgaSessionList.replaceChildren(orgaNote('Lade …'));
  renderTrainerMissing();

  // Trainers manage every session, whatever they chose to see on their own start page
  await Promise.all([
    cachedRead('listSessions', { allAudiences: true, menuOnly: true }, sessions => {
      state.orgaSessions = sessions;
      renderOrgaMenu();
      noteOrgaCheck('sessions', 'ok');
    }, { slot: 'orgaSessions', reuseMs: 10000 }).catch(err => {
      noteOrgaCheck('sessions', 'failed');
      if (state.orgaSessionFilter !== 'CLOSED') dom.orgaSessionList.replaceChildren(orgaNote(`Fehler: ${err.message}`, true));
      renderTrainerMissing();
    }),
    // The lists for the selection fields, the session page needs them
    orgaRefresh('templates', 10000, loadTemplates),
    isAdmin ? orgaRefresh('links', 10000, loadPlayerLinks) : null
  ]);
  if (state.detailSessionId) await loadSessionPage(state.detailSessionId);
}

// "Das steht an" (DECISIONS 34): only from data that is loaded anyway, no request of its own.
// Late things first, then by date, then what has no date.
function orgaTodoItems(sessions, today, profileRequests, isAdmin, extra = {}) {
  const inAWeek = new Date(`${today}T12:00:00Z`);
  inAWeek.setUTCDate(inAWeek.getUTCDate() + 7);
  const until = inAWeek.toISOString().substring(0, 10);
  const items = [];
  const add = (view, count, one, many, more = {}) => { if (count > 0) items.push({ view, count, text: count === 1 ? one : many, due: '', late: false, note: '', ...more }); };
  const day = iso => `${iso.substring(8, 10)}.${iso.substring(5, 7)}.`;
  if (isAdmin) {
    const jobs = extra.jobs || [];
    const last = list => {
      const known = list.map(j => j.lastOk).filter(Boolean).sort()[0];
      if (list.every(j => j.state === 'SKIPPED')) return 'Nicht eingerichtet';
      return known ? `Zuletzt am ${extra.when ? extra.when(known) : known}` : 'Noch nie gelaufen';
    };
    const backups = jobs.filter(j => j.group === 'BACKUP');
    const auto = jobs.filter(j => j.group !== 'BACKUP');
    add('health', backups.length, 'Sicherung fehlt', 'Sicherungen fehlen', { late: true, note: last(backups) });
    add('health', auto.length, 'Automatik läuft nicht', 'Automatiken laufen nicht', { late: true, note: last(auto) });
    (extra.claims || []).forEach(q => {
      const months = ['Jan. bis März', 'Apr. bis Juni', 'Juli bis Sep.', 'Okt. bis Dez.'][q.quarter - 1] + ` ${q.year}`;
      const late = today > q.deadline;
      const more = { due: q.deadline, late, note: `${months}, ${late ? 'Frist war der' : 'bis'} ${day(q.deadline)}`, claimQuarter: { year: q.year, quarter: q.quarter } };
      add('claimReview', q.toReview, 'Beleg gegenzeichnen', 'Belege gegenzeichnen', more);
      add('claimReview', q.toSend, 'Beleg verschicken', 'Belege verschicken', more);
    });
  }
  const withoutTrainer = (sessions || []).filter(s => lacksTrainer(s, today) && s.dateLocal <= until).map(s => s.dateLocal).sort();
  add(isAdmin ? 'trainers' : 'sessions', withoutTrainer.length, 'Jugendtraining ohne Trainer', 'Jugendtrainings ohne Trainer',
    { due: withoutTrainer[0] || '', note: withoutTrainer.length ? `${withoutTrainer.length > 1 ? 'Das nächste am' : 'Am'} ${day(withoutTrainer[0])}` : '' });
  if (isAdmin) {
    add('profiles', profileRequests, 'Profilanfrage freigeben', 'Profilanfragen freigeben');
    add('profiles', extra.syncProblems, 'Änderung nicht in der Teilnehmerverwaltung', 'Änderungen nicht in der Teilnehmerverwaltung');
    add('feedbackInbox', extra.reports, 'neue Meldung lesen', 'neue Meldungen lesen');
    add('achvClaims', extra.achv, 'Turnier oder Einsatz freigeben', 'Turniere und Einsätze freigeben');
  }
  const rank = item => (item.late ? 0 : item.due ? 1 : 2);
  return items.sort((a, b) => rank(a) - rank(b) || a.due.localeCompare(b.due));
}

// A youth training nobody leads yet. One rule for "Das steht an", the list of sessions and Trainerplanung, so that
// every session counted above can be found below.
function lacksTrainer(s, today) {
  return s.audience === 'YOUTH' && s.status === 'OPEN' && s.dateLocal >= today && Array.isArray(s.trainerNames) && s.trainerNames.length === 0;
}

const ORGA_CHECK_LABELS = { sessions: 'Jugendtrainings', profiles: 'Profilanfragen', claims: 'Belege', jobs: 'Automatik und Sicherung', feedback: 'Meldungen', achvClaims: 'Turniere und Einsätze' };
const ORGA_TODO_TOP = 3;

// Which parts are still loading, which could not be read. An older backend sends no overview: not checked either.
function orgaOpenChecks(isAdmin) {
  const checks = state.orgaChecks || {};
  const slots = isAdmin ? ['sessions', 'profiles', 'feedback', ...(featureOn('erfolge') ? ['achvClaims'] : [])] : ['sessions'];
  const pending = slots.filter(slot => !checks[slot] || checks[slot].state === 'pending');
  const failed = slots.filter(slot => checks[slot]?.state === 'failed');
  if (isAdmin && checks.profiles?.state === 'ok') {
    if (!state.orgaOverview?.claims && featureOn('trainerAbrechnung')) failed.push('claims');
    if (!state.orgaOverview?.jobs) failed.push('jobs');
  } else if (failed.includes('profiles')) failed.push(...(featureOn('trainerAbrechnung') ? ['claims'] : []), 'jobs');
  return { pending, failed, at: Math.min(...slots.map(slot => checks[slot]?.at || Infinity)) };
}

function renderOrgaTodo() {
  const isAdmin = state.currentUser?.role === 'ADMIN';
  const items = orgaTodoItems(state.orgaSessions, berlinToday(), state.profileRequestCount || 0, isAdmin, {
    reports: state.feedbackOpenCount || 0, achv: state.achvClaimCount || 0, syncProblems: state.orgaSyncProblems || 0,
    claims: state.orgaOverview?.claims, jobs: state.orgaOverview?.jobs, when: orgaWhen
  });
  const list = document.getElementById('orgaTodoList');
  const more = document.getElementById('orgaTodoMore');
  const status = document.getElementById('orgaTodoState');
  const shown = state.orgaTodoAll ? items : items.slice(0, ORGA_TODO_TOP);
  list.hidden = items.length === 0;
  list.replaceChildren(...shown.map(item => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'orga-todo-item';
    btn.innerHTML = `<strong>${esc(item.count)}</strong><span>${esc(item.text)}${item.note ? `<small${item.late ? ' class="is-late"' : ''}>${esc(item.note)}</small>` : ''}</span>${ico('chev')}`;
    btn.addEventListener('click', () => {
      // The review opens the quarter of this task, not the one of today
      state.claimTarget = item.claimQuarter || null;
      document.querySelector(`#orga-menu [data-orga-view="${item.view}"]`)?.click();
    });
    return btn;
  }));
  more.hidden = items.length <= ORGA_TODO_TOP;
  more.textContent = state.orgaTodoAll ? 'Weniger anzeigen' : `Alle ${items.length} anzeigen`;
  more.setAttribute('aria-expanded', String(Boolean(state.orgaTodoAll)));

  const { pending, failed, at } = orgaOpenChecks(isAdmin);
  let html = '';
  if (failed.length) {
    html = `<div class="orga-check is-open">${ico('help')}<span>Noch nicht geprüft<small>${esc(failed.map(name => ORGA_CHECK_LABELS[name]).join(', '))}</small></span><button type="button" class="btn btn-secondary" id="orgaTodoRetry">Erneut prüfen</button></div>`;
  } else if (pending.length) {
    html = `<div class="orga-check">${ico('refresh')}<span>${items.length ? 'Weiteres wird geprüft …' : 'Wird geprüft …'}</span></div>`;
  } else if (items.length === 0) {
    html = `<div class="orga-check is-done">${ico('check')}<span>Nichts offen<small>Stand ${esc(new Date(at).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }))} Uhr</small></span></div>`;
  }
  // Only when it changed: a live region would read the same line again
  if (status.innerHTML !== html && state.orgaTodoStateHtml !== html) {
    status.innerHTML = html;
    document.getElementById('orgaTodoRetry')?.addEventListener('click', () => {
      state.orgaReady = {};
      failed.forEach(name => { if (state.orgaChecks) delete state.orgaChecks[name]; });
      if (failed.includes('jobs') || failed.includes('claims')) delete state.orgaChecks?.profiles;
      renderOrgaTodo();
      loadOrgaTab();
    });
  }
  state.orgaTodoStateHtml = html;
}

document.getElementById('orgaTodoMore').addEventListener('click', () => {
  state.orgaTodoAll = !state.orgaTodoAll;
  renderOrgaTodo();
});

// "heute, 03:12 Uhr" or "21.12., 03:12 Uhr"
function orgaWhen(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const day = date.toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' });
  const time = date.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  return `${day.substring(8, 10)}.${day.substring(5, 7)}.${day.substring(0, 4) === berlinToday().substring(0, 4) ? '' : day.substring(0, 4)}, ${time} Uhr`;
}

// One row of a list of sessions in Orga, a tap opens the session
function orgaSessionRow(s, parts, mark = '') {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'orga-menu-item';
  btn.append(sessionLabel(s));
  const sub = document.createElement('span');
  sub.textContent = [s.audience === 'YOUTH' ? 'Jugend' : '', s.groupName, ...parts].filter(Boolean).join(' · ');
  if (mark) {
    const strong = document.createElement('strong');
    strong.className = 'orga-mark';
    strong.textContent = mark;
    if (sub.textContent) sub.append(' · ');
    sub.append(strong);
  }
  btn.append(sub);
  btn.addEventListener('click', () => openSession(s.sessionId));
  return btn;
}

// The white card for every list in Orga: rows with a hairline between them
function orgaCard(rows, tag = 'div') {
  const card = document.createElement(tag);
  card.className = 'orga-rows';
  card.append(...rows);
  return card;
}

// A sentence in place of a list or above it: it loads, there is nothing, something went wrong
function orgaNote(text, failed = false) {
  const note = document.createElement('p');
  note.className = 'detail-note';
  note.textContent = text;
  if (failed) note.setAttribute('role', 'alert');
  return note;
}

// A row of the card that opens, in grey a number behind its name or a line below it
function orgaFold(title, { value = '', note = '' } = {}) {
  const row = document.createElement('details');
  row.className = 'fold';
  row.innerHTML = `<summary><span class="fold-text"><span>${esc(title)}${note ? `<small>${esc(note)}</small>` : ''}</span>${value ? `<span class="fold-value">${esc(value)}</span>` : ''}</span></summary>`;
  return row;
}

const signupCountText = s => `${s.confirmedCount} ${s.confirmedCount === 1 ? 'Zusage' : 'Zusagen'}`;

// Trainerplanung, upper part: from the list of sessions that Orga has loaded anyway
function renderTrainerMissing() {
  const box = document.getElementById('trainerMissingList');
  const note = text => box.replaceChildren(orgaNote(text));
  if (!state.orgaSessions) {
    note(state.orgaChecks?.sessions?.state === 'failed' ? 'Die Termine ließen sich nicht laden. Öffne Orga noch einmal.' : 'Lade …');
    return;
  }
  const missing = state.orgaSessions.filter(s => lacksTrainer(s, berlinToday()))
    .sort((a, b) => a.dateLocal.localeCompare(b.dateLocal) || a.startLocal.localeCompare(b.startLocal));
  if (missing.length === 0) note('Kein Jugendtraining ohne Trainer.');
  else box.replaceChildren(orgaCard(missing.map(s => orgaSessionRow(s, [signupCountText(s)]))));
}

function renderOrgaMenu() {
  globalThis.appPerf?.frame('admin');
  renderTrainerMissing();
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' });
  const sessions = state.orgaSessions || state.sessions;

  // Coming sessions first. Past ones only while they are still open, newest first.
  const filter = state.orgaSessionFilter || 'COMING';
  if (filter === 'CLOSED') {
    dom.orgaSessionList.replaceChildren();
    renderClosedSessions();
    return;
  }
  const shown = filter === 'COMING'
    ? sessions.filter(s => s.dateLocal >= today)
    : sessions.filter(s => s.dateLocal < today).slice().reverse();
  dom.orgaSessionList.replaceChildren(shown.length === 0
    ? orgaNote(filter === 'COMING' ? 'Keine kommenden Termine.' : 'Kein vergangener Termin ist mehr offen.')
    : orgaCard(shown.map(s => orgaSessionRow(s, [STATUS_LABELS[s.status] || s.status, signupCountText(s)], lacksTrainer(s, today) ? 'Ohne Trainer' : ''))));
}

// Closed sessions, admins only: only they correct the attendance afterwards (DECISIONS 28), and this is the way
// there. 30 at a time, newest first. A 31st in the answer says that older ones follow.
const CLOSED_PAGE = 30;

async function loadClosedSessions(older = false) {
  if (state.currentUser?.role !== 'ADMIN') return;
  const isLatest = appPerf.guard('closedSessions');
  const before = state.orgaClosed || { list: [], more: false };
  // Back from a session the list comes again as long as it was, the numbers may have changed
  const wanted = older ? before.list.length + CLOSED_PAGE : Math.max(before.list.length, CLOSED_PAGE);
  const list = older ? before.list.slice() : [];
  state.orgaClosed = { ...before, loading: true, error: '' };
  renderOrgaMenu();
  try {
    let more = true;
    for (let page = 0; more && list.length < wanted && page < 20; page++) {
      const answer = await callApi('listSessions', { allAudiences: true, menuOnly: true, closed: true, skip: list.length });
      if (!isLatest()) return;
      // A session closed in the meantime moves the pages by one, so nothing is listed twice
      const known = new Set(list.map(s => s.sessionId));
      more = answer.length > CLOSED_PAGE;
      list.push(...answer.slice(0, CLOSED_PAGE).filter(s => s.status === 'CLOSED' && !known.has(s.sessionId)));
    }
    state.orgaClosed = { list, more, loading: false, error: '' };
  } catch (err) {
    if (!isLatest()) return;
    state.orgaClosed = { ...before, loading: false, error: err.message, older };
  }
  renderOrgaMenu();
}

function renderClosedSessions() {
  const { list, more, loading, error, older } = state.orgaClosed || { list: [], more: false, loading: true, error: '' };
  const text = error ? `Konnte nicht geladen werden: ${error}`
    : list.length ? 'Termin öffnen und dort die Anwesenheit korrigieren. Dafür brauchst du eine Begründung.'
      : loading ? 'Lade …' : 'Noch kein abgeschlossener Termin. Archivierte Jahre stehen hier nicht.';
  dom.orgaSessionList.append(orgaNote(text, Boolean(error)), ...(list.length ? [orgaCard(list.map(s => orgaSessionRow(s, [`${s.presentCount} anwesend`])))] : []));
  if (!error && !(more && list.length)) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-secondary btn-wide orga-more';
  btn.disabled = Boolean(loading);
  btn.textContent = error ? 'Erneut versuchen' : loading ? 'Lade …' : 'Ältere zeigen';
  btn.addEventListener('click', async () => {
    await loadClosedSessions(error ? older : true);
    if (state.orgaSessionFilter !== 'CLOSED') return;
    // Drawn anew: the keyboard goes on with the first added row, after an error with the button
    const next = dom.orgaSessionList.querySelectorAll('.orga-menu-item')[list.length] || dom.orgaSessionList.querySelector('.orga-more');
    next?.focus({ preventScroll: true });
  });
  dom.orgaSessionList.append(btn);
}

function setOrgaSessionFilter(filter) {
  state.orgaSessionFilter = filter;
  document.querySelectorAll('#orgaSessionFilter button').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.filter === filter)));
}

document.querySelectorAll('#orgaSessionFilter button').forEach(btn => {
  btn.addEventListener('click', () => {
    setOrgaSessionFilter(btn.dataset.filter);
    if (btn.dataset.filter === 'CLOSED') loadClosedSessions();
    else renderOrgaMenu();
  });
});

// "Anwesenheit korrigieren" under Wertung and in the member file: points come from the attendance, so that is
// where a mistake is put right. It takes the place of the point correction (DECISIONS 49).
function openClosedSessions() {
  setOrgaSessionFilter('CLOSED');
  navigate(() => showOrgaView('sessions'));
  loadClosedSessions();
}
document.getElementById('correctAttendanceBtn').addEventListener('click', openClosedSessions);

function fillSelect(select, entries) {
  const selected = select.value;
  select.replaceChildren();
  entries.forEach(([value, text]) => {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = text;
    select.append(opt);
  });
  if (entries.some(([value]) => value === selected)) select.value = selected;
}

async function loadTemplates() {
  const isLatest = appPerf.guard('loadTemplates');
  try {
    const { templates, venues, trainers } = await callApi('listTemplates');
    if (!isLatest()) return;
    state.trainers = trainers;
    state.templates = templates.sort((a, b) => a.weekdayIso - b.weekdayIso || a.startLocal.localeCompare(b.startLocal));
    const venueEntries = venues.map(code => [code, code]);
    [dom.editVenue, dom.newVenue, dom.templateVenue].forEach(select => fillSelect(select, venueEntries));
    fillSelect(dom.templateTrainer, [['', 'Kein Trainer'], ...trainers.map(t => [t.playerId, t.name])]);
    renderTemplateRows();
    return true;
  } catch (err) {
    if (!isLatest()) return;
    showToast(`Fehler: ${err.message}`);
    if (!state.templates) document.getElementById('templateRows').replaceChildren(orgaNote(`Fehler: ${err.message}`, true));
  }
}

// Trainingsplan: a row per standard session and one for a new one. There is one form, it belongs to the row that is
// open, so nothing empty lies around (Umsetzungsplan, Runde E). While a row is open the list is not drawn again:
// somebody may be typing there.
function renderTemplateRows() {
  if (state.templateId !== null) return;
  const box = document.getElementById('templateRows');
  // The form is needed again, so it leaves the rows before they go
  dom.templateForm.hidden = true;
  box.after(dom.templateForm);
  if (!state.templates) {
    box.replaceChildren(orgaNote('Lade …'));
    return;
  }
  box.replaceChildren(orgaCard([...state.templates, null].map(t => {
    const row = t
      ? orgaFold(`${WEEKDAYS[t.weekdayIso]} ${t.startLocal}–${t.endLocal}, ${t.venue}`, { note: [t.audience === 'YOUTH' ? 'Jugend' : 'Erwachsene', t.groupName, t.active ? '' : 'inaktiv'].filter(Boolean).join(' · ') })
      : orgaFold('+ Neuer Standardtermin');
    row.dataset.template = t ? t.templateId : '';
    row.addEventListener('toggle', () => {
      if (row.open) openTemplate(row, t);
      else if (state.templateId === row.dataset.template) state.templateId = null;
    });
    return row;
  })));
}

// Opens one row with the form, the others close. Without a row all are closed and the list is up to date.
function openTemplate(row, t) {
  if (!row) {
    state.templateId = null;
    renderTemplateRows();
    return;
  }
  state.templateId = row.dataset.template;
  document.getElementById('templateRows').querySelectorAll('details').forEach(other => { if (other !== row) other.open = false; });
  // Closed and opened again: what was typed is still there
  if (dom.templateForm.parentElement === row) return;
  showTemplate(t);
  row.append(dom.templateForm);
  dom.templateForm.hidden = false;
}

function showTemplate(t) {
  // The weekday is fixed once sessions exist for it
  dom.templateWeekday.disabled = Boolean(t);
  dom.templateWeekday.value = String(t ? t.weekdayIso : 1);
  dom.templateStart.value = t ? t.startLocal : '';
  dom.templateEnd.value = t ? t.endLocal : '';
  dom.templateVenue.value = t ? t.venue : dom.templateVenue.options[0]?.value || '';
  dom.templateTrainer.value = t ? t.trainerPlayerId : '';
  dom.templateAudience.value = t ? t.audience : 'ADULT';
  dom.templateGroup.value = t ? (t.groupName || '') : '';
  dom.templateActive.checked = t ? t.active : true;
  dom.templateApply.checked = false;
  dom.templateApplyWrap.hidden = !t;
}

async function loadPlayerLinks() {
  const isLatest = appPerf.guard('loadPlayerLinks');
  try {
    const { players } = await callApi('listPlayerLinks');
    if (!isLatest()) return;
    state.playerLinks = players;
    markMemberAccess();
    return true;
  } catch (err) {
    if (!isLatest()) return;
    showToast(`Fehler: ${err.message}`);
  }
}

async function loadRoster(sessionId) {
  const isLatest = appPerf.guard('roster');
  try {
    const data = await callApi('getSessionRoster', { sessionId });
    if (!isLatest() || state.detailSessionId !== sessionId) return;
    renderRoster(sessionId, data.roster, data.session, data.otherPlayers || []);
  } catch (err) {
    if (!isLatest() || state.detailSessionId !== sessionId) return;
    dom.orgaRosterContainer.innerHTML = `<p class="detail-note" role="alert">Fehler: ${esc(err.message)}</p>`;
  }
}

// Hinweis über der Verwaltung eines Termins unter „Zusage zählt“ (DECISIONS 28)
function signupSessionHint(status) {
  if (status === 'CANCELED') return 'Dieser Termin ist abgesagt und zählt nicht für die Wertung.';
  if (status === 'CLOSED') return 'Abgeschlossen: Alle Zugesagten gelten als anwesend. Korrigieren kann nur ein Admin, mit Begründung.';
  return 'Wer bis 9 Uhr am Morgen nach dem Training zugesagt hat, gilt beim Abschluss als anwesend.';
}

// When a session closes by itself depends on the rules of its day: since 2027 at 09:00 the morning after
// (DECISIONS 28), under the shared list one evening later, under the old rules the same evening.
function autoCloseText(session, shared) {
  if (session?.signupUntil) return `am ${formatDeadline(session.signupUntil)}`;
  return shared ? 'am Abend danach gegen 23 Uhr' : 'am selben Abend gegen 23 Uhr';
}

function renderRoster(sessionId, roster, session, otherPlayers) {
  dom.orgaRosterContainer.replaceChildren();

  const isOpen = session.status === 'OPEN';
  // The roster itself does not say until when one can sign up, the page of the session does
  state.autoClose = autoCloseText(state.detailSession?.sessionId === sessionId ? state.detailSession : session, session.sharedAttendance);
  document.getElementById('closeHint').textContent = `Sonst geschieht das automatisch ${state.autoClose}.`;
  const hints = {
    OPEN: `Wird ${state.autoClose} automatisch abgeschlossen. Bis dahin kannst du hier korrigieren.`,
    CLOSING: 'Der Abschluss wurde begonnen, die Liste ist gesperrt.',
    CLOSED: 'Abgeschlossen nach den alten Regeln. Hier lässt sich nichts mehr ändern.',
    CANCELED: 'Dieser Termin ist abgesagt.',
    PLANNED: 'Dieser Termin ist noch nicht geöffnet.'
  };
  // „Zusage zählt“ (DECISIONS 28): Ein älteres Backend nennt den Modus noch nicht, dann zählt der aus der Anwesenheit
  const mode = session.attendanceMode || (state.attendance && state.attendance.mode) || 'SHARED';
  state.signupSession = Boolean(session.sharedAttendance) && mode === 'SIGNUP';
  dom.orgaSessionHint.textContent = state.signupSession
    ? signupSessionHint(session.status)
    : session.sharedAttendance
      ? 'Die Anwesenheit pflegen alle Mitglieder oben unter „Wer war da?“.'
      : hints[session.status] || '';
  state.sharedSession = Boolean(session.sharedAttendance);

  // A confirmation counts as attendance unless a trainer set ABSENT
  const isPresent = p => p.attendanceState === 'PRESENT' || (p.attendanceState === 'UNKNOWN' && p.registrationState === 'CONFIRMED');
  const present = roster.filter(isPresent);
  const absent = roster.filter(p => !isPresent(p) && p.attendanceState === 'ABSENT');
  const addable = [...otherPlayers, ...roster.filter(p => !isPresent(p) && p.attendanceState !== 'ABSENT')]
    .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));

  const section = (title, players, actionLabel, nextState) => {
    const heading = Object.assign(document.createElement('h3'), { className: 'detail-label', textContent: `${title} (${players.length})` });
    const list = Object.assign(document.createElement('ul'), { className: 'person-list' });
    list.append(...players.map(player => {
      const name = fullName(player);
      const row = personRow({ playerId: player.playerId, name, initials: nameInitials(name) });
      if (!isOpen) return row;
      row.classList.add('attendance-row');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary';
      btn.textContent = actionLabel;
      btn.setAttribute('aria-label', `${actionLabel}: ${name}`);
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await callApi('setAttendance', { sessionId, playerId: player.playerId, state: nextState });
          await loadRoster(sessionId);
        } catch (err) {
          showToast(`Fehler: ${err.message}`);
          btn.disabled = false;
        }
      });
      row.append(btn);
      return row;
    }));
    dom.orgaRosterContainer.append(heading, list);
  };
  if (!session.sharedAttendance) {
    section('Anwesend', present, 'Austragen', 'ABSENT');
    if (absent.length > 0 || isOpen) section('Nicht da', absent, 'Eintragen', 'PRESENT');
  }

  dom.walkInBox.hidden = session.sharedAttendance || !isOpen || addable.length === 0;
  fillSelect(dom.walkInSelect, addable.map(p => [p.playerId, `${p.firstName} ${p.lastName}`]));

  const canEdit = isOpen || session.status === 'PLANNED';
  dom.sessionEditBox.hidden = !canEdit;
  dom.cancelSessionBox.hidden = !canEdit && !(session.sharedAttendance && session.status === 'CLOSED');
  dom.closeBox.hidden = !isOpen && session.status !== 'CLOSING';
  dom.closeSessionBtn.disabled = false;
  const closing = session.status === 'CLOSING';
  dom.closeBox.querySelector('summary').textContent = closing ? 'Abschluss fortsetzen' : 'Jetzt schon abschließen';
  dom.closeSessionBtn.innerHTML = closing ? `${ico('repeat')} Abschluss fortsetzen` : `${ico('lock')} Jetzt schon abschließen`;
  dom.editStart.value = session.startLocal || '';
  dom.editEnd.value = session.endLocal || '';
  dom.editVenue.value = session.venue || '';

  // Nothing left to manage, for instance at a canceled session: then the card goes too
  const empty = [dom.walkInBox, dom.sessionEditBox, dom.closeBox, dom.cancelSessionBox].every(box => box.hidden) && !dom.orgaRosterContainer.children.length;
  state.rosterShown = empty ? null : sessionId;
  dom.orgaSessionTools.hidden = empty;
}

const thisYear = new Date().getFullYear();
// In December the running season too: 2026 can be archived from 30.12. on, the server decides
const lastArchiveYear = new Date().getMonth() === 11 ? thisYear : thisYear - 1;
fillSelect(dom.archiveYear, [lastArchiveYear, lastArchiveYear - 1].map(year => [String(year), String(year)]));

function archiveSummary(res) {
  const lines = [`${res.participants} Teilnehmer, ${res.totalPoints} ${res.oldRules ? 'Teilnahmen (alte Regeln)' : 'Punkte'}, Quelle: ${res.source}.`];
  res.blockers.forEach(code => lines.push(ERROR_MESSAGES[code] || code));
  if (res.unmatchedKeys.length > 0) lines.push(`Nicht zugeordnet: ${res.unmatchedKeys.join(', ')}`);
  if (res.invalidKeys.length > 0) lines.push(`Ungültig: ${res.invalidKeys.join(', ')}`);
  return lines.join(' ');
}

// The preview the admin has seen. Only exactly that one can be archived.
let archiveChecked = null;

dom.archiveYear.addEventListener('change', () => {
  archiveChecked = null;
  dom.archiveInfo.textContent = '';
  dom.archiveApplyBtn.disabled = true;
});

dom.archivePreviewBtn.addEventListener('click', async () => {
  const seasonYear = dom.archiveYear.value;
  archiveChecked = null;
  dom.archivePreviewBtn.disabled = true;
  dom.archiveApplyBtn.disabled = true;
  try {
    const res = await callApi('archiveSeason', { seasonYear });
    if (dom.archiveYear.value !== seasonYear) return;
    dom.archiveInfo.textContent = archiveSummary(res);
    archiveChecked = res.canApply ? res : null;
    dom.archiveApplyBtn.disabled = !res.canApply;
  } catch (err) {
    dom.archiveInfo.textContent = `Fehler: ${err.message}`;
  } finally {
    dom.archivePreviewBtn.disabled = false;
  }
});

dom.archiveApplyBtn.addEventListener('click', async () => {
  const checked = archiveChecked;
  if (!checked) return;
  if (!(await askInPage(`Saison ${checked.seasonYear} endgültig archivieren? ${archiveSummary(checked)} Das lässt sich in der App nicht rückgängig machen.`, `${checked.seasonYear} archivieren`))) return;
  archiveChecked = null;
  dom.archiveApplyBtn.disabled = true;
  try {
    const res = await callApi('archiveSeason', { seasonYear: checked.seasonYear, apply: true, checksum: checked.checksum });
    dom.archiveInfo.textContent = `Archiviert. ${archiveSummary(res)}`;
  } catch (err) {
    dom.archiveInfo.textContent = `Fehler: ${err.message}`;
  }
});

dom.closeSessionBtn.addEventListener('click', async () => {
  const sessionId = state.detailSessionId;
  const then = state.signupSession
    ? 'Danach sind keine Zu- und Absagen mehr möglich, und alle Zugesagten gelten als anwesend.'
    : state.sharedSession
      ? 'Danach sind keine Zu- und Absagen mehr möglich, die Anwesenheit bleibt bis zur Frist offen.'
      : 'Alle als anwesend Markierten bekommen +1 Punkt, danach sind keine Änderungen mehr möglich.';
  const question = `Termin jetzt schon abschließen? Sonst geschieht das automatisch ${state.autoClose}. ${then}`;
  if (!(await askInPage(question, 'Abschließen'))) {
    return;
  }

  dom.closeSessionBtn.disabled = true;
  try {
    const res = await callApi('closeSession', { sessionId });
    showToast(state.signupSession
      ? `Termin abgeschlossen. ${res.awardedCount === 1 ? 'Eine Zusage gilt' : `${res.awardedCount} Zusagen gelten`} als anwesend.`
      : state.sharedSession ? 'Termin abgeschlossen. Die Anwesenheit bleibt bis zur Frist offen.' : `Spieltag abgeschlossen! ${res.awardedCount} Punkte gutgeschrieben.`);
    await loadOrgaTab();
  } catch (err) {
    showToast(`Fehler beim Abschluss: ${err.message}`, 8000);
    await loadRoster(sessionId);
  }
});

dom.walkInBtn.addEventListener('click', async () => {
  const sessionId = state.detailSessionId;
  dom.walkInBtn.disabled = true;
  try {
    await callApi('setAttendance', { sessionId, playerId: dom.walkInSelect.value, state: 'PRESENT' });
    await loadRoster(sessionId);
  } catch (err) {
    showToast(`Fehler: ${err.message}`);
  } finally {
    dom.walkInBtn.disabled = false;
  }
});

dom.cancelSessionBtn.addEventListener('click', async () => {
  const reason = dom.cancelReason.value.trim();
  if (!reason) {
    showToast(ERROR_MESSAGES.INVALID_CANCEL_DATA);
    return;
  }
  if (!(await askInPage('Möchtest du diesen Termin wirklich absagen? Zusagen bleiben gespeichert, Zu- und Absagen sind danach nicht mehr möglich.', 'Termin absagen'))) {
    return;
  }
  dom.cancelSessionBtn.disabled = true;
  try {
    await callApi('cancelSession', { sessionId: state.detailSessionId, reason });
    dom.cancelReason.value = '';
    showToast('Termin abgesagt.');
    await loadOrgaTab();
  } catch (err) {
    showToast(`Fehler: ${err.message}`);
  } finally {
    dom.cancelSessionBtn.disabled = false;
  }
});

const ROLE_SYNC_NOTICE = {
  OFF: 'Die Teilnehmerverwaltung ist noch nicht verbunden, nichts wurde geändert.',
  FAILED: 'Die Teilnehmerverwaltung konnte nicht gelesen werden, nichts wurde geändert.',
  NO_ADMIN: 'Danach gäbe es keinen Admin mehr, deshalb wurde nichts geändert. Bitte prüfe die Spalte Rolle.'
};

dom.syncRolesBtn.addEventListener('click', async () => {
  dom.syncRolesBtn.disabled = true;
  try {
    const { status, changed, members } = await callApi('syncRoles', {});
    // Rows the member sync left out because it cannot tell who is meant
    const review = members?.reviewRows || [];
    const open = review.length ? ` Nicht eindeutig, bitte in der Teilnehmerverwaltung zuordnen: Zeile ${review.join(', ')}.` : '';
    showToast((ROLE_SYNC_NOTICE[status] || `Abgeglichen: ${changed} ${changed === 1 ? 'Person' : 'Personen'} geändert.`) + open, ROLE_SYNC_NOTICE[status] || open ? 8000 : undefined);
    await loadPlayerLinks();
  } catch (err) {
    showToast(`Fehler: ${err.message}`, 6000);
  }
  dom.syncRolesBtn.disabled = false;
});

dom.bulkInviteBtn.addEventListener('click', async () => {
  const without = (state.playerLinks || []).filter(p => !p.linked && !p.invitePending).length;
  const whom = without === 1 ? 'eine Person' : without > 1 ? `${without} Personen` : 'alle aktiven Personen';
  if (!(await askInPage(`Einladungscodes für ${whom} ohne Zugang und ohne offenen Code erzeugen? Sie werden nur dieses eine Mal angezeigt.`, 'Erzeugen'))) return;
  dom.bulkInviteBtn.disabled = true;
  dom.bulkInviteResult.hidden = true;
  try {
    const { invites, expiresAt } = await callApi('createInvitesBulk', {});
    dom.bulkInviteList.replaceChildren();
    const until = new Date(expiresAt).toLocaleDateString('de-DE');
    state.bulkInviteText = invites.map(i => `${i.firstName} ${i.lastName}: ${i.code}`).join('\n');
    dom.bulkInviteList.append(...invites.map(invite => {
      const name = fullName(invite);
      const row = personRow({ playerId: invite.playerId, name: name + (invite.role === 'PLAYER' ? '' : ` (${ROLE_LABELS[invite.role]})`), initials: nameInitials(name) }, { note: invite.code });
      row.classList.add('attendance-row');
      row.append(inviteCopyButton(invite.firstName, invite.code, expiresAt, name));
      return row;
    }));
    dom.bulkInviteInfo.textContent = invites.length === 0
      ? 'Alle aktiven Personen haben schon einen Zugang oder einen offenen Code.'
      : `${invites.length === 1 ? '1 Code' : `${invites.length} Codes`}, gültig bis ${until}. Bitte jetzt sichern, danach sieht man sie nicht mehr.`;
    dom.bulkInviteCopyBtn.hidden = invites.length === 0;
    dom.bulkInviteResult.hidden = false;
    await loadPlayerLinks();
  } catch (err) {
    showToast(`Fehler: ${err.message}`, 6000);
  }
  dom.bulkInviteBtn.disabled = false;
});

// One message for one person with exactly one code (M4). Nothing of it is stored.
function inviteMessage(firstName, code, expiresAt) {
  const until = new Date(expiresAt).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' });
  return `Hallo ${firstName}, hier ist dein Code für die BadApp: ${code}\nEr gilt bis ${until} und nur einmal.\n\nSo geht es:\n1. Öffne am Handy ${location.origin}${location.pathname.replace(/index\.html$/, '')}\n2. Lege die App auf den Startbildschirm.\n3. Öffne sie dort und gib den Code ein.`;
}

function inviteCopyButton(firstName, code, expiresAt, label = firstName) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-secondary invite-copy';
  btn.textContent = 'Nachricht kopieren';
  btn.setAttribute('aria-label', `Nachricht für ${label} kopieren`);
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(inviteMessage(firstName, code, expiresAt));
      btn.textContent = 'Kopiert ✓';
      showToast(`Nachricht für ${label} kopiert.`);
    } catch (err) {
      showToast('Kopieren ging nicht, bitte den Code von Hand übernehmen.', 6000);
    }
  });
  return btn;
}

document.getElementById('accessToMembers').addEventListener('click', () => {
  document.getElementById('orgaMenuProfiles').click();
});

dom.bulkInviteCopyBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(state.bulkInviteText || '');
    showToast('Liste kopiert.');
  } catch (err) {
    showToast('Kopieren ging nicht, bitte die Liste von Hand übernehmen.', 6000);
  }
});

// App-Zugang of one person, from the member file (Navigation 2.0, Phase 3)
async function createInviteFor(playerId, role) {
  const invite = await callApi('createInvite', { playerId, role });
  if (invite.role !== role) showToast(`Rolle laut Teilnehmerverwaltung: ${ROLE_LABELS[invite.role]}.`, 6000);
  linkChanged(playerId, { invitePending: true });
  return { code: invite.code, expiresAt: invite.expiresAt, expiry: `Gültig bis ${new Date(invite.expiresAt).toLocaleDateString('de-DE')}, nur einmal verwendbar. Fügt ein Gerät hinzu, ein früherer offener Code verfällt damit.` };
}

async function blockAccessFor(playerId) {
  if (!(await askInPage('Zugang wirklich sperren? Alle Geräte des Spielers werden abgemeldet, er braucht danach neue Einladungscodes.', 'Sperren'))) return false;
  await callApi('unlinkIdentity', { playerId });
  showToast('Zugang gesperrt.');
  linkChanged(playerId, { linked: false, role: '', deviceCount: 0, invitePending: false });
  return true;
}

// The answer of the server already says what has changed, so nobody waits for the list. That comes afterwards.
function linkChanged(playerId, change) {
  const link = (state.playerLinks || []).find(p => p.playerId === playerId);
  if (link) Object.assign(link, change);
  markMemberAccess();
  loadPlayerLinks();
}

dom.saveSessionBtn.addEventListener('click', async () => {
  const sessionId = state.detailSessionId;
  dom.saveSessionBtn.disabled = true;
  try {
    await callApi('updateSession', {
      sessionId,
      venue: dom.editVenue.value.trim(),
      startLocal: dom.editStart.value,
      endLocal: dom.editEnd.value
    });
    showToast('Termin geändert. Zusagen bleiben bestehen.');
    await loadOrgaTab();
  } catch (err) {
    showToast(`Fehler: ${err.message}`, 6000);
  } finally {
    dom.saveSessionBtn.disabled = false;
  }
});

dom.createSessionBtn.addEventListener('click', async () => {
  dom.createSessionBtn.disabled = true;
  try {
    await callApi('createSession', {
      dateLocal: dom.newDate.value,
      venue: dom.newVenue.value.trim(),
      startLocal: dom.newStart.value,
      endLocal: dom.newEnd.value,
      countsForRanking: dom.newCounts.checked,
      audience: dom.newAudience.value,
      groupName: dom.newGroup.value
    });
    dom.newAudience.value = 'ADULT';
    dom.newGroup.value = '';
    dom.newDate.value = '';
    dom.newCounts.checked = true;
    dom.newStart.value = '';
    dom.newEnd.value = '';
    showToast('Termin angelegt.');
    await loadOrgaTab();
  } catch (err) {
    showToast(`Fehler: ${err.message}`, 6000);
  } finally {
    dom.createSessionBtn.disabled = false;
  }
});

dom.saveTemplateBtn.addEventListener('click', async () => {
  const templateId = dom.templateForm.parentElement.dataset.template;
  dom.saveTemplateBtn.disabled = true;
  try {
    const res = await callApi('saveTemplate', {
      templateId,
      weekdayIso: Number(dom.templateWeekday.value),
      venue: dom.templateVenue.value.trim(),
      startLocal: dom.templateStart.value,
      endLocal: dom.templateEnd.value,
      trainerPlayerId: dom.templateTrainer.value,
      audience: dom.templateAudience.value,
      groupName: dom.templateGroup.value,
      active: dom.templateActive.checked,
      applyToExisting: dom.templateApply.checked
    });
    showToast(`Gespeichert. Angepasste Termine: ${res.updatedSessions}, neu erzeugt: ${res.generatedCount}.`, 5000);
    // The row closes and shows what is stored now, read again in any case. Somebody already in another row stays there.
    if (state.templateId === templateId) state.templateId = null;
    delete state.orgaReady?.templates;
    await loadOrgaTab();
    renderTemplateRows();
    const saved = [...document.getElementById('templateRows').querySelectorAll('details')].find(row => row.dataset.template === res.templateId);
    if (state.templateId === null && saved) {
      saved.querySelector('summary').focus({ preventScroll: true });
      saved.scrollIntoView({ block: 'nearest' });
    }
  } catch (err) {
    showToast(`Fehler: ${err.message}`, 6000);
  } finally {
    dom.saveTemplateBtn.disabled = false;
  }
});

const HEALTH_JOB_LABELS = {
  backupApp: 'App-Daten', backupTrainer: 'Abrechnungen', nightlyBackup: 'Nachtlauf nach der Sicherung',
  dailyCloseSessions: 'Trainings abschließen', dailyGenerateSessions: 'Neue Termine anlegen', dailyNotifications: 'Erinnerungen vorbereiten',
  processNotificationOutbox: 'Nachrichten versenden', hourlySyncRoles: 'Rollen und Mitglieder abgleichen'
};

// One line of the page: tone ok, bad (needs you) or open (nothing known)
function healthJobRow(job) {
  const last = job.lastOk ? `zuletzt ${orgaWhen(job.lastOk)}` : 'noch nie erfolgreich';
  // A backup counts only after its copy was compared with the original, table by table
  const tabs = job.tabs > 0 ? `, ${job.tabs} Tabellen` : '';
  const note = {
    OK: job.lastOk ? orgaWhen(job.lastOk) + tabs : '',
    LATE: `Überfällig, ${last}`,
    FAILED: `Fehlgeschlagen, ${last}`,
    NEVER: 'Überfällig, noch nie erfolgreich',
    SKIPPED: 'Nicht eingerichtet',
    UNKNOWN: 'Noch kein Lauf bekannt'
  }[job.state] || job.state;
  return { label: HEALTH_JOB_LABELS[job.name] || job.name, note, tone: job.attention ? 'bad' : job.state === 'OK' ? 'ok' : 'open' };
}

function healthGroups(res) {
  const jobs = res.jobs || [];
  const rows = group => jobs.filter(job => (job.group === 'BACKUP') === (group === 'BACKUP')).map(healthJobRow);
  const unknown = { label: 'Letzte Läufe', note: 'Noch nicht geprüft, der Server ist älter als die App', tone: 'open' };
  const box = res.outbox || { pending: 0, stuck: 0, failed: 0 };
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const checked = jobs.some(job => job.group === 'BACKUP' && job.tabs > 0);
  return [
    { title: checked ? 'Letzte geprüfte Sicherung' : 'Sicherung', rows: res.jobs ? rows('BACKUP') : [unknown] },
    { title: 'Automatik', rows: res.jobs ? rows('AUTO') : [unknown] },
    { title: 'Nachrichten', rows: res.outbox ? [
      { label: 'Warteschlange', note: box.pending ? `${count(box.pending, 'Nachricht wartet', 'Nachrichten warten')}${res.oldestPendingAt ? `, älteste vom ${orgaWhen(res.oldestPendingAt)}` : ''}` : 'Leer', tone: 'ok' },
      { label: 'Zustellung', note: [box.stuck ? `${box.stuck} hängen fest` : '', box.failed ? `${box.failed} in 24 Stunden nicht zugestellt` : ''].filter(Boolean).join(', ') || 'Keine Fehler in 24 Stunden', tone: box.stuck || box.failed ? 'bad' : 'ok' }
    ] : [{ label: 'Versand', note: 'Noch nicht geprüft', tone: 'open' }] },
    { title: 'Daten', rows: [
      { label: 'Tabellen', note: res.allTablesPresent ? 'Vollständig' : `Es fehlen: ${(res.missingTables || []).join(', ')}`, tone: res.allTablesPresent ? 'ok' : 'bad' },
      { label: 'Trainingsabschlüsse', note: res.unresolvedCloseBatches ? `${count(res.unresolvedCloseBatches, 'Abschluss ist', 'Abschlüsse sind')} nicht fertig` : 'Alle fertig', tone: res.unresolvedCloseBatches ? 'bad' : 'ok' },
      // Tried out by the Worker while checking. Without its cache (test app) it says nothing.
      ...(typeof res.cacheWritable === 'boolean' ? [{ label: 'Zwischenspeicher', tone: res.cacheWritable ? 'ok' : 'bad', note: res.cacheWritable ? 'Arbeitet'
        : 'Nimmt nichts mehr an, meist ist die kostenlose Tagesmenge verbraucht. Andere sehen Änderungen bis zu 10 Minuten später, Bilder bis zu 60. In der Nacht beginnt eine neue Tagesmenge.' }] : [])
    ] }
  ];
}

function systemHealthHtml(res) {
  const groups = healthGroups(res);
  const all = groups.flatMap(g => g.rows);
  const bad = all.filter(r => r.tone === 'bad').length;
  const open = all.filter(r => r.tone === 'open').length;
  const head = bad ? `${bad} ${bad === 1 ? 'Punkt braucht' : 'Punkte brauchen'} dich` : open ? 'Kein Fehler gefunden, aber nicht alles geprüft' : 'Alles läuft';
  const icons = { ok: 'check', bad: 'warn', open: 'help' };
  const words = { ok: 'In Ordnung', bad: 'Braucht dich', open: 'Offen' };
  return `<p class="health-head is-${bad ? 'bad' : open ? 'open' : 'ok'}">${ico(icons[bad ? 'bad' : open ? 'open' : 'ok'])} ${head}</p>` + groups.map(g => `
    <h3 class="orga-group-title">${esc(g.title)}</h3>
    <ul class="orga-rows health-rows">${g.rows.map(r => `<li class="is-${r.tone}">${ico(icons[r.tone])}<span><span class="sr-only">${words[r.tone]}: </span>${esc(r.label)}<small>${esc(r.note)}</small></span></li>`).join('')}</ul>`).join('') +
    `<p class="settings-note">Geprüft am ${esc(orgaWhen(res.timestamp || new Date().toISOString()))}.</p>`;
}

async function loadSystemHealth() {
  const isLatest = appPerf.guard('systemHealth');
  const body = document.getElementById('systemHealthBody');
  body.innerHTML = '<p class="settings-note">Wird geprüft …</p>';
  dom.systemHealthBtn.disabled = true;
  try {
    const res = await callApi('getSystemHealth');
    if (isLatest()) body.innerHTML = systemHealthHtml(res);
  } catch (err) {
    if (isLatest()) body.innerHTML = `<p class="settings-note" role="alert">Noch nicht geprüft: ${esc(err.message)}</p>`;
  } finally {
    if (isLatest()) dom.systemHealthBtn.disabled = false;
  }
}

dom.systemHealthBtn.addEventListener('click', loadSystemHealth);

// --- Team knowledge. Articles are never kept in the stored answers of the app, the backend checks every call. ---

const knowledge = { articles: [], query: '', category: '', showArchived: false, editing: null, conflict: null, listScroll: 0 };
const KNOWLEDGE_ACTIONS = { CREATE: 'Angelegt', EDIT: 'Bearbeitet', ARCHIVE: 'Archiviert', RESTORE: 'Wiederhergestellt' };
const KNOWLEDGE_MAX_LINKS = 10;

function knowledgeWhen(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' });
}

function knowledgeIcon(name) {
  return `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

function knowledgeLinksHtml(links) {
  const safe = (links || []).filter(link => /^https?:\/\//i.test(link.url));
  if (safe.length === 0) return '';
  return `<ul class="orga-rows">${safe.map(link => `<li><a class="orga-menu-item" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">${esc(link.label || link.url)}</a></li>`).join('')}</ul>`;
}

// The text stays plain text in the sheet. Only for reading, "# ", "- " and "1. " at the start of a line become
// headings and lists. A short line right above a list is its heading, so older articles gain it as well.
function knowledgeBlocks(text) {
  const lines = String(text || '').split(/\r?\n/).map(line => line.trim());
  const bullet = line => /^[-•*]\s+(.+)$/.exec(line || '');
  const blocks = [];
  let open = null;
  lines.forEach((line, i) => {
    if (!line) { open = null; return; }
    const heading = /^#{1,3}\s+(.+)$/.exec(line);
    const item = bullet(line);
    const step = /^(\d{1,3})\.\s+(.+)$/.exec(line);
    const aboveList = !item && line.length <= 60 && (step
      ? bullet(lines[i + 1])
      : (i === 0 || !lines[i - 1]) && (bullet(lines[i + 1]) || /^1\.\s/.test(lines[i + 1] || '')));
    if (heading || aboveList) {
      blocks.push({ type: 'heading', text: heading ? heading[1] : line });
      open = null;
      return;
    }
    const type = item ? 'list' : step ? 'steps' : 'text';
    if (!open || open.type !== type) {
      open = { type, items: [] };
      blocks.push(open);
    }
    open.items.push(item ? { text: item[1] } : step ? { number: Number(step[1]), text: step[2] } : { text: line });
  });
  return blocks;
}

function knowledgeTextHtml(text) {
  return `<div class="knowledge-text">${knowledgeBlocks(text).map(block => {
    if (block.type === 'heading') return `<h3>${esc(block.text)}</h3>`;
    if (block.type === 'list') return `<ul>${block.items.map(item => `<li>${esc(item.text)}</li>`).join('')}</ul>`;
    if (block.type === 'steps') return `<ol>${block.items.map(item => `<li value="${item.number}">${esc(item.text)}</li>`).join('')}</ol>`;
    return `<p>${block.items.map(item => esc(item.text)).join('<br>')}</p>`;
  }).join('')}</div>`;
}

function knowledgePreview(article) {
  const block = knowledgeBlocks(article.body).find(entry => entry.type !== 'heading');
  return block ? block.items.map(item => item.text).join(', ').slice(0, 120) : '';
}

function knowledgeRowHtml(article) {
  const preview = knowledgePreview(article);
  return `<li><button class="orga-menu-item" type="button" data-knowledge="open" data-id="${esc(article.id)}">${esc(article.title)}
    <span class="knowledge-preview">${esc(article.category)}${preview ? ` · ${esc(preview)}` : ''}</span></button></li>`;
}

function renderKnowledgeList() {
  const box = document.getElementById('knowledgeList');
  if (!box) return;
  const query = knowledge.query.trim().toLowerCase();
  const archivedCount = knowledge.articles.filter(article => article.status === 'ARCHIVED').length;
  if (archivedCount === 0) knowledge.showArchived = false;
  const pool = knowledge.articles.filter(article => (article.status === 'ARCHIVED') === knowledge.showArchived);
  const categories = Array.from(new Set(pool.map(article => article.category)));
  if (!categories.includes(knowledge.category)) knowledge.category = '';
  // A search looks through all categories, a chip left on must not hide a hit
  const shown = pool.filter(article => query
    ? `${article.title} ${article.category} ${article.body} ${(article.links || []).map(link => link.label).join(' ')}`.toLowerCase().includes(query)
    : !knowledge.category || article.category === knowledge.category);
  const chip = (value, label, count) => `<button class="knowledge-chip" type="button" data-knowledge="category" data-category="${esc(value)}" aria-pressed="${value === knowledge.category}">${esc(label)} <span>${count}</span></button>`;
  box.innerHTML = `
    ${knowledge.showArchived ? '<p class="settings-note">Archiv: Diese Artikel stehen nicht mehr in der normalen Liste.</p>' : ''}
    ${!query && categories.length > 1 ? `<div class="knowledge-chips" role="group" aria-label="Kategorie">${chip('', 'Alle', pool.length)}${categories.map(category => chip(category, category, pool.filter(article => article.category === category).length)).join('')}</div>` : ''}
    ${shown.length ? `<ul class="orga-rows">${shown.map(knowledgeRowHtml).join('')}</ul>`
      : `<p class="settings-note" role="status">${query ? 'Nichts gefunden.' : 'Noch keine Artikel. Mit „Neu“ legst du den ersten an.'}</p>`}
    ${archivedCount ? `<button class="knowledge-quiet" type="button" data-knowledge="toggle-archived">${knowledge.showArchived ? 'Zurück zu den aktuellen Artikeln' : `Archiv ansehen (${archivedCount})`}</button>` : ''}`;
}

function knowledgeArticleHtml(article) {
  const archived = article.status === 'ARCHIVED';
  return `
    <article class="knowledge-article" data-id="${esc(article.id)}">
      <h2 class="section-title">${esc(article.title)}</h2>
      <p class="knowledge-meta">${esc(article.category)} · geändert ${esc(knowledgeWhen(article.updatedAt))}, ${esc(article.updatedByName || 'unbekannt')}</p>
      ${archived ? '<p class="settings-note">Dieser Artikel ist archiviert.</p>' : ''}
      <div class="knowledge-paper">${article.body.trim() ? knowledgeTextHtml(article.body) : '<p class="settings-note">Noch kein Text.</p>'}</div>
      ${knowledgeLinksHtml(article.links)}
      <button class="btn btn-secondary btn-wide" type="button" data-knowledge="${archived ? 'restore' : 'edit'}">${archived ? 'Wiederherstellen' : 'Bearbeiten'}</button>
      <details class="fold">
        <summary>Mehr</summary>
        <div class="knowledge-actions">
          <button class="btn btn-secondary" type="button" data-knowledge="history">Verlauf</button>
          ${archived ? '' : '<button class="btn btn-secondary" type="button" data-knowledge="archive">Archivieren</button>'}
        </div>
        <div class="knowledge-history"></div>
      </details>
    </article>`;
}

// The list, one article or the form. state.knowledgePage says which, so that the back button knows it too.
function renderKnowledge() {
  globalThis.appPerf?.frame('knowledge');
  const body = document.getElementById('knowledgeBody');
  const article = knowledge.articles.find(item => item.id === state.knowledgePage);
  document.getElementById('knowledgeHead').hidden = Boolean(knowledge.editing || article);
  if (knowledge.editing) {
    renderKnowledgeForm(body);
    return;
  }
  if (article) {
    body.innerHTML = knowledgeArticleHtml(article);
    return;
  }
  state.knowledgePage = null;
  body.innerHTML = `
    <div class="knowledge-tools">
      <input id="knowledgeSearch" type="search" placeholder="Suchen" aria-label="Trainer- und Vereinswissen durchsuchen" value="${esc(knowledge.query)}">
      <button class="btn btn-secondary" type="button" data-knowledge="new">${knowledgeIcon('plus')} Neu</button>
    </div>
    <div id="knowledgeList"></div>`;
  document.getElementById('knowledgeSearch').addEventListener('input', event => {
    knowledge.query = event.target.value;
    renderKnowledgeList();
  });
  renderKnowledgeList();
}

// Forward to an article or the form, with an entry in the history
function openKnowledgePage(page) {
  if (!state.knowledgePage) knowledge.listScroll = window.scrollY;
  navigate(() => {
    state.knowledgePage = page;
    renderKnowledge();
  });
}

// Back and forward inside the section (popstate)
function showKnowledgePage() {
  renderKnowledge();
  window.scrollTo(0, state.knowledgePage ? 0 : knowledge.listScroll);
}

function knowledgeLinkRowHtml(link, index) {
  return `<div class="knowledge-link-row" role="group" aria-label="Link ${index + 1}">
    <input type="text" maxlength="80" data-link="label" placeholder="Bezeichnung" aria-label="Bezeichnung" value="${esc(link.label || '')}">
    <button class="knowledge-remove" type="button" data-knowledge="remove-link" aria-label="Link ${index + 1} entfernen">${knowledgeIcon('x')}</button>
    <input type="text" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="300" data-link="url" placeholder="https://…" aria-label="Adresse" value="${esc(link.url || '')}">
  </div>`;
}

function renderKnowledgeLinks() {
  const links = knowledge.editing.links;
  document.getElementById('knowledgeLinks').innerHTML = links.map(knowledgeLinkRowHtml).join('');
  document.querySelector('[data-knowledge="add-link"]').hidden = links.length >= KNOWLEDGE_MAX_LINKS;
}

function renderKnowledgeForm(body) {
  const edit = knowledge.editing;
  // Only categories in use: one that is left in the archive alone is no choice any more
  const categories = Array.from(new Set(knowledge.articles.filter(article => article.status !== 'ARCHIVED' || article.id === edit.id).map(article => article.category)));
  const own = edit.newCategory || categories.length === 0;
  const conflict = knowledge.conflict;
  const choice = (value, label, checked) => `<label class="knowledge-pick"><input type="radio" name="knowledgeCategoryPick" value="${esc(value)}" required${checked ? ' checked' : ''}><span>${esc(label)}</span></label>`;
  body.innerHTML = `
    <form id="knowledgeForm" class="knowledge-form">
      <h2 class="section-title">${edit.id ? 'Artikel bearbeiten' : 'Neuer Artikel'}</h2>
      ${conflict ? `<div class="knowledge-conflict" role="alert">
        <strong>Jemand hat diesen Artikel inzwischen geändert.</strong> Dein Text unten ist nicht gespeichert und nicht verloren. Aktueller Stand von ${esc(conflict.updatedByName || 'unbekannt')}:
        ${knowledgeTextHtml(conflict.body)}
        <button class="btn btn-secondary" type="button" data-knowledge="use-current">Meine Fassung auf diesen Stand setzen</button>
      </div>` : ''}
      <label for="knowledgeTitle" class="field-label">Titel</label>
      <input id="knowledgeTitle" class="field" type="text" maxlength="120" required value="${esc(edit.title)}">
      <fieldset class="knowledge-categories">
        <legend class="field-label">Kategorie</legend>
        ${categories.length ? `<div class="knowledge-chips">${categories.map(category => choice(category, category, !own && category === edit.category)).join('')}${choice('', '+ Neue', own)}</div>` : ''}
        <input id="knowledgeCategory" class="field" type="text" maxlength="40" aria-label="Neue Kategorie" placeholder="Neue Kategorie"${own ? ' required' : ' hidden'} value="${esc(own ? edit.category : '')}">
      </fieldset>
      <label for="knowledgeText" class="field-label">Text</label>
      <div class="knowledge-format" role="group" aria-label="Zeilen gestalten">
        <button type="button" data-knowledge="format" data-format="heading">Überschrift</button>
        <button type="button" data-knowledge="format" data-format="list">Liste</button>
        <button type="button" data-knowledge="format" data-format="steps">Schritte</button>
      </div>
      <textarea id="knowledgeText" class="field" maxlength="6000">${esc(edit.body)}</textarea>
      <h3 class="field-label">Links</h3>
      <div id="knowledgeLinks"></div>
      <button class="knowledge-quiet" type="button" data-knowledge="add-link">${knowledgeIcon('plus')} Link hinzufügen</button>
      <div class="knowledge-actions">
        <button class="btn btn-secondary" type="button" data-knowledge="cancel">Abbrechen</button>
        <button class="btn btn-primary" type="submit">Speichern</button>
      </div>
    </form>`;
  renderKnowledgeLinks();
}

function readKnowledgeForm() {
  const edit = knowledge.editing;
  if (!edit || !document.getElementById('knowledgeForm')) return;
  const pick = document.querySelector('[name="knowledgeCategoryPick"]:checked');
  const own = document.getElementById('knowledgeCategory');
  edit.newCategory = !own.hidden;
  edit.title = document.getElementById('knowledgeTitle').value;
  edit.category = own.hidden ? (pick ? pick.value : '') : own.value;
  edit.body = document.getElementById('knowledgeText').value;
  edit.links = [...document.querySelectorAll('.knowledge-link-row')].map(row => ({
    label: row.querySelector('[data-link="label"]').value, url: row.querySelector('[data-link="url"]').value
  }));
}

// Empty rows do not count, "www.…" becomes a full address
function knowledgeCleanLinks(links) {
  return links.map(link => ({ label: link.label.trim(), url: link.url.trim() }))
    .filter(link => link.label || link.url)
    .map(link => ({ label: link.label, url: link.url && !/^[a-z][a-z0-9+.-]*:/i.test(link.url) ? `https://${link.url}` : link.url }));
}

function knowledgeContent(edit) {
  const typed = edit.category.trim();
  // "verein" typed as a new category means the "Verein" that is there already
  const same = knowledge.articles.map(article => article.category).find(category => category.toLowerCase() === typed.toLowerCase());
  return { title: edit.title, category: same || typed, body: edit.body, links: knowledgeCleanLinks(edit.links) };
}

function knowledgeDirty() {
  if (!knowledge.editing) return false;
  readKnowledgeForm();
  return JSON.stringify(knowledgeContent(knowledge.editing)) !== knowledge.editing.original;
}

function startKnowledgeEdit(article) {
  knowledge.conflict = null;
  const edit = {
    id: article ? article.id : '',
    expectedVersion: article ? article.version : '',
    title: article ? article.title : '',
    category: article ? article.category : knowledge.showArchived ? '' : knowledge.category,
    newCategory: false,
    body: article ? article.body : '',
    links: article ? article.links.map(link => ({ label: link.label || '', url: link.url })) : [],
    requestId: crypto.randomUUID()
  };
  edit.original = JSON.stringify(knowledgeContent(edit));
  knowledge.editing = edit;
  openKnowledgePage('edit');
}

const KNOWLEDGE_MARK = /^(#{1,3}\s+|[-•*]\s+|\d{1,3}\.\s+)/;

// Puts the mark in front of every marked line, or takes it away when all of them have it already
function knowledgeFormatLines(text, kind) {
  const has = { heading: /^#{1,3}\s+/, list: /^[-•*]\s+/, steps: /^\d{1,3}\.\s+/ }[kind];
  const lines = text.split('\n');
  const filled = lines.filter(line => line.trim());
  const remove = filled.length > 0 && filled.every(line => has.test(line));
  let number = 0;
  return lines.map(line => {
    if (!line.trim() && lines.length > 1) return line;
    const plain = line.replace(KNOWLEDGE_MARK, '');
    if (remove) return plain;
    return (kind === 'heading' ? '# ' : kind === 'list' ? '- ' : `${++number}. `) + plain;
  }).join('\n');
}

function formatKnowledgeText(kind) {
  const field = document.getElementById('knowledgeText');
  const start = field.value.lastIndexOf('\n', field.selectionStart - 1) + 1;
  const next = field.value.indexOf('\n', field.selectionEnd);
  const end = next < 0 ? field.value.length : next;
  const text = knowledgeFormatLines(field.value.slice(start, end), kind);
  field.setRangeText(text, start, end, 'end');
  field.focus();
}

// Enter inside a list starts the next point, Enter on an empty point ends the list
function continueKnowledgeList(event) {
  const field = event.target;
  if (field.id !== 'knowledgeText' || !['insertLineBreak', 'insertParagraph'].includes(event.inputType) || !event.cancelable) return;
  if (field.selectionStart !== field.selectionEnd) return;
  const at = field.selectionStart;
  const start = field.value.lastIndexOf('\n', at - 1) + 1;
  const line = field.value.slice(start, at);
  const mark = /^(?:([-•*])|(\d{1,3})\.)\s+/.exec(line);
  if (!mark) return;
  event.preventDefault();
  if (mark[0].length === line.length) field.setRangeText('', start, at, 'end');
  else field.setRangeText(`\n${mark[1] || `${Number(mark[2]) + 1}.`} `, at, at, 'end');
}

// keep: after saving or archiving the page stays as it is until the new answer is there, never empty in between
async function loadKnowledge(keep = false) {
  const isLatest = appPerf.guard('loadKnowledge', true);
  const body = document.getElementById('knowledgeBody');
  const reuse = keep || (state.currentUser?.canKnowledge && state.knowledgeReady?.());
  if (!knowledge.editing && !keep) {
    if (reuse) renderKnowledge();
    else body.innerHTML = '';
  }
  try {
    const { articles } = await callApi('listKnowledgeArticles');
    if (!isLatest() || knowledge.editing) return;
    const unchanged = reuse && JSON.stringify(articles) === JSON.stringify(knowledge.articles);
    knowledge.articles = articles;
    state.knowledgeReady = appPerf.guard('shownKnowledge', true);
    if (unchanged) return;
    // The search field keeps its focus, only the list below it is drawn again
    if (reuse && document.getElementById('knowledgeSearch')) renderKnowledgeList();
    else renderKnowledge();
  } catch (err) {
    if (!isLatest() || knowledge.editing) return;
    if (reuse && ['NETWORK','READ_TIMEOUT'].includes(err.code)) {
      showToast('Das Vereinswissen konnte nicht aktualisiert werden. Du siehst den letzten Stand.', 6000);
      return;
    }
    state.knowledgeReady = null;
    knowledge.articles = [];
    body.innerHTML = `<p class="settings-note" role="alert">${esc(err.message)}</p>`;
  }
}

async function saveKnowledge() {
  readKnowledgeForm();
  const edit = knowledge.editing;
  if (!edit || edit.saving) return;
  const data = knowledgeContent(edit);
  // A repeated try counts as the same request, but a text changed in between must not be taken for the first one
  const sent = JSON.stringify(data);
  if (edit.sent && edit.sent !== sent) edit.requestId = crypto.randomUUID();
  edit.sent = sent;
  data.requestId = edit.requestId;
  if (edit.id) {
    data.articleId = edit.id;
    data.expectedVersion = edit.expectedVersion;
  }
  // A signed request holds about 18 KB. Longer documents belong in a link.
  if (new TextEncoder().encode(JSON.stringify(data)).length > 18000) {
    showToast('Der Artikel ist zu lang. Kürze ihn oder verlinke ein Dokument.');
    return;
  }
  const button = document.querySelector('#knowledgeForm [type="submit"]');
  edit.saving = true;
  button.disabled = true;
  try {
    const { article } = await callApi('saveKnowledgeArticle', data);
    showToast('Gespeichert.');
    if (knowledge.editing !== edit) return;
    knowledge.editing = null;
    knowledge.conflict = null;
    const known = knowledge.articles.findIndex(item => item.id === article.id);
    if (known < 0) knowledge.articles.push(article);
    else knowledge.articles[known] = article;
    if (edit.id) history.back();
    else {
      // The form gives its place in the history to the new article
      state.knowledgePage = article.id;
      history.replaceState(navSnapshot(), '');
      showKnowledgePage();
      focusPage();
    }
    await loadKnowledge(true);
  } catch (err) {
    edit.saving = false;
    button.disabled = false;
    if (knowledge.editing !== edit) {
      showToast(err.message);
      return;
    }
    if (err.code === 'KNOWLEDGE_CONFLICT') {
      readKnowledgeForm();
      try {
        knowledge.articles = (await callApi('listKnowledgeArticles')).articles;
      } catch (_) {
        showToast(err.message);
        return;
      }
      if (knowledge.editing !== edit) return;
      knowledge.conflict = knowledge.articles.find(article => article.id === edit.id) || null;
      edit.requestId = crypto.randomUUID();
      renderKnowledge();
      window.scrollTo(0, 0);
      return;
    }
    // A new attempt counts as a new request only after a refusal, the text stays in the form
    if (err.code === 'INVALID_KNOWLEDGE_DATA') edit.requestId = crypto.randomUUID();
    showToast(err.message);
  }
}

async function showKnowledgeHistory(card) {
  const box = card.querySelector('.knowledge-history');
  box.innerHTML = '';
  try {
    const { entries } = await callApi('getKnowledgeHistory', { articleId: card.dataset.id });
    box.innerHTML = entries.map(entry => `
      <details class="fold">
        <summary><span class="fold-text"><span>${esc(KNOWLEDGE_ACTIONS[entry.action] || entry.action)}, ${esc(entry.editedByName || 'unbekannt')}</span><span class="fold-value">${esc(knowledgeWhen(entry.editedAt))} · Version ${esc(entry.version)}</span></span></summary>
        <h3 class="team-sub">${esc(entry.title)}</h3>
        ${knowledgeTextHtml(entry.body)}
        ${knowledgeLinksHtml(entry.links)}
      </details>`).join('');
  } catch (err) {
    box.innerHTML = `<p class="settings-note" role="alert">${esc(err.message)}</p>`;
  }
}

async function setKnowledgeArchived(article, archived) {
  if (archived && !await askInPage(`„${article.title}“ archivieren? Der Artikel und sein Verlauf bleiben erhalten.`, 'Archivieren')) return;
  try {
    await callApi('archiveKnowledgeArticle', { articleId: article.id, expectedVersion: article.version, archived });
    showToast(archived ? 'Archiviert.' : 'Wiederhergestellt.');
  } catch (err) {
    showToast(err.message);
  }
  if (state.activeTab === 'knowledge') await loadKnowledge(true);
}

document.getElementById('knowledgeBody').addEventListener('click', event => {
  const button = event.target.closest('[data-knowledge]');
  if (!button) return;
  const card = button.closest('.knowledge-article');
  const article = card ? knowledge.articles.find(item => item.id === card.dataset.id) : null;
  const action = button.dataset.knowledge;
  if (action === 'open') openKnowledgePage(button.dataset.id);
  if (action === 'new') startKnowledgeEdit(null);
  if (action === 'edit' && article) startKnowledgeEdit(article);
  if (action === 'history' && card) showKnowledgeHistory(card);
  if (action === 'archive' && article) setKnowledgeArchived(article, true);
  if (action === 'restore' && article) setKnowledgeArchived(article, false);
  if (action === 'category') {
    knowledge.category = button.dataset.category;
    renderKnowledgeList();
    document.querySelector('.knowledge-chip[aria-pressed="true"]')?.focus({ preventScroll: true });
  }
  if (action === 'toggle-archived') {
    knowledge.showArchived = !knowledge.showArchived;
    knowledge.category = '';
    renderKnowledgeList();
    window.scrollTo(0, 0);
  }
  if (action === 'format') formatKnowledgeText(button.dataset.format);
  if (action === 'add-link') {
    readKnowledgeForm();
    knowledge.editing.links.push({ label: '', url: '' });
    renderKnowledgeLinks();
    document.querySelector('.knowledge-link-row:last-child input').focus();
  }
  if (action === 'remove-link') {
    readKnowledgeForm();
    knowledge.editing.links.splice([...document.querySelectorAll('.knowledge-link-row')].indexOf(button.closest('.knowledge-link-row')), 1);
    renderKnowledgeLinks();
    document.querySelector('[data-knowledge="add-link"]').focus();
  }
  // The same way out as the back button of the phone, it asks when something is not saved
  if (action === 'cancel') history.back();
  if (action === 'use-current' && knowledge.conflict) {
    readKnowledgeForm();
    knowledge.editing.expectedVersion = knowledge.conflict.version;
    knowledge.conflict = null;
    renderKnowledge();
  }
});

document.getElementById('knowledgeBody').addEventListener('change', event => {
  if (event.target.name !== 'knowledgeCategoryPick') return;
  const own = document.getElementById('knowledgeCategory');
  own.hidden = event.target.value !== '';
  own.required = !own.hidden;
  if (!own.hidden) own.focus();
});

document.getElementById('knowledgeBody').addEventListener('beforeinput', continueKnowledgeList);

document.getElementById('knowledgeBody').addEventListener('submit', event => {
  event.preventDefault();
  saveKnowledge();
});

['orgaMenuKnowledge'].forEach(id => {
  document.getElementById(id).addEventListener('click', () => navigate(() => {
    state.knowledgePage = null;
    switchTab('knowledge');
  }));
});

// --- Welcome page ---
// Signed out there is only this page, nothing of the app around it (Umsetzungsplan, Runde D). On an iPhone the installed
// app keeps its own storage and a code works only once: a code used up in Safari is missing in the app. So the way onto
// the home screen comes first there, everywhere else the code. Safari also forgets the sign-in after seven days without
// a visit (https://webkit.org/tracking-prevention/), the installed app does not. The class "signed-out" shows the page,
// start.js already sets it before the first paint.
let codeInBrowser = false;

function showWelcome(message = '') {
  codeInBrowser = false;
  dom.welcomeNote.textContent = message;
  dom.welcomeNote.hidden = !message;
  showInviteError('');
  drawWelcome();
  dom.welcomeBody.hidden = false;
  document.documentElement.classList.add('signed-out');
  // Signed out in the middle of something: say it at the top of the page
  if (message) {
    window.scrollTo(0, 0);
    dom.welcomeTitle.focus({ preventScroll: true });
  }
}

function hideWelcome() {
  dom.welcomeBody.hidden = true;
  document.documentElement.classList.remove('signed-out');
}

function drawWelcome() {
  const canSignIn = isConfigured || demoMode;
  const running = installIsRunningAsApp();
  const inBrowser = isIphone() && !running;
  const installFirst = canSignIn && inBrowser && !codeInBrowser;
  dom.welcomeSteps.hidden = !installFirst;
  dom.loginBox.hidden = !canSignIn || installFirst;
  dom.welcomeInstallLater.hidden = !inBrowser;
  dom.welcomeInstallBtn.hidden = running || inBrowser || !installPrompt;
  dom.welcomePoints.hidden = installFirst;
  dom.welcomeHelpLink.hidden = running;
  dom.welcomeHelpLink.hash = inBrowser ? 'iphone' : 'installieren';
}

dom.welcomeCodeBtn.addEventListener('click', () => {
  codeInBrowser = true;
  drawWelcome();
  dom.inviteCode.focus();
});
dom.welcomeStepsBtn.addEventListener('click', () => {
  codeInBrowser = false;
  drawWelcome();
  dom.welcomeCodeBtn.focus({ preventScroll: true });
});

const CODE_LENGTH = 10;
const plainCode = text => String(text).toUpperCase().replace(/[^0-9A-Z]/g, '');

function showInviteError(text) {
  dom.inviteError.textContent = text;
  if (text) dom.inviteCode.setAttribute('aria-invalid', 'true');
  else dom.inviteCode.removeAttribute('aria-invalid');
}

dom.inviteCode.addEventListener('input', () => {
  // WhatsApp copies the whole message. The code in it is the only thing that looks like this. A new code pasted
  // behind an old one counts.
  const code = (dom.inviteCode.value.match(/[0-9A-Z]{5}-[0-9A-Z]{5}/g) || []).pop();
  if (code && code !== dom.inviteCode.value) dom.inviteCode.value = code;
  showInviteError('');
});

dom.loginBox.addEventListener('submit', async event => {
  event.preventDefault();
  const code = dom.inviteCode.value.trim();
  const length = plainCode(code).length;
  if (length !== CODE_LENGTH) {
    showInviteError(length ? `Der Code hat ${CODE_LENGTH} Zeichen, du hast ${length} eingegeben.` : 'Gib hier deinen Einladungscode ein.');
    dom.inviteCode.focus();
    return;
  }
  showInviteError('');
  dom.redeemBtn.disabled = true;
  try {
    const me = await callApi('redeemInvite', { code });
    dom.inviteCode.value = '';
    // The server needs some seconds for the week: say at once that it worked, and to whom
    dom.userName.textContent = me.firstName;
    dom.sessionList.innerHTML = '<p class="wk-empty">Deine Woche wird geladen …</p>';
    showToast(`Hallo ${me.firstName}, du bist angemeldet.`, 4000);
    // Whatever was open when the access ended: everybody starts with the week
    showOrgaView('menu');
    showSessionPage(null);
    switchTab('sessions');
    history.replaceState(navSnapshot(), '');
    const ready = initUser();
    window.scrollTo(0, 0);
    focusPage();
    await ready;
  } catch (err) {
    // The code may be used up although the answer got lost, then only a new one helps
    showInviteError(err.unclear ? 'Keine Antwort vom Server. Versuche es gleich noch einmal. Klappt der Code dann nicht mehr, hol dir bitte einen neuen.' : err.message);
  } finally {
    dom.redeemBtn.disabled = false;
  }
});

function showAppVersion() {
  const server = state.serverVersion ? ` · Server ${state.serverVersion}` : '';
  document.getElementById('appVersionNote').textContent = `App-Version ${APP_VERSION}${server}. Nenn ${server ? 'beides' : 'sie'} bitte mit, wenn du einen Fehler meldest. Ist die App-Version älter als erwartet: App ganz schließen und neu öffnen.`;
}

// Start Application
function startApp() {
  keepAboveKeyboard();
  dom.currentYear.textContent = String(new Date().getFullYear());
  showAppVersion();
  takeMessageFromAddress();

  if (demoMode) {
    mockDb.sessions = buildDemoSessions();
    dom.demoBanner.style.display = 'block';
    dom.personaWrap.style.display = 'block';
    initUser();
    return;
  }

  if (!isConfigured) {
    showSignedOut('Diese App ist noch nicht eingerichtet. Es werden keine Daten angezeigt oder gespeichert.');
    return;
  }

  if (state.deviceToken) {
    initUser();
    return;
  }

  showSignedOut();
}

startApp();
