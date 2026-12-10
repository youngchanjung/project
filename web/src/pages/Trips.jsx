// 출장 (12/10): 출장 목록·상세. 국내/해외, 연결 프로젝트, 출장자, Agenda·세부 일정·회의·사진·비용
// 전 직원이 보고(비용 포함), 만든 사람·출장자·관리자가 고침. 기록용(신청·승인 절차 없음)
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import Modal from '../components/Modal.jsx';
import DateInput from '../components/DateInput.jsx';
import Icon from '../components/Icon.jsx';
import { Lightbox } from '../components/Attachments.jsx';
import { today, diff, addD, fmtYW, fmtW, catOf, personColor, downloadXLSX, weekday, monthAdd } from '../util.js';
import { tr, locale } from '../i18n.js';
import { Tx } from '../contentTr.jsx';

export const ITEM_KINDS = [['이동', 'var(--c-blue)'], ['방문', 'var(--c-teal)'], ['회의', 'var(--c-purple)'], ['숙박', 'var(--c-amber)'], ['식사', 'var(--c-orange)'], ['기타', 'var(--c-slate)']];
const EXPENSE_CATS = [['항공', 'var(--c-blue)'], ['숙박', 'var(--c-amber)'], ['교통', 'var(--c-teal)'], ['식비', 'var(--c-orange)'], ['접대', 'var(--c-pink)'], ['기타', 'var(--c-slate)']];
const CURRENCIES = ['KRW', 'VND', 'USD', 'EUR', 'JPY', 'CNY'];
const COUNTRY_HINTS = ['베트남', '중국', '일본', '미국', '싱가포르', '태국', '인도네시아', '필리핀', '말레이시아', '인도', '독일', '영국', '프랑스', '아랍에미리트', '사우디아라비아', '호주', '캐나다'];
export const KIND = { domestic: ['국내', 'var(--c-green)'], overseas: ['해외', 'var(--c-blue)'] };
const kindColor = k => (ITEM_KINDS.find(x => x[0] === k) || ITEM_KINDS[5])[1];
const catColor = k => (EXPENSE_CATS.find(x => x[0] === k) || EXPENSE_CATS[5])[1];

// 상태: 날짜로 자동 (취소만 따로)
export function tripState(t, td = today()) {
  if (t.cancelled) return 'cancel';
  if (t.end < td) return 'done';
  if (t.start > td) return 'plan';
  return 'now';
}
export const STATE = { now: ['출장 중', 'var(--c-orange)'], plan: ['예정', 'var(--c-blue)'], done: ['완료', 'var(--c-green)'], cancel: ['취소됨', 'var(--c-slate)'] };
// 3박 4일 / 당일
export const nightsTxt = t => { const n = diff(t.start, t.end); return n === 0 ? tr('당일') : tr('{n}박 {d}일', { n, d: n + 1 }); };
export const placeTxt = t => [t.kind === 'overseas' ? t.country : null, t.city].filter(Boolean).join(' · ');
const money = (n, c) => `${Number(n).toLocaleString(locale(), { maximumFractionDigits: c === 'KRW' || c === 'VND' || c === 'JPY' ? 0 : 2 })} ${c}`;
const totalsTxt = tot => Object.entries(tot || {}).map(([c, n]) => money(n, c)).join(' + ');
const fileUrl = (tid, f, dl) => `/api/trips/${tid}/files/${f.id}/file${dl ? '?download=1' : ''}`;

function Badge({ c, children, solid }) {
  return <span className="tbadge" style={{ '--c': c }} data-solid={solid ? 1 : undefined}>{children}</span>;
}
export function TripBadges({ t }) {
  const st = tripState(t), [kn, kc] = KIND[t.kind] || KIND.domestic;
  return <><Badge c={kc}>{t.kind === 'overseas' ? '✈' : '🚗'} {tr(kn)}</Badge><Badge c={STATE[st][1]} solid={st === 'now'}>{tr(STATE[st][0])}</Badge></>;
}
function People({ list }) {
  return <span className="tpeople">{list.map(m => <span key={m.id} className="tperson"><span className="avatar" style={{ background: personColor(m.id) }}>{(m.name || '?').slice(0, 1)}</span>{m.name}</span>)}</span>;
}

