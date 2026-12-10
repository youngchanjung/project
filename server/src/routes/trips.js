// 출장 (12/10): 국내/해외 출장, 연결 프로젝트, 출장자, Agenda·세부 일정·회의·사진·비용
// 보기: 직원 전체 (외부 협력자 제외, 비용 포함 — 12/10 사용자 결정). 고치기: 만든 사람·출장자·관리자. 기록용(신청·승인 절차 없음)
import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import { config } from '../config.js';
import { ah, HttpError, now, audit, insertId, isDate } from '../util.js';
import { requireLogin } from '../auth.js';
import { features } from '../m365.js';
import { scheduleTripSync } from '../outlookTrips.js';

export const tripsRouter = Router();
tripsRouter.use(requireLogin);
// 출장을 바꾸면 몇 초 뒤 출장자 Outlook 달력 맞추기 (M365 설정이 없으면 아무 일도 안 함)
tripsRouter.use((req, res, next) => {
  const fromPath = Number(req.path.match(/^\/(\d+)/)?.[1]);
  if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400) scheduleTripSync(fromPath || Number(res.locals.tripId)); });
  next();
});

export const TRIP_ITEM_KINDS = ['이동', '방문', '회의', '숙박', '식사', '기타'];
export const EXPENSE_CATS = ['항공', '숙박', '교통', '식비', '접대', '기타'];
export const CURRENCIES = ['KRW', 'VND', 'USD', 'EUR', 'JPY', 'CNY'];

const tripDir = id => path.join(config.attachDir, 'trips', String(id));
const tmpDir = () => path.join(config.attachDir, 'tmp');
const upload = multer({
  storage: multer.diskStorage({ destination: (_req, _f, cb) => { fs.mkdirSync(tmpDir(), { recursive: true }); cb(null, tmpDir()); } }),
  limits: { fileSize: config.maxAttachMB * 1024 * 1024, files: 20 },
  defParamCharset: 'utf8'
});
const BLOCK = ['.exe', '.bat', '.cmd', '.com', '.msi', '.ps1', '.vbs', '.js', '.jar', '.scr', '.html', '.htm', '.svg'];
const IMG = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.bmp'];
const isImg = f => IMG.includes(path.extname(f.file).toLowerCase()) || String(f.mime || '').startsWith('image/');

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const str = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);
const optTime = (v, label) => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (!TIME.test(v)) throw new HttpError(400, `${label}: 시각 형식(HH:MM)이 아닙니다.`);
  return v;
};
const needDate = (v, label) => { if (!isDate(v)) throw new HttpError(400, `${label}: 날짜 형식(YYYY-MM-DD)이 아닙니다.`); return v; };

async function loadTrip(id) {
  const t = await db('trips').where({ id: Number(id) }).first();
  if (!t) throw new HttpError(404, '출장을 찾을 수 없습니다.');
  return t;
}
async function memberIds(tripId) {
  return (await db('trip_members').where({ trip_id: tripId })).map(m => m.user_id);
}
// 고칠 수 있는 사람: 관리자, 만든 사람, 출장자
async function rights(user, trip, mem) {
  const m = mem || await memberIds(trip.id);
  const edit = user.role === 'admin' || trip.created_by === user.id || m.includes(user.id);
  return { edit, cost: true }; // 비용도 전 직원 공개 (12/10)
}
async function needEdit(req, trip) {
  const r = await rights(req.user, trip);
  if (!r.edit) throw new HttpError(403, '출장자·작성자·관리자만 수정할 수 있습니다.');
  return r;
}
const touch = id => db('trips').where({ id }).update({ updated_at: now() });

