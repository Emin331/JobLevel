# JobLevel: bulud göndərişinin rejimi (REAL / SINAQ). REJIM.cmd bunu işə salır. Başqa ayarlara toxunmur.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$m = [regex]::Match((Get-Content (Join-Path $PSScriptRoot 'config.js') -Raw), 'https://([a-z0-9]{20})\.supabase\.co')
if (-not $m.Success) { Write-Host 'config.js-də Supabase ünvanı tapılmadı.' -ForegroundColor Red; exit 1 }
$ref = $m.Groups[1].Value
Write-Host '1 = REAL: uyğun vakansiyalara CV-niz həqiqətən göndərilir'
Write-Host '2 = SINAQ: heç nə göndərilmir, tarixçədə "kimə gedəcəkdi" görünür'
do { $a = (Read-Host 'Seçim (1/2)').Trim() } until ($a -match '^[12]$')
$dry = if ($a -eq '1') { 'false' } else { 'true' }
& npx --yes supabase@3.7.0 secrets set "DRY_RUN=$dry" "--remote=$ref" --yes --workdir $PSScriptRoot
if ($LASTEXITCODE -ne 0) { Write-Host 'Dəyişmədi. Əvvəlcə BULUD-QURASDIR.cmd-ni işlədin.' -ForegroundColor Red; exit 1 }
if ($dry -eq 'false') { Write-Host 'REAL rejim açıldı. Növbəti 10 dəqiqəlik dövrdən məktublar gedəcək.' -ForegroundColor Green }
else { Write-Host 'SINAQ rejimi açıldı. Məktub göndərilmir.' -ForegroundColor Green }
