// News (Nutzerwunsch 25.12.2026, DECISIONS 50): die Beiträge der Badmintonabteilung von der Vereinsseite, zum Lesen
// in der App. Interne Beiträge kommen separat aus ShuttleFeed und bleiben nur in der offenen Ansicht.
// Der Server liest die Seite und schickt reinen Text (src/BMS2_News.js). Bilder lädt das Gerät direkt von der
// Vereinsseite, das steht in web/datenschutz.html. Nur mit dem Schalter "news", der Server prüft ihn selbst.
// Läuft nach app.js und nutzt dessen Helfer: cachedRead, featureOn, ico, orgaWhen, state, ERROR_MESSAGES.

['listNews', 'listInternalNews', 'getNewsStatus'].forEach(action => READ_ACTIONS.add(action));
// Öffentliche Texte. Auf dem Gerät gemerkt stehen sie sofort da und lassen sich auch ohne Netz lesen.
STORED_READS.add('listNews');

if (!('NEWS_UNAVAILABLE' in ERROR_MESSAGES)) {
  ERROR_MESSAGES.NEWS_UNAVAILABLE = 'Die Vereinsseite antwortet gerade nicht. Bitte später noch einmal versuchen.';
}

const NEWS_PAGE = 'https://www.union-lohne.de/de/sportangebote/badminton/news/';
// Public news may load club images. Internal cards accept only inline images.
const NEWS_LINK = /^https:\/\/www\.union-lohne\.de\//;
const INTERNAL_NEWS_PICTURE = /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/;
const NEWS_PICTURE = /^(?:https:\/\/www\.union-lohne\.de\/|data:image\/(?:png|jpeg);base64,)/;
// Ab dieser Länge steht erst der Anfang da
const NEWS_SHORT = 280;
// So lange gilt der gemerkte Stand ohne neue Anfrage. Der Server schaut selbst nur jede halbe Stunde nach.
const NEWS_REUSE_MS = 10 * 60 * 1000;

const news = { open: new Set() };

// Device-local reading history. No tokens, news text or images in storage.
const newsHint = { owner: '', checked: 0, pending: {}, generation: 0 };

function paintNewsHint() {
  const tab = document.getElementById('newsNavTab');
  if (!tab) return;
  const show = Boolean(newsHint.pending.public || newsHint.pending.internal);
  tab.classList.toggle('has-news', show);
  tab.setAttribute('aria-label', show ? 'News, neue Beiträge' : 'News');
}

function resetNewsHint() {
  newsHint.generation++;
  if (newsHint.timer != null) clearTimeout(newsHint.timer);
  newsHint.timer = null;
  newsHint.owner = '';
  newsHint.checked = 0;
  newsHint.pending = {};
  paintNewsHint();
}

function newsOwner() {
  return typeof state !== 'undefined' && state.persona === 'live' && state.deviceToken &&
    state.currentUser?.playerId && featureOn('news') ? state.currentUser.playerId : '';
}

function newsSeenKey(source) {
  return 'bms.news.seen.' + newsHint.owner + '.' + source;
}

const NEWS_CHECK_MS = 60000;

async function checkNewsHint(resume = false) {
  const owner = newsOwner();
  if (newsHint.owner !== owner) resetNewsHint();
  newsHint.owner = owner;
  if (!owner || document.visibilityState === 'hidden') return;
  if (newsHint.timer != null) clearTimeout(newsHint.timer);
  const remaining = resume ? 0 : Math.max(0, NEWS_CHECK_MS - (Date.now() - newsHint.checked));
  newsHint.timer = setTimeout(() => checkNewsHint(), remaining || NEWS_CHECK_MS);
  if (state.activeTab === 'news' || remaining > 0) return;
  const generation = ++newsHint.generation;
  newsHint.checked = Date.now();
  try {
    const status = await callApi('getNewsStatus', {}, { quiet: true });
    if (generation !== newsHint.generation || owner !== newsOwner() || state.activeTab === 'news') return;
    for (const source of ['public', 'internal']) {
      if (!Array.isArray(status[source])) continue;
      const seen = JSON.parse(localStorage.getItem(newsSeenKey(source)) || '[]');
      newsHint.pending[source] = status[source].some(id => !seen.includes(id));
    }
    paintNewsHint();
  } catch {
    // A failed background check must not interrupt training or dismiss an existing hint.
  }
}

// With a cached or fast whoami, applyUser can finish before this script loads.
// In the other order applyUser starts the check itself.
if (newsOwner()) checkNewsHint();

