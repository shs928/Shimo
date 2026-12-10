/* 拾墨 Service Worker：HTML 导航网络优先（避免发版后旧索引白屏），哈希静态资源缓存优先，绝不缓存 /api。 */
const CACHE = 'shimo-static-v3'
const PRECACHE = ['/manifest.webmanifest', '/icon.svg']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) return
  if (event.request.method !== 'GET') return

  // HTML 导航与首页始终网络优先，仅离线时回退缓存
  if (event.request.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(
      fetch(event.request)
        .then((resp) => {
          if (resp.ok) {
            const copy = resp.clone()
            caches.open(CACHE).then((cache) => cache.put(event.request, copy))
          }
          return resp
        })
        .catch(() => caches.match(event.request)),
    )
    return
  }

  // 带内容哈希的构建产物 /assets/* 缓存优先（仅缓存成功响应）
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(event.request).then((hit) => hit || fetch(event.request).then((resp) => {
        if (resp.ok) {
          const copy = resp.clone()
          caches.open(CACHE).then((cache) => cache.put(event.request, copy))
        }
        return resp
      })),
    )
  }
})
