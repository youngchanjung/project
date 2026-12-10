import { setDateHolidays } from '../components/DateInput.jsx';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react';
import { NavLink, Routes, Route, Navigate, useParams, useSearchParams, useLocation } from 'react-router-dom';
import { api } from '../api.js';
import { useApp, rememberProject } from '../App.jsx';
import Dropdown from '../components/Dropdown.jsx';
import { today, stateOf, phaseColor, ROLE_NAME, PALETTE, catOf } from '../util.js';
import Board from '../views/Board.jsx';
import Schedule from '../views/Schedule.jsx';
import Dashboard from '../views/Dashboard.jsx';
import Gantt from '../views/Gantt.jsx';
import Calendar from '../views/Calendar.jsx';
import TaskList from '../views/TaskList.jsx';
import Issues from '../views/Issues.jsx';
import Settings from '../views/Settings.jsx';
import Meetings from '../views/Meetings.jsx';
import Lookahead from '../views/Lookahead.jsx';
import Workload from '../views/Workload.jsx';
import Plan from '../views/Plan.jsx';
import Progress from '../views/Progress.jsx';
import SCurve from '../views/SCurve.jsx';
import Photos from '../views/Photos.jsx';
import { ProjectTrips } from './Trips.jsx';
import TaskModal from '../components/TaskModal.jsx';
import IssueModal from '../components/IssueModal.jsx';
import { tr } from '../i18n.js';
import Icon from '../components/Icon.jsx';

// 탭 아이콘·색·묶음 (12/9 메뉴 디자인: 제목 줄 오른쪽 가로 한 줄)
const TAB_META = {
  gantt: ['gantt', 'blue', 'plan'], lookahead: ['eye', 'teal', 'plan'], tasks: ['list', 'slate', 'plan'], calendar: ['calendar', 'green', 'plan'], schedule: ['calendar', 'green', 'plan'], plan: ['calusers', 'teal', 'plan'],
  progress: ['edit', 'orange', 'track'], scurve: ['trend', 'purple', 'track'], dashboard: ['grid', 'blue', 'track'], photos: ['camera', 'amber', 'track'], workload: ['users', 'purple', 'track'],
  issues: ['alert', 'red', 'collab'], board: ['kanban', 'pink', 'collab'], meetings: ['mic', 'teal', 'collab'], trips: ['plane', 'teal', 'collab'], settings: ['settings', 'slate', 'set']
};
const GROUP_NAME = { plan: '일정', track: '현황', collab: '협업', set: '' };

const Ctx = createContext(null);
export const useProject = () => useContext(Ctx);

const RANK = { viewer: 0, member: 1, pm: 2 };

