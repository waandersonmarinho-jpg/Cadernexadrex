const C = 'poker-cadernex-v63';
const B = new URL('./', self.location).pathname; // '/poker/' dentro do xadrez, '/' no endereço próprio
const HOME = B === '/' ? '/' : B.slice(0, -1);
const SHELL = [HOME, B + 'engine.js?v=63', B + 'i18n.js?v=63', B + 'i18n-more.js?v=63', B + 'music.js?v=63', B + 'botchat.js?v=63', B + (B === '/' ? 'manifest.webmanifest' : 'manifest-sub.webmanifest'), B + 'favicon-v2.png', B + 'apple-touch-icon-v2.png', B + 'icon-192-v2.png', B + 'icon-512-v2.png', B + 'icon-maskable-v2.png', ...[5, 25, 100, 500, 1000].map(v => B + 'chips/c' + v + '.webp'), B + 'mesa.jpg', B + 'mesa-v.jpg', B + 'mesa-h.jpg', B + 'a0.jpg', B + 'a1.jpg', B + 'a2.jpg', B + 'a3.jpg', B + 'a4.jpg', B + 'a5.jpg', ...[6, 7, 8, 9, 10, 11].map(n => B + 'a' + n + '.jpg'), B + 'piratas.jpg', B + 'navio.jpg', B + 'cards/Js.jpg', B + 'cards/Jh.jpg', B + 'cards/Jc.jpg', B + 'cards/Jd.jpg', B + 'cards/Qs.jpg', B + 'cards/Qh.jpg', B + 'cards/Qc.jpg', B + 'cards/Qd.jpg', B + 'cards/Ks.jpg', B + 'cards/Kh.jpg', B + 'cards/Kc.jpg', B + 'cards/Kd.jpg'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => Promise.allSettled(SHELL.map(u => c.add(u))))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== 'GET' || u.hostname.endsWith('supabase.co')) return;
  const keep = u.origin === location.origin || /fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net/.test(u.hostname);
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => { const cl = r.clone(); caches.open(C).then(c => c.put(HOME, cl)); return r; }).catch(() => caches.match(HOME)));
    return;
  }
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(r => { if (r.ok && keep) { const cl = r.clone(); caches.open(C).then(c => c.put(req, cl)); } return r; });
    return hit ? (net.catch(() => {}), hit) : net;
  }));
});
