// 휴대폰 앱(PWA): http 로 들어오면 https 로 이동, 인증서 내려받기·sw.js 캐시 설정 — 임시 SQLite DB 사용
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-pwa-'));
process.env.DB_CLIENT = 'sqlite';
process.env.DATA_DIR = tmp;
process.env.SESSION_SECRET = 'test';

let server, port;
before(async () => {
  const { prepareDb } = await import('../src/migrate.js');
  const { createApp, httpAndHttps } = await import('../src/index.js');
  await prepareDb();
  fs.writeFileSync(path.join(tmp, 'https-root.cer'), 'CERT');
  // https 쪽은 이 시험에서 쓰지 않으므로 빈 서버로 대신함 (http 로 들어온 요청만 확인)
  server = httpAndHttps(http.createServer(), createApp()).listen(0);
  await new Promise(r => server.once('listening', r));
  port = server.address().port;
});
after(async () => {
  server.close();
  const { db } = await import('../src/db.js');
  await db.destroy();
});

const get = p => new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: p, agent: false, headers: { host: `192.168.0.7:${port}`, connection: 'close' } }, r => {
  let body = ''; r.on('data', c => { body += c; }); r.on('end', () => res({ status: r.statusCode, headers: r.headers, body }));
}).on('error', rej));

test('http 주소로 들어오면 같은 주소의 https 로 이동', async () => {
  const r = await get('/projects/3/gantt');
  assert.equal(r.status, 301);
  assert.equal(r.headers.location, `https://192.168.0.7:${port}/projects/3/gantt`);
});

test('사내 인증서는 http 로도 내려받을 수 있음', async () => {
  const r = await get('/ca.crt');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /x509/);
  assert.equal(r.body, 'CERT');
});
