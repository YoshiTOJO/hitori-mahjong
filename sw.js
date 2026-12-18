// Service worker: keeps every file of the app on the device so it also plays offline.
// App code (pages, scripts, styles) is fetched fresh from the network whenever there is one,
// so a new version shows on the next visit; the large, unchanging files (AI model, engine,
// tile pictures) come straight from the device.
const CACHE = 'hitori-mahjong-v11';
const ASSETS = [
  './',
  'css/app.css',
  'engine/mikiri.js',
  'engine/mikiri.json',
  'engine/mikiri.wasm',
  'engine/worker.js',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'index.html',
  'js/bots.js',
  'js/engine.js',
  'js/human.js',
  'js/main.js',
  'js/mjai.js',
  'js/vendor/majiang.js',
  'js/view.js',
  'licenses/MODEL-LICENSE.txt',
  'licenses/Mikiri-MIT.txt',
  'licenses/NOTICE.txt',
  'licenses/majiang-MIT.txt',
  'manifest.webmanifest',
  'models/riichi-4p-2612.part0.wasm',
  'models/riichi-4p-2612.part1.wasm',
  'tiles/Chun.svg',
  'tiles/Haku.svg',
  'tiles/Hatsu.svg',
  'tiles/Man1.svg',
  'tiles/Man2.svg',
  'tiles/Man3.svg',
  'tiles/Man4.svg',
  'tiles/Man5-Dora.svg',
  'tiles/Man5.svg',
  'tiles/Man6.svg',
  'tiles/Man7.svg',
  'tiles/Man8.svg',
  'tiles/Man9.svg',
  'tiles/Nan.svg',
  'tiles/Pei.svg',
  'tiles/Pin1.svg',
  'tiles/Pin2.svg',
  'tiles/Pin3.svg',
  'tiles/Pin4.svg',
  'tiles/Pin5-Dora.svg',
  'tiles/Pin5.svg',
  'tiles/Pin6.svg',
  'tiles/Pin7.svg',
  'tiles/Pin8.svg',
  'tiles/Pin9.svg',
  'tiles/Shaa.svg',
  'tiles/Sou1.svg',
  'tiles/Sou2.svg',
  'tiles/Sou3.svg',
  'tiles/Sou4.svg',
  'tiles/Sou5-Dora.svg',
  'tiles/Sou5.svg',
  'tiles/Sou6.svg',
  'tiles/Sou7.svg',
  'tiles/Sou8.svg',
  'tiles/Sou9.svg',
  'tiles/Ton.svg',
];

const LARGE = /\/(models|tiles)\/|mikiri\.wasm$/;

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's own HTTP cache, so no stale copy is stored.
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (LARGE.test(new URL(req.url).pathname)) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
    return;
  }
  // Network first, with the saved copy as the offline fallback.
  e.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true })));
});
