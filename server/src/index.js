import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import os from 'node:os';
import https from 'node:https';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { prepareDb } from './migrate.js';
import { loadUser } from './auth.js';
import { HttpError } from './util.js';
import { translateMsg, reqLang } from './i18n.js';
import { translateRouter } from './routes/translate.js';
import { calendarRouter, icsRouter } from './routes/ics.js';
import { notificationsRouter } from './routes/notifications.js';
import { sheetRouter } from './routes/sheet.js';
import { authRouter } from './routes/auth.js';
import { usersRouter, departmentsRouter } from './routes/org.js';
import { backupRouter } from './routes/backup.js';
import { projectsRouter } from './routes/projects.js';
import { workloadRouter } from './routes/workload.js';
import { timeRouter, leavesRouter } from './routes/design.js';
import { tasksRouter, depsRouter } from './routes/tasks.js';
import { issuesRouter } from './routes/issues.js';
import { attachmentsRouter } from './routes/attachments.js';
import { meetingsRouter, meetingStatusRouter, resumeMeetings } from './routes/meetings.js';
import { importRouter, exportRouter, holidaysRouter, meRouter } from './routes/data.js';
import { m365Router } from './routes/m365.js';
import { tripsRouter } from './routes/trips.js';
import { startScheduler, onPeriodic, onDaily } from './scheduler.js';
import { scheduleSync, syncAll } from './outlook.js';
import { syncAllTrips } from './outlookTrips.js';
import { dailyDigest } from './teams.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());
  app.use(loadUser);

  const api = express.Router();
  api.get('/health', (_req, res) => res.json({ ok: true }));
  // 외부 협력자: 참여 프로젝트의 자기 카드·시간·휴가·알림만 (이슈·회의록·엑셀·관리 등은 막음)
  api.use((req, res, next) => {
    if (!req.user?.external) return next();
    const p = req.path;
    const ok = /^\/(auth|me|notifications|holidays|translate|workload|leaves)(\/|$)/.test(p)
      || (req.method === 'GET' && /^\/users\/?$/.test(p))
      || (req.method === 'GET' && /^\/projects\/?$/.test(p))
      || /^\/projects\/\d+\/(data|tasks|time)(\/|$)/.test(p);
    if (!ok) return res.status(403).json({ error: '외부 협력자 계정은 이 기능을 쓸 수 없습니다.' });
    next();
  });
  // 프로젝트 안의 내용을 바꾸면 몇 초 뒤 Outlook 일정 맞추기 (M365 설정이 없으면 아무 일도 안 함)
  api.use('/projects', (req, res, next) => {
    const fromPath = Number(req.path.match(/^\/(\d+)/)?.[1]); // 끝난 뒤에는 req.path 가 바뀌므로 미리
    if (req.method !== 'GET') res.on('finish', () => {
      if (res.statusCode >= 400) return;
      const pid = fromPath || Number(res.locals.projectId);
      if (pid) scheduleSync(pid);
    });
    next();
  });
  api.use('/auth', authRouter);
  api.use('/users', usersRouter);
  api.use('/departments', departmentsRouter);
  api.use('/backup', backupRouter);
  api.use('/m365', m365Router);
  api.use('/trips', tripsRouter);
  api.use('/translate', translateRouter);
  api.use('/sheet.xlsx', sheetRouter);
  api.use('/me/calendar', calendarRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/me', meRouter);
  api.use('/holidays', holidaysRouter);
  api.use('/workload', workloadRouter);
  api.use('/leaves', leavesRouter);
  api.use('/projects/:pid/time', timeRouter);
  api.use('/projects', projectsRouter);
  api.use('/projects/:pid/tasks', tasksRouter);
  api.use('/projects/:pid/deps', depsRouter);
  api.use('/projects/:pid/issues', issuesRouter);
  api.use('/projects/:pid/attachments', attachmentsRouter);
  api.use('/meetings', meetingStatusRouter);
  api.use('/projects/:pid/meetings', meetingsRouter);
  api.use('/projects/:pid/import', importRouter);
  api.use('/projects/:pid/export.xlsx', exportRouter);
  api.use((_req, _res, next) => next(new HttpError(404, '없는 API입니다.')));
  app.use('/api', api);
  app.use('/ics', icsRouter);
  // 사내 인증서(make-https-cert.bat 가 만든 루트 인증서) 내려받기: 휴대폰·PC 에 한 번 설치하면 https 경고가 사라짐
  app.get('/ca.crt', (_req, res) => {
    const f = caCertFile();
    if (!f) return res.status(404).type('text').send('사내 인증서가 아직 없습니다. 서버 PC 에서 make-https-cert.bat 을 실행하세요.');
    res.setHeader('Content-Type', 'application/x-x509-ca-cert');
    res.setHeader('Content-Disposition', 'attachment; filename="Integra-Schedule-CA.crt"');
    res.sendFile(f);
  });

  // 화면 (web/dist) — npm run build 후 제공
  if (fs.existsSync(config.webDist)) {
    // 휴대폰 앱(PWA): sw.js·manifest·index.html 은 매번 새로 확인해야 새 버전이 바로 반영됨.
    // /assets 파일은 이름에 해시가 있어 내용이 바뀌면 이름도 바뀌므로 오래 저장해도 됨
    app.use(express.static(config.webDist, {
      index: false, maxAge: '1h',
      setHeaders: (res, file) => {
        const f = path.basename(file);
        if (f === 'sw.js' || f === 'manifest.webmanifest' || f === 'index.html') res.setHeader('Cache-Control', 'no-cache');
        else if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    }));
    app.get(/^(?!\/api).*/, (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(config.webDist, 'index.html')); });
  } else {
    app.get('/', (_req, res) => res.type('text').send('화면이 아직 빌드되지 않았습니다. 프로젝트 폴더에서 "npm run build" 를 실행하세요.'));
  }

  // 오류 처리
  app.use((err, req, res, _next) => {
    if (err.code === 'LIMIT_FILE_SIZE') { err.status = 413; err.message = `파일이 너무 큽니다 (최대 ${config.maxAudioMB}MB).`; }
    const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    if (status >= 500) console.error(err);
    res.status(status).json({ error: translateMsg(status >= 500 ? '서버 오류가 발생했습니다.' : err.message, reqLang(req)), ...(err.extra || {}) });
  });
  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  await prepareDb();
  const app = createApp();
  // HTTPS 인증서가 설정돼 있으면 https 로 (브라우저 녹음은 https 또는 localhost 에서만 동작)
  let tls = null;
  if (config.httpsPfx) tls = { pfx: fs.readFileSync(config.httpsPfx), passphrase: config.httpsPassphrase };
  else if (config.httpsCert && config.httpsKey) tls = { cert: fs.readFileSync(config.httpsCert), key: fs.readFileSync(config.httpsKey) };
  // https 를 켜도 예전 주소(http://...:포트)로 들어오면 같은 포트에서 https 주소로 넘겨 줌.
  // 인증서 내려받기(/ca.crt)와 Outlook 달력 구독(/ics)은 http 로도 그대로 제공
  const server = tls ? httpAndHttps(https.createServer(tls, app), app) : app;
  server.listen(config.port, () => {
    console.log(`일정관리 서버 시작: ${tls ? 'https' : 'http'}://localhost:${config.port}  (DB: ${config.dbClient === 'pg' ? 'PostgreSQL' : config.sqliteFile})`);
    // 같은 사내망의 다른 PC에서 접속할 주소 (이 PC의 IPv4 주소들)
    const proto = tls ? 'https' : 'http';
    const ips = lanAddresses();
    if (ips.length) {
      console.log('다른 PC 접속 주소:');
      for (const ip of ips) console.log(`  ${proto}://${ip}:${config.port}`);
      console.log(`  ${proto}://${os.hostname()}:${config.port}  (PC 이름으로 접속)`);
      console.log('  접속이 안 되면 Windows 방화벽에서 TCP ' + config.port + ' 포트를 열어 주세요 (설치 가이드 6단계).');
    }
  });
  resumeMeetings().catch(e => console.error('회의록 처리 재개 실패', e));
  onPeriodic(syncAll);
  onPeriodic(syncAllTrips);
  onDaily(dailyDigest);
  startScheduler();
}