function newsShown(source, posts) {
  if (!newsHint.owner || newsHint.owner !== newsOwner() || state.activeTab !== 'news') return;
  try {
    localStorage.setItem(newsSeenKey(source), JSON.stringify(posts.map(post => post.id)));
  } catch { /* Storage can be disabled. */ }
  newsHint.pending[source] = false;
  paintNewsHint();
}

function newsElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text) element.textContent = text;
  return element;
}

function newsDate(iso) {
  const date = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: 'numeric', month: 'long', year: 'numeric' });
}

function newsCard(post) {
  const card = newsElement('article', 'news-card');
  if (NEWS_PICTURE.test(post.image || '')) {
    const img = newsElement('img', 'news-img');
    // Die Vereinsseite nennt keinen Bildtext, die Überschrift steht direkt darunter
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    // Ohne Netz oder nach einer Änderung auf der Seite: lieber kein Bild als ein leerer Rahmen
    img.addEventListener('error', () => img.remove());
    img.src = post.image;
    card.append(img);
  }
  const body = newsElement('div', 'news-body');
  const date = newsElement('time', 'news-date', newsDate(post.date));
  date.dateTime = post.date;
  body.append(date, newsElement('h3', 'news-title', post.title));
  if (post.subtitle) body.append(newsElement('p', 'news-sub', post.subtitle));
  const actions = newsElement('div', 'news-actions');
  if (post.text) {
    const text = newsElement('p', 'news-text', post.text);
    body.append(text);
    if (post.text.length > NEWS_SHORT) {
      const more = newsElement('button', 'team-link news-more');
      more.type = 'button';
      const show = open => {
        text.classList.toggle('is-short', !open);
        more.textContent = open ? 'Weniger' : 'Weiterlesen';
        more.setAttribute('aria-expanded', String(open));
      };
      more.addEventListener('click', () => {
        const open = !news.open.has(post.id);
        if (open) news.open.add(post.id);
        else news.open.delete(post.id);
        show(open);
        // Nach dem Zuklappen eines langen Beitrags nicht irgendwo weiter unten stehen
        if (!open && card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: 'start' });
      });
      show(news.open.has(post.id));
      actions.append(more);
    }
  }
  if (NEWS_LINK.test(post.url || '')) {
    const link = newsElement('a', 'team-link news-link', 'Zur Vereinsseite ');
    link.href = post.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    // Mehrere gleiche Links auf einer Seite: Wer nur die Links hört, braucht den Beitrag dazu
    link.setAttribute('aria-label', `Zur Vereinsseite: ${post.title}`);
    link.insertAdjacentHTML('beforeend', ico('ext'));
    actions.append(link);
  }
  if (actions.childElementCount) body.append(actions);
  card.append(body);
  return card;
}

function newsMoreLink(url) {
  const link = newsElement('a', 'orga-menu-item news-all');
  link.href = NEWS_LINK.test(url || '') ? url : NEWS_PAGE;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.innerHTML = `${ico('news', 'orga-icon')} Alle Beiträge<span>Auf der Vereinsseite, auch ältere</span>`;
  const rows = newsElement('div', 'orga-rows');
  rows.append(link);
  return rows;
}

function renderNews(answer, cached) {
  globalThis.appPerf?.frame('news');
  const posts = Array.isArray(answer.posts) ? answer.posts : [];
  // Der Server zeigt seinen letzten guten Stand, solange die Vereinsseite nicht antwortet
  news.siteState = answer.stale ? answer.readAt || '' : '';
  const box = document.getElementById('newsList');
  box.replaceChildren(...posts.map(newsCard));
  if (posts.length === 0) box.append(newsElement('p', 'settings-note', 'Zurzeit gibt es keine aktuellen öffentlichen Beiträge.'));
  box.append(newsMoreLink(answer.moreUrl));
  if (!answer.stale && !(cached && newsHint.pending.public)) newsShown('public', posts);
}

function renderNewsState({ at, stale }) {
  const note = document.getElementById('newsState');
  note.textContent = stale ? `Nicht aktualisiert. Stand: ${orgaWhen(new Date(at).toISOString())}.`
    : news.siteState ? `Die Vereinsseite antwortet gerade nicht. Stand: ${orgaWhen(news.siteState)}.` : '';
  note.classList.toggle('data-stale', Boolean(note.textContent));
}

let internalRequest = 0;