// 출장 기본 정보 검사 (새로 만들 때 all=true)
async function tripFields(b, all, cur = {}) {
  const up = {};
  if (all || b.title !== undefined) { up.title = str(b.title, 200); if (!up.title) throw new HttpError(400, '출장 제목을 입력하세요.'); }
  if (all || b.kind !== undefined) { up.kind = b.kind === 'overseas' ? 'overseas' : 'domestic'; }
  if (b.country !== undefined) up.country = str(b.country, 100);
  if (b.city !== undefined) up.city = str(b.city, 200);
  if (all || b.start !== undefined) up.start = needDate(b.start, '출발일');
  if (all || b.end !== undefined) up.end = needDate(b.end, '복귀일');
  const s = up.start ?? cur.start, e = up.end ?? cur.end;
  if (s && e && e < s) throw new HttpError(400, '복귀일이 출발일보다 빠릅니다.');
  if (b.project_id !== undefined) {
    up.project_id = b.project_id ? Number(b.project_id) : null;
    if (up.project_id && !(await db('projects').where({ id: up.project_id }).first())) throw new HttpError(400, '프로젝트를 찾을 수 없습니다.');
  }
  if (b.purpose !== undefined) up.purpose = str(b.purpose, 5000);
  if (b.note !== undefined) up.note = str(b.note, 5000);
  if (b.cancelled !== undefined) up.cancelled = !!b.cancelled;
  if (b.outlook !== undefined) up.outlook = !!b.outlook;
  if ((up.kind ?? cur.kind) === 'domestic' && (all || b.kind !== undefined)) up.country = null;
  return up;
}
async function setMembers(tripId, ids) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter(Boolean))];
  const ok = list.length ? (await db('users').whereIn('id', list).select('id')).map(u => u.id) : [];
  await db('trip_members').where({ trip_id: tripId }).del();
  for (const uid of ok) await db('trip_members').insert({ trip_id: tripId, user_id: uid });
}

// 목록: ?from=&to= (기간이 겹치는 출장), ?project_id=
tripsRouter.get('/', ah(async (req, res) => {
  const q = db('trips');
  if (isDate(req.query.from)) q.where('end', '>=', req.query.from);
  if (isDate(req.query.to)) q.where('start', '<=', req.query.to);
  if (req.query.project_id) q.where({ project_id: Number(req.query.project_id) });
  const trips = await q.orderBy([{ column: 'start', order: 'desc' }, { column: 'id', order: 'desc' }]);
  const ids = trips.map(t => t.id);
  const pick = async table => (ids.length ? db(table).whereIn('trip_id', ids) : []);
  const [mems, agenda, items, meetings, exps, files] = await Promise.all([pick('trip_members'), pick('trip_agenda'), pick('trip_items'), pick('trip_meetings'), pick('trip_expenses'), pick('trip_files')]);
  const users = new Map((await db('users').select('id', 'name')).map(u => [u.id, u.name]));
  const projects = new Map((await db('projects').select('id', 'name', 'category')).map(p => [p.id, p]));
  const count = (l, id) => l.filter(x => x.trip_id === id).length;
  const out = [];
  for (const t of trips) {
    const m = mems.filter(x => x.trip_id === t.id).map(x => x.user_id);
    const r = await rights(req.user, t, m);
    const totals = {};
    if (r.cost) for (const e of exps.filter(x => x.trip_id === t.id)) totals[e.currency] = (totals[e.currency] || 0) + Number(e.amount);
    out.push({
      ...t, cancelled: !!t.cancelled,
      members: m.map(id => ({ id, name: users.get(id) || '?' })),
      project: t.project_id ? projects.get(t.project_id) || null : null,
      created_by_name: users.get(t.created_by) || null,
      counts: { agenda: count(agenda, t.id), items: count(items, t.id), meetings: count(meetings, t.id), photos: count(files, t.id) },
      totals: r.cost ? totals : null, can: r
    });
  }
  res.json(out);
}));

tripsRouter.post('/', ah(async (req, res) => {
  const up = await tripFields(req.body || {}, true);
  const id = await insertId(db, 'trips', { ...up, created_by: req.user.id, created_at: now(), updated_at: now() });
  res.locals.tripId = id;
  const mem = Array.isArray(req.body.members) && req.body.members.length ? req.body.members : [req.user.id];
  await setMembers(id, mem);
  await audit(null, { user: req.user, projectId: up.project_id || null, entity: 'trip', entityId: id, action: 'create', label: up.title });
  res.json(await detail(req, id));
}));