// 사내 루트 인증서 파일 (make-https-cert.bat 이 data 폴더에 만듦)
function caCertFile() {
  const p = path.join(config.dataDir, 'https-root.cer');
  return fs.existsSync(p) ? p : null;
}

// 한 포트에서 http·https 를 함께 받음: 첫 바이트가 TLS(0x16)이면 https, 아니면 http → https 주소로 이동
export function httpAndHttps(httpsServer, app) {
  const plain = http.createServer((req, res) => {
    if (req.url.startsWith('/ca.crt') || req.url.startsWith('/ics/')) return app(req, res);
    const host = req.headers.host || `localhost:${config.port}`;
    res.writeHead(301, { Location: `https://${host}${req.url}` });
    res.end();
  });
  return net.createServer(sock => {
    sock.once('data', buf => {
      sock.pause();
      sock.unshift(buf);
      (buf[0] === 0x16 ? httpsServer : plain).emit('connection', sock);
      process.nextTick(() => sock.resume());
    });
    sock.on('error', () => {});
  });
}

// 이 PC의 사내망 IPv4 주소 (가상 어댑터·루프백·자동 할당 169.254.x.x 제외)
export function lanAddresses(ifaces = os.networkInterfaces()) {
  const skip = /vethernet|virtual|vmware|virtualbox|hyper-v|wsl|docker|loopback|vpn|tailscale|zerotier/i;
  const out = [];
  for (const [name, list] of Object.entries(ifaces || {})) {
    if (skip.test(name)) continue;
    for (const a of list || []) {
      const v4 = a.family === 'IPv4' || a.family === 4;
      if (v4 && !a.internal && !a.address.startsWith('169.254.')) out.push(a.address);
    }
  }
  return [...new Set(out)];
}
