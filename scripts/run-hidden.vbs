Set sh = CreateObject("WScript.Shell")
' Jalankan launcher tanpa jendela console sama sekali
sh.Run "powershell -NoProfile -ExecutionPolicy Bypass -File ""C:\Users\Administrator\telegram-opencode-bot\scripts\start-bot.ps1""", 0, False