// ───────────────── 출장 목록 ─────────────────
export default function Trips() {
  const { toast } = useApp();
  const nav = useNavigate();
  const [list, setList] = useState(null);
  const [sp, setSp] = useSearchParams();
  const [kind, setKind] = useState('');
  const [when, setWhen] = useState('active'); // active(출장 중·예정) | past | all
  const [pid, setPid] = useState(sp.get('project') || '');
  const [q, setQ] = useState('');
  const [mine, setMine] = useState(false);
  const [editing, setEditing] = useState(null);
  const [day, setDay] = useState(null); // 달력에서 고른 날: 그날 출장만 목록에
  const { user } = useApp();
  const load = () => api.get('/trips').then(setList).catch(e => toast(e.message));
  useEffect(() => { load(); }, []); // eslint-disable-line
  useEffect(() => { if (sp.get('new')) { setEditing({ project_id: sp.get('project') || '' }); sp.delete('new'); setSp(sp, { replace: true }); } }, []); // eslint-disable-line

  const td = today();
  const projects = useMemo(() => { const m = new Map(); for (const t of list || []) if (t.project) m.set(t.project.id, t.project); return [...m.values()].sort((a, b) => a.name.localeCompare(b.name)); }, [list]);
  const ql = q.trim().toLowerCase();
  // 달력은 기간(진행·예정/지난) 거르기와 상관없이 나머지 거르기만 따른다
  const base = (list || []).filter(t => !kind || t.kind === kind)
    .filter(t => !pid || String(t.project_id || '') === pid)
    .filter(t => !mine || t.members.some(m => m.id === user.id))
    .filter(t => !ql || [t.title, t.country, t.city, t.purpose, t.project?.name, ...t.members.map(m => m.name)].join(' ').toLowerCase().includes(ql));
  const shown = base
    .filter(t => !day || (t.start <= day && t.end >= day))
    .filter(t => day || when === 'all' || (when === 'past' ? ['done', 'cancel'].includes(tripState(t, td)) : ['now', 'plan'].includes(tripState(t, td))))
    .filter(t => !ql || [t.title, t.country, t.city, t.purpose, t.project?.name, ...t.members.map(m => m.name)].join(' ').toLowerCase().includes(ql));
  const groups = day ? [['now', shown.filter(t => tripState(t, td) === 'now')], ['plan', shown.filter(t => tripState(t, td) === 'plan')], ['done', shown.filter(t => ['done', 'cancel'].includes(tripState(t, td)))]]
    : when === 'past'
    ? [['done', shown.filter(t => tripState(t, td) !== 'now' && tripState(t, td) !== 'plan')]]
    : [['now', shown.filter(t => tripState(t, td) === 'now')], ['plan', shown.filter(t => tripState(t, td) === 'plan').reverse()], ...(when === 'all' ? [['done', shown.filter(t => ['done', 'cancel'].includes(tripState(t, td)))]] : [])];
  const all = list || [];
  const yr = td.slice(0, 4);
  const stats = [
    ['now', '출장 중', all.filter(t => tripState(t, td) === 'now').length, 'var(--c-orange)'],
    ['plan', '예정', all.filter(t => tripState(t, td) === 'plan').length, 'var(--c-blue)'],
    ['dom', '올해 국내', all.filter(t => !t.cancelled && t.kind === 'domestic' && t.start.startsWith(yr)).length, 'var(--c-green)'],
    ['ovs', '올해 해외', all.filter(t => !t.cancelled && t.kind === 'overseas' && t.start.startsWith(yr)).length, 'var(--c-purple)']
  ];

  return (
    <main className="page trips">
      <div className="phead">
        <span className="hic" style={{ '--c': 'var(--c-teal)', width: 44, height: 44 }}><Icon name="plane" /></span>
        <div className="ptitle"><h1 className="title">{tr('출장')}</h1><span className="small">{tr('국내·해외 출장의 Agenda·세부 일정·회의·사진·비용을 기록합니다.')}</span></div>
        <div className="sp" />
        <button className="btn primary" onClick={() => setEditing({})}>{tr('+ 새 출장')}</button>
      </div>
      <div className="tstats">
        {stats.map(([k, n, v, c]) => <div key={k} className="tstat" style={{ '--c': c }}><b>{v}</b><span>{tr(n)}</span></div>)}
      </div>
      <div className="toolbar">
        <div className="seg">{[['', '전체'], ['domestic', '국내'], ['overseas', '해외']].map(([k, n]) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{tr(n)}</button>)}</div>
        <div className="seg">{[['active', '진행·예정'], ['past', '지난 출장'], ['all', '전체']].map(([k, n]) => <button key={k} className={when === k ? 'on' : ''} onClick={() => setWhen(k)}>{tr(n)}</button>)}</div>
        <select value={pid} onChange={e => setPid(e.target.value)}><option value="">{tr('전체 프로젝트')}</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <button type="button" className={`tbtn ${mine ? 'on' : ''}`} onClick={() => setMine(!mine)}>{mine ? '✓ ' : ''}{tr('내 출장만')}</button>
        <input type="search" placeholder={tr('제목·장소·출장자 검색')} value={q} onChange={e => setQ(e.target.value)} />
        <span className="small">{tr('{n}건', { n: shown.length })}</span>
      </div>
      <div className="tsplit">
        <div className="tsplit-l">
          {day && <div className="tdayfilter"><Icon name="calendar" /> {tr('{d} 출장만 보는 중', { d: fmtYW(day) })}<button className="tbtn" onClick={() => setDay(null)}>✕ {tr('전체 보기')}</button></div>}
          {!list ? <div className="loading">{tr('불러오는 중…')}</div> : !shown.length ? <div className="empty card">{tr('표시할 출장이 없습니다. ‘+ 새 출장’으로 등록하세요.')}</div>
            : groups.filter(([, l]) => l.length).map(([k, l]) => (
              <section key={k} className="tgroup">
                <h2 className="tgroup-h" style={{ '--c': STATE[k][1] }}>{tr(k === 'done' ? '지난 출장' : STATE[k][0])} <span className="small">{l.length}</span></h2>
                <div className="tcards">{l.map(t => <TripCard key={t.id} t={t} td={td} onClick={() => nav(`/trips/${t.id}`)} />)}</div>
              </section>
            ))}
        </div>
        <TripCalendar trips={base} td={td} day={day} onDay={d => setDay(d === day ? null : d)} onNew={d => setEditing({ start: d, end: d })} />
      </div>
      {editing && <TripModal init={editing} onClose={() => setEditing(null)} onSaved={r => { setEditing(null); nav(`/trips/${r.trip.id}`); }} />}
    </main>
  );
}

// ───────────────── 출장 달력 (목록 오른쪽) ─────────────────
// 주마다 출장 기간을 막대로 그린다. 날짜를 누르면 왼쪽 목록이 그날 출장만, 두 번 누르면 그날로 새 출장
export function TripCalendar({ trips, td = today(), day, onDay, onNew }) {
  const nav = useNavigate();
  const [m, setM] = useState(td.slice(0, 7));
  const [hol, setHol] = useState([]);
  useEffect(() => { api.get('/holidays').then(setHol).catch(() => {}); }, []);
  const hm = useMemo(() => {
    const r = new Map();
    for (const h of hol) { const n = (h.name || '').split('/').pop().trim(), l = r.get(h.date) || []; if (n && !l.includes(n)) r.set(h.date, [...l, n]); else r.set(h.date, l); }
    return r;
  }, [hol]);
  const start = addD(m + '-01', -weekday(m + '-01')); // 일요일 시작
  const weeks = [];
  const last = addD(monthAdd(m, 1) + '-01', -1);
  for (let ws = start; ws <= last; ws = addD(ws, 7)) weeks.push(ws);
  const sorted = [...trips].sort((a, b) => a.start.localeCompare(b.start) || diff(b.start, b.end) - diff(a.start, a.end));
  const MAXL = 4;
  const inMonth = sorted.filter(t => t.end >= start && t.start <= addD(start, weeks.length * 7 - 1));
  return (
    <aside className="tcal card">
      <div className="tcal-h">
        <button className="btn" onClick={() => setM(monthAdd(m, -1))} aria-label={tr('이전 달')}>◀</button>
        <b>{new Date(m + '-15T00:00:00').toLocaleDateString(locale(), { year: 'numeric', month: 'long' })}</b>
        <button className="btn" onClick={() => setM(monthAdd(m, 1))} aria-label={tr('다음 달')}>▶</button>
        <button className="btn" onClick={() => setM(td.slice(0, 7))}>{tr('오늘')}</button>
        <div className="sp" />
        <span className="small">{tr('이 달 출장 {n}건', { n: inMonth.filter(t => !t.cancelled && t.end >= m + '-01' && t.start <= last).length })}</span>
      </div>
      <div className="tcal-dow">{Array.from({ length: 7 }, (_, i) => <span key={i} className={i === 0 ? 'wk' : i === 6 ? 'sat' : ''}>{new Date(Date.UTC(2023, 11, 31 + i)).toLocaleDateString(locale(), { weekday: 'short', timeZone: 'UTC' })}</span>)}</div>
      {weeks.map(ws => {
        const we = addD(ws, 6);
        const segs = [], lanes = [];
        for (const t of sorted) {
          if (t.end < ws || t.start > we) continue;
          const s0 = t.start < ws ? ws : t.start, e0 = t.end > we ? we : t.end;
          const a = diff(ws, s0), b = diff(ws, e0);
          let l = 0; while (lanes[l] != null && lanes[l] >= a) l++;
          lanes[l] = b;
          segs.push({ t, a, b, l, cont: t.start < ws, more: t.end > we });
        }
        const hidden = Array.from({ length: 7 }, (_, i) => segs.filter(s => s.l >= MAXL && s.a <= i && s.b >= i).length);
        const nl = Math.min(MAXL, lanes.length);
        return (
          <div key={ws} className="tcal-w" style={{ '--lanes': nl }}>
            {Array.from({ length: 7 }, (_, i) => {
              const d = addD(ws, i), wd = weekday(d);
              return (
                <div key={d} className={`tcal-d ${wd === 0 || wd === 6 ? 'wk' : ''} ${hm.has(d) ? 'hol' : ''} ${d.slice(0, 7) !== m ? 'other' : ''} ${d === td ? 'today' : ''} ${d === day ? 'sel' : ''}`}
                  style={{ gridColumn: i + 1, gridRow: `1 / ${nl + 3}` }} onClick={() => onDay(d)} onDoubleClick={() => onNew(d)} title={hm.get(d)?.join(', ') || ''}>
                  <span className="num">{+d.slice(8)}</span>{hm.has(d) && <span className="holname">{hm.get(d).join(' · ')}</span>}
                  {hidden[i] > 0 && <span className="tcal-more small">+{hidden[i]}</span>}
                </div>
              );
            })}
            {segs.filter(s => s.l < MAXL).map(({ t, a, b, l, cont, more }) => {
              const st = tripState(t, td), [, kc] = KIND[t.kind] || KIND.domestic;
              return (
                <div key={t.id} className={`tcal-bar ${st} ${cont ? 'cont' : ''} ${more ? 'more' : ''}`} style={{ gridColumn: `${a + 1} / ${b + 2}`, gridRow: l + 2, '--k': kc }}
                  title={`${t.title} (${fmtW(t.start)}~${fmtW(t.end)}) · ${placeTxt(t)} · ${t.members.map(x => x.name).join(', ')}`}
                  onClick={e => { e.stopPropagation(); nav(`/trips/${t.id}`); }}>
                  <span>{t.kind === 'overseas' ? '✈' : '🚗'} <Tx>{t.title}</Tx></span>
                  {b - a >= 1 && <span className="tcal-who">{t.members.map(x => x.name).join(', ')}</span>}
                </div>
              );
            })}
          </div>
        );
      })}
      <div className="tcal-legend small">
        <span><i style={{ '--k': KIND.domestic[1] }} />{tr('국내')}</span><span><i style={{ '--k': KIND.overseas[1] }} />{tr('해외')}</span>
        <span className="tcal-tip">{tr('날짜를 누르면 그날 출장만 목록에, 두 번 누르면 새 출장')}</span>
      </div>
    </aside>
  );
}

