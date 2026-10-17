@echo off
cd /d "%~dp0"
echo Mematikan bot lama (biar tidak dobel) lalu jalan di background...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-bot.ps1"
echo Cek bot.log untuk memastikan. Tekan tombol untuk melihat log:
powershell -NoProfile -Command "Get-Content -LiteralPath '%~dp0bot.log' | Select-Object -Last 5"
pause
