import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import Bell from './components/Bell.jsx';
import Icon from './components/Icon.jsx';
import PageTip, { resetTips } from './components/PageTip.jsx';
import { Routes, Route, NavLink, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { PALETTE, CATEGORIES, personColor, catAllowed } from './util.js';
import { api } from './api.js';
import Login from './pages/Login.jsx';
import Home, { CategoryPage, ProjectsHome } from './pages/Home.jsx';
import MyTasks from './pages/MyTasks.jsx';
import Project from './pages/Project.jsx';
import Admin from './pages/Admin.jsx';
import Trips, { TripDetail } from './pages/Trips.jsx';
import Modal from './components/Modal.jsx';
import { tr, LANGS, getLang, setLang } from './i18n.js';
import { initContentTr, setContentTr, useContentTrState } from './contentTr.jsx';
import { InstallModal, UpdateBar } from './components/InstallApp.jsx';
import { clearApiCache, isStandalone } from './pwa.js';

// 글씨 크기 (이 브라우저에 기억). 기본은 '크게' = 지금 크기
const FONT_SIZES = [['0.8', '작게'], ['0.9', '보통'], ['1', '크게']];
// 12/9: 화면 너비에 따라 글씨를 자동으로 줄임 (넓은 모니터 1700px 이상 = 지금 크기 그대로).
// 실제 글씨 배율(--fs) = 고른 글씨 크기 × 화면 너비 배율. 창 크기를 바꾸거나 휴대폰을 돌리면 다시 계산
const AUTO_STEPS = [[420, 0.76], [700, 0.82], [1000, 0.86], [1280, 0.9], [1700, 1]];
export function autoScale(w = window.innerWidth) {
  if (w <= AUTO_STEPS[0][0]) return AUTO_STEPS[0][1];
  for (let i = 1; i < AUTO_STEPS.length; i++) {
    const [w0, s0] = AUTO_STEPS[i - 1], [w1, s1] = AUTO_STEPS[i];
    if (w <= w1) return +(s0 + (s1 - s0) * (w - w0) / (w1 - w0)).toFixed(3);
  }
  return 1;
}
let userFont = '1';
const applyFont = v => { userFont = v; document.documentElement.style.setProperty('--fs', String(+(Number(v) * autoScale()).toFixed(3))); };
let resizeT;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { applyFont(userFont); window.dispatchEvent(new Event('font-scale')); }, 120); });
const savedFont = () => { try { const v = localStorage.getItem('font-scale'); if (FONT_SIZES.some(f => f[0] === v)) return v; } catch {} return '1'; };
applyFont(savedFont());
function FontSelect() {
  const [v, setV] = useState(savedFont);
  const change = e => { const n = e.target.value; setV(n); applyFont(n); try { localStorage.setItem('font-scale', n); } catch {} };
  return (
    <label className="tbox tsel" style={{ '--c': 'var(--c-teal)' }} title={tr('글씨 크기')}><Icon name="type" />
      <select value={v} onChange={change} aria-label={tr('글씨 크기')}>
        {FONT_SIZES.map(([k, n]) => <option key={k} value={k}>{tr('글씨')} {tr(n)}</option>)}
      </select></label>
  );
}

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export default function App() {
  const [user, setUser] = useState(undefined);
  const [toastMsg, setToastMsg] = useState(null);
  const [tools, setTools] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [appOpen, setAppOpen] = useState(false);
  // 왼쪽 메뉴 펼침 (좁은 화면에서는 처음에 접어 둠)
  // 휴대폰처럼 좁은 화면에서는 메뉴가 화면을 덮으므로 항상 접힌 채로 시작하고, 다른 화면으로 가면 닫음
  const narrow = () => window.innerWidth <= 1000;
  const [side, setSide] = useState(() => { if (narrow()) return false; try { const v = localStorage.getItem('side-open'); if (v) return v === '1'; } catch {} return true; });
  const [lang, setLangState] = useState(getLang());
  // 화면 언어 바꾸기: 이 브라우저에 기억하고, 로그인한 경우 계정에도 저장
  const changeLang = useCallback(l => {
    setLang(l); setLangState(l);
    api.post('/auth/lang', { lang: l }).catch(() => {});
  }, []);
  const nav = useNavigate();
  // 12/9: 위쪽 도구(글씨·언어·이름·비밀번호·로그아웃)가 한 줄에 다 안 들어가면 ⋯ 메뉴 안으로 접음
  const [compact, setCompact] = useState(false);
  const compactAt = useRef(0);
  useLayoutEffect(() => {
    let raf;
    const check = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const items = [...document.querySelectorAll('.topbar .tb-tools > *')];
        if (!items.length) return;
        const wrapped = items.some(e => e.offsetTop > items[0].offsetTop + 8);
        if (!compactAt.current && wrapped && window.innerWidth > 700) { compactAt.current = window.innerWidth; setCompact(true); }
        else if (compactAt.current && window.innerWidth > compactAt.current + 40) { compactAt.current = 0; setCompact(false); }
      });
    };
    check();
    window.addEventListener('resize', check);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', check); };
  });
  const where = useLocation();
  useEffect(() => { if (narrow()) setSide(false); }, [where.pathname]);

  const toast = useCallback(msg => { setToastMsg(msg); clearTimeout(window.__t); window.__t = setTimeout(() => setToastMsg(null), 3500); }, []);
  useEffect(() => {
    api.get('/auth/me').then(r => setUser(r.user)).catch(() => setUser(null));
    const h = () => setUser(null);
    window.addEventListener('auth-expired', h);
    return () => window.removeEventListener('auth-expired', h);
  }, []);

  // 로그인 직후: 계정에 저장된 언어를 쓰고, 없으면 지금 고른 언어를 계정에 저장
  useEffect(() => {
    if (!user) return;
    initContentTr();
    if (user.lang && user.lang !== getLang()) { setLang(user.lang); setLangState(user.lang); }
    else if (!user.lang) api.post('/auth/lang', { lang: getLang() }).catch(() => {});
  }, [user?.id]); // eslint-disable-line

  if (user === undefined) return <div className="loading">{tr('불러오는 중…')}</div>;
  if (!user) return <Ctx.Provider value={{ user, setUser, toast, lang }}><AppBar><LangSelect lang={lang} onChange={changeLang} /></AppBar><Login /></Ctx.Provider>;

  const logout = async () => { await api.post('/auth/logout'); clearApiCache(); setUser(null); nav('/'); };
  const toggleSide = () => setSide(v => { const n = !v; if (!narrow()) try { localStorage.setItem('side-open', n ? '1' : '0'); } catch {} return n; });
  return (
    <Ctx.Provider value={{ user, setUser, toast, lang }}>
      <AppBar />
      <div className={`shell ${side ? '' : 'side-off'}`}>
        <aside className="side">
          <div className="side-head">
            <span className="side-label">{tr('메뉴')}</span>
            <button className="iconbtn" onClick={toggleSide} title={tr('메뉴 접기')}>«</button>
          </div>
          <nav className="side-nav">
            <NavLink to="/" end className="snav" style={{ '--c': 'var(--c-blue)' }}><span className="ico"><Icon name="home" /></span>{tr('홈')}</NavLink>
            <NavLink to="/my" className="snav" style={{ '--c': 'var(--c-green)' }}><span className="ico"><Icon name="check" /></span>{tr('내 할 일')}</NavLink>
            <NavLink to="/projects" end className="snav" style={{ '--c': 'var(--c-orange)' }}><span className="ico"><Icon name="folder" /></span>{tr('프로젝트')}</NavLink>
            {!user.external && <NavLink to="/trips" className="snav" style={{ '--c': 'var(--c-teal)' }}><span className="ico"><Icon name="plane" /></span>{tr('출장')}</NavLink>}
            {user.role === 'admin' && <NavLink to="/admin" className="snav" style={{ '--c': 'var(--c-purple)' }}><span className="ico"><Icon name="settings" /></span>{tr('관리')}</NavLink>}
          </nav>
          <SideProjects />
        </aside>
        {side && <div className="side-dim" onClick={toggleSide} />}
        <div className="maincol">
          <header className={`topbar ${compact ? 'compact' : ''}`}>
            {!side && <button className="iconbtn" onClick={toggleSide} title={tr('메뉴 펼치기')}>☰</button>}
            <div className="sp" />
            <span className="tbox-wrap" style={{ '--c': 'var(--c-amber)' }}><Bell /></span>
            {/* 휴대폰 화면에서는 아래 도구를 ⋯ 메뉴 안으로 접음 */}
            <button className="iconbtn tb-more" onClick={() => setTools(v => !v)} title={tr('메뉴')} aria-label={tr('메뉴')} aria-expanded={tools}>⋯</button>
            <div className={`tb-tools ${tools ? 'open' : ''}`} onClick={e => { if (e.target.closest('button')) setTools(false); }}>
              <button className="tbox" style={{ '--c': 'var(--c-slate)' }} onClick={() => { resetTips(); toast(tr('화면 안내를 다시 보여 줍니다.')); }} title={tr('화면 안내 다시 보기')} aria-label={tr('화면 안내 다시 보기')}><Icon name="help" /><span className="tb-mt">{tr('화면 안내 다시 보기')}</span></button>
              <FontSelect />
              <LangSelect lang={lang} onChange={changeLang} />
              <ContentTrToggle />
              <span className="tbox me" style={{ '--c': 'var(--c-purple)' }}><span className="avatar" style={{ background: personColor(user.id) }}>{(user.name || '?').slice(0, 1)}</span>{user.name}{user.role === 'admin' ? ` (${tr('관리자')})` : ''}</span>
              {!isStandalone() && <button className="tbox tb-app" style={{ '--c': 'var(--c-blue)' }} onClick={() => setAppOpen(true)} title={tr('휴대폰 앱 설치')}><Icon name="phone" /><span className="tb-mt">{tr('휴대폰 앱 설치')}</span></button>}
              <button className="tbox" style={{ '--c': 'var(--c-orange)' }} onClick={() => setPwOpen(true)}><Icon name="key" />{tr('비밀번호 변경')}</button>
              <button className="tbox" style={{ '--c': 'var(--c-red)' }} onClick={logout}><Icon name="logout" />{tr('로그아웃')}</button>
            </div>
          </header>
          <InstallHint onOpen={() => setAppOpen(true)} />
          <PageTip />
          <Routes key={lang}>
            <Route path="/" element={<Home />} />
            <Route path="/my" element={<MyTasks />} />
            <Route path="/projects" element={<ProjectsHome />} />
            <Route path="/c/:cat" element={<CategoryPage />} />
            <Route path="/projects/:id/*" element={<Project />} />
            <Route path="/trips" element={user.external ? <Navigate to="/" /> : <Trips />} />
            <Route path="/trips/:id" element={user.external ? <Navigate to="/" /> : <TripDetail />} />
            <Route path="/admin" element={user.role === 'admin' ? <Admin /> : <Navigate to="/" />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </div>
      </div>
      {pwOpen && <PasswordModal onClose={() => setPwOpen(false)} />}
      {appOpen && <InstallModal onClose={() => setAppOpen(false)} />}
      <UpdateBar />
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </Ctx.Provider>
  );
}