export function TripCard({ t, td = today(), onClick, compact }) {
  const st = tripState(t, td);
  const d = st === 'plan' ? diff(td, t.start) : null;
  const [, kc] = KIND[t.kind] || KIND.domestic;
  return (
    <div className={`tcard ${st}`} style={{ '--k': kc }} onClick={onClick} role="link" tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') onClick?.(); }}>
      <div className="tcard-top"><TripBadges t={t} />{d != null && <span className="tdday">D-{d}</span>}{st === 'now' && <span className="tdday now">{tr('{n}일째', { n: diff(t.start, td) + 1 })}</span>}</div>
      <div className="tcard-t"><Tx>{t.title}</Tx></div>
      <div className="tcard-m"><Icon name="calendar" /> <span>{fmtYW(t.start)}{t.end !== t.start ? ` ~ ${fmtW(t.end)}` : ''} <span className="small">({nightsTxt(t)})</span></span></div>
      {placeTxt(t) && <div className="tcard-m"><Icon name="pin" /> <Tx>{placeTxt(t)}</Tx></div>}
      {!compact && t.project && <div className="tcard-m"><span className="catbadge" style={{ '--c': catOf(t.project.category).color }}>{catOf(t.project.category).icon} {tr(catOf(t.project.category).name)}</span>{t.project.name}</div>}
      <People list={t.members} />
      <div className="tcard-c">
        <span title={tr('Agenda')}>📋 {t.counts.agenda}</span><span title={tr('세부 일정')}>🗓 {t.counts.items}</span><span title={tr('회의')}>💬 {t.counts.meetings}</span><span title={tr('사진')}>📷 {t.counts.photos}</span>
        {t.totals && Object.keys(t.totals).length > 0 && <span className="tcard-cost" title={tr('비용 합계')}>💳 {totalsTxt(t.totals)}</span>}
      </div>
    </div>
  );
}

