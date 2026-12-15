// Service worker: lưu sẵn các tệp của app để mở được khi không có mạng.
// Luôn ưu tiên bản mới trên mạng; chỉ dùng bản đã lưu khi mất mạng.
const CACHE = 'vithang-v4';
const FILES = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const isJson = url.pathname.endsWith('.json');
  const isPage = e.request.mode === 'navigate';
  e.respondWith(
    // Trang chính và các tệp .json luôn hỏi máy chủ (không dùng bộ nhớ đệm của trình duyệt)
    fetch(e.request, (isPage || isJson) ? { cache: 'no-store' } : undefined).then(r => {
      if (r.ok && !isJson) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(isPage ? './index.html' : e.request, copy)); }
      return r;
    }).catch(() => caches.match(isPage ? './index.html' : e.request).then(r => r || caches.match('./index.html')))
  );
});
