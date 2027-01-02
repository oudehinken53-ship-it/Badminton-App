// Service Worker for Badminton Management System 2.0
// Caches ONLY static assets. Never caches API responses, private user data or tokens.

const CACHE_NAME = 'bms-static-v3.46';
const VERSION = CACHE_NAME.replace('bms-static-v', '');
// While somebody works on the files here, they have to come fresh from the local server
const LOCAL = ['localhost', '127.0.0.1'].includes(self.location.hostname);
const STATIC_ASSETS = [
  './',
  './index.html',
  './start.js',
  './styles.css',
  './performance.js',
  './app.js',
  './trainingsspiele.js',
  './scoring.js',
  './week.js',
  './mannschaft.js',
  './trainerabrechnung.js',
  './abrechnung.js',
  './meldung.js',
  './avatar/avatar.js',
  './ring.js',
  './federball.png',
  './joker.webp',
  './spielerseite.js',
  './antraege.js',
  './urkunden.js',
  './news.js',
  './config.js',
  './manifest.json',
  './hilfe.html',
  './datenschutz.html',
  './spielstaerke.html',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png'
];

// The browser refuses a redirected response for a page load and shows an error page instead.
// A host may redirect /index.html to /, and the installed app starts on /index.html.
function withoutRedirect(response) {
  if (!response || !response.redirected) return response;
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers
  });
}

// The app starts from the store, always with all files of one version (Umsetzungsplan 5.3). A new version is loaded
// completely in the background and then waits: until the member taps „Aktualisieren“ (app.js), or until the app was closed.
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    // Past the HTTP cache and the cache of the host, otherwise old and new files can end up mixed
    const files = await Promise.all(STATIC_ASSETS.map(async url => {
      const response = await fetch(`${url}?v=${VERSION}`, { cache: 'reload' });
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      return [url, withoutRedirect(response)];
    }));
    // The host may still give out the files from before. Then nothing changes, the browser tries again later.
    const app = await files.find(([url]) => url === './app.js')[1].clone().text();
    if (!app.includes(`const APP_VERSION = '${VERSION}';`)) throw new Error('Dateien und Version passen nicht zusammen');
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(files.map(([url, response]) => cache.put(url, response)));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)));
    await self.clients.claim();
    const windows = await self.clients.matchAll({ type: 'window' });
    windows.forEach(w => w.postMessage({ type: 'bms-active', version: VERSION }));
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'bms-version') event.source?.postMessage({ type: 'bms-waiting', version: VERSION });
  if (event.data?.type === 'bms-switch') self.skipWaiting();
});

async function fromStore(request, url) {
  // A page that is still open from another version must not get a part of this one (loadPart in app.js)
  const asked = url.searchParams.get('v');
  if (asked && asked !== VERSION) return Response.error();
  const cache = await caches.open(CACHE_NAME);
  const stored = await cache.match(request, { ignoreSearch: true });
  if (stored) return stored;
  // Not in the list: pictures are kept from the first time they are shown
  const response = await fetch(request);
  if (response.status === 200 && response.type === 'basic' && url.pathname.endsWith('.png')) await cache.put(request, response.clone());
  return withoutRedirect(response);
}

function fromServer(request, url) {
  return fetch(url.href, { cache: 'no-cache' }).then(withoutRedirect)
    .catch(async err => {
      const stored = await caches.match(request, { ignoreSearch: true });
      if (stored) return stored;
      throw err;
    });
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  // Security: NEVER cache API calls or POST requests. Only own static files are handled at all.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.includes('/api')) {
    return;
  }
  event.respondWith(LOCAL ? fromServer(event.request, url) : fromStore(event.request, url));
});

// Notifications. The text comes encrypted from the backend, a link can only point into this app.
// "open" names a place such as session:<id>. Here only its form is checked, no address has it. Which places there
// are and who may go there decides openFromMessage in app.js.
const TARGET = /^[a-z]+(:[A-Za-z0-9_-]{1,80}){1,2}$/;
self.addEventListener('push', event => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  // Without its own tag a message can replace the one before, Firefox on Android does that.
  // The tag of a repeated attempt is the same, so a repeat replaces instead of showing twice.
  event.waitUntil(self.registration.showNotification(data.title || 'BadApp', {
    tag: data.tag || 'bms-' + Date.now() + '-' + Math.random(),
    body: data.body || '',
    icon: './icon-192.png',
    badge: './icon-192.png',
    data: { url: './index.html', open: TARGET.test(String(data.open || '')) ? String(data.open) : '' }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  // Messages shown by an older version have no target
  const target = (event.notification.data && event.notification.data.open) || '';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
    const usable = windows.filter(w => 'focus' in w);
    if (!target) return usable.length ? usable[0].focus() : self.clients.openWindow('./index.html');
    // Not the help page, it cannot open anything
    const app = usable.find(w => /\/(index\.html)?$/.test(new URL(w.url).pathname));
    if (!app) return self.clients.openWindow('./index.html#open=' + target);
    // A phone may refuse the focus, the page still gets its target
    return Promise.resolve(app.focus()).catch(() => null).then(() => app.postMessage({ type: 'bms-open', open: target }));
  }));
});
