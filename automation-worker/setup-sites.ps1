# JobLevel: "Apply" düyməsi olan saytlar. SAYTLAR.cmd bunu işə salır.
# İlk dəfə: Supabase açarı soruşulur və paketlər yüklənir. Sonrakı dəfələr birbaşa başlayır.
param([switch]$Again, [switch]$Az, [switch]$Auto)
# -Az: jobsearch.az (AZ-SAYTLAR.cmd). -Auto: Windows cədvəli çağırır, sual verilmir.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$envFile = Join-Path $PSScriptRoot '.env.sites'

$ok = $false
if (Get-Command node -ErrorAction SilentlyContinue) {
  $p = ((& node -v) -replace '^v', '').Split('.')
  $ok = ([int]$p[0] -gt 20) -or ([int]$p[0] -eq 20 -and [int]$p[1] -ge 19)
}
if (-not $ok) { Write-Host 'Node.js 20.19+ lazımdır: https://nodejs.org -> LTS quraşdırın, sonra yenidən açın.' -ForegroundColor Yellow; exit 1 }

if ($Auto -and -not (Test-Path $envFile)) { exit 1 }
if (-not (Test-Path $envFile)) {
  $url = ''
  $m = [regex]::Match((Get-Content (Join-Path $PSScriptRoot '..\config.js') -Raw), 'https://[a-z0-9]{20}\.supabase\.co')
  if ($m.Success) { $url = $m.Value }
  while ($url -notmatch '^https://[a-z0-9]{20}\.supabase\.co$') { $url = (Read-Host 'Project URL (https://xxxx.supabase.co)').Trim().TrimEnd('/') }
  Write-Host "Supabase layihəsi: $url" -ForegroundColor Cyan
  Write-Host 'Supabase -> Project Settings -> API Keys -> secret (service_role) açarı. Yalnız bu kompüterdə qalır.'
  do {
    $s = Read-Host 'secret / service_role açarı (yazanda görünmür)' -AsSecureString
    $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
    try { $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
  } until ($key.Length -gt 30)
  do { $login = (Read-Host 'JobLevel saytına hansı e-poçtla daxil olursunuz?').Trim().ToLower() } until ($login -match '^[^@\s]+@[^@\s]+\.[a-z]{2,}$')
  [IO.File]::WriteAllText($envFile, "SUPABASE_URL=$url`nSUPABASE_SERVICE_ROLE_KEY=$key`nALLOWED_USER_EMAIL=$login`n", (New-Object Text.UTF8Encoding($false)))
  & icacls $envFile /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
}
if (-not ((Test-Path 'node_modules\playwright') -and (Test-Path 'node_modules\@supabase'))) {
  Write-Host 'Paketlər yüklənir (bir dəfə)...' -ForegroundColor Cyan
  & npm.cmd install --no-fund --no-audit
  if ($LASTEXITCODE -ne 0) { Write-Host 'npm install alınmadı. İnterneti yoxlayın.' -ForegroundColor Red; exit 1 }
}
$extra = @(); if ($Again) { $extra += '--again' }
if ($Auto) { & cmd.exe /d /c "node --env-file=.env.sites az-jobs.js > az-jobs.log 2>&1"; exit $LASTEXITCODE }
if (-not $Az) { & node --env-file=.env.sites sites.js @extra; exit $LASTEXITCODE }
& node --env-file=.env.sites az-jobs.js @extra
$rc = $LASTEXITCODE
$task = 'JobLevel jobsearch.az'
if ($rc -eq 0 -and -not (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue)) {
  Write-Host ''
  $a = Read-Host 'Hər gün saat 10:00-da özü yoxlasın? Kompüter o vaxt sönülüdürsə, açılanda işləyir (b/x)'
  if ($a -match '^(b|y)') {
    $act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" -Az -Auto"
    $trg = New-ScheduledTaskTrigger -Daily -At '10:00'
    $set = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
    Register-ScheduledTask -TaskName $task -Action $act -Trigger $trg -Settings $set | Out-Null
    Write-Host "Quraşdırıldı. Silmək: Task Scheduler -> `"$task`" -> Delete." -ForegroundColor Green
  }
}
exit $rc