// 휴대폰으로 웹 주소에 들어왔을 때 한 번 보여 주는 '앱 설치' 안내 (닫으면 다시 안 보임)
function InstallHint({ onOpen }) {
  const [off, setOff] = useState(() => { try { return localStorage.getItem('pwa-hint-off') === '1'; } catch { return false; } });
  if (off || isStandalone() || window.innerWidth > 700) return null;
  const close = () => { setOff(true); try { localStorage.setItem('pwa-hint-off', '1'); } catch {} };
  return (
    <div className="pwa-hint">
      <img src="/pwa-icon-192.png" alt="" width="36" height="36" />
      <span className="t">{tr('홈 화면에 앱으로 설치해 쓰세요.')}</span>
      <button className="btn sm primary" onClick={() => { close(); onOpen(); }}>{tr('설치 방법')}</button>
      <button className="iconbtn" onClick={close} aria-label={tr('닫기')}>×</button>
    </div>
  );
}

// 최근 본 프로젝트 기록 (프로젝트 화면을 열 때 호출)
export function rememberProject(id) {
  try {
    const l = JSON.parse(localStorage.getItem('recent-projects') || '[]').filter(x => x !== id);
    localStorage.setItem('recent-projects', JSON.stringify([id, ...l].slice(0, 5)));
    window.dispatchEvent(new Event('recent-projects'));
  } catch {}
}

