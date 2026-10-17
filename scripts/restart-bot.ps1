# T1 (upgrade bot): restart AMAN - tunggu opencode milik bot idle dulu, baru restart.
# Dipakai Scheduled Task 'TelegramBotRestart' (one-time).
$ErrorActionPreference = 'SilentlyContinue'
$dir = 'C:\Users\Administrator\telegram-opencode-bot'
$logDir = "$dir\logs"
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
$log = "$logDir\restart.log"

function Write-RestartLog($msg) {
  "$(Get-Date -Format o) $msg" | Add-Content -LiteralPath $log
}

function BotBusy {
  $b = Get-CimInstance Win32_Process -Filter "Name='opencode.exe'" | Where-Object {
    $_.CommandLine -like '* run *' -and $_.CommandLine -like '*--dir*' -and $_.CommandLine -like '*telegram-opencode-bot*'
  }
  return [bool]$b
}

Write-RestartLog 'restart-bot.ps1 mulai; menunggu idle...'

$idleSeconds = 0
for ($i = 0; $i -lt 720; $i++) {
  if (BotBusy) { $idleSeconds = 0 } else { $idleSeconds += 5; if ($idleSeconds -ge 30) { break } }
  Start-Sleep -Seconds 5
}

Write-RestartLog 'idle terdeteksi; menjalankan start-bot.ps1'
& "$dir\scripts\start-bot.ps1" | Out-Null
Write-RestartLog "start-bot.ps1 selesai"
schtasks.exe /Delete /TN "TelegramBotRestart" /F 2>$null | Out-Null