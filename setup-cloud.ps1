# JobLevel BULUD quraşdırması: kompüter sönülü olsa belə avtomatik axtarış və müraciət.
# BULUD-QURASDIR.cmd bunu işə salır. Bir dəfə işlədin; təkrar işlətmək təhlükəsizdir.
#  1) Supabase-ə giriş (brauzer açılır)
#  2) Sirlər: Gmail App Password, cron açarı (yalnız Supabase-də saxlanır)
#  3) auto-run və find-jobs funksiyalarının yüklənməsi
#  4) SQL: cədvəllər + hər 10 dəqiqədən bir cron
#  5) Sınaq çağırışı
$ErrorActionPreference = 'Stop'
# Qeyd: native əmrlərin (npx) stderr-i yönləndiriləndə PS 5.1 onu xəta sayır; ona görə cmd.exe və ya Continue istifadə olunur.
$root = $PSScriptRoot
Set-Location -LiteralPath $root
$CLI_VER = 'supabase@3.7.0'

function Invoke-Sb { & npx --yes $CLI_VER @args --workdir $root | Out-Host; return $LASTEXITCODE }   # çıxış ekrana, qaytarılan yalnız kod
function Read-Plain($p) { (Read-Host $p).Trim() }
function Read-Secret($p) {
  $s = Read-Host $p -AsSecureString
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
function Say($t, $c = 'Cyan') { Write-Host $t -ForegroundColor $c }

Say ''
Say '=== JobLevel: BULUD quraşdırması (kompüter sönülü olanda da işləyir) ==='
Say ''

# ---------- Node.js (npx üçün) ----------
if (-not (Get-Command npx -ErrorAction SilentlyContinue)) {
  Say 'Node.js lazımdır (yalnız bu quraşdırma üçün).' Yellow
  $a = Read-Host 'winget ilə Node.js LTS quraşdırılsın? (b/x)'
  if ($a -match '^(b|y)') { winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements; Say 'Bu pəncərəni bağlayıb BULUD-QURASDIR.cmd-ni YENİDƏN açın.' Green }
  else { Say 'https://nodejs.org -> LTS quraşdırın, sonra yenidən açın.' }
  exit 1
}

# ---------- Suallar ----------
Say 'Supabase: Project Settings -> API səhifəsindəki Project URL.'
# config.js-də artıq varsa, onu təklif edirik: Enter basmaq kifayətdir
$found = ''
$cfg = Join-Path $root 'config.js'
if (Test-Path $cfg) { $m = [regex]::Match((Get-Content $cfg -Raw), 'https://[a-z0-9]{20}\.supabase\.co'); if ($m.Success) { $found = $m.Value } }
do {
  $prompt = if ($found) { "Project URL (Enter = $found)" } else { 'Project URL (https://xxxx.supabase.co)' }
  $url = (Read-Plain $prompt).TrimEnd('/')
  if (-not $url -and $found) { $url = $found }
} until ($url -match '^https://([a-z0-9]{20})\.supabase\.co$')
$ref = $Matches[1]

Say ''
Say 'Gmail App Password: myaccount.google.com -> Security -> 2-Step Verification açıq olsun,'
Say 'sonra myaccount.google.com/apppasswords -> "JobLevel" -> 16 hərfli parol.'
do { $gm = (Read-Plain 'Gmail ünvanınız').ToLower() } until ($gm -match '^[^@\s]+@[^@\s]+\.[a-z]{2,}$')
while ($true) {
  $ap = (Read-Secret 'App Password (16 hərf, yazanda görünmür)') -replace '\s', ''
  if ($ap.Length -eq 16) { Say "  OK: 16 hərf qəbul olundu." 'Green'; break }
  Say "  $($ap.Length) hərf yazıldı, 16 olmalıdır. Terminalın içinə klikləyib yenidən yazın." 'Yellow'
}
$login = (Read-Plain "JobLevel saytına hansı e-poçtla daxil olursunuz? (Enter = $gm)").ToLower()
if (-not $login) { $login = $gm }

Say ''
Say 'İlk dəfə SINAQ rejimi tövsiyə olunur: heç nə göndərilmir, tarixçədə "kimə gedəcəkdi" görünür.'
$real = Read-Host 'Elə indidən REAL göndərsin? (b = bəli, Enter = xeyr)'
$dry = if ($real -match '^(b|y)') { 'false' } else { 'true' }

do { $lim = Read-Plain 'Gündə ən çox neçə məktub? (Enter = 10, ən çox 50)'; if (-not $lim) { $lim = '10' } } until ($lim -match '^\d{1,2}$' -and [int]$lim -ge 1 -and [int]$lim -le 50)
do { $homeCc = (Read-Plain 'Yaşadığınız ölkənin kodu, məs. PL (sizi qəbul etməyən remote işlərə məktub getməsin; Enter = keç)').ToUpper() } until ($homeCc -match '^([A-Z]{2})?$')
$adz = Read-Host 'Adzuna açarınız var? (istəyə görə, Polşa vakansiyaları üçün; yoxdursa Enter)'
$adzKey = ''
if ($adz) { $adzKey = Read-Plain 'Adzuna app_key' }

# ---------- 1) Giriş ----------
Say ''
Say '1/5 Supabase-ə giriş (brauzer açıla bilər, orada təsdiqləyin)...'
cmd.exe /d /c "npx --yes $CLI_VER projects list >nul 2>&1"
if ($LASTEXITCODE -ne 0) {
  & npx --yes $CLI_VER login
  if ($LASTEXITCODE -ne 0) { Say 'Supabase girişi alınmadı.' Red; exit 1 }
}
Say '   ✓ daxil olundu' Green

# ---------- 2) Sirlər ----------
Say '2/5 Sirlər Supabase-ə yazılır...'
$secretFile = Join-Path $root 'supabase\.cron-secret'
if (Test-Path $secretFile) { $cron = (Get-Content $secretFile -Raw).Trim() }
else {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $cron = -join ($bytes | ForEach-Object { $_.ToString('x2') })
  [IO.File]::WriteAllText($secretFile, $cron)
}
$tmp = Join-Path $env:TEMP ("jl-secrets-" + [guid]::NewGuid() + '.env')
$lines = @("CRON_SECRET=$cron", "GMAIL_USER=$gm", "GMAIL_APP_PASSWORD=$ap", "ALLOWED_USER_EMAIL=$login", "DRY_RUN=$dry", "SEARCH_EVERY_HOURS=3", "DAILY_EMAIL_LIMIT=$lim")
if ($homeCc) { $lines += "HOME_COUNTRY=$homeCc" }
if ($adz) { $lines += "ADZUNA_APP_ID=$adz"; $lines += "ADZUNA_APP_KEY=$adzKey" }
[IO.File]::WriteAllText($tmp, ($lines -join "`n"), (New-Object Text.UTF8Encoding($false)))
try { $rc = Invoke-Sb secrets set --env-file $tmp "--remote=$ref" --yes } finally { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
if ($rc -ne 0) { Say 'Sirləri yazmaq alınmadı (yuxarıdakı mesaja baxın).' Red; exit 1 }
Say '   ✓ sirlər yazıldı' Green

# ---------- 3) Funksiyalar ----------
Say '3/5 Funksiyalar yüklənir (1-2 dəqiqə)...'
if ((Invoke-Sb functions deploy auto-run --no-verify-jwt --use-api "--remote=$ref" --yes) -ne 0) { Say 'auto-run yüklənmədi.' Red; exit 1 }
if ((Invoke-Sb functions deploy sync-sources --no-verify-jwt --use-api "--remote=$ref" --yes) -ne 0) { Say 'sync-sources yüklənmədi (ölkə mənbələri yığılmayacaq).' Yellow }
if ((Invoke-Sb functions deploy find-jobs --use-api "--remote=$ref" --yes) -ne 0) { Say 'find-jobs yüklənmədi (paneldəki düymə üçün; avtomatik iş buna bağlı deyil).' Yellow }
Say '   ✓ funksiyalar yükləndi' Green

# ---------- 4) SQL ----------
Say '4/5 Verilənlər bazası və cron...'
$ready = Join-Path $root 'supabase\cloud-cron.READY.sql'
$tpl = Get-Content (Join-Path $root 'supabase\cloud-cron.sql') -Raw -Encoding UTF8
[IO.File]::WriteAllText($ready, $tpl.Replace('__PROJECT_URL__', $url).Replace('__CRON_SECRET__', $cron), (New-Object Text.UTF8Encoding($false)))

$files = @()
$eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'   # PS 5.1: native stderr xəta sayılmasın
$check = (& npx --yes $CLI_VER db query "select to_regclass('public.job_profiles') is not null as ok" "--remote=$ref" --read-only -o json --workdir $root 2>$null) -join ''
$ErrorActionPreference = $eap
if ($check -notmatch 'true') { $files += 'schema.sql', 'jobs.sql', 'automatic-apply.sql' }
$files += 'worldwide.sql', 'sources.sql', 'cleanup.sql'
$sqlOk = $true
foreach ($f in $files) {
  Say "   - $f"
  if ((Invoke-Sb db query --file (Join-Path $root "supabase\$f") "--remote=$ref" --yes) -ne 0) { $sqlOk = $false; break }
}
if ($sqlOk) { if ((Invoke-Sb db query --file $ready "--remote=$ref" --yes) -ne 0) { $sqlOk = $false } }

if (-not $sqlOk) {
  # Ehtiyat yol: SQL-i panoya kopyala, SQL Editor-u aç
  $all = ($files + 'cloud-cron.READY.sql' | ForEach-Object { Get-Content (Join-Path $root "supabase\$_") -Raw -Encoding UTF8 }) -join "`n`n"
  Set-Clipboard -Value $all
  Start-Process "https://supabase.com/dashboard/project/$ref/sql/new"
  Say ''
  Say 'SQL-i avtomatik işlətmək alınmadı. SQL artıq kopyalanıb və SQL Editor açılıb:' Yellow
  Say '   Ctrl+V -> Run basın. Sonra bura qayıdıb Enter basın.' Yellow
  Read-Host 'Run etdinizsə Enter'
}
Say '   ✓ baza və cron hazırdır (hər 10 dəqiqədən bir)' Green

# ---------- 5) Sınaq ----------
Say '5/5 Sınaq çağırışı (axtarış 10-30 saniyə çəkə bilər)...'
try {
  $r = Invoke-RestMethod -Method Post -Uri "$url/functions/v1/auto-run" -Headers @{ 'x-cron-secret' = $cron } -ContentType 'application/json' -Body '{}' -TimeoutSec 170
  $r.log | ForEach-Object { Write-Host "   $_" }
  if ($r.ok) { Say '   ✓ bulud dövrü işləyir' Green } else { Say "   ! $($r.error)" Yellow }
} catch {
  Say "   ! Sınaq çağırışı alınmadı: $($_.Exception.Message)" Yellow
  Say '     Funksiya yeni yüklənibsə 1 dəqiqə gözləyib BULUD-QURASDIR.cmd-ni yenidən işlədin.' Yellow
}

Say ''
Say 'HAZIRDIR. İndi kompüteri söndürə bilərsiniz: Supabase hər 10 dəqiqədən bir özü işləyəcək.' Green
Say 'Paneldə: CV yüklənib, axtarış ayarları yadda saxlanıb və "Avtomatik müraciət" AÇIQ olmalıdır.'
if ($dry -eq 'true') { Say 'Sınaq rejimindədir. Real göndəriş üçün REJIM.cmd -> 1.' Yellow }
if (Test-Path (Join-Path ([Environment]::GetFolderPath('Startup')) 'JobLevel worker.lnk')) {
  Say 'Kompüterdəki worker da quraşdırılıb: artıq lazım deyil. automation-worker\DAYANDIR.cmd ilə söndürün.' Yellow
}
