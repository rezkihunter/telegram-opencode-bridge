# telegram-opencode-bot

Jembatan Telegram → [OpenCode](https://opencode.ai) tanpa dependency eksternal (Node.js 18+). Kirim pesan dari Telegram, jalankan OpenCode CLI di VPS, kirim balik hasilnya.

> Panduan lengkap (setup + cara pakai): **[TUTORIAL.md](TUTORIAL.md)**

## Fitur

- Kirim prompt → jalankan `opencode run` di workdir, balas ke Telegram
- Perintah: `/new`, `/status`, `/model`, `/dir`, `/memory`, `/stop`, `/id`, `/help`
- Watchdog stall/timeout, batas memori & panjang output, rate-limit
- Zero dependency — hanya modul bawaan Node

## Struktur

- `src/bot.js` — orkestrator (perintah, antrean, polling, startup)
- `src/config.js` — konfigurasi dari `.env`
- `src/opencode.js` — spawn & kontrol proses OpenCode
- `src/telegram.js` — helper Telegram Bot API
- `src/state.js`, `src/format.js`, `src/commands.js`
- `scripts/` — start/stop/watchdog (Windows: `.bat`, `.ps1`, `.vbs`)
- `test/` — unit test via `node --test`

## Setup

1. `Copy-Item .env.example .env`, isi `TELEGRAM_BOT_TOKEN` (BotFather) dan `TELEGRAM_ALLOWED_USER_ID`.
2. `npm test` — jalankan unit test.
3. `npm start` — jalankan bot.

## Rahasia

`.env` tidak di-commit (lihat `.gitignore`); hanya `.env.example` yang disertakan.
