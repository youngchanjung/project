import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useProject, FilterBar } from '../pages/Project.jsx';
import Dropdown, { DDCheck, DDRadio } from '../components/Dropdown.jsx';
import { addD, diff, fmt, fmtW, fmtY, dow, weekday, isPoint, downloadXLSX, taskCols } from '../util.js';
import ExportButton from '../components/ExportButton.jsx';
import { tr } from '../i18n.js';
import { Tx } from '../contentTr.jsx';

const COL = { 완료: 'var(--done)', 지연: 'var(--late)', 진행중: 'var(--prog)', 예정: 'var(--bar-plan)', 보류: 'var(--hold)' };
// 막대 안을 진행률만큼 진하게, 나머지는 연하게
const barBg = t => { const c = COL[t.st]; const p = Math.max(0, Math.min(100, Number(t.progress) || 0)); return (t.st === '진행중' || t.st === '지연') && p > 0 && p < 100 ? `linear-gradient(90deg, ${c} ${p}%, color-mix(in srgb, ${c} 38%, var(--panel)) ${p}%)` : c; };
const ST_ORDER = ['지연', '진행중', '예정', '보류', '완료'];
// 왼쪽 표의 열 (작업명 다음). [키, 제목, 폭]
const COLS = [['st', '상태', 120], ['start', '시작일', 150], ['end', '마감일', 150], ['owner', '담당', 130], ['company', '업체', 140], ['float', '여유', 90]];
const RH = 38;
const OPT0 = { cols: { st: true, start: true, end: true, owner: false, company: false, float: false }, base: true, deps: true, lbl: true, crit: true, critOnly: false, group: 'phase' };
const GROUPS = [['phase', '단계'], ['company', '업체'], ['trade', '공종'], ['owner', '담당'], ['state', '상태'], ['none', '없음']];
function loadOpt() {
  try {
    const o = JSON.parse(localStorage.getItem('gantt-opt') || 'null');
    if (o) return { ...OPT0, ...o, cols: { ...OPT0.cols, ...o.cols } };
    return { ...OPT0, deps: localStorage.getItem('gantt-deps') !== '0' };
  } catch { return OPT0; }
}

