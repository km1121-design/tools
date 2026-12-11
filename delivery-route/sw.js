// 配送ルート管理のサービスワーカー
// ページ本体は「ネット優先」（更新がすぐ反映される）。電波が無いときは前回のものを表示する。
// 見た目・地図の部品は同梱（vendor/）。外のサイトのものは前回のものを先に使い、裏で新しいものを取りに行く。
const CACHE = 'delivery-route-v2';

self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(['./', './manifest.webmanifest', './vendor/app.css', './vendor/leaflet/leaflet.css', './vendor/leaflet/leaflet.js'])));
    self.skipWaiting();
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);

    // 地図の画像は数が多いので保存しない
    if (url.hostname.endsWith('tile.openstreetmap.org')) return;

    if (url.origin === self.location.origin) {
        event.respondWith(
            fetch(req)
                .then(res => {
                    if (res.ok) caches.open(CACHE).then(cache => cache.put(req, res.clone()));
                    return res;
                })
                .catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match('./')))
        );
        return;
    }

    event.respondWith(
        caches.match(req).then(hit => {
            const update = fetch(req)
                .then(res => {
                    if (res.ok || res.type === 'opaque') caches.open(CACHE).then(cache => cache.put(req, res.clone()));
                    return res;
                })
                .catch(() => hit);
            return hit || update;
        })
    );
});
