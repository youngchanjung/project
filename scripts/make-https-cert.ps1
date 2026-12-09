# 사내용 HTTPS 인증서 만들기 (make-https-cert.bat 이 관리자 권한으로 실행)
# 1) 사내 루트 인증서(10년)를 만들거나, 이미 있으면 그대로 씀  → 휴대폰·PC 에 한 번만 설치
# 2) 그 루트로 서버 인증서(약 2년)를 만듦: PC 이름·localhost·이 PC 의 IP 주소를 모두 넣음
#    (아이폰은 서버 인증서 기간이 825일 이하여야 하고, IP 로 접속하려면 IP 주소 항목이 따로 있어야 함)
# 3) data\https.pfx (서버용), data\https-root.cer (설치용) 저장, .env 에 설정 추가
param([string]$ExtraIp = '')
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
New-Item -ItemType Directory -Force -Path data | Out-Null

$caName = 'Integra Schedule Root CA'
$ca = Get-ChildItem Cert:\LocalMachine\My | Where-Object { $_.Subject -eq "CN=$caName" -and $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date).AddYears(1) } | Sort-Object NotAfter -Descending | Select-Object -First 1
if ($ca) {
  Write-Host "기존 사내 루트 인증서를 그대로 씁니다 (휴대폰·PC 에 다시 설치할 필요 없음, 만료 $($ca.NotAfter.ToString('yyyy-MM-dd')))."
} else {
  $ca = New-SelfSignedCertificate -Subject "CN=$caName" -FriendlyName $caName -CertStoreLocation Cert:\LocalMachine\My `
    -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -KeyExportPolicy Exportable -NotAfter (Get-Date).AddYears(10) `
    -KeyUsage CertSign, CRLSign, DigitalSignature -TextExtension @('2.5.29.19={critical}{text}ca=1&pathlength=0')
  Write-Host "사내 루트 인증서를 새로 만들었습니다."
}

# 이 PC 의 사내망 IPv4 주소 (자동 할당 169.254.x.x, 루프백 제외) + 입력한 주소
$ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object { $_.IPAddress })
foreach ($x in ($ExtraIp -split '[,\s]+')) { if ($x -match '^\d+\.\d+\.\d+\.\d+$') { $ips += $x } }
$ips = @($ips + '127.0.0.1' | Select-Object -Unique)
$dns = @($env:COMPUTERNAME, 'localhost')
$san = (($dns | ForEach-Object { "DNS=$_" }) + ($ips | ForEach-Object { "IPAddress=$_" })) -join '&'

$srv = New-SelfSignedCertificate -Subject "CN=$($env:COMPUTERNAME)" -FriendlyName 'Integra Schedule HTTPS' -CertStoreLocation Cert:\LocalMachine\My `
  -Signer $ca -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -KeyExportPolicy Exportable -NotAfter (Get-Date).AddDays(800) `
  -KeyUsage DigitalSignature, KeyEncipherment `
  -TextExtension @("2.5.29.17={text}$san", '2.5.29.37={text}1.3.6.1.5.5.7.3.1', '2.5.29.19={text}ca=0')

$pwPlain = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 24 | ForEach-Object { [char]$_ })
$pw = ConvertTo-SecureString -String $pwPlain -Force -AsPlainText
Export-PfxCertificate -Cert $srv -FilePath data\https.pfx -Password $pw -ChainOption BuildChain | Out-Null
Export-Certificate -Cert $ca -FilePath data\https-root.cer -Type CERT | Out-Null
# 이 PC(서버) 자신도 루트 인증서를 믿도록
Import-Certificate -FilePath data\https-root.cer -CertStoreLocation Cert:\LocalMachine\Root | Out-Null

# .env: 예전 HTTPS 줄을 지우고 새로 추가 (UTF-8 그대로 유지)
$utf8 = New-Object System.Text.UTF8Encoding($false)
$envFile = Join-Path (Get-Location) '.env'
$lines = @()
if (Test-Path $envFile) { $lines = [IO.File]::ReadAllLines($envFile, $utf8) | Where-Object { $_ -notmatch '^\s*(HTTPS_PFX|HTTPS_PASSPHRASE|HTTPS_CERT|HTTPS_KEY)\s*=' -and $_ -notmatch '^# HTTPS \(make-https-cert' } }
$lines += ''
$lines += '# HTTPS (make-https-cert.bat 이 추가)'
$lines += 'HTTPS_PFX=data/https.pfx'
$lines += "HTTPS_PASSPHRASE=$pwPlain"
[IO.File]::WriteAllLines($envFile, [string[]]$lines, $utf8)

Write-Host ''
Write-Host '완료. 서버를 다시 시작하면 아래 주소로 접속합니다 (예전 http 주소로 들어와도 https 로 넘어갑니다).'
foreach ($ip in $ips) { if ($ip -ne '127.0.0.1') { Write-Host "  https://$($ip):포트" } }
Write-Host "  https://$($env:COMPUTERNAME):포트"
Write-Host ''
Write-Host '휴대폰·직원 PC 에 인증서 설치 (한 번만):'
Write-Host '  휴대폰 브라우저에서 http://서버주소:포트/ca.crt 를 열어 내려받은 뒤 설치'
Write-Host '  자세한 순서는 docs\휴대폰_앱_설치_안내.md'