// 왼쪽 메뉴의 프로젝트 목록: 최근 본 프로젝트, 내 프로젝트, 그 밖의 프로젝트
function SideProjects() {
  const { user } = useApp();
  const [ps, setPs] = useState([]);
  const [recent, setRecent] = useState([]);
  const [open, setOpen] = useState(() => { try { return JSON.parse(localStorage.getItem('side-sec') || '{}'); } catch { return {}; } });
  const loc = useLocation();
  useEffect(() => { api.get('/projects').then(setPs).catch(() => {}); }, [loc.pathname === '/']); // eslint-disable-line
  useEffect(() => {
    const h = () => { try { setRecent(JSON.parse(localStorage.getItem('recent-projects') || '[]')); } catch {} };
    h(); window.addEventListener('recent-projects', h);
    return () => window.removeEventListener('recent-projects', h);
  }, []);
  const live = ps.filter(p => !p.archived);
  const byId = new Map(live.map(p => [p.id, p]));
  const secs = [
    ['recent', tr('최근 본 프로젝트'), recent.map(id => byId.get(id)).filter(Boolean), 'var(--c-amber)', 'clock'],
    ['mine', tr('내 프로젝트'), live.filter(p => p.member), 'var(--c-pink)', 'star'],
    ['others', tr('그 밖의 프로젝트'), live.filter(p => !p.member), 'var(--c-slate)', 'grid']
  ];
  const flip = k => setOpen(o => { const n = { ...o, [k]: o[k] === false }; try { localStorage.setItem('side-sec', JSON.stringify(n)); } catch {} return n; });
  return (
    <div className="side-secs">
      <div className="side-sec" style={{ '--c': 'var(--c-teal)' }}>
        <div className="side-sec-h" style={{ cursor: 'default' }}><span><Icon name="layers" /> {tr('카테고리')}</span></div>
        {CATEGORIES.map(c => {
          const n = live.filter(p => (p.category || 'construction') === c.key).length;
          if (!n && !catAllowed(user, c.key)) return null;
          return <NavLink key={c.key} to={`/c/${c.key}`} className="sproj scat"><span className="ico" style={{ width: 22, textAlign: 'center' }}>{c.icon}</span><span className="t">{tr(c.name)}</span><span className="small">{n}</span></NavLink>;
        })}
      </div>
      {secs.filter(([, , l]) => l.length).map(([k, name, list, c, ic]) => (
        <div key={k} className="side-sec" style={{ '--c': c }}>
          <div className="side-sec-h" onClick={() => flip(k)}><span><Icon name={ic} /> {name}</span><span className="small">{open[k] === false ? '▸' : '▾'}</span></div>
          {open[k] !== false && list.map(p => (
            <NavLink key={p.id} to={`/projects/${p.id}`} className="sproj" title={`${tr(CATEGORIES.find(c => c.key === (p.category || 'construction')).name)} · ${p.name}`}>
              <span className="sq" style={{ background: CATEGORIES.find(c => c.key === (p.category || 'construction')).color }} /><span className="t">{p.name}</span>
              {p.stats?.late > 0 && <span className="cnt" title={tr('기한 초과 작업')}>{tr('지연 {n}', { n: p.stats.late })}</span>}
            </NavLink>
          ))}
        </div>
      ))}
    </div>
  );
}

