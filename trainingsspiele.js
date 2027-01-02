// Trainingsspiele verwenden die Zeilen der Trainingszusage. Entwürfe und
// persönliche Ergebnisse bleiben im Arbeitsspeicher der angemeldeten Person.
globalThis.trainingGames = (() => {
  const byId=id=>document.getElementById(id);
  const dialog=byId('practiceDialog'), hint=byId('practiceHint'), bar=byId('practiceBar');
  const arts={E:'Einzel',D:'Doppel',X:'Mixed',F:'Freies Doppel'};
  const statuses={PENDING:'Bestätigung offen',CONFIRMED:'Bestätigt',WITHDRAWN:'Zurückgezogen',REJECTED:'Widerspruch',EXPIRED:'Frist abgelaufen'};
  const failures={DUPLICATE_SET:'Ein Satz ist schon im Match oder einzeln erfasst. Prüfe deinen Verlauf.',
    TRAINING_WINDOW:'Eintragen geht vom Trainingsbeginn bis 48 Stunden nach dem Ende.',
    INVALID_SCORE:'Bitte prüfe die Satzstände.', INVALID_INPUT:'Bitte prüfe Auswahl und Ergebnis.',
    VERSION_CONFLICT:'Der Stand hat sich geändert. Bitte öffne den Verlauf erneut.',
    FORBIDDEN:'Teilnahme oder Berechtigung fehlt.', MATCH_CLOSED:'Die Frist ist abgelaufen oder das Spiel bereits abgeschlossen.'};
  let me='',sessionId='',info=null,pick=[],draft=null,shown=[],busy=false,stamp=0,problem='',mode='';
  const action=(key,label,style='secondary',extra='')=>`<button type="button" class="btn btn-${style}" data-play="${key}" ${extra}>${label}</button>`;
  const buttons=html=>`<div class="practice-actions">${html}</div>`;
  const names=()=>({...info?.names,...Object.fromEntries(shown.map(p=>[p.playerId,p.name]))});
  const name=id=>id===me?'Du':names()[id] || 'Mitglied';
  const teamText=ids=>ids.map(id=>esc(name(id))).join(' + ');
  function profile(id,full=names()[id] || name(id)) {
    const person={playerId:id,name:full,initials:nameInitials(full)};
    return `<span aria-hidden="true" data-photo-of="${esc(id)}" data-photo-name="${esc(full)}">${avatarHtml(person)}</span>`;
  }
  function court(a,b) {
    const person=id=>`<span class="practice-player">${profile(id)}<span>${esc(name(id))}</span></span>`;
    const side=ids=>`<span>${ids.map(person).join('')}</span>`;
    return `<span class="practice-court">${side(a)}<span>gegen</span>${side(b)}</span>`;
  }
  const sides=g=>g.a.includes(me)?[g.a,g.b]:[g.b,g.a];
  const ownSets=g=>g.sets.map(([x,y])=>g.a.includes(me)?[x,y]:[y,x]);
  const score=g=>ownSets(g).map(s=>s.join(':')).join(' · ');
  const pending=g=>g.state==='PENDING' && g.opponent && g.eligible;
  const available=id=>info?.selection.some(p=>p.id===id);
  const ready=g=>sessionId===g.sessionId && [...g.a,...g.b].every(available);
  const typeOf=ids=>{
    if (ids.length===1) return 'E';
    const cat=id=>info.selection.find(p=>p.id===id)?.category;
    const pair=ps=>ps.map(cat).sort().join('');
    const a=pair([me,ids[0]]),b=pair(ids.slice(1));
    return a==='MW' && b==='MW'?'X':a===b && ['MM','WW'].includes(a)?'D':'F';
  };
  const clean=()=>{
    draft=null;
    mode='';
    if (dialog.open) dialog.close();
    dialog.replaceChildren();
  };
  function open(id) {
    stamp++;
    sessionId=id || '';
    info=null;
    problem='';
    busy=false;
    shown=[];
    pick=[];
    hint.hidden=bar.hidden=true;
    hint.replaceChildren();
    bar.replaceChildren();
    clean();
  }
  function inbox(count) {
    const el=byId('practiceInbox');
    el.hidden=!me || !count;
    el.textContent=count===1?'1 Trainingsspiel bestätigen':(count || 0)+' Trainingsspiele bestätigen';
    document.querySelectorAll('[data-practice-history]').forEach(b=>{
      b.textContent='Meine Trainingsspiele'+(count?' · '+count+' offen':'');
    });
  }
  function user(p) {
    const next=p?.trainingGames?p.playerId:'';
    if (next!==me) {
      const current=p && state.detailSessionId;
      open(current);
      me=next;
      if (current && me) load(current);
    }
    inbox(p?.practicePending);
    document.querySelectorAll('[data-practice-history]').forEach(el=>{el.hidden=!me;});
  }
  function display(title,body,view) {
    mode=view;
    dialog.innerHTML=`<h2 class="section-title" id="practiceTitle">${title}</h2>${body}
      <p class="settings-note" id="practiceError" role="alert"></p>`;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
  }
  const error=err=>failures[err.code] || err.message || 'Bitte versuche es erneut.';
  async function load(id) {
    if (!me || !id || id!==sessionId || busy || draft || dialog.open) return;
    const n=++stamp;
    try {
      const result=await callApi('getTrainingGames',{scope:'club',sessionId:id,op:'day'},{quiet:true});
      if (n!==stamp) return;
      info=result;
      inbox(info.pending);
      problem='';
    } catch (e) {
      if (n!==stamp) return;
      info=null;
      problem=error(e);
    }
    drawPeople();
  }
  function draw(rows) {
    if (!me || !sessionId) return;
    shown=rows;
    const own=info?.games.filter(g=>g.sessionId===sessionId) || [];
    const todo=info?.pending || 0;
    const enter=info?.canEnter && state.attendance?.sessionId===sessionId;
    const selectable=enter && info.enabled;
    const ok=id=>id!==me && selectable && available(id);
    pick=pick.filter(id=>ok(id) && shown.some(p=>p.playerId===id));
    const valid=pick.length===1 || pick.length===3;
    const kind=valid?arts[typeOf(pick)]:'Noch einen Gegner wählen';
    const summary=pick.length===1?'Du gegen '+teamText(pick):teamText([me,pick[0]])+' gegen '+teamText(pick.slice(1));
    bar.hidden=!pick.length;
    bar.innerHTML=pick.length?`<small><strong>${kind}</strong><br>${summary}</small>
      ${action('cancel','Abbrechen')}${action('score','Ergebnis','primary',valid?'':'disabled')}`:'';
    hint.hidden=!(problem || own.length || enter || todo);
    hint.innerHTML=problem?`<p class="settings-note">Trainingsspiele · ${esc(problem)}</p>${action('reload','Neu laden')}`:
      (selectable?`<p class="settings-note">${info.selection.length>1?'Für ein Spiel auf die Namen tippen. Beim Doppel zuerst deinen Partner wählen.':'Noch keine weiteren Spieler für Trainingsspiele verfügbar.'}</p>`:'')+
      buttons((enter && !info.enabled?action('join','Trainingsspiele aktivieren'):'')+
        (todo?action('history',todo+' zu bestätigen','primary'):own.length?action('history','Meine Spiele · '+own.length):'')+
        (selectable?action('reload','Aktualisieren'):''));
    if (!selectable) return;
    const list=byId('detailParticipants');
    rows.forEach((p,i)=>{
      const id=p.playerId,li=list.children[i];
      if (!li || !ok(id)) return;
      const at=pick.indexOf(id);
      const b=document.createElement('button');
      b.type='button';
      b.className='practice-pick person-row';
      b.setAttribute('aria-pressed',String(at>=0));
      b.disabled=at<0 && pick.length===3;
      b.append(...li.childNodes);
      if (at>=0) {
        const role=document.createElement('span');
        role.className='person-more';
        role.textContent=at===0 && pick.length>1?'Partner':'Gegner';
        b.append(role);
      }
      b.addEventListener('click',()=>{
        if (busy) return;
        pick=at>=0?pick.filter(x=>x!==id):pick.concat(id);
        drawPeople();
        byId('detailParticipants').children[i]?.querySelector('button')?.focus({preventScroll:true});
      });
      li.append(b);
    });
  }

  function optIn() {
    display('Trainingsspiele aktivieren',`<p>Freiwillig ab 18. Andere Teilnehmende am selben Termin sehen deine Teilnahme und können deine Spielklasse für die Paarbildung nutzen.</p>
      <p>Nur Beteiligte sehen Ergebnisse. Bestätigte Spiele fließen in einen Modellvergleich ein. Mannschaftsführer und Admins sehen für ihren Kader Vergleichswerte und Paaranalysen. Keine Punkte oder Änderung der Aufstellung.</p>
      <p>Löschfrist · ${info.retentionDays} Tage ab Training. Aussteigen kannst du jederzeit im Verlauf. Danach werden bisherige Spiele aus der Berechnung genommen.</p>
      <label>Spielklasse für Doppel und Mixed
      <select class="field" id="practiceCategory"><option value="?">Keine Angabe</option><option value="W">Damen</option><option value="M">Herren</option></select></label>
      <p class="settings-note">Eine vorhandene Kaderzuordnung hat Vorrang. Ohne Zuordnung bleibt das Spiel im Verlauf ohne Modellwertung.</p>
      ${buttons(action('close','Abbrechen')+action('yes','Teilnehmen','primary'))}`,'opt');
  }
  function gameHtml(g) {
    const [a,b]=sides(g);
    const open=g.state==='PENDING', confirmed=g.state==='CONFIRMED';
    const btn=(k,label,style)=>action(k,label,style,`data-id="${esc(g.id)}"`);
    const date=iso=>new Date(iso).toLocaleString('de-DE',{timeZone:'Europe/Berlin',dateStyle:'short',timeStyle:'short'});
    return `<article class="practice-game"><strong>${arts[g.type]} · ${g.single?'Satz':'Match'}</strong>
      <p>${formatDate(g.date)}</p>${court(a,b)}
      <b>${score(g)}</b> · ${g.won?'Sieg':'Niederlage'}
      <p class="settings-note">${statuses[g.state]}${open?' bis '+date(g.expires):''}${confirmed?(g.counted?' · im Modellvergleich':' · ohne Modellwertung'):''}</p>
      ${buttons((open && g.mine?(ready(g)?btn('correct','Korrigieren'):'')+btn('withdraw','Zurückziehen'):'')+
        (pending(g) && g.eligible?btn('confirm','Bestätigen','confirm'):'')+
        (g.opponent && (open || confirmed && Date.now()<Date.parse(g.objectUntil))?btn('reject','Widersprechen'):'')+
        (ready(g) && (confirmed || open)?btn('again','Revanche')+(g.a.length===2?btn('rotate','Partner wechseln'):''):''))}
      ${confirmed && g.opponent && Date.now()<Date.parse(g.objectUntil)?`<p class="settings-note">Einspruch bis ${date(g.objectUntil)}</p>`:''}</article>`;
  }
  const meter=(v,label)=>v==null?'':`<meter class="practice-meter" aria-label="${esc(label)}" min="0" max="1" value="${v}"></meter>`;
  function history() {
    const games=info.games.slice().reverse().sort((a,b)=>pending(b)-pending(a) || b.date.localeCompare(a.date));
    const done=games.filter(g=>g.state==='CONFIRMED');
    const tally=(label,items)=>{
      const wins=items.filter(g=>g.won).length;
      return items.length?`<p><b>${label}</b> · ${wins} von ${items.length} gewonnen · ${Math.round(100*wins/items.length)} %<br>${meter(wins/items.length,label)}</p>`:'';
    };
    display('Meine Trainingsspiele',buttons(action('close','Fertig')+action('history','Aktualisieren'))+
      (done.length?`<details class="fold" ${games.some(pending)?'':'open'}><summary>Meine Siegquote</summary>
        ${tally('Gesamt',done)}${Object.entries(arts).map(([k,label])=>tally(label,done.filter(g=>g.type===k))).join('')}
        <p class="settings-note">Bestätigte Sätze und Matches zählen je einmal. Die Siegquote ist keine Spielstärke.</p></details>`:'')+
      `<details class="fold"><summary>Teilnahme · ${info.enabled?'aktiv':'inaktiv'}</summary>
       <p>Ergebnisse bleiben ${info.retentionDays} Tage im persönlichen Verlauf. Push kannst du unter Mitteilungen einschalten.</p>
       ${info.enabled?action('leave','Teilnahme beenden'):action('join','Teilnehmen')}</details>`+
      (games.length?games.map(gameHtml).join(''):'<p>Dein erstes Spiel trägst du direkt beim Training über die Teilnehmerliste ein.</p>'),'history');
  }

  function begin(ids,g=null,edit=false) {
    pick=ids;
    const sets=edit?ownSets(g):[];
    draft={format:g?.format || 21,
      replayOf:g && !edit?g.id:'',correction:edit?{id:g.id,version:g.version}:null,
      losses:Array.from({length:3},(_,i)=>{
        const set=sets[i];
        if (!set) return null;
        const side=Number(set[0]>set[1]);
        return {side,points:String(set[side])};
      })};
    editor();
  }
  function editor() {
    const d=draft;
    const columns=[pick.length===1?'Ich':'Wir','Gegner'];
    const rows=d.losses.map((_,i)=>`<div class="practice-line" data-row="${i}">
      <div class="practice-scores">
        <span>Satz ${i+1}${i?'<small>optional</small>':''}</span>
        ${columns.map((column,j)=>`<label>
          <input class="field" type="text" inputmode="numeric" autocomplete="off" maxlength="2" enterkeyhint="done"
            aria-label="Satz ${i+1} · ${column}" aria-describedby="practiceHintPoints practiceIssue${i}" data-point="${i}-${j}"></label>`).join('')}
      </div>
      <p class="settings-note" id="practiceIssue${i}" data-line="${i}" aria-live="polite"></p></div>`).join('');
    display(arts[typeOf(pick)]+(d.correction?' korrigieren':''),`${court([me,...pick.slice(0,-2)],pick.slice(-2))}
      <div class="segmented">${[21,15].map(n=>`<button type="button" aria-pressed="${d.format===n}" data-play="${n}">Bis ${n}</button>`).join('')}</div>
      <p class="settings-note" id="practiceHintPoints">Nur die Punkte der unterlegenen Seite eingeben.</p>
      <div class="practice-scores practice-columns" aria-hidden="true"><span></span><span>${columns[0]}</span><span>${columns[1]}</span></div>
      ${rows}<p id="practiceWin" aria-live="polite"></p>
      ${buttons(action('close','Abbrechen')+action('save',d.correction?'Korrigieren':'Speichern','primary','disabled'))}`,'editor');
    validate();
  }
  const cap=()=>draft.format===21?30:21;
  // Im Entwurf steht pro Satz nur die Eingabe. Anzeige und Versand verwenden dasselbe Ergebnis.
  function completeSet(loss) {
    if (!loss || !/^\d{1,2}$/.test(loss.points)) return null;
    const low=Number(loss.points);
    if (low>=cap()) return null;
    const high=Math.min(cap(),Math.max(draft.format,low+2));
    return loss.side===0?[low,high]:[high,low];
  }
  function validate() {
    const {losses}=draft;
    const used=losses.map(Boolean);
    const sets=losses.map(completeSet);
    const wins=sets.map((set,i)=>set && 1-losses[i].side);
    const two=wins[0]!=null && wins[1]!=null;
    const split=two && wins[0]!==wins[1];
    const ended=two && !split;
    const n=used[2] || split?3:used[1]?2:1;
    losses.forEach((loss,i)=>{
      const invalid=loss && !sets[i];
      let issue='';
      if (invalid) issue=`Die unterlegene Seite kann 0 bis ${cap()-1} Punkte haben.`;
      else if (i===2 && ended && used[2]) issue='Das Match ist nach zwei Sätzen entschieden. Bitte Satz 3 leeren.';
      else if (!used[i] && used.slice(i+1).some(Boolean)) issue=`Bitte zuerst Satz ${i+1} eintragen.`;
      const row=dialog.querySelector(`[data-row="${i}"]`);
      row.querySelector('[data-line]').textContent=issue;
      if (i===2) row.querySelector('small').textContent=split?'nötig':ended && !used[i]?'entfällt':'optional';
      row.querySelectorAll('input').forEach((input,j)=>{
        input.disabled=busy || (i===2 && ended && !used[i]);
        const value=loss?.side===j?loss.points:String(sets[i]?.[j] ?? '');
        if (input.value!==value) input.value=value;
        input.setAttribute('aria-invalid',String(invalid?loss.side===j:!!issue));
        input.closest('label').classList.toggle('is-winner',!issue && wins[i]===j);
      });
    });
    const valid=!(ended && used[2]) && wins.slice(0,n).every(x=>x!=null);
    const lost=wins.slice(0,n).filter(x=>x===1).length;
    byId('practiceWin').textContent=valid?(lost>n/2?'Niederlage':'Sieg')+(n===1?'':' · '+(n-lost)+':'+lost+' Sätze'):
      split?'1:1 · Bitte den Entscheidungssatz eintragen.':'';
    dialog.querySelector('[data-play="save"]').disabled=!valid || busy;
    return valid?sets.slice(0,n):null;
  }
  // Auch das berechnete Feld ist antippbar, um die Verliererseite zu wechseln.
  function selectPoints(e) {
    if (e.target.dataset.point && e.target.value) e.target.select();
  }
  dialog.addEventListener('focusin',selectPoints);
  dialog.addEventListener('click',selectPoints);
  dialog.addEventListener('keydown',e=>{
    if (!e.target.dataset.point || e.key!=='Enter') return;
    e.preventDefault();
    e.target.blur();
  });
  dialog.addEventListener('input',e=>{
    if (!draft || !e.target.dataset.point || busy) return;
    const [i,side]=e.target.dataset.point.split('-').map(Number);
    const points=e.target.value.trim();
    draft.losses[i]=points?{side,points}:null;
    validate();
  });
  const selected=g=>[...sides(g)[0].filter(x=>x!==me),...sides(g)[1]];
  function rotated(g) {
    const [old,...others]=selected(g);
    const options=others.map(id=>[id,old,...others.filter(x=>x!==id)]);
    if (typeOf(options[0])==='F') options.reverse();
    return options;
  }
  function rotate(g) {
    const opts=rotated(g);
    const previous=selected(g)[0];
    display('Partner wechseln',`<p class="practice-previous">Zuletzt mit <span>${profile(previous)} ${esc(name(previous))}</span></p>`+opts.map((ids,i)=>{
      const played=info.games.some(x=>x.sessionId===sessionId && x.a.length===2 &&
        ['PENDING','CONFIRMED'].includes(x.state) && selected(x)[0]===ids[0] && ids.every(id=>selected(x).includes(id)));
      const type=typeOf(ids);
      return buttons(action('pair',`<strong>${arts[type]} · ${played?'schon gespielt':'neu'}</strong>
        ${court([me,ids[0]],ids.slice(1))}${type==='F'?'<span>Ohne Modellwertung</span>':''}`,
        'secondary',`data-id="${esc(g.id)}" data-index="${i}"`));
    }).join('')+buttons(action('close','Fertig')),'rotate');
  }
  function saved() {
    draft=null;
    const g=info.games.find(x=>x.id===info.savedId);
    const id=`data-id="${esc(g.id)}"`;
    display(info.duplicate?'Bereits eingetragen':'Gespeichert',`${court(...sides(g))}<p>${arts[g.type]} · ${score(g)}</p><p>${statuses[g.state]}</p>`+
      buttons((ready(g)?action('again','Revanche','primary',id)+(g.a.length===2?action('rotate','Partner wechseln','secondary',id):''):'')+
        action('new','Neues Spiel')+action('close','Fertig')),'saved');
  }
  const dirty=()=>draft?.losses.some(Boolean);
  async function close() {
    if (busy || (dirty() && !await askInPage('Ergebnis verwerfen?','Verwerfen','Weiter bearbeiten'))) return;
    if (mode!=='editor') pick=[];
    clean();
    drawPeople();
  }
  dialog.addEventListener('cancel',e=>{e.preventDefault(); close();});
  window.addEventListener('beforeunload',event=>{
    if (dirty()) {event.preventDefault(); event.returnValue='';}
  });
  function report(data) {
    const num=x=>Number(x).toLocaleString('de-DE',{maximumFractionDigits:2});
    const pct=x=>x==null?'offen':num(100*x)+' %';
    const finish=buttons(action('close','Fertig'));
    const s=data.summary;
    const metrics=s?`<details class="fold"><summary>Erfassung im Verein</summary>
      <p>${s.joined} nehmen teil · ${s.entered} Einträge innerhalb der Löschfrist</p>
      <p>${s.confirmed} bestätigt${s.entered?' · '+pct(s.confirmed/s.entered):''} · ${s.pending} offen · ${s.expired} abgelaufen</p>
      <p>${s.rejected} mit Widerspruch · ${s.withdrawn} zurückgezogen · ${s.corrected} korrigiert</p></details>`:'';
    const guide=`<details class="fold"><summary>Wie zählt das Training?</summary>
      <p>Wir vergleichen die Liga allein mit zwei Varianten. Bei gleichem Alter zählt jeder Ballpunkt eines Trainingsmatches 10 % oder 25 % eines Ligaballpunkts. Bei einem einzelnen Satz sind es 4 % oder 10 %.</p>
      <p>Ein Satz 21:16 liefert damit 2 % oder 5 % des Gewichts eines Ligamatches mit zweimal 21:16. Bei anderen Ergebnissen ändert sich das Verhältnis.</p>
      <p>Je Besetzung und Disziplin zählen bis zu drei bestätigte Spiele pro Kalenderwoche. Für Prognosen muss das Training vor dem Ligaspieltag gespielt und bestätigt sein.</p></details>`;
    if (data.stale) {
      const message=s?.confirmed===0?'Noch keine bestätigten Trainingsspiele. Für den Vergleich brauchen wir danach Ligaspiele mit Prognosen.':
        'Für diese Ergebnisse fehlt ein aktueller Vergleich. Die Verwaltung kann ihn bei der nächsten Berechnung der Spielstärke aktualisieren.';
      return display('Training im Vergleich','<p>'+message+'</p>'+metrics+guide+finish,'report');
    }
    const head=`<p>Stand ${formatDate(data.date)} · ${data.training} Trainingsspiele im Vergleich. Die reguläre Spielstärke bleibt unverändert.</p>
      <p>Seit ${formatDate(data.from)} · ${data.games} gemeinsame Prognosen an ${data.days} Ligaspieltagen</p>`;
    const variants=data.variants.map(v=>`<details class="fold"><summary>${num(100*v.weight)} % Training · ${v.error===null?'noch offen':num(v.error)+' Pp. Fehler'}</summary>
      <p class="settings-note">Stärke und 80-%-Bereich für beteiligte Kaderspieler</p>
      ${v.values.map(p=>`<p>${esc(memberName(p.id))} · ${arts[p.art]}<br><b>${num(p.share)} %</b> · ${p.low==null || p.high==null?'Bereich offen':num(p.low)+' bis '+num(p.high)+' %'}</p>`).join('') || '<p>Keine vergleichbaren Werte</p>'}</details>`).join('');
    const errors=values=>data.variants.map((v,i)=>`${num(100*v.weight)} % Training · ${values[i]==null?'offen':num(values[i])+' Pp.'}`).join('<br>');
    const disciplines=(data.disciplines || []).map(d=>`<details class="fold">
      <summary>${arts[d.art]} · ${d.games} von ${d.total} vergleichbar</summary>
      ${d.games?`<p><b>Alle vergleichbaren Spiele</b><br>${errors(d.errors)}</p>
        <p><b>Davon ${d.direct} mit direktem Training</b>${d.direct?'<br>'+errors(d.directErrors):''}</p>`:
        '<p>Noch keine gemeinsamen Prognosen.</p>'}</details>`).join('');
    const pairs=data.pairs.map(p=>`<details class="fold"><summary><span class="practice-pair-heading"><span class="practice-pair">${p.ids.map(id=>profile(id,memberName(id))).join('')}</span><span>${arts[p.art]} · ${esc(p.ids.map(memberName).join(' + '))}</span></span></summary>
      <p>${p.wins} von ${p.played} gewonnen${p.played>=5?' · '+pct(p.wins/p.played):''}</p>
      <p>Ballpunktanteil aller Spiele · ${pct(p.pointShare)}</p>
      ${p.count?`<p><b>${p.count} mit Prognose, gewichtet</b><br>${pct(p.expected)} erwartet${meter(p.expected,'Gewichtete Erwartung')}${pct(p.actual)} erreicht${meter(p.actual,'Gewichteter Ballpunktanteil')}</p>
      <p>Abweichung nach Glättung · ${num(p.delta*100)} Prozentpunkte</p>`:''}
      <p class="settings-note">Datenbasis · ${!p.count?'keine Prognose':p.evidence<1?'sehr gering':p.evidence<3?'gering':'mehrere gewichtete Spiele'}</p>
      ${p.partnerWish?`<p>Partnerwunsch · ${esc(p.partnerWish)}</p><p class="settings-note">Für eine gemeinsame Tendenz reichen die Ergebnisse noch nicht aus.</p>`:''}
      ${p.tendency?`<p>Gemeinsame Tendenz mit Partnerwunsch · ${esc(p.tendency)}</p>`:''}</details>`).join('');
    display('Training im Vergleich',head+metrics+guide+'<p class="settings-note">Je kleiner der Fehler, desto genauer die Prognose. Wir messen die mittlere absolute Abweichung beim Ballpunktanteil in Prozentpunkten (Pp.).</p>'+variants+
      (disciplines?'<h3 class="team-sub">Ligaspiele je Disziplin</h3><p class="settings-note">Vergleichbar sind Spiele mit Prognosen aller drei Varianten. Direktes Training bedeutet, dass mindestens eine Person unserer Seite zuvor in dieser Disziplin trainiert hat.</p>'+disciplines:'')+
      '<h3 class="team-sub">Paarharmonie im Training</h3>'+(pairs || '<p>Keine gemeinsamen Spiele im Kader.</p>')+
      '<p class="settings-note">Siegquote ab fünf Spielen. Nur frühere Tage liefern die Erwartung. Wiederholungen und unsichere Prognosen zählen weniger. Keine automatische Aufstellung.</p>'+finish,'report');
  }

  async function handle(b) {
    if (busy) return;
    const k=b.dataset.play || (b.hasAttribute('data-practice-report')?'report':'history');
    if (!me && k!=='report') return;
    const g=info?.games.find(x=>x.id===b.dataset.id);
    if (b.dataset.id && !g) return;
    if (k==='cancel') { pick=[]; return drawPeople(); }
    if (k==='reload') return load(sessionId);
    if (k==='close' || k==='new') return close();
    if (k==='join') { stamp++; return optIn(); }
    if (k==='score') return begin(pick);
    if (k==='again') return begin(selected(g),g);
    if (k==='correct') return begin(selected(g),g,true);
    if (k==='rotate') return rotate(g);
    if (k==='pair') return begin(rotated(g)[Number(b.dataset.index)]);
    if (k==='21' || k==='15') {
      if (draft.format===Number(k)) return;
      draft.format=Number(k);
      return editor();
    }
    let payload={scope:'club',sessionId};
    if (k==='save') {
      const sets=validate();
      if (!sets) return;
      payload={...payload,op:'create',a:pick.length===1?[me]:[me,pick[0]],b:pick.length===1?pick:pick.slice(1),
        sets,format:draft.format,single:sets.length===1,replayOf:draft.replayOf,correction:draft.correction};
    } else if (k==='report') payload={scope:'club',op:'report',teamId:b.dataset.practiceReport};
    else if (k==='history') payload.op='list';
    else if (k==='yes' || k==='leave') {
      if (k==='leave' && !await askInPage('Teilnahme beenden und alle bisherigen Spiele aus der Berechnung nehmen?','Beenden')) return;
      Object.assign(payload,{op:'opt',version:info.version,enabled:k==='yes',category:byId('practiceCategory')?.value});
    } else if (g && ['confirm','reject','withdraw'].includes(k)) {
      if (k!=='confirm' && !await askInPage(k==='reject'?'Dem Ergebnis widersprechen? Es wird nicht mehr gewertet.':'Ergebnis zurückziehen?',b.textContent)) return;
      Object.assign(payload,{op:k,id:g.id,version:g.version});
    } else return;
    const n=++stamp;
    busy=true;
    b.disabled=true;
    dialog.querySelectorAll('input,select').forEach(el=>{el.disabled=true;});
    try {
      const result=await callApi(['history','report'].includes(k)?'getTrainingGames':'trainingMatch',payload);
      if (n!==stamp) return;
      if (k==='report') return report(result);
      info=result;
      inbox(info.pending);
      problem='';
      if (k==='save') {
        pick=[];
        saved();
      } else if (k==='yes' && info.canEnter) clean();
      else history();
      drawPeople();
    } catch (e) {
      if (stamp!==n) return;
      if (dialog.open) byId('practiceError').textContent=error(e);
      else showToast(error(e));
    } finally {
      if (stamp===n) {
        busy=false;
        b.disabled=false;
        dialog.querySelectorAll('input,select').forEach(el=>{el.disabled=false;});
        if (draft && mode==='editor') validate();
      }
    }
  }
  document.addEventListener('click',e=>{
    const button=e.target.closest('button[data-play],button[data-practice-history],button[data-practice-report]');
    if (button) handle(button);
  });
  return {open,user,load,draw,reset(){open('');user(null);}};
})();
