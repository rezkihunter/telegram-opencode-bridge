# Watchdog bot Telegram: self-heal (start bila mati) + auto-restart saat file bot berubah.
# Dipanggil Scheduled Task 'TelegramBotWatchdog' tiap 1 menit.
$ErrorActionPreference = 'SilentlyContinue'

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $scriptDir) { $scriptDir = 'C:\Users\Administrator\telegram-opencode-bot\scripts' }
$root = Split-Path -Parent $scriptDir
if (-not $root) { $root = 'C:\Users\Administrator\telegram-opencode-bot' }
$logDir = "$root\logs"
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
$wlog = "$logDir\watchdog.log"
$marker = "$logDir\.lastbusy"
function WLog($m) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m" | Add-Content -LiteralPath $wlog }

# PID bot aktif (node yang menjalankan bot.js)
$bot = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
  $_.CommandLine -like '*telegram-opencode-bot*bot.js*'
} | Select-Object -First 1

# Self-heal: bot mati -> start
if (-not $bot) {
  WLog 'bot MATI -> start'
  & "$root\scripts\start-bot.ps1" | Out-Null
  exit
}

# Anak opencode yang sedang kerja (indikator bot sibuk)
function BotBusy($botPid) {
  $b = Get-CimInstance Win32_Process -Filter "Name='opencode.exe'" | Where-Object {
    $_.ParentProcessId -eq $botPid -and $_.CommandLine -like '* run *'
  }
  return [bool]$b
}

# File sumber dipantau: perubahan lebih baru dari start bot -> perlu restart
$newest = Get-ChildItem -Path "$root\.env","$root\*.js","$root\src\*.js" -File -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
$need = $newest -and ($newest.LastWriteTime -gt $bot.CreationDate.AddSeconds(3))
if (-not $need) { exit }

if (BotBusy $bot.ProcessId) {
  (Get-Date -Format o) | Set-Content -LiteralPath $marker
  WLog "update ($($newest.Name)) terdeteksi, bot sibuk -> tunda"
  exit
}

# Bot idle: pastikan sudah idle stabil (>=45 dtk sejak sibuk terakhir) sebelum restart
$stable = $true
if (Test-Path -LiteralPath $marker) {
  if ((Get-Item -LiteralPath $marker).LastWriteTime -gt (Get-Date).AddSeconds(-45)) { $stable = $false }
}
if (-not $stable) {
  WLog "update ($($newest.Name)), idle <45s -> tunda"
  exit
}

WLog "update ($($newest.Name)) + idle stabil -> restart"
Remove-Item -LiteralPath $marker -Force
& "$root\scripts\start-bot.ps1" | Out-Null