// Basic offline support: cache the app shell, always hit the network for API calls.
const CACHE = 'tracker-v70';
// News reports are saved apart from the app itself, so an app update (a new
// CACHE) doesn't wipe the ones already on the phone.
const NEWS = 'tracker-news';
const NEWS_KEEP = 7;
const SHELL = [
  '.',
  'index.html',
  'css/style.css',
  'js/app.js',
  'js/store.js',
  'js/targets.js',
  'js/food.js',
  'js/foods.js',
  'js/foods-sg.js',
  'js/foods-my.js',
  'js/hm-plan.js',
  'js/garmin.js',
  'manifest.webmanifest',
  'icons/icon.svg',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== NEWS).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// A published report never changes, so once one is on the phone that copy is
// the answer, and a weak signal or a stray "not found" from the site can't
// take it away again (2 Jan 2027, the owner's bug: the page went back to "Not
// published yet"). It's still refreshed quietly for next time. Only a report
// not saved yet depends on the network.
async function newsReport(e) {
  const store = await caches.open(NEWS);
  const saved = await store.match(e.request, { ignoreVary: true });
  const live = fetch(e.request).then(res => {
    if (res.ok && /json/.test(res.headers.get('content-type') || '')) {
      e.waitUntil(saveReport(store, e.request, res.clone()).catch(() => {}));
    }
    return res;
  });
  if (!saved) return live;
  e.waitUntil(live.catch(() => {}));
  return saved;
}

async function saveReport(store, request, res) {
  await store.put(request, res);
  const old = (await store.keys()).sort((a, b) => (a.url < b.url ? 1 : -1)).slice(NEWS_KEEP);
  await Promise.all(old.map(r => store.delete(r)));
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Never cache cross-origin requests (food API) — network only.
  if (url.origin !== location.origin) return;

  if (url.pathname.includes('/news/')) {
    e.respondWith(newsReport(e));
    return;
  }

  // Stale-while-revalidate for the app shell.
  e.respondWith(
    caches.match(e.request).then(cached => {
      const fresh = fetch(e.request)
        .then(res => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put(e.request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || fresh;
    })
  );
});
