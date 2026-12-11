/* =====================================================================
   Xadrez de Guerra · Service Worker (PWA)
   - Guarda o jogo no aparelho: abre e joga contra o computador sem internet.
   - Página e scripts: rede primeiro (pega atualização), cache se estiver offline.
   - Imagens (peças, arena, tabuleiro): cache primeiro (rápido, já versionadas com ?v=).
   - Supabase, CDN do online e campeonatos: nunca são guardados (sempre rede).
   Para forçar todos os aparelhos a baixar tudo de novo, mude VERSAO.
   ===================================================================== */
const VERSAO = 'xg-v31';
const ESSENCIAIS = [
  '/', '/index.html', '/config.js', '/multiplayer.js', '/campeonato.js', '/manifest.webmanifest', '/termos.html',
  '/arena.jpg', '/pedestal.webp', '/g-light.jpg', '/g-dark.jpg', '/g-frame.jpg',
  '/icons/icon-192.png', '/icons/icon-512.png',
  ...['resign','draw','undo','audio','music','cam','settings','install','online','torneio','new'].map(n => `/icons/menu/${n}.webp`),
  ...['w', 'b'].flatMap(c => ['P', 'N', 'B', 'R', 'Q', 'K'].map(t => `/pieces/${c}${t}.png`)),
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSAO)
      .then((c) => Promise.allSettled(ESSENCIAIS.map((u) => c.add(new Request(u, { cache: 'reload' })))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== VERSAO).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const ehImagem = (url) => /\.(png|jpe?g|webp|gif|svg)$/i.test(url.pathname);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase, CDN, fontes: direto na rede
  if (url.pathname === '/poker' || url.pathname.startsWith('/poker/')) return; // Poker Cadernex tem o próprio service worker

  if (ehImagem(url)) {
    // cache primeiro; as peças têm ?v= na URL, então a versão nova vira outra entrada
    e.respondWith(
      caches.match(req, { ignoreSearch: false }).then((hit) => hit ||
        fetch(req).then((res) => {
          if (res.ok) { const cp = res.clone(); caches.open(VERSAO).then((c) => c.put(req, cp)); }
          return res;
        }).catch(() => caches.match(req, { ignoreSearch: true })))
    );
    return;
  }

  // páginas e scripts: rede primeiro, com o cache de reserva (funciona sem internet)
  e.respondWith(
    fetch(req).then((res) => {
      // só guarda como página inicial a própria página do xadrez (nunca outra página do site)
      const ehHome = url.pathname === '/' || url.pathname === '/index.html';
      if (res.ok && ((req.mode === 'navigate' && ehHome) || (req.mode !== 'navigate' && /\.(js|html|webmanifest)$/.test(url.pathname)))) {
        const cp = res.clone(); caches.open(VERSAO).then((c) => c.put(req.mode === 'navigate' ? '/' : req, cp));
      }
      return res;
    }).catch(async () => (await caches.match(req, { ignoreSearch: true })) ||
      (req.mode === 'navigate' ? caches.match('/') : Response.error()))
  );
});