async function detail(req, id) {
  const t = await loadTrip(id);
  const m = await memberIds(t.id);
  const r = await rights(req.user, t, m);
  const users = new Map((await db('users').select('id', 'name')).map(u => [u.id, u.name]));
  const [agenda, items, meetings, expenses, files] = await Promise.all([
    db('trip_agenda').where({ trip_id: t.id }).orderBy([{ column: 'sort' }, { column: 'id' }]),
    db('trip_items').where({ trip_id: t.id }).orderBy([{ column: 'date' }, { column: 'start_time' }, { column: 'id' }]),
    db('trip_meetings').where({ trip_id: t.id }).orderBy([{ column: 'date' }, { column: 'time' }, { column: 'id' }]),
    r.cost ? db('trip_expenses').where({ trip_id: t.id }).orderBy([{ column: 'date' }, { column: 'id' }]) : [],
    db('trip_files').where({ trip_id: t.id }).orderBy([{ column: 'taken_on', order: 'desc' }, { column: 'id', order: 'desc' }])
  ]);
  const project = t.project_id ? await db('projects').where({ id: t.project_id }).select('id', 'name', 'category').first() : null;
  // Outlook 연동 상태: 사서함(출장자)별 올린 일정 수·실패
  const links = await db('trip_m365_links').where({ trip_id: t.id });
  const mails = new Map((await db('users').whereIn('id', m.length ? m : [0]).select('id', 'name', 'email')).map(u => [u.id, u]));
  const outlook = {
    enabled: features().outlook, on: !!t.outlook,
    people: m.map(uid => { const u = mails.get(uid); const ls = links.filter(l => u?.email && l.mailbox === u.email);
      return { id: uid, name: u?.name || '?', email: !!u?.email, events: ls.filter(l => l.event_id && !l.error).length, error: ls.find(l => l.error)?.error || null }; })
  };
  return {
    outlook,
    trip: { ...t, cancelled: !!t.cancelled, outlook: !!t.outlook, created_by_name: users.get(t.created_by) || null },
    members: m.map(uid => ({ id: uid, name: users.get(uid) || '?' })), project,
    agenda: agenda.map(a => ({ ...a, done: !!a.done })), items, meetings,
    expenses: r.cost ? expenses.map(e => ({ ...e, amount: Number(e.amount), paid_by_name: users.get(e.paid_by) || null })) : null,
    // 비용을 볼 수 없는 사람에게는 영수증도 숨김
    files: files.filter(f => r.cost || !f.expense_id).map(f => ({ ...f, image: isImg(f), created_by_name: users.get(f.created_by) || null })),
    can: r
  };
}
tripsRouter.get('/:id', ah(async (req, res) => { res.json(await detail(req, req.params.id)); }));

tripsRouter.patch('/:id', ah(async (req, res) => {
  const t = await loadTrip(req.params.id);
  await needEdit(req, t);
  const up = await tripFields(req.body || {}, false, t);
  if (Object.keys(up).length) await db('trips').where({ id: t.id }).update({ ...up, updated_at: now() });
  if (req.body.members !== undefined) {
    if (!req.body.members?.length) throw new HttpError(400, '출장자를 한 명 이상 고르세요.');
    await setMembers(t.id, req.body.members);
  }
  await audit(null, { user: req.user, projectId: (up.project_id ?? t.project_id) || null, entity: 'trip', entityId: t.id, action: 'update', label: up.title || t.title });
  res.json(await detail(req, t.id));
}));

