// 출장: 기본 정보·출장자, Agenda·세부 일정·회의·비용 CRUD, 사진, 프로젝트 연계, 권한 — 임시 SQLite DB 사용
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-trips-'));
process.env.DB_CLIENT = 'sqlite';
process.env.DATA_DIR = tmp;
process.env.SESSION_SECRET = 'test';

let server, base;
const jar = { admin: '', kim: '' };
let who = 'admin';
async function call(method, url, body) {
  const opt = { method, headers: { cookie: jar[who] } };
  if (body instanceof FormData) opt.body = body;
  else if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const r = await fetch(base + '/api' + url, opt);
  const sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0];
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : await r.text() };
}

before(async () => {
  const { prepareDb } = await import('../src/migrate.js');
  const { createApp } = await import('../src/index.js');
  await prepareDb();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await call('POST', '/auth/setup', { username: 'admin', name: '관리자', password: 'admin1234' })).status, 200);
});
after(async () => {
  server.close();
  const { db } = await import('../src/db.js');
  await db.destroy();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('출장 만들기·하위 항목 CRUD·사진·프로젝트 연계·권한', async () => {
  who = 'admin';
  const kim = (await call('POST', '/users', { username: 'kim', name: '김출장', password: 'kim12345', role: 'user' })).body;
  const lee = (await call('POST', '/users', { username: 'lee', name: '이직원', password: 'lee12345', role: 'user' })).body;
  assert.ok(kim.id && lee.id);
  const p = (await call('POST', '/projects', { name: '하노이 현장', category: 'construction' })).body;

  // 검사: 복귀일이 출발일보다 빠르면 안 됨
  assert.equal((await call('POST', '/trips', { title: 'x', kind: 'overseas', start: '2026-12-20', end: '2026-12-18' })).status, 400);
  let r = await call('POST', '/trips', { title: '하노이 현장 점검', kind: 'overseas', country: '베트남', city: '하노이', start: '2026-12-15', end: '2026-12-18', project_id: p.id, members: [kim.id], purpose: '공정 점검' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = r.body.trip.id;
  assert.equal(r.body.trip.kind, 'overseas');
  assert.deepEqual(r.body.members.map(m => m.name), ['김출장']);

  // Agenda
  r = await call('POST', `/trips/${id}/agenda`, { title: '공정 회의', detail: '골조 지연 원인' });
  const a1 = r.body.id;
  r = await call('POST', `/trips/${id}/agenda`, { title: '자재 확인' });
  const a2 = r.body.id;
  r = await call('PUT', `/trips/${id}/agenda/order`, { ids: [a2, a1] });
  assert.deepEqual(r.body.agenda.map(a => a.title), ['자재 확인', '공정 회의']);
  r = await call('PATCH', `/trips/${id}/agenda/${a1}`, { result: '2주 만회 계획', done: true });
  assert.equal(r.body.agenda.find(a => a.id === a1).done, true);

  // 세부 일정: 시각 형식 검사, 날짜·시각 순 정렬
  assert.equal((await call('POST', `/trips/${id}/items`, { date: '2026-12-15', start_time: '25:00', title: 'x' })).status, 400);
  await call('POST', `/trips/${id}/items`, { date: '2026-12-16', start_time: '09:00', kind: '방문', title: '현장 방문', place: '하노이 현장' });
  r = await call('POST', `/trips/${id}/items`, { date: '2026-12-15', start_time: '08:30', end_time: '13:00', kind: '이동', title: '인천 → 하노이 VN417' });
  assert.deepEqual(r.body.items.map(i => i.date), ['2026-12-15', '2026-12-16']);
  const it = r.body.id;
  r = await call('DELETE', `/trips/${id}/items/${it}`);
  assert.equal(r.body.items.length, 1);

  // 회의 (안건 연결)
  r = await call('POST', `/trips/${id}/meetings`, { date: '2026-12-16', time: '14:00', title: '현지 공정 회의', attendees: '현장소장, 감리', agenda_id: a1, content: '지연 원인 논의', decisions: '주말 작업' });
  assert.equal(r.status, 200);
  const mt = r.body.id;
  assert.equal(r.body.meetings[0].agenda_id, a1);

  // 비용: 통화별
  r = await call('POST', `/trips/${id}/expenses`, { date: '2026-12-15', category: '항공', amount: '850,000', currency: 'KRW', paid_by: kim.id });
  assert.equal(r.body.expenses[0].amount, 850000);
  r = await call('POST', `/trips/${id}/expenses`, { date: '2026-12-16', category: '식비', amount: 450000, currency: 'vnd' });
  assert.equal(r.body.expenses[1].currency, 'VND');
  const ex = r.body.id;
  assert.equal((await call('POST', `/trips/${id}/expenses`, { date: '2026-12-16', amount: 'abc' })).status, 400);

  // 사진 (회의 사진·영수증)
  const fd = new FormData();
  fd.append('files', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), '현장.png');
  fd.append('note', '현장 전경'); fd.append('meeting_id', String(mt));
  r = await call('POST', `/trips/${id}/files`, fd);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.files[0].image, true);
  const fid = r.body.files[0].id;
  const fd2 = new FormData();
  fd2.append('files', new Blob(['x'], { type: 'image/jpeg' }), 'receipt.jpg'); fd2.append('expense_id', String(ex));
  r = await call('POST', `/trips/${id}/files`, fd2);
  assert.equal(r.body.files.length, 2);
  const bad = new FormData(); bad.append('files', new Blob(['x']), 'run.exe');
  assert.equal((await call('POST', `/trips/${id}/files`, bad)).status, 400);
  const got = await fetch(`${base}/api/trips/${id}/files/${fid}/file`, { headers: { cookie: jar.admin } });
  assert.equal(got.status, 200);

  // 목록·프로젝트 연계
  r = await call('GET', '/trips');
  assert.equal(r.body[0].project.name, '하노이 현장');
  assert.deepEqual(r.body[0].totals, { KRW: 850000, VND: 450000 });
  assert.equal(r.body[0].counts.photos, 2);
  r = await call('GET', `/projects/${p.id}/data`);
  assert.equal(r.body.trips.length, 1);
  assert.equal(r.body.trips[0].title, '하노이 현장 점검');
  assert.equal(r.body.trips[0].counts.meetings, 1);
  assert.equal((await call('GET', `/trips?project_id=${p.id + 99}`)).body.length, 0);

  // 권한: 출장자 김출장은 수정 가능, 이직원은 보기만 (비용 포함 전 직원 공개)
  who = 'kim';
  assert.equal((await call('POST', '/auth/login', { username: 'kim', password: 'kim12345' })).status, 200);
  r = await call('PATCH', `/trips/${id}`, { city: '하노이·하이퐁' });
  assert.equal(r.status, 200);
  assert.equal(r.body.trip.city, '하노이·하이퐁');
  assert.equal((await call('DELETE', `/trips/${id}`)).status, 403); // 지우기는 만든 사람·관리자
  who = 'lee';
  assert.equal((await call('POST', '/auth/login', { username: 'lee', password: 'lee12345' })).status, 200);
  r = await call('GET', `/trips/${id}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.can.edit, false);
  assert.equal(r.body.expenses.length, 2);
  assert.equal((await call('POST', `/trips/${id}/agenda`, { title: 'x' })).status, 403);
  assert.equal((await call('PATCH', `/trips/${id}`, { title: 'x' })).status, 403);

  // 삭제: 관리자 → 하위 항목·파일도 함께
  who = 'admin';
  assert.equal((await call('DELETE', `/trips/${id}/files/${fid}`)).status, 200);
  assert.equal((await call('DELETE', `/trips/${id}`)).status, 200);
  assert.equal((await call('GET', `/trips/${id}`)).status, 404);
  assert.equal(fs.existsSync(path.join(tmp, 'attachments', 'trips', String(id))), false);
});
