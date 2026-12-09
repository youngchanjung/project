// 휴대폰 앱(PWA): 서비스 워커 등록, 새 버전 알림, 홈 화면 설치
// 서비스 워커는 https 주소(또는 localhost)에서만 동작함. http 로 접속하면 그냥 웹 화면으로 씀
import { useEffect, useState } from 'react';

const state = { installEvt: null, waiting: null, reg: null };
const emit = () => window.dispatchEvent(new Event('pwa-state'));

export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
export const platform = () => {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
};
export const canUseSW = () => 'serviceWorker' in navigator && window.isSecureContext;

export function registerPWA() {
  // 크롬·엣지: 설치 창을 띄울 수 있을 때 받아 둠 (앱 설치 버튼에서 사용)
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); state.installEvt = e; emit(); });
  window.addEventListener('appinstalled', () => { state.installEvt = null; emit(); });
  if (!canUseSW() || import.meta.env.DEV) return;
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      state.reg = reg;
      const watch = w => w && w.addEventListener('statechange', () => {
        // 이미 앱을 쓰던 중에 새 버전이 준비되면 '새로 고침' 안내
        if (w.state === 'installed' && navigator.serviceWorker.controller) { state.waiting = w; emit(); }
      });
      if (reg.waiting && navigator.serviceWorker.controller) { state.waiting = reg.waiting; emit(); }
      reg.addEventListener('updatefound', () => watch(reg.installing));
      // 앱을 다시 열거나 화면으로 돌아올 때 새 버전 확인
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
      setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
    } catch (e) { console.warn('service worker registration failed', e); }
  });
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded && state.applying) { reloaded = true; location.reload(); } });
}

export function applyUpdate() {
  if (!state.waiting) return location.reload();
  state.applying = true;
  state.waiting.postMessage('skip-waiting');
}

export async function promptInstall() {
  const e = state.installEvt;
  if (!e) return false;
  e.prompt();
  const r = await e.userChoice.catch(() => null);
  state.installEvt = null; emit();
  return r?.outcome === 'accepted';
}

// 로그아웃할 때 휴대폰에 저장해 둔 조회 내용 지우기
export function clearApiCache() {
  try { navigator.serviceWorker?.controller?.postMessage('clear-api'); } catch {}
}

export function usePWA() {
  const [, set] = useState(0);
  useEffect(() => { const h = () => set(n => n + 1); window.addEventListener('pwa-state', h); return () => window.removeEventListener('pwa-state', h); }, []);
  return { canInstall: !!state.installEvt, updateReady: !!state.waiting, standalone: isStandalone(), secure: window.isSecureContext };
}
