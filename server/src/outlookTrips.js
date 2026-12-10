// 출장 → Outlook 일정 (앱 → Outlook 한 방향, 12/10)
// 출장자(메일 주소가 있는 직원)마다 그 사람 Outlook 달력에:
//  - 출장 기간: 종일 일정, '부재중(out of office)' 표시. 본문에 장소·목적·Agenda·세부 일정 요약과 앱 바로가기
//  - 시각을 넣은 세부 일정·회의: 그 시각에 일정 (출장지 시간대)
// 출장을 고치면 몇 초 뒤 그 출장만 다시 맞추고, 30분마다 전체를 다시 확인(실패한 것 재시도)
// 출장을 지우거나 취소하거나 'Outlook 달력에 넣기'를 끄면, 출장자에서 빠지면 그 Outlook 일정도 지움
import crypto from 'node:crypto';
import { db } from './db.js';
import { config } from './config.js';
import { features, createEvent, updateEvent, deleteEvent } from './m365.js';
import { addDays } from './schedule.js';
import { log } from './mailer.js';
import { now } from './util.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sha = o => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');
const plusHour = hm => { const [h, m] = hm.split(':').map(Number); return h >= 23 ? '23:59' : `${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };

// 출장지 시간대 (Windows 시간대 이름). 세부 일정의 시각은 출장지 현지 시각으로 봄. 모르는 나라는 M365_TIMEZONE 또는 한국
const TZ = [
  [/베트남|viet|태국|thai|인도네시아|indonesia|캄보디아|cambodia|라오스|laos/i, 'SE Asia Standard Time'],
  [/일본|japan/i, 'Tokyo Standard Time'],
  [/중국|china|홍콩|hong ?kong|대만|taiwan/i, 'China Standard Time'],
  [/싱가포르|singapore|말레이시아|malaysia|필리핀|philippines/i, 'Singapore Standard Time'],
  [/인도$|^india/i, 'India Standard Time'],
  [/아랍에미리트|uae|emirates|두바이|dubai/i, 'Arabian Standard Time'],
  [/사우디|saudi/i, 'Arab Standard Time'],
  [/독일|germany|프랑스|france/i, 'W. Europe Standard Time'],
  [/영국|united kingdom|england|london/i, 'GMT Standard Time']
];
export function tripTimeZone(t) {
  const home = config.m365.timeZone || 'Korea Standard Time';
  if (t.kind !== 'overseas') return home;
  const c = String(t.country || '').trim();
  return (TZ.find(([re]) => re.test(c)) || [])[1] || home;
}

// 이 출장이 들어가야 할 Outlook 일정들: key = `${kind}:${ref_id}|${mailbox}` → { kind, ref_id, mailbox, ev }
export function desiredTrip(trip, { members, items, meetings, agenda, project, users }) {
  const out = new Map();
  if (!trip || trip.cancelled || !trip.outlook) return out;
  const tz = tripTimeZone(trip);
  const place = [trip.kind === 'overseas' ? trip.country : null, trip.city].filter(Boolean).join(' · ');
  const link = config.publicUrl ? `${config.publicUrl.replace(/\/$/, '')}/trips/${trip.id}` : '';
  const names = members.map(id => users.get(id)?.name).filter(Boolean).join(', ');
  const tm = x => (x.start_time ? `${x.start_time}${x.end_time ? '~' + x.end_time : ''} ` : '');
  const days = [...new Set(items.map(i => i.date))].sort();
  const lines = [
    `<b>${trip.kind === 'overseas' ? '해외' : '국내'} 출장</b> · ${esc(trip.start)} ~ ${esc(trip.end)}${place ? ` · ${esc(place)}` : ''}`,
    names ? `출장자: ${esc(names)}` : '',
    project ? `프로젝트: ${esc(project.name)}` : '',
    trip.purpose ? `목적: ${esc(trip.purpose).replace(/\n/g, '<br>')}` : '',
    agenda.length ? `<b>Agenda</b><br>${agenda.map((a, i) => `${i + 1}. ${esc(a.title)}`).join('<br>')}` : '',
    days.length ? `<b>세부 일정</b><br>${days.map(d => `${esc(d)}<br>${items.filter(i => i.date === d).map(i => `&nbsp;&nbsp;${esc(tm(i))}[${esc(i.kind)}] ${esc(i.title)}${i.place ? ` @ ${esc(i.place)}` : ''}`).join('<br>')}`).join('<br>')}` : '',
    trip.note ? `메모: ${esc(trip.note).replace(/\n/g, '<br>')}` : '',
    link ? `<a href="${esc(link)}">일정관리에서 열기</a>` : '',
    '<span style="color:#8a93a6">R&amp;D 일정관리 출장에서 자동으로 만든 일정입니다. 앱에서 고치면 여기도 바뀝니다.</span>'
  ].filter(Boolean);
  const body = html => ({ contentType: 'HTML', content: html.map(l => `<p>${l}</p>`).join('') });
  const tag = `[출장] ${trip.title}`;
  const timed = (date, s, e) => ({ start: { dateTime: `${date}T${s}:00`, timeZone: tz }, end: { dateTime: `${date}T${e && e > s ? e : plusHour(s)}:00`, timeZone: tz } });
  const shortLink = link ? [`<a href="${esc(link)}">일정관리에서 열기</a>`] : [];
  for (const uid of members) {
    const u = users.get(uid);
    if (!u || !u.active || u.external || !u.email) continue;
    const mb = u.email;
    out.set(`trip:0|${mb}`, { kind: 'trip', ref_id: 0, mailbox: mb, ev: {
      subject: `✈ ${tag}`, body: body(lines),
      start: { dateTime: `${trip.start}T00:00:00`, timeZone: tz }, end: { dateTime: `${addDays(trip.end, 1)}T00:00:00`, timeZone: tz },
      isAllDay: true, showAs: 'oof', isReminderOn: false, location: { displayName: place }
    } });
    for (const i of items) {
      if (!i.start_time) continue;
      out.set(`item:${i.id}|${mb}`, { kind: 'item', ref_id: i.id, mailbox: mb, ev: {
        subject: `${i.title} (${tag})`, body: body([`[${esc(i.kind)}] ${esc(i.title)}`, i.note ? esc(i.note).replace(/\n/g, '<br>') : '', ...shortLink].filter(Boolean)),
        ...timed(i.date, i.start_time, i.end_time), isAllDay: false, showAs: i.kind === '숙박' ? 'free' : 'busy', location: { displayName: i.place || '' }
      } });
    }
    for (const m of meetings) {
      if (!m.time) continue;
      // 세부 일정에 같은 날·같은 시각의 '회의'가 이미 있으면 겹쳐 만들지 않음
      if (items.some(i => i.kind === '회의' && i.date === m.date && i.start_time === m.time)) continue;
      out.set(`meeting:${m.id}|${mb}`, { kind: 'meeting', ref_id: m.id, mailbox: mb, ev: {
        subject: `회의: ${m.title} (${tag})`,
        body: body([m.attendees ? `참석자: ${esc(m.attendees)}` : '', m.content ? esc(m.content).replace(/\n/g, '<br>') : '', ...shortLink].filter(Boolean)),
        ...timed(m.date, m.time, null), isAllDay: false, showAs: 'busy', location: { displayName: m.place || '' }
      } });
    }
  }
  return out;
}

async function apply(link, want, tripId, label) {
  try {
    if (!want) {
      if (link.event_id) await deleteEvent(link.mailbox, link.event_id);
      await db('trip_m365_links').where({ id: link.id }).del();
      return 'deleted';
    }
    const hash = sha(want.ev);
    if (link && link.hash === hash && link.event_id && !link.error) return 'same';
    let ev;
    if (link?.event_id) {
      try { ev = await updateEvent(link.mailbox, link.event_id, want.ev); }
      catch (e) { if (e.status !== 404) throw e; ev = null; } // Outlook 에서 지운 일정 → 다시 만듦
    }
    if (!ev) ev = await createEvent(want.mailbox, want.ev);
    const row = { event_id: ev?.id || link?.event_id, hash, synced_at: now(), error: null };
    if (link) await db('trip_m365_links').where({ id: link.id }).update(row);
    else await db('trip_m365_links').insert({ trip_id: tripId, kind: want.kind, ref_id: want.ref_id, mailbox: want.mailbox, ...row });
    return link ? 'updated' : 'created';
  } catch (e) {
    const msg = String(e.message).slice(0, 480);
    if (link) await db('trip_m365_links').where({ id: link.id }).update({ error: msg, hash: null, synced_at: now() });
    else if (want) await db('trip_m365_links').insert({ trip_id: tripId, kind: want.kind, ref_id: want.ref_id, mailbox: want.mailbox, error: msg, synced_at: now() });
    await log('outlook', false, `출장 ${label} (${want?.mailbox || link.mailbox}): ${msg}`);
    return 'error';
  }
}

// 출장 하나 맞추기. 결과 건수 {created, updated, deleted, same, error}
export async function syncTrip(id) {
  const r = { created: 0, updated: 0, deleted: 0, same: 0, error: 0 };
  if (!features().outlook) return r;
  const trip = await db('trips').where({ id }).first();
  const links = await db('trip_m365_links').where({ trip_id: id });
  let want = new Map();
  if (trip) {
    const [members, items, meetings, agenda, users] = await Promise.all([
      db('trip_members').where({ trip_id: id }).then(l => l.map(m => m.user_id)),
      db('trip_items').where({ trip_id: id }).orderBy([{ column: 'date' }, { column: 'start_time' }, { column: 'id' }]),
      db('trip_meetings').where({ trip_id: id }),
      db('trip_agenda').where({ trip_id: id }).orderBy([{ column: 'sort' }, { column: 'id' }]),
      db('users').select('id', 'name', 'email', 'active', 'external').then(l => new Map(l.map(u => [u.id, { ...u, active: !!u.active, external: !!u.external }])))
    ]);
    const project = trip.project_id ? await db('projects').where({ id: trip.project_id }).first() : null;
    want = desiredTrip({ ...trip, cancelled: !!trip.cancelled, outlook: !!trip.outlook }, { members, items, meetings, agenda, project, users });
  }
  const label = trip?.title || `#${id}`;
  const key = l => `${l.kind}:${l.ref_id}|${l.mailbox}`;
  const have = new Map(links.map(l => [key(l), l]));
  for (const [k, l] of have) if (!want.has(k)) r[await apply(l, null, id, label)]++;
  for (const [k, w] of want) r[await apply(have.get(k) || null, w, id, label)]++;
  if (r.created + r.updated + r.deleted) await log('outlook', true, `출장 ${label}: 만듦 ${r.created} · 고침 ${r.updated} · 지움 ${r.deleted}${r.error ? ` · 실패 ${r.error}` : ''}`);
  return r;
}

