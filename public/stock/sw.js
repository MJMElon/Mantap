// Replaced by the site-wide worker at /Mantap/sw.js (works offline for the whole app).
// This one only removes itself from phones that still have it.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(self.registration.unregister().then(() => self.clients.matchAll()).then((list) => list.forEach((c) => c.navigate(c.url))));
});
