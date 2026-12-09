import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// 휴대폰 앱(PWA): 빌드가 끝나면 pwa/sw.js 에 이번 빌드의 파일 목록과 버전을 넣어 dist/sw.js 로 씀
function serviceWorker() {
  let outDir, sw = null;
  return {
    name: 'integra-sw',
    apply: 'build',
    configResolved(c) { outDir = path.resolve(c.root, c.build.outDir); },
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter(f => /\.(js|css)$/.test(f)).map(f => '/' + f).sort();
      const icons = ['/manifest.webmanifest', '/favicon-integra.png', '/integra-logo-navy.png', '/integra-logo-white.png', '/pwa-icon-192.png'];
      const version = crypto.createHash('sha1').update(files.join('|')).digest('hex').slice(0, 10);
      sw = { files: [...files, ...icons], version };
    },
    closeBundle() {
      if (!sw) return;
      const src = fs.readFileSync(path.resolve(outDir, '..', 'pwa', 'sw.js'), 'utf8');
      fs.writeFileSync(path.join(outDir, 'sw.js'), src.replace("'__VERSION__'", JSON.stringify(sw.version)).replace('= __ASSETS__;', `= ${JSON.stringify(sw.files)};`));
    }
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } }
});
