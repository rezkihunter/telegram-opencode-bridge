# TUTORIAL — telegram-opencode-bot

Panduan memasang dan memakai bot jembatan Telegram → OpenCode.

## 1. Prasyarat

- **Node.js 18+** (tanpa dependency eksternal — tidak perlu `npm install`).
- **OpenCode CLI** terpasang dan sudah login di mesin.
- Token bot Telegram dari [@BotFather](https://t.me/BotFather).
- Telegram User ID kamu dari [@userinfobot](https://t.me/userinfobot).

## 2. Setup

1. Clone repo.
2. Salin contoh env:
   ```powershell
   Copy-Item .env.example .env
   ```
3. Edit **`.env`**:
   ```ini
   TELEGRAM_BOT_TOKEN=123456789:AA...token_dari_botfather
   TELEGRAM_ALLOWED_USER_ID=123456789
   OPENCODE_WORK_DIR=C:\path\ke\folder\kerja
   ```
   - `TELEGRAM_BOT_TOKEN`: token dari BotFather.
   - `TELEGRAM_ALLOWED_USER_ID`: **wajib diisi** — kalau kosong, siapa pun bisa memakai bot.
   - `OPENCODE_WORK_DIR`: folder kerja OpenCode (ganti sesuai mesinmu).
   - Opsional: `OPENCODE_MODEL`, `OPENCODE_TIMEOUT_MIN`, `OPENCODE_MEMORY_LIMIT_MB`, dll.

4. Verifikasi:
   ```powershell
   npm test
   ```
5. Jalankan:
   ```powershell
   npm start
   ```

## 3. Menjalankan sebagai service (Windows)

| Aksi | Perintah |
|---|---|
| Start di background | `scripts\start-bot.bat` |
| Stop | `scripts\stop-bot.bat` |
| Restart | `scripts\restart-bot.ps1` |
| Self-heal (auto start bila mati) | `scripts\watchdog.ps1` via Scheduled Task "TelegramBotWatchdog" |

Log ada di `logs\bot.log` dan `logs\watchdog.log`.

## 4. Cara pakai

Buka chat dengan bot di Telegram. **Ketik apa saja** = diteruskan ke OpenCode di workdir. Foto/dokumen juga otomatis diteruskan.

Perintah tersedia:

```
/start, /help, /id, /new, /stop, /status, /memory
/model, /model list, /sessions, /resume <id>
/auto on|off, /dir, /send <path>, /queue, /clearqueue
/timeout [status|5|enable|disable]
```

Contoh: `buatkan file hello.py`, `jelaskan isi folder ini`, `list file di C:\`, `jalankan perintah powershell ...`.

## 5. Troubleshooting

| Gejala | Penyebab | Solusi |
|---|---|---|
| Bot langsung exit | `TELEGRAM_BOT_TOKEN` kosong | Isi `.env` |
| Peringatan "SEMUA user bisa pakai bot" | `TELEGRAM_ALLOWED_USER_ID` kosong | Isi dengan ID Telegram kamu |
| `opencode` tidak ketemu | CLI belum di PATH | Set `OPENCODE_BIN` di `.env` ke path `opencode.exe` |
| Bot tidak membalas | Workdir/proses bermasalah | Cek `logs\bot.log`, `/status`, atau pindah folder via `/dir` |
| Respon lambat | Ada proses OpenCode jalan | Ketik `/stop`, pesan lain masuk antrean (lihat `/queue`) |