export default function Gantt() {
  const { filtered: all, phases, holidays, td, color, openTask, tasks, deps, project, toast, can, reload, bl, baseSel, setBaseSel, baselines, events, trips } = useProject();
  const navTo = useNavigate();
  // 하위 작업(WBS): 요약 작업 id 집합과 접힌 요약 작업
  const parentIds = new Set(tasks.map(t => t.parent_id).filter(Boolean));
  const [wfold, setWfold] = useState(() => new Set());
  const flipW = id => setWfold(f => { const n = new Set(f); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const [opt, setOptS] = useState(loadOpt);
  // 날짜 없는 할 일은 칸반·할 일 목록에서만. 'CP만 보기'면 크리티컬 작업만
  const raw = all.filter(t => !t.undated && (!opt.critOnly || t.crit));
  const setOpt = patch => setOptS(o => { const n = { ...o, ...patch }; try { localStorage.setItem('gantt-opt', JSON.stringify(n)); } catch {} return n; });
  const showDeps = opt.deps, showBase = opt.base;
  const [folded, setFolded] = useState(() => new Set());
  const [drag, setDrag] = useState(null); // { id, mode: move|start|end, x0, s0, e0, dd }
  const dragRef = useRef(null);
  const editable = can() && !project.archived;
  const hm = new Map(holidays.map(h => [h.date, h.name]));
  const workday = d => project.day_basis === 'calendar' || (weekday(d) !== 0 && weekday(d) !== 6 && !hm.has(d));
  const nextWork = d => { let g = 0; while (!workday(d) && g++ < 30) d = addD(d, 1); return d; };
  const prevWork = d => { let g = 0; while (!workday(d) && g++ < 30) d = addD(d, -1); return d; };
  function dragDates(g) {
    if (g.mode === 'move') {
      // 근무일 기준이면 근무일 수를 그대로 두고 옮김
      const s = nextWork(addD(g.s0, g.dd));
      if (project.day_basis === 'calendar') return { start: s, end: addD(g.e0, diff(g.s0, s)) };
      let n = 0; for (let d = g.s0; d <= g.e0; d = addD(d, 1)) if (workday(d)) n++;
      let e = s; for (let k = 1; k < n;) { e = addD(e, 1); if (workday(e)) k++; }
      return { start: s, end: e };
    }
    if (g.mode === 'start') { const s = nextWork(addD(g.s0, g.dd)); return { start: s > g.e0 ? g.e0 : s, end: g.e0 }; }
    const e = prevWork(addD(g.e0, g.dd)); return { start: g.s0, end: e < g.s0 ? g.s0 : e };
  }
  // 끄는 중이면 그 작업만 미리 옮겨서 그림
  const ts = drag ? raw.map(t => t.id === drag.id ? { ...t, ...dragDates(drag) } : t) : raw;
  const [zoom, setZoom] = useState(() => localStorage.getItem('gantt-zoom') || 'week');
  const wrap = useRef(null);
  const ppd = { day: 22, week: 7, month: 2.5 }[zoom];

  let min = raw.reduce((a, t) => t.start < a ? t.start : a, td), max = raw.reduce((a, t) => t.end > a ? t.end : a, td);
  min = addD(min, -((weekday(min) + 6) % 7) - 7); max = addD(max, 21);
  const days = diff(min, max), W = days * ppd, x = s => diff(min, s) * ppd;
  const beginDrag = (e, t, mode) => {
    if (!editable || e.button !== 0 || parentIds.has(t.id)) return;
    e.preventDefault(); e.stopPropagation();
    const g = { id: t.id, mode, x0: e.clientX, s0: t.start, e0: t.end, dd: 0, t };
    dragRef.current = g; setDrag(g);
  };
  useEffect(() => {
    if (!drag) return;
    const move = e => { const g = dragRef.current; const dd = Math.round((e.clientX - g.x0) / ppd); if (dd !== g.dd) { dragRef.current = { ...g, dd }; setDrag(dragRef.current); } };
    const up = async () => {
      const g = dragRef.current; dragRef.current = null; setDrag(null);
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      const nd = dragDates(g);
      if (!g.dd || (nd.start === g.s0 && nd.end === g.e0)) { if (!g.dd) openTask(g.id); return; }
      try {
        const r = await api.patch(`/projects/${project.id}/tasks/${g.id}`, { ...nd, version: g.t.version });
        const n = r?.shifted?.length || 0;
        toast(tr('{name}: {s} ~ {e} 로 옮겼습니다.', { name: g.t.name, s: fmt(nd.start), e: fmt(nd.end) }) + (n ? ' ' + tr('뒤따르는 작업 {n}건도 자동으로 조정했습니다.', { n }) : ''));
        await reload();
      } catch (err) { toast(err.message); }
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [drag?.id]); // eslint-disable-line

  useEffect(() => { if (wrap.current) wrap.current.scrollLeft = Math.max(0, x(td) - 200); }, [zoom]); // eslint-disable-line

  const phone = window.innerWidth < 700; // 휴대폰: 작업명만 두고 막대를 넓게
  const cols = phone ? [] : COLS.filter(([k]) => opt.cols[k]);
  const NAME_W = phone ? 140 : window.innerWidth < 1000 ? 230 : 360; // 좁은 화면에서는 작업명 칸을 줄임
  const LW = NAME_W + cols.reduce((a, c) => a + c[2], 0);
  const setZ = z => { setZoom(z); localStorage.setItem('gantt-zoom', z); };

  // 묶음 (단계·업체·공종·담당·상태·없음)
  const byField = (f, none) => [...new Set(ts.map(t => t[f] || ''))].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b)).map(o => ({ id: o, name: o || tr(none), dot: 'var(--muted)', has: t => (t[f] || '') === o }));
  const groups = ['owner', 'company', 'trade'].includes(opt.group)
    ? byField(opt.group, { owner: '담당 없음', company: '업체 없음', trade: '공종 없음' }[opt.group])
    : opt.group === 'state'
      ? ST_ORDER.map(st => ({ id: st, name: tr(st), dot: COL[st], has: t => t.st === st }))
      : opt.group === 'none'
        ? [{ id: 'all', name: tr('전체 작업'), dot: 'var(--accent)', has: () => true }]
        : [...phases.map(p => ({ id: p.id, name: p.name, dot: color(p.id), phase: p.id, has: t => t.phase_id === p.id })), { id: 0, name: tr('단계 없음'), dot: color(null), phase: null, has: t => !t.phase_id }];
  const gkey = g => `${opt.group}:${g.id}`;
  const byStart = (a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end);
  // 묶음 안에서 상위 작업 바로 아래에 하위 작업을 들여 씀. 접힌 요약 작업의 하위는 숨김
  const depthOf = new Map();
  const tree = list => {
    const ids = new Set(list.map(t => t.id)), kids = new Map(), out = [];
    for (const t of list) if (t.parent_id && ids.has(t.parent_id)) { if (!kids.has(t.parent_id)) kids.set(t.parent_id, []); kids.get(t.parent_id).push(t); }
    const walk = (t, d) => { depthOf.set(t.id, d); out.push(t); if (wfold.has(t.id)) return; for (const c of (kids.get(t.id) || []).sort(byStart)) walk(c, d + 1); };
    for (const t of list.filter(t => !t.parent_id || !ids.has(t.parent_id)).sort(byStart)) walk(t, 0);
    return out;
  };
  const live = groups.map(g => ({ ...g, ts: tree(ts.filter(g.has)) })).filter(g => g.ts.length);
  const allFolded = live.length > 0 && live.every(g => folded.has(gkey(g)));
  const fold = g => setFolded(f => { const n = new Set(f); n.has(gkey(g)) ? n.delete(gkey(g)) : n.add(gkey(g)); return n; });

  const tools = (
    <>
      <Dropdown label={`${tr('묶음')}: ${tr(Object.fromEntries(GROUPS)[opt.group] || '단계')}`} active={opt.group !== 'phase'}>
        {close => GROUPS.map(([k, n]) => <DDRadio key={k} checked={opt.group === k} onClick={() => { setOpt({ group: k }); close(); }}>{tr(n)}</DDRadio>)}
      </Dropdown>
      <button type="button" className={`tbtn ${opt.critOnly ? 'on' : ''}`} onClick={() => setOpt({ critOnly: !opt.critOnly })} title={tr('여유가 없어 늦어지면 전체 준공이 늦어지는 작업만 봅니다.')}>{opt.critOnly ? '✓ ' : ''}{tr('크리티컬 패스만')}</button>
      <Dropdown label={`${tr('기준선')}: ${baseSel ? (baselines.find(b => b.id === baseSel)?.name || '') : tr('현재')}`} active={!!baseSel}>
        {close => <>
          <div className="dd-h">{tr('막대 아래 회색 막대로 비교할 기준선')}</div>
          <DDRadio checked={!baseSel} onClick={() => { setBaseSel(0); close(); }}>{tr('현재 기준 일정')}</DDRadio>
          {baselines.map(b => <DDRadio key={b.id} checked={baseSel === b.id} onClick={() => { setBaseSel(b.id); setOpt({ base: true }); close(); }}>{b.name} <span className="small">{fmtY(b.created_at.slice(0, 10))} · {b.count}{tr('건')}</span></DDRadio>)}
          {can('pm') && !project.archived && <div className="dd-tools"><button className="btn sm primary" onClick={async () => {
            const name = window.prompt(tr('새 기준선 이름 (예: 최초 계획, 1차 변경 승인)'), tr('기준선') + ' ' + (baselines.length + 1));
            if (name == null) return;
            try { const r = await api.post(`/projects/${project.id}/baselines`, { name }); toast(tr('기준선 ‘{name}’을 저장했습니다. ({n}건)', { name: r.name, n: r.count })); setBaseSel(0); close(); await reload(); }
            catch (e) { toast(e.message); }
          }}>{tr('+ 지금 일정을 기준선으로 저장')}</button></div>}
        </>}
      </Dropdown>
      <Dropdown label={tr('표시')} active={!opt.cols.st || !opt.cols.start || !opt.cols.end || opt.cols.owner || opt.cols.company || opt.cols.float || !opt.base || !opt.deps || !opt.lbl || !opt.crit}>
        <div className="dd-h">{tr('왼쪽 표의 열')}</div>
        {COLS.map(([k, n]) => <DDCheck key={k} checked={opt.cols[k]} onChange={v => setOpt({ cols: { ...opt.cols, [k]: v } })}>{tr(n)}</DDCheck>)}
        <div className="dd-h">{tr('간트')}</div>
        <DDCheck checked={opt.base} onChange={v => setOpt({ base: v })}>{tr('기준 일정 표시')}</DDCheck>
        <DDCheck checked={opt.crit} onChange={v => setOpt({ crit: v })}>{tr('크리티컬 패스 강조')}</DDCheck>
        <DDCheck checked={opt.deps} onChange={v => setOpt({ deps: v })}>{tr('선행관계 화살표')}</DDCheck>
        <DDCheck checked={opt.lbl} onChange={v => setOpt({ lbl: v })}>{tr('막대 옆 날짜')}</DDCheck>
      </Dropdown>
      <label className="tcheck"><input type="checkbox" checked={allFolded} onChange={e => setFolded(e.target.checked ? new Set(live.map(gkey)) : new Set())} /> {tr('모두 접기')}</label>
      <Dropdown label={tr('범례')}>
        <div className="legend col">
          <span><i style={{ background: 'var(--bar-plan)' }} />{tr('예정')}</span><span><i style={{ background: 'var(--prog)' }} />{tr('진행중')}</span>
          <span><i style={{ background: 'var(--late)' }} />{tr('지연')}</span><span><i style={{ background: 'var(--done)' }} />{tr('완료')}</span>
          <span><i style={{ background: 'var(--hold)' }} />{tr('보류')}</span><span>{tr('◆ 마일스톤·제출·지급')}</span>
          <span>{tr('→ 선행관계 (빨간색: 순서가 어긋남)')}</span>
          <span><i style={{ background: 'var(--muted)', height: 3, opacity: .45 }} />{tr('기준 일정')}</span>
          <span><i style={{ background: 'transparent', outline: '2px solid var(--crit)' }} />{tr('크리티컬 패스 (여유 0일)')}</span>
          <span><i style={{ background: 'var(--wkend-strong)' }} />{tr('주말')}</span><span><i style={{ background: 'var(--hol)' }} />{tr('공휴일')}</span>
          <span><i style={{ background: 'var(--accent)', width: 2 }} />{tr('오늘')}</span>
        </div>
      </Dropdown>
    </>
  );
  const right = (
    <>
      <button className="tbtn accent" onClick={() => { if (wrap.current) wrap.current.scrollLeft = Math.max(0, x(td) - 200); }}>{tr('오늘')}</button>
      <div className="seg">{[['day', '일 단위'], ['week', '주 단위'], ['month', '월 단위']].map(([k, n]) => <button key={k} className={zoom === k ? 'on' : ''} onClick={() => setZ(k)}>{tr(n)}</button>)}</div>
      <button className="tbtn" onClick={printA3} title={tr('A3 가로로 인쇄하거나 PDF로 저장합니다.')}>🖨 {tr('인쇄 · PDF')}</button>
      <ExportButton toast={toast} make={() => {
        const order = new Map(phases.map((p, i) => [p.id, i]));
        const rows = [...ts].sort((a, b) => ((order.get(a.phase_id) ?? 999) - (order.get(b.phase_id) ?? 999)) || a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
        return downloadXLSX(`${project.name}_간트`, [{ name: '간트', cols: [...taskCols({ phases, tasks, deps }), [t => diff(t.start, t.end) + 1, '기간(일)']], rows }, { name: '공휴일', cols: [['date', '날짜'], ['name', '이름'], ['country', '국가']], rows: holidays }]);
      }} />
    </>
  );
  // A3 가로 인쇄: 인쇄용 클래스를 붙이고 브라우저 인쇄 창 (PDF로 저장 가능)
  function printA3() {
    document.body.classList.add('print-gantt');
    const done = () => { document.body.classList.remove('print-gantt'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => window.print(), 50);
  }
  if (!ts.length) return <><FilterBar right={right}>{tools}</FilterBar><div className="empty">{tr('표시할 작업이 없습니다.')}</div></>;

  // 날짜 눈금·주말·공휴일
  const scale = [], bg = [];
  for (let i = 0; i <= days; i++) {
    const d = addD(min, i), wd = weekday(d), off = wd === 0 || wd === 6 || hm.has(d);
    if (d.endsWith('-01') || i === 0) {
      const nm = addD(d.slice(0, 7) + '-01', 32).slice(0, 7) + '-01';
      scale.push(<div key={'m' + d} className="gmon" style={{ left: x(d), width: Math.min(x(nm), W) - x(d) }}>{d.slice(0, 4)}-{d.slice(5, 7)}</div>);
      if (i) bg.push(<div key={'ml' + d} className="gmline" style={{ left: x(d) }} />);
    }
    if (zoom === 'day') scale.push(<div key={'t' + d} className={`gtick gday ${off ? 'off' : ''} ${d === td ? 'today' : ''}`} style={{ left: x(d), width: ppd }} title={hm.get(d)}>{+d.slice(8)}</div>);
    else if (zoom === 'week' && wd === 1) scale.push(<div key={'t' + d} className="gtick" style={{ left: x(d), width: 7 * ppd }}>{fmt(d)}</div>);
    if (zoom !== 'month' && (wd === 0 || wd === 6)) bg.push(<div key={'w' + d} className="gbg" style={{ left: x(d), width: ppd, background: 'var(--wkend-strong)' }} />);
    if (hm.has(d)) bg.push(<div key={'h' + d} className="gbg" style={{ left: x(d), width: Math.max(ppd, 2), background: 'var(--hol)' }} title={hm.get(d)} />);
  }
  if (zoom !== 'day') scale.push(<div key="today" className="gtoday-tag" style={{ left: x(td) + ppd / 2 }}>{fmt(td)}</div>);
  // 간트 머리 기간 표시 (우기·검측 주간 등): 머리 셋째 줄에 이름 띠, 본문에 옅은 배경
  const evs = events.filter(e => e.end >= min && e.start <= max);
  for (const e of evs) {
    const l = x(e.start < min ? min : e.start), w = Math.max(ppd, (diff(e.start < min ? min : e.start, e.end > max ? max : e.end) + 1) * ppd);
    scale.push(<div key={'ev' + e.id} className="gev" style={{ left: l, width: w, '--k': e.color }} title={`${e.name} ${fmt(e.start)}~${fmt(e.end)}`}>{e.name}</div>);
    bg.push(<div key={'evb' + e.id} className="gbg" style={{ left: l, width: w, background: e.color, opacity: .1 }} />);
  }
  // 12/10 이 프로젝트에 연결된 출장: 머리 띠(✈)와 본문 옅은 배경. 누르면 출장 상세로
  const tripsIn = (trips || []).filter(t => !t.cancelled && t.end >= min && t.start <= max);
  for (const t of tripsIn) {
    const s = t.start < min ? min : t.start, e = t.end > max ? max : t.end;
    const l = x(s), w = Math.max(ppd, (diff(s, e) + 1) * ppd), k = t.kind === 'overseas' ? 'var(--c-blue)' : 'var(--c-green)';
    scale.push(<div key={'trip' + t.id} className="gev gtrip" style={{ left: l, width: w, '--k': k }} title={`${tr('출장')}: ${t.title} ${fmt(t.start)}~${fmt(t.end)} · ${t.members.map(m => m.name).join(', ')}`} onClick={() => navTo(`/trips/${t.id}`)}>✈ {t.title}</div>);
    bg.push(<div key={'tripb' + t.id} className="gbg" style={{ left: l, width: w, background: k, opacity: .07 }} />);
  }
  const grid = zoom === 'month' ? null : { backgroundImage: 'linear-gradient(to right, var(--line) 1px, transparent 1px)', backgroundSize: `${zoom === 'day' ? ppd : 7 * ppd}px 100%` };

  // 표의 날짜: 올해는 11/28 (토), 다른 해는 2027.1.4 (월)
  const dshow = d => d.slice(0, 4) === td.slice(0, 4) ? fmtW(d) : `${d.slice(0, 4)}.${fmt(d).replace('/', '.')} (${dow(d)})`;
  const cell = (t, k) => k === 'st' ? <span className={`badge b-${t.st}`}><span className="bdot" />{tr(t.st)}</span>
    : k === 'start' ? dshow(t.start) : k === 'end' ? (isPoint(t) ? '' : dshow(t.end))
    : k === 'float' ? (t.float == null ? '' : <span className={t.crit ? 'fcrit' : ''}>{t.float}{tr('일')}</span>) : t[k];
  const rows = [], rowOf = new Map();
  for (const g of live) {
    const gt = g.ts, isF = folded.has(gkey(g));
    const gs = gt.reduce((a, t) => t.start < a ? t.start : a, gt[0].start), ge = gt.reduce((a, t) => t.end > a ? t.end : a, gt[0].end);
    rows.push(
      <div key={'g' + g.id} className="grow grp" onClick={() => fold(g)} title={tr(isF ? '펼치기' : '접기')}>
        <div className="glabel" style={{ width: LW }}><span className="gtog">{isF ? '+' : '−'}</span><span className="dot" style={{ background: g.dot }} />{g.name} <span className="small">({gt.length})</span></div>
        <div className="gbody" style={{ width: W }}><div className="gsum" style={{ left: x(gs), width: (diff(gs, ge) + 1) * ppd }} title={`${g.name}: ${gs} ~ ${ge}`} /></div>
      </div>
    );
    if (isF) continue;
    for (const t of gt) {
      rowOf.set(t.id, rows.length);
      const pt = isPoint(t), lbl = zoom === 'month' || !opt.lbl ? '' : `${fmt(t.start)}${t.end !== t.start ? '~' + fmt(t.end) : ''}`;
      const b = bl(t), base = showBase && b && (b.end !== t.end || b.start !== t.start);
      const slip = b && t.end > b.end ? diff(b.end, t.end) : 0, crit = opt.crit && t.crit;
      const isSum = parentIds.has(t.id), dep = depthOf.get(t.id) || 0, over = t.deadline && t.end > t.deadline;
      rows.push(
        <div key={t.id} className={`grow ${t.st === '지연' ? 'late' : ''}`}>
          <div className={`glabel gcells ${t.st === '완료' ? 'done' : ''}`} style={{ width: LW }} onClick={() => openTask(t.id)} title={t.name}>
            <div className={`gc name ${isSum ? 'gsumname' : ''}`} style={{ width: NAME_W, paddingLeft: 8 + dep * 18 }}>
              {isSum && <span className="gtog" onClick={e => { e.stopPropagation(); flipW(t.id); }} title={tr(wfold.has(t.id) ? '펼치기' : '접기')}>{wfold.has(t.id) ? '+' : '−'}</span>}
              {t.st === '완료' && <span className="gdone">✓</span>}<span className="small">{t.code}</span> {t.is_key ? '★' : ''}<Tx>{t.name}</Tx>{over && <span className="slip" title={tr('종료일이 마감 기한보다 {n}일 늦습니다.', { n: diff(t.deadline, t.end) })}> ⚠</span>}</div>
            {cols.map(([k, , w]) => <div key={k} className={`gc ${k}`} style={{ width: w }}>{cell(t, k)}</div>)}
          </div>
          <div className="gbody" style={{ width: W }}>
            {base && <div className="gbase" style={{ left: x(b.start), width: Math.max(3, (diff(b.start, b.end) + 1) * ppd) }} title={`${tr('기준 일정')} ${b.start} ~ ${b.end}`} />}
            {t.deadline && <div className={`gdl ${over ? 'over' : ''}`} style={{ left: x(t.deadline) + ppd / 2 - 6 }} title={`${tr('마감 기한')} ${t.deadline}`} />}
            {isSum ? <div className={`gwbs ${crit ? 'crit' : ''}`} onClick={() => openTask(t.id)} style={{ left: x(t.start), width: (diff(t.start, t.end) + 1) * ppd }} title={`${t.name} (${t.start} ~ ${t.end}) · ${t.progress || 0}%`}><i style={{ width: `${t.progress || 0}%` }} /></div>
            : pt
              ? <div className={`gms ${crit ? 'crit' : ''} ${editable ? 'drag' : ''} ${drag?.id === t.id ? 'dragging' : ''}`} onClick={() => !editable && openTask(t.id)} onPointerDown={e => beginDrag(e, t, 'move')} style={{ left: x(t.start) + ppd / 2 - 6, background: COL[t.st] }} title={`${t.name} (${t.start})`} />
              : <div className={`gbar ${crit ? 'crit' : ''} ${editable ? 'drag' : ''} ${drag?.id === t.id ? 'dragging' : ''}`} onClick={() => !editable && openTask(t.id)} onPointerDown={e => beginDrag(e, t, 'move')} style={{ left: x(t.start), width: (diff(t.start, t.end) + 1) * ppd, background: barBg(t) }} title={`${t.name} (${t.start} ~ ${t.end})${t.progress ? ` · ${t.progress}%` : ''}${t.float != null ? ` · ${tr('여유')} ${t.float}${tr('일')}${t.crit ? ' (CP)' : ''}` : ''}${editable ? '\n' + tr('끌어서 옮기고, 양 끝을 끌어 기간을 바꿉니다. 누르면 편집 창이 열립니다.') : ''}`}>
                {editable && <><i className="gh l" onPointerDown={e => beginDrag(e, t, 'start')} /><i className="gh r" onPointerDown={e => beginDrag(e, t, 'end')} /></>}
              </div>}
            <span className="glbl" style={{ left: (pt ? x(t.start) + ppd / 2 + 12 : x(t.end) + ppd + 6) }}>{lbl}{slip > 0 ? <b style={{ color: 'var(--late)' }}> +{slip}{tr('일')}</b> : null}</span>
          </div>
        </div>
      );
    }
    // 단계로 묶었을 때: 이 단계에 새 작업 추가 (편집 창이 단계가 정해진 채로 열림)
    if (editable && opt.group === 'phase') rows.push(
      <div key={'a' + g.id} className="grow addrow">
        <div className="glabel" style={{ width: LW }} onClick={() => openTask(null, { phase_id: g.phase ?? '', start: td, end: td })}>{tr('+ 새 작업 추가')}</div>
        <div className="gbody" style={{ width: W }} />
      </div>
    );
  }
  // 선행관계 화살표 (FS: 끝→시작, SS: 시작→시작, FF: 끝→끝)
  const arrows = [];
  if (showDeps) {
    const byId = new Map(ts.map(t => [t.id, t]));
    const endX = t => isPoint(t) ? x(t.start) + ppd / 2 + 7 : x(t.end) + ppd;
    const startX = t => isPoint(t) ? x(t.start) + ppd / 2 - 7 : x(t.start);
    for (const d of deps) {
      const a = byId.get(d.pred_id), b = byId.get(d.succ_id);
      if (!a || !b || !rowOf.has(a.id) || !rowOf.has(b.id)) continue;
      const y1 = rowOf.get(a.id) * RH + RH / 2, y2 = rowOf.get(b.id) * RH + RH / 2;
      const x1 = d.kind === 'SS' ? startX(a) : endX(a), x2 = d.kind === 'FF' ? endX(b) : startX(b);
      const path = d.kind === 'SS' ? `M${x1},${y1} H${Math.min(x1, x2) - 6} V${y2} H${x2}`
        : d.kind === 'FF' ? `M${x1},${y1} H${Math.max(x1, x2) + 6} V${y2} H${x2}`
        : x2 - x1 >= 12 ? `M${x1},${y1} H${x1 + 6} V${y2} H${x2}`
        : `M${x1},${y1} H${x1 + 6} V${y2 > y1 ? y2 - RH / 2 : y2 + RH / 2} H${x2 - 6} V${y2} H${x2}`;
      const bad = a.st !== '완료' && (d.kind === 'FS' ? b.start <= a.end : d.kind === 'SS' ? b.start < a.start : b.end < a.end);
      arrows.push(<path key={d.id} d={path} className={bad ? 'bad' : ''} markerEnd={`url(#${bad ? 'ah-bad' : 'ah'})`}><title>{`${a.code || a.name} → ${b.code || b.name} (${d.kind}${d.lag ? (d.lag > 0 ? '+' : '') + d.lag : ''})`}</title></path>);
    }
  }
  return (
    <>
      <FilterBar right={right}>{tools}</FilterBar>
      <div className="gwrap" ref={wrap}>
        <div style={{ width: W + LW }}>
          <div className="ghead">
            <div className="glabel gcells head" style={{ width: LW }}>
              <div className="gc name" style={{ width: NAME_W }}>{tr('작업명')}</div>
              {cols.map(([k, n, w]) => <div key={k} className="gc" style={{ width: w }}>{tr(n)}</div>)}
            </div>
            <div className="gscale" style={{ width: W, height: evs.length || tripsIn.length ? 84 : undefined }}>{scale}</div>
          </div>
          <div style={{ position: 'relative' }}>
            <div style={{ position: 'absolute', left: LW, top: 0, bottom: 0, width: W, pointerEvents: 'none' }}>
              {bg}
              {grid && <div className="ggrid" style={grid} />}
              <div className="todayline" style={{ left: x(td) + ppd / 2 }} title={tr('오늘')} />
            </div>
            {rows}
            {arrows.length > 0 && <svg className="garrows" style={{ left: LW, width: W, height: rows.length * RH }}>
              <defs>{[['ah', 'var(--muted)'], ['ah-bad', 'var(--late)']].map(([id, c]) => <marker key={id} id={id} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill={c} /></marker>)}</defs>
              {arrows}
            </svg>}
          </div>
        </div>
      </div>
    </>
  );
}
