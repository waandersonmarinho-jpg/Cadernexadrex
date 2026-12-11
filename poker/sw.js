const C = 'poker-cadernex-v7';
const SHELL = ['/poker', '/poker/engine.js', '/poker/i18n.js', '/poker/manifest.webmanifest', '/poker/icon.svg', '/poker/icon-192.png', '/poker/icon-512.png', '/poker/mesa.jpg', '/poker/mesa-v.jpg', '/poker/mesa-h.jpg', '/poker/a0.jpg', '/poker/a1.jpg', '/poker/a2.jpg', '/poker/a3.jpg', '/poker/a4.jpg', '/poker/a5.jpg', '/poker/cards/Js.jpg', '/poker/cards/Jh.jpg', '/poker/cards/Jc.jpg', '/poker/cards/Jd.jpg', '/poker/cards/Qs.jpg', '/poker/cards/Qh.jpg', '/poker/cards/Qc.jpg', '/poker/cards/Qd.jpg', '/poker/cards/Ks.jpg', '/poker/cards/Kh.jpg', '/poker/cards/Kc.jpg', '/poker/cards/Kd.jpg'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== 'GET' || u.hostname.endsWith('supabase.co')) return;
  const keep = u.origin === location.origin || /fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net/.test(u.hostname);
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => { const cl = r.clone(); caches.open(C).then(c => c.put('/poker', cl)); return r; }).catch(() => caches.match('/poker')));
    return;
  }
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(r => { if (r.ok && keep) { const cl = r.clone(); caches.open(C).then(c => c.put(req, cl)); } return r; });
    return hit ? (net.catch(() => {}), hit) : net;
  }));
});