export default function Project() {
  const { id } = useParams();
  const { toast, user } = useApp();
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [modal, setModal] = useState(null); // {kind:'task'|'issue', id|null, preset}
  const [filter, setFilter] = useState({ off: [], q: '', hideDone: false });
  const [sp, setSp] = useSearchParams();
  // 비교할 기준선: 0 = 현재 기준 일정(작업의 기준 시작·종료), 숫자 = 저장한 기준선 버전
  const [baseSel, setBaseSel] = useState(0);
  const [baseRows, setBaseRows] = useState(null);
  const td = today();
  const loc = useLocation();
  // 휴대폰에서 탭 줄이 옆으로 넘칠 때 지금 탭이 보이게
  useEffect(() => { document.querySelector('.tabs .tab.active')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }, [loc.pathname, data ? 1 : 0]);

  // 12/9: 탭 메뉴가 제목 줄 오른쪽에 다 들어가지 않으면 제목 아래 한 줄로 내려 여러 줄로 보여 줌 (옆으로 밀어야 보이는 탭이 없게)
  const [stack, setStack] = useState(false);
  const stackAt = useRef(0);
  useLayoutEffect(() => {
    const rib = document.querySelector('.phead.inhead .tabs.ribbon');
    if (!rib) return;
    let raf;
    const check = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!stackAt.current && rib.scrollWidth > rib.clientWidth + 2) { stackAt.current = window.innerWidth; setStack(true); }
        else if (stackAt.current && window.innerWidth > stackAt.current + 40) { stackAt.current = 0; setStack(false); }
      });
    };
    check();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null;
    ro?.observe(rib);
    window.addEventListener('resize', check);
    return () => { cancelAnimationFrame(raf); ro?.disconnect(); window.removeEventListener('resize', check); };
  });

  const reload = useCallback(() => api.get(`/projects/${id}/data`).then(setData).catch(e => setErr(e.message)), [id]);
  useEffect(() => { setData(null); setBaseSel(0); reload(); rememberProject(Number(id)); }, [reload]); // eslint-disable-line
  useEffect(() => {
    if (!baseSel) { setBaseRows(null); return; }
    api.get(`/projects/${id}/baselines/${baseSel}`).then(b => setBaseRows(new Map(b.rows.map(r => [r.task_id, r])))).catch(() => { setBaseSel(0); setBaseRows(null); });
  }, [id, baseSel]);
  // 날짜 달력에 이 프로젝트의 공휴일 표시
  useEffect(() => { setDateHolidays(data?.holidays || null); return () => setDateHolidays(null); }, [data?.holidays]);
  // ?open=ID 로 들어오면 해당 작업/이슈 열기 (홈 화면 링크)
  useEffect(() => {
    const open = sp.get('open');
    if (open && data) {
      setModal({ kind: location.pathname.endsWith('/issues') ? 'issue' : 'task', id: Number(open) });
      sp.delete('open'); setSp(sp, { replace: true });
    }
  }, [data, sp, setSp]);

  const tasks = useMemo(() => (data?.tasks || []).map(t => ({ ...t, st: stateOf(t, td) })), [data, td]);
  const filtered = useMemo(() => {
    const q = filter.q.trim().toLowerCase();
    return tasks.filter(t => !filter.off.includes(t.phase_id ?? 0))
      .filter(t => !filter.hideDone || t.st !== '완료')
      .filter(t => !q || [t.code, t.name, t.name_en, t.owner, t.company, t.trade, t.note, t.type].join(' ').toLowerCase().includes(q));
  }, [tasks, filter]);

  if (err) return <main className="page"><div className="err">{err}</div></main>;
  if (!data) return <div className="loading">{tr('불러오는 중…')}</div>;

  const role = data.role;
  const can = (need = 'member') => RANK[role] >= RANK[need];
  const color = pid => phaseColor(data.phases, pid);
  const ctx = {
    ...data, tasks, filtered, filter, setFilter, reload, role, can, color, td, toast,
    baseSel, setBaseSel, baselines: data.baselines || [], events: data.events || [],
    // 이 작업의 기준선 {start, end} (없으면 null)
    bl: t => {
      if (baseSel) { const r = baseRows?.get(t.id); return r ? { start: r.start, end: r.end } : null; }
      return t.baseline_end ? { start: t.baseline_start || t.baseline_end, end: t.baseline_end } : null;
    },
    openTask: (taskId, preset) => setModal({ kind: 'task', id: taskId ?? null, preset }),
    openIssue: (issueId, preset) => setModal({ kind: 'issue', id: issueId ?? null, preset }),
    // 저장 결과로 자동 조정된 작업이 있으면 알림
    afterSave: r => { if (r?.shifted?.length) toast(tr('선행관계에 따라 작업 {n}건의 날짜가 자동으로 조정되었습니다.', { n: r.shifted.length })); return reload(); }
  };
  const p = data.project;
  const cat = catOf(p.category);
  const isCons = cat.key === 'construction';
  const NAMES = {
    dashboard: tr('대시보드'), gantt: tr('간트'), lookahead: tr('룩어헤드'), progress: tr('진척 입력'), scurve: tr('공정률'), photos: tr('현장 사진'), calendar: tr('달력'), schedule: tr('일정'), tasks: tr(isCons ? '작업 목록' : '할 일 목록'),
    board: tr('칸반'), workload: tr('업무량'), plan: tr('배치 달력'), issues: `${tr('이슈')} (${data.issues.filter(i => i.status !== '해결완료').length})`, meetings: tr('회의록'), trips: tr('출장'), settings: tr('설정')
  };
  // 외부 협력자: 자기 카드 관련 화면만
  const EXT_TABS = ['board', 'tasks', 'calendar', 'gantt', 'workload'];
  const tabs = cat.tabs.filter(k => !user.external || EXT_TABS.includes(k)).map(k => [k, NAMES[k]]);

  const menu = (
    <nav className="tabs ribbon">
      {['plan', 'track', 'collab', 'set'].flatMap(g => tabs.filter(([k]) => (TAB_META[k]?.[2] || 'set') === g)).map(([k, n], i, arr) => {
        const [ic, c, g] = TAB_META[k] || ['grid', 'slate', 'set'];
        const first = i === 0 || (TAB_META[arr[i - 1][0]]?.[2] || 'set') !== g;
        const label = k === 'issues' ? tr('이슈') : n;
        const cnt = k === 'issues' ? data.issues.filter(x => x.status !== '해결완료').length : null;
        return [
          first && <span key={'g' + g} className={`tab-grp g-${g}`} title={GROUP_NAME[g] ? tr(GROUP_NAME[g]) : undefined} />,
          <NavLink key={k} to={`/projects/${id}/${k}`} end={k !== 'meetings'} className={`tab t-${k}`} style={{ '--c': `var(--c-${c})` }}>
            <Icon name={ic} className="icn tab-icn" /><span className="tab-t">{label}</span>{cnt != null && cnt > 0 && <b className="tab-cnt" title={n}>{cnt}</b>}
          </NavLink>
        ];
      })}
    </nav>
  );

  return (
    <Ctx.Provider value={ctx}>
      <main className="page">
        <div className={`phead inhead ${stack ? 'stack' : ''}`}>
          <span className="picon" style={{ background: cat.color }}>{(p.name || '?').slice(0, 1)}</span>
          <div className="ptitle">
            <h1 className="title"><span className="catbadge" style={{ '--c': cat.color }} title={tr(cat.desc)}>{cat.icon} {tr(cat.name)}</span>{p.name}{p.archived && <span className="badge b-보류" style={{ marginLeft: 8, verticalAlign: 3 }}>{tr('보관됨')}</span>}</h1>
            <span className="small">{[p.code, p.client, `${tr('내 역할')}: ${tr(ROLE_NAME[role])}`, tr(p.day_basis === 'calendar' ? '달력일 기준' : '근무일 기준')].filter(Boolean).join(' · ')}</span>
          </div>
          {menu}
          {user.external && <span className="badge b-보류" title={tr('참여 프로젝트에서 내가 맡은 카드만 보입니다.')}>{tr('외부 협력자')}</span>}
          {can() && !user.external && <button className="btn" onClick={() => ctx.openIssue(null)}>{tr('+ 이슈')}</button>}
          {can() && !user.external && <button className="btn primary" onClick={() => ctx.openTask(null)}>{tr(isCons ? '+ 작업' : '+ 할 일')}</button>}
        </div>
        <Routes>
          <Route index element={<Navigate to={`/projects/${id}/${cat.view}${location.search}`} replace />} />
          <Route path="dashboard" element={<><FilterBar /><Dashboard /></>} />
          <Route path="board" element={<Board />} />
          <Route path="workload" element={<Workload />} />
          <Route path="plan" element={<Plan />} />
          <Route path="schedule" element={<Schedule />} />
          <Route path="gantt" element={<Gantt />} />
          <Route path="lookahead" element={<Lookahead />} />
          <Route path="progress" element={<Progress />} />
          <Route path="scurve" element={<SCurve />} />
          <Route path="photos" element={<Photos />} />
          <Route path="calendar" element={<><FilterBar /><Calendar /></>} />
          <Route path="tasks" element={<><FilterBar /><TaskList /></>} />
          <Route path="issues" element={<Issues />} />
          <Route path="meetings/*" element={<Meetings />} />
          <Route path="trips" element={<ProjectTrips project={p} trips={data.trips || []} />} />
          <Route path="settings" element={<Settings />} />
          <Route path="*" element={<Navigate to={`/projects/${id}/${cat.view}`} />} />
        </Routes>
      </main>
      {modal?.kind === 'task' && <TaskModal id={modal.id} preset={modal.preset} onClose={() => setModal(null)} />}
      {modal?.kind === 'issue' && <IssueModal id={modal.id} preset={modal.preset} onClose={() => setModal(null)} />}
    </Ctx.Provider>
  );
}

