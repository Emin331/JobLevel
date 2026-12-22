# JobLevel worker-i dayanmadan işlədir: dayansa (xəta, internet kəsilməsi) 1 dəqiqə sonra yenidən başladır.
# Windows açılanda bunu "Startup" qovluğundakı qısayol gizli pəncərədə işə salır (QURASDIR.cmd yaradır).
$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath $PSScriptRoot
$log = Join-Path $PSScriptRoot 'worker.log'

# Eyni anda iki worker işləməsin
$lock = Join-Path $PSScriptRoot '.worker.lock'
try { $lockStream = [System.IO.File]::Open($lock, 'OpenOrCreate', 'ReadWrite', 'None') }
catch { Write-Host 'JobLevel worker artiq isleyir.'; exit 0 }

while ($true) {
  # Log 5 MB-dan böyük olsa köhnəsini saxla, yenisinə başla
  if ((Test-Path $log) -and ((Get-Item $log).Length -gt 5MB)) { Move-Item $log "$log.old" -Force }
  Add-Content -Path $log -Value "==== $(Get-Date -Format s) worker basladi ===="
  # cmd ilə yönləndirmə: log UTF-8 qalır (PowerShell 5.1-in *>> operatoru UTF-16 yazır)
  & cmd.exe /d /c "node --env-file=.env worker.js --loop >> worker.log 2>&1"
  Add-Content -Path $log -Value "==== $(Get-Date -Format s) worker dayandi (kod $LASTEXITCODE), 60 san. sonra yeniden ===="
  Start-Sleep -Seconds 60
}