tripsRouter.delete('/:id', ah(async (req, res) => {
  const t = await loadTrip(req.params.id);
  if (req.user.role !== 'admin' && t.created_by !== req.user.id) throw new HttpError(403, '만든 사람이나 관리자만 출장을 지울 수 있습니다.');
  await db('trips').where({ id: t.id }).del();
  fs.rmSync(tripDir(t.id), { recursive: true, force: true });
  await audit(null, { user: req.user, projectId: t.project_id || null, entity: 'trip', entityId: t.id, action: 'delete', label: t.title });
  res.json({ ok: true });
}));

// ── Agenda·세부 일정·회의·비용: 같은 방식의 추가/수정/삭제 ──
const SUBS = {
  agenda: {
    table: 'trip_agenda',
    async fields(b, all, trip) {
      const up = {};
      if (all || b.title !== undefined) { up.title = str(b.title, 300); if (!up.title) throw new HttpError(400, '안건 제목을 입력하세요.'); }
      if (b.detail !== undefined) up.detail = str(b.detail, 5000);
      if (b.result !== undefined) up.result = str(b.result, 5000);
      if (b.done !== undefined) up.done = !!b.done;
      if (all) { const mx = await db('trip_agenda').where({ trip_id: trip.id }).max('sort as m').first(); up.sort = (Number(mx?.m) || 0) + 1; }
      return up;
    }
  },
  items: {
    table: 'trip_items',
    async fields(b, all) {
      const up = {};
      if (all || b.date !== undefined) up.date = needDate(b.date, '날짜');
      const st = optTime(b.start_time, '시작 시각'), et = optTime(b.end_time, '끝 시각');
      if (st !== undefined) up.start_time = st;
      if (et !== undefined) up.end_time = et;
      if (all || b.kind !== undefined) up.kind = TRIP_ITEM_KINDS.includes(b.kind) ? b.kind : '기타';
      if (all || b.title !== undefined) { up.title = str(b.title, 300); if (!up.title) throw new HttpError(400, '일정 내용을 입력하세요.'); }
      if (b.place !== undefined) up.place = str(b.place, 300);
      if (b.note !== undefined) up.note = str(b.note, 5000);
      return up;
    }
  },
  meetings: {
    table: 'trip_meetings',
    async fields(b, all, trip) {
      const up = {};
      if (all || b.date !== undefined) up.date = needDate(b.date, '날짜');
      const tm = optTime(b.time, '시각'); if (tm !== undefined) up.time = tm;
      if (all || b.title !== undefined) { up.title = str(b.title, 300); if (!up.title) throw new HttpError(400, '회의 제목을 입력하세요.'); }
      if (b.place !== undefined) up.place = str(b.place, 300);
      if (b.attendees !== undefined) up.attendees = str(b.attendees, 2000);
      if (b.agenda_id !== undefined) {
        up.agenda_id = b.agenda_id ? Number(b.agenda_id) : null;
        if (up.agenda_id && !(await db('trip_agenda').where({ id: up.agenda_id, trip_id: trip.id }).first())) throw new HttpError(400, '안건을 찾을 수 없습니다.');
      }
      if (b.content !== undefined) up.content = str(b.content, 20000);
      if (b.decisions !== undefined) up.decisions = str(b.decisions, 10000);
      return up;
    }
  },
  expenses: {
    table: 'trip_expenses',
    cost: true,
    async fields(b, all) {
      const up = {};
      if (all || b.date !== undefined) up.date = needDate(b.date, '날짜');
      if (all || b.category !== undefined) up.category = EXPENSE_CATS.includes(b.category) ? b.category : '기타';
      if (b.description !== undefined) up.description = str(b.description, 300);
      if (all || b.amount !== undefined) {
        const n = Number(String(b.amount ?? '').replace(/,/g, ''));
        if (!isFinite(n) || n < 0 || String(b.amount ?? '').trim() === '') throw new HttpError(400, '금액을 숫자로 입력하세요.');
        up.amount = Math.round(n * 100) / 100;
      }
      if (all || b.currency !== undefined) { const c = String(b.currency || 'KRW').toUpperCase(); if (!/^[A-Z]{3}$/.test(c)) throw new HttpError(400, '통화 코드가 올바르지 않습니다.'); up.currency = c; }
      if (b.paid_by !== undefined) up.paid_by = b.paid_by ? Number(b.paid_by) : null;
      return up;
    }
  }
};
const subOf = name => { const s = SUBS[name]; if (!s) throw new HttpError(404, '없는 API입니다.'); return s; };