function clearInternalNews() {
  internalRequest++;
  document.getElementById('internalNewsList')?.replaceChildren();
  for (const id of news.open) if (String(id).startsWith('internal-')) news.open.delete(id);
}

async function loadInternalNews() {
  clearInternalNews();
  const box = document.getElementById('internalNewsList');
  if (!box || typeof state === 'undefined' || state.persona !== 'live' || !state.deviceToken) return;
  const request = internalRequest;
  const owner = state.deviceToken;
  const current = () => request === internalRequest && owner === state.deviceToken &&
    state.persona === 'live' && state.activeTab === 'news';
  try {
    const answer = await callApi('listInternalNews');
    if (!current()) return;
    box.replaceChildren(...answer.posts.map(({ id, date, title, text, image }) =>
      newsCard({ id, date, text, title: typeof title === 'string' && title.trim() ? title.trim() : 'Interne Mitteilung',
        image: typeof image === 'string' && image.length <= 466700 && INTERNAL_NEWS_PICTURE.test(image) ? image : '' })));
    newsShown('internal', answer.posts);
  } catch {
    if (current()) box.replaceChildren(newsElement('p', 'settings-note', 'Interne News sind gerade nicht erreichbar.'));
  }
}

async function loadNews() {
  newsHint.generation++;
  const internal = loadInternalNews();
  const box = document.getElementById('newsList');
  if (!box.childElementCount) box.replaceChildren(newsElement('p', 'settings-note', 'Lade …'));
  try {
    await cachedRead('listNews', {}, renderNews, {
      reuseMs: newsHint.pending.public ? 0 : NEWS_REUSE_MS,
      always: Boolean(newsHint.pending.public),
      freshness: renderNewsState
    });
  } catch (err) {
    const problem = newsElement('p', 'settings-note', err.message);
    problem.setAttribute('role', 'alert');
    const retry = newsElement('button', 'btn btn-secondary', 'Erneut versuchen');
    retry.type = 'button';
    retry.addEventListener('click', () => {
      box.replaceChildren();
      loadNews();
    });
    box.replaceChildren(problem, retry, newsMoreLink());
  }
  await internal;
}

// --- Demo: erfundene Beiträge, ohne Netz ---

function newsDemoPicture() {
  const canvas = document.createElement('canvas');
  if (!canvas.getContext) return '';
  canvas.width = 988;
  canvas.height = 742;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, 988, 742);
  ctx.fillStyle = '#E1031F';
  ctx.fillRect(0, 602, 988, 140);
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 9;
  ctx.beginPath();
  [[404, 110, 449, 425], [584, 110, 539, 425], [494, 95, 494, 425], [404, 110, 584, 110], [422, 238, 566, 238]].forEach(([x1, y1, x2, y2]) => {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  });
  ctx.stroke();
  ctx.fillStyle = '#E1031F';
  ctx.beginPath();
  ctx.arc(494, 455, 54, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.font = 'bold 64px sans-serif';
  ctx.fillText('BEISPIELBILD', 494, 694);
  return canvas.toDataURL('image/png');
}

function newsMockApi() {
  const day = back => scoringAddDays_(berlinToday(), -back);
  const post = (id, back, title, subtitle, text, image = '') => ({ id, date: day(back), title, subtitle, text, image, url: NEWS_PAGE });
  return {
    posts: [
      post('demo-3', 4, 'Beispiel: Vereinsmeisterschaft im Frühjahr', 'Einzel, Doppel und Mixed für alle',
        'Wir spielen an einem Samstag in der MZH. Mitmachen kann jeder aus der Abteilung, ob Mannschaft oder Hobby.\n\n• Einlass 9:00 Uhr\n• Start 10:00 Uhr\n• Siegerehrung gegen 17:00 Uhr\n\nGespielt wird in Gruppen, danach folgen die Finalspiele. Für Getränke ist gesorgt, über Kuchenspenden freuen wir uns.\n\nAnmelden könnt ihr euch beim Training oder in der WhatsApp-Gruppe.', newsDemoPicture()),
      post('demo-2', 19, 'Beispiel: Neue Netze in der MZH', '', 'Seit dieser Woche hängen neue Netze. Bitte nach dem Training locker lassen und nicht knicken.'),
      post('demo-1', 63, 'Beispiel: Schnuppertraining für Kinder', 'Schläger leihen wir aus', 'Kinder ab acht Jahren dürfen freitags einfach vorbeikommen. Sportschuhe mit heller Sohle reichen.')
    ],
    moreUrl: NEWS_PAGE,
    readAt: new Date().toISOString()
  };
}
