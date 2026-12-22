# JobLevel worker: bir dəfəlik quraşdırma (Windows). QURASDIR.cmd bunu işə salır.
#  1) Node.js yoxlanır
#  2) Supabase və Gmail məlumatları soruşulur -> .env faylı (yalnız bu kompüterdə qalır)
#  3) npm install
#  4) Sınaq: Supabase və Gmail-ə qoşulma yoxlanır
#  5) Windows açılanda worker gizli pəncərədə özü başlayır, indi də başladılır
# Silmək üçün: DAYANDIR.cmd  (və ya: setup-windows.ps1 -Uninstall)
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$startup  = [Environment]::GetFolderPath('Startup')
$shortcut = Join-Path $startup 'JobLevel worker.lnk'
$envFile  = Join-Path $PSScriptRoot '.env'

function Stop-JobLevelWorker {
  # start-worker.ps1-i işlədən PowerShell və onun node uşaq prosesləri (yalnız bu qovluğunku)
  $me = Join-Path $PSScriptRoot "start-worker.ps1"
  $all = Get-CimInstance Win32_Process
  $loops = $all | Where-Object { $_.Name -eq "powershell.exe" -and $_.CommandLine -and $_.CommandLine.Contains($me) -and $_.ProcessId -ne $PID }
  foreach ($l in $loops) {
    $all | Where-Object { $_.ParentProcessId -eq $l.ProcessId -and $_.Name -eq "node.exe" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Stop-Process -Id $l.ProcessId -Force -ErrorAction SilentlyContinue
  }
}

if ($Uninstall) {
  Stop-JobLevelWorker
  if (Test-Path $shortcut) { Remove-Item $shortcut -Force }
  Write-Host 'JobLevel worker dayandirildi, avtomatik baslama sonduruldu.' -ForegroundColor Green
  Write-Host '.env fayli yerinde qalir (lazim deyilse ozunuz silin).'
  exit 0
}

Write-Host ''
Write-Host '=== JobLevel worker quraşdırması ===' -ForegroundColor Cyan
Write-Host ''

# ---------- 1) Node.js ----------
$node = Get-Command node -ErrorAction SilentlyContinue
$ok = $false
if ($node) {
  $v = (& node -v) -replace '^v', ''
  $p = $v.Split('.')
  $ok = ([int]$p[0] -gt 20) -or ([int]$p[0] -eq 20 -and [int]$p[1] -ge 19)
}
if (-not $ok) {
  Write-Host 'Node.js 20.19+ lazımdır (indi yoxdur və ya köhnədir).' -ForegroundColor Yellow
  $a = Read-Host 'winget ilə Node.js LTS quraşdırılsın? (b/x)'
  if ($a -match '^(b|y)') {
    winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements
    Write-Host 'Node.js quraşdırıldı. Bu pəncərəni bağlayıb QURASDIR.cmd-ni YENİDƏN açın.' -ForegroundColor Green
  } else {
    Write-Host 'https://nodejs.org saytından LTS versiyanı quraşdırın, sonra QURASDIR.cmd-ni yenidən açın.'
  }
  exit 1
}
Write-Host "Node.js $(& node -v) ✓" -ForegroundColor Green

# ---------- 2) .env ----------
function Read-Plain($prompt) { (Read-Host $prompt).Trim() }
function Read-Secret($prompt) {
  $s = Read-Host $prompt -AsSecureString
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

$write = $true
if (Test-Path $envFile) {
  $a = Read-Host '.env faylı artıq var. Yenidən doldurulsun? (b/x)'
  $write = $a -match '^(b|y)'
}
if ($write) {
  Write-Host ''
  Write-Host 'Supabase: Project Settings -> API (və ya Data API) səhifəsindən götürün.' -ForegroundColor Cyan
  do { $url = Read-Plain 'Project URL (https://....supabase.co)' } until ($url -match '^https://[a-z0-9-]+\.supabase\.co/?$')
  $url = $url.TrimEnd('/')
  do { $key = Read-Secret 'service_role (secret) açarı (yazanda görünmür)' } until ($key.Length -gt 30)

  Write-Host ''
  Write-Host 'Gmail App Password: myaccount.google.com -> Security -> 2-Step Verification açıq olmalıdır,' -ForegroundColor Cyan
  Write-Host 'sonra myaccount.google.com/apppasswords -> ad yazın (JobLevel) -> 16 hərfli parol.' -ForegroundColor Cyan
  do { $gm = Read-Plain 'Gmail ünvanınız' } until ($gm -match '^[^@\s]+@[^@\s]+\.[a-z]{2,}$')
  do { $ap = (Read-Secret 'App Password (16 hərf, boşluqlarla da olar)') -replace '\s', '' } until ($ap.Length -eq 16)
  $login = (Read-Plain "JobLevel saytına hansı e-poçtla daxil olursunuz? (Enter = $gm)").ToLower()
  if (-not $login) { $login = $gm }

  Write-Host ''
  Write-Host 'Sınaq rejimi: əvvəlcə heç nə göndərilmir, paneldə "kimə göndəriləcəkdi" görünür.' -ForegroundColor Cyan
  $real = Read-Host 'Elə indidən REAL göndərsin? (b = bəli, Enter = xeyr, əvvəlcə sınaq)'
  $dry = if ($real -match '^(b|y)') { 'false' } else { 'true' }

  $content = @"
# JobLevel worker ayarları. Bu fayl SİRLƏR saxlayır: heç kimə göndərməyin, git-ə qoymayın.
SUPABASE_URL=$url
SUPABASE_SERVICE_ROLE_KEY=$key
GMAIL_USER=$gm
GMAIL_APP_PASSWORD=$ap
ALLOWED_USER_EMAIL=$login
DRY_RUN=$dry
DAILY_EMAIL_LIMIT=15
PER_RUN_LIMIT=20
SEND_DELAY_MS=20000
LOOP_MINUTES=30
SEARCH_EVERY_HOURS=3
# İstəyə görə (Polşa vakansiyaları üçün tövsiyə olunur, developer.adzuna.com pulsuz):
ADZUNA_APP_ID=
ADZUNA_APP_KEY=
"@
  [IO.File]::WriteAllText($envFile, $content, (New-Object Text.UTF8Encoding($false)))
  # Fayl yalnız sizin istifadəçinizə açıq olsun
  & icacls $envFile /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
  Write-Host '.env yaradıldı ✓' -ForegroundColor Green
}

# ---------- 3) npm install ----------
Write-Host ''
Write-Host 'Lazımi paketlər yüklənir (npm install)...' -ForegroundColor Cyan
& npm install --omit=optional --no-fund --no-audit
if ($LASTEXITCODE -ne 0) { Write-Host 'npm install alınmadı. İnterneti yoxlayıb yenidən cəhd edin.' -ForegroundColor Red; exit 1 }

# ---------- 4) Sınaq ----------
Write-Host ''
Write-Host 'Yoxlama: Supabase və Gmail-ə qoşulma...' -ForegroundColor Cyan
& node --env-file=.env check.js
if ($LASTEXITCODE -ne 0) {
  Write-Host 'Yoxlama alınmadı (yuxarıdakı mesaja baxın). Düzəldib QURASDIR.cmd-ni yenidən açın.' -ForegroundColor Red
  exit 1
}

# ---------- 5) Avtomatik başlama ----------
Stop-JobLevelWorker
$ps = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$launchArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $PSScriptRoot 'start-worker.ps1')`""
$sh = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
$sh.TargetPath = $ps
$sh.Arguments = $launchArgs
$sh.WorkingDirectory = $PSScriptRoot
$sh.WindowStyle = 7
$sh.Description = 'JobLevel worker'
$sh.Save()
Start-Process -FilePath $ps -ArgumentList $launchArgs -WindowStyle Hidden
Write-Host 'Worker işə salındı və Windows açılanda özü başlayacaq ✓' -ForegroundColor Green

# ---------- İstəyə görə: kompüter yuxuya getməsin ----------
Write-Host ''
$a = Read-Host 'Kompüter elektrikdə olanda yuxuya getməsin? (worker yalnız kompüter oyaq olanda işləyir) (b/x)'
if ($a -match '^(b|y)') { & powercfg /change standby-timeout-ac 0; Write-Host 'Yuxu rejimi (elektrikdə) söndürüldü ✓' -ForegroundColor Green }

Write-Host ''
Write-Host 'HAZIRDIR. Paneldə "Avtomatik müraciət" açıq olmalıdır; vəziyyəti orada görəcəksiniz.' -ForegroundColor Green
Write-Host "Log: $(Join-Path $PSScriptRoot 'worker.log')"
Write-Host 'Dayandırmaq üçün: DAYANDIR.cmd'