// Agenda 순서 바꾸기: { ids: [...] }
tripsRouter.put('/:id/agenda/order', ah(async (req, res) => {
  const t = await loadTrip(req.params.id);
  await needEdit(req, t);
  const ids = (req.body.ids || []).map(Number);
  for (const [i, aid] of ids.entries()) await db('trip_agenda').where({ id: aid, trip_id: t.id }).update({ sort: i + 1 });
  await touch(t.id);
  res.json(await detail(req, t.id));
}));

// ── 사진·파일 ──
async function loadFile(req) {
  const t = await loadTrip(req.params.id);
  const f = await db('trip_files').where({ id: Number(req.params.fid), trip_id: t.id }).first();
  if (!f) throw new HttpError(404, '첨부 파일을 찾을 수 없습니다.');
  if (f.expense_id && !(await rights(req.user, t)).cost) throw new HttpError(404, '첨부 파일을 찾을 수 없습니다.');
  return { t, f };
}
tripsRouter.get('/:id/files/:fid/file', ah(async (req, res) => {
  const { t, f } = await loadFile(req);
  const p = path.join(tripDir(t.id), f.file);
  if (!fs.existsSync(p)) throw new HttpError(404, '파일이 서버에 없습니다.');
  const disp = req.query.download ? 'attachment' : (isImg(f) || /pdf$/i.test(f.file) ? 'inline' : 'attachment');
  res.sendFile(p, { headers: { 'Content-Disposition': `${disp}; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400' } });
}));
// 올리기. multipart: files[] + note, taken_on, expense_id, meeting_id
tripsRouter.post('/:id/files', upload.array('files', 20), ah(async (req, res) => {
  const files = req.files || [];
  try {
    const t = await loadTrip(req.params.id);
    await needEdit(req, t);
    if (!files.length) throw new HttpError(400, '올릴 파일을 고르세요.');
    for (const f of files) { const ext = path.extname(f.originalname || '').toLowerCase(); if (BLOCK.includes(ext)) throw new HttpError(400, `${ext} 형식은 올릴 수 없습니다.`); }
    const expenseId = req.body.expense_id ? Number(req.body.expense_id) : null;
    const meetingId = req.body.meeting_id ? Number(req.body.meeting_id) : null;
    if (expenseId && !(await db('trip_expenses').where({ id: expenseId, trip_id: t.id }).first())) throw new HttpError(400, '비용 항목을 찾을 수 없습니다.');
    if (meetingId && !(await db('trip_meetings').where({ id: meetingId, trip_id: t.id }).first())) throw new HttpError(400, '회의를 찾을 수 없습니다.');
    const takenOn = isDate(req.body.taken_on) ? req.body.taken_on : new Date().toISOString().slice(0, 10);
    const note = str(req.body.note, 300);
    fs.mkdirSync(tripDir(t.id), { recursive: true });
    for (const f of files) {
      const ext = path.extname(f.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10);
      const id = await insertId(db, 'trip_files', {
        trip_id: t.id, expense_id: expenseId, meeting_id: meetingId, file: 'pending', name: (f.originalname || 'file').slice(0, 300),
        mime: String(f.mimetype || '').slice(0, 120), size: f.size, note, taken_on: takenOn, created_by: req.user.id, created_at: now()
      });
      const file = `${id}${ext}`;
      fs.renameSync(f.path, path.join(tripDir(t.id), file));
      await db('trip_files').where({ id }).update({ file });
    }
    await touch(t.id);
    res.json(await detail(req, t.id));
  } finally {
    for (const f of files) if (f.path && fs.existsSync(f.path)) fs.rmSync(f.path, { force: true });
  }
}));
tripsRouter.patch('/:id/files/:fid', ah(async (req, res) => {
  const { t, f } = await loadFile(req);
  await needEdit(req, t);
  const up = {};
  if (req.body.note !== undefined) up.note = str(req.body.note, 300);
  if (req.body.taken_on !== undefined) up.taken_on = needDate(req.body.taken_on, '촬영일');
  if (Object.keys(up).length) await db('trip_files').where({ id: f.id }).update(up);
  res.json(await detail(req, t.id));
}));
tripsRouter.delete('/:id/files/:fid', ah(async (req, res) => {
  const { t, f } = await loadFile(req);
  await needEdit(req, t);
  await db('trip_files').where({ id: f.id }).del();
  fs.rmSync(path.join(tripDir(t.id), f.file), { force: true });
  await touch(t.id);
  res.json(await detail(req, t.id));
}));

// 위의 /files 경로 뒤에 두어야 함 (/:id/:sub 가 files 를 가로채지 않게)
tripsRouter.post('/:id/:sub', ah(async (req, res) => {
  const s = subOf(req.params.sub);
  const t = await loadTrip(req.params.id);
  await needEdit(req, t);
  const up = await s.fields(req.body || {}, true, t);
  const sid = await insertId(db, s.table, { trip_id: t.id, ...up });
  await touch(t.id);
  res.json({ id: sid, ...(await detail(req, t.id)) });
}));
tripsRouter.patch('/:id/:sub/:sid', ah(async (req, res) => {
  const s = subOf(req.params.sub);
  const t = await loadTrip(req.params.id);
  await needEdit(req, t);
  const row = await db(s.table).where({ id: Number(req.params.sid), trip_id: t.id }).first();
  if (!row) throw new HttpError(404, '항목을 찾을 수 없습니다.');
  const up = await s.fields(req.body || {}, false, t);
  if (Object.keys(up).length) await db(s.table).where({ id: row.id }).update(up);
  await touch(t.id);
  res.json(await detail(req, t.id));
}));
tripsRouter.delete('/:id/:sub/:sid', ah(async (req, res) => {
  const s = subOf(req.params.sub);
  const t = await loadTrip(req.params.id);
  await needEdit(req, t);
  const n = await db(s.table).where({ id: Number(req.params.sid), trip_id: t.id }).del();
  if (!n) throw new HttpError(404, '항목을 찾을 수 없습니다.');
  await touch(t.id);
  res.json(await detail(req, t.id));
}));

// 프로젝트 화면용: 이 프로젝트에 연결된 출장 요약 (달력·간트·출장 탭)
export async function projectTrips(projectId) {
  const trips = await db('trips').where({ project_id: projectId }).orderBy('start');
  if (!trips.length) return [];
  const ids = trips.map(t => t.id);
  const mems = await db('trip_members as m').join('users as u', 'u.id', 'm.user_id').whereIn('m.trip_id', ids).select('m.trip_id', 'u.id', 'u.name');
  const n = async table => new Map((await db(table).whereIn('trip_id', ids).groupBy('trip_id').select('trip_id').count({ c: '*' })).map(r => [r.trip_id, Number(r.c)]));
  const [ag, it, mt, ph] = await Promise.all([n('trip_agenda'), n('trip_items'), n('trip_meetings'), n('trip_files')]);
  return trips.map(t => ({
    id: t.id, title: t.title, kind: t.kind, country: t.country, city: t.city, start: t.start, end: t.end, purpose: t.purpose, cancelled: !!t.cancelled,
    members: mems.filter(m => m.trip_id === t.id).map(m => ({ id: m.id, name: m.name })),
    counts: { agenda: ag.get(t.id) || 0, items: it.get(t.id) || 0, meetings: mt.get(t.id) || 0, photos: ph.get(t.id) || 0 }
  }));
}