// ───────────────── 출장 만들기·고치기 ─────────────────
export function TripModal({ init, onClose, onSaved }) {
  const { toast, user } = useApp();
  const ed = !!init.id;
  const [f, setF] = useState(() => ({
    title: init.title || '', kind: init.kind || 'domestic', country: init.country || '', city: init.city || '',
    start: init.start || today(), end: init.end || today(), project_id: init.project_id || '', purpose: init.purpose || '', note: init.note || '',
    cancelled: !!init.cancelled, members: init.members ? init.members.map(m => m.id) : [user.id], outlook: init.outlook ?? true
  }));
  const [outlookOn, setOutlookOn] = useState(false);
  const [users, setUsers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [pick, setPick] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get('/users').then(l => setUsers(l.filter(u => u.active !== false && !u.external))).catch(() => {});
    api.get('/projects').then(l => setProjects(l.filter(p => !p.archived || String(p.id) === String(init.project_id)))).catch(() => {});
    api.get('/auth/providers').then(r => setOutlookOn(!!r.outlook)).catch(() => {});
  }, []); // eslint-disable-line
  const set = k => e => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async () => {
    setErr(null); setBusy(true);
    try {
      const body = { ...f, project_id: f.project_id ? Number(f.project_id) : null };
      const r = ed ? await api.patch(`/trips/${init.id}`, body) : await api.post('/trips', body);
      toast(tr(ed ? '출장을 고쳤습니다.' : '출장을 등록했습니다.'));
      onSaved(r);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const uname = id => users.find(u => u.id === id)?.name || '?';
  return (
    <Modal title={tr(ed ? '출장 고치기' : '새 출장')} onClose={onClose}>
      {err && <div className="err">{err}</div>}
      <div className="form">
        <label>{tr('구분')}</label>
        <div className="seg tkind">{Object.entries(KIND).map(([k, [n, c]]) => <button type="button" key={k} className={f.kind === k ? 'on' : ''} style={{ '--c': c }} onClick={() => setF({ ...f, kind: k })}>{k === 'overseas' ? '✈' : '🚗'} {tr(n)}</button>)}</div>
        <label>{tr('출장 제목')} *</label><input type="text" value={f.title} onChange={set('title')} placeholder={tr('예: 하노이 현장 공정 점검')} autoFocus />
        {f.kind === 'overseas' && <><label>{tr('나라')}</label><input type="text" list="trip-countries" value={f.country} onChange={set('country')} placeholder={tr('예: 베트남')} />
          <datalist id="trip-countries">{COUNTRY_HINTS.map(c => <option key={c} value={tr(c)} />)}</datalist></>}
        <label>{tr(f.kind === 'overseas' ? '도시·장소' : '장소')}</label><input type="text" value={f.city} onChange={set('city')} placeholder={tr(f.kind === 'overseas' ? '예: 하노이, 하이퐁' : '예: 세종 연구단지')} />
        <label>{tr('기간')} *</label>
        <div className="row"><DateInput value={f.start} onChange={e => { const v = e.target.value; setF({ ...f, start: v, end: f.end < v ? v : f.end }); }} title={tr('출발일')} /> ~ <DateInput value={f.end} onChange={set('end')} title={tr('복귀일')} />
          {f.start && f.end && f.end >= f.start && <span className="small">{nightsTxt(f)}</span>}</div>
        <label>{tr('출장자')} *</label>
        <div className="row">
          {f.members.map(id => <span key={id} className="tchip"><span className="avatar" style={{ background: personColor(id) }}>{uname(id).slice(0, 1)}</span>{uname(id)}
            <button type="button" className="iconbtn" aria-label={tr('빼기')} onClick={() => setF({ ...f, members: f.members.filter(x => x !== id) })}>×</button></span>)}
          <select value={pick} onChange={e => { const id = Number(e.target.value); if (id && !f.members.includes(id)) setF({ ...f, members: [...f.members, id] }); setPick(''); }}>
            <option value="">{tr('+ 출장자 추가')}</option>{users.filter(u => !f.members.includes(u.id)).map(u => <option key={u.id} value={u.id}>{u.name}{u.position ? ` ${u.position}` : ''}</option>)}
          </select>
        </div>
        <label>{tr('프로젝트')}</label>
        <select value={f.project_id} onChange={set('project_id')}><option value="">{tr('(연결 안 함)')}</option>{projects.map(p => <option key={p.id} value={p.id}>{catOf(p.category).icon} {p.name}</option>)}</select>
        <div className="full small">{tr('프로젝트를 고르면 그 프로젝트의 ‘출장’ 탭과 달력·간트·일정 화면에도 이 출장이 표시됩니다.')}</div>
        <label>{tr('출장 목적')}</label><textarea value={f.purpose} onChange={set('purpose')} rows={2} />
        <label>{tr('메모')}</label><textarea value={f.note} onChange={set('note')} rows={2} placeholder={tr('항공편·숙소·연락처 등')} />
        <label>Outlook</label>
        <div style={{ minWidth: 0 }}><label className="row" style={{ color: 'var(--text)' }}><input type="checkbox" checked={f.outlook} onChange={set('outlook')} /> {tr('출장자 Outlook 달력에 넣기')}</label>
          <div className="small">{tr(outlookOn ? '출장 기간(부재중)과 시각을 넣은 세부 일정·회의가 출장자 달력에 자동으로 들어갑니다.' : 'Microsoft 365 연동이 켜지면 자동으로 들어갑니다.')}</div></div>
        {ed && <><label>{tr('취소')}</label><label className="row" style={{ color: 'var(--text)' }}><input type="checkbox" checked={f.cancelled} onChange={set('cancelled')} /> {tr('취소된 출장으로 표시')}</label></>}
      </div>
      <div className="actions"><button className="btn" onClick={onClose}>{tr('취소')}</button><button className="btn primary" disabled={busy} onClick={save}>{tr('저장')}</button></div>
    </Modal>
  );
}

// ───────────────── 출장 상세 ─────────────────
const SECTIONS = [['agenda', 'Agenda', 'list', 'var(--c-blue)'], ['items', '세부 일정', 'calendar', 'var(--c-teal)'], ['meetings', '회의', 'mic', 'var(--c-purple)'], ['photos', '사진', 'camera', 'var(--c-amber)'], ['expenses', '비용', 'card', 'var(--c-pink)']];

export function TripDetail() {
  const { id } = useParams();
  const { toast, user } = useApp();
  const nav = useNavigate();
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [sp, setSp] = useSearchParams();
  const sec = SECTIONS.some(s => s[0] === sp.get('tab')) ? sp.get('tab') : 'agenda';
  const [editing, setEditing] = useState(false);
  const load = () => api.get(`/trips/${id}`).then(setD).catch(e => setErr(e.message));
  useEffect(() => { setD(null); load(); }, [id]); // eslint-disable-line
  if (err) return <main className="page"><div className="err">{err}</div><Link to="/trips">← {tr('출장 목록')}</Link></main>;
  if (!d) return <div className="loading">{tr('불러오는 중…')}</div>;
  const t = d.trip, ed = d.can.edit;
  // 하위 항목 저장 도우미: 서버가 고친 뒤 출장 전체를 돌려줌
  const run = async (fn, msg) => { try { const r = await fn(); setD(r); if (msg) toast(tr(msg)); return r; } catch (e) { toast(e.message); throw e; } };
  const del = async () => {
    if (!confirm(tr('‘{name}’ 출장을 지울까요? Agenda·일정·회의·사진·비용이 모두 지워집니다.', { name: t.title }))) return;
    try { await api.del(`/trips/${t.id}`); toast(tr('출장을 지웠습니다.')); nav('/trips'); } catch (e) { toast(e.message); }
  };
  const counts = { agenda: d.agenda.length, items: d.items.length, meetings: d.meetings.length, photos: d.files.filter(f => !f.expense_id).length, expenses: d.expenses?.length || 0 };
  const canDel = user.role === 'admin' || t.created_by === user.id;
  const [, kc] = KIND[t.kind] || KIND.domestic;
  const ctx = { d, t, ed, run, toast };
  return (
    <main className="page trips">
      <div className="tback"><Link to="/trips">← {tr('출장 목록')}</Link>{d.project && <Link to={`/projects/${d.project.id}/trips`}>· {d.project.name} {tr('출장')}</Link>}</div>
      <div className="card thead" style={{ '--k': kc }}>
        <div className="thead-top">
          <TripBadges t={t} />
          <h1 className="title"><Tx>{t.title}</Tx></h1>
          <div className="sp" />
          {ed && <button className="btn" onClick={() => setEditing(true)}><Icon name="edit" /> {tr('고치기')}</button>}
          {canDel && <button className="btn danger" onClick={del}>{tr('삭제')}</button>}
        </div>
        <div className="tinfo">
          <div><span className="k"><Icon name="calendar" /> {tr('기간')}</span><span>{fmtYW(t.start)}{t.end !== t.start ? ` ~ ${fmtYW(t.end)}` : ''} <span className="small">({nightsTxt(t)})</span></span></div>
          {placeTxt(t) && <div><span className="k"><Icon name="pin" /> {tr('장소')}</span><span><Tx>{placeTxt(t)}</Tx></span></div>}
          <div><span className="k"><Icon name="users" /> {tr('출장자')}</span><People list={d.members} /></div>
          <div><span className="k"><Icon name="folder" /> {tr('프로젝트')}</span>{d.project ? <Link to={`/projects/${d.project.id}`}><span className="catbadge" style={{ '--c': catOf(d.project.category).color }}>{catOf(d.project.category).icon} {tr(catOf(d.project.category).name)}</span>{d.project.name}</Link> : <span className="muted">{tr('(연결 안 함)')}</span>}</div>
          {t.purpose && <div className="wide"><span className="k">{tr('출장 목적')}</span><span className="pre"><Tx>{t.purpose}</Tx></span></div>}
          {t.note && <div className="wide"><span className="k">{tr('메모')}</span><span className="pre"><Tx>{t.note}</Tx></span></div>}
        </div>
        <OutlookLine o={d.outlook} admin={user.role === 'admin'} />
        {!ed && <div className="small" style={{ marginTop: 6 }}>{tr('출장자·작성자·관리자만 고칠 수 있습니다.')}</div>}
      </div>
      <nav className="tabs ribbon tsecs">
        {SECTIONS.map(([k, n, ic, c]) => (
          <button key={k} className={`tab ${sec === k ? 'active' : ''}`} style={{ '--c': c }} onClick={() => setSp({ tab: k }, { replace: true })}>
            <Icon name={ic} className="icn tab-icn" /><span className="tab-t">{tr(n)}</span>{counts[k] > 0 && <b className="tab-cnt cnt-soft">{counts[k]}</b>}
          </button>))}
      </nav>
      {sec === 'agenda' && <AgendaSec {...ctx} />}
      {sec === 'items' && <ItemsSec {...ctx} />}
      {sec === 'meetings' && <MeetingsSec {...ctx} />}
      {sec === 'photos' && <PhotosSec {...ctx} />}
      {sec === 'expenses' && <ExpensesSec {...ctx} />}
      {editing && <TripModal init={{ ...t, members: d.members }} onClose={() => setEditing(false)} onSaved={r => { setEditing(false); setD(r); }} />}
    </main>
  );
}

// 출장자 Outlook 달력 등록 상태 (M365 연동이 켜졌을 때). 꺼져 있으면 관리자에게만 안내
function OutlookLine({ o, admin }) {
  if (!o) return null;
  if (!o.enabled) return admin ? <div className="toutlook small"><Icon name="calendar" /> {tr('Outlook 연동이 아직 꺼져 있습니다. 관리 → Microsoft 365 연동 설정 후 출장자 달력에 자동으로 들어갑니다.')}</div> : null;
  if (!o.on) return <div className="toutlook small"><Icon name="calendar" /> Outlook: {tr('출장자 달력에 넣지 않음')}</div>;
  return (
    <div className="toutlook small"><Icon name="calendar" /> <b>Outlook</b>
      {o.people.map(p => <span key={p.id} className={`to-p ${p.error ? 'err' : p.events ? 'ok' : ''}`} title={p.error || ''}>
        {p.name} {p.error ? `⚠ ${tr('실패')}` : !p.email ? `(${tr('메일 주소 없음')})` : p.events ? `✓ ${tr('{n}건', { n: p.events })}` : tr('등록 중…')}</span>)}
    </div>
  );
}

// 하위 항목 편집창 (Agenda·일정·회의·비용 공통): fields = [[키, 이름, 종류, 옵션]]
function ItemModal({ title, fields, init, onClose, onSave, onDelete }) {
  const [f, setF] = useState(init);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); setErr(null); try { await onSave(f); onClose(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  return (
    <Modal title={title} onClose={onClose}>
      {err && <div className="err">{err}</div>}
      <div className="form">
        {fields.map(([k, n, type, opt]) => {
          const v = f[k] ?? '', on = e => setF({ ...f, [k]: e.target.value });
          const input = type === 'date' ? <DateInput value={v} onChange={on} />
            : type === 'time' ? <input type="time" value={v} onChange={on} step={300} />
            : type === 'timerange' ? <div className="row"><input type="time" value={f.start_time || ''} onChange={e => setF({ ...f, start_time: e.target.value })} /> ~ <input type="time" value={f.end_time || ''} onChange={e => setF({ ...f, end_time: e.target.value })} /></div>
            : type === 'area' ? <textarea value={v} onChange={on} rows={opt?.rows || 3} placeholder={opt?.ph ? tr(opt.ph) : undefined} />
            : type === 'select' ? <select value={v} onChange={on}>{opt.map(([val, label]) => <option key={val} value={val}>{label}</option>)}</select>
            : type === 'chips' ? <div className="row tchips">{opt.map(([val, c]) => <button type="button" key={val} className={`tbadge pick ${v === val ? 'on' : ''}`} style={{ '--c': c }} onClick={() => setF({ ...f, [k]: val })}>{tr(val)}</button>)}</div>
            : type === 'money' ? <div className="row"><input type="text" inputMode="decimal" value={v} onChange={on} style={{ width: 160, textAlign: 'right' }} />
              <select value={f.currency} onChange={e => setF({ ...f, currency: e.target.value })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></div>
            : <input type="text" value={v} onChange={on} placeholder={opt?.ph ? tr(opt.ph) : undefined} />;
          return [<label key={'l' + k}>{tr(n)}</label>, <div key={k}>{input}</div>];
        })}
      </div>
      <div className="actions">
        {onDelete && <button className="btn danger" onClick={async () => { if (confirm(tr('이 항목을 지울까요?'))) { try { await onDelete(); onClose(); } catch (e) { setErr(e.message); } } }}>{tr('삭제')}</button>}
        <div className="sp" /><button className="btn" onClick={onClose}>{tr('취소')}</button><button className="btn primary" disabled={busy} onClick={save}>{tr('저장')}</button>
      </div>
    </Modal>
  );
}
// 하위 항목 추가·고치기·지우기를 한 번에
function useSub({ t, run }, sub) {
  return {
    save: (row, f) => run(() => (row?.id ? api.patch(`/trips/${t.id}/${sub}/${row.id}`, f) : api.post(`/trips/${t.id}/${sub}`, f)), row?.id ? '고쳤습니다.' : '추가했습니다.'),
    del: row => run(() => api.del(`/trips/${t.id}/${sub}/${row.id}`), '지웠습니다.')
  };
}
function SecHead({ title, sub, ed, onAdd, addLabel, children }) {
  return <div className="toolbar tsec-h"><h3>{tr(title)}</h3>{sub && <span className="small">{sub}</span>}<div className="sp" />{children}{ed && onAdd && <button className="btn primary" onClick={onAdd}>{tr(addLabel)}</button>}</div>;
}

// ── Agenda ──
function AgendaSec(ctx) {
  const { d, t, ed, run } = ctx;
  const { save, del } = useSub(ctx, 'agenda');
  const [m, setM] = useState(null);
  const move = (i, dir) => { const ids = d.agenda.map(a => a.id); [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]]; run(() => api.put(`/trips/${t.id}/agenda/order`, { ids })); };
  const toggle = a => run(() => api.patch(`/trips/${t.id}/agenda/${a.id}`, { done: !a.done }));
  const meetingsOf = a => d.meetings.filter(x => x.agenda_id === a.id);
  return (
    <div className="card">
      <SecHead title="Agenda" sub={d.agenda.length ? tr('{n}건 중 {k}건 완료', { n: d.agenda.length, k: d.agenda.filter(a => a.done).length }) : null} ed={ed} onAdd={() => setM({})} addLabel="+ 안건 추가" />
      {!d.agenda.length ? <div className="empty">{tr('출장에서 다룰 안건(Agenda)을 등록하세요.')}</div> : (
        <ol className="tagenda">{d.agenda.map((a, i) => (
          <li key={a.id} className={a.done ? 'done' : ''}>
            <span className="tag-n">{i + 1}</span>
            <div className="tag-main" onClick={() => ed && setM(a)}>
              <div className="tag-t">{ed ? <input type="checkbox" checked={a.done} onClick={e => e.stopPropagation()} onChange={() => toggle(a)} title={tr('완료 표시')} /> : a.done ? '✓ ' : ''}<b><Tx>{a.title}</Tx></b></div>
              {a.detail && <div className="pre small"><Tx>{a.detail}</Tx></div>}
              {a.result && <div className="tag-res"><b>{tr('결과')}</b> <span className="pre"><Tx>{a.result}</Tx></span></div>}
              {meetingsOf(a).length > 0 && <div className="small">💬 {meetingsOf(a).map(x => x.title).join(', ')}</div>}
            </div>
            {ed && <div className="tag-ord"><button className="btn sm" disabled={!i} onClick={() => move(i, -1)} aria-label={tr('위로')}>▲</button><button className="btn sm" disabled={i === d.agenda.length - 1} onClick={() => move(i, 1)} aria-label={tr('아래로')}>▼</button></div>}
          </li>))}</ol>)}
      {m && <ItemModal title={tr(m.id ? '안건 고치기' : '안건 추가')} init={{ title: m.title || '', detail: m.detail || '', result: m.result || '' }}
        fields={[['title', '안건', 'text', { ph: '예: 골조 공정 지연 대책 협의' }], ['detail', '내용', 'area'], ['result', '결과', 'area', { ph: '출장 후 결과·합의 사항' }]]}
        onClose={() => setM(null)} onSave={f => save(m, f)} onDelete={m.id ? () => del(m) : null} />}
    </div>
  );
}

// ── 세부 일정 (날짜별) ──
function ItemsSec(ctx) {
  const { d, t, ed } = ctx;
  const { save, del } = useSub(ctx, 'items');
  const [m, setM] = useState(null);
  const days = [];
  for (let x = t.start; x <= t.end && days.length < 120; x = addD(x, 1)) days.push(x);
  const outside = [...new Set(d.items.map(i => i.date).filter(x => x < t.start || x > t.end))];
  const all = [...days, ...outside].sort();
  const time = i => i.start_time ? `${i.start_time}${i.end_time ? '~' + i.end_time : ''}` : tr('종일');
  return (
    <div className="card">
      <SecHead title="세부 일정" sub={tr('{n}건', { n: d.items.length })} ed={ed} onAdd={() => setM({ date: d.items.at(-1)?.date || t.start })} addLabel="+ 일정 추가">
        <button className="btn sm" onClick={() => window.print()}>🖨 {tr('인쇄')}</button>
      </SecHead>
      <div className="tdays">{all.map((x, n) => {
        const its = d.items.filter(i => i.date === x);
        return (
          <div key={x} className="tday">
            <div className="tday-h"><b>{x >= t.start && x <= t.end ? `Day ${diff(t.start, x) + 1}` : '—'}</b> {fmtYW(x)}{ed && <button className="btn sm tday-add" onClick={() => setM({ date: x })} title={tr('이 날에 일정 추가')}>+</button>}</div>
            {!its.length ? <div className="empty small">{tr('일정 없음')}</div> : its.map(i => (
              <div key={i.id} className="titem" style={{ '--c': kindColor(i.kind) }} onClick={() => ed && setM(i)}>
                <span className="titem-tm">{time(i)}</span>
                <span className="tbadge">{tr(i.kind)}</span>
                <div className="titem-b"><b><Tx>{i.title}</Tx></b>{i.place && <span className="small"> · <Icon name="pin" /> <Tx>{i.place}</Tx></span>}{i.note && <div className="small pre"><Tx>{i.note}</Tx></div>}</div>
              </div>))}
          </div>);
      })}</div>
      {m && <ItemModal title={tr(m.id ? '일정 고치기' : '일정 추가')}
        init={{ date: m.date || t.start, start_time: m.start_time || '', end_time: m.end_time || '', kind: m.kind || '방문', title: m.title || '', place: m.place || '', note: m.note || '' }}
        fields={[['date', '날짜', 'date'], ['time', '시각', 'timerange'], ['kind', '구분', 'chips', ITEM_KINDS], ['title', '내용', 'text', { ph: '예: 인천 → 하노이 (VN417)' }], ['place', '장소', 'text'], ['note', '메모', 'area', { rows: 2 }]]}
        onClose={() => setM(null)} onSave={f => save(m, f)} onDelete={m.id ? () => del(m) : null} />}
    </div>
  );
}

// ── 회의 ──
function MeetingsSec(ctx) {
  const { d, t, ed, run } = ctx;
  const { save, del } = useSub(ctx, 'meetings');
  const [m, setM] = useState(null);
  const [view, setView] = useState(null);
  const up = useRef({});
  const photos = mid => d.files.filter(f => f.meeting_id === mid && f.image);
  const send = (mid, files) => { if (!files?.length) return; const fd = new FormData(); for (const x of files) fd.append('files', x); fd.append('meeting_id', mid); fd.append('taken_on', d.meetings.find(x => x.id === mid)?.date || today()); run(() => api.post(`/trips/${t.id}/files`, fd), '사진을 올렸습니다.').catch(() => {}); };
  const agendaName = aid => d.agenda.find(a => a.id === aid)?.title;
  return (
    <div className="card">
      <SecHead title="회의" sub={tr('{n}건', { n: d.meetings.length })} ed={ed} onAdd={() => setM({ date: today() >= t.start && today() <= t.end ? today() : t.start })} addLabel="+ 회의 추가" />
      {!d.meetings.length ? <div className="empty">{tr('출장 중 가진 회의의 참석자·내용·결정 사항을 기록하세요.')}</div> : d.meetings.map(x => (
        <div key={x.id} className="tmeet">
          <div className="tmeet-h">
            <span className="tmeet-d">{fmtYW(x.date)}{x.time ? ` ${x.time}` : ''}</span><b><Tx>{x.title}</Tx></b>
            {x.agenda_id && agendaName(x.agenda_id) && <span className="tbadge" style={{ '--c': 'var(--c-blue)' }}>📋 <Tx>{agendaName(x.agenda_id)}</Tx></span>}
            <div className="sp" />{ed && <button className="btn sm" onClick={() => setM(x)}>{tr('고치기')}</button>}
          </div>
          {(x.place || x.attendees) && <div className="small">{x.place && <><Icon name="pin" /> <Tx>{x.place}</Tx></>}{x.place && x.attendees ? ' · ' : ''}{x.attendees && <><Icon name="users" /> <Tx>{x.attendees}</Tx></>}</div>}
          {x.content && <div className="tmeet-sec"><span className="k">{tr('회의 내용')}</span><div className="pre"><Tx>{x.content}</Tx></div></div>}
          {x.decisions && <div className="tmeet-sec dec"><span className="k">{tr('결정 사항')}</span><div className="pre"><Tx>{x.decisions}</Tx></div></div>}
          <div className="att-grid tmeet-ph">
            {photos(x.id).map(f => <div key={f.id} className="att-ph" onClick={() => setView({ list: photos(x.id), i: photos(x.id).indexOf(f) })}><img src={fileUrl(t.id, f)} alt={f.note || f.name} loading="lazy" /></div>)}
            {ed && <button className="att-ph tadd-ph" onClick={() => up.current[x.id]?.click()}>📷<span>{tr('회의 사진')}</span></button>}
            <input ref={el => { up.current[x.id] = el; }} type="file" accept="image/*" multiple hidden onChange={e => { send(x.id, e.target.files); e.target.value = ''; }} />
          </div>
        </div>))}
      {m && <ItemModal title={tr(m.id ? '회의 고치기' : '회의 추가')}
        init={{ date: m.date || t.start, time: m.time || '', title: m.title || '', place: m.place || '', attendees: m.attendees || '', agenda_id: m.agenda_id || '', content: m.content || '', decisions: m.decisions || '' }}
        fields={[['date', '날짜', 'date'], ['time', '시각', 'time'], ['title', '회의 제목', 'text', { ph: '예: 현지 공정 회의' }], ['place', '장소', 'text'], ['attendees', '참석자', 'text', { ph: '예: 현장소장 Nguyen, 감리 Tran, 김출장' }],
          ['agenda_id', '관련 안건', 'select', [['', tr('(없음)')], ...d.agenda.map(a => [a.id, a.title])]], ['content', '회의 내용', 'area', { rows: 5 }], ['decisions', '결정 사항', 'area']]}
        onClose={() => setM(null)} onSave={f => save(m, f)} onDelete={m.id ? () => del(m) : null} />}
      {view && <Lightbox list={view.list} index={view.i} setIndex={i => setView(i == null ? null : { ...view, i: typeof i === 'function' ? i(view.i) : i })} url={(f, dl) => fileUrl(t.id, f, dl)}
        onDelete={ed ? f => run(() => api.del(`/trips/${t.id}/files/${f.id}`), '지웠습니다.').then(() => setView(null)) : null} />}
    </div>
  );
}

// ── 사진 ──
function PhotosSec(ctx) {
  const { d, t, ed, run } = ctx;
  const [up, setUp] = useState({ note: '', taken_on: today() >= t.start && today() <= t.end ? today() : t.start });
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState(null);
  const pick = useRef(null), cam = useRef(null);
  const files = d.files.filter(f => !f.expense_id);
  const photos = files.filter(f => f.image);
  const send = async list => {
    if (!list?.length) return;
    const fd = new FormData(); for (const x of list) fd.append('files', x); fd.append('note', up.note.trim()); fd.append('taken_on', up.taken_on);
    setBusy(true);
    try { await run(() => api.post(`/trips/${t.id}/files`, fd), '올렸습니다.'); setUp({ ...up, note: '' }); } catch { /* 위에서 알림 */ } finally { setBusy(false); }
  };
  const days = [];
  for (const f of files) { const g = days.at(-1); if (g?.date === f.taken_on) g.items.push(f); else days.push({ date: f.taken_on, items: [f] }); }
  const meetName = mid => d.meetings.find(x => x.id === mid)?.title;
  return (
    <div className="card">
      <SecHead title="사진" sub={tr('{n}개', { n: files.length })} ed={false} />
      {ed && <div className="att-tools">
        <DateInput value={up.taken_on} onChange={e => setUp({ ...up, taken_on: e.target.value || today() })} title={tr('촬영일')} />
        <input type="text" value={up.note} onChange={e => setUp({ ...up, note: e.target.value })} placeholder={tr('설명 (선택)')} style={{ flex: 1, minWidth: 160 }} />
        <button className="btn" disabled={busy} onClick={() => cam.current?.click()}>📷 {tr('사진 찍기')}</button>
        <button className="btn primary" disabled={busy} onClick={() => pick.current?.click()}>📎 {tr('파일 올리기')}</button>
        {busy && <span className="small">{tr('올리는 중…')}</span>}
        <input ref={cam} type="file" accept="image/*" capture="environment" multiple hidden onChange={e => { send(e.target.files); e.target.value = ''; }} />
        <input ref={pick} type="file" multiple hidden onChange={e => { send(e.target.files); e.target.value = ''; }} />
      </div>}
      {!files.length ? <div className="empty">{tr('올린 사진이 없습니다.')}{ed ? ' ' + tr('휴대폰에서는 ‘사진 찍기’로 바로 찍어 올릴 수 있습니다.') : ''}</div> : days.map(g => (
        <div key={g.date}>
          <div className="ph-day">{fmtYW(g.date)} <span className="small">{tr('{n}개', { n: g.items.length })}</span></div>
          <div className="att-grid">{g.items.filter(f => f.image).map(f => (
            <div key={f.id} className="att-ph" onClick={() => setView(photos.indexOf(f))} title={[f.note, meetName(f.meeting_id), f.name].filter(Boolean).join(' · ')}>
              <img src={fileUrl(t.id, f)} alt={f.note || f.name} loading="lazy" /><div className="cap">{f.note || meetName(f.meeting_id) || f.name}</div></div>))}</div>
          {g.items.some(f => !f.image) && <div className="att-files">{g.items.filter(f => !f.image).map(f => (
            <div key={f.id} className="att-file">📄 <a href={fileUrl(t.id, f)} target="_blank" rel="noreferrer">{f.name}</a><span className="small">{f.note}</span><div className="sp" />
              {ed && <button className="btn sm" onClick={() => confirm(tr('‘{name}’을(를) 지울까요?', { name: f.name })) && run(() => api.del(`/trips/${t.id}/files/${f.id}`), '지웠습니다.')}>{tr('삭제')}</button>}</div>))}</div>}
        </div>))}
      {view != null && photos[view] && <Lightbox list={photos} index={view} setIndex={setView} url={(f, dl) => fileUrl(t.id, f, dl)}
        extra={f => f.meeting_id ? <span>💬 {meetName(f.meeting_id)}</span> : null}
        onDelete={ed ? f => { if (confirm(tr('‘{name}’을(를) 지울까요?', { name: f.name }))) run(() => api.del(`/trips/${t.id}/files/${f.id}`), '지웠습니다.').then(() => setView(null)); } : null} />}
    </div>
  );
}

// ── 비용 ──
function ExpensesSec(ctx) {
  const { d, t, ed, run, toast } = ctx;
  const { save, del } = useSub(ctx, 'expenses');
  const [m, setM] = useState(null);
  const [view, setView] = useState(null);
  const rc = useRef(null), rcFor = useRef(null);
  const ex = d.expenses || [];
  const totals = {}, byCat = {};
  for (const e of ex) { totals[e.currency] = (totals[e.currency] || 0) + e.amount; const k = `${e.category}|${e.currency}`; byCat[k] = (byCat[k] || 0) + e.amount; }
  const receipts = eid => d.files.filter(f => f.expense_id === eid);
  const sendReceipt = files => { const eid = rcFor.current; if (!files?.length || !eid) return; const fd = new FormData(); for (const x of files) fd.append('files', x); fd.append('expense_id', eid); fd.append('taken_on', ex.find(e => e.id === eid)?.date || today()); run(() => api.post(`/trips/${t.id}/files`, fd), '영수증을 올렸습니다.').catch(() => {}); };
  const exportX = () => downloadXLSX(`${t.title}_비용`, [{ name: '비용', cols: [['date', '날짜'], [e => tr(e.category), '항목'], ['description', '내용'], ['paid_by_name', '결제자'], ['amount', '금액'], ['currency', '통화']], rows: ex }]).catch(e => toast(e.message));
  const people = [...d.members];
  return (
    <div className="card">
      <SecHead title="비용" sub={ex.length ? `${tr('합계')} ${totalsTxt(totals)}` : null} ed={ed} onAdd={() => setM({ date: today() >= t.start && today() <= t.end ? today() : t.start, currency: t.kind === 'overseas' && /베트남|viet/i.test(t.country || '') ? 'VND' : 'KRW', category: '식비', paid_by: d.members[0]?.id || '' })} addLabel="+ 비용 추가">
        {ex.length > 0 && <button className="btn sm" onClick={exportX}>{tr('엑셀')}</button>}
      </SecHead>
      {ex.length > 0 && <div className="tcosts">
        {Object.entries(totals).map(([c, n]) => <div key={c} className="tstat" style={{ '--c': 'var(--c-pink)' }}><b>{money(n, c)}</b><span>{tr('합계')} ({c})</span></div>)}
        {Object.entries(byCat).map(([k, n]) => { const [cat, c] = k.split('|'); return <div key={k} className="tstat sm" style={{ '--c': catColor(cat) }}><b>{money(n, c)}</b><span>{tr(cat)}</span></div>; })}
      </div>}
      {!ex.length ? <div className="empty">{tr('항공·숙박·교통·식비 등 출장 비용을 기록하세요. 영수증 사진도 붙일 수 있습니다.')}</div> : (
        <div className="ttable-wrap"><table className="ttable">
          <thead><tr><th>{tr('날짜')}</th><th>{tr('항목')}</th><th>{tr('내용')}</th><th>{tr('결제자')}</th><th className="amt">{tr('금액')}</th><th>{tr('영수증')}</th></tr></thead>
          <tbody>{ex.map(e => (
            <tr key={e.id} onClick={() => ed && setM(e)} className={ed ? 'click' : ''}>
              <td className="nw">{fmtW(e.date)}</td><td><span className="tbadge" style={{ '--c': catColor(e.category) }}>{tr(e.category)}</span></td>
              <td><Tx>{e.description || ''}</Tx></td><td className="nw">{e.paid_by_name || ''}</td><td className="amt nw"><b>{money(e.amount, e.currency)}</b></td>
              <td className="nw" onClick={x => x.stopPropagation()}>
                {receipts(e.id).map(f => <a key={f.id} className="trc" href={fileUrl(t.id, f)} onClick={x => { if (f.image) { x.preventDefault(); setView({ list: receipts(e.id).filter(r => r.image), i: receipts(e.id).filter(r => r.image).indexOf(f) }); } }} target="_blank" rel="noreferrer" title={f.name}>🧾</a>)}
                {ed && <button className="btn sm" onClick={() => { rcFor.current = e.id; rc.current?.click(); }} title={tr('영수증 사진 붙이기')}>+</button>}
              </td>
            </tr>))}</tbody>
        </table></div>)}
      <input ref={rc} type="file" accept="image/*,application/pdf" multiple hidden onChange={e => { sendReceipt(e.target.files); e.target.value = ''; }} />
      {m && <ItemModal title={tr(m.id ? '비용 고치기' : '비용 추가')}
        init={{ date: m.date, category: m.category || '기타', description: m.description || '', amount: m.amount ?? '', currency: m.currency || 'KRW', paid_by: m.paid_by || '' }}
        fields={[['date', '날짜', 'date'], ['category', '항목', 'chips', EXPENSE_CATS], ['description', '내용', 'text', { ph: '예: 하노이 호텔 3박' }], ['amount', '금액', 'money'], ['paid_by', '결제자', 'select', [['', tr('(없음)')], ...people.map(p => [p.id, p.name])]]]}
        onClose={() => setM(null)} onSave={f => save(m, { ...f, paid_by: f.paid_by ? Number(f.paid_by) : null })} onDelete={m.id ? () => del(m) : null} />}
      {view && <Lightbox list={view.list} index={view.i} setIndex={i => setView(i == null ? null : { ...view, i: typeof i === 'function' ? i(view.i) : i })} url={(f, dl) => fileUrl(t.id, f, dl)}
        onDelete={ed ? f => run(() => api.del(`/trips/${t.id}/files/${f.id}`), '지웠습니다.').then(() => setView(null)) : null} />}
    </div>
  );
}

// ───────────────── 프로젝트 화면의 '출장' 탭 ─────────────────
export function ProjectTrips({ project, trips }) {
  const nav = useNavigate();
  const td = today();
  const live = trips.filter(t => !t.cancelled);
  const now = trips.filter(t => ['now', 'plan'].includes(tripState(t, td)));
  const past = trips.filter(t => !['now', 'plan'].includes(tripState(t, td))).reverse();
  const n = { dom: live.filter(t => t.kind === 'domestic').length, ovs: live.filter(t => t.kind === 'overseas').length };
  return (
    <>
      <div className="toolbar">
        <span className="small">{tr('이 프로젝트에 연결된 출장 {n}건 (국내 {d} · 해외 {o})', { n: live.length, d: n.dom, o: n.ovs })}</span>
        <div className="sp" />
        <NavLink className="btn" to={`/trips?project=${project.id}`}>{tr('출장 메뉴에서 보기')}</NavLink>
        {!project.archived && <button className="btn primary" onClick={() => nav(`/trips?new=1&project=${project.id}`)}>{tr('+ 새 출장')}</button>}
      </div>
      {!trips.length ? <div className="empty card">{tr('연결된 출장이 없습니다. 출장을 등록할 때 이 프로젝트를 고르면 여기에 모입니다.')}</div> : <>
        {now.length > 0 && <section className="tgroup"><h2 className="tgroup-h" style={{ '--c': 'var(--c-blue)' }}>{tr('진행·예정')} <span className="small">{now.length}</span></h2>
          <div className="tcards">{now.map(t => <TripCard key={t.id} t={t} td={td} compact onClick={() => nav(`/trips/${t.id}`)} />)}</div></section>}
        {past.length > 0 && <section className="tgroup"><h2 className="tgroup-h" style={{ '--c': 'var(--c-green)' }}>{tr('지난 출장')} <span className="small">{past.length}</span></h2>
          <div className="tcards">{past.map(t => <TripCard key={t.id} t={t} td={td} compact onClick={() => nav(`/trips/${t.id}`)} />)}</div></section>}
      </>}
    </>
  );
}

// 프로젝트 달력·일정 화면의 날짜 칸에 보일 출장 표시 (그 날이 출장 기간 안이면). 누르면 출장 상세로
export function TripDayChips({ trips, d, compact }) {
  const nav = useNavigate();
  const on = (trips || []).filter(t => !t.cancelled && t.start <= d && t.end >= d);
  return on.map(t => {
    const [, kc] = KIND[t.kind] || KIND.domestic;
    const first = t.start === d || new Date(d + 'T00:00:00Z').getUTCDay() === 0; // 시작일·일요일(주 첫날)에는 제목
    return (
      <div key={'trip' + t.id} className={`ev tripev ${first ? 'first' : ''}`} style={{ '--k': kc }} title={`${tr('출장')}: ${t.title} (${fmtW(t.start)}~${fmtW(t.end)}) · ${t.members.map(m => m.name).join(', ')}`}
        onClick={e => { e.stopPropagation(); nav(`/trips/${t.id}`); }} onDoubleClick={e => e.stopPropagation()}>
        ✈ {first || !compact ? <Tx>{t.title}</Tx> : <span className="small">{tr('출장 중')}</span>}
      </div>
    );
  });
}
