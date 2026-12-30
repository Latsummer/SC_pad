const CACHE_NAME = "xinghang-assistant-743a24d940171e88";
const APP_SHELL = [
  "./",
  "./index.html",
  "./blueprints.html",
  "./missions.html",
  "./freight.html",
  "./manifest.webmanifest",
  "./icons/icon.svg?v=xinghang-2",
  "./icons/sc-hub.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png?v=xinghang-2",
  "./site-config.js?v=7c201df761e5",
  "./missions/index.json?v=c595488697b0",
  "./missions/blueprint-sources.json?v=2bf8dfc71f6f",
  "./missions/blueprint-source-names.json?v=e9eb28908f69",
  "./missions.js?v=a37e7f40fc97",
  "./missions.css?v=602f9e8af833",
  "./theme.js?v=7c30c0eee6dd",
  "./styles.css?v=326c7cda1286",
  "./app.js?v=3df3430ff4a1",
  "./app-data.js?v=b1386f4125e2",
  "./blueprint-index.js?v=1aae87624953",
  "./blueprints-data.js?v=9bf4d58dd1a2",
  "./blueprint-locale.js?v=cec57180b189",
  "./blueprint-quality-model.js?v=5d610ec7d7c0",
  "./blueprint-quality.js?v=ce7e6394a32a",
  "./blueprints.js?v=eb79956dd381",
  "./freight-data.js?v=f2d17e73aa9e",
  "./freight-core.js?v=e6e931a86751",
  "./freight-ocr.js?v=344e5648e5d3",
  "./freight.js?v=46823937a76f",
  "./freight.css?v=f8f20385c5bd"
];

self.addEventListener("install", (event) => {
  const requests = APP_SHELL.map((path) =>
    new Request(new URL(path, self.registration.scope), { cache: "reload" })
  );
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(requests)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// App pages and content-versioned resources belong to this worker release.
// Never wait for the network when this exact release is already cached.
self.addEventListener("fetch", (event) => {
  const request=event.request;
  if(request.method!=="GET") return;
  const url=new URL(request.url);
  if(url.origin!==self.location.origin) return;
  const scope=new URL(self.registration.scope);
  if(!url.pathname.startsWith(scope.pathname)) return;
  const relative=url.pathname.slice(scope.pathname.length);
  const page=request.mode==='navigate' && ['', 'index.html','blueprints.html','missions.html','freight.html'].includes(relative);
  const immutable=/^[a-f0-9]{12}$/.test(url.searchParams.get('v') || '') || /details-[a-f0-9]+-[a-f0-9]+\.json$/.test(relative);
  // SC-Hub 两种入口共用离线副本，在线访问仍优先请求网络。
  const hubHome=request.mode==='navigate' && (relative==='sc-hub' || relative==='sc-hub/');
  const key=hubHome ? new URL('sc-hub/',scope).href : page ? new URL(relative || 'index.html',scope).href : request;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE_NAME);
    const cached=await cache.match(key);
    if(cached && (page || immutable)) return cached;
    try {
      const response=await fetch(request);
      if(response.ok) event.waitUntil(cache.put(key,response.clone()).catch(()=>{}));
      return response;
    } catch(error) {
      if(cached) return cached;
      // A missing mission page must not silently become the mineral home page.
      return Response.error();
    }
  })());
});
