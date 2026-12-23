// Shows notifications while the app is closed. It never touches anything else.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* shows the plain text below */ }
  // In silent mode it still shows, without a sound. An emergency always sounds.
  e.waitUntil((async () => { const silent = m.tag !== 'sos' && !!(await caches.match('silent-mode').catch(() => null)); return self.registration.showNotification(m.title || 'Hey! You got a voicemail', { body: m.body || 'Tap to listen.', tag: m.tag, icon: 'icon-192.png', badge: 'icon-192.png', ...(silent ? { silent: true } : { vibrate: [200, 100, 200] }) }); })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    return open[0] ? open[0].focus() : self.clients.openWindow('./');
  })());
});
