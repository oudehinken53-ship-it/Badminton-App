// Mannschaft: Spieltage, unverbindliche Vorabfrage, Aufstellung und Spielpraxis (docs/MANNSCHAFTSMODUL-KONZEPT.md).
// Nur sichtbar mit dem Schalter "mannschaft". Der Server prüft Schalter und Rechte selbst, die App bietet nur an.
// Läuft nach app.js und nutzt dessen Helfer: callApi, cachedRead, esc, showToast, berlinToday, navigate, ERROR_MESSAGES.

const TEAM_ACTIONS = new Set(['getTeamOverview', 'setMatchAvailability', 'saveLineup', 'publishLineup', 'confirmLineupPlayed',
  'setPlayerRating', 'saveTeamMember', 'importNuligaSchedule', 'updateMatchday', 'startReplacement', 'answerReplacement', 'rescheduleFixture', 'savePartnerRating', 'approveReplayResult', 'listTeams', 'saveTeam', 'listTeamCandidates', 'importTeamPlanning', 'computeTeamStrength', 'trainingMatch']);
const TEAM_CHOICE_KEY = 'bms_team_id';

Object.assign(ERROR_MESSAGES, {
  TEAM_NOT_FOUND: 'Es gibt noch keine Mannschaft in der App.',
  TEAM_REQUIRED: 'Bitte wähle eine Mannschaft.',
  NOT_IN_SQUAD: 'Du stehst nicht im Kader dieser Mannschaft.',
  REPLAY_LOCKED: 'Nur offene Begegnungen ohne Aufstellung können verlegt werden.',
  INVALID_REPLAY_DATE: 'Bitte wähle einen späteren, noch nicht vergangenen Spieltag.',
  REPLAY_COLLISION: 'An diesem Tag gibt es bereits einen Spieltag. Bitte prüfe ihn zuerst.',
  INVALID_REPLACEMENT: 'Keine passende Zusage mit aktivem Team-Push oder der Start ist vorbei. Bitte direkt nachfragen.',
  INVALID_ANSWER: 'Bitte antworte mit Ja oder Nein.',
  MATCHDAY_NOT_FOUND: 'Diesen Spieltag gibt es nicht mehr.',
  MATCHDAY_CLOSED: 'Dieser Spieltag ist abgeschlossen oder abgesagt. Nichts wurde gespeichert.',
  MATCHDAY_PAST: 'Der Spieltag ist vorbei. Nichts wurde gespeichert.',
  MATCHDAY_NOT_PLAYED: 'Der Spieltag war noch nicht. Bestätigen geht erst danach.',
  UPDATE_CONFIRMATION_REQUIRED: 'Änderung für den Kader bitte ausdrücklich bestätigen.',
  LINEUP_EMPTY: 'Die Aufstellung ist leer. Bitte erst Plätze besetzen.',
  LINEUP_GAPS: 'Es gibt noch freie Plätze. Bitte beide Begegnungen prüfen.',
  LINEUP_DECLINED: 'Jemand in der Aufstellung hat abgesagt. Bitte Ersatz eintragen.',
  LINEUP_INVALID: 'Die Aufstellung verstößt gegen eine Regel. Nichts wurde gespeichert.',
  LINEUP_NOT_READY: 'Erst eine Aufstellung speichern, dann veröffentlichen.',
  LINEUP_NOT_PUBLISHED: 'Erst veröffentlichen, dann als gespielt bestätigen.',
  NULIGA_URL_MISSING: 'Für die Mannschaft ist kein nuLiga-Link hinterlegt.',
  NULIGA_UNREACHABLE: 'nuLiga war nicht erreichbar. Bitte später noch einmal.',
  NULIGA_NO_GAMES: 'Auf der nuLiga-Seite steht kein Spiel unserer Mannschaft.',
  INVALID_ALIAS: 'Eine Person wäre doppelt in derselben Partie. Bitte Zuordnung prüfen.',
  INVALID_LEVEL: 'Die Stärke geht von 1 bis 5.',
  INVALID_RANK: 'Der Ranglistenplatz ist eine Zahl von 1 bis 200.',
  REGULAR_ELSEWHERE: 'Diese Person ist schon Stammspieler einer anderen Mannschaft. Bitte dort zuerst ändern.',
  RANK_TAKEN: 'Diesen Ranglistenplatz hat schon jemand im Kader. Bitte dort zuerst leeren.',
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

const TEAM_ANSWERS = { YES: 'Ja', NO: 'Nein' };
// Only the chosen answer gets a color: "Ja" green, "Nein" dark grey (DECISIONS 51)
const chosenAnswer = (value, chosen) => value === chosen ? ` is-${value.toLowerCase()}` : '';
const validTeamAnswer = value => value === 'YES' || value === 'NO' ? value : '';
const TEAM_ART = { E: 'Einzel', D: 'Doppel', X: 'Mixed' };
// In der Planung stehen die Plätze nach Doppel, Einzel und Mixed. Der Server schickt sie gemischt.
const LINEUP_ORDER = ['D', 'E', 'X'];
const inLineupOrder = list => LINEUP_ORDER.flatMap(art => list.filter(x => x.art === art));
const placeCount = n => n === 1 ? '1 Platz' : n + ' Plätze';
const answerTag = answer => `<span class="team-tag is-${answer.toLowerCase()}">${TEAM_ANSWERS[answer]}</span>`;
const TEAM_STATE_TEXT = {
  OPEN: 'Vorabfrage läuft',
  DRAFT: 'Aufstellung in Arbeit',
  PUBLISHED: 'Aufstellung steht',
  CONFIRMED: 'Gespielt'
};

// page: null Übersicht, 'md:<id>' Spieltag, 'person:<id>' eine Person, 'pairs' Doppel und Mixed, 'wishes' eigene Partnerwünsche, 'squad' Kader, 'settings' Mannschaft bearbeiten, 'import' Übernahme aus der Spieltagsplanung, 'new' neue Mannschaft
const team = { scope: {}, teams: null, canCreate: false, teamId: null, data: null, page: null, section: 'days', candidates: null, fixtureIdx: 0, draft: null, playedOk: [],
  importPreview: null, importNames: {}, importTab: '2026/2027' };

// --- Laden und Navigation ---

let partnerTicket;
function resetPartnerPanel() {
  partnerTicket = null;
  const panel = document.getElementById('partnerBox');
  panel.open = false;
  panel.hidden = true;
  document.getElementById('partnerBody').replaceChildren();
}

async function loadPartnerPanel(requested, page = null) {
  const panel = document.getElementById('partnerBox');
  const body = page || document.getElementById('partnerBody');
  const me = state.currentUser?.playerId;
  const ticket = partnerTicket = {};
  const current = () => partnerTicket === ticket && me === state.currentUser?.playerId && (page ? page.isConnected : panel.open && !panel.hidden);
  body.textContent = 'Kader wird geladen …';
  try {
    const list = (await callApi('listTeams')).teams.filter(t=>t.active && t.isMember);
    if (!current()) return;
    if (!list.length) { body.textContent = 'Du bist derzeit in keinem aktiven Kader.'; return; }
    const selected = list.find(t=>t.teamId===requested) || list.find(t=>t.teamId===team.teamId) || list[0];
    const data = await callApi('getTeamOverview',{teamId:selected.teamId,view:'partners'});
    if (!current()) return;
    if (!data.isMember) { body.textContent = 'Kein aktiver Kaderplatz.'; return; }
    const labels = ['Nicht bewertet','Lieber andere Paarung','Eher schwierig','Neutral','Gerne','Sehr gerne'];
    body.innerHTML = `${page ? '' : `<label class="field-label">Mannschaft<select id="partnerTeam" class="field">${list.map(t=>
      `<option value="${esc(t.teamId)}" ${t===selected?'selected':''}>${esc(t.name)}</option>`).join('')}</select></label>`}
      <p class="team-note">${page ? '' : 'Mit wem spielst du gern Doppel oder Mixed? '}Freiwillig. Deine Angaben siehst in der App nur du. Antwortet die andere Person auch, sehen Planer eine gemeinsame Tendenz.</p>
      <div class="orga-rows">${data.members.filter(m=>m.playerId!==me).map(m=>{
        const old=data.myPartners?.find(p=>p.partnerId===m.playerId);
        return `<label class="person-row team-wish">${avatarHtml({ playerId: m.playerId, name: m.name, initials: nameInitials(m.name) })}<span class="person-name">${esc(m.name)}</span><select class="field" data-preference-id="${esc(m.playerId)}" data-version="${old?.version || 0}">
          ${labels.map((s,i)=>`<option value="${i}" ${old?.level===i?'selected':''}>${s}</option>`).join('')}</select></label>`;
      }).join('')}</div><p id="partnerFeedback" role="status"></p>
      <p class="team-note">Jede Auswahl wird sofort gespeichert. Sie ändert weder Spielstärke noch Aufstellung.</p>`;
    if (!page) body.querySelector('#partnerTeam').onchange = e=>loadPartnerPanel(e.target.value);
    for (const select of body.querySelectorAll('[data-preference-id]')) select.onchange = async () => {
      if (!current()) return;
      const feedback = body.querySelector('#partnerFeedback');
      feedback.textContent = 'Speichert …';
      body.querySelectorAll('select').forEach(el=>{el.disabled=true;});
      try {
        const saved=await callApi('savePartnerRating',{teamId:selected.teamId,partnerId:select.dataset.preferenceId,
          version:Number(select.dataset.version),level:Number(select.value)});
        if (!current()) return;
        select.dataset.version=String(saved.version);
        select.value=String(saved.level);
        feedback.textContent=saved.level?'Gespeichert.':'Bewertung entfernt.';
        body.querySelectorAll('select').forEach(el=>{el.disabled=false;});
        showToast(feedback.textContent);
      } catch (err) {
        if (!current()) return;
        body.textContent='Speicherstand unklar. Bitte erneut öffnen und prüfen.';
        showToast(err.message);
      }
    };
  } catch (err) {
    if (current()) body.textContent=err.message;
  }
}

document.addEventListener('toggle',event=>{
  if (event.target.id !== 'partnerBox') return;
  if (event.target.open && !event.target.hidden) loadPartnerPanel();
  else {
    partnerTicket=null;
    document.getElementById('partnerBody').replaceChildren();
  }
},true);

function storedTeamId() {
  try { return localStorage.getItem(TEAM_CHOICE_KEY + ':' + state.currentUser?.playerId); } catch { return null; }
}

function storeTeamId(teamId) {
  try { localStorage.setItem(TEAM_CHOICE_KEY + ':' + state.currentUser?.playerId, teamId); } catch { /* nur eine Bequemlichkeit */ }
}

// One private snapshot in memory per active identity and team. All views
// include the schedule. Never persist lineup drafts, ratings or team answers.
// The last start times are display-only. No members, opponents, addresses,
// URLs or answers are copied into the preview. Its key scopes it to one profile and team.
function teamPreviewKey() {
  return 'bms.team.preview.304:'+state.currentUser?.playerId+':'+storedTeamId();
}
function clearTeamPreview() {
  try { localStorage.removeItem(teamPreviewKey()); } catch {}
  const card=document.getElementById?.('teamStartPreview');
  if (card) { card.hidden=true; card.innerHTML=''; }
}

function storeTeamPreview(data) {
  if (state.persona!=='live' || !data || !featureOn('mannschaft')) return;
  const days=data.matchdays.filter(m=>m.status==='PLANNED' && m.date>=berlinToday()).slice(0,3)
    .map(m=>({date:m.date,start:m.fixtures[0]?.start || ''}))
    .filter(m=>/^\d{4}-\d\d-\d\d$/.test(m.date) && /^(?:\d\d:\d\d)?$/.test(m.start));
  try {
    if (!days.length) return clearTeamPreview();
    storeTeamId(data.team.teamId);
    localStorage.setItem(teamPreviewKey(),JSON.stringify({at:team.scope.snapshot?.at || Date.now(),days}));
    showTeamPreview();
  } catch {}
}

function showTeamPreview() {
  const card=document.getElementById?.('teamStartPreview');
  if (!card) return;
  card.innerHTML=teamPreviewHtml(true);
  card.hidden=!card.innerHTML;
}

function teamPreviewHtml(short=false) {
  if (state.persona!=='live' || !state.currentUser || state.currentUser.inTeam===false || !featureOn('mannschaft') || !storedTeamId()) return '';
  try {
    const {at,days}=JSON.parse(localStorage.getItem(teamPreviewKey()));
    if (!Number.isFinite(at) || at>Date.now() || Date.now()-at>86400000 || !Array.isArray(days)) { clearTeamPreview(); return ''; }
    const dates=days.slice(0,3).filter(m=>/^\d{4}-\d\d-\d\d$/.test(m.date) && m.date>=berlinToday() &&
      /^(?:\d\d:\d\d)?$/.test(m.start));
    if (!dates.length) { clearTeamPreview(); return ''; }
    if (short) return `<span class="link-card-text"><strong>Mannschaft · ${dateHtml(dates[0].date)} ${esc(dates[0].start)}</strong><span>Vorschau · ${esc(dataStateText(at,false))}</span></span>`;
    return `<section class="session-card"><strong>Nächste Spieltage · ${esc(dataStateText(at,false))}</strong>
      ${dates.map(m=>`<p>${dateHtml(m.date,true)} ${esc(m.start)}</p>`).join('')}
      <small>Gespeicherte Vorschau · Änderungen möglich</small></section>`;
  } catch { return ''; }
}

function teamCurrent(scope,stamp) {
  return team.scope===scope && scope.snapshot===stamp && !!stamp && !scope.failed &&
    stamp.identity===state.currentUser?.playerId && stamp.teamId===team.teamId &&
    stamp.day===berlinToday() && stamp.generation===writeGeneration &&
    Date.now()-stamp.at<30000 && featureOn('mannschaft');
}

// One opportunistic read after a fresh identity and the training week.
// No private data is persisted. A foreground click can join the same promise.
function prepareTeamStart(me) {
  const scope=team.scope;
  const eligible=()=>scope===team.scope && state.persona==='live' && state.currentUser===me &&
    me.inTeam===true && featureOn('mannschaft') && state.activeTab==='sessions' &&
    !state.detailSessionId && state.sessionsInfo?.stale===false && !document.hidden &&
    !navigator.connection?.saveData && navigator.onLine!==false &&
    !team.data && !team.page && !team.answerDraft && !team.draft && !team.saving &&
    !scope.ticket && !scope.start;
  if (!eligible()) return;
  const generation=writeGeneration;
  clearTimeout(scope.startTimer);
  scope.startTimer=appPerf.preload('team-start',eligible,()=>{
    if (!eligible() || generation!==writeGeneration) return;
    const id=storedTeamId();
    const entry={id,identity:me.playerId,generation,day:berlinToday(),at:Date.now()};
    scope.start=entry;
    entry.promise=callApi('getTeamOverview',teamRequest(id,{view:'days'},null),{quiet:true})
      .catch(err=>{
        if (scope.start===entry) scope.start=null;
        if (scope===team.scope && me===state.currentUser && generation===writeGeneration &&
            ['FEATURE_OFF','FORBIDDEN','TEAM_NOT_FOUND','UNAUTHENTICATED','UNLINKED_ACCOUNT'].includes(err.code))
          resetTeamView();
        return null;
      });
    setTimeout(()=>{ if (scope.start===entry) scope.start=null; },30000);
    return entry.promise;
  },300);
}

function validTeamStart(entry,id) {
  return entry && entry.id===id && entry.identity===state.currentUser?.playerId &&
    entry.generation===writeGeneration && entry.day===berlinToday() && Date.now()-entry.at<30000 &&
    !navigator.connection?.saveData && !team.answerDraft && !team.draft && !team.saving;
}

// Keep an immutable copy of the exact server response, independent of edits to team.data.
function decodeTeamParts(response,scope,previous) {
  if (!response.parts) return response;
  const {parts,hashes,scheduleKey}=response;
  if (!Array.isArray(parts) || !parts.length || parts.length!==hashes?.length) throw new Error('Unvollständiger Spielplan');
  const raw=parts.map((part,i)=>{
    if (part!==null) return JSON.stringify(part);
    if (!previous || previous.hashes[i]!==hashes[i] || !previous.raw[i]) throw new Error('Spielplan fehlt');
    return previous.raw[i];
  });
  const [{list,details},...matchdays]=raw.map(value=>JSON.parse(value));
  scope.parts={hashes,raw,id:details.team.teamId};
  return {list,overview:{...details,scheduleKey,matchdays}};
}

function teamRequest(teamId,request,base,allowParts=true) {
  return {teamId,includeTeams:true,...request,compact:true,
    ...(allowParts && ['days','plan','stats'].includes(request.view) && state.persona==='live' ? {partsVersion:1,
      ...(team.scope.parts?.id===teamId && teamId ? {knownParts:team.scope.parts.hashes} : {})} : {}),
    ...(request.view==='days' && !globalThis.navigator?.connection?.saveData ? {withNextPlan:true,batchRead:true} : {}),
    ...(request.view==='plan' ? {withStats:true,batchRead:true} : {}),
    ...(base?.scheduleKey && ['stats','plan'].includes(request.view) ? {baseKey:base.scheduleKey} : {})};
}

function expandTeamResponse(response,base) {
  if (!response.delta) return response;
  const {day,delta,pushReady,...extra}=response.delta;
  if (!base?.scheduleKey || extra.scheduleKey!==base.scheduleKey ||
      (day && !base.matchdays.some(m=>m.matchdayId===day.matchdayId))) throw new Error('Spielplan hat sich geändert.');
  const overview={...base,...extra,matchdays:base.matchdays.map(m=>{
    if (m.matchdayId!==day?.matchdayId) return m;
    const fixtures=m.fixtures.map(f=>{
      const update=day.fixtures.find(v=>v.fixtureId===f.fixtureId);
      if (!update) throw new Error('Begegnung wurde geändert.');
      return {...f,lineup:update.lineup,candidate:update.candidate};
    });
    return {...m,availability:day.availability,eligible:day.eligible,fixtures};
  })};
  if (base.strengthComputedAt!==extra.strengthComputedAt) {
    delete overview.pairGames;
    delete overview.timeline;
    delete overview.pairsUnavailable;
  }
  if (pushReady && base.members) overview.members=base.members.map(m=>({...m,pushReady:pushReady.includes(m.playerId)}));
  return {list:{teams:team.teams,canCreate:team.canCreate},overview};
}

// Share a running prefetch with a click. Its result never replaces a draft.
function warmTeamPart(scope,stamp,request) {
  const key=request.view+':'+(request.matchdayId || '');
  if (scope.warm?.key===key && scope.warm.stamp===stamp) return scope.warm.promise;
  const base=team.data;
  const input=request.view==='pairs' ? {teamId:team.teamId,view:'pairs',compact:true} :
    teamRequest(team.teamId,request,base,false);
  const entry={key,stamp};
  scope.warm=entry;
  entry.promise=callApi('getTeamOverview',input,{quiet:true}).then(response=>{
    if (!teamCurrent(scope,stamp) || scope.warm!==entry) return null;
    const value=request.view==='pairs' ? response : expandTeamResponse(response,base);
    if (request.view!=='pairs' && (!value.overview || value.overview.team.teamId!==base.team.teamId ||
        value.overview.canPlan!==base.canPlan || value.overview.isMember!==base.isMember)) {
      resetTeamView();
      return null;
    }
    entry.at=Date.now();
    return value;
  }).catch(err=>{
    if (team.scope===scope && scope.warm===entry) {
      scope.warm=null;
      if (['FEATURE_OFF','FORBIDDEN','TEAM_NOT_FOUND','UNAUTHENTICATED','UNLINKED_ACCOUNT'].includes(err.code)) resetTeamView();
    }
    return null;
  });
  return entry.promise;
}

function scheduleTeamRead() {
  const scope=team.scope,stamp=scope.snapshot;
  if (!team.data || !teamCurrent(scope,stamp) || typeof setTimeout==='undefined') return;
  clearTimeout(scope.timer);
  const eligible=()=>teamCurrent(scope,stamp) && state.activeTab==='team' &&
    !team.page && !team.saving && !team.answering && !team.answerDraft && !team.draft?.dirty;
  scope.timer=appPerf.preload('team-part',eligible,()=>{
    if (team.section==='team' && team.data.canPlan && !team.data.pairGames) {
      return warmTeamPart(scope,stamp,{view:'pairs'});
    } else if (team.section==='days') {
      const md=nextMatchday();
      if (team.data.canPlan && md && md.status==='PLANNED') {
        if (!teamHasView({view:'plan',matchdayId:md.matchdayId}))
          return warmTeamPart(scope,stamp,{view:'plan',matchdayId:md.matchdayId});
      } else if (team.data.canPlan && !team.data.practice) {
        return warmTeamPart(scope,stamp,{view:'stats'});
      }
    }
  },team.section==='team' ? 800 : 400);
}

function teamView() {
  if (team.page?.startsWith('md:')) return {view:'plan',matchdayId:team.page.slice(3)};
  if (['settings','squad','import'].includes(team.page)) return {view:'manage'};
  // Einsätze und Spielstärke bekommen nur Planer. Vor dem ersten Laden ist die Rolle offen, dann reicht der Spielplan.
  const planner = !team.data || team.data.canPlan;
  const planPage = team.page==='pairs' || team.page?.startsWith('person:');
  return {view:planner && (planPage || (!team.page && ['team','stats','admin'].includes(team.section))) ? 'stats' : 'days'};
}

function teamHasView(request) {
  const snapshot=team.scope.snapshot;
  return !!team.data && snapshot?.identity===state.currentUser?.playerId &&
    snapshot?.teamId===team.teamId && (request.view==='days' || (request.view==='stats' && snapshot.withStats && !!team.data.practice) ||
      (snapshot.view===request.view && snapshot.matchdayId===request.matchdayId));
}

// Like Training, refresh an old overview after returning to the app.
// Never replace a form, an in-flight save or an unsaved draft.
function refreshTeamOnReturn() {
  const stamp=team.scope.snapshot;
  if (document.visibilityState!=='visible' || state.activeTab!=='team' || team.page ||
      team.section!=='days' || team.saving || team.answering || team.answerDraft || team.draft?.dirty ||
      !stamp || !state.currentUser || !featureOn('mannschaft')) return;
  return appPerf.refresh('team-days',
    () => Date.now()-stamp.at>=30000 || stamp.day!==berlinToday(), () => showTeamView());
}
document.addEventListener('visibilitychange',refreshTeamOnReturn);

function showTeamView() {
  return loadTeam(false);
}

async function loadTeam(force=true) {
  const scope=team.scope;
  const identity=state.currentUser?.playerId;
  const request=teamView();
  const ticket=scope.ticket={};
  if (typeof clearTimeout!=='undefined') clearTimeout(scope.startTimer);
  const currentView=()=>scope===team.scope && scope.ticket===ticket && identity===state.currentUser?.playerId && featureOn('mannschaft');
  const body=document.getElementById('teamBody');
  if (!identity || !featureOn('mannschaft') || (scope.snapshot && scope.snapshot.identity!==identity)) {
    resetTeamView();
    return false;
  }
  const available=teamHasView(request);
  const previous=scope.parts;
  const startup=scope.start;
  scope.start=null;
  const stamp=scope.snapshot;
  const recent=available && teamCurrent(scope,stamp);
  if (typeof clearTimeout!=='undefined') clearTimeout(scope.timer);
  const checkAgain=recent && !team.page && team.section==='days' && Date.now()-stamp.at>=15000 &&
    !team.saving && !team.answering && !team.draft?.dirty && !team.answerDraft && !globalThis.navigator?.connection?.saveData;
  if (!force && recent && !checkAgain && !scope.failed) {
    renderTeam();
    scheduleTeamRead();
    if (team.page==='squad' && !team.candidates && team.data.canPlan) await loadCandidates();
    return true;
  }
  // Expired edit screens must not accept input while the latest version loads.
  const showPrevious=available && (request.view==='days' || force && !scope.failed || team.answerDraft || team.draft?.dirty);
  const refreshing=showPrevious && !team.page && team.section==='days';
  if (!showPrevious) {
    const label={days:'Spieltage',plan:'Spieltag',stats:'Team',manage:'Mannschaft'}[request.view];
    body.innerHTML=(team.page ? `<button class="orga-back" data-team-back>${ico('back')} Zurück</button>` :
      team.data ? teamHeaderHtml(team.data) : teamPreviewHtml()) + `<p class="settings-note" role="status">${label} ${request.view==='days'?'werden':'wird'} geladen …</p>`;
  } else if (!force || request.view==='days') {
    // Keep an open archive and focus during a refresh of the same visible list.
    if (!refreshing || scope.failed || !body.querySelector?.('.team-days-visible')) renderTeam();
  }
  const indicator=refreshing && body.querySelector?.('.team-fresh');
  const pendingControls=indicator ? body.querySelectorAll(
    '.team-days-visible :is([data-team-answer],[data-team-trip],[data-result],[data-request-day] button):enabled') : [];
  if (indicator) {
    for (const control of pendingControls) control.disabled=true;
    indicator.setAttribute('aria-busy','true');
    const retry=indicator.querySelector('button');
    retry.disabled=true;
    retry.textContent='Aktualisiere …';
  }
  try {
    const requested=team.teamId || storedTeamId();
    let applied=false;
    const base=!force && teamCurrent(scope,stamp) ? team.data : null;
    const input=teamRequest(requested,request,base);
    const apply=(response,cached,current,at=Date.now())=>{
      if (current===false || !currentView()) return;
      const {list,overview:data}=expandTeamResponse(decodeTeamParts(response,scope,previous),base);
      if (!response.parts) scope.parts=null;
      applied=true;
      scope.warm=null;
      scope.failed=false;
      team.teams=list.teams;
      team.canCreate=list.canCreate;
      team.teamId=data?.team.teamId || null;
      if (!data || team.teamId!==requested) team.answerDraft=team.draft=team.page=null;
      scope.snapshot={...request,withStats:!!data?.practice,teamId:team.teamId,identity,
        at,day:berlinToday(),generation:writeGeneration};
      // A bundled snapshot can open exactly one day, never a different draft.
      if (request.view==='days' && data?.canPlan && data.plannedDayId && data.matchdays.some(m=>
          m.matchdayId===data.plannedDayId && m.status==='PLANNED' && m.availability &&
          m.fixtures.length && m.fixtures.every(f=>Array.isArray(f.lineup)))) {
        scope.snapshot.view='plan';
        scope.snapshot.matchdayId=data.plannedDayId;
      }
      if (!data) clearTeamPreview();
      else storeTeamPreview(data);
      if (!data) { team.data=null; renderTeam(); return; }
      if (!data.canPlan) {
        team.answerDraft=null;
        team.candidates=null;
        team.importPreview=null;
        team.importNames={};
        team.panel='info';
        if (['settings','squad','import'].includes(team.page)) team.page=null;
      }
      if (!data.canPlan || !team.draft?.dirty) team.draft=null;
      team.data=data;
      if (indicator?.isConnected && response.parts?.every(p=>p===null) && !team.page &&
          team.section==='days' && stamp.generation===writeGeneration && stamp.day===berlinToday() &&
          stamp.fromParts && !scope.changedLocally) {
        for (const control of pendingControls) control.disabled=false;
        indicator.removeAttribute('aria-busy');
        indicator.querySelector('small').textContent=dataStateText(at,false);
        const retry=indicator.querySelector('button');
        retry.disabled=false;
        retry.textContent='Aktualisieren';
      } else renderTeam();
      scope.snapshot.fromParts=!!response.parts;
      scope.changedLocally=false;
      scheduleTeamRead();
    };
    if (!force && request.view==='days' && validTeamStart(startup,requested)) {
      const loaded=await startup.promise;
      if (!currentView()) return false;
      if (loaded && validTeamStart(startup,requested)) apply(loaded,false,true,startup.at);
    }
    const warm=base && scope.warm;
    const usePlan=warm && request.view==='stats' && warm.key.startsWith('plan:');
    if (warm && warm.stamp===stamp && (usePlan || warm.key===request.view+':'+(request.matchdayId || ''))) {
      const loaded=await warm.promise;
      if (!currentView()) return false;
      if (loaded && teamCurrent(scope,stamp)) {
        apply(loaded,false,true,warm.at);
        if (usePlan && applied) {
          scope.snapshot.view='plan';
          scope.snapshot.matchdayId=warm.key.slice(5);
        }
      }
    }
    if (!applied) {
      const currentInput=teamCurrent(scope,stamp) ? input : teamRequest(requested,request,null);
      await cachedRead('getTeamOverview',currentInput,apply,{always:true,privateView:true,slot:'getTeamOverview'});
    }
    if (!applied || !currentView()) return false;
    if (team.page==='squad' && team.data?.canPlan) await loadCandidates();
    return true;
  } catch (err) {
    if (!currentView()) return false;
    if (['FEATURE_OFF','FORBIDDEN','TEAM_NOT_FOUND','UNAUTHENTICATED','UNLINKED_ACCOUNT'].includes(err.code)) {
      markWritten();
      resetTeamView();
      showToast(err.message);
      return false;
    }
    scope.failed=true;
    scope.parts=null;
    if (showPrevious) renderTeam();
    else body.innerHTML=team.page ? `<button class="orga-back" data-team-back>${ico('back')} Zurück</button>` :
      team.data ? teamHeaderHtml(team.data) : '';
    body.insertAdjacentHTML('afterbegin',`<p class="team-error" role="alert">${showPrevious?'Nicht aktualisiert. Letzter Stand sichtbar.':'Laden fehlgeschlagen.'} <button class="team-link" data-team-retry>Erneut laden</button></p>`);
    return false;
  }
}

async function loadCandidates() {
  const scope = team.scope;
  const ticket = scope.ticket;
  try {
    const players = (await callApi('listTeamCandidates', { teamId: team.teamId })).players;
    if (scope !== team.scope || !team.data?.canPlan || ticket!==scope.ticket) return;
    team.candidates = players;
  } catch (err) {
    if (scope !== team.scope || ticket!==scope.ticket) return;
    team.candidates = [];
    showToast(err.message);
  }
  if (ticket===scope.ticket) renderTeam();
}

async function openTeamPage(page, panel = 'info') {
  if (team.answerDraft && !(await mayLeaveSettings())) return;
  if (team.saving || (team.draft?.dirty && !(await askInPage('Ungespeicherte Aufstellung verwerfen?', 'Verwerfen')))) return;
  navigate(() => {
    team.page = page;
    team.panel = panel;
    team.fixtureIdx = 0;
    team.draft = null;
    if (page==='squad') team.candidates=null;
    showTeamView();
  });
}

// From a tap on a message, called inside navigate(). The team comes along: somebody may see several.
function showMatchdayOf(matchdayId, teamId) {
  if (teamId && teamId !== (team.teamId || storedTeamId())) {
    forgetTeam();
    team.teamId = teamId;
    storeTeamId(teamId);
  }
  Object.assign(team, { section: 'days', page: 'md:' + matchdayId, panel: 'info', fixtureIdx: 0, draft: null, answerDraft: null });
  switchTab('team');
}

// Nothing of the team shown so far stays
function forgetTeam() {
  Object.assign(team, { scope: {}, candidates: null, importNames: {}, importPreview: null, importTab: '2026/2027', editOpen: null, answering: false });
  clearTeamPreview();
  Object.assign(team, { answerNotice: null, data: null });
}

async function chooseTeam(teamId) {
  if (team.answerDraft && !(await mayLeaveSettings())) return;
  if (team.draft && team.draft.dirty && !(await askInPage('Die Aufstellung ist nicht gespeichert. Trotzdem wechseln?', 'Wechseln'))) return;
  forgetTeam();
  team.teamId = teamId;
  team.section = 'days';
  team.page = null;
  team.draft = null;
  storeTeamId(teamId);
  history.replaceState(navSnapshot(), '');
  loadTeam();
}

function renderTeam() {
  globalThis.appPerf?.frame('team');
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
  // Nach dem Speichern einer Stufe kommt der Stand neu, die Paarungen sind dieselben
  const kept = team.scope.pairs;
  if (kept && team.data.canPlan && !team.data.pairGames && kept.at === (team.data.strengthComputedAt || '')) Object.assign(team.data, { pairGames: kept.games, timeline: kept.timeline });
  const switcher = teamSwitcherHtml();
  const md = team.page && team.page.startsWith('md:') && team.data.matchdays.find(m => m.matchdayId === team.page.substring(3));
  const bus = document.querySelector('.team-bus-note');
  if (bus) bus.hidden = !(md || (!team.page && (!team.section || team.section === 'days') && nextMatchday()))?.fixtures?.some(f => !f.home);
  if (team.page === 'wishes' && team.data.isMember) {
    // Eine offene Auswahl bleibt stehen, wenn die Seite im Hintergrund neu gezeichnet wird
    if (document.getElementById('teamWishes')?.dataset.team === team.teamId) return;
    document.getElementById('partnerBox').open = false; // dasselbe Formular nicht doppelt
    body.innerHTML = `<button class="orga-back" data-team-back>${ico('back')} Team</button><h3 class="team-title">Mit wem spielst du gern?</h3><div id="teamWishes" data-team="${esc(team.teamId)}" aria-live="polite"></div>`;
    loadPartnerPanel(team.teamId, document.getElementById('teamWishes'));
    return;
  }
  if (md) body.innerHTML = matchdayPageHtml(md);
  else if (team.page === 'pairs' && team.data.canPlan) {
    body.innerHTML = pairsPageHtml();
    needPairs();
  } else if (team.page?.startsWith('person:') && team.data.canPlan && team.data.members.some(m => m.playerId === team.page.substring(7))) {
    body.innerHTML = personPageHtml(team.page.substring(7));
    needPairs();
  } else if (team.page === 'squad' && team.data.canPlan) body.innerHTML = squadPageHtml();
  else if (team.page === 'settings' && team.data.canPlan) body.innerHTML = adminBackHtml() + teamFormHtml(team.data);
  else if (team.page === 'import' && team.data.isAdmin) body.innerHTML = adminBackHtml() + importHtml();
  else body.innerHTML = switcher + overviewHtml();
  if (team.data.canPlan && ((!team.page && team.section === 'stats') || (md && team.draft?.mode))) needPairs();
}

// Mehrere Mannschaften: eigene zuerst, Wahl bleibt auf dem Gerät gemerkt
function teamSwitcherHtml() {
  const visible = (team.teams || []).filter(t => t.active || t.teamId === team.teamId);
  if (visible.length < 2) return '';
  return `<div class="segmented team-switch" role="group" aria-label="Mannschaft">${visible.map(t =>
    `<button aria-pressed="${t.teamId === team.teamId}" data-team-switch="${esc(t.teamId)}">${esc(t.name)}${t.isMember || t.canPlan ? '' : ' <small>(nur Spielplan)</small>'}${t.active ? '' : ' <small>(stillgelegt)</small>'}</button>`).join('')}</div>`;
}

// --- Hilfen ---

function teamDate(iso, withYear = false) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.toLocaleDateString('de-DE', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit', ...(withYear ? { year: 'numeric' } : {}) });
}

// In der Seite bleiben Wochentag und Datum in einer Zeile. Als Funktion, weil die Vorschau der Startseite schon beim Laden läuft.
function dateHtml(iso, withYear) {
  return esc(teamDate(iso, withYear)).replace(' ', '&nbsp;');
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

// Breite der Stufenspanne für die bestehende Aufstellungslogik, unabhängig von der Prozentanzeige.
function strengthQuality(g) {
  const low = g?.levelLow, high = g?.levelHigh;
  return Number.isInteger(low) && Number.isInteger(high) && low >= 1 && low <= high && high <= 5
    ? 5 - (high - low) : 0;
}

// Vorschlag aus nuLiga (nur Planer bekommen ihn vom Server)
function strengthOf(playerId, art) {
  return (team.data.strength || []).find(x => x.playerId === playerId && x.discipline === art) || null;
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

// Navigation 2.0 (DECISIONS 34), since the concept 2027 (DECISIONS 54) Spieltage, Team and, for planners, Statistik and Verwaltung.
// Switching needs no history entry, like Erfolge; the choice stays while the app is open.
function teamSections(d) {
  const sections = [['days', 'Spieltage']];
  if ((d.members || []).length || d.canPlan) sections.push(['team', 'Team']);
  if (d.canPlan) sections.push(['stats', 'Statistik'], ['admin', 'Verwaltung']);
  return sections;
}

function teamHeaderHtml(d) {
  const sections = teamSections(d);
  if (!sections.some(([key]) => key === team.section)) team.section = 'days';
  const head = `
    <div class="team-head">
      <div><h3 class="team-title">${esc(d.team.name)}</h3>${d.team.league ? `<p class="team-note">${esc(d.team.league)}</p>` : ''}</div>
      ${d.whatsappGroupUrl ? `<a class="team-link" href="${esc(d.whatsappGroupUrl)}" target="_blank" rel="noopener">WhatsApp-Gruppe</a>` : ''}
    </div>`;
  const switcher = sections.length > 1
    ? `<div class="line-tabs" role="group" aria-label="Bereich">${sections.map(([key, label]) =>
        `<button type="button" data-team-section="${key}" aria-pressed="${team.section === key}">${label}</button>`).join('')}</div>`
    : '';
  const stamp=team.scope.snapshot;
  const freshness=stamp ? `<div class="team-fresh"><small>${esc(dataStateText(stamp.at,false))}</small><button type="button" class="team-link" data-team-retry>Aktualisieren</button></div>` : '';
  return head + switcher + freshness;
}

function overviewHtml() {
  const header=teamHeaderHtml(team.data);
  const body = { days: teamDaysHtml, team: teamPeopleHtml, stats: teamStrengthHtml, admin: plannerToolsHtml }[team.section]();
  return header + (team.section==='days' ? '<div class="team-days-visible">'+body+'</div>' : body);
}

// Pilotdaten nur für den aktuellen Nutzer abrufen. Kein lokaler Speicher.
function practicePanelHtml() {
  const panel=team.scope.training, me=state.currentUser.playerId;
  const button=(op,label,g)=>`<button class="btn btn-secondary" type="button" data-training="${op}" data-game-id="${esc(g?.id||'')}">${label}</button>`;
  if (!panel) return button('list','Meine Trainingsspiele');
  const {games,sessions,enabled}=panel;
  const session=sessions.find(s=>s.id===panel.session) || sessions.at(-1);
  const discipline=panel.type || 'E';
  const select=(key,label,options,selected)=>`<label class="team-filter">${label}<select data-training-field="${key}">${options.map(([id,text])=>`<option value="${esc(id)}" ${id===selected?'selected':''}>${esc(text)}</option>`).join('')}</select></label>`;
  const person=(key,label)=>select(key,label,[['','Auswählen'],...session.players.filter(id=>id!==me).map(id=>[id,memberName(id)])]);
  const states={PENDING:'Wartet auf Bestätigung',CONFIRMED:'Bestätigt',WITHDRAWN:'Zurückgezogen',REJECTED:'Abgelehnt',EXPIRED:'Verfallen'};
  const confirmed=games.filter(g=>g.state==='CONFIRMED');
  return `<section class="team-block" id="teamTraining"><div class="team-mate"><h3 class="team-sub">Meine Trainingsspiele</h3>${button('close','Schließen')}</div>
    <p class="team-note">Freiwilliger Test. Ergebnisse sind für Beteiligte sichtbar. Kein Einfluss auf Punkte, Ligastufen oder Aufstellungen. Bei Ausstieg entfällt die Wertung. Die Historie bleibt.</p>
    <div class="team-mate">${button('opt',enabled?'Teilnahme beenden':'Freiwillig teilnehmen')}${button('list','Aktualisieren')}</div>
    ${enabled && session ? `<details class="fold"><summary>Spiel eintragen</summary>
      <p class="team-note">Du spielst auf Seite A. Wechselnde Partner helfen beim Vergleich. Die Gegenseite bestätigt hier innerhalb von sieben Tagen.</p>
      <div class="team-filters">${select('session','Training',sessions.map(s=>[s.id,teamDate(s.date,true)+' '+s.start]),session.id)}
        ${select('type','Disziplin',Object.entries(TEAM_ART),discipline)}
        ${select('format','Sätze bis',[['21','21 Punkte'],['15','15 Punkte']],panel.format||'21')}
        ${discipline==='E'?'':person('a','Dein Partner')}${person('b','Gegenseite') }${discipline==='E'?'':person('b2','Zweite Person')}</div>
      ${[1,2,3].map(n=>`<div class="team-practice-set">${['A','B'].map(side=>`<label class="team-filter">Satz ${n} · ${side}<input type="number" inputmode="numeric" min="0" max="30" data-training-field="${side+n}"></label>`).join('')}</div>`).join('')}
      <p class="team-note">Bei zwei gewonnenen Sätzen den dritten leer lassen. Je Paarung zählen höchstens drei Spiele pro Woche.</p>
      ${button('create','Zur Bestätigung eintragen')}</details>`:enabled?'<p>Kein passendes Training mit Anmeldung oder bestätigter Teilnahme.</p>':''}
    <p>${confirmed.filter(g=>g.won).length} von ${confirmed.length} bestätigten Spielen gewonnen</p>
    ${games.slice().reverse().map(g=>`<div class="team-measure"><strong>${dateHtml(g.date,true)} · ${TEAM_ART[g.type]} · ${Number(g.format)}er</strong>
      <p>${esc(g.a.map(memberName).join(' + '))} gegen ${esc(g.b.map(memberName).join(' + '))}</p>
      <p>${esc(g.sets.map(s=>s.join(':')).join(' '))} · ${states[g.state]}${g.state==='CONFIRMED'?(g.counted?' · im Testvergleich':' · außer Wertung'):''}</p>
      ${g.state==='PENDING'?'Frist bis '+esc(new Date(g.expires).toLocaleString('de-DE',{timeZone:'Europe/Berlin'})):''}
      <div class="team-mate">
        ${g.mine && g.state==='PENDING'?button('withdraw','Zurückziehen',g):''}
        ${g.opponent && g.state==='PENDING'?(enabled?button('confirm','Bestätigen',g):'')+button('reject','Ablehnen',g):''}
        ${g.opponent && g.state==='CONFIRMED' && Date.parse(g.objectUntil)>Date.now()?button('reject','Widersprechen bis '+teamStampHtml(g.objectUntil),g):''}
      </div></div>`).join('')}</section>`;
}

async function practiceAction(t,root) {
  const scope=team.scope, panel=scope.training, me=state.currentUser.playerId;
  if (state.currentUser?.trainingGames || !team.data.trainingPilot || !team.data.isMember || scope.trainingPending) return;
  const op=t.dataset.training;
  if (op==='close') { delete scope.training; return renderTeam(); }
  const input={teamId:team.teamId,op};
  const field=key=>root.querySelector('[data-training-field="'+key+'"]').value;
  if (op==='opt') Object.assign(input,{enabled:!panel.enabled,version:panel.version});
  else if (op==='create') {
    const type=field('type'), sets=[1,2,3].map(n=>[field('A'+n),field('B'+n)]);
    if (sets[2].every(x=>!x)) sets.pop();
    if (sets.flat().some(v=>!/^\d{1,2}$/.test(v))) return showToast('Bitte beide Punktzahlen pro Satz eintragen.');
    Object.assign(input,{type,format:Number(field('format')),sessionId:field('session'),sets:sets.map(s=>s.map(Number)),
      a:type==='E'?[me]:[me,field('a')],b:type==='E'?[field('b')]:[field('b'),field('b2')]});
  } else if (op!=='list') {
    const game=panel.games.find(g=>g.id===t.dataset.gameId);
    if (!game) return;
    Object.assign(input,{id:game.id,version:game.version});
  }
  scope.trainingPending=true;
  t.disabled=true;
  try {
    const data=await callApi('trainingMatch',input);
    if (scope!==team.scope || me!==state.currentUser.playerId || input.teamId!==team.teamId) return;
    scope.training=data;
    renderTeam();
  } catch (e) {
    if (scope===team.scope) showToast(e.code==='INVALID_INPUT'?'Bitte Beteiligte, Zählweise und Sätze prüfen.':e.message);
  } finally { scope.trainingPending=false; t.disabled=false; }
}

function teamDaysHtml() {
  const d = team.data;
  const next = nextMatchday();
  const archive = d.matchdays.filter(m => m.date < berlinToday() || m.status !== 'PLANNED').reverse();
  const rest = d.matchdays.filter(m => m !== next && !archive.includes(m));
  const parts = [];
  if (!state.currentUser?.trainingGames && d.trainingPilot && d.isMember) parts.push(practicePanelHtml());
  if (!d.isMember && !d.canPlan) parts.push('<p class="settings-note">Du stehst nicht im Kader. Du siehst den Spielplan.</p>');
  // Was nach einem gespielten Tag offen ist, steht oben. Der Tag selbst liegt schon im zugeklappten Archiv.
  const after = d.matchdays.filter(m => afterDayTodo(m).length).reverse();
  if (after.length) parts.push(`<div class="orga-rows team-after">${after.map(afterRowHtml).join('')}</div>`);
  // Wer einspringen soll, sieht das vor allem anderen
  parts.push(...d.matchdays.map(askHtml));
  parts.push(next ? matchdayCardHtml(next, true) : '<p class="settings-note">Kein Spieltag geplant.</p>');
  if (rest.length) {
    parts.push(`<h3 class="team-group">Weitere Spieltage</h3><ul class="team-list">${rest.map(matchdayRowHtml).join('')}</ul>`);
  }
  if (archive.length) parts.push(`<details class="fold"><summary>Archiv · ${archive.length}</summary><ul class="team-list">${archive.map(matchdayRowHtml).join('')}</ul></details>`);
  if (calendarMatchdays(d).length) {
    parts.push(`<div class="team-calendar">
      <button class="btn btn-secondary" id="teamCalendarBtn">Spieltage in meinen Kalender</button>
      ${teamInfo('Calendar','Kalendereintrag',`Kommende Spieltage mit Erinnerung am Montag davor und am Vortag um ${TEAM_CALENDAR.REMIND_AT} Uhr. Nach Terminänderungen erneut übernehmen.`)}
    </div>`);
  }
  return parts.join('');
}

// --- Team: alle, eine Person, Doppel und Mixed ---

const TEAM_ROLE = { CAPTAIN: 'führt das Team', RESERVE: 'Ersatz' };
const howMany = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const byDate = (a, b) => a.date.localeCompare(b.date);
const confirmedDays = () => team.data.matchdays.filter(m => m.lineupState === 'CONFIRMED' && m.status === 'PLANNED').sort(byDate);

// Einsatz ist ein bestätigter Spieltag mit mindestens einem Spiel. Wer gespielt hat, hatte auch Zeit.
function seasonOf(playerId) {
  const days = practiceOf(playerId).days || {};
  const done = confirmedDays();
  const played = done.filter(m => typeof days[m.matchdayId] === 'number');
  return { days, played: played.length, yes: played.length + done.filter(m => days[m.matchdayId] === 'YES').length, last: played.at(-1) || null };
}

const wishLink = () => team.data.isMember ? `<button type="button" class="team-pick-row" data-team-page="wishes"><span class="person-name">Mit wem spielst du gern?<small>Deine Wünsche für Doppel und Mixed</small></span>${ico('chev')}</button>` : '';
const isAway = id => practiceOf(id).away === true && !isWaiting(id);
const personLink = (id, note) => `<button type="button" class="team-pick-row" data-team-page="person:${esc(id)}">${teamFace(id)}<span class="person-name">${esc(memberName(id))}<small>${note}</small></span>${ico('chev')}</button>`;

// Mitglieder sehen, wer dazugehört, ohne Zahlen. Planer sehen zuerst die Menschen, um die sie sich kümmern sollten.
function teamPeopleHtml() {
  const d = team.data;
  const members = (d.members || []).slice().sort((a, b) => a.name.localeCompare(b.name));
  if (!d.canPlan) {
    return ['M', 'W'].map(cat => {
      const list = members.filter(m => m.category === cat);
      return list.length ? `<section class="team-block"><h3 class="team-sub">${cat === 'M' ? 'Herren' : 'Damen'}</h3>
        <ul class="team-people">${list.map(m => `<li>${teamFace(m.playerId)}<span>${esc(m.name)}</span>${TEAM_ROLE[m.role] ? `<small>${TEAM_ROLE[m.role]}</small>` : ''}</li>`).join('')}</ul></section>` : '';
    }).join('') + (members.length ? `<div class="orga-rows team-more-rows">${wishLink()}</div>` : '<p class="settings-note">Noch niemand im Kader.</p>');
  }
  const watch = members.filter(m => isWaiting(m.playerId)).sort((a, b) => practiceOf(b.playerId).waiting - practiceOf(a.playerId).waiting);
  const away = members.filter(m => isAway(m.playerId));
  const rest = members.filter(m => !watch.includes(m) && !away.includes(m));
  const special = watch.length + away.length > 0;
  const captains = members.filter(m => m.role === 'CAPTAIN').map(m => m.name);
  const block = (title, note, list, text) => list.length ? `<section class="team-block"><h3 class="team-sub">${title}</h3><p class="team-note">${note}</p>
    <div class="orga-rows">${list.map(m => personLink(m.playerId, text(m))).join('')}</div></section>` : '';
  return block('Im Blick behalten', 'Zugesagt und zuletzt nicht gespielt.', watch, m => {
    const s = seasonOf(m.playerId);
    return `${howMany(s.yes, 'Zusage', 'Zusagen')}, ${howMany(s.played, 'Einsatz', 'Einsätze')}`;
  }) + block('Lange nicht dabei', 'Vielleicht ein Anlass für ein Gespräch.', away, m => {
    const last = seasonOf(m.playerId).last;
    return (m.role === 'RESERVE' ? 'Ersatz, ' : '') + (last ? 'zuletzt am ' + dateHtml(last.date) : 'in dieser Saison noch nie');
  }) + (rest.length ? `<section class="team-block"><h3 class="team-sub">${special ? 'Alle anderen' : 'Alle'}</h3>
      <p class="team-note">${confirmedDays().length ? 'Darunter: Einsätze von Zusagen.' : 'Einsätze stehen hier, sobald ein Spieltag bestätigt ist.'}</p>
      <ul class="team-people">${rest.map(m => {
        const s = seasonOf(m.playerId);
        const text = confirmedDays().length ? (s.yes ? `${s.played} von ${s.yes}` : 'keine Zusage') : '';
        return `<li><button type="button" data-team-page="person:${esc(m.playerId)}">${teamFace(m.playerId)}<span>${esc(m.name)}</span>${text ? `<small>${text}</small>` : ''}</button></li>`;
      }).join('')}</ul></section>` : '') + `<div class="orga-rows team-more-rows">
      <button type="button" class="team-pick-row" data-team-page="pairs"><span class="person-name">Doppel und Mixed<small>Bilanz der Paare und gemeinsame Wünsche</small></span>${ico('chev')}</button>
      <button type="button" class="team-pick-row" data-team-page="squad"><span class="person-name">Kader bearbeiten<small>${howMany(members.length, 'Person', 'Personen')}${captains.length ? ', geführt von ' + esc(captains.join(' und ')) : ''}</small></span>${ico('chev')}</button>${wishLink()}
    </div>`;
}

// Die letzten vier Spieltage und der nächste, jeder mit einem Zeichen und einem vorlesbaren Text
function seasonStripHtml(playerId) {
  const { days } = seasonOf(playerId);
  const past = team.data.matchdays.filter(m => m.status === 'PLANNED' && (m.lineupState === 'CONFIRMED' || m.date < berlinToday())).sort(byDate).slice(-4);
  const next = nextMatchday();
  const cells = [...past, ...(next && !past.includes(next) ? [next] : [])].map(m => {
    const v = days[m.matchdayId];
    const [mark, cls, text] = typeof v === 'number' ? [v, 'is-played', gamesText(v)]
      : m === next && !past.includes(m) ? (v === 'YES' ? ['✓', 'is-can', 'kann'] : v === 'NO' ? ['–', '', 'kann nicht'] : ['?', '', 'noch keine Antwort'])
      : v === 'YES' ? ['Ja', 'is-yes', m.lineupState === 'CONFIRMED' ? 'zugesagt, nicht gespielt' : 'zugesagt, Spieltag noch nicht bestätigt']
      : ['–', '', v === 'NO' ? 'abgesagt' : 'keine Antwort'];
    return `<li><b class="${cls}" aria-hidden="true">${mark}</b><small>${esc(m.date.substring(8, 10) + '.' + m.date.substring(5, 7) + '.')}</small><span class="sr-only">${text}</span></li>`;
  });
  return cells.length ? `<ul class="team-strip">${cells.join('')}</ul>` : '';
}

function levelRowHtml(playerId, art) {
  const own = ratingOf(playerId, art);
  return `<div class="team-level-row"><span class="person-name">${TEAM_ART[art]}</span>
    <span class="team-levels" role="group" aria-label="${TEAM_ART[art]}, Stufe von ${esc(memberName(playerId))}">${[1, 2, 3, 4, 5].map(n =>
      `<button type="button" data-team-level="${n}" data-art="${art}" data-id="${esc(playerId)}" aria-pressed="${own === n}">${n}</button>`).join('')}</span>
    <div class="team-measure">${strengthNote(playerId, art)}${scaleHtml(levelOf(playerId, art))}</div>
    ${own ? `<button class="btn btn-secondary" data-level-reset="${esc(playerId)}" data-art="${art}">Eigene Stufe zurücksetzen</button>` : ''}</div>`;
}

function personPageHtml(playerId) {
  const m = team.data.members.find(x => x.playerId === playerId);
  const s = seasonOf(playerId);
  const next = nextMatchday();
  const answer = next && s.days[next.matchdayId];
  const lines = [
    isWaiting(playerId) ? waitingText(playerId).replace(/^z/, 'Z') : '',
    next && typeof answer !== 'number' ? (answer === 'YES' ? `Kann am ${dateHtml(next.date)}` : answer === 'NO' ? `Kann am ${dateHtml(next.date)} nicht` : `Für ${dateHtml(next.date)} fehlt die Antwort`) : ''
  ].filter(Boolean);
  const partners = art => pairGroups().filter(p => p.art === art && p.ids.includes(playerId)).map(p => {
    const other = p.ids.find(id => id !== playerId);
    return `<button type="button" class="team-pick-row" data-team-page="pairs" data-pair="${esc(p.key)}">${teamFace(other)}<span class="person-name">${esc(memberName(other))}<small>${p.won} von ${p.games.length} gewonnen</small></span>${ico('chev')}</button>`;
  }).join('');
  const block = (title, art) => partners(art) ? `<section class="team-block"><h3 class="team-sub">${title}</h3><div class="orga-rows">${partners(art)}</div></section>` : '';
  return `<button class="orga-back" data-team-back>${ico('back')} ${team.section === 'stats' ? 'Statistik' : 'Team'}</button>
    <div class="team-person"><span aria-hidden="true">${avatarHtml({ playerId, name: m.name, initials: nameInitials(m.name) }, 'avatar-big')}</span><div><h3 class="team-title">${esc(m.name)}</h3>
      <p class="team-note">${TEAM_ROLE[m.role] ? TEAM_ROLE[m.role].replace(/^f/, 'F') + ' · ' : ''}${s.last ? 'Zuletzt gespielt am ' + dateHtml(s.last.date) : 'In dieser Saison noch nicht gespielt'}</p></div></div>
    <section class="team-block"><h3 class="team-sub">Diese Saison</h3>${seasonStripHtml(playerId)}
      <p><strong>${howMany(s.yes, 'Zusage', 'Zusagen')}, ${howMany(s.played, 'Einsatz', 'Einsätze')}, ${gamesText(practiceOf(playerId).games)}</strong></p>
      ${lines.length ? `<p class="team-note">${lines.join('<br>')}</p>` : ''}</section>
    <section class="team-block"><h3 class="team-sub">Spielstärke ${teamInfo('Levels','Spielstärke','Nur Mannschaftsführer und Admins sehen die Stufen. Deine Stufe geht vor. Die nuLiga-Schätzung (~) bleibt daneben stehen und zeigt, wie sicher sie ist. <a href="spielstaerke.html" target="_blank" rel="noopener">Berechnung ansehen</a>')}</h3>
      <p class="team-note">Deine Stufe von 1 bis 5. Tippen ändert sie.</p>${strengthLegend()}
      ${['E', 'D', 'X'].map(art => levelRowHtml(playerId, art)).join('')}</section>
    ${team.data.pairGames && !team.data.pairsUnavailable ? block('Doppelpartner', 'D') + block('Mixedpartner', 'X') : pairStateHtml()}`;
}

// --- Statistik: wie stark ist wer? Nur für Planer, der Server schickt die Werte sonst niemandem. ---

// Was gilt: die eigene Stufe, sonst die Schätzung aus nuLiga
function levelOf(playerId, art) {
  const own = ratingOf(playerId, art);
  const guess = strengthOf(playerId, art);
  return { own, guess, value: own || guess?.level || 0 };
}

const levelText = l => l.own ? 'Stufe ' + l.own : l.guess ? 'geschätzt Stufe ' + l.guess.level : 'keine Angabe';

// Fünf Felder von schwach nach stark: Spanne der Schätzung hell, Schätzung als Ring, eigene Stufe gefüllt
function scaleHtml(l) {
  const low = strengthQuality(l.guess) ? l.guess.levelLow : 0;
  const high = low && l.guess?.levelHigh || 0;
  return `<span class="team-scale" aria-hidden="true">${[1, 2, 3, 4, 5].map(n =>
    `<i class="${n >= low && n <= high ? 'is-range' : ''}">${l.own === n ? `<b>${n}</b>` : l.guess?.level === n ? `<b class="is-guess">~${n}</b>` : ''}</i>`).join('')}</span>`;
}

function scaleRowHtml(m, art) {
  const l = levelOf(m.playerId, art);
  return `<button type="button" class="team-pick-row team-scale-row" data-team-page="person:${esc(m.playerId)}">${teamFace(m.playerId)}<span class="person-name">${esc(m.name)}${strengthNote(m.playerId, art)}</span>
    ${l.value ? scaleHtml(l) : ''}</button>`;
}

function overviewRowHtml(m) {
  return `<button type="button" class="team-pick-row team-heat-row" data-team-page="person:${esc(m.playerId)}">${teamFace(m.playerId)}<span class="person-name">${esc(m.name)}${m.rank ? `<small>Rangliste ${m.rank}</small>` : ''}</span>
    <span class="team-heats">${['E', 'D', 'X'].map(art => {
      const l = levelOf(m.playerId, art);
      const prev = !l.own && strengthPrevious(l.guess);
      return `<span class="team-heat is-${l.value}"><span aria-hidden="true">${l.value ? (l.own ? '' : '~') + l.value : '–'}${prev?'*':''}</span><span class="sr-only">${TEAM_ART[art]} ${levelText(l)}${prev?' nur Vorsaison':''}</span></span>`;
    }).join('')}</span></button>`;
}

// Gerechnet, aber für diese Personen kam nichts: meist heißen sie in nuLiga anders, etwa mit Doppelnamen
function withoutStrengthHtml() {
  if (!team.data.strengthComputedAt) return '';
  const missing = (team.data.members || []).filter(m => !['E', 'D', 'X'].some(a => strengthOf(m.playerId, a)));
  if (!missing.length) return '';
  return `<section class="team-block" data-no-strength><h3 class="team-sub">Ohne Werte aus nuLiga</h3>
    <p><b>${missing.map(m => esc(m.name)).join(', ')}</b></p>
    <p class="team-note">Es gibt noch keine Spiele, oder der Name ist in nuLiga anders geschrieben.</p>
    <button type="button" class="btn btn-secondary btn-wide" data-strength="names">Namen aus nuLiga prüfen</button></section>`;
}

// Auswahl lebt mit dem aktuellen Team und Benutzer, nie im Gerätecache.
function statOptions() {
  const ui = team.scope.analysis ||= { ids: [], sort:'mean', day:'', art:'E', pair:'HD', row:'', cell:[] };
  ui.ids = ui.ids.filter(id=>team.data.members.some(m=>m.playerId===id));
  return ui;
}

function statSelect(label, key, value, options) {
  return `<label class="team-filter">${label}<select data-stat-option="${key}">${options.map(([id,text])=>`<option value="${esc(id)}" ${value===id?'selected':''}>${esc(text)}</option>`).join('')}</select></label>`;
}

// Zeitstempel des Servers sind UTC, für die Anzeige zählt der Kalendertag in Berlin.
function teamStampHtml(stamp) {
  const date = new Date(stamp);
  if (!Number.isFinite(date.getTime())) return 'unbekannt';
  return dateHtml(date.toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' }), true);
}

function strengthLegend() {
  if (!team.data.strength?.length) return '';
  const stamp = team.data.strengthComputedAt;
  return `<p class="team-note">nuLiga${stamp ? ' · Stand ' + teamStampHtml(stamp) : ''}<br>Der Prozentwert schätzt den Ballpunktanteil gegen den Gruppendurchschnitt. Die Spielzahl umfasst diese und die vorige Saison. Der Balken zeigt den geschätzten 80-%-Bereich auf einer Skala von 0 bis 100 %. Der Punkt markiert die Schätzung, der Strich die Mitte bei 50 %. Je breiter der Balken, desto ungenauer die Schätzung.</p>`;
}

function strengthPrevious(g) {
  return g?.games===0 && Number.isInteger(g.gamesPrev) && g.gamesPrev>0;
}

function strengthWidth(g) {
  return [g?.shareLow,g?.share,g?.shareHigh].every(Number.isFinite) &&
    g.shareLow>=0 && g.shareLow<=g.share && g.share<=g.shareHigh && g.shareHigh<=100
    ? g.shareHigh-g.shareLow : null;
}

function strengthRange(g) {
  if (strengthWidth(g)===null) return '<span>Spanne offen</span>';
  const decimal = x => x.toFixed(1).replace('.',',');
  return `<span class="team-strength-range">
    <svg aria-hidden="true" focusable="false" width="100%" height="20">
      <line class="team-range-axis" x1="0" x2="100%" y1="10" y2="10"/>
      <line class="team-range-center" x1="50%" x2="50%" y1="0" y2="20"/>
      <line class="team-range-band" x1="${g.shareLow}%" x2="${g.shareHigh}%" y1="10" y2="10"/>
      <circle cx="${g.share}%" cy="10" r="5"/>
    </svg>
    <span>80-%-Bereich</span> <span class="team-strength-span">${decimal(g.shareLow)}–${decimal(g.shareHigh)} %</span>
  </span>`;
}

function strengthComparisonHtml() {
  const c=team.data.modelComparison;
  if (!c?.start) return '';
  const row = (name,s) => {
    if (!s.games) return `<p>${name} · noch keine Partien</p>`;
    const model = (label,m) => `<p>${label} · Fehler ${m.error.toFixed(2).replace('.',',')} Prozentpunkte ·
      Richtige Tipps · ${m.hits} von ${m.tips} · ${Math.round(m.coverage*100)} % Abdeckung</p>`;
    return `<h4 class="team-sub">${name} · ${gamesText(s.games)}</h4>
      ${model('Standard',s.standard)}${model('Alternative',s.alternative)}
      <p>Partien mit Tipp beider Modelle · ${s.common}. Davon richtig · Standard ${s.standardHits}, Alternative ${s.alternativeHits}.</p>`;
  };
  return `<details class="fold team-model-check"><summary>Modellvergleich · Liga</summary>
    <p>Für Ligaspiele nach dem ${dateHtml(c.start,true)} vergleichen wir die Streuung der Grundstärke.
    Standard 0,60 bestimmt die Stufen. Die Alternative 0,80 läuft nur zum Vergleich mit.</p>
    ${c.total.games ? `<p>${c.days} ${c.days===1?'Spieltag':'Spieltage'}. Je kleiner der mittlere absolute Fehler beim Ballpunktanteil, desto besser.
      Abdeckung zählt Spiele mit eindeutigem Tipp. Bei 50 % gibt es keinen Tipp.</p>
      ${row('Gesamt',c.total)}${Object.entries(TEAM_ART).map(([art,name])=>row(name,c[art])).join('')}`
      : '<p>Noch keine neuen Ligaspiele ausgewertet. Der Vergleich aktualisiert sich bei der nächsten Berechnung mit neuen Ergebnissen.</p>'}
  </details>`;
}

// Der Server bestimmt die Stufe vor dem Runden. Sie lässt sich aus dem angezeigten Prozentwert nicht sicher ableiten.
function strengthFacts(g, art) {
  const label = art ? `<span>${TEAM_ART[art]}</span>` : '';
  if (!g) return `<span class="team-strength-facts">${label}<span>Keine nuLiga-Schätzung</span></span>`;
  const percent = Number.isFinite(g.share) && g.share >= 0 && g.share <= 100
    ? g.share.toFixed(1).replace('.', ',') + ' %' : 'Wert offen';
  const games = [g.games, g.gamesPrev].every(n => Number.isInteger(n) && n >= 0)
    ? gamesText(g.games + g.gamesPrev) : 'Spielzahl offen';
  const origin = strengthPrevious(g) ? '<span class="team-range-previous">Nur Vorsaison</span>' : '';
  return `<span class="team-strength-facts">${label}<strong><span class="sr-only">Ballpunktanteil </span>${percent}</strong>
    <span><span class="sr-only">Ausgewertet </span>${games}</span>${origin}${strengthRange(g)}</span>`;
}

function strengthNote(id, art) {
  const r = (team.data.ratings || []).find(v=>v.playerId===id && v.discipline===art && v.level);
  const g = strengthOf(id,art);
  const manual = r ? `<small>Eigene Stufe ${Number(r.level)}${r.updatedAt ? ' vom ' + teamStampHtml(r.updatedAt) : ''}</small>` : '';
  const span = strengthQuality(g) ? ` · <span class="team-strength-span">Stufen ${g.levelLow}–${g.levelHigh}</span>` : '';
  return strengthFacts(g) + (g ? `<small>nuLiga ~${Number(g.level)}${span}</small>` : '') + manual;
}

function statHistory(id,art) {
  return (team.data.timeline || []).filter(g=>g.playerId===id && (!art || g.art===art) && g.current)
    .sort((a,b)=>a.date.localeCompare(b.date));
}

function statConnected(a,b) {
  return a?.level && b?.level && a.model && a.model===b.model && a.group && a.group===b.group &&
    Date.parse(b.date)-Date.parse(a.date)<=90*86400000;
}

// Keine Fortschreibung über Lücken. Frühestens ab drei verschiedenen Spieltagen.
function statForm(id,art) {
  const rows = statHistory(id,art), now = Date.parse(berlinToday());
  const days = new Map();
  for (const g of rows) if (Date.parse(g.date)<=now && now-Date.parse(g.date)<=90*86400000) days.set(g.date,g);
  const seq = [...days.values()];
  if (seq.length<3 || !seq.slice(1).every((g,i)=>statConnected(seq[i],g))) return null;
  return Math.sign(seq.at(-1).level-seq[0].level);
}

function statQuality(id,art) {
  return strengthQuality(strengthOf(id,art));
}

function statChoice(m,compact=false) {
  const ids = statOptions().ids;
  const on = ids.includes(m.playerId);
  return `<label class="team-compare-check"><input type="checkbox" data-compare-id="${esc(m.playerId)}" ${on?'checked':ids.length>=4?'disabled':''}>${compact?'Vergleichen<span class="sr-only"> '+esc(m.name)+'</span>':esc(m.name)}</label>`;
}

function statMeter(value,max) {
  return `<meter min="0" max="${max}" value="${value}" aria-label="${value} von ${max}"></meter>`;
}

function profileRadar(selected) {
  const groups=team.data.comparisonGroups;
  const group=groups?.[selected[0]?.playerId];
  if (!group || selected.length<2 || !['W','M'].includes(selected[0].category) ||
      selected.some(m=>m.category!==selected[0].category || groups[m.playerId]!==group)) return '';
  const levels=selected.map(m=>['E','D','X'].map(art=>strengthOf(m.playerId,art)?.level));
  if (levels.some(row=>row.some(n=>!Number.isInteger(n) || n<1 || n>5))) return '';
  const points=([e,d,x])=>`150,${166-e*32} ${150-d*27.71},${166+d*16} ${150+x*27.71},${166+x*16}`;
  const dash=['none','9 3','3 3','10 3 2 3'];
  return `<details class="fold"><summary>Sportliches Profil als Netzdiagramm</summary>
    <p class="team-note">Nur die nuLiga-Schätzung der gleichen Vergleichsgruppe. Von innen nach außen Stufen 1 bis 5.</p>
    <div class="team-radar-top">Einzel</div>
    <svg class="team-radar" viewBox="0 0 300 252" aria-hidden="true">
      ${[1,2,3,4,5].map(n=>`<polygon points="${points([n,n,n])}"/>`).join('')}
      <path d="M150 6V166L11.45 246M150 166L288.55 246"/>
      ${levels.map((row,i)=>`<polygon class="team-series" stroke-dasharray="${dash[i]}" points="${points(row)}"/>`).join('')}
    </svg>
    <div class="team-radar-labels"><span>Doppel</span><span>Mixed</span></div>
    ${selected.map((m,i)=>`<p><svg class="team-key" viewBox="0 0 48 10" aria-hidden="true"><line x1="0" y1="5" x2="48" y2="5" stroke-dasharray="${dash[i]}"/></svg> ${esc(m.name)} · ${levels[i].join(' / ')}</p>`).join('')}
  </details>`;
}

function comparisonHtml(selected) {
  const games = selected.map(m=>statHistory(m.playerId));
  const result = (m,i) => {
    const n=games[i].length, w=games[i].filter(g=>g.win).length;
    return `<p>${esc(m.name)} · ${w} von ${n} gewonnen${n>=5 ? ` · ${Math.round(100*w/n)} %${statMeter(Math.round(100*w/n),100)}` : ' · Quote ab fünf Spielen'}</p>`;
  };
  return `${strengthLegend()}<p class="team-note">Skala 1–5 je Disziplin und Vergleichsgruppe. Eigene Stufen gehen vor. Die hellen Felder zeigen die zugehörigen Stufen.</p>
    ${profileRadar(selected)}
    ${['E','D','X'].map(art=>`<section class="team-block"><h3 class="team-sub">${TEAM_ART[art]}</h3>
      ${selected.map(m=>`<div class="team-measure"><strong>${esc(m.name)} · ${m.category==='W'?'Damen':'Herren'}</strong>
        ${strengthNote(m.playerId,art)}${scaleHtml(levelOf(m.playerId,art))}</div>`).join('')}</section>`).join('')}
    <section class="team-block"><h3 class="team-sub">Siege · nuLiga, laufende Saison</h3>${pairStateHtml() || selected.map(result).join('')}</section>
    ${[['games','Spiele'],['yes','Zusagen']].map(([key,title])=>{
      const max = Math.max(1,...team.data.members.map(m=>practiceOf(m.playerId)[key]));
      return `<section class="team-block"><h3 class="team-sub">${title} · Mannschaft, diese Saison</h3>
        ${selected.map(m=>`<p>${esc(m.name)} · ${practiceOf(m.playerId)[key]}${statMeter(practiceOf(m.playerId)[key],max)}</p>`).join('')}</section>`;
    }).join('')}`;
}

function selectedStatsHtml(view) {
  const ui=statOptions(), selected=team.data.members.filter(m=>ui.ids.includes(m.playerId));
  return `<section class="team-block"><h3 class="team-sub">${view==='compare'?'Spielervergleich':'Entwicklung'}</h3>
    <details class="fold" ${selected.length<2?'open':''}><summary>${selected.length} von 4 ausgewählt</summary>
      <div class="team-choices">${team.data.members.map(m=>statChoice(m)).join('')}</div></details>
    ${selected.length<(view==='compare'?2:1)? '<p class="team-note">Wähle Personen aus dem Kader aus.</p>' :
      view==='compare'?comparisonHtml(selected):trendHtml(selected)}</section>`;
}

function pairSport(ids,art) {
  const games=(team.data.pairGames||[]).filter(g=>g.art===art && ids.every(id=>g.ids.includes(id)));
  let weight=0, sum=0, count=0;
  for (const g of games) {
    if (!Number.isFinite(g.expected) || !Number.isFinite(g.actual) || !(g.evidence>0)) continue;
    sum+=g.evidence*(g.actual-g.expected);
    weight+=g.evidence;
    count++;
  }
  return {games,count,delta:weight?sum/(weight+2):null};
}

function statDelta(delta) {
  return delta==null ? 'offen' : (delta>0?'+':'')+(100*delta).toLocaleString('de-DE',{minimumFractionDigits:1,maximumFractionDigits:1});
}

function matrixHtml() {
  const u=statOptions(), mixed=u.pair==='XD', art=mixed?'X':'D';
  const by=cat=>team.data.members.filter(m=>m.category===cat);
  const rows=by(u.pair==='HD'?'M':'W'), cols=by(u.pair==='DD'?'W':'M');
  const label=statSelect('Disziplin','pair',u.pair,[['HD','Herrendoppel'],['DD','Damendoppel'],['XD','Mixed']]);
  if (pairStateHtml()) return label+pairStateHtml();
  if (!rows.length || !cols.length || (!mixed && rows.length<2)) return label+'<p>Keine passende Paarung im Kader.</p>';
  const list=rows.find(m=>m.playerId===u.row);
  const cell=(a,b)=>{
    if (a===b) return '–';
    const ids=[a.playerId,b.playerId], {delta}=pairSport(ids,art);
    const pressed=ids.every(id=>u.cell.includes(id));
    return `<button type="button" class="team-cell ${delta==null?'':delta>0?'is-plus':delta<0?'is-minus':'is-even'}" data-pair-left="${esc(ids[0])}" data-pair-right="${esc(ids[1])}" aria-pressed="${pressed}" aria-label="${esc(a.name)} und ${esc(b.name)}, ${statDelta(delta)}${delta==null?'':' Prozentpunkte'}">${statDelta(delta)}</button>`;
  };
  let detail='';
  if (u.cell.length===2 && rows.some(m=>m.playerId===u.cell[0]) && cols.some(m=>m.playerId===u.cell[1])) {
    const {games,count,delta}=pairSport(u.cell,art);
    const won=games.filter(g=>g.win).length;
    const wish=team.data.partnerGroups?.find(p=>u.cell.every(id=>p.ids.includes(id)));
    const pct=v=>Number.isFinite(v)?(100*v).toFixed(1).replace('.',',')+' %':'offen';
    detail=`<section class="team-block" tabindex="-1" id="teamPairDetail"><h3 class="team-sub">${esc(u.cell.map(memberName).join(' + '))}</h3>
      <p>${won} von ${games.length} gewonnen${games.length>=5?' · '+pct(won/games.length):' · Quote ab fünf Spielen'}</p>
      <p>${delta==null?'Erwartung noch offen':statDelta(delta)+' Prozentpunkte · '+count+' mit Vergleich'}</p>
      ${wish?`<p>Persönliche Tendenz · ${esc(wish.label)}</p>`:''}
      ${games.map(g=>`<details class="fold"><summary>${dateHtml(g.date,true)} · ${g.win?'Sieg':'Niederlage'} · ${esc(g.sets)}</summary>
        <p>${esc(g.opponent||'Gegner')} · ${esc(g.band||'Offen')}</p><p>Ballpunkte · erwartet ${pct(g.expected)}, erreicht ${pct(g.actual)}</p></details>`).join('')}</section>`;
  }
  return `<div class="team-filters">${label}${statSelect('Ansicht','row',u.row,[['','Alle als Matrix'],...rows.map(m=>[m.playerId,m.name])])}</div>
    <p class="team-note">Erreicht minus erwartet in Prozentpunkten. Positive Werte liegen über der Erwartung. Alter, Wiederholungen und Datenlage zählen mit. Zwei neutrale Spiele dämpfen kleine Stichproben.</p>
    ${list?cols.filter(b=>b!==list).map(b=>`<div class="team-mate">${esc(b.name)}${cell(list,b)}</div>`).join(''):
      `<div class="team-grid-scroll" tabindex="0" role="region" aria-label="Paarungen, seitlich verschiebbar"><table class="team-grid"><thead><tr><th>Partner</th>${cols.map(m=>`<th scope="col">${esc(m.name)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((a,i)=>`<tr><th scope="row">${esc(a.name)}</th>${cols.map((b,j)=>`<td>${!mixed && j<i?'':cell(a,b)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`}
    ${detail||'<p class="team-note">Tippe auf ein Paar für die einzelnen Ergebnisse.</p>'}`;
}

function trendHtml(selected) {
  const u=statOptions();
  const control=statSelect('Disziplin','art',u.art,Object.entries(TEAM_ART));
  if (pairStateHtml()) return control+pairStateHtml();
  const series=selected.map(m=>statHistory(m.playerId,u.art));
  const dates=series.flat().map(g=>g.date).sort();
  const first=Date.parse(dates[0]), last=Date.parse(dates.at(-1));
  const x=g=>first===last?150:8+284*(Date.parse(g.date)-first)/(last-first);
  const y=v=>8+32*(5-v);
  const line=(rows,index)=>{
    const seq=[...new Map(rows.map(g=>[g.date,g])).values()];
    return seq.map((b,i)=>{
      if (!b.level) return '';
      const a=seq[i-1];
      let part='';
      if (statConnected(a,b)) {
        const path=(g,k)=>x(g)+','+y(g[k]);
        if (a.high && a.low && b.high && b.low) part=`<polygon points="${path(a,'low')} ${path(a,'high')} ${path(b,'high')} ${path(b,'low')}"/>`;
        part+=`<line stroke-dasharray="${['none','9 3','3 3','10 3 2 3'][index]}" x1="${x(a)}" x2="${x(b)}" y1="${y(a.level)}" y2="${y(b.level)}"/>`;
      }
      return part+`<circle cx="${x(b)}" cy="${y(b.level)}" r="3"/>`;
    }).join('');
  };
  return `${control}${strengthLegend()}<p class="team-note">Verlauf dieser Saison, aus den bis zum Spieltag gespielten Partien rekonstruiert. Grau zeigt die 80-%-Spanne. Lücken über 90 Tage und Gruppenwechsel trennen die Linie.</p>
    ${dates.length ? `<div class="team-chart"><div>5<br>4<br>3<br>2<br>1</div><svg viewBox="0 -8 300 160" preserveAspectRatio="none" role="img" aria-label="Stufen von 1 bis 5, einzelne Werte unten">${series.map(line).join('')}</svg></div>
      <div class="team-mate">${dateHtml(dates[0])}<span>${dateHtml(dates.at(-1))}</span></div>`:'<p>Keine Spieltage mit rekonstruierbaren Stufen. Gegebenenfalls neu berechnen.</p>'}
    ${selected.map((m,i)=>`<section class="team-block"><h3 class="team-sub"><svg class="team-key" viewBox="0 0 48 10" aria-hidden="true"><line x1="0" y1="5" x2="48" y2="5" stroke-dasharray="${['none','9 3','3 3','10 3 2 3'][i]}"/></svg> ${esc(m.name)}</h3>
      <div class="team-measure">${strengthNote(m.playerId,u.art)}</div>
      ${series[i].slice().reverse().map(g=>`<details class="fold"><summary>${dateHtml(g.date,true)} · ${g.level?'Stufe '+Number(g.level):'offen'}</summary>
      <p>${g.win?'Sieg':'Niederlage'} · ${esc(g.sets)} · ${Number(g.format)}er</p>
      <p>${esc(g.model)} · ${esc(g.group)} · ${g.low && g.high?'Spanne '+Number(g.low)+'–'+Number(g.high):'Spanne offen'}</p></details>`).join('') || '<p>Keine Daten.</p>'}</section>`).join('')}`;
}

function teamStrengthHtml() {
  if (!team.data.canPlan) return '';
  const ui=statOptions();
  const day=(team.data.matchdays||[]).find(m=>m.matchdayId===ui.day);
  const members = team.data.members || [];
  if (!members.length) return '<p class="settings-note">Noch niemand im Kader.</p>';
  const views = [['all', 'Überblick'], ['E', 'Einzel'], ['D', 'Doppel'], ['X', 'Mixed'], ['compare','Spielervergleich'], ['matrix','Doppel und Mixed'], ['trend','Entwicklung']];
  const view = views.some(([v]) => v === team.statsView) ? team.statsView : 'all';
  const loading = view === 'all' && pairStateHtml();
  const form = id => loading ? '' : ' · ' + TEAM_ART[ui.art] + ' ' + (({1:'↑',0:'→','-1':'↓'})[statForm(id,ui.art)] || 'offen');
  const arts = TEAM_ART[view] ? [view] : ['E', 'D', 'X'];
  // Stärkste zuerst, ohne Angabe ans Ende. Im Überblick zählt der Schnitt der vorhandenen Stufen.
  const score = m => {
    if (view==='all') {
      if (TEAM_ART[ui.sort]) return levelOf(m.playerId,ui.sort).value;
      if (ui.sort==='practice') return practiceOf(m.playerId).games;
      if (ui.sort==='quality') return -(strengthWidth(strengthOf(m.playerId,ui.art)) ?? 101);
      if (ui.sort==='form') return statForm(m.playerId,ui.art) ?? -2;
    }
    const values = arts.map(a => levelOf(m.playerId, a).value).filter(Boolean);
    return values.length ? values.reduce((a, b) => a + b) / values.length : 0;
  };
  const block = (title, cat) => {
    const list = members.filter(m => m.category === cat && (view!=='all' || !day || (team.data.yesByDay?.[day.matchdayId]?.includes(m.playerId) ?? day.availability?.some(a=>a.playerId===m.playerId && a.answer==='YES'))))
      .sort((a, b) => score(b) - score(a) || (a.rank || 999) - (b.rank || 999) || a.name.localeCompare(b.name));
    const head = view === 'all' ? `<span class="team-heat-head" aria-hidden="true">${arts.map(a => `<small>${TEAM_ART[a]}</small>`).join('')}</span>` : '';
    return list.length ? `<section class="team-block"><div class="team-stat-head"><h3 class="team-sub">${title}</h3>${head}</div>
      <div class="orga-rows">${list.map(m => view === 'all' ? `<div class="team-candidate">${overviewRowHtml(m)}
        ${strengthFacts(strengthOf(m.playerId,ui.art),ui.art)}
        <div class="team-mate">${statChoice(m,true)}<small>${gamesText(practiceOf(m.playerId).games)} bestätigt${form(m.playerId)}</small></div></div>` : scaleRowHtml(m, view)).join('')}</div></section>` : '';
  };
  const known = members.some(m => ['E', 'D', 'X'].some(a => levelOf(m.playerId, a).value));
  const legend = view === 'all'
    ? '<p class="team-note">Von 1 bis 5, je dunkler, desto stärker. Mit ~ aus nuLiga geschätzt. * Nur Vorsaison.</p>'
    : `<ul class="team-legend"><li><span class="team-scale" aria-hidden="true"><i><b>4</b></i></span>Deine Stufe</li>
        <li><span class="team-scale" aria-hidden="true"><i><b class="is-guess">~4</b></i></span>nuLiga-Schätzung</li>
        <li><span class="team-scale" aria-hidden="true"><i class="is-range"></i></span>möglicher Bereich</li></ul>`;
  const header = `<h3 class="team-title">Spielstärke ${teamInfo('Stats', 'Spielstärke', 'Nur Mannschaftsführer und Admins sehen diese Seite. Deine Stufe geht vor, sonst zählt die Schätzung aus nuLiga. 50 % entspricht dem Gruppendurchschnitt. Für die Stufe zählt der ungerundete Wert. Vergleiche die Breite der Prozentbereiche. Eine einzelne Stufe kann auch bei einem breiten Bereich vorkommen. <a href="spielstaerke.html" target="_blank" rel="noopener">Berechnung ansehen</a>')}</h3>
    <div class="segmented team-stat-views" role="group" aria-label="Disziplin">${views.map(([v, label]) => `<button type="button" data-team-stats="${v}" aria-pressed="${view === v}">${label}</button>`).join('')}</div>
    `;
  if (view==='matrix') return header+matrixHtml();
  if (['trend','compare'].includes(view)) return header+selectedStatsHtml(view);
  const filters=`<div class="team-filters">
    ${statSelect('Sortierung','sort',ui.sort,[['mean','Stärkste zuerst'], ...Object.entries(TEAM_ART), ['practice','Spielpraxis'],['quality','Schmalster Bereich'],['form','Form']])}
    ${statSelect('Zugesagt','day',ui.day,[['','Ganzer Kader'],...(team.data.matchdays||[]).filter(m=>m.status==='PLANNED' && (team.data.yesByDay?.[m.matchdayId] || m.availability)).map(m=>[m.matchdayId,teamDate(m.date,true)])])}
    ${statSelect('Stärke und Form','art',ui.art,Object.entries(TEAM_ART))}</div>
    ${loading || ''}${strengthComparisonHtml()}
    ${team.data.trainingComparison?`<button class="btn btn-secondary btn-wide" type="button" data-practice-report="${esc(team.teamId)}">Trainingsvergleich und Paarharmonie</button>`:''}
    <p class="team-note">Spielpraxis aus bestätigten Aufstellungen. Form über 90 Tage ab drei Spieltagen · ↑ stärker, → gleich, ↓ schwächer. Wähle bis zu vier Personen für den Vergleich.</p>
    ${ui.ids.length?`<button class="btn btn-secondary" data-team-stats="compare">Vergleichen (${ui.ids.length})</button>`:''}`;
  return header + `${view==='all'?filters:'<p class="team-note">Skala 1–5. Die hellen Felder zeigen, welche Stufen im Prozentbereich liegen.</p>'}
    ${strengthLegend()}${known ? legend : '<p class="settings-note">Noch keine Stufen. Tippe auf eine Person und setze eine, oder starte unter „Verwaltung“ die Berechnung aus nuLiga.</p>'}
    ${block('Herren', 'M')}${block('Damen', 'W')}${withoutStrengthHtml()}
    <p class="team-note">Tippe auf eine Person, um ihre Stufen zu ändern.</p>`;
}

// Paarungen aus nuLiga, häufige zuerst
function pairGroups() {
  const groups = new Map();
  for (const g of team.data.pairGames || []) {
    const key = g.art + ':' + g.ids.join('+');
    if (!groups.has(key)) groups.set(key, { key, art: g.art, ids: g.ids, games: [], won: 0 });
    const group = groups.get(key);
    group.games.push(g);
    if (g.win) group.won++;
  }
  return [...groups.values()].sort((a, b) => b.games.length - a.games.length);
}

const pairFaces = ids => `<span class="team-faces">${ids.map(teamFace).join('')}</span>`;

function pairHtml(p) {
  const tally = list => list.filter(g => g.win).length + ' von ' + list.length;
  const bands = ['Stark', 'Mittel', 'Schwächer', 'Offen'].map(b => {
    const part = p.games.filter(g => g.band === b);
    return part.length ? b + ' ' + tally(part) : '';
  }).filter(Boolean);
  const game = g => `<p><b>${g.win ? 'Sieg' : 'Niederlage'}</b> am ${dateHtml(g.date, true)} gegen ${esc(g.opponent)}<small>${esc(g.sets)}</small></p>`;
  const games = p.games.slice().sort((a, b) => b.date.localeCompare(a.date));
  return `<details class="fold team-pair" data-pair-row="${esc(p.key)}"${team.pairOpen === p.key ? ' open' : ''}><summary><span class="team-pair-head">${pairFaces(p.ids)}<span class="person-name">${p.ids.map(id => esc(memberName(id))).join(' + ')}
      <small>${tally(p.games)} gewonnen, ${p.games.length < 5 ? 'wenig Daten' : Math.round(100 * p.won / p.games.length) + '&nbsp;%'}</small></span></span></summary>
    <p><b>Siege nach Gegnerstärke</b><br>${bands.join(', ')}</p>${games.slice(0, 3).map(game).join('')}
    ${games.length > 3 ? `<details class="fold"><summary>${games.length === 4 ? 'Noch 1 Spiel' : `Weitere ${games.length - 3} Spiele`}</summary>${games.slice(3).map(game).join('')}</details>` : ''}</details>`;
}

// Laden, Fehler oder nichts. Leer, sobald Paarungen da sind.
function pairStateHtml() {
  const d = team.data;
  if (d.pairsUnavailable) return '<p role="alert">Paarstatistik derzeit nicht lesbar. Bitte unter „Verwaltung“ neu berechnen.</p>';
  if (d.pairGames) return '';
  return pairTries.get(d) === 'failed' ? '<p role="alert">Paarungen nicht geladen. <button type="button" class="team-link" data-team-retry>Erneut laden</button></p>'
    : '<p class="team-note" role="status">Form und Paarungen werden geladen …</p>';
}

function pairsPageHtml() {
  const d = team.data;
  const pairs = pairGroups();
  const block = (title, art) => {
    const list = pairs.filter(p => p.art === art);
    return list.length ? `<section class="team-block"><h3 class="team-sub">${title}</h3><div class="orga-rows">${list.map(pairHtml).join('')}</div></section>` : '';
  };
  const wishes = d.partnerGroups || [];
  return `<button class="orga-back" data-team-back>${ico('back')} Team</button>
    <h3 class="team-title">Doppel und Mixed ${teamInfo('Pairs','Paarstatistik','Nur vollständig gespielte Partien aus den ausgewerteten nuLiga-Berichten. Häufige Paare zuerst. Unter fünf Spielen steht „wenig Daten“ statt einer Quote. „Offen“ heißt, dass die Gegnerstärke unbekannt ist.')}</h3>
    <p class="team-note">${d.strengthComputedAt ? 'Aus nuLiga, Stand ' + teamStampHtml(d.strengthComputedAt) : 'Aus nuLiga'}</p>
    ${pairStateHtml()}${block('Doppel', 'D')}${block('Mixed', 'X')}
    ${d.pairGames && !d.pairsUnavailable && !pairs.length ? '<p class="settings-note">Noch keine auswertbaren Paare. Unter „Verwaltung“ kannst du die Spiele aus nuLiga berechnen.</p>' : ''}
    ${wishes.length ? `<section class="team-block"><h3 class="team-sub">Partnerwünsche</h3><p class="team-note">Von beiden angegeben, ohne Einfluss auf Vorschläge.</p>
      <div class="orga-rows">${wishes.map(p => `<div class="person-row">${pairFaces(p.ids)}<span class="person-name">${p.ids.map(id => esc(memberName(id))).join(' + ')}<small>${esc(p.label)}</small></span></div>`).join('')}</div></section>` : ''}`;
}

// Je geladenem Stand ein Versuch, sonst liefe ein Fehler im Kreis
const pairTries = new WeakMap();
async function needPairs() {
  const d = team.data, scope = team.scope;
  if (!d || d.pairGames || pairTries.has(d)) return;
  pairTries.set(d, 'loading');
  const ok = await loadPickPairs();
  if (ok) scope.pairs = { at: d.strengthComputedAt || '', games: d.pairGames, timeline: d.timeline };
  else pairTries.set(d, 'failed');
  if (team.data === d && !team.saving && (team.page === 'pairs' || team.page?.startsWith('person:') || (!team.page && team.section === 'stats') || team.draft?.mode)) {
    // Das Nachladen kann mehrere Sekunden dauern. Einen begonnenen Vergleich erhalten.
    const variants = document.querySelector('#teamBody .team-variants[open]');
    const radar = document.querySelector('#teamBody details[open] .team-radar');
    const choices = variants ? [...variants.querySelectorAll('select')].map(el => el.value) : [];
    renderTeam();
    if (radar) {
      const chart = document.querySelector('#teamBody .team-radar')?.closest('details');
      if (chart) chart.open = true;
    }
    const panel = variants && document.querySelector('#teamBody .team-variants');
    if (panel) {
      panel.open = true;
      panel.querySelectorAll('select').forEach((el,i) => {
        if ([...el.options].some(o => o.value === choices[i])) el.value = choices[i];
      });
    }
  }
}

async function saveLevel(t) {
  const { id: playerId, art: discipline, teamLevel } = t.dataset;
  if (t.getAttribute('aria-pressed') === 'true') return;
  t.closest('.team-levels').querySelectorAll('button').forEach(b => { b.disabled = true; });
  await teamSave('setPlayerRating', { teamId: team.teamId, playerId, discipline, level: Number(teamLevel) }, 'Stufe gespeichert.');
  if (team.page === 'person:' + playerId) document.querySelector(`#teamBody [data-team-level="${teamLevel}"][data-art="${discipline}"]`)?.focus({ preventScroll: true });
}

function matchdayRowHtml(md) {
  const mine = md.mine && validTeamAnswer(md.mine.answer) ? answerTag(md.mine.answer) : '';
  const results = md.fixtures.filter(f => f.result).map(f => `${f.result} ${f.opponent}`).join(', ');
  const status = md.status === 'CANCELED' ? 'Abgesagt' : md.status === 'MOVED' ? 'Verschoben' : (results || planLabel(md));
  return `<li><button class="matchday-row" data-team-open="${esc(md.matchdayId)}">
      <span class="matchday-when"><strong>${dateHtml(md.date)}</strong>${md.number ? `<small>${esc(md.number)}. Spieltag</small>` : ''}${md.rescheduled ? '<small>verlegt</small>' : ''}</span>
      <span class="matchday-what">${esc(md.fixtures.map(f => f.opponent).join(' · ') || 'Begegnungen folgen')}<small>${esc(status)}</small></span>
      ${md.request?.mine && md.request.status === 'PENDING' ? '<strong>Ersatzanfrage</strong>' : mine || (md.mine && md.status === 'PLANNED' && md.date >= berlinToday() && ['OPEN','DRAFT'].includes(md.lineupState) ? '<small>Kannst du?</small>' : '')}
    </button></li>`;
}

function requestsFor(md) {
  return md.requests || (md.request ? [md.request] : []);
}

const isOpenAsk = r => r.mine && r.status === 'PENDING' && Date.parse(r.deadline) > Date.now();

// „Kannst du einspringen?“ mit Spiel, Partner und Frist
function askHtml(md) {
  return requestsFor(md).filter(isOpenAsk).map(r => {
    const f = md.fixtures.find(v => v.fixtureId === r.fixtureId);
    if (!f) return '';
    const [slot, n] = r.key.split(':');
    const def = team.data.slots.find(s => s.slot === slot);
    const places = (f.lineup || []).filter(l => l.slot === slot);
    const absent = places.find(l => String(l.position) === n && l.playerId !== r.playerId);
    const partner = places.find(l => String(l.position) !== n);
    const until = new Date(r.deadline).toLocaleString('de-DE',{timeZone:'Europe/Berlin',weekday:'short',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).replace(/ /g, '\u00a0');
    return `<article class="session-card team-card team-ask" data-request-day="${esc(md.matchdayId)}" data-request-id="${esc(r.requestId)}">
      <h3 class="team-sub">Kannst du einspringen?</h3>
      <div class="person-row">${partner ? teamFace(partner.playerId) : ''}<span class="person-name"><b>${esc(slotLabel(def))}${partner ? ' mit ' + esc(partner.name || memberName(partner.playerId)) : ''}</b>
        <small>${dateHtml(md.date)}${f.start ? ', ' + esc(f.start) : ''} ${f.home ? 'gegen' : 'bei'} ${esc(f.opponent)}</small></span></div>
      <p>${absent ? esc(absent.name || memberName(absent.playerId)) + ' fällt aus. ' : ''}Antworte bitte bis ${until}.</p>
      <div class="team-answers"><button class="btn btn-primary" data-reply="YES">Ja, ich mache es</button><button class="btn btn-secondary" data-reply="NO">Nein</button></div>
    </article>`;
  }).join('');
}

function requestHtml(md, editor = false) {
  return requestsFor(md).filter(r => editor || !isOpenAsk(r)).map(r => {
    const f = md.fixtures.find(v => v.fixtureId === r.fixtureId);
    if (!f) return '';
    const game = team.data.slots.find(s => s.slot === r.key.split(':')[0]).name;
    const label = esc(f.start + ' · ' + f.opponent + ' · ' + game + ' · Platz ' + r.key.split(':')[1]);
    const open = r.status === 'PENDING' && Date.parse(r.deadline) > Date.now();
    const until = new Date(r.deadline).toLocaleString('de-DE',{timeZone:'Europe/Berlin',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
    const reply = r.mine && open ? `<button class="btn btn-primary" data-reply="YES">Für ${esc(game)} zusagen</button>
      <button class="btn btn-secondary" data-reply="NO">Anfrage ablehnen</button>` : '';
    const accepted = r.status === 'ACCEPTED';
    const name = esc(memberName(r.playerId));
    const status = accepted ? (r.mine ? 'Danke, du hast zugesagt. Die Mannschaftsführung trägt dich noch ein.' : name + ' hat zugesagt') :
      open ? (r.mine ? 'Antwort' : name + ' · Antwort') + ' bis ' + until :
      r.status === 'EXHAUSTED' ? 'Kein Ersatz gefunden · bitte direkt nachfragen' : 'Frist abgelaufen · nächster Versandlauf steht aus';
    const here = editor && team.draft?.fixtureId === f.fixtureId;
    const selected = here && team.draft.places[r.key] === r.playerId;
    const take = editor && accepted && team.data.canPlan && !selected ?
      `<button class="btn btn-secondary" data-take="${esc(r.requestId)}">${here ? name + ' für ' + esc(game) + ' übernehmen' : 'Zur Begegnung wechseln'}</button>` : '';
    return `<div class="team-msg" data-request-day="${esc(md.matchdayId)}" data-request-id="${esc(r.requestId)}">
      <b>Ersatz · ${label}</b><p>${selected ? 'Übernommen · noch nicht gespeichert' : status}</p>${reply}${take}
      ${team.data.canPlan && !selected && ['PENDING','ACCEPTED'].includes(r.status) ? '<button class="team-link" data-stop-request>Suche beenden</button>' : ''}</div>`;
  }).join('');
}

function requestControls(md,key) {
  const d = team.draft;
  const active = requestsFor(md).filter(r => r.fixtureId === d.fixtureId && ['PENDING','ACCEPTED'].includes(r.status));
  if (md.lineupState !== 'PUBLISHED' || d.dirty || active.some(r => r.key === key)) return '';
  const places = {...d.places};
  active.forEach(r => { places[r.key] = r.playerId; });
  const options = replacementOptions(md,key,places);
  if (!options.length) return '';
  return `<details class="fold"><summary>Ersatz anfragen</summary>
    <p>Reihenfolge mit den Pfeilen ändern. Push ist keine Zustellgarantie.</p>
    <div>${options.map(m => `<div class="team-order"><label><input type="checkbox" value="${esc(m.playerId)}" ${m.pushReady ? 'checked' : 'disabled'}>
      ${esc(m.name)} · ${m.pushReady ? 'Push eingerichtet' : 'direkt kontaktieren'}</label>
      ${m.pushReady ? '<button class="team-link" aria-label="Nach oben" data-order="up">↑</button><button class="team-link" aria-label="Nach unten" data-order="down">↓</button>' : ''}</div>`).join('')}</div>
    <label>Minuten pro Person <select><option>15</option><option selected>30</option><option>60</option></select></label>
    <button class="team-link" data-start-request="${key}" ${options.some(m=>m.pushReady) ? '' : 'disabled'}>Anfragen freigeben</button></details>`;
}

// Meine Spiele je Begegnung, mit Partner. Fällt der Partner aus, steht das dabei.
function myGamesHtml(md) {
  const me = state.currentUser.playerId;
  return md.fixtures.map(f => {
    const mine = inLineupOrder(team.data.slots).filter(s => (f.lineup || []).some(l => l.slot === s.slot && l.playerId === me));
    const rows = mine.map(s => {
      const partner = f.lineup.find(l => l.slot === s.slot && l.playerId !== me);
      const gone = partner && answerOf(md, partner.playerId) === 'NO';
      const name = partner ? esc(partner.name || memberName(partner.playerId)) : '';
      const note = s.places.length < 2 ? 'Einzel' : !partner ? 'Partner noch offen' : gone && md.lineupState !== 'CONFIRMED' ? name + ' fällt aus, Partner wird gesucht' : 'mit ' + name;
      return `<li class="person-row">${partner && !gone ? teamFace(partner.playerId) : '<span class="team-noface"></span>'}<span class="person-name">${esc(slotLabel(s))}<small>${note}</small></span></li>`;
    }).join('');
    return `<div class="team-mine"><p><b>${f.start ? esc(f.start) + ' ' : ''}${f.home ? 'gegen' : 'bei'} ${esc(f.opponent)}</b>${f.result ? ` <strong>${esc(f.result)}</strong>` : ''}</p>${rows ? `<ul>${rows}</ul>` : '<p class="team-note">Hier spielst du nicht.</p>'}</div>`;
  }).join('');
}

// Wer nicht aufgestellt ist, gehört sichtbar dazu
function withoutGameHtml(md) {
  const me = state.currentUser.playerId;
  const yes = md.mine.answer === 'YES', no = md.mine.answer === 'NO';
  const first = memberName(me).split(' ')[0];
  return `<div class="person-row team-benched">${teamFace(me)}<span class="person-name"><b>${no ? 'Diesmal ohne dich' : 'Diesmal ohne Spiel, ' + esc(first)}</b><small>${yes ? 'Danke für deine Zusage.' : no ? 'Du hast für diesen Tag abgesagt.' : 'Du hattest nicht geantwortet.'}</small></span></div>
    <p>${no ? 'Falls es doch passt: Komm gern zum Anfeuern.' : 'Du gehörst zum Team, auch wenn du diesmal nicht aufgestellt bist. Komm gern mit.'}</p>
    <p class="team-question">Kommst du mit?</p>${tripButtonsHtml(md)}`;
}

// Gesichter statt Zahlen: wer schon kann, wer spielt oder wer mitkommt
function cardFacesHtml(md, published) {
  if (md.status !== 'PLANNED' || !(team.data.members || []).length) return '';
  const known = new Set(team.data.members.map(m => m.playerId));
  const said = (md.availability || []).filter(a => known.has(a.playerId));
  const yes = said.filter(a => a.answer === 'YES').map(a => a.playerId);
  const playing = [...new Set(md.fixtures.flatMap(f => (f.lineup || []).map(l => l.playerId)))]
    .filter(id => known.has(id) && !said.some(a => a.playerId === id && a.answer === 'NO'));
  const coming = said.filter(a => a.joinsTrip === 'YES' && !playing.includes(a.playerId)).map(a => a.playerId);
  const block = (title, ids) => ids.length ? `<div class="team-with"><p class="team-group">${title}</p><ul class="team-people">${ids.map(id => `<li>${teamFace(id)}<span>${esc(memberName(id))}</span></li>`).join('')}</ul></div>` : '';
  if (!published) return block(yes.length === 1 ? '1 Person kann schon' : `${yes.length} können schon`, yes);
  return block(playing.includes(state.currentUser.playerId) ? 'Wir spielen zusammen' : 'Es spielen', playing) + block('Kommen mit', coming);
}

function matchdayCardHtml(md, withOpen) {
  const published = md.lineupState === 'PUBLISHED' || md.lineupState === 'CONFIRMED';
  const past = md.date < berlinToday();
  const closed = md.status === 'CANCELED' || md.lineupState === 'CONFIRMED';
  // Grüner Rand wie auf der Startseite: nur für die eigene Zusage zu einem Spieltag, der stattfindet
  const saidYes = md.status === 'PLANNED' && md.mine?.answer === 'YES';
  const plays = published && md.status === 'PLANNED' && md.mine && myGames(md).length > 0;
  let action = '';
  if (md.status === 'MOVED') {
    action = '<p class="team-note">Verschoben · nur zur Ansicht</p>';
  } else if (md.status === 'CANCELED') {
    action = '<p class="team-note">Dieser Spieltag ist abgesagt.</p>';
  } else if (md.mine && !published && !past) {
    action = `
      <p class="team-question">Kannst du? ${teamInfo('Day','Vorabfrage','Deine Antwort gilt für den ganzen Spieltag. Du kannst sie später ändern.')}</p>
      ${answerButtonsHtml(md)}
      <p class="team-note">Noch unverbindlich. Aufgestellt wird am ${dateHtml(md.meetingDate)}</p>`;
  } else if (md.mine && published && !closed && !past) {
    const cancel = `<button class="team-link team-danger" data-team-answer="NO" data-dropout="1" data-md="${esc(md.matchdayId)}">Ich falle aus</button>`;
    if (plays) action = md.mine.answer === 'NO'
      ? '<p class="team-msg" role="status">Absage gespeichert · Ersatz offen. Bitte auch die Mannschaftsführung kontaktieren.</p>' : cancel;
    else if (!requestsFor(md).some(r => r.mine)) action = planLabel(md) === 'Vorläufig veröffentlicht'
      ? '<p>Die Aufstellung ist noch nicht fertig. Du bist bisher nicht eingeteilt.</p>' : withoutGameHtml(md);
  }
  return `
    <article class="session-card team-card${saidYes ? ' confirmed' : ''}">
      <p class="team-card-top">
        <span>${plays && md.mine.answer !== 'NO' && !past && !closed ? '<b class="team-playing">Du spielst</b> · ' : ''}${md.number ? esc(md.number) + '. Spieltag' : 'Spieltag'}${md.rescheduled ? ' · verlegtes Spiel' : ''}</span>
        <span>${esc(planLabel(md))}</span>
      </p>
      <h3 class="team-date">${dateHtml(md.date, true)}</h3>
      ${venueLine(md) ? `<p class="team-venue">${esc(venueLine(md))}</p>` : ''}
      ${plays ? myGamesHtml(md) : `<ul class="team-fixtures">${md.fixtures.map(f => `
        <li><span>${esc(f.start || '')}</span><span>${f.home ? 'gegen' : 'bei'} ${esc(f.opponent)}</span>${f.result ? `<strong>${esc(f.result)}</strong>` : ''}</li>`).join('')}
      </ul>`}
      ${md.replayFrom ? `<p class="team-note">Nachholspiel vom ${dateHtml(md.replayFrom, true)} · ${md.fixtures.some(f=>f.result) ? 'Ergebnis übernommen' : 'Ergebnis offen, nach dem Spiel manuell prüfen'}</p>` : ''}
      ${postLinkHtml(md)}
      ${withOpen ? '' : askHtml(md)}${requestHtml(md)}
      ${action}
      ${withOpen ? cardFacesHtml(md, published) : published ? lineupReadHtml(md) : ''}
      ${withOpen && (team.data.canPlan || team.data.isMember || md.availability) ? `<button class="team-more" data-team-open="${esc(md.matchdayId)}">${team.data.canPlan ? 'Planen' : published ? 'Ganze Aufstellung ansehen' : 'Alle Antworten'}</button>` : ''}
    </article>`;
}

// Ergebnis aus nuLiga, das ein Planer noch bestätigen muss
function resultRowsHtml(md) {
  return md.fixtures.map(f => {
    const c = !f.result && f.candidate;
    const report = c && /^https:\/\/[a-z0-9.-]+\.liga\.nu\//i.test(c.url) ? `<a class="team-link" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">Spielbericht ansehen</a>` : '';
    return `<div class="person-row team-result"><span class="person-name">${esc(f.start || '')} ${esc(f.opponent)}<small>${f.result ? 'Ergebnis eingetragen' : c ? `nuLiga meldet ${esc(c.score)}, ${dateHtml(c.date)}` : 'In nuLiga steht noch nichts. Die App sieht jeden Morgen nach.'}</small></span>
      ${f.result ? `<strong>${esc(f.result)}</strong>` : c ? `<button type="button" class="btn btn-secondary" data-result="${esc(f.fixtureId)}" data-md="${esc(md.matchdayId)}" aria-label="${esc(c.score)} gegen ${esc(f.opponent)} übernehmen">Übernehmen</button>` : ''}</div>${report}`;
  }).join('');
}

// Was nach einem gespielten Tag noch offen ist, für die Zeile in der Übersicht
function afterDayTodo(md) {
  if (!team.data.canPlan || md.status !== 'PLANNED' || !md.fixtures.length || !dayIsPast(md)) return [];
  return [
    md.fixtures.some(f => f.candidate && !f.result) ? 'Ergebnis übernehmen' : '',
    md.lineupState === 'PUBLISHED' ? 'Einsätze bestätigen' : '',
    // Der Ergebnisbeitrag nur in den ersten Tagen, danach noch auf der Seite des Spieltags
    postKind(md) === 'Ergebnis' && md.date >= addDays(berlinToday(), -3) ? 'Beitrag erstellen' : ''
  ].filter(Boolean);
}
const afterRowHtml = md => `<button type="button" class="team-pick-row" data-team-open="${esc(md.matchdayId)}"><span class="person-name">Nach dem Spieltag ${dateHtml(md.date)}<small>${afterDayTodo(md).join(' · ')}</small></span>${ico('chev')}</button>`;

// Ergebnis, Einsätze und Beitrag in dieser Reihenfolge auf einer Seite
function afterDayHtml(md) {
  const card = (title, body) => `<section class="session-card team-card"><h3 class="team-sub">${title}</h3>${body}</section>`;
  const edit = text => `<button type="button" class="btn btn-secondary btn-wide" data-panel="edit">${text}</button>`;
  let played;
  if (md.lineupState === 'CONFIRMED') played = `<p class="team-done">Bestätigt. Der Tag zählt zur Spielpraxis.</p>${edit('Aufstellung ansehen')}`;
  else if (!md.fixtures.every(f => f.lineup) || !md.availability) played = '<p class="team-note">Aufstellung wird geladen …</p>';
  else if (!md.fixtures.some(f => f.lineup.length)) played = `<p>Es ist keine Aufstellung eingetragen. So zählt der Tag nicht zur Spielpraxis.</p>${edit('Aufstellung eintragen')}`;
  else if (md.lineupState !== 'PUBLISHED') played = `<p>Die Aufstellung ist noch nicht veröffentlicht. Erst danach lässt sie sich bestätigen.</p>${edit('Zur Aufstellung')}`;
  else {
    draftFor(md);
    const open = lineupOverview(md).reduce((n, f) => n + f.missing.length, 0);
    const doubts = playedExceptions(md);
    const waiting = doubts.some(x => !team.playedOk.includes(x.key));
    played = `${doubts.map(x => `<div class="person-row">${teamFace(x.id)}<span class="person-name">${esc(memberName(x.id))}<small>hatte abgesagt, steht noch in der Aufstellung: ${esc(x.game)} gegen ${esc(x.opponent)}</small></span></div>
      <div class="team-answers"><button type="button" class="btn btn-secondary" data-played="${esc(x.key)}" aria-pressed="${team.playedOk.includes(x.key)}">Hat gespielt</button><button type="button" class="btn btn-secondary" data-panel="edit">Ändern</button></div>`).join('')}
      ${open ? `<p>${placeCount(open)} ${open === 1 ? 'ist' : 'sind'} frei geblieben.</p>` : ''}
      ${doubts.length ? '' : edit('Aufstellung ansehen oder ändern')}
      <button type="button" class="btn btn-primary btn-wide" id="teamConfirmBtn" ${team.saving || team.draft?.dirty || draftProblems(md).length || waiting ? 'disabled' : ''}>Als gespielt bestätigen</button>
      <p class="team-note">${team.draft?.dirty ? 'Erst die geänderte Aufstellung speichern.' : waiting ? 'Kläre zuerst die Absagen.' : 'Danach zählt der Tag für die Spielpraxis.'}</p>`;
  }
  const post = postLinkHtml(md);
  const soon = team.data.team.name === 'SV Union Lohne 1' && md.fixtures.some(f => !f.result) && md.date >= addDays(berlinToday(), -14);
  return `<h3 class="team-title">Nach dem Spieltag</h3>${card('1. Ergebnis', resultRowsHtml(md))}${card('2. Wurde so gespielt?', played)}${
    post || soon ? card('3. Beitrag', post || '<p class="team-note">Geht, sobald alle Ergebnisse übernommen sind.</p>') : ''}`;
}

// Welcher Beitrag zu diesem Spieltag jetzt ansteht: eine Woche vorher die Ankündigung, danach das Ergebnis, sobald alle
// Begegnungen eines haben. ShuttleFeed kennt nur die erste Mannschaft (sfTermine_ in shuttlefeed/Code.js). Länger als zwei Wochen zurück kennt ShuttleFeed einen Spieltag nur noch als Archiv.
function postKind(md) {
  const today = berlinToday();
  if (!team.data.canPlan || team.data.team.name !== 'SV Union Lohne 1' || md.status !== 'PLANNED' || !md.fixtures.length) return '';
  if (md.date <= today && md.fixtures.every(f => f.result)) return md.date >= addDays(today, -14) ? 'Ergebnis' : '';
  return md.date >= today && md.date <= addDays(today, 7) ? 'Ankündigung' : '';
}

// Öffnet in ShuttleFeed das Formular „Neuer Post“ mit Spieltag und Art. Gespeichert wird erst dort.
function postLinkHtml(md) {
  const kind = postKind(md);
  if (!kind) return '';
  const [year, month, day] = md.date.split('-');
  const defaults = { Kategorie: 'Spieltag', Spieltag_Datum: `${month}/${day}/${year}`, Spieltag_Art: kind };
  // Die Adresse steht nur einmal, am Eintrag im Orga-Menü
  const url = document.getElementById('orgaMenuShuttle').href.split('#')[0] +
    '#control=Aktuell_Form&defaults=' + encodeURIComponent(JSON.stringify(defaults));
  return `<div class="team-post"><a class="btn btn-secondary btn-wide" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${kind === 'Ergebnis' ? 'Ergebnisbeitrag' : 'Ankündigung'} erstellen</a>
        <p class="team-note">Öffnet ShuttleFeed.${kind === 'Ergebnis' ? ' Ein neues Ergebnis ist dort nach etwa 10 Minuten da.' : ''}</p></div>`;
}

function answerButtonsHtml(md) {
  const current = md.mine ? md.mine.answer : '';
  return `<div class="team-answers" role="group" aria-label="Kannst du?">${Object.keys(TEAM_ANSWERS).map(a =>
    `<button class="btn team-answer${chosenAnswer(a, current)}" aria-pressed="${current === a}" data-team-answer="${a}" data-md="${esc(md.matchdayId)}">${TEAM_ANSWERS[a]}</button>`).join('')}</div>`;
}

function tripButtonsHtml(md) {
  const current = md.mine ? md.mine.joinsTrip : '';
  return `<div class="team-answers" role="group" aria-label="Kommst du mit?">${[['YES', 'Ja, gern'], ['NO', 'Nein']].map(([v, label]) =>
    `<button class="btn team-answer${chosenAnswer(v, current)}" aria-pressed="${current === v}" data-team-trip="${v}" data-md="${esc(md.matchdayId)}">${label}</button>`).join('')}</div>`;
}

function lineupReadHtml(md) {
  return md.fixtures.map(f => {
    if (!f.lineup || !f.lineup.length) return '';
    const rows = team.data.slots.map(s => {
      const names = f.lineup.filter(l => l.slot === s.slot).sort((a, b) => a.position - b.position).map(l => l.name);
      return names.length ? `<li><span>${esc(s.name)}</span><span>${esc(names.join(' / '))}</span></li>` : '';
    }).join('');
    return `<details class="fold team-lineup-read"><summary>Aufstellung gegen ${esc(f.opponent)}</summary><ul>${rows}</ul></details>`;
  }).join('');
}

const adminBackHtml = () => `<button class="orga-back" data-team-back>${ico('back')} ${{ team: 'Team', stats: 'Statistik' }[team.section] || 'Verwaltung'}</button>`;

// Nur im aktuellen Planerbereich, bis zur nächsten Berechnung oder zum Mannschaftswechsel.
function teamReportNoticeHtml() {
  const result = team.scope.reportNotice;
  if (!team.data.canPlan || !result) return '';
  const {missingReports=[],recovered=0,excluded={},computedAt,reportPreview,incomplete,games} = result;
  const retained = reportPreview ? `TEST · ${Number(games)} verwertbare Partien. Die Beispielwerte bleiben erhalten.` : computedAt ? 'Die bisherigen Werte bleiben erhalten.' : 'Es wurden keine neuen Werte gespeichert.';
  const reasons = Object.entries(excluded).filter(([reason])=>
    ['Spielplan fehlt','Zählweise offen','Keine Zuordnung zum Kader'].includes(reason));
  const title = missingReports.length ? howMany(missingReports.length,'Spielbericht fehlt','Spielberichte fehlen')
    : incomplete ? 'Berechnung unvollständig' : 'Alle Spielberichte sind verfügbar';
  return `<section class="team-block" id="teamReportNotice" tabindex="-1" aria-labelledby="teamReportTitle">
    <h3 class="team-sub" id="teamReportTitle">${title}</h3>
    <p class="team-note">${retained}${recovered ? ' Beim Nachprüfen '+howMany(Number(recovered),'weiteren Bericht','weitere Berichte')+' gefunden.' : ''}</p>
    ${missingReports.length ? `<ul class="orga-rows team-squad">${missingReports.map(m=>`<li class="orga-entry">
      <strong>${esc(m.date || 'Datum offen')}${m.time?' · '+esc(m.time)+' Uhr':''}</strong>
      <span>${esc(m.home)} – ${esc(m.away)}${m.score?' · '+esc(m.score):''}</span>
      <small>${esc(m.reason)}${m.meeting?' · Nr. '+esc(m.meeting):''}</small>
    </li>`).join('')}</ul><p class="team-note">Bitte später erneut „${reportPreview?'Berichte prüfen':'Spielstärke berechnen'}“ wählen. Der Endstand allein reicht für die Berechnung nicht aus.</p>` : ''}
    ${reasons.length ? `<p class="team-note">${reasons.map(([k,n])=>Number(n)+' × '+esc(k)).join(', ')}</p>` : ''}
  </section>`;
}

// Jede Zeile sagt, was sie tut und wie frisch der Stand ist
function plannerToolsHtml() {
  const d = team.data;
  const row = (attrs, title, note) => `<button type="button" class="team-pick-row" ${attrs}><span class="person-name">${title}${note ? `<small>${note}</small>` : ''}</span>${ico('chev')}</button>`;
  const block = (title, rows) => rows ? `<section class="team-block"><h3 class="team-sub">${title}</h3><div class="orga-rows">${rows}</div></section>` : '';
  const members = d.members || [];
  const when = d.modelIncomplete ? 'Unterbrochen. Bitte neu berechnen' : d.strengthComputedAt
    ? `Zuletzt am ${new Date(d.strengthComputedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' })} um ${new Date(d.strengthComputedAt).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' })}`
    : 'Noch nicht berechnet';
  return block('Mannschaft',
    row('data-team-page="squad"', 'Kader bearbeiten', howMany(members.length, 'Person', 'Personen')) +
    row('data-team-page="settings"', 'Mannschaft bearbeiten', 'Name, Liga, WhatsApp, Mindestzahl, nuLiga')) +
  block('Aus nuLiga',
    row('id="teamImportBtn"', 'Spielplan holen', 'Neue und geänderte Termine. Antworten und Aufstellungen bleiben.') +
    (members.length && !d.reportPreview ? `<details class="fold"><summary>Zählweise je Spielplan</summary>
      <p class="team-note">Alte Spielpläne bis Juni 2027 verwenden 21, wenn keine Regel hinterlegt ist. Danach die Regel ausdrücklich wählen.</p>
      ${(d.formats||[null]).map((v,i)=>`<label class="team-filter">${i?'Früherer Spielplan '+i:'Aktuelle Saison'}<select data-count-format>${v?'':'<option value="">Offen</option>'}${[21,15].map(n=>`<option value="${n}" ${n===v?'selected':''}>Bis ${n}</option>`).join('')}</select></label>`).join('')}</details>` : '') +
    (d.reportPreview ? row('id="teamStrengthBtn"', 'Berichte prüfen', 'TEST · 2026/27 und 2025/26. Die Beispielwerte bleiben erhalten.')
      : (members.length ? row('id="teamStrengthBtn"', 'Spielstärke berechnen', when) : '') + aliasHtml())) + teamReportNoticeHtml() +
  (members.length ? '<p class="team-note">Die Berechnung schätzt Stufen von 1 bis 5 und wertet die Paare aus. Deine eigenen Stufen bleiben. Beides steht unter „Statistik“ und „Team“. <a href="spielstaerke.html" target="_blank" rel="noopener">So wird gerechnet</a></p>' : '') +
  block('Nur Admins',
    (team.canCreate ? row('data-team-page="new"', 'Neue Mannschaft anlegen', '') : '') +
    (d.isAdmin ? row('data-team-page="import"', 'Aus der Spieltagsplanung übernehmen', 'Einmalig, mit Vorschau') : ''));
}

// Namen aus nuLiga, die nicht genau zum Kader passen. Die nächste Berechnung speichert die Auswahl.
function aliasHtml() {
  const list = team.data.aliases || [];
  if (!list.length) return '';
  const open = list.filter(a => !a.playerId).length;
  return `<details class="fold" open><summary><span class="fold-text">${open ? howMany(open, 'Name ist unklar', 'Namen sind unklar') : 'Abweichende Namen prüfen'}</span></summary>
      ${list.map(a => `<label class="team-field">${esc(a.label)}
        <select data-alias="${esc(a.key)}"><option value="">Nicht werten</option>
          ${team.data.members.map(m => `<option value="${esc(m.playerId)}" ${m.playerId === a.playerId ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>`).join('')}
      <button type="button" class="btn btn-secondary btn-wide" data-strength>Zuordnen und neu berechnen</button></details>`;
}

// --- Kader ---

const memberRole = (m, role = m.role) => ({ PLAYER: m.category === 'W' ? 'Spielerin' : 'Spieler', RESERVE: 'Ersatz', CAPTAIN: m.category === 'W' ? 'Mannschaftsführerin' : 'Mannschaftsführer' })[role];

// Eine Person antippen, dann erscheinen ihre Einstellungen
function memberEditHtml(m) {
  const d = team.data;
  const id = esc(m.playerId);
  const choice = (label, field, value, options) => `<p class="team-group">${label}</p><div class="segmented" role="group" aria-label="${label}: ${esc(m.name)}">${options.map(([v, text]) =>
    `<button type="button" data-member="${id}" data-field="${field}" data-value="${v}" aria-pressed="${value === v}">${text}</button>`).join('')}</div>`;
  // Den Mannschaftsführer ernennt und ändert nur ein Admin
  const locked = m.role === 'CAPTAIN' && !d.isAdmin;
  return `<details class="fold" data-member-row="${id}"${team.memberOpen === m.playerId ? ' open' : ''}><summary><span class="person-row">${teamFace(m.playerId)}<span class="person-name">${esc(m.name)}<small>${memberRole(m)}${m.rank ? ' · Rangliste ' + m.rank : ''}</small></span></span></summary>
      ${choice('Spielt als', 'category', m.category, [['M', 'Herr'], ['W', 'Dame']])}
      ${locked ? '' : choice('Rolle', 'role', m.role, ['PLAYER', 'RESERVE', ...(d.isAdmin ? ['CAPTAIN'] : [])].map(r => [r, memberRole(m, r).replace('Mannschaftsführer', 'Mann\u00adschafts\u00adführer')]))}
      ${(team.teams || []).filter(t => t.active).length > 1 ? choice('Stammspieler laut Spielliste', 'regular', m.regular || '', [['YES', 'Ja'], ['NO', 'Nein']]) : ''}
      <label class="team-rank"><span>Platz in der Rangliste</span><input type="number" inputmode="numeric" min="1" max="200" step="1" data-team-rank="${id}" value="${m.rank || ''}" aria-label="Ranglistenplatz von ${esc(m.name)}"></label>
      ${d.isAdmin ? '' : '<p class="team-note">Die Mannschaftsführung ernennt ein Admin.</p>'}
      ${locked ? '' : `<button type="button" class="team-link team-danger" data-team-remove="${id}">Aus dem Kader nehmen</button>`}</details>`;
}

function squadPageHtml() {
  const d = team.data;
  const members = (d.members || []).slice().sort((a, b) => a.name.localeCompare(b.name));
  const candidates = team.candidates;
  const addForm = candidates === null
    ? '<p class="settings-note">Mitglieder werden geladen …</p>'
    : candidates.length
      ? `<label class="team-field"><span>Mitglied</span><select id="teamAddPlayer"><option value="">Mitglied wählen</option>${candidates.map(p => `<option value="${esc(p.playerId)}">${esc(p.name)}</option>`).join('')}</select></label>
          <label class="team-field"><span>Spielt als</span><select id="teamAddCat"><option value="">Bitte wählen</option><option value="M">Herr</option><option value="W">Dame</option></select></label>
          <button class="btn btn-primary btn-wide" id="teamAddBtn">Aufnehmen</button>`
      : '<p class="settings-note">Alle aktiven Mitglieder sind schon im Kader.</p>';
  const former = d.formerMembers || [];
  const men = members.filter(m => m.category === 'M');
  const women = members.filter(m => m.category === 'W');
  const rankNote = list => {
    const ranked = list.filter(m => m.rank).length;
    return `<p class="team-note">${ranked === list.length ? 'Alle haben einen Platz in der Rangliste.' : `Rangliste: ${ranked} von ${list.length} eingetragen. Die Plätze stehen in der gemeldeten Spielliste.`}</p>`;
  };
  const group = (title, list, note = '') => list.length ? `<section class="team-block"><h3 class="team-sub">${title}</h3>${note}<div class="orga-rows">${list.map(memberEditHtml).join('')}</div></section>` : '';
  return `${adminBackHtml()}
    <h3 class="team-title">Kader ${esc(d.team.name)}</h3>
    <div class="orga-rows team-more-rows"><details class="fold" id="teamAddBox"${members.length ? '' : ' open'}><summary><span class="fold-text">Mitglied aufnehmen</span></summary><div class="team-form">${addForm}</div></details></div>
    ${group('Herren', men, rankNote(men))}
    ${group('Damen', women, rankNote(women))}
    ${former.length ? `<section class="team-block"><h3 class="team-sub">Früher im Kader</h3><p class="team-note">Ihre Spiele bleiben erhalten.</p><div class="orga-rows">${former.map(m => `<div class="person-row team-former">${teamFaceOf(m)}<span class="person-name">${esc(m.name)}</span>
        <button class="btn btn-secondary" data-team-readd="${esc(m.playerId)}" data-cat="${esc(m.category)}" aria-label="${esc(m.name)} wieder aufnehmen">Wieder aufnehmen</button></div>`).join('')}</div></section>` : ''}`;
}

async function saveMember(t) {
  if (t.getAttribute('aria-pressed') === 'true') return;
  const { member: playerId, field, value } = t.dataset;
  t.closest('details').querySelectorAll('button').forEach(b => { b.disabled = true; });
  await teamSave('saveTeamMember', { teamId: team.teamId, playerId, [field]: value }, field === 'role' ? 'Rolle gespeichert.' : 'Gespeichert.');
  if (team.page === 'squad') [...document.querySelectorAll('#teamBody [data-member]')].find(b => b.dataset.member === playerId && b.dataset.field === field && b.dataset.value === value)?.focus({ preventScroll: true });
}

// --- Mannschaft anlegen oder bearbeiten ---

function teamFormHtml(d) {
  const isNew = !d;
  const s = d ? (d.settings || {}) : {};
  const t = d ? d.team : {};
  const canRename = isNew || d.isAdmin;
  const field = (id, label, value, attrs = '') => `<label class="team-field"><span>${label}</span><input id="${id}" value="${esc(value || '')}" ${attrs}></label>`;
  const history = s.nuligaHistoryUrls || [];
  return `<h3 class="team-title">${isNew ? 'Neue Mannschaft' : esc(t.name)}</h3>
    <section class="team-form team-block">
      ${isNew ? '' : '<h3 class="team-sub">Allgemein</h3>'}
      ${field('teamFormName', 'Name', t.name, `maxlength="60" ${canRename ? '' : 'disabled'} placeholder="SV Union Lohne 2"`)}
      ${canRename ? '' : '<p class="settings-note">Den Namen ändert ein Admin.</p>'}
      ${isNew ? field('teamFormLeague', 'Liga', t.league, 'maxlength="60" placeholder="Bezirksliga"') : `
      <div class="team-form-row">
        ${field('teamFormLeague', 'Liga', t.league, 'maxlength="60" placeholder="Bezirksliga"')}
        ${field('teamFormSeason', 'Saison', s.leagueSeasonId, 'maxlength="7" placeholder="2026-27"')}
      </div>
      <div class="team-form-row">
        ${field('teamFormMinMen', 'Mindestens Herren', t.minMen, 'type="number" min="0" max="8" inputmode="numeric"')}
        ${field('teamFormMinWomen', 'Mindestens Damen', t.minWomen, 'type="number" min="0" max="8" inputmode="numeric"')}
      </div>
      ${field('teamFormWhatsapp', 'WhatsApp-Gruppe', d.whatsappGroupUrl, 'type="url" placeholder="https://chat.whatsapp.com/…"')}
      <p class="settings-note">Den Link sieht nur der Kader.</p>
    </section>
    <section class="team-form team-block">
      <h3 class="team-sub">nuLiga</h3>
      ${field('teamFormNuliga', 'Link der Staffel', s.nuligaUrl, 'type="url" placeholder="https://…liga.nu/…groupPage?…"')}
      ${field('teamFormNuligaName', 'Name in nuLiga', s.nuligaTeamName, 'maxlength="60" placeholder="SV Union Lohne 1"')}
      <label class="team-field"><span>Links früherer Saisons, einer pro Zeile</span>
        <textarea id="teamFormHistory" rows="${Math.max(2, history.length + 1)}" placeholder="https://…liga.nu/…groupPage?…">${esc(history.join('\n'))}</textarea></label>
      <p class="settings-note">Frühere Saisons helfen bei der Spielstärke.</p>`}
      <button class="btn btn-primary btn-wide" id="${isNew ? 'teamCreateBtn' : 'teamSettingsSaveBtn'}">${isNew ? 'Anlegen' : 'Speichern'}</button>
    </section>
    ${!isNew && d.isAdmin ? '<div class="team-block"><button class="team-link team-danger" id="teamRetireBtn">Mannschaft stilllegen</button><p class="team-note">Nur Admins. Gelöscht wird nichts.</p></div>' : ''}`;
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
      ${(p.movedFixtures || []).map(m => `<li>${esc(m.opponent)}: in der Tabelle am ${dateHtml(m.date)}, in nuLiga am ${dateHtml(m.to)}. Die Aufstellung kommt zum nuLiga-Termin.</li>`).join('')}</ul>` : '';
  return `<section class="team-form team-import">
      <h3 class="team-sub">Übernahme aus der Spieltagsplanung</h3>
      <p class="settings-note">Liest den Saisonplan aus der Google-Tabelle und legt Kader, Spieltage, Antworten und Aufstellungen an.
        Die Tabelle wird nur gelesen. Was in der App schon steht, bleibt. Ein zweiter Lauf ändert nichts.</p>
      <label class="team-field"><span>Tab der Saison</span><input id="teamImportTab" value="${esc(team.importTab)}" maxlength="40"></label>
      <div class="action-buttons"><button class="btn btn-secondary" id="teamImportPreviewBtn">Vorschau</button></div>
      ${p ? `${p.dryRun ? '<p class="team-count">Vorschau, noch nichts gespeichert</p>' : '<p class="team-count">Übernommen</p>'}${summary}
        ${nameRows ? `<p class="team-group">Namen zuordnen</p><ul class="team-squad">${nameRows}</ul>` : ''}
        ${hints.length ? `<p class="settings-note"><strong>Importhinweise</strong><br>${esc(hints.join(' · '))}</p>` : ''}
        ${warnings.length ? `<p class="team-msg">Regelverstöße in alten Aufstellungen (werden trotzdem übernommen): ${esc(warnings.join(' · '))}</p>` : ''}
        ${p.dryRun ? `<div class="action-buttons"><button class="btn btn-primary" id="teamImportApplyBtn" ${open ? 'disabled' : ''}>Übernehmen</button></div>
          ${open ? `<p class="settings-note">Noch ${open} ${open === 1 ? 'Name' : 'Namen'} zuordnen.</p>` : ''}` : ''}` : ''}
    </section>`;
}

async function runImport(dryRun) {
  const scope = team.scope;
  if (!dryRun && (!team.importPreview?.dryRun || team.importTab !== formValue('teamImportTab'))) return showToast('Bitte zuerst die Vorschau aktualisieren.');
  team.importTab = formValue('teamImportTab') || '2026/2027';
  if (!dryRun && !(await askInPage('Jetzt übernehmen? Danach stehen Kader, Spieltage, Antworten und Aufstellungen in der App.', 'Übernehmen'))) return;
  try {
    if (team.candidates === null) await loadCandidates();
    if (scope !== team.scope || !team.data?.isAdmin) return;
    const preview = await callApi('importTeamPlanning', { teamId: team.teamId, tab: team.importTab, dryRun, names: team.importNames });
    if (scope !== team.scope) return;
    team.importPreview = preview;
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

// --- Spieltag (Detail) ---

function matchdayPageHtml(md) {
  const d = team.data;
  const plan = d.canPlan && md.status === 'PLANNED' && md.fixtures.length;
  const parts = [`<div class="team-day-back"><button class="orga-back" data-team-back>${ico('back')} Spieltage</button>
    <strong>${dateHtml(md.date,true)}<small>${esc(d.team.name)}</small></strong></div>`];
  if (plan) {
    const panel = team.panel || 'info';
    const shown = panel === 'check' ? 'edit' : panel;
    parts.push(`
      <div class="line-tabs" role="group" aria-label="Spieltag">
      ${[['info','Übersicht'],['answers','Antworten' + (team.answerDraft ? ' *' : '')],['edit','Aufstellung' + (team.draft?.dirty ? ' *' : '')]].map(([key,label]) =>
        `<button data-panel="${key}" aria-pressed="${key === shown}">${label}</button>`).join('')}</div>`);
    if (panel === 'edit') return parts.join('') + lineupEditorHtml(md);
    if (panel === 'check') return parts.join('') + lineupCheckHtml(md);
    if (panel === 'answers') return parts.join('') + availabilityHtml(md);
  }
  if (plan && dayIsPast(md)) parts.push(afterDayHtml(md));
  else {
    parts.push(matchdayCardHtml(md, false));
    if (plan) parts.push('<button class="btn btn-secondary btn-wide" data-team-jump>Zur Aufstellung</button>');
  }
  if (plan && !['PUBLISHED', 'CONFIRMED'].includes(md.lineupState)) {
    const choices = md.fixtures.filter(f => !(f.lineup || []).length);
    if (choices.length) parts.push(replayFormHtml(md, choices));
  }
  if (!plan && md.availability && md.status === 'PLANNED') parts.push(availabilityHtml(md));
  if (d.canPlan && md.status !== 'MOVED') parts.push(matchdayEditHtml(md));
  return parts.join('');
}

function replayFormHtml(md, choices) {
  return `<details class="fold" id="teamReplay"><summary>Nachholspiel planen</summary>
    <section class="team-form">
      <p class="settings-note">Nur Begegnungen ohne Aufstellung. Der alte Spielstand entfällt. Alle antworten für den neuen Termin erneut. Andere Begegnungen bleiben am bisherigen Tag.</p>
      <label class="team-field"><span>Begegnung</span><select id="teamReplayFixture">${choices.map(f =>
        `<option value="${esc(f.fixtureId)}">${esc(f.opponent)} ${esc(f.result || '')}</option>`).join('')}</select></label>
      <div class="team-form-row">
        <label class="team-field"><span>Neuer Spieltag</span><input id="teamReplayDate" type="date" min="${esc(md.date >= berlinToday() ? addDays(md.date, 1) : berlinToday())}"></label>
        <label class="team-field"><span>Spielbeginn</span><input id="teamReplayStart" type="time"></label>
      </div>
      <label class="team-field"><span>Halle</span><input id="teamReplayVenue" maxlength="80" list="teamReplayVenues" placeholder="Halle eingeben oder wählen"></label>
      <datalist id="teamReplayVenues">${(team.data.venues || []).map(v => `<option value="${esc(v.name)}"></option>`).join('')}</datalist>
      <p class="settings-note">Der manuelle Termin hat Vorrang vor nuLiga. Der freigeschaltete Kader erhält eine Nachricht, sofern aktiviert.</p>
      <button class="btn btn-primary" id="teamReplaySave" data-md="${esc(md.matchdayId)}">Nachholspiel anlegen</button>
    </section></details>`;
}

async function saveReplay(md) {
  if (team.draft?.dirty || team.saving) return showToast('Bitte zuerst die Aufstellung speichern.');
  const fixtureId = formValue('teamReplayFixture');
  const f = md.fixtures.find(x => x.fixtureId === fixtureId);
  const date = formValue('teamReplayDate');
  const start = formValue('teamReplayStart');
  const venueName = formValue('teamReplayVenue');
  if (!f || !date || !start || !venueName) return showToast('Bitte Begegnung, Datum, Uhrzeit und Halle angeben.');
  if (date < berlinToday() || date <= md.date) return showToast(ERROR_MESSAGES.INVALID_REPLAY_DATE);
  if (!(await askInPage(`${f.opponent} vom ${teamDate(md.date, true)} auf ${teamDate(date, true)}, ${start} Uhr in ${venueName} verlegen? Der bisherige Spielstand entfällt. Der Kader wird neu gefragt.`, 'Verlegen'))) return;
  document.getElementById('teamReplaySave').disabled = true;
  const r = await teamSave('rescheduleFixture', { matchdayId: md.matchdayId, version: md.version, fixtureId, date, start, venueName }, 'Nachholspiel angelegt.', true);
  if (r && team.page === 'md:' + md.matchdayId) {
    team.page = 'md:' + r.matchdayId;
    team.panel = 'info';
    team.fixtureIdx = 0;
    team.draft = null;
    await showTeamView();
    window.scrollTo(0, 0);
  }
}

// Halle, Treffpunkt und Besprechung von Hand (nur Planer).
function matchdayEditHtml(md) {
  const venues = team.data.venues || [];
  const canceled = md.status === 'CANCELED';
  const past = md.date < berlinToday();
  return `<details class="fold"${team.editOpen === md.matchdayId ? ' open' : ''}><summary>Spieltag bearbeiten</summary>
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
        <p>Änderung mit Nachricht ${teamInfo('Notify','Benachrichtigung','Wer im Kader die Nachrichten für die Mannschaft eingeschaltet hat, bekommt die Änderung aufs Handy.')}</p>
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

function plannedAnswer(md,id) {
  const pending = team.answerDraft;
  if (pending?.matchdayId===md.matchdayId && pending.changes.has(id)) return pending.changes.get(id).answer;
  return validTeamAnswer(md.availability?.find(a=>a.playerId===id)?.answer);
}

function stageAnswer(md,id,value) {
  const old=md.availability.find(a=>a.playerId===id);
  const draft=team.answerDraft || {matchdayId:md.matchdayId,version:md.version,changes:new Map()};
  if (draft.matchdayId!==md.matchdayId) return;
  if (!value || value===old?.answer) draft.changes.delete(id);
  else draft.changes.set(id,{playerId:id,answer:value,answerVersion:old?.version || 0});
  draft.error='';
  team.answerNotice=null;
  team.answerDraft=draft.changes.size ? draft : null;
}

function answerSaveBar(md) {
  const draft=team.answerDraft;
  const count=draft?.changes.size || 0;
  if (!count) return team.answerNotice?.day===md ? `<p role="status" class="team-saved">${esc(team.answerNotice.text)}</p>` : '';
  const changed=[...draft.changes.values()].find(a=>a.answerVersion!==(md.availability.find(v=>v.playerId===a.playerId)?.version || 0));
  const conflict=changed || draft.version!==md.version;
  const alert=changed ? memberName(changed.playerId)+' hat einen neuen Stand. Bitte gespeicherte Antwort prüfen.' :
    conflict ? 'Der Spieltag wurde geändert. Entwurf verwerfen und neu prüfen.' : draft.error;
  return `<div class="action-buttons team-save team-answer-save">
    <small role="status">${count} ${count===1?'Änderung':'Änderungen'} · Noch nicht gespeichert.</small>
    ${alert ? `<small role="alert" class="team-error">${esc(alert)}</small>` : ''}
    <button class="team-link" id="teamAnswerReset" ${team.saving?'disabled':''}>Verwerfen</button>
    <button class="btn btn-primary" id="teamAnswerSave" ${team.saving || conflict?'disabled':''}>${team.saving?'Speichert …':'Antworten speichern'}</button>
  </div>`;
}

async function saveAnswerDraft() {
  const draft=team.answerDraft;
  if (!draft || team.saving) return;
  const scope=team.scope;
  team.saving=true;
  renderTeam();
  try {
    const result=await callApi('setMatchAvailability',{matchdayId:draft.matchdayId,version:draft.version,answers:[...draft.changes.values()]});
    if (scope!==team.scope || team.answerDraft!==draft) return;
    const day=team.data.matchdays.find(m=>m.matchdayId===draft.matchdayId);
    if (!day || !Array.isArray(result.answers) || result.answers.length!==draft.changes.size) throw new Error();
    const merged=new Map(day.availability.map(a=>[a.playerId,a]));
    for (const a of result.answers) {
      merged.set(a.playerId,{...merged.get(a.playerId),...a});
      if (a.playerId===state.currentUser.playerId) day.mine={...day.mine,...a};
    }
    day.availability=[...merged.values()];
    scope.changedLocally=true;
    team.answerDraft=null;
    team.answerNotice={day,text:result.hits?.length ? 'Gespeichert. Ausfälle in der Aufstellung prüfen.' : 'Antworten gespeichert.'};
  } catch(err) {
    if (scope!==team.scope) return;
    draft.error=err.code==='VERSION_CONFLICT' ? 'Antworten wurden zwischenzeitlich geändert.' : 'Speicherstand unklar. Bitte prüfen.';
    if (await loadTeam() && scope===team.scope && team.answerDraft===draft) {
      const current=team.data.matchdays.find(m=>m.matchdayId===draft.matchdayId);
      if (!current) return;
      for (const [id,edit] of draft.changes) {
        if (current.availability.some(a=>a.playerId===id && a.answer===edit.answer)) draft.changes.delete(id);
      }
      if (!draft.changes.size) {
        team.answerDraft=null;
        team.answerNotice={day:current,text:'Alle Antworten stimmen mit dem gespeicherten Stand überein.'};
      }
    }
  } finally {
    if (scope===team.scope) { team.saving=false; renderTeam(); }
  }
}

function teamInfo(id,label,text) {
  return `<button type="button" class="info-btn" aria-expanded="false" aria-label="Erklärung: ${esc(label)}" aria-controls="teamInfo${id}"><span aria-hidden="true">i</span></button><span class="info-text" id="teamInfo${id}" hidden>${text}</span>`;
}

function availabilityHtml(md) {
  const members = team.data.members || [];
  const answer = id => plannedAnswer(md,id);
  const trip = id => (md.availability.find(a => a.playerId === id) || {}).joinsTrip === 'YES';
  const count = cat => members.filter(m => m.category === cat && answer(m.playerId) === 'YES').length;
  const men = count('M');
  const women = count('W');
  const missing = [[team.data.team.minMen-men,'Herr','Herren'],[team.data.team.minWomen-women,'Dame','Damen']]
    .filter(([n])=>n>0).map(([n,one,many])=>n+' '+(n===1?one:many)).join(', ');
  const canEdit = team.data.canPlan && md.lineupState !== 'CONFIRMED';
  const row = m => {
    const a = answer(m.playerId);
    const saved=md.availability.find(v=>v.playerId===m.playerId);
    const edit=team.answerDraft?.changes.get(m.playerId);
    const stale=edit && edit.answerVersion!==(saved?.version || 0);
    const control = canEdit
      ? `<div class="team-choice" role="group" aria-label="Antwort von ${esc(m.name)}">
          ${Object.keys(TEAM_ANSWERS).map(v=>`<button type="button" class="team-answer${chosenAnswer(v, a)}" aria-pressed="${a===v}" aria-label="${esc(m.name)}: ${TEAM_ANSWERS[v]}" data-team-for="${esc(m.playerId)}" data-md="${esc(md.matchdayId)}" value="${v}" ${team.saving?'disabled':''}>${TEAM_ANSWERS[v]}</button>`).join('')}
        </div>`
      : a ? answerTag(a) : '<span class="team-tag">keine Antwort</span>';
    return `<li><span>${esc(m.name)}${stale ? `<small class="team-error">Gespeichert: ${TEAM_ANSWERS[saved?.answer] || 'offen'}</small>` : edit ? ' <small>geändert</small>' : ''}${trip(m.playerId) ? ' <small>kommt mit</small>' : ''}</span>${control}</li>`;
  };
  return `<section class="team-avail">
      <h3 class="team-sub">${men+women} von ${members.length} zugesagt ${canEdit ? teamInfo('Answers','Antworten','Tippe auf Ja oder Nein. Erneutes Tippen nimmt eine Änderung zurück. Erst „Antworten speichern“ überträgt die Auswahl für den ganzen Spieltag.') : ''}</h3>
      <p class="team-count ${missing ? 'team-short' : ''}">${men} Herren · ${women} Damen${missing ? ' · Offen: '+missing : ''}</p>
      <p class="team-group">Herren</p><ul class="team-avail-list">${members.filter(m => m.category === 'M').map(row).join('')}</ul>
      <p class="team-group">Damen</p><ul class="team-avail-list">${members.filter(m => m.category === 'W').map(row).join('')}</ul>
      ${canEdit ? answerSaveBar(md) : ''}
    </section>`;
}

// Entwurf der aktuellen Begegnung: { "HE1:1": playerId, … }
function draftFor(md) {
  const f = md.fixtures[team.fixtureIdx];
  if (!f) return {};
  if (!team.draft || team.draft.fixtureId !== f.fixtureId) {
    const places = {};
    (f.lineup || []).forEach(l => { places[l.slot + ':' + l.position] = l.playerId; });
    team.draft = { fixtureId: f.fixtureId, version: md.version, original: { ...places }, places, dirty: false };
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
function draftProblems(md, invalid = new Set(), places = draftFor(md)) {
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
    const before = out.length;
    if (games.length > 2) out.push(`${name} hätte mehr als zwei Spiele.`);
    if (games.filter(g => g.art === 'E').length > 1) out.push(`${name} hätte zwei Einzel.`);
    if (games.filter(g => g.art === 'D').length > 1) out.push(`${name} hätte zwei Doppel.`);
    if (games.filter(g => g.art === 'X').length > 1) out.push(`${name} hätte zweimal Mixed.`);
    if (new Set(games.map(g => g.slot)).size < games.length) out.push(`${name} steht zweimal im selben Spiel.`);
    if (out.length > before) invalid.add(id);
  });
  if (menIn(places).size > MAX_MEN) out.push(`Es stehen ${menIn(places).size} Herren in der Aufstellung. Erlaubt sind ${MAX_MEN}.`);
  return out;
}

// --- Regeln der Spielordnung (NBV, Fassung ab 29.08.2026), soweit die App sie prüfen kann ---

const MAX_MEN = 6; // § 19.1
const WATCH_FROM = 2; // „Im Blick behalten“: so oft zugesagt und nicht gespielt

function menIn(places, except = '') {
  return new Set(Object.keys(places).filter(k => k !== except && places[k] &&
    team.data.slots.find(s => s.slot === k.split(':')[0]).places[Number(k.split(':')[1]) - 1] === 'M').map(k => places[k]));
}

// Warum jemand auf diesem Platz nicht zusätzlich spielen kann. Leer heißt: geht.
function placeBlock(key, id, places) {
  const slotOf = k => team.data.slots.find(s => s.slot === k.split(':')[0]);
  const def = slotOf(key);
  const other = Object.keys(places).filter(k => k !== key && places[k] === id);
  if (other.some(k => slotOf(k).art === def.art)) return 'art';
  if (other.length >= 2) return 'two';
  if (!other.length && def.places[Number(key.split(':')[1]) - 1] === 'M' && menIn(places, key).size >= MAX_MEN) return 'men';
  return '';
}

// Tauscht zwei Plätze derselben Disziplin. null, wenn beide schon im selben Spiel stehen.
function swapPlaces(key, id, places) {
  const art = k => team.data.slots.find(s => s.slot === k.split(':')[0]).art;
  const from = Object.keys(places).find(k => k !== key && places[k] === id && art(k) === art(key));
  if (!from || from.split(':')[0] === key.split(':')[0]) return null;
  return { from, places: { ...places, [key]: id, [from]: places[key] || '' } };
}

const rankOf = id => (team.data.members || []).find(m => m.playerId === id)?.rank || 0;

// Herreneinzel stehen in der Reihenfolge der gemeldeten Rangliste (§ 19.8). Herrendoppel sind frei (§ 16.3).
function singlesOrder(places) {
  const keys = ['HE1:1', 'HE2:1', 'HE3:1'].filter(k => places[k]);
  const missing = keys.map(k => places[k]).filter(id => !rankOf(id));
  const ranks = keys.map(k => rankOf(places[k])).filter(Boolean);
  const sorted = keys.map(k => places[k]).sort((a, b) => rankOf(a) - rankOf(b));
  return { missing, wrong: ranks.some((r, i) => i > 0 && r < ranks[i - 1]),
    places: missing.length ? null : { ...places, ...Object.fromEntries(keys.map((k, i) => [k, sorted[i]])) } };
}

// Festspielen (§ 19.4, 19.5, 19.10). Der Server rechnet über alle Mannschaften, die App zeigt es nur.
const eligibleOf = (md, id) => (md.eligible || []).find(x => x.playerId === id);
const notEligible = (md, id) => ['LOCKED', 'SAME_DAY', 'REGULAR_HIGHER'].includes(eligibleOf(md, id)?.code);
function eligibleText(md, id) {
  const x = eligibleOf(md, id);
  if (!x) return '';
  if (x.code === 'LOCKED') return `in ${x.team} festgespielt`;
  if (x.code === 'SAME_DAY') return `spielt an dem Tag in ${x.team}`;
  if (x.code === 'REGULAR_HIGHER') return `Stammspieler in ${x.team}`;
  if (x.code === 'UNKNOWN') return '';
  const today = md.fixtures.filter((f, i) => (i === team.fixtureIdx && team.draft ? Object.values(team.draft.places) : (f.lineup || []).map(l => l.playerId)).includes(id)).length;
  return x.count + Math.max(today, 1) >= 3 ? `spielt sich an diesem Spieltag in ${x.team} fest` : '';
}
function eligibleHtml(md) {
  const ids = team.data.members.map(m => m.playerId).filter(id => gamesToday(md, id));
  const lines = ids.map(id => [id, eligibleText(md, id)]).filter(x => x[1]).map(([id, text]) => `<p>${esc(memberName(id))}: ${esc(text)}</p>`);
  const unknown = ids.filter(id => eligibleOf(md, id)?.code === 'UNKNOWN');
  return (lines.length ? `<div class="team-msg"><b>Festspielen prüfen</b>${lines.join('')}</div>` : '') +
    (unknown.length ? `<p class="team-note">Festspielen ist bei ${esc(unknown.map(memberName).join(', '))} nicht geprüft. Trage unter „Kader bearbeiten“ ein, wer Stammspieler ist.</p>` : '');
}

// Was zum Antreten mit Lücken fehlt (§ 19.2): sechs Spiele, zwei davon mit Damen, dazu HD1, HE1 und HE2.
function minimumMissing(places) {
  const full = team.data.slots.filter(s => s.places.every((_, i) => places[s.slot + ':' + (i + 1)]));
  if (full.length === team.data.slots.length) return [];
  const women = full.filter(s => s.places.includes('W')).length;
  return [
    ...team.data.slots.filter(s => ['HD1', 'HE1', 'HE2'].includes(s.slot) && !full.includes(s)).map(slotLabel),
    ...(full.length < 6 ? [`6 vollständige Spiele (jetzt ${full.length})`] : []),
    ...(women < 2 ? [`2 Spiele mit Damen (jetzt ${women})`] : [])
  ];
}

const slotLabel = s => s.name.replace(/^Herren Doppel/, 'Doppel').replace(/^Damen Doppel$/, 'Damen\u00addoppel');
const gamesText = n => n === 1 ? '1 Spiel' : n + ' Spiele';
const timesText = n => ({ 2: 'zweimal', 3: 'dreimal' })[n] || n + '-mal';
const answerOf = (md, id) => (md.availability || []).find(a => a.playerId === id)?.answer || '';
const waitingText = id => `zuletzt ${timesText(practiceOf(id).waiting)} zugesagt, nicht gespielt`;
const isWaiting = id => (practiceOf(id).waiting || 0) >= WATCH_FROM;
const teamFaceOf = m => `<span aria-hidden="true">${avatarHtml({ playerId: m.playerId, name: m.name, initials: nameInitials(m.name) })}</span>`;
const teamFace = id => teamFaceOf({ playerId: id, name: memberName(id) });

// Zugesagt, aber am ganzen Spieltag noch ohne Spiel. Wer zuletzt gewartet hat, steht vorn.
function benchOf(md) {
  return (team.data.members || []).filter(m => answerOf(md, m.playerId) === 'YES' && !gamesToday(md, m.playerId))
    .sort((a, b) => isWaiting(b.playerId) - isWaiting(a.playerId) || practiceOf(a.playerId).games - practiceOf(b.playerId).games || a.name.localeCompare(b.name));
}

// Nur die aktuelle Begegnung hat einen lokalen Entwurf. Die anderen kommen vom Server.
function lineupOverview(md) {
  const answers = new Map((md.availability || []).map(a => [a.playerId, a.answer]));
  return md.fixtures.map(f => {
    const places = team.draft && team.draft.fixtureId === f.fixtureId ? team.draft.places :
      Object.fromEntries((f.lineup || []).map(l => [l.slot + ':' + l.position, l.playerId]));
    const missing = [];
    const declined = [];
    const uncertain = new Set();
    let total = 0;
    for (const slot of team.data.slots) {
      slot.places.forEach((cat, i) => {
        total++;
        const key = slot.slot + ':' + (i + 1);
        const id = places[key];
        if (answers.get(id) === 'NO') declined.push({ key, name:slot.name, cat, art:slot.art, id });
        if (!id) missing.push({ key, name: slot.name, cat, art:slot.art });
        else if (answers.get(id) !== 'YES') uncertain.add(id);
      });
    }
    const notes = [...uncertain].map(id => {
      const a = answers.get(id);
      return memberName(id) + ' (' + (a === 'NO' ? 'abgesagt' : 'keine Antwort') + ')';
    });
    const gaps = inLineupOrder([...declined,...missing]);
    const needs = ['M','W'].map(cat => {
      const places = gaps.filter(g => g.cat === cat);
      if (!places.length) return '';
      const n = Math.max(Math.ceil(places.length/2), ...['E','D','X'].map(art => places.filter(g=>g.art===art).length));
      return n + (cat === 'M' ? n === 1 ? ' Herr' : ' Herren' : n === 1 ? ' Dame' : ' Damen') + ' für ' + [...new Set(places.map(g=>g.key.split(':')[0]))].join(', ');
    }).filter(Boolean);
    return { opponent: f.opponent, places, total, filled: total - missing.length, missing, notes, declined, gaps, needs };
  });
}

function planLabel(md) {
  if (md.lineupState !== 'PUBLISHED' || !md.fixtures.every(f=>f.lineup)) return TEAM_STATE_TEXT[md.lineupState] || '';
  const count = team.data.slots.reduce((n,s)=>n+s.places.length,0);
  const no = new Set((md.availability || []).filter(a=>a.answer==='NO').map(a=>a.playerId));
  return md.fixtures.some(f => f.lineup.length < count || f.lineup.some(l => no.has(l.playerId))) ?
    'Vorläufig veröffentlicht' : 'Vollständig veröffentlicht';
}

function playedExceptions(md) {
  const no = new Set(md.availability.filter(a=>a.answer==='NO').map(a=>a.playerId));
  return md.fixtures.flatMap(f => f.lineup.filter(l=>no.has(l.playerId)).map(l=>({
    id:l.playerId, opponent:f.opponent, game:slotLabel(team.data.slots.find(s => s.slot === l.slot)),
    key:[f.fixtureId,l.slot,l.position,l.playerId].join(':')
  })));
}

function lineupReview(md) {
  return lineupOverview(md).map(x => {
    const issues = [...x.notes];
    if (x.missing.length) issues.unshift(placeCount(x.missing.length) + ' frei');
    if (singlesOrder(x.places).wrong) issues.push('Herreneinzel nicht nach Rangliste');
    return issues.length ? '\n' + x.opponent + ': ' + issues.join(', ') : '';
  }).join('');
}

function replacementOptions(md, key, places = draftFor(md)) {
  const [slot, n] = key.split(':');
  const def = team.data.slots.find(s => s.slot === slot);
  const yes = new Set((md.availability || []).filter(a => a.answer === 'YES').map(a => a.playerId));
  return team.data.members.filter(m => {
    if (m.category !== def.places[Number(n) - 1] || !yes.has(m.playerId) || notEligible(md, m.playerId)) return false;
    return !placeBlock(key, m.playerId, places);
  }).sort((a, b) => practiceOf(a.playerId).games - practiceOf(b.playerId).games);
}

// Pro Kategorie reicht als Zustand die Anzahl belegter Einzel-, Doppel- und Mixedplätze.
// Jede Person wird einmal betrachtet, mit allen zulässigen Teilmengen ihrer Disziplinen.
// Bis zu drei freie Einzel. Eine Lücke vor einem festen HE2 kann notwendig sein.
function rankedSingles(fixed,keys,ids) {
  function assign(places,free,rest) {
    if (!rest.length) return places;
    for (const key of free) {
      const next={...places,[key]:rest[0]};
      if (singlesOrder(next).wrong) continue;
      const fit=assign(next,free.filter(k=>k!==key),rest.slice(1));
      if (fit) return fit;
    }
    return null;
  }
  return assign({...fixed},keys,ids);
}

// Der lokale Rückblick kann zusätzlich alle Paaralternativen prüfen. Die App
// übergibt keinen Auswerter und erhält unverändert den Vorschlag ohne Paaranteil.
function proposeLineup(md, mode, pins = [], comparison = null) {
  const slots = team.data.slots;
  const arts = ['E', 'D', 'X'];
  const type = key => slots.find(s => s.slot === key.split(':')[0]).art;
  const current = draftFor(md);
  const out = {};
  const yes = new Set((md.availability || []).filter(a => a.answer === 'YES' && !notEligible(md, a.playerId)).map(a => a.playerId));
  const strength = (id, art) => {
    const manual = ratingOf(id, art);
    const estimate = strengthOf(id, art);
    if (manual) return manual;
    if (md.demoComparison) return ({'p-ben':5,'p-david':4,'p-emil':5,'p-orga':2,'p-demo-jonas':1,'p-anna':5,'p-demo-lena':1,'p-clara':2})[id] || 3;
    if (!estimate?.levelHigh || !estimate.levelLow) return 3;
    const spread = estimate.levelHigh - estimate.levelLow;
    return 3 + (estimate.level - 3) / (1 + spread / 2);
  };
  const free = [];
  for (const s of slots) for (const [i, cat] of s.places.entries()) {
    const key = s.slot + ':' + (i + 1);
    const id = current[key];
    if (id && pins.includes(s.slot)) {
      const used = Object.keys(out).filter(k => out[k] === id);
      if (!yes.has(id) || !team.data.members.some(m => m.playerId === id && m.category === cat) ||
          used.length >= 2 || used.some(k => type(k) === s.art)) return null;
      out[key] = id;
    } else free.push({ key, cat, art: s.art });
  }
  if (menIn(out).size>MAX_MEN || singlesOrder(out).wrong) return null;
  const fixedRanks=['HE1:1','HE2:1','HE3:1'].map(k=>rankOf(out[k])).filter(Boolean);
  const position=id=>rankOf(id) ? fixedRanks.filter(r=>r<rankOf(id)).length : -1;
  let combinations = [{places:out, score:0}];
  for (const cat of ['M', 'W']) {
    const keys = arts.map(a => free.filter(p => p.art === a && p.cat === cat).map(p => p.key));
    // Complete a partially fixed double before starting another pair.
    keys[1].sort((a,b) => {
      const pinned = k => Object.keys(out).some(o=>o.split(':')[0]===k.split(':')[0]);
      return Number(pinned(b))-Number(pinned(a));
    });
    const pinned = new Set(Object.keys(out).filter(k => slots.find(s => s.slot === k.split(':')[0]).places[Number(k.split(':')[1]) - 1] === cat).map(k => out[k]));
    let states = new Map([['0,0,0,' + pinned.size, { score: 0, ids: [[], [], []], count: 0, people: pinned.size }]]);
    for (const { playerId: id, category } of team.data.members) {
      if (cat !== category || !yes.has(id)) continue;
      const used = Object.keys(out).filter(k => out[k] === id).map(type);
      const today = used.length + md.fixtures.filter((_, i) => i !== team.fixtureIdx)
        .reduce((n,f) => n + (f.lineup || []).filter(l => l.playerId === id).length, 0);
      const levels = arts.map(a => strength(id, a));
      const season = practiceOf(id).games;
      const next = new Map(states);
      for (let mask = 1; mask <= 6; mask++) {
        const take = arts.map((_,i) => Boolean(mask & (1 << i)));
        const n = take.filter(Boolean).length;
        if (n + used.length > 2 || take.some((v,i) => v && used.includes(arts[i]))) continue;
        const sport = levels.reduce((v,l,i) => v + (take[i] ? l : 0), 0);
        const fair = (today ? 0 : 6) - n * (Math.min(20,season) / 4 + today) - (n === 2 ? 1 : 0);
        const score = mode === 'sport' ? sport + fair * .0001 : mode === 'fair' ? fair + sport * .001 : sport * 2 + fair;
        for (const prev of states.values()) {
          if (take.some((v,i) => v && prev.ids[i].length >= keys[i].length)) continue;
          const people = prev.people + (pinned.has(id) ? 0 : 1);
          if (cat === 'M' && people > MAX_MEN) continue;
          const ids = prev.ids.map((list,i) => take[i] ? [...list,id] : list);
          // Gruppen vor bzw. nach festen Einzeln dürfen einander nicht verdrängen.
          const rankKey=cat==='M' && fixedRanks.length ? ':'+ids[0].map(position).sort().join('/') : '';
          const key = ids.map(list => list.length).join(',') + ',' + people + rankKey + (comparison ? JSON.stringify(ids.slice(1)) : '');
          if (comparison && next.size>comparison.limit) return null;
          if (!next.has(key) || next.get(key).score < prev.score + score)
            next.set(key, { ids, score: prev.score + score, count: prev.count + n, people });
        }
      }
      states = next;
    }
    const choices=[];
    for (const state of states.values()) {
      const lists=state.ids.map((list,i)=>list.slice().sort((a,b)=>
        cat==='M' && !i && list.every(rankOf) ? rankOf(a)-rankOf(b) : strength(b,arts[i])-strength(a,arts[i])));
      const fixed=cat==='M' ? rankedSingles(out,keys[0],lists[0]) : {};
      if (!fixed) continue;
      lists.forEach((list,i)=>{
        if (cat==='M' && !i) return;
        list.forEach((id,j)=>{fixed[keys[i][j]]=id;});
      });
      choices.push({places:fixed,score:state.score,count:state.count});
    }
    const bestCount=choices.reduce((n,s)=>Math.max(n,s.count),0);
    const best=choices.filter(s=>s.count===bestCount);
    if (!best.length || (comparison && combinations.length*best.length>comparison.limit)) return null;
    combinations=combinations.flatMap(prev=>best.map(s=>({
      places:{...prev.places,...s.places},score:prev.score+s.score
    })));
  }
  const complete = p => slots.filter(s=>s.places.every((_,i)=>p[s.slot+':'+(i+1)])).length;
  if (comparison) return comparison.choose(combinations,complete);
  return combinations.sort((a,b)=>complete(b.places)-complete(a.places) || b.score-a.score)[0].places;
}

// --- Vorschlag: erst mit „Übernehmen“ wird er der Entwurf ---

const PROPOSAL_MODES = {
  fair: ['Gleichmäßig', 'Wer wenig gespielt hat, kommt zuerst.'],
  mix: ['Ausgewogen', 'Verbindet Spielpraxis und Spielstärke.'],
  sport: ['Sportlich', 'Richtet sich nach der Spielstärke.']
};

function proposalSwap(md,p,swap,pins) {
  if (!p || !swap) return {places:p,errors:[]};
  const [a,b]=swap;
  const slot=k=>team.data.slots.find(s=>s.slot===k.split(':')[0]);
  const category=k=>slot(k)?.places[Number(k.split(':')[1])-1];
  if (!p[a] || !p[b] || p[a]===p[b]) return {places:p,errors:['Wähle zwei verschiedene Personen.']};
  if (pins.includes(slot(a).slot) || pins.includes(slot(b).slot)) return {places:p,errors:['Ein Spiel ist festgehalten.']};
  if (category(a)!==category(b)) return {places:p,errors:['Die Plätze gehören zu verschiedenen Kategorien.']};
  const places={...p,[a]:p[b],[b]:p[a]};
  const errors=draftProblems(md,new Set(),places);
  if (singlesOrder(places).wrong) errors.push('Die Herreneinzel widersprechen der Rangliste.');
  return {places,errors};
}

function proposalMeasures(md,p) {
  const yes=(md.availability||[]).filter(a=>a.answer==='YES').map(a=>a.playerId);
  const used=[...new Set(Object.values(p).filter(Boolean))], unused=yes.filter(id=>!used.includes(id));
  const levels=[], pairs=[];
  let slots=0, uncertain=0;
  for (const s of team.data.slots) {
    const ids=s.places.map((_,i)=>p[s.slot+':'+(i+1)]).filter(Boolean);
    slots+=ids.length;
    for (const id of ids) {
      const l=levelOf(id,s.art);
      if (l.value) levels.push(l.value);
      if (!l.own && statQuality(id,s.art)<4) uncertain++;
    }
    if (ids.length===2) pairs.push(pairSport(ids,s.art).delta);
  }
  const known=pairs.filter(Number.isFinite);
  const mean=l=>l.reduce((a,b)=>a+b,0)/l.length;
  const names=ids=>esc(ids.map(memberName).join(', ')||'niemand');
  return `<div class="team-measure">
    <strong>${used.length} von ${yes.length} Zusagen eingesetzt</strong>${statMeter(used.length,yes.length||1)}
    <small>Spielpraxis vor dem Spieltag · ${used.length?mean(used.map(id=>practiceOf(id).games)).toFixed(1).replace('.',','):'–'} Spiele im Schnitt</small>
    <p>Stärke · ${levels.length?mean(levels).toFixed(1).replace('.',',')+' / 5':'offen'} (${levels.length}/${slots} Plätze bekannt, ${uncertain} mit mindestens drei möglichen Stufen oder offen)</p>
    ${levels.length?statMeter(mean(levels),5):''}
    ${team.data.pairGames && !team.data.pairsUnavailable ? `<p>Paarharmonie · ${known.length?statDelta(mean(known))+' Prozentpunkte':'offen'} (${known.length}/${pairs.length} Paare)</p>` : ''}
    <small>Dabei · ${names(used)}<br>Ohne Einsatz · ${names(unused)}</small></div>`;
}

function proposalCompare(md,variants,trial) {
  const d=team.draft, base=variants[d.mode];
  const options=Object.keys(base).filter(k=>!d.pins?.includes(k.split(':')[0]))
    .map(k=>[k,k.split(':')[0]+' · '+memberName(base[k])]);
  const swap=d.swap || [];
  const order=singlesOrder(trial.places);
  return `<details class="fold team-variants" ${d.swap?'open':''}><summary>Varianten vergleichen und tauschen</summary>
    <p class="team-note">Gleiche Zusagen und feste Plätze. Die Stufen sind Mittelwerte je Platz. Je mehr Zusagen zum Einsatz kommen, desto breiter die Verteilung. Paarwerte sind nur ein Hinweis.</p>
    ${pairStateHtml()}
    ${Object.entries(variants).map(([key,p])=>`<h4 class="team-sub">${PROPOSAL_MODES[key][0]}</h4>${p?proposalMeasures(md,p):'Kein gültiger Vorschlag'}`).join('')}
    ${options.length>=2?`<div class="team-filters">${[0,1].map(i=>statSelect(i?'Mit':'Tauschen','swap'+i,swap[i]||'',[['','Platz wählen'],...options])).join('')}</div>
    <button class="btn btn-secondary" data-trial="swap">Tausch prüfen</button>`:''}
    ${d.swap?`<div role="status">${trial.errors.length?`<p class="team-error">${esc(trial.errors.join(' '))}</p>`:
      `<h4 class="team-sub">Nach dem Tausch</h4>${proposalMeasures(md,trial.places)}${swap.map(k=>`<p>${esc(k.split(':')[0])} · ${esc(memberName(base[k]))} → ${esc(memberName(trial.places[k]))}</p>`).join('')}`}
      <button class="btn btn-secondary" data-trial="cancel">Tausch verwerfen</button></div>`:''}
    <p class="team-note">Übernehmen ändert nur den Entwurf.</p></details>
    ${order.missing.length?'<p class="team-note">Rangliste unvollständig. Bitte Herreneinzel prüfen.</p>':''}`;
}

function proposalHtml(md) {
  const d = team.draft;
  const pins = d.pins || [];
  const f = md.fixtures[team.fixtureIdx];
  const variants=Object.fromEntries(Object.keys(PROPOSAL_MODES).map(mode=>[mode,proposeLineup(md,mode,pins)]));
  const trial=proposalSwap(md,variants[d.mode],d.swap,pins);
  const proposed=trial.errors.length?variants[d.mode]:trial.places;
  const names = ids => ids.map(memberName).join(', ');
  const pinRows = inLineupOrder(team.data.slots).filter(s => s.places.some((_, i) => d.places[s.slot + ':' + (i + 1)])).map(s =>
    `<label><input type="checkbox" data-pin="${s.slot}" ${pins.includes(s.slot) ? 'checked' : ''}> <span>${esc(slotLabel(s))}<small>${esc(names(s.places.map((_, i) => d.places[s.slot + ':' + (i + 1)]).filter(Boolean)))}</small></span></label>`).join('');
  let body = '<p class="team-msg team-error" role="alert">So geht es nicht auf. Festgehaltene Plätze brauchen eine Zusage und müssen den Regeln entsprechen.</p>';
  let fresh = '';
  if (proposed) {
    const before = new Set(Object.values(d.places).filter(Boolean));
    const added = [...new Set(Object.values(proposed))].filter(id => !before.has(id));
    const out = [...before].filter(id => !Object.values(proposed).includes(id));
    const noLevel = md.demoComparison ? 0 : Object.entries(proposed).filter(([key, id]) => {
      const art = team.data.slots.find(s => s.slot === key.split(':')[0]).art;
      return !ratingOf(id, art) && !strengthOf(id, art);
    }).length;
    const same = Object.keys(PROPOSAL_MODES).filter(mode => mode !== d.mode).filter(mode => {
      const p = variants[mode];
      return p && Object.keys(p).length===Object.keys(proposed).length && Object.keys(proposed).every(k => p[k] === proposed[k]);
    });
    const board = inLineupOrder(team.data.slots).map(s => `<div class="team-slot"><span class="team-slot-name">${esc(slotLabel(s))}</span><span class="team-slot-places">${s.places.map((cat, i) => {
      const key = s.slot + ':' + (i + 1);
      const id = proposed[key];
      return id ? `<span class="team-place">${teamFace(id)}<span>${esc(memberName(id))}${d.places[key] === id ? '' : '<small class="team-new">neu</small>'}</span></span>`
        : `<span class="team-place"><span>${cat === 'M' ? 'Herr' : 'Dame'} fehlt</span></span>`;
    }).join('')}</span></div>`).join('');
    body = `<div class="team-board">${board}</div>
      ${same.length ? `<p class="team-note">${same.length === 2 ? 'Alle drei Arten ergeben dieselbe Aufstellung.' : 'Dieselbe Aufstellung wie „' + PROPOSAL_MODES[same[0]][0] + '“.'}</p>` : ''}
      ${noLevel ? `<p class="team-note">Für ${noLevel === 1 ? 'einen Platz' : noLevel + ' Plätze'} fehlt die Spielstärke, dort gilt die Mitte.</p>` : ''}`;
    fresh = (added.length ? `<strong>Neu dabei:</strong> ${esc(names(added))}` : 'Niemand kommt neu dazu.') + (out.length ? ` · <strong>Nicht mehr dabei:</strong> ${esc(names(out))}` : '');
  }
  return `<section class="team-editor">
      <h3 class="team-sub" id="teamLineup" tabindex="-1">Vorschlag für ${esc(f.start)} ${esc(f.opponent)}</h3>
      <div class="segmented team-modes" role="group" aria-label="Verteilung">${Object.entries(PROPOSAL_MODES).map(([key, [label]]) =>
        `<button aria-pressed="${d.mode === key}" data-mode-team="${key}">${label}</button>`).join('')}</div>
      <p class="team-note">${PROPOSAL_MODES[d.mode][1]} ${teamInfo('Modes', 'Vorschläge', 'Der Vorschlag nimmt nur Zusagen. Er achtet auf andere Einsätze am selben Tag, auf höchstens 6 Herren und, wenn eingetragen, auf die Rangliste im Herreneinzel. Deine eigenen Stufen gehen vor, sonst gilt die nuLiga-Schätzung.')}</p>
      ${proposed?proposalCompare(md,variants,trial):''}
      ${body}
      ${pinRows ? `<details class="fold team-suggest" ${pins.length ? 'open' : ''}><summary>Spiele festhalten</summary><p class="team-note">Was du ankreuzt, bleibt im Vorschlag stehen.</p>${pinRows}</details>` : ''}
      <div class="action-buttons team-save">
        <small role="status">${fresh}</small>
        <button class="btn btn-secondary" id="teamCloseProposal">Zurück</button>
        <button class="btn btn-primary" id="teamApplyProposal" ${proposed && !trial.errors.length && Object.keys(proposed).length ? '' : 'disabled'}>Übernehmen</button>
      </div>
    </section>`;
}

// --- Einen Platz besetzen ---

// Bilanz zweier Personen. Leer, solange die Paarungen nicht geladen sind.
function pairNote(id, partner, art) {
  const wish = (team.data.partnerGroups || []).find(g => g.ids.includes(id) && g.ids.includes(partner));
  const label = wish && wish.label !== 'Neutral' ? wish.label.toLowerCase() : '';
  if (!team.data.pairGames) return label;
  const games = team.data.pairGames.filter(g => g.art === art && g.ids.includes(id) && g.ids.includes(partner));
  const record = games.length ? `mit ${memberName(partner)} ${games.filter(g => g.win).length} von ${games.length} gewonnen` : `noch nie mit ${memberName(partner)}`;
  return record + (label ? ' · ' + label : '');
}

function pickGroups(md, key, places = draftFor(md)) {
  const [slot, n] = key.split(':');
  const def = team.data.slots.find(s => s.slot === slot);
  const groups = { watch: [], can: [], swap: [], open: [], full: [], no: [] };
  team.data.members.filter(m => m.category === def.places[Number(n) - 1] && places[key] !== m.playerId).forEach(m => {
    const id = m.playerId;
    const answer = answerOf(md, id);
    const block = placeBlock(key, id, places);
    const swap = block === 'art' ? swapPlaces(key, id, places) : null;
    if (answer === 'NO') { if (!block) groups.no.push({ id }); }
    else if (answer !== 'YES') { if (!block) groups.open.push({ id }); }
    else if (!block) groups[isWaiting(id) && !gamesToday(md, id) ? 'watch' : 'can'].push({ id });
    else if (swap) groups.swap.push({ id, from: swap.from });
    else groups.full.push({ id, why: block === 'two' ? 'hat hier schon zwei Spiele' : block === 'men' ? MAX_MEN + ' Herren sind schon dabei' : 'steht schon in diesem Spiel' });
  });
  const order = (a, b) => gamesToday(md, a.id) - gamesToday(md, b.id) || practiceOf(a.id).games - practiceOf(b.id).games || memberName(a.id).localeCompare(memberName(b.id));
  Object.values(groups).forEach(g => g.sort(order));
  return groups;
}

function placePickerHtml(md, key) {
  const places = draftFor(md);
  const [slot, n] = key.split(':');
  const def = team.data.slots.find(s => s.slot === slot);
  const partner = def.places.length > 1 ? places[slot + ':' + (n === '1' ? 2 : 1)] : '';
  const current = places[key];
  const groups = pickGroups(md, key, places);
  const row = ({ id, from, why }) => {
    const today = gamesToday(md, id);
    const season = practiceOf(id).games;
    const own = ratingOf(id, def.art);
    const guess = strengthOf(id, def.art);
    const level = own ? String(own) : guess ? '~' + guess.level : '';
    const fromSlot = from && team.data.slots.find(s => s.slot === from.split(':')[0]);
    const notes = [
      why || '',
      fromSlot ? `spielt ${slotLabel(fromSlot)}, ` + (current ? `${memberName(current)} rückt dorthin` : 'der Platz wird dort frei') : '',
      eligibleText(md, id),
      !why && isWaiting(id) ? waitingText(id) : '',
      `${season ? gamesText(season) : 'noch kein Spiel'} in dieser Saison`,
      today && !why ? `am Spieltag schon ${gamesText(today)}` : '',
      partner && partner !== id && !why ? pairNote(id, partner, def.art) : ''
    ].filter(Boolean);
    const inner = `${teamFace(id)}<span class="person-name">${esc(memberName(id))}<small>${notes.map(esc).join('<br>')}</small></span>${level ? `<span class="team-level"><b>${level}</b><small>${TEAM_ART[def.art]}</small></span>` : ''}`;
    return why ? `<div class="team-pick-row is-off">${inner}</div>` : `<button type="button" class="team-pick-row" data-pick="${esc(id)}">${inner}</button>`;
  };
  const titles = { watch: 'Im Blick behalten', can: groups.watch.length ? 'Kann auch' : 'Kann spielen', swap: 'Tauschen möglich', open: 'Noch keine Antwort', full: 'Geht gerade nicht', no: 'Hat abgesagt' };
  const list = Object.keys(titles).filter(k => groups[k].length).map(k => `<h4 class="team-group">${titles[k]}</h4>${groups[k].map(row).join('')}`).join('');
  const f = md.fixtures[team.fixtureIdx];
  return `<h3 class="team-sub" id="teamPickTitle" tabindex="-1" autofocus>${esc(slotLabel(def))}</h3>
    <p class="team-note">${partner ? 'Partner für ' + esc(memberName(partner)) + ' · ' : ''}${dateHtml(md.date)} ${esc(f.start)} ${esc(f.opponent)}</p>
    ${list || '<p class="team-note">Gerade passt niemand auf diesen Platz.</p>'}
    <p class="team-note">${list.includes('team-level') ? 'Zahlen rechts sind die Spielstärke von 1 bis 5, mit ~ aus nuLiga geschätzt. ' : ''}Nur Hinweise, du entscheidest.</p>
    <div class="ask-actions">${current ? '<button type="button" class="btn btn-secondary" data-pick="">Platz leeren</button>' : ''}<button type="button" class="btn btn-secondary" data-close>Schließen</button></div>`;
}

// Von „Noch ohne Spiel“ aus: Welche freien Plätze passen zu dieser Person?
function playerPickerHtml(md, id) {
  const places = draftFor(md);
  const member = team.data.members.find(m => m.playerId === id);
  const free = inLineupOrder(team.data.slots).flatMap(s => s.places.map((cat, i) => ({ s, cat, key: s.slot + ':' + (i + 1) })))
    .filter((x, i, list) => x.cat === member.category && !places[x.key] && !placeBlock(x.key, id, places) && list.findIndex(y => y.s === x.s && y.cat === x.cat && !places[y.key]) === i);
  const season = practiceOf(id).games;
  return `<h3 class="team-sub" id="teamPickTitle" tabindex="-1" autofocus>${esc(member.name)} einsetzen</h3>
    <p class="team-note">${isWaiting(id) ? esc(waitingText(id)) + '<br>' : ''}${season ? gamesText(season) : 'noch kein Spiel'} in dieser Saison</p>
    ${free.map(({ s, key }) => {
      const partner = s.places.map((_, i) => places[s.slot + ':' + (i + 1)]).find(Boolean);
      return `<button type="button" class="team-pick-row" data-pick="${key}"><span class="person-name">${esc(slotLabel(s))}<small>${partner ? 'mit ' + esc(memberName(partner)) : 'noch frei'}</small></span></button>`;
    }).join('') || '<p class="team-note">Bei diesem Gegner ist kein passender Platz frei. Tippe in der Aufstellung auf einen besetzten Platz, um zu tauschen.</p>'}
    <div class="ask-actions"><button type="button" class="btn btn-secondary" data-close>Schließen</button></div>`;
}

function teamSheet(html, pick) {
  const box = document.createElement('dialog');
  box.className = 'settings-dialog team-pick';
  box.setAttribute('aria-labelledby', 'teamPickTitle');
  box.innerHTML = `<div>${html}</div>`;
  box.addEventListener('click', event => {
    const chosen = event.target.closest('[data-pick]');
    if (!chosen && event.target !== box && !event.target.closest('[data-close]')) return;
    box.close();
    if (chosen) pick(chosen.dataset.pick);
  });
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
  return box;
}

// Der Spieltag kann inzwischen neu geladen sein. Geschrieben wird nur in den Entwurf, für den die Auswahl offen war.
function draftDay(md, fixtureId) {
  const day = team.data?.matchdays.find(m => m.matchdayId === md.matchdayId);
  return day && !team.saving && team.draft?.fixtureId === fixtureId ? day : null;
}

function openPlacePicker(md, key) {
  draftFor(md);
  const fixtureId = team.draft.fixtureId;
  const box = teamSheet(placePickerHtml(md, key), id => {
    const day = draftDay(md, fixtureId);
    if (!day) return showToast('Die Aufstellung hat sich geändert. Bitte noch einmal wählen.');
    const places = draftFor(day);
    const swap = id && placeBlock(key, id, places) === 'art' ? swapPlaces(key, id, places) : null;
    setPlaces(day, swap ? swap.places : { ...places, [key]: id }, key);
  });
  const def = team.data.slots.find(s => s.slot === key.split(':')[0]);
  if (def.places.length > 1 && !team.data.pairGames) loadPickPairs().then(ok => {
    if (!ok || !box.isConnected || !draftDay(md, fixtureId)) return;
    const top = box.scrollTop;
    const at = document.activeElement?.dataset.pick;
    box.firstElementChild.innerHTML = placePickerHtml(md, key);
    box.scrollTop = top;
    if (at !== undefined) [...box.querySelectorAll('[data-pick]')].find(b => b.dataset.pick === at)?.focus({ preventScroll: true });
  });
}

function openPlayerPicker(md, id) {
  draftFor(md);
  const fixtureId = team.draft.fixtureId;
  teamSheet(playerPickerHtml(md, id), key => {
    const day = draftDay(md, fixtureId);
    if (!day) return showToast('Die Aufstellung hat sich geändert. Bitte noch einmal wählen.');
    setPlaces(day, { ...draftFor(day), [key]: id }, key);
  });
}

// Die Bilanz der Paare kommt nach. Ohne sie bleibt die Auswahl benutzbar.
async function loadPickPairs() {
  const d = team.data, scope = team.scope, stamp = scope.snapshot;
  try {
    const result = teamCurrent(scope, stamp) ? await warmTeamPart(scope, stamp, { view: 'pairs' })
      : await callApi('getTeamOverview', { teamId: team.teamId, view: 'pairs', compact: true });
    if (!result || result.pairsUnavailable || team.scope !== scope || team.data !== d || (result.strengthComputedAt || '') !== (d.strengthComputedAt || '')) return false;
    d.pairGames = result.pairGames;
    d.timeline = result.timeline || [];
    return true;
  } catch (_) { return false; }
}

function setPlaces(md, places, focusKey) {
  draftFor(md);
  team.draft = { ...team.draft, places, dirty: true };
  renderTeam();
  document.querySelector(`[data-team-place="${focusKey}"]`)?.focus({ preventScroll: true });
}

// --- Aufstellung wie auf dem Spielbogen ---

function outagesHtml(md, declined, places) {
  return inLineupOrder(declined).map((x, i) => {
    const slot = team.data.slots.find(s => s.slot === x.key.split(':')[0]);
    const partner = slot.places.map((_, n) => slot.slot + ':' + (n + 1)).filter(k => k !== x.key).map(k => places[k]).find(Boolean);
    const rows = replacementOptions(md, x.key, places).map(m => {
      const today = gamesToday(md, m.playerId);
      const note = [isWaiting(m.playerId) && !today ? waitingText(m.playerId) : '', today ? `am Spieltag schon ${gamesText(today)}` : 'am Spieltag noch ohne Spiel'].filter(Boolean).join(' · ');
      return `<div class="person-row">${teamFace(m.playerId)}<span class="person-name">${esc(m.name)}<small>${esc(note)}</small></span><button class="btn btn-secondary" data-replace="${x.key}" data-id="${esc(m.playerId)}" aria-label="${esc(m.name)} einsetzen, ${esc(slotLabel(slot))}">Einsetzen</button></div>`;
    }).join('');
    return `<details class="fold team-replacement" ${i ? '' : 'open'}><summary><span>${esc(memberName(x.id))} fällt aus<small>${esc(slotLabel(slot))}${partner ? ' mit ' + esc(memberName(partner)) : ''}</small></span></summary>
      ${rows || '<p class="team-note">Keine passende Zusage. Tippe auf den Platz, um auch andere zu sehen.</p>'}${requestControls(md, x.key)}</details>`;
  }).join('');
}

function singlesOrderHtml(places, index) {
  const order = singlesOrder(places);
  if (!order.wrong) return '';
  return `<div class="team-msg">Die Herreneinzel stehen nicht in der Reihenfolge der Rangliste.
    ${order.places ? `<button class="team-link" data-sort-singles="${index}">Nach Rangliste ordnen</button>` : ''}</div>`;
}

function dayIsPast(md) {
  return md.date < berlinToday() || (md.date === berlinToday() && md.fixtures.every(f => f.start && berlinToUtc(md.date, f.start).getTime() < Date.now()));
}

function lineupEditorHtml(md) {
  if (!md.fixtures.length) return '<p class="settings-note">Noch keine Begegnungen, erst den Spielplan aus nuLiga holen.</p>';
  if (team.draft?.dirty) {
    const index = md.fixtures.findIndex(f => f.fixtureId === team.draft.fixtureId);
    if (index < 0) return '<p role="alert">Diese Begegnung wurde verschoben. Dein Entwurf kann hier nicht mehr gespeichert werden.</p><button id="teamDiscard">Aktuellen Stand laden</button>';
    team.fixtureIdx = index;
  }
  if (!md.fixtures[team.fixtureIdx]) team.fixtureIdx = 0;
  const places = draftFor(md);
  const members = team.data.members || [];
  const locked = md.lineupState === 'CONFIRMED';
  const dirty = team.draft.dirty;
  const conflict = dirty && team.draft.version !== md.version;
  if (!locked && !conflict && team.draft.mode) return proposalHtml(md);

  const invalid = new Set();
  const problems = draftProblems(md, invalid);
  const placeHtml = (s, cat, i) => {
    const key = s.slot + ':' + (i + 1);
    const id = places[key] || '';
    const answer = answerOf(md, id);
    const note = !id ? '' : invalid.has(id) ? 'zu viele Spiele' : locked || answer === 'YES' ? '' : answer === 'NO' ? 'abgesagt' : 'keine Antwort';
    const spoken = `${s.name} Platz ${i + 1}: ${id ? memberName(id) + (note ? ', ' + note : '') : (cat === 'M' ? 'Herr' : 'Dame') + ' wählen'}`;
    return `<button type="button" class="team-place${id ? invalid.has(id) ? ' is-wrong' : note ? ' is-open' : '' : ' is-free'}" data-team-place="${key}" ${locked || team.saving ? 'disabled' : ''} aria-label="${esc(spoken)}">
      ${id ? `${teamFace(id)}<span>${esc(memberName(id))}${note ? `<small>${note}</small>` : ''}</span>` : locked ? 'frei' : '+ wählen'}</button>`;
  };
  const board = inLineupOrder(team.data.slots).map(s =>
    `<div class="team-slot" role="group" aria-label="${esc(s.name)}"><span class="team-slot-name">${esc(slotLabel(s))}</span><span class="team-slot-places">${s.places.map((cat, i) => placeHtml(s, cat, i)).join('')}</span></div>`).join('');

  const overview = lineupOverview(md);
  const active = overview[team.fixtureIdx];
  const open = overview.reduce((n, f) => n + f.missing.length, 0);
  const bench = locked ? [] : benchOf(md);
  const saved = md.fixtures[team.fixtureIdx].lineup || [];
  const differences = conflict ? team.data.slots.flatMap(s => s.places.map((_, i) => {
    const local = places[s.slot + ':' + (i + 1)] || '';
    const remote = saved.find(l => l.slot === s.slot && Number(l.position) === i + 1)?.playerId || '';
    const original = team.draft.original?.[s.slot + ':' + (i + 1)] || '';
    return local === remote || original === remote ? '' : '<li>' + esc(s.name) + ' · ' + (i + 1) + ' · gespeichert ' + esc(remote ? memberName(remote) : 'frei') + ' / hier ' + esc(local ? memberName(local) : 'frei') + '</li>';
  })).join('') : '';
  const empty = !overview.some(f => f.filled);
  const fixtureNote = f => f.declined.length ? f.declined.length + ' ausgefallen' : f.missing.length === f.total ? 'noch leer' : f.missing.length ? placeCount(f.missing.length) + ' frei' : 'vollständig';
  return `<section class="team-editor">
      <h3 class="team-sub" id="teamLineup" tabindex="-1">${esc(planLabel(md))} ${teamInfo('Order', 'Aufstellen', 'Tippe auf einen Platz, um jemanden zu wählen. Der Kader sieht die Aufstellung erst nach dem Veröffentlichen. Danach sind gespeicherte Änderungen sofort sichtbar.')}</h3>
      ${md.demoComparison ? '<p class="team-msg">Demospieltag mit acht Zusagen und Beispielstärken pro Person. Vergleiche die Vorschläge.</p>' : ''}
      <p class="team-note">${['M', 'W'].map(cat => { const n = members.filter(m => m.category === cat && answerOf(md, m.playerId) === 'YES').length; return n + (cat === 'M' ? n === 1 ? ' Herr' : ' Herren' : n === 1 ? ' Dame' : ' Damen'); }).join(' und ')} zugesagt</p>
      <div class="segmented team-fixtures-plan" role="group" aria-label="Begegnung">${overview.map((f, i) =>
        `<button aria-pressed="${i === team.fixtureIdx}" data-team-fixture="${i}">${esc(md.fixtures[i].start || '')} ${esc(f.opponent)}<small>${fixtureNote(f)}</small></button>`).join('')}</div>
      ${conflict ? `<div class="team-msg team-error" role="alert">Der Spieltag wurde geändert. Vergleiche beide Stände.<ul>${differences || '<li>Keine abweichende Fremdänderung an diesen Plätzen. Bitte auch den anderen Gegner und Termin prüfen.</li>'}</ul><button class="team-link" id="teamDiscard">Gespeicherten Stand laden</button><button class="team-link" id="teamRebase">Eigene Fassung zum Ersetzen vormerken</button></div>` : ''}
      ${team.draft.to ? `<div class="team-msg" role="alert">Ungespeicherte Änderungen
        <button class="team-link" id="teamSwitchSave" ${conflict || problems.length ? 'disabled' : ''}>Speichern und wechseln</button>
        <button class="team-link" id="teamStay">Bleiben</button><button class="team-link" id="teamDrop">Verwerfen und wechseln</button></div>` : ''}
      ${requestHtml(md, true)}
      ${locked ? '' : outagesHtml(md, active.declined, places)}
      ${problems.map(p => `<p class="team-msg team-error" role="alert">${esc(p)}</p>`).join('')}
      ${locked ? '' : singlesOrderHtml(places, team.fixtureIdx)}
      <div class="team-board">${board}</div>
      ${locked ? '<p class="settings-note">Gespielt und bestätigt. Die Aufstellung zählt jetzt zur Spielpraxis.</p>' : `
      <div class="action-buttons team-save">
        ${bench.length ? `<div class="team-bench" role="group" aria-label="Noch ohne Spiel"><small>Noch ohne Spiel</small><span>${bench.map(m =>
          `<button type="button" class="team-chip-person" data-bench-player="${esc(m.playerId)}" aria-label="${esc(m.name)} einsetzen${isWaiting(m.playerId) ? ', ' + esc(waitingText(m.playerId)) : ''}">${teamFace(m.playerId)}${esc(m.name)}</button>`).join('')}</span></div>` : ''}
        <small role="status">${dirty ? 'Noch nicht gespeichert' : md.lineupState === 'PUBLISHED' ? 'Für den Kader sichtbar' : empty ? 'Noch nichts eingetragen' : 'Gespeichert, nur für Planer sichtbar'}${open && !empty ? ` · <strong>${placeCount(open)} noch offen</strong>` : ''}</small>
        <button class="btn btn-secondary" data-mode-team="mix" ${conflict || team.saving ? 'disabled' : ''}>Vorschlag</button>
        ${dirty ? `<button class="btn btn-primary" id="teamSaveBtn" ${conflict || problems.length || team.saving ? 'disabled' : ''}>${team.saving ? 'Speichert …' : md.lineupState === 'PUBLISHED' ? 'Speichern und informieren' : 'Speichern'}</button>`
          : `<button class="btn btn-primary" data-panel="${md.lineupState === 'PUBLISHED' && dayIsPast(md) ? 'info' : 'check'}" ${empty || md.lineupState === 'OPEN' ? 'disabled' : ''}>${md.lineupState === 'PUBLISHED' && dayIsPast(md) ? 'Abschließen' : 'Prüfen'}</button>`}
      </div>`}
    </section>`;
}

// --- Prüfen und veröffentlichen, nach dem Spieltag bestätigen ---

function lineupCheckHtml(md) {
  if (!md.fixtures[team.fixtureIdx]) team.fixtureIdx = 0;
  draftFor(md);
  const overview = lineupOverview(md);
  const dirty = team.draft.dirty;
  const problems = draftProblems(md);
  const open = overview.reduce((n, f) => n + f.missing.length, 0);
  const total = overview.reduce((n, f) => n + f.total, 0);
  const empty = !overview.some(f => f.filled);
  const published = md.lineupState === 'PUBLISHED';
  const answers = new Map((md.availability || []).map(a => [a.playerId, a.answer]));
  const singles = overview.map(f => singlesOrder(f.places));
  const noRank = [...new Set(singles.flatMap(s => s.missing))];
  const issues = overview.map((f, i) => {
    const at = esc(md.fixtures[i].start + ' ' + f.opponent);
    const lines = !f.filled ? ['Noch leer'] : [
      f.missing.length ? `${placeCount(f.missing.length)} frei${f.needs.length ? ', es fehlen ' + esc(f.needs.join(' und ')) : ''}` : '',
      f.missing.length && minimumMissing(f.places).length ? 'Zum Antreten fehlt noch: ' + esc(minimumMissing(f.places).join(', ')) : '',
      f.notes.length ? 'Ohne feste Zusage: ' + esc(f.notes.join(', ')) : ''
    ].filter(Boolean);
    return (lines.length ? `<div class="team-msg"><b>${at}</b>${lines.map(l => `<p>${l}</p>`).join('')}</div>` : '') + singlesOrderHtml(f.places, i);
  }).join('');
  const good = [
    open || empty ? '' : `Alle ${total} Plätze besetzt`,
    overview.some(f => f.notes.length) || empty ? '' : 'Alle Aufgestellten haben zugesagt',
    problems.length || empty ? '' : 'Niemand hat zu viele Spiele',
    singles.some(s => s.wrong) || noRank.length || !overview.some(f => f.places['HE1:1']) ? '' : 'Herreneinzel nach Rangliste'
  ].filter(Boolean);
  const people = team.data.members.map(m => ({ m, n: gamesToday(md, m.playerId) })).filter(x => x.n && answers.get(x.m.playerId) === 'YES')
    .sort((a, b) => b.n - a.n || a.m.name.localeCompare(b.m.name));
  const bench = benchOf(md);
  const can = [...answers.values()].filter(a => a === 'YES').length;
  return `<section class="team-editor" id="teamCheck">
      <button class="orga-back" data-panel="edit">${ico('back')} Aufstellung</button>
      <h3 class="team-sub">Prüfen</h3>
      <p class="team-note">${published ? 'Für den Kader sichtbar' : 'Bisher nur für Planer sichtbar'}</p>
      ${problems.map(p => `<p class="team-msg team-error" role="alert">${esc(p)}</p>`).join('')}${issues}${eligibleHtml(md)}
      ${good.length ? `<ul class="team-good">${good.map(g => `<li>${g}</li>`).join('')}</ul>` : ''}
      ${noRank.length ? `<p class="team-note">Ranglistenplatz fehlt bei ${esc(noRank.map(memberName).join(', '))}. Trage ihn unter „Kader bearbeiten“ ein, dann prüft die App die Reihenfolge der Herreneinzel.</p>` : ''}
      ${people.length ? `<h4 class="team-group">${can && !bench.length ? `Alle ${can}, die können, spielen mit` : `${people.length} von ${can}, die können, spielen mit`}</h4>
      <ul class="team-people">${people.map(({ m, n }) => `<li>${teamFace(m.playerId)}<span>${esc(m.name)}</span><small>${gamesText(n)}</small></li>`).join('')}</ul>` : ''}
      ${bench.length ? `<h4 class="team-group">Noch ohne Spiel</h4>${bench.map(m => `<div class="person-row">${teamFace(m.playerId)}<span class="person-name">${esc(m.name)}${isWaiting(m.playerId) ? `<small>Im Blick behalten: ${esc(waitingText(m.playerId))}</small>` : ''}</span></div>`).join('')}` : ''}
      <div class="orga-rows team-check-games">${overview.map((f, i) => `<button class="orga-menu-item" data-show-fixture="${i}">${esc(md.fixtures[i].start)} ${esc(f.opponent)}<span>${f.filled} von ${f.total} besetzt</span></button>`).join('')}</div>
      ${published ? '' : `<div class="action-buttons team-save">
        <small role="status">${dirty ? 'Erst die Aufstellung speichern' : 'Der Kader bekommt eine Nachricht.'}${open ? ` · <strong>${placeCount(open)} noch offen</strong>` : ''}</small>
        <button class="btn btn-primary" id="teamPublishBtn" ${empty || md.lineupState === 'OPEN' || team.saving || dirty || problems.length ? 'disabled' : ''}>${open ? 'Vorläufig veröffentlichen' : 'Veröffentlichen'}</button>
      </div>`}
    </section>`;
}

// --- Aktionen ---

async function saveTeamAnswer(data, text) {
  if (team.answering) return;
  const md = team.data.matchdays.find(m => m.matchdayId === data.matchdayId);
  const old = data.playerId ? md.availability.find(a => a.playerId === data.playerId) : md.mine;
  const scope = team.scope;
  team.answering = true;
  document.querySelectorAll('[data-team-answer],[data-team-for],[data-team-trip]').forEach(el => { el.disabled = true; });
  try {
    return await teamSave('setMatchAvailability', { ...data, answerVersion: old?.version || 0 }, text);
  } finally {
    if (team.scope === scope) {
      team.answering = false;
      document.querySelectorAll('[data-team-answer],[data-team-for],[data-team-trip]').forEach(el => { el.disabled = false; });
    }
  }
}

function mergeTeamAnswer(input,result) {
  const day=team.data?.matchdays.find(m=>m.matchdayId===input.matchdayId);
  const id=input.playerId || state.currentUser.playerId;
  if (!day || result.playerId!==id || result.matchdayId!==day.matchdayId ||
      (input.answer!==undefined && result.answer!==input.answer) ||
      (input.joinsTrip!==undefined && result.joinsTrip!==(input.joinsTrip?'YES':'NO')) ||
      result.version!==input.answerVersion+1 || !['','YES','NO'].includes(result.answer) ||
      !['','YES','NO'].includes(result.joinsTrip) || team.scope.failed) return false;
  const {version,answer,joinsTrip}=result;
  const update={version,answer,joinsTrip};
  if (id===state.currentUser.playerId) day.mine=update;
  if (day.availability) {
    const rows=new Map(day.availability.map(row=>[row.playerId,row]));
    rows.set(id,{playerId:id,...update});
    day.availability=[...rows.values()];
  }
  team.scope.changedLocally=true;
  const card=document.querySelector?.('#teamBody .team-days-visible .team-card');
  if (card && !team.page && team.section==='days' && day===nextMatchday()) {
    card.outerHTML=matchdayCardHtml(day,true);
  } else renderTeam();
  return true;
}

async function teamSave(action, data, okText, requireRefresh = false) {
  const scope = team.scope;
  let result;
  try {
    result = await callApi(action, data);
    if (result.lineupHit) showToast(result.queued ? 'Absage gespeichert. Nachricht zum Versand vorgemerkt.' : 'Absage gespeichert. Bitte die Mannschaftsführung direkt kontaktieren.', 8000);
    else if (action === 'saveLineup' && data.inform) showToast(result.changed === false ? 'Unverändert.' :
      'Für den Kader gespeichert. ' + (result.queued || 0) + ' von ' + (result.recipients || 0) + ' Nachrichten vorgemerkt. Bitte Erhalt abklären.', 8000);
    else if (action === 'publishLineup') showToast(result.changed === false ? 'Bereits veröffentlicht.' : 'Veröffentlicht · ' + (result.queued || 0) + ' Nachrichten vorgemerkt.', 6000);
    else if (okText) showToast(okText);
  } catch (err) {
    showToast(err.message, 5000);
    result = null;
  }
  if (team.scope !== scope) return null;
  if (action==='computeTeamStrength' && result) {
    const {missingReports,recovered,excluded,computedAt,reportPreview,incomplete,games} = result;
    scope.reportNotice = incomplete || reportPreview ? {missingReports,recovered,excluded,computedAt,reportPreview,incomplete,games} : null;
    // Bei einer Lücke wurde nichts geschrieben. Eingestellte Zählweisen und Zuordnungen erhalten.
    if (incomplete || reportPreview) return result;
  }
  if (action==='setMatchAvailability' && result && mergeTeamAnswer(data,result)) return result;
  const refreshed = await loadTeam();
  if (requireRefresh && result && !refreshed) {
    showToast('Gespeichert, aber der aktuelle Stand fehlt. Bitte neu laden.', 6000);
    return null;
  }
  return result;
}

async function saveDraft(md) {
  const pending = team.draft;
  if (!pending || team.saving || draftProblems(md).length) return;
  const f = md.fixtures[team.fixtureIdx];
  const entries = Object.entries(team.draft.places).map(([key, playerId]) => {
    const [slot, position] = key.split(':');
    return { slot, position: Number(position), playerId };
  });
  const inform = md.lineupState === 'PUBLISHED';
  const removed = (f.lineup || []).filter(l => !pending.places[l.slot + ':' + l.position]);
  if (inform && !(await askInPage((removed.length ? 'Vorläufig speichern mit neuen Lücken bei ' + removed.map(l=>l.slot).join(', ') + '?\n' : '') +
    'Für alle sichtbar speichern und Betroffene informieren?\n' + f.opponent + lineupReview(md), 'Speichern'))) return;
  team.saving = true;
  renderTeam();
  try {
    const result = await teamSave('saveLineup', { matchdayId: md.matchdayId, version: pending.version, inform, acceptGaps:inform && removed.length > 0, fixtureId: f.fixtureId, entries }, 'Aufstellung gespeichert.', true);
    if (result && team.draft === pending) team.draft = null;
    return result;
  } finally {
    team.saving = false;
    renderTeam();
  }
}

document.addEventListener('click', async event => {
  const root = document.getElementById('tab-team');
  if (!root || !root.contains(event.target)) return;
  const t = event.target.closest('button');
  if (!t || team.saving) return;
  if (t.dataset.training) return practiceAction(t,root);
  if (t.dataset.levelReset && team.data.canPlan) return teamSave('setPlayerRating', {
    teamId:team.teamId, playerId:t.dataset.levelReset, discipline:t.dataset.art, reset:true
  }, 'Eigene Stufe entfernt.');
  if (t.hasAttribute('data-team-retry')) return loadTeam();
  if (t.dataset.teamFor) {
    const day=team.data.matchdays.find(m=>m.matchdayId===t.dataset.md);
    if (!day || !team.data.canPlan) return;
    const id=t.dataset.teamFor;
    const edit=team.answerDraft?.changes.get(id);
    const open=!!root.querySelector('#teamInfoAnswers:not([hidden])');
    stageAnswer(day,id,edit?.answer===t.value ? '' : t.value);
    renderTeam();
    if (open) toggleInfo(root.querySelector('[aria-controls="teamInfoAnswers"]'),true);
    for (const btn of root.querySelectorAll('[data-team-for]')) {
      if (btn.dataset.teamFor===id && btn.value===t.value) btn.focus({preventScroll:true});
    }
    return;
  }
  if (t.id==='teamAnswerSave') return saveAnswerDraft();
  if (t.id==='teamAnswerReset') { team.answerDraft=null; return renderTeam(); }
  if (t.dataset.panel) {
    if (team.answerDraft && t.dataset.panel!=='answers') {
      if (!(await askInPage('Ungespeicherte Antworten verwerfen?', 'Verwerfen'))) return;
      team.answerDraft=null;
    }
    team.panel = t.dataset.panel;
    renderTeam();
    if (team.panel === 'check') window.scrollTo(0, 0);
    return;
  }
  if (t.hasAttribute('data-team-jump')) {
    team.panel = 'edit';
    renderTeam();
  }
  if (t.hasAttribute('data-team-jump') || t.dataset.teamGap) {
    const target = t.dataset.teamGap ? root.querySelector(`[data-team-place="${t.dataset.teamGap}"]`) : document.getElementById('teamLineup');
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: t.dataset.teamGap ? 'center' : 'start' });
    return;
  }
  if (t.dataset.teamOpen) return openTeamPage('md:' + t.dataset.teamOpen, team.data.canPlan && t.classList.contains('team-more') ? 'edit' : 'info');
  if (t.dataset.teamLevel) return saveLevel(t);
  if (t.dataset.member) return saveMember(t);
  if (t.dataset.teamPage) {
    if (t.dataset.teamPage === 'pairs') team.pairOpen = t.dataset.pair || null;
    return openTeamPage(t.dataset.teamPage);
  }
  if (t.dataset.pairLeft && team.data.canPlan) {
    statOptions().cell=[t.dataset.pairLeft,t.dataset.pairRight];
    renderTeam();
    return document.getElementById('teamPairDetail')?.focus();
  }
  if (t.dataset.teamStats) {
    team.statsView = t.dataset.teamStats;
    renderTeam();
    document.querySelector(`#teamBody [data-team-stats="${team.statsView}"]`)?.focus({ preventScroll: true });
    return;
  }
  if (t.dataset.teamSwitch) return chooseTeam(t.dataset.teamSwitch);
  if (t.dataset.teamSection) {
    if (team.draft?.dirty && !(await askInPage('Aufstellung verwerfen?', 'Verwerfen'))) return;
    team.draft = null;
    team.section = t.dataset.teamSection;
    showTeamView();
    return;
  }
  if (t.id === 'teamAddBtn') {
    const playerId = formValue('teamAddPlayer');
    const category = formValue('teamAddCat');
    if (!playerId) return showToast('Bitte ein Mitglied wählen.');
    if (!category) return showToast('Bitte Herr oder Dame wählen.');
    await teamSave('saveTeamMember', { teamId: team.teamId, playerId, category }, 'Aufgenommen.');
    return;
  }
  if (t.dataset.teamRemove) {
    if (!(await askInPage(`${memberName(t.dataset.teamRemove)} aus dem Kader nehmen? Die Spiele bleiben in der Statistik.`, 'Aus dem Kader nehmen'))) return;
    await teamSave('saveTeamMember', { teamId: team.teamId, playerId: t.dataset.teamRemove, active: false }, 'Aus dem Kader genommen.');
    team.memberOpen = null;
    return;
  }
  if (t.dataset.teamReadd) {
    await teamSave('saveTeamMember', { teamId: team.teamId, playerId: t.dataset.teamReadd, active: true, ...(t.dataset.cat ? {} : { category: 'M' }) }, 'Wieder im Kader.');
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
  if (t.dataset.result) {
    const day = team.data.matchdays.find(m=>m.matchdayId===t.dataset.md);
    const f = day.fixtures.find(v=>v.fixtureId===t.dataset.result);
    if (!(await askInPage(f.opponent + ' · ' + f.candidate.score + ' als geprüftes Endergebnis übernehmen?', 'Übernehmen'))) return;
    t.disabled = true;
    return teamSave('approveReplayResult',{matchdayId:day.matchdayId,version:day.version,candidateId:f.candidate.id,score:f.candidate.score},'Ergebnis übernommen.');
  }
  if (t.id === 'teamCalendarBtn') return downloadTeamCalendar();
  if (t.id === 'teamReplaySave') return saveReplay(team.data.matchdays.find(m => m.matchdayId === t.dataset.md));
  if (t.id === 'teamMdSaveBtn') return saveMatchdayEdit(team.data.matchdays.find(m => m.matchdayId === t.dataset.md));
  if (t.id === 'teamMdCancelBtn') {
    const md = team.data.matchdays.find(m => m.matchdayId === t.dataset.md);
    const cancel = t.dataset.canceled !== 'true';
    if (cancel && !(await askInPage(`${md.number ? md.number + '. Spieltag' : 'Spieltag'} am ${teamDate(md.date)} absagen? Der Kader bekommt eine Nachricht. Antworten und Aufstellung bleiben erhalten.`, 'Absagen'))) return;
    team.editOpen = md.matchdayId;
    return teamSave('updateMatchday', { matchdayId: md.matchdayId, version: md.version, canceled: cancel }, cancel ? 'Abgesagt.' : 'Wieder geplant.');
  }
  if (t.id === 'teamStrengthBtn' || t.hasAttribute('data-strength')) {
    const names = t.dataset.strength === 'names';
    // Aus der Statistik: danach zur Liste der unklaren Namen unter „Verwaltung“
    const toNames = () => {
      team.section = 'admin';
      renderTeam();
      const list = document.querySelector('#teamBody [data-alias]');
      if (list) { list.focus({ preventScroll: true }); list.closest('details').scrollIntoView({ block: 'start' }); }
    };
    if (names && team.data.aliases?.some(a => !a.playerId)) return toNames();
    const label = t.querySelector('small') || t;
    const title = label.textContent;
    t.disabled = true;
    label.textContent = team.data.reportPreview ? 'Prüfe Berichte …' : 'Berechne …';
    const aliases = Object.fromEntries([...root.querySelectorAll('[data-alias]')].map(el=>[el.dataset.alias,el.value]));
    const scope = team.scope;
    const formats=[...root.querySelectorAll('[data-count-format]')].map(e=>Number(e.value)||null);
    const r = await teamSave('computeTeamStrength', { teamId: team.teamId,aliases,formats }, null);
    if (scope !== team.scope || !team.data?.canPlan) return;
    if (r?.incomplete || r?.reportPreview) {
      t.disabled = false;
      label.textContent = title;
      if (r.aliases) team.data.aliases = r.aliases;
      if ((r.aliases || team.section !== 'admin') && !team.page) {
        team.section = 'admin';
        renderTeam();
      } else if (!team.page) {
        const old = root.querySelector('#teamReportNotice');
        if (old) old.outerHTML = teamReportNoticeHtml();
        else root.querySelector('#teamStrengthBtn')?.closest('.team-block')?.insertAdjacentHTML('afterend',teamReportNoticeHtml());
      }
      const notice = root.querySelector('#teamReportNotice');
      if (notice) {
        notice.focus({preventScroll:true});
        notice.scrollIntoView({block:notice.offsetHeight>window.innerHeight/2?'start':'center'});
      } else showToast('Berechnung unvollständig. Details unter „Verwaltung“.', 6000);
      return;
    }
    if (r?.aliases) {
      team.data.aliases = r.aliases;
      if (names && team.section === 'stats' && !team.page && r.aliases.some(a => !a.playerId)) toNames();
      else renderTeam();
    }
    t.disabled = false;
    label.textContent = title;
    if (r) {
      const skipped=Object.entries(r.excluded||{}).map(([k,n])=>n+' × '+k).join(', ');
      const recovered = r.recovered ? ' Beim Nachprüfen '+howMany(Number(r.recovered),'weiteren Bericht','weitere Berichte')+' gefunden.' : '';
      const extra = r.notInSquad && r.notInSquad.length ? ` Nicht zugeordnet: ${r.notInSquad.join(', ')}` : names ? ' Alle Namen sind zugeordnet.' : '';
      showToast(`Berechnet aus ${r.games} Spielen von ${r.persons} Personen (${r.seasons} ${r.seasons === 1 ? 'Saison' : 'Saisons'}).${extra}${recovered} ${skipped}`, 7000);
    }
    return;
  }
  if (t.id === 'teamImportPreviewBtn') return runImport(true);
  if (t.id === 'teamImportApplyBtn') return runImport(false);
  if (t.id === 'teamRetireBtn') {
    if (!(await askInPage(`${team.data.team.name} stilllegen? Für Spieler verschwindet sie aus der App, gelöscht wird nichts.`, 'Stilllegen'))) return;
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
    if (t.dataset.dropout) {
      const day = team.data.matchdays.find(m => m.matchdayId === t.dataset.md);
      if (!(await askInPage('Für den ganzen Spieltag absagen? Betroffen sind ' + myGames(day).join(', ') + '.', 'Absagen'))) return;
    }
    return saveTeamAnswer({ matchdayId: t.dataset.md, answer: t.dataset.teamAnswer }, `Gespeichert: ${TEAM_ANSWERS[t.dataset.teamAnswer]}.`);
  }
  if (t.dataset.teamTrip) {
    return saveTeamAnswer({ matchdayId: t.dataset.md, joinsTrip: t.dataset.teamTrip === 'YES' }, t.dataset.teamTrip === 'YES' ? 'Du kommst mit.' : 'Gespeichert.');
  }
  const md = team.page && team.page.startsWith('md:') && team.data.matchdays.find(m => m.matchdayId === team.page.substring(3));
  if (t.dataset.order) {
    const row = t.closest('.team-order');
    if (t.dataset.order === 'up') row.previousElementSibling?.before(row);
    else row.nextElementSibling?.after(row);
    return;
  }
  if (md && t.dataset.teamPlace) return openPlacePicker(md, t.dataset.teamPlace);
  if (md && t.dataset.benchPlayer) return openPlayerPicker(md, t.dataset.benchPlayer);
  if (md && t.dataset.replace) return setPlaces(md, { ...draftFor(md), [t.dataset.replace]: t.dataset.id }, t.dataset.replace);
  if (md && t.dataset.sortSingles) {
    const i = Number(t.dataset.sortSingles);
    if (i !== team.fixtureIdx) {
      if (team.draft?.dirty) return showToast('Bitte erst die offene Aufstellung speichern.');
      team.fixtureIdx = i;
      team.draft = null;
    }
    const sorted = singlesOrder(draftFor(md)).places;
    team.panel = 'edit';
    if (sorted) setPlaces(md, sorted, 'HE1:1');
    return;
  }
  if (md && t.dataset.showFixture) {
    if (team.draft?.dirty && Number(t.dataset.showFixture) !== team.fixtureIdx) return showToast('Bitte erst die offene Aufstellung speichern.');
    if (Number(t.dataset.showFixture) !== team.fixtureIdx) team.draft = null;
    Object.assign(team, { fixtureIdx: Number(t.dataset.showFixture), panel: 'edit' });
    return renderTeam();
  }
  if (md && t.dataset.take) {
    const r = requestsFor(md).find(q => q.requestId === t.dataset.take);
    const i = md.fixtures.findIndex(f => f.fixtureId === r.fixtureId);
    if (i !== team.fixtureIdx) return root.querySelector('[data-team-fixture="' + i + '"]').click();
    if (!replacementOptions(md,r.key).some(m => m.playerId === r.playerId)) return showToast('Einsatz inzwischen nicht mehr möglich. Bitte prüfen.');
    if (team.draft.places[r.key] !== team.draft.original[r.key] && !(await askInPage('Lokale Auswahl für diesen Platz ersetzen?', 'Ersetzen'))) return;
    team.draft.places[r.key] = r.playerId;
    team.draft.dirty = true;
    return renderTeam();
  }
  if (md && t.dataset.startRequest) {
    const box = t.closest('details');
    const candidates = [...box.querySelectorAll('input:checked')].map(e => e.value);
    const minutes = Number(box.querySelector('select').value);
    if (!candidates.length) return showToast('Bitte mindestens eine Person auswählen.');
    if (!(await askInPage(candidates.map(memberName).join(' → ') + ' nacheinander anfragen? Je ' + minutes + ' Minuten ab Anfrage, spätestens bis Spielbeginn.', 'Anfragen'))) return;
    t.disabled = true;
    return teamSave('startReplacement', { matchdayId: md.matchdayId, version: md.version,
      fixtureId: team.draft.fixtureId, key: t.dataset.startRequest, candidates, minutes }, 'Ersatzsuche gestartet.');
  }
  if (t.dataset.reply || t.hasAttribute('data-stop-request')) {
    const day = team.data.matchdays.find(m => m.matchdayId === t.closest('[data-request-day]').dataset.requestDay);
    t.disabled = true;
    const requestId = t.closest('[data-request-id]').dataset.requestId;
    if (t.dataset.reply) return teamSave('answerReplacement', {requestId, answer:t.dataset.reply}, 'Antwort gespeichert.');
    if (!(await askInPage('Suche beenden und eine Zusage freigeben?', 'Beenden'))) { t.disabled = false; return; }
    return teamSave('startReplacement', {matchdayId:day.matchdayId,version:day.version,stop:requestId}, 'Suche beendet.');
  }
  if (md && t.dataset.trial && team.draft?.mode) {
    team.draft.swap=t.dataset.trial==='swap'?[0,1].map(i=>root.querySelector('[data-stat-option="swap'+i+'"]').value):null;
    return renderTeam();
  }
  if (md && t.id === 'teamCloseProposal') {
    delete team.draft.swap;
    team.draft.mode = '';
    return renderTeam();
  }
  if (md && t.dataset.modeTeam) {
    delete team.draft.swap;
    team.draft.mode = t.dataset.modeTeam;
    return renderTeam();
  }
  if (md && t.id === 'teamApplyProposal') {
    const d = team.draft;
    const {places,errors}=proposalSwap(md,proposeLineup(md,d.mode,d.pins),d.swap,d.pins||[]);
    if (errors.length) return showToast(errors.join(' '));
    delete d.swap;
    if (places && Object.keys(places).length) Object.assign(d, { dirty: true, mode: '', places });
    return renderTeam();
  }
  if (t.id === 'teamStay') {
    delete team.draft.to;
    return renderTeam();
  }
  if (t.dataset.teamFixture !== undefined || ['teamSwitchSave','teamDrop'].includes(t.id)) {
    const to = md.fixtures[Number(t.dataset.teamFixture)]?.fixtureId || team.draft.to;
    if (team.draft.fixtureId === to) return;
    if (t.dataset.teamFixture !== undefined && team.draft.dirty) {
      team.draft.to = to;
      return renderTeam();
    }
    if (t.id === 'teamSwitchSave' && !(await saveDraft(md))) return;
    const days = team.data.matchdays.find(m => m.matchdayId === md.matchdayId);
    team.fixtureIdx = days?.fixtures.findIndex(f => f.fixtureId === to) ?? 0;
    team.draft = null;
    return renderTeam();
  }
  if (md && (t.id === 'teamDiscard' || t.id === 'teamRebase')) {
    if (t.id === 'teamDiscard') team.draft = null;
    else if (await askInPage('Beim nächsten Speichern ersetzt dein Entwurf die angezeigte Fassung. Weiterbearbeiten?', 'Weiterbearbeiten')) {
      const current = Object.fromEntries(md.fixtures[team.fixtureIdx].lineup.map(l => [l.slot + ':' + l.position,l.playerId]));
      for (const key of new Set([...Object.keys(current), ...Object.keys(team.draft.original || {})])) {
        if ((team.draft.places[key] || '') === (team.draft.original?.[key] || '')) team.draft.places[key] = current[key] || '';
      }
      team.draft.original = current;
      team.draft.version = md.version;
    }
    return renderTeam();
  }
  if (t.id === 'teamSaveBtn' && md) return saveDraft(md);
  if (t.id === 'teamPublishBtn' && md) {
    if (team.saving || team.draft?.dirty || draftProblems(md).length) return;
    const count = lineupOverview(md).reduce((n,f)=>n+f.missing.length,0);
    if (!(await askInPage((count ? `Vorläufig veröffentlichen? ${placeCount(count)} ${count === 1 ? 'ist' : 'sind'} noch offen.` : 'Vollständige Aufstellung veröffentlichen?') + lineupReview(md), 'Veröffentlichen'))) return;
    return teamSave('publishLineup', { matchdayId: md.matchdayId, version: md.version, acceptGaps: lineupOverview(md).some(x => x.missing.length) }, 'Veröffentlicht.');
  }
  if (t.dataset.played) {
    const key = t.dataset.played;
    team.playedOk = team.playedOk.includes(key) ? team.playedOk.filter(k => k !== key) : [...team.playedOk, key];
    return renderTeam();
  }
  if (t.id === 'teamConfirmBtn' && md) {
    if (team.saving || team.draft?.dirty || draftProblems(md).length) return;
    if (!(await askInPage('Sind alle Begegnungen beendet und wurde so gespielt? Dann zählt es zur Spielpraxis.' + lineupReview(md), 'Bestätigen'))) return;
    const playedDespiteDecline = playedExceptions(md).map(x => x.key);
    if (playedDespiteDecline.some(key => !team.playedOk.includes(key))) return;
    return teamSave('confirmLineupPlayed', { matchdayId: md.matchdayId, version: md.version, playedDespiteDecline }, 'Bestätigt.');
  }
  if (t.id === 'teamImportBtn') {
    const r = await teamSave('importNuligaSchedule', { teamId: team.teamId }, null);
    if (r) {
      const neu = r.newOpponents && r.newOpponents.length ? ` Neue Gegner: ${r.newOpponents.join(', ')}.` : '';
      showToast(`${r.matchdaysCreated} neue, ${r.matchdaysUpdated} geänderte, ${r.matchdaysMoved} verschobene Spieltage.${neu}`, 6000);
    }
  }
});

// Ein geöffnetes Paar oder Mitglied bleibt offen, wenn die Seite neu gezeichnet wird
document.addEventListener('toggle', event => {
  const key = event.target.dataset?.pairRow;
  if (key && event.target.isConnected && (event.target.open || team.pairOpen === key)) team.pairOpen = event.target.open ? key : null;
  const id = event.target.dataset?.memberRow;
  if (id && event.target.isConnected && (event.target.open || team.memberOpen === id)) team.memberOpen = event.target.open ? id : null;
}, true);

document.addEventListener('change', event => {
  const root = document.getElementById('tab-team');
  if (!root || !root.contains(event.target)) return;
  const el = event.target;
  if (team.saving) return renderTeam();
  if (['type','session'].includes(el.dataset.trainingField)) {
    const panel=team.scope.training;
    const oldFields=[...root.querySelectorAll('[data-training-field]')].map(e=>[e.dataset.trainingField,e.value]);
    panel[el.dataset.trainingField]=el.value;
    panel.format=root.querySelector('[data-training-field="format"]').value;
    renderTeam();
    const details=root.querySelector('#teamTraining details');
    if (!details) return;
    details.open=true;
    for (const [key,value] of oldFields) {
      const field=details.querySelector('[data-training-field="'+key+'"]');
      if (field && (!field.options || [...field.options].some(o=>o.value===value))) field.value=value;
    }
    return;
  }
  if (el.dataset.statOption?.startsWith('swap')) return;
  if (el.dataset.statOption && team.data.canPlan) {
    const ui=statOptions(), key=el.dataset.statOption;
    if (['art','pair','row','sort','day'].includes(key)) ui[key]=el.value;
    if (key==='pair') ui.row='';
    ui.cell=[];
    renderTeam();
    return document.querySelector('[data-stat-option="'+key+'"]')?.focus({preventScroll:true});
  }
  if (el.dataset.compareId && team.data.canPlan) {
    const ui=statOptions(), id=el.dataset.compareId;
    ui.ids=ui.ids.filter(x=>x!==id);
    if (el.checked && ui.ids.length<4) ui.ids.push(id);
    renderTeam();
    const next=[...root.querySelectorAll('[data-compare-id]')].find(e=>e.dataset.compareId===id);
    if (next?.closest('details')) next.closest('details').open=true;
    return next?.focus({preventScroll:true});
  }
  if (el.dataset.pin) {
    delete team.draft.swap;
    team.draft.pins = [...root.querySelectorAll('[data-pin]:checked')].map(e => e.dataset.pin);
    team.draft.mode ||= 'mix';
    return renderTeam();
  }
  if (el.dataset.teamRank) {
    const typed = el.value.trim();
    // Abgelehnt: das Feld zeigt wieder den gespeicherten Platz
    const undo = () => { if (el.isConnected) el.value = team.data?.members?.find(m => m.playerId === el.dataset.teamRank)?.rank || ''; };
    if (!el.validity.valid || (typed && !/^\d+$/.test(typed))) { undo(); return showToast(ERROR_MESSAGES.INVALID_RANK); }
    teamSave('saveTeamMember', { teamId: team.teamId, playerId: el.dataset.teamRank, rank: typed ? Number(typed) : '' }, 'Ranglistenplatz gespeichert.').then(saved => { if (!saved) undo(); });
    return;
  }
  if (el.dataset.teamImportName !== undefined) {
    if (el.value) team.importNames[el.dataset.teamImportName] = el.value;
    else delete team.importNames[el.dataset.teamImportName];
    renderTeam();
    return;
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
    eligible: { 'md-2': [{ playerId: 'p-emil', code: 'NEAR', team: 'SV Union Lohne 1', count: 2 }] },
    settings: { nuligaUrl: '', nuligaTeamName: 'SV Union Lohne 1', leagueSeasonId: '2026-27' }, whatsappGroupUrl: 'https://chat.whatsapp.com/Demo',
    members: [['p-ben', 'M', 'CAPTAIN'], ['p-david', 'M'], ['p-emil', 'M'], ['p-orga', 'M'], ['p-demo-jonas', 'M'],
      ['p-anna', 'W'], ['p-clara', 'W'], ['p-demo-lena', 'W']].map(member),
    matchdays: [
      md('md-1', 1, day(-60), 'CONFIRMED', [fx('fx-1a', 'TV Musterstadt 1', false, '10:00', '5:3'), fx('fx-1b', 'SC Beispiel 2', false, '12:00', '3:5')], { host: 'TV Musterstadt' }),
      md('md-2', 2, day(10), 'OPEN', [fx('fx-2a', 'TSV Irgendwo 1', true, '10:00'), fx('fx-2b', 'SC Beispiel 2', true, '12:00')], { homeDay: true, host: 'SV Union Lohne 1', venueId: 'mv-demo-lohne', venue: { name: 'Halle Lohne', address: '' } }),
      md('md-3', 3, day(45), 'OPEN', [fx('fx-3a', 'TV Musterstadt 1', false, '10:00'), fx('fx-3b', 'TSV Irgendwo 1', false, '12:00')], { host: 'SC Beispiel' })
    ],
    availability: { 'md-1': {}, 'md-2': { 'p-ben': 'YES', 'p-david': 'YES', 'p-demo-jonas': 'YES', 'p-anna': 'YES', 'p-clara': 'NO', 'p-demo-lena': 'YES' }, 'md-3': {} },
    trips: {}, ratings: [],
    // Erfundene Reihenfolge der Spielliste
    ranks: { 'p-ben': 1, 'p-david': 2, 'p-emil': 3, 'p-orga': 4, 'p-demo-jonas': 5, 'p-clara': 1, 'p-anna': 2 }
  };
  first.members.forEach(m => { m.rank = first.ranks[m.playerId] || null; });
  const lineup = [['HE1', 1, 'p-ben'], ['HE2', 1, 'p-david'], ['HE3', 1, 'p-emil'], ['HD1', 1, 'p-ben'], ['HD1', 2, 'p-orga'],
    ['HD2', 1, 'p-david'], ['HD2', 2, 'p-demo-jonas'], ['MX', 1, 'p-emil'], ['MX', 2, 'p-anna'], ['DE', 1, 'p-clara'], ['DD', 1, 'p-anna'], ['DD', 2, 'p-demo-lena']];
  first.matchdays[0].fixtures.forEach(f => { f.lineup = lineup.map(([slot, position, playerId]) => ({ slot, position, playerId })); });
  first.members.forEach(m => { first.availability['md-1'][m.playerId] = 'YES'; });

  first.members.forEach(m => { first.availability['md-3'][m.playerId]='YES'; });
  first.matchdays[2].demoComparison = true;
  // Zwei weitere gespielte Tage: Jonas sagt zu und spielt nicht, Olaf hat keine Zeit. Hinten, damit die Reihenfolge oben bleibt.
  const short = [['HE1', 1, 'p-ben'], ['HE2', 1, 'p-david'], ['HE3', 1, 'p-emil'], ['HD1', 1, 'p-ben'], ['HD1', 2, 'p-david'],
    ['MX', 1, 'p-emil'], ['MX', 2, 'p-anna'], ['DE', 1, 'p-demo-lena'], ['DD', 1, 'p-anna'], ['DD', 2, 'p-clara']];
  [['md-1b', -45, 'SC Beispiel 2', '5:2'], ['md-1c', -30, 'TSV Irgendwo 1', '3:4']].forEach(([id, ago, opponent, result]) => {
    const fixture = fx('fx-' + id, opponent, false, '10:00', result);
    fixture.lineup = short.map(([slot, position, playerId]) => ({ slot, position, playerId }));
    first.matchdays.push(md(id, null, day(ago), 'CONFIRMED', [fixture], { host: opponent }));
    first.availability[id] = Object.fromEntries(first.members.map(m => [m.playerId, m.playerId === 'p-orga' ? 'NO' : 'YES']));
  });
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
    const p = { playerId: m.playerId, games: 0, E: 0, D: 0, X: 0, yes: 0, waiting: 0, away: false, days: {} };
    const done = t.matchdays.filter(md => md.lineupState === 'CONFIRMED').sort((a, b) => a.date.localeCompare(b.date));
    t.matchdays.forEach(md => {
      const mine = md.lineupState === 'CONFIRMED' ? md.fixtures.flatMap(f => f.lineup.filter(l => l.playerId === m.playerId)) : [];
      mine.forEach(l => { p.games++; p[TEAM_DEMO_SLOTS.find(s => s.slot === l.slot).art]++; });
      const answer = (t.availability[md.matchdayId] || {})[m.playerId];
      if (mine.length || answer) p.days[md.matchdayId] = mine.length || answer;
      if ((md.date < berlinToday() || md.lineupState === 'CONFIRMED') && answer === 'YES') p.yes++;
    });
    done.forEach(md => { p.waiting = typeof p.days[md.matchdayId] === 'number' ? 0 : p.waiting + (p.days[md.matchdayId] === 'YES' ? 1 : 0); });
    p.away = done.length > 1 && done.slice(-2).every(md => !p.days[md.matchdayId] || p.days[md.matchdayId] === 'NO');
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
      if (data.includeTeams) {
        const list=teamMockApi('listTeams',{},user);
        const selected=list.teams.find(t=>t.teamId===data.teamId) || list.teams.find(t=>t.active);
        const overview=selected ? teamMockApi(action,{...data,includeTeams:false,teamId:selected.teamId},user) : null;
        if (overview && data.compact) {
          overview.scheduleKey='demo:'+selected.teamId+':'+user.playerId+':'+selected.canPlan;
          if (data.baseKey===overview.scheduleKey && ['plan','stats'].includes(data.view)) {
            const {team,isAdmin,isMember,canPlan,slots,members,whatsappGroupUrl,matchdays,...extra}=overview;
            const selectedDay=matchdays.find(m=>m.matchdayId===data.matchdayId);
            const day=selectedDay && {matchdayId:selectedDay.matchdayId,availability:selectedDay.availability,eligible:selectedDay.eligible,
              fixtures:selectedDay.fixtures.map(({fixtureId,lineup,candidate})=>({fixtureId,lineup,candidate}))};
            return {delta:{...extra,delta:true,day,
              pushReady:members?.filter(m=>m.pushReady).map(m=>m.playerId)}};
          }
        }
        return {list,overview};
      }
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
          row.requests = (t.requests || []).filter(r => r.matchdayId === md.matchdayId && r.version === md.version &&
            ['PENDING','ACCEPTED','EXHAUSTED'].includes(r.status) && (planner || (r.playerId === user.playerId && r.status !== 'EXHAUSTED')))
            .map(r => ({requestId:r.requestId,key:r.key,fixtureId:r.fixtureId,playerId:r.playerId,status:r.status,
              mine:r.playerId === user.playerId, deadline:r.deadline}));
          row.request = row.requests[0];
          const trips = t.trips[md.matchdayId] || {};
          if (member) row.mine = { answer: answers[user.playerId] || '', joinsTrip: trips[user.playerId] || '' };
          if (inSquad) row.availability = Object.entries(answers).map(([playerId, answer]) => ({ playerId, answer, joinsTrip: trips[playerId] || '' }));
          if (planner && t.eligible) row.eligible = t.eligible[md.matchdayId];
          return row;
        })
      };
      if (inSquad) {
        out.members = active(t).map(m => ({ playerId: m.playerId, name: teamDemoName(m.playerId), category: m.category, role: m.role, ...(planner ? { rank: m.rank || null, regular: m.regular || '' } : {}) }));
        if (planner) out.practice = practice(t);
        out.whatsappGroupUrl = t.whatsappGroupUrl;
      }
      if (member) out.myPartners = (t.partnerPrefs || []).filter(r=>r.me===user.playerId).map(({partnerId,level,version})=>({partnerId,level,version}));
      if (planner) out.partnerGroups = (t.partnerPrefs || []).flatMap(r=>{
        if (!r.level || r.me>=r.partnerId || [r.me,r.partnerId].includes(user.playerId)) return [];
        const other=t.partnerPrefs.find(p=>p.me===r.partnerId && p.partnerId===r.me && p.level);
        if (!other) return [];
        const sum=r.level+other.level;
        return [{ids:[r.me,r.partnerId],label:sum>=8?'Gern zusammen':sum<=4?'Andere Paarung erwägen':'Neutral'}];
      });
      if (planner) {
        out.members.forEach(m => { m.pushReady = m.playerId !== 'p-demo-lena'; });
        out.pairGames = t.teamId === 't-demo-1' ? Array.from({length:8},(_,i) => ({
          ids:['p-ben','p-david'], art:'D', opponent:i%2 ? 'TV Musterstadt 1' : 'SC Beispiel 2',
          date:addDays(berlinToday(),-60-i*10), win:i%3 !== 0, sets:i%3 ? '21:17 21:18' : '19:21 17:21',
          band:['Stark','Mittel','Schwächer','Offen'][i%4]
        })).concat([{ids:['p-anna','p-ben'],art:'X',opponent:'TV Musterstadt 1',date:addDays(berlinToday(),-60),win:true,sets:'21:18 21:19',band:'Offen'}]) : [];
        out.pairGames.forEach((g,i) => Object.assign(g, { actual:g.win ? .55 : .47, expected:i ? .49 : null, evidence:i ? .7 : 0 }));
        out.comparisonGroups = Object.fromEntries(out.members.map(m=>[m.playerId,1]));
        out.strength = t.strength || [];
        out.timeline = out.strength.flatMap((s,i) => Array.from({length:5}, (_,j) => ({
          playerId:s.playerId, date:addDays(berlinToday(),-80+j*15), art:s.discipline, group:'Demo', current:true, model:'BT2',
          level:Math.max(1,s.level - (j<2 ? 1:0)), low:Math.max(1,s.level-2),high:Math.min(5,s.level+1),
          win:(i+j)%3!==0,sets:(i+j)%3 ? '21:17 21:18' : '19:21 17:21', format:21
        })));
        out.strengthComputedAt = t.strengthComputedAt || '';
        out.ratings = t.ratings.slice();
        out.settings = { ...t.settings };
        out.venues = teamDemo.venues.slice();
        out.formerMembers = t.members.filter(m => !m.active).map(m => ({ playerId: m.playerId, name: teamDemoName(m.playerId), category: m.category }));
      }
      if (data.view==='pairs') {
        if (!planner) throw apiError('FORBIDDEN');
        return {pairGames:out.pairGames,timeline:out.timeline,strengthComputedAt:out.strengthComputedAt};
      }
      if (data.view==='partners') return {isMember:member,members:member?out.members:[],myPartners:out.myPartners};
      if (data.view) {
        const next=out.matchdays.find(m=>m.date>=berlinToday() && !['CANCELED','MOVED'].includes(m.status));
        if (data.compact && data.view==='days' && data.withNextPlan===true && planner && next?.status==='PLANNED') {
          out.plannedDayId=next.matchdayId;
          data={...data,view:'plan',matchdayId:next.matchdayId,withStats:true};
        }
        for (const day of out.matchdays) {
          if ((data.view==='plan' && day.matchdayId===data.matchdayId) ||
              (day===next && ['PUBLISHED','CONFIRMED'].includes(day.lineupState))) continue;
          if (day!==next) delete day.availability;
          day.fixtures.forEach(f=>delete f.lineup);
        }
        delete out.pairGames;
        delete out.timeline;
        if (data.view!=='stats' && !data.withStats) {delete out.partnerGroups; delete out.myPartners;}
        if (!['plan','stats'].includes(data.view)) {
          delete out.practice; delete out.ratings; delete out.strength; delete out.strengthComputedAt;
        }
        if (data.view!=='manage') {delete out.settings; delete out.formerMembers;}
        if (data.view!=='plan') out.members?.forEach(m=>delete m.pushReady);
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
      if (data.rank !== undefined) {
        if (data.rank !== '' && !(Number.isInteger(data.rank) && data.rank >= 1 && data.rank <= 200)) throw apiError('INVALID_RANK');
        if (data.rank && active(t).some(x => x !== m && x.category === (data.category || m.category) && x.rank === data.rank)) throw apiError('RANK_TAKEN');
        m.rank = data.rank || null;
      }
      if (data.regular !== undefined) m.regular = data.regular;
      if ((data.category && data.category !== m.category && data.rank === undefined) || data.active === false) m.rank = null;
      if (data.category) m.category = data.category;
      if (!m.active && data.active !== false) m.role = 'PLAYER';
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
    case 'startReplacement': {
      const [t, md] = teamOfMd(data.matchdayId);
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      if (md.version !== data.version || md.lineupState !== 'PUBLISHED') throw apiError('VERSION_CONFLICT');
      t.requests ||= [];
      if (data.stop) {
        const r = t.requests.find(r => r.requestId === data.stop);
        if (!r) throw apiError('VERSION_CONFLICT');
        r.status = 'STOPPED';
        return { status:'STOPPED' };
      }
      const candidates = data.candidates.slice();
      t.requests.push({ ...data, requestId:'demo-' + t.requests.length, playerId:candidates.shift(), candidates, status:'PENDING',
        deadline:new Date(Date.now()+data.minutes*60000).toISOString() });
      return { status:'PENDING' };
    }
    case 'answerReplacement': {
      const r = teamDemo.teams.flatMap(t => t.requests || []).find(r => r.requestId === data.requestId);
      if (!r || r.playerId !== user.playerId || r.status !== 'PENDING') throw apiError('FORBIDDEN');
      if (data.answer === 'YES') r.status = 'ACCEPTED';
      else if (r.candidates.length) {
        r.playerId = r.candidates.shift();
        r.deadline = new Date(Date.now()+r.minutes*60000).toISOString();
      } else r.status = 'EXHAUSTED';
      return {status:r.status};
    }
    case 'setMatchAvailability': {
      const [t, md] = teamOfMd(data.matchdayId);
      if (data.answers) {
        if (!canPlan(t)) throw apiError('FORBIDDEN');
        if (md.version!==data.version) throw apiError('VERSION_CONFLICT');
        return {hits:[],answers:data.answers.map(a=>({...teamMockApi(action,{...a,matchdayId:data.matchdayId},user),version:a.answerVersion+1}))};
      }
      const playerId = data.playerId || user.playerId;
      if (playerId !== user.playerId && !canPlan(t)) throw apiError('FORBIDDEN');
      if (!active(t).some(m => m.playerId === playerId)) throw apiError('NOT_IN_SQUAD');
      if (md.lineupState === 'CONFIRMED') throw apiError('MATCHDAY_CLOSED');
      t.availability[md.matchdayId] = t.availability[md.matchdayId] || {};
      if (data.answer !== undefined && !validTeamAnswer(data.answer)) throw apiError('INVALID_ANSWER');
      if (data.answer) t.availability[md.matchdayId][playerId] = data.answer;
      if (data.joinsTrip !== undefined) (t.trips[md.matchdayId] = t.trips[md.matchdayId] || {})[playerId] = data.joinsTrip ? 'YES' : 'NO';
      return { matchdayId: md.matchdayId, playerId, answer: t.availability[md.matchdayId][playerId] || '',
        version:(data.answerVersion || 0)+1,joinsTrip:t.trips[md.matchdayId]?.[playerId] || '' };
    }
    case 'saveLineup': {
      const t = teamDemo.teams.find(x => x.matchdays.some(m => m.fixtures.some(f => f.fixtureId === data.fixtureId)));
      if (!t) throw apiError('FIXTURE_NOT_FOUND');
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      const md = t.matchdays.find(m => m.fixtures.some(f => f.fixtureId === data.fixtureId));
      if (md.version !== data.version || md.matchdayId !== data.matchdayId) throw apiError('VERSION_CONFLICT');
      if (md.status !== 'PLANNED' || md.lineupState === 'CONFIRMED') throw apiError('MATCHDAY_CLOSED');
      const f = md.fixtures.find(x => x.fixtureId === data.fixtureId);
      if (md.lineupState === 'PUBLISHED' && data.entries.some(l => t.availability[md.matchdayId]?.[l.playerId] === 'NO' && !f.lineup.some(v=>v.slot===l.slot && v.position===l.position && v.playerId===l.playerId))) throw apiError('LINEUP_DECLINED');
      for (const r of t.requests || []) {
        if (r.matchdayId !== md.matchdayId || r.version !== md.version) continue;
        if (r.fixtureId === f.fixtureId && !data.entries.some(l => l.slot+':'+l.position === r.key && t.availability[md.matchdayId][l.playerId] === 'NO')) r.status = 'FILLED';
        else r.version++;
      }
      md.version++;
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
      if (data.version !== md.version) throw apiError('VERSION_CONFLICT');
      if (!md.fixtures.some(f => f.lineup.length)) throw apiError('LINEUP_EMPTY');
      if (md.fixtures.some(f => f.lineup.some(l => t.availability[md.matchdayId]?.[l.playerId] === 'NO'))) throw apiError('LINEUP_DECLINED');
      md.version++;
      md.lineupState = 'PUBLISHED';
      return { matchdayId: md.matchdayId, lineupState: 'PUBLISHED' };
    }
    case 'confirmLineupPlayed': {
      const [t, md] = teamOfMd(data.matchdayId);
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      if (md.date > berlinToday()) throw apiError('MATCHDAY_NOT_PLAYED');
      if (data.version !== md.version) throw apiError('VERSION_CONFLICT');
      md.version++;
      md.lineupState = 'CONFIRMED';
      return { matchdayId: md.matchdayId, lineupState: 'CONFIRMED' };
    }
    case 'setPlayerRating': {
      const t = findTeam();
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      t.ratings = t.ratings.filter(r => !(r.playerId === data.playerId && r.discipline === data.discipline));
      if (!data.reset) t.ratings.push({ playerId: data.playerId, discipline: data.discipline, level: data.level, note: '', updatedAt:new Date().toISOString() });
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
      // Lena heißt in nuLiga anders, damit die Zuordnung in der Demo zu sehen ist
      t.lena = data.aliases?.lena ?? t.lena ?? '';
      t.strength = active(t).flatMap((m, i) => ['E', 'D', 'X'].map((d, j) => ({ playerId: m.playerId, discipline: d,
        level: 1 + ((i + j) % 5), share: 42 + ((i * 7 + j * 3) % 20), games: (i + j) % 4, gamesPrev: (i * 3 + j) % 7 })))
        .filter(x => x.games + x.gamesPrev > 0 && (x.playerId !== 'p-demo-lena' || t.lena === x.playerId))
        .map(x => Object.assign(x, { levelLow: Math.max(1, x.level - (x.games + x.gamesPrev < 4 ? 2 : 0)), levelHigh: Math.min(5, x.level + (x.games + x.gamesPrev < 6 ? 1 : 0)) }));
      t.strengthComputedAt = new Date().toISOString();
      return { games: 546, persons: 106, seasons: 2, values: t.strength.length, notInSquad: t.lena ? [] : ['Lena B.'],
        aliases: [{ key: 'lena', label: 'Beispiel, Lena Marie', playerId: t.lena }], computedAt: t.strengthComputedAt };
    }
    case 'savePartnerRating': {
      const t=findTeam();
      const ids=active(t).map(m=>m.playerId);
      if (!ids.includes(user.playerId) || !ids.includes(data.partnerId) || data.partnerId===user.playerId || data.playerId!==undefined) throw apiError('FORBIDDEN');
      if (!Number.isInteger(data.level) || data.level<0 || data.level>5) throw apiError('INVALID_LEVEL');
      t.partnerPrefs ||= [];
      const old=t.partnerPrefs.find(r=>r.me===user.playerId && r.partnerId===data.partnerId);
      if ((old?.version || 0)!==data.version) throw apiError('VERSION_CONFLICT');
      const value={partnerId:data.partnerId,level:data.level,version:data.version+1};
      if (old) Object.assign(old,value);
      else t.partnerPrefs.push({...value,me:user.playerId});
      return value;
    }
    case 'approveReplayResult': {
      const [t,md] = teamOfMd(data.matchdayId);
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      const f=md.fixtures.find(f=>f.candidate?.id===data.candidateId);
      if (!f || md.version!==data.version) throw apiError('VERSION_CONFLICT');
      f.result=f.candidate.score;
      delete f.candidate;
      md.version++;
      return {score:f.result};
    }
    case 'rescheduleFixture': {
      const [t, md] = teamOfMd(data.matchdayId);
      if (!canPlan(t)) throw apiError('FORBIDDEN');
      if (data.version !== md.version) throw apiError('VERSION_CONFLICT');
      const f = md.fixtures.find(x => x.fixtureId === data.fixtureId);
      if (!f) throw apiError('FIXTURE_NOT_FOUND');
      if (md.status === 'CANCELED' || ['PUBLISHED', 'CONFIRMED'].includes(md.lineupState) || f.lineup.length) throw apiError('REPLAY_LOCKED');
      if (!data.date || data.date < berlinToday() || data.date <= md.date) throw apiError('INVALID_REPLAY_DATE');
      if (t.matchdays.some(m => m.date === data.date)) throw apiError('REPLAY_COLLISION');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(data.start)) throw apiError('INVALID_TIME');
      if (!data.venueName || /^[=+@-]/.test(data.venueName)) throw apiError('INVALID_VENUE');
      let venue = teamDemo.venues.find(v => v.name === data.venueName);
      if (!venue) {
        venue = { venueId: 'mv-demo-' + Date.now(), name: data.venueName, address: '' };
        teamDemo.venues.push(venue);
      }
      const matchdayId = 'md-replay-' + f.fixtureId + '-' + data.date;
      md.fixtures = md.fixtures.filter(x => x !== f);
      if (!md.fixtures.length) t.matchdays = t.matchdays.filter(x => x !== md);
      t.matchdays.push({ ...md, matchdayId, date: data.date, status: 'PLANNED', lineupState: 'OPEN', version: 1,
        meetingDate: thursdayBefore(data.date), meetingSet: false, meetTime: '', rescheduled: true, replayFrom: md.replayFrom || md.date,
        venueId: venue.venueId, venue, fixtures: [{ ...f, start: data.start, result: '' }] });
      t.matchdays.sort((a, b) => a.date.localeCompare(b.date));
      return { matchdayId, fixtureId: f.fixtureId, date: data.date, start: data.start };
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