// 전체 확인 (30분마다·관리자 '다시 맞추기'). 지난 지 30일 넘은 출장은 다시 보내지 않음(지운 출장 정리는 함)
export async function syncAllTrips() {
  const sum = { created: 0, updated: 0, deleted: 0, same: 0, error: 0 };
  if (!features().outlook) return sum;
  const since = addDays(new Date().toISOString().slice(0, 10), -30);
  const ids = new Set((await db('trips').where('end', '>=', since).select('id')).map(x => x.id));
  for (const x of await db('trip_m365_links').distinct('trip_id')) {
    if (ids.has(x.trip_id)) continue;
    if (!(await db('trips').where({ id: x.trip_id }).first())) ids.add(x.trip_id); // 지운 출장
    else if (await db('trip_m365_links').where({ trip_id: x.trip_id }).whereNotNull('error').first()) ids.add(x.trip_id);
  }
  for (const id of ids) { const r = await runOne(id); for (const k in sum) sum[k] += r[k]; }
  return sum;
}

// 같은 출장을 동시에 두 번 돌리지 않음. 도는 중에 또 요청이 오면 끝난 뒤 한 번 더
const state = new Map();
async function runOne(id) {
  const s = state.get(id) || {};
  state.set(id, s);
  if (s.running) { s.again = true; return await s.running; }
  s.running = (async () => {
    let r;
    do { s.again = false; r = await syncTrip(id).catch(e => { console.error('출장 Outlook 동기화 실패', e.message); return { created: 0, updated: 0, deleted: 0, same: 0, error: 1 }; }); } while (s.again);
    return r;
  })();
  try { return await s.running; } finally { s.running = null; }
}
export function scheduleTripSync(id) {
  if (!features().outlook || !id) return;
  const s = state.get(id) || {};
  state.set(id, s);
  clearTimeout(s.timer);
  s.timer = setTimeout(() => { s.timer = null; runOne(id); }, Number(process.env.M365_SYNC_DELAY_MS ?? 3000));
  s.timer.unref?.();
}
export async function tripIdle() {
  for (let i = 0; i < 200; i++) {
    if (![...state.values()].some(s => s.running || s.timer)) return;
    await new Promise(r => setTimeout(r, 20));
  }
}
