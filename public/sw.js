const CACHE_NAME = 'pharmacy-manager-central-v12';
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
];

/* Keep a full copy of the app (page, scripts, styles, fonts) so a till can reopen the
 * Point of Sale while the main computer is off. Files are found from index.html and the
 * stylesheet, because the first visit loads them before this worker is running. */
async function cacheApp() {
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(APP_SHELL.map((file) => cache.add(file).catch(() => null)));
  let html = await fetch('/index.html', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
  if (!html) html = await cache.match('/index.html').then((r) => r ? r.text() : '').catch(() => '');
  if (!html) throw new Error('The app shell could not be cached.');
  const files = new Set([...html.matchAll(/(?:src|href)="(\/(?:assets|fonts)\/[^"]+|\/[^"/]+\.(?:png|svg|ico|webmanifest))"/g)].map((m) => m[1]));
  for (const f of [...files]) {
    if (!f.endsWith('.css')) continue;
    const css = await fetch(f).then((r) => (r.ok ? r.text() : '')).catch(() => '');
    for (const m of css.matchAll(/url\(['"]?(\/(?:fonts|assets)\/[^'")]+)['"]?\)/g)) files.add(m[1]);
  }
  await Promise.all([...files].map((f) => cache.add(f).catch(() => null)));
  const required = [...new Set([...APP_SHELL, ...files])];
  const present = await Promise.all(required.map((f) => cache.match(f).then(Boolean)));
  return { ready: present.every(Boolean), cached: present.filter(Boolean).length, total: required.length };
}
self.addEventListener('install', (event) => {
  event.waitUntil(cacheApp().then((result) => { if (!result.ready) throw new Error('The offline app shell is incomplete.'); return self.skipWaiting(); }));
});
self.addEventListener('message', (event) => {
  if (event.data !== 'pm-cache-app') return;
  event.waitUntil(cacheApp().then((result) => event.source?.postMessage({ type: 'pm-offline-app-status', ...result })).catch(() => event.source?.postMessage({ type: 'pm-offline-app-status', ready: false })));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match('/index.html')))
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  // Live data is never cached. Fonts, icons and other files are kept so the app still
  // looks right while the main computer is unreachable.
  if (url.pathname.startsWith('/api/')) return;
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {}); }
      return res;
    }))
  );
});