function PasswordModal({ onClose }) {
  const { toast } = useApp();
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const [err, setErr] = useState(null);
  const save = async () => {
    if (f.next !== f.again) return setErr(tr('새 비밀번호가 서로 다릅니다.'));
    try { await api.post('/auth/password', f); toast(tr('비밀번호를 바꿨습니다.')); onClose(); } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title={tr('비밀번호 변경')} onClose={onClose}>
      {err && <div className="err">{err}</div>}
      <div className="form">
        <label>{tr('현재 비밀번호')}</label><input type="password" value={f.current} onChange={e => setF({ ...f, current: e.target.value })} />
        <label>{tr('새 비밀번호')}</label><input type="password" value={f.next} onChange={e => setF({ ...f, next: e.target.value })} placeholder={tr('8자 이상')} />
        <label>{tr('새 비밀번호 확인')}</label><input type="password" value={f.again} onChange={e => setF({ ...f, again: e.target.value })} />
      </div>
      <div className="actions"><button className="btn" onClick={onClose}>{tr('취소')}</button><button className="btn primary" onClick={save}>{tr('저장')}</button></div>
    </Modal>
  );
}

// 맨 위 제목 줄 (11/26): 프로그램 이름을 크게 따로 보여 줌. 제품 이름이라 세 언어 모두 같은 영문 표기
function AppBar({ children }) {
  return (
    <div className="appbar">
      <NavLink to="/" className="appbar-t"><picture className="appbar-logo"><source srcSet="/integra-logo-white.png" media="(prefers-color-scheme: dark)" /><img src="/integra-logo-navy.png" alt="Integra" /></picture><span className="appbar-name"><span className="ab-brand">Integra </span>Schedule Management</span></NavLink>
      <div className="sp" />{children}
    </div>
  );
}

export function LangSelect({ lang, onChange }) {
  return (
    <label className="tbox tsel" style={{ '--c': 'var(--c-blue)' }} title="언어 / Ngôn ngữ / Language"><Icon name="globe" />
      <select value={lang} onChange={e => onChange(e.target.value)} aria-label="Language">
        {LANGS.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
      </select></label>
  );
}

// "내용 번역": 작업명·이슈 등 직원이 입력한 내용을 화면 언어로 번역해 보여줌 (서버에 DeepL 키가 있을 때만 표시)
function ContentTrToggle() {
  const { available, on } = useContentTrState();
  if (!available) return null;
  return <span className={`tbox ${on ? 'on' : ''}`} style={{ '--c': 'var(--c-green)' }} role="button" onClick={() => setContentTr(!on)} title={tr('직원이 입력한 작업명·이슈·비고를 화면 언어로 번역해 보여줍니다. 마우스를 올리면 원문이 보입니다.')}><Icon name="translate" /> {tr('내용 번역')}</span>;
}