// 검색·단계·완료 숨기기 (대시보드·간트·달력·작업 목록 공통). children: 화면별 도구 (오른쪽에 붙음)
export function FilterBar({ children, right }) {
  const { phases, filter, setFilter, color, tasks } = useProject();
  const groups = [...phases.filter(p => tasks.some(t => t.phase_id === p.id)).map(p => ({ id: p.id, name: p.name })), ...(tasks.some(t => !t.phase_id) ? [{ id: 0, name: tr('단계 없음') }] : [])];
  const set = (gid, on) => setFilter({ ...filter, off: on ? filter.off.filter(x => x !== gid) : [...filter.off, gid] });
  const shown = groups.filter(g => !filter.off.includes(g.id)).length;
  // 휴대폰 화면: 검색창만 두고 나머지 도구는 '보기 설정'을 눌렀을 때 펼침
  const [more, setMore] = useState(false);
  return (
    <div className={`toolbar fbar ${more ? 'more' : ''}`}>
      <input type="search" className="tsearch" placeholder={tr('작업명·담당·ID 검색')} value={filter.q} onChange={e => setFilter({ ...filter, q: e.target.value })} />
      <button type="button" className="btn fb-more" onClick={() => setMore(!more)} aria-expanded={more}>{more ? '▾' : '▸'} {tr('보기 설정')}</button>
      <Dropdown label={shown === groups.length ? tr('단계: 전체') : tr('단계: {n}개', { n: shown })} active={shown !== groups.length} title={tr('보여 줄 단계를 고릅니다.')}>
        <div className="dd-tools">
          <button className="btn sm" onClick={() => setFilter({ ...filter, off: [] })}>{tr('모두 보기')}</button>
          <button className="btn sm" onClick={() => setFilter({ ...filter, off: groups.map(g => g.id) })}>{tr('모두 끄기')}</button>
        </div>
        {groups.map(g => (
          <label key={g.id} className="dd-row">
            <input type="checkbox" checked={!filter.off.includes(g.id)} onChange={e => set(g.id, e.target.checked)} />
            <span className="dot" style={{ background: g.id ? color(g.id) : '#8a93a6' }} /><span className="t">{g.name}</span>
            <button className="btn sm only" onClick={e => { e.preventDefault(); setFilter({ ...filter, off: groups.map(x => x.id).filter(x => x !== g.id) }); }}>{tr('이것만')}</button>
          </label>
        ))}
      </Dropdown>
      <button type="button" className={`tbtn ${filter.hideDone ? 'on' : ''}`} onClick={() => setFilter({ ...filter, hideDone: !filter.hideDone })}>{filter.hideDone ? '✓ ' : ''}{tr('완료 숨기기')}</button>
      {children}
      <div className="sp" />
      {right}
    </div>
  );
}
