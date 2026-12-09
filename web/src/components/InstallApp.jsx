// 휴대폰 앱 설치 안내 (홈 화면에 추가) + 새 버전 알림 줄
import { useState } from 'react';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';
import { tr } from '../i18n.js';
import { usePWA, platform, promptInstall, applyUpdate } from '../pwa.js';

export function InstallModal({ onClose }) {
  const { canInstall, standalone, secure } = usePWA();
  const os = platform();
  const [tab, setTab] = useState(os === 'desktop' ? 'android' : os);
  const install = async () => { if (await promptInstall()) onClose(); };
  return (
    <Modal title={tr('휴대폰 앱 설치')} onClose={onClose}>
      <div className="pwa-guide">
        {standalone && <div className="pwa-ok">✓ {tr('지금 앱으로 실행 중입니다.')}</div>}
        {!standalone && canInstall && (
          <div className="pwa-one">
            <img src="/pwa-icon-192.png" alt="" width="48" height="48" />
            <div><b>Integra Schedule Management</b><div className="small">{tr('홈 화면에 아이콘이 생기고, 주소창 없이 앱처럼 열립니다.')}</div></div>
            <button className="btn primary" onClick={install}>{tr('설치')}</button>
          </div>
        )}
        {!secure && (
          <div className="pwa-warn">
            {tr('지금은 http 주소로 접속 중이라 홈 화면 바로가기만 만들 수 있습니다. 앱처럼 설치하려면 https 주소로 접속하세요.')}
            {' '}<a href="/ca.crt">{tr('사내 인증서 받기')}</a>
          </div>
        )}
        <div className="seg pwa-tabs">
          <button className={tab === 'android' ? 'on' : ''} onClick={() => setTab('android')}>{tr('안드로이드')}</button>
          <button className={tab === 'ios' ? 'on' : ''} onClick={() => setTab('ios')}>{tr('아이폰')}</button>
        </div>
        {tab === 'android' ? (
          <ol className="pwa-steps">
            <li>{tr('크롬(Chrome) 또는 삼성 인터넷으로 이 주소를 엽니다.')}</li>
            <li>{tr('오른쪽 위 ⋮ 메뉴 → "홈 화면에 추가" 또는 "앱 설치"를 누릅니다.')}</li>
            <li>{tr('홈 화면의 Integra 아이콘으로 실행합니다.')}</li>
          </ol>
        ) : (
          <ol className="pwa-steps">
            <li>{tr('사파리(Safari)로 이 주소를 엽니다.')}</li>
            <li>{tr('아래쪽 공유 버튼(□↑) → "홈 화면에 추가"를 누릅니다.')}</li>
            <li>{tr('홈 화면의 Integra 아이콘으로 실행합니다.')}</li>
          </ol>
        )}
        <div className="small">{tr('회사 와이파이(사내망)에 연결돼 있어야 접속됩니다.')}</div>
      </div>
      <div className="actions"><button className="btn" onClick={onClose}>{tr('닫기')}</button></div>
    </Modal>
  );
}

// 새 버전이 준비되면 화면 아래에 한 줄 안내
export function UpdateBar() {
  const { updateReady } = usePWA();
  if (!updateReady) return null;
  return (
    <div className="pwa-update" role="status">
      <Icon name="refresh" /> {tr('새 버전이 있습니다.')}
      <button className="btn primary sm" onClick={applyUpdate}>{tr('새로 고침')}</button>
    </div>
  );
}
