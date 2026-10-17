# Launcher: kill duplikat -> jalan di background (hidden) + tulis log.
# Pakai: powershell -File scripts\start-bot.ps1  (atau klik scripts\start-bot.bat)
$ErrorActionPreference = 'SilentlyContinue'

# 0) Serialkan pemanggilan (cegah dobel start saat logon + watchdog barengan)
$mutex = New-Object System.Threading.Mutex($false, 'Global\TelegramBotStartBot')
if (-not $mutex.WaitOne(120000)) { exit 1 }

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $scriptDir) { $scriptDir = 'C:\Users\Administrator\telegram-opencode-bot\scripts' }
$botDir = Split-Path -Parent $scriptDir
if (-not $botDir) { $botDir = 'C:\Users\Administrator\telegram-opencode-bot' }
$logDir = "$botDir\logs"
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }

# Nyalakan scheduler bot (watchdog self-heal + auto-start logon)
schtasks.exe /Change /TN "TelegramBotWatchdog" /ENABLE 2>$null | Out-Null
schtasks.exe /Change /TN "TelegramOpencodeBot" /ENABLE 2>$null | Out-Null

# 1) Kumpulkan PID bot lama (node yang menjalankan bot.js ini)
$me = $PID
$botPids = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
  $_.CommandLine -like '*telegram-opencode-bot*bot.js*' -and $_.ProcessId -ne $me
} | Select-Object -ExpandProperty ProcessId)

# 2) Matikan HANYA anak opencode milik bot (parent = PID bot), lalu node bot lama.
# Berbasis parent-process supaya TIDAK menyentuh 'opencode run' milik otomasi lain.
if ($botPids.Count -gt 0) {
  Get-CimInstance Win32_Process -Filter "Name='opencode.exe'" | Where-Object {
    $botPids -contains $_.ParentProcessId
  } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  $botPids | ForEach-Object { Stop-Process -Id $_ -Force }
  Start-Sleep -Seconds 2
}

# 3) Bersihkan log lama di root (log kini pindah ke logs\; file pasti sudah tidak terkunci)
Remove-Item -LiteralPath "$botDir\bot.log","$botDir\bot.err.log" -Force

# 4) Rotasi log kalau membengkak (file dikunci saat bot jalan, jadi rotasi di sini sebelum start)
$maxLogBytes = 512KB
$keepArchives = 7
function Rotate-Log($logPath) {
  if (-not (Test-Path -LiteralPath $logPath)) { return }
  $f = Get-Item -LiteralPath $logPath
  if ($f.Length -lt $maxLogBytes) { return }
  $ts = Get-Date -Format 'yyyyMMdd-HHmmss'
  $arch = "$logPath.$ts.bak"
  Move-Item -LiteralPath $logPath -Destination $arch -Force
  Get-ChildItem -Path "$logPath.*.bak" | Sort-Object LastWriteTime -Descending | Select-Object -Skip $keepArchives | Remove-Item -Force
}
Rotate-Log "$logDir\bot.log"
Rotate-Log "$logDir\bot.err.log"

# 5) Jalankan bot di background (tanpa jendela), log ke logs\bot.log
$p = Start-Process -FilePath 'node' `
  -ArgumentList "--expose-gc `"$botDir\src\bot.js`"" `
  -WorkingDirectory $botDir `
  -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput "$logDir\bot.log" `
  -RedirectStandardError "$logDir\bot.err.log"
"Bot started PID=$($p.Id) at $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
$mutex.ReleaseMutex()