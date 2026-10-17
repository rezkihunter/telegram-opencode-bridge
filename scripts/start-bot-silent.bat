@echo off
rem start-bot-silent.bat - jalankan bot di latar belakang saja (tanpa jendela, tanpa pause)
rem Reuse run-hidden.vbs -> start-bot.ps1 (kill duplikat + start hidden + log ke bot.log)
cd /d "%~dp0"
wscript //nologo "%~dp0run-hidden.vbs"
exit /b 0
