@echo off
rem stop-bot.bat - matikan semua proses bot (node bot.js + opencode run anak bot)
rem Reuse stop-bot.ps1 agar logika satu tempat. Tidak matikan opencode TUI interaktif.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-bot.ps1"
