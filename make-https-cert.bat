@echo off
chcp 65001 >nul
REM 사내용 HTTPS 인증서 만들기 (휴대폰 앱 설치·브라우저 녹음은 https 주소에서만 동작)
REM 관리자 권한으로 실행하세요. 사내 루트 인증서 + 서버 인증서를 만들어 data 폴더에 저장하고 .env 에 설정을 추가합니다.
REM 다시 실행하면 서버 인증서만 새로 만들고 루트 인증서는 그대로 씁니다 (휴대폰·PC 재설치 불필요).
cd /d %~dp0
net session >nul 2>&1
if errorlevel 1 (
  echo 관리자 권한이 필요합니다. 이 파일을 마우스 오른쪽 버튼 - "관리자 권한으로 실행" 하세요.
  pause
  exit /b 1
)
echo 이 PC 의 IP 주소는 자동으로 넣습니다. 그 밖에 직원이 쓰는 주소가 있으면 입력하세요 (없으면 Enter).
set /p SRVIP=추가 IP: 
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\make-https-cert.ps1 -ExtraIp "%SRVIP%" || goto :err
echo.
echo 서버를 다시 시작하세요 (start-server.bat).
pause
goto :eof
:err
echo 오류가 발생했습니다. 위 메시지를 확인하세요.
pause
