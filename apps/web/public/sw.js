const CACHE = 'krikbuzz-shell-v1';
const branding = ['/krikbuzz-cricket.svg', '/mi-crest.svg', '/rcb-crest.svg'];
let shellRevision = 0;

async function saveShell(response, revision) {
  if (!response.ok || response.redirected || !response.headers.get('content-type')?.includes('text/html')) {
    throw new Error('Could not cache the match centre shell.');
  }
  const cache = await caches.open(CACHE);
  const html = await response.clone().text();
  if (!/<script\b(?=[^>]*\btype="module")[^>]*\bsrc="\/assets\/[^"]+\.js"/i.test(html)) {
    throw new Error('The response does not contain the packaged app entry.');
  }
  const assets = new Set([...html.matchAll(/(?:href|src)="(\/assets\/[^"]+)"/g)].map(match => match[1]));
  for (const asset of ['/manifest.webmanifest', '/cricket-icon-192.png', '/cricket-icon-512.png', ...branding]) assets.add(asset);
  const missing = (await Promise.all([...assets].map(async asset => await cache.match(asset) ? null : asset))).filter(Boolean);
  if (missing.length) await cache.addAll(missing);
  if (revision === shellRevision) await cache.put('/', response);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    await saveShell(await fetch('/', { cache: 'reload', credentials: 'omit' }), ++shellRevision);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('krikbuzz-shell-') && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    const online = fetch(request);
    if (url.pathname === '/' && !url.search && !request.headers.has('authorization')) {
      const revision = ++shellRevision;
      event.waitUntil(online.then(response => saveShell(response.clone(), revision)).catch(() => {
        // Preserve the previous shell if a required asset is missing during rollout.
      }));
    }
    event.respondWith(online.catch(async () => (await caches.match('/')) ?? Response.error()));
    return;
  }

  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icon-') || url.pathname.startsWith('/cricket-icon-') || branding.includes(url.pathname) || url.pathname === '/stadium.jpg') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const saved = await cache.match(request);
      if (saved) return saved;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })());
  }
});

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() ?? {}; } catch { /* Show a generic wicket alert. */ }
  event.waitUntil(self.registration.showNotification(payload.title ?? 'Wicket on Krikbuzz Live', {
    body: payload.body ?? 'Open the match centre for the latest score.',
    icon: '/cricket-icon-192.png',
    tag: payload.seq ? 'wicket-' + payload.seq : 'krikbuzz-wicket',
    data: { url: '/#live' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window' });
    const existing = clients.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) {
      await existing.navigate(event.notification.data.url);
      return existing.focus();
    }
    return self.clients.openWindow(event.notification.data.url);
  })());
});
