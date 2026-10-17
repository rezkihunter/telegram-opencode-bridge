# Hentikan bot + sisa opencode run milik bot (berbasis parent-process, aman).
$ErrorActionPreference = 'SilentlyContinue'
# Matikan scheduler bot dulu supaya bot tidak dihidupkan lagi oleh watchdog/logon
schtasks.exe /Change /TN "TelegramBotWatchdog" /DISABLE 2>$null | Out-Null
schtasks.exe /Change /TN "TelegramOpencodeBot" /DISABLE 2>$null | Out-Null
$n = 0
$botPids = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
  $_.CommandLine -like '*telegram-opencode-bot*bot.js*'
} | Select-Object -ExpandProperty ProcessId)
Get-CimInstance Win32_Process -Filter "Name='opencode.exe'" | Where-Object {
  $botPids -contains $_.ParentProcessId
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $n++ }
$botPids | ForEach-Object { Stop-Process -Id $_ -Force; $n++ }
"Stopped $n process(es)."