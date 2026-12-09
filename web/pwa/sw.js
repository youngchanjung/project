/* Integra Schedule Management — 서비스 워커 (휴대폰 앱·PWA)
 * npm run build 때 web/dist/sw.js 로 만들어짐 (__VERSION__·__ASSETS__ 자리에 이번 빌드 값이 들어감)
 * - 앱 껍데기(화면 파일): 미리 저장해 두고 바로 띄움. 새 빌드가 나오면 버전이 바뀌어 새로 받음
 * - /api: 항상 네트워크 먼저. 연결이 끊겼을 때만 마지막으로 받은 내용(조회)을 보여 줌
 * - 로그인·첨부·녹음·내려받기 등은 저장하지 않음
 */
const VERSION = '__VERSION__';
const SHELL = `shell-${VERSION}`;
const API = 'api-v1';
const ASSETS = __ASSETS__;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(['/', ...ASSETS])));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

// 화면에서 '새로 고침'을 누르면 기다리던 새 버전을 바로 적용
self.addEventListener('message', e => {
  if (e.data === 'skip-waiting') self.skipWaiting();
  if (e.data === 'clear-api') e.waitUntil(caches.delete(API)); // 로그아웃 때 저장해 둔 조회 내용 지우기
});

// 저장해 둘 조회 API (작고 자주 보는 것만). 로그인·첨부·녹음·엑셀·백업 등은 제외
const API_SKIP = /^\/api\/(auth|backup|m365|translate)|\/(attachments|audio|import|export|photos?)(\/|\.|$)/;

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 화면 이동(주소 입력·새로 고침): 네트워크 먼저, 안 되면 저장해 둔 앱 껍데기
  if (req.mode === 'navigate') {
    if (url.pathname.startsWith('/api') || url.pathname.startsWith('/ics')) return;
    e.respondWith(fetch(req).catch(async () => (await caches.match('/', { cacheName: SHELL })) || Response.error()));
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    if (API_SKIP.test(url.pathname)) return;
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
          const c = await caches.open(API); c.put(req, res.clone());
        }
        return res;
      } catch (err) {
        const hit = await caches.match(req, { cacheName: API });
        if (hit) return hit;
        throw err;
      }
    })());
    return;
  }

  // 빌드 파일(/assets, 이름에 해시가 있어 내용이 바뀌면 이름도 바뀜)·아이콘: 저장본 먼저
  if (url.pathname.startsWith('/assets/') || /\.(png|svg|ico|webmanifest|woff2?)$/.test(url.pathname)) {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) { const c = await caches.open(SHELL); c.put(req, res.clone()); }
      return res;
    })());
  }
});
