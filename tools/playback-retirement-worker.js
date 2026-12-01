// Compatibility at the former app-owned offline-worker.js URL. Stop serving
// pinned companion HTML without touching private IDB, settings or map caches.
const base = new URL('./',self.location.href);
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== base.origin ||
      !url.pathname.startsWith(base.pathname)) return;
  const path = url.pathname.slice(base.pathname.length);
  if (path === 'explore.html') {
    event.respondWith(Promise.resolve(Response.redirect(base.href,302)));
  } else if (event.request.mode === 'navigate' || path === '' || path === 'index.html') {
    event.respondWith(fetch(event.request,{cache:'no-store'}).catch(()=>new Response(
      'Playback needs a connection to load. Reconnect and reload.',
      {status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}})));
  }
  // All other fetches use normal HTTP/SDK caching, never the legacy shell pack.
});
