Set sh = CreateObject("WScript.Shell")
' Jalankan watchdog tanpa jendela console sama sekali
sh.Run "powershell -NoProfile -ExecutionPolicy Bypass -File ""C:\Users\Administrator\telegram-opencode-bot\scripts\watchdog.ps1""", 0, False