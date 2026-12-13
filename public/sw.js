// Cache the public application shell only.
const SHELL = 'bd-shell-v11';
const FILES = ['/app', '/app.html', '/css/base.css', '/css/staff.css', '/css/app.css', '/css/assistant.css', '/css/assistant-drawer.css', '/css/experience.css', '/js/core.js', '/js/icons.js', '/js/voice.js', '/js/patient.js', '/js/assistant-drawer.js', '/js/workspace-playback.js', '/js/learn.js', '/js/patient-i18n.js', '/js/spoken-choice.js', '/js/voice-visual.js', '/js/role-guide.js', '/css/role-guide.css', '/css/workspace.css', '/icons/bharat-doctor-logo.png', '/icons/bharat-doctor-symbol.png', '/icons/icon-192.png', '/icons/icon-512.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('bd-shell-') && k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (!FILES.includes(url.pathname)) return;
  // Network first (fresh code), cache as the offline fallback.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((res) => {
    if (res.ok && !res.redirected) {
      const copy = res.clone();
      e.waitUntil(caches.open(SHELL).then((c) => c.put(e.request, copy)));
    }
    return res;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('/app.html'))));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => (list[0] ? list[0].focus() : self.clients.openWindow('/app#/notices'))));
});
