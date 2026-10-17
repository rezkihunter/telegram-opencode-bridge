// Telegram <-> OpenCode bridge (zero dependency, Node 18+)
// Tahap 3: logika dipecah ke modul (config.js, format.js, state.js, telegram.js, opencode.js).
// File ini = orkestrator: perintah, antrean, polling, startup.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const {
  TOKEN, ALLOWED_ID, MEMORY_LIMIT_MB, OUTPUT_LIMIT_CHARS,
  DEFAULT_TIMEOUT_MIN, TIMEOUT_MIN_LIMIT, TIMEOUT_MAX_LIMIT,
  STALL_MIN, RL_MIN_MS, API, OPENCODE_BIN, NEED_SHELL,
  MODEL_CONTEXT_LIMIT, log,
} = require('./config');
const { shortModel, normDir, fmtInt, fmtCompact } = require('./format');
const { parseTimeoutArg } = require('./commands');
const { state, saveState, getWorkDir, setWorkDir, curModel } = require('./state');
const {
  tg, sendText, sendFormatted, editFormatted, sendTyping,
  sendDocumentFile, downloadTelegramFile,
} = require('./telegram');
const {
  runOpencode, runOpencodeJson, getStatusTokens, timeoutStatusText,
  isBusy, getCurrentStartTime, cancelCurrent, killActive,
  checkMemory, forceGarbageCollection,
} = require('./opencode');

if (!TOKEN) {
  console.error('TELEGRAM_BOT_TOKEN kosong. Isi file .env dulu.');
  process.exit(1);
}
if (!ALLOWED_ID) {
  console.warn('[WARN] TELEGRAM_ALLOWED_USER_ID kosong — SEMUA user bisa pakai bot! Isi .env untuk keamanan.');
}
if (!fs.existsSync(getWorkDir())) fs.mkdirSync(getWorkDir(), { recursive: true });

// --- validasi konfigurasi saat start (T1.4) ---
function validateConfig() {
  if (TOKEN && !/^\d{6,}:[A-Za-z0-9_-]{20,}$/.test(TOKEN)) log('WARN', 'TELEGRAM_BOT_TOKEN format tidak lazim (cek BotFather).');
  if (ALLOWED_ID && !/^\d+$/.test(ALLOWED_ID)) log('WARN', 'TELEGRAM_ALLOWED_USER_ID bukan angka.');
  if (!Number.isFinite(MEMORY_LIMIT_MB) || MEMORY_LIMIT_MB <= 0) log('WARN', 'OPENCODE_MEMORY_LIMIT_MB tidak valid, pakai default 512.');
  if (!Number.isFinite(OUTPUT_LIMIT_CHARS) || OUTPUT_LIMIT_CHARS <= 0) log('WARN', 'OPENCODE_OUTPUT_LIMIT tidak valid.');
  if (DEFAULT_TIMEOUT_MIN < TIMEOUT_MIN_LIMIT || DEFAULT_TIMEOUT_MIN > TIMEOUT_MAX_LIMIT) log('WARN', 'OPENCODE_TIMEOUT_MIN di luar rentang.');
  log('INFO', `stall watchdog = ${STALL_MIN} mnt, rate-limit = ${RL_MIN_MS} ms`);
}

const HELP = `Perintah:
/start - mulai
/help - bantuan ini
/id - lihat Telegram ID kamu
/new - mulai sesi opencode baru (lupakan konteks lama)
/stop - hentikan proses opencode yang sedang jalan (ada tombol di pesan progress)
/status - info workdir, model, sesi
/memory - status memori bot
/model - lihat model (per workdir). Ganti: /model opencode/deepseek-v4.1-flash-free
/model list - daftar model tersedia (opencode models)
/sessions - daftar sesi opencode di workdir ini
/resume <id> - lanjutkan sesi opencode tertentu (lihat /sessions)
/auto on|off - auto-approve permission opencode (hati-hati)
/dir - lihat folder kerja. Pindah: /dir C:\\path\\ke\\folder (full akses VPS)
/send <path> - kirim file dari VPS ke Telegram
/queue - lihat antrean pesan saat bot sibuk
/clearqueue - kosongkan antrean
/timeout - atur batas waktu opencode (menit):
  /timeout status - lihat status timeout
  /timeout 5 - set 5 menit + aktifkan
  /timeout enable|on - aktifkan
  /timeout disable|off - matikan (tanpa batas)

Selain perintah di atas, ketik apa saja = dikirim ke opencode.
Kirim foto/dokumen juga bisa (otomatis diteruskan ke opencode).
Contoh: "buatkan file hello.py" / "jelaskan isi folder ini" / "cek service windows yang mati" / "list file di C:\\" / "jalankan perintah powershell ..."`;

// cegah 2 opencode jalan bareng (penyebab antre lama); command tetap instan
let running = false;
// rate-limit per user (T1.4)
const lastSeen = new Map();
// T2.4: antrean job saat bot sibuk
const queue = [];

async function handleMessage(msg) {
  const chatId = msg.chat?.id;
  const chatType = msg.chat?.type || '?';
  const fromId = String(msg.from?.id ?? '');
  let text = (msg.text || '').trim();
  if (!chatId) return;
  // T2.3: deteksi lampiran (dokumen/foto) — boleh tanpa teks
  const hasDoc = !!msg.document;
  const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
  if (!text && !hasDoc && !hasPhoto) return;

  // --- hanya izinkan private chat (bukan grup) ---
  if (chatType !== 'private') {
    console.log(`Abaikan grup ${chatId} (${chatType}) dari ${fromId}: ${text.slice(0, 80)}`);
    return; // diam saja, jangan balas ke grup
  }

  // --- whitelist: chat pribadi kamu saja ---
  if (ALLOWED_ID && (fromId !== ALLOWED_ID || String(chatId) !== ALLOWED_ID)) {
    await sendText(chatId, `Akses ditolak. ID kamu: ${fromId}\nBot ini hanya untuk owner.`, msg.message_id);
    console.log(`Blocked user ${fromId} di private chat ${chatId}`);
    return;
  }

  // T1.4: rate-limit sederhana per user (setelah whitelist lolos)
  const nowMs = Date.now();
  if (RL_MIN_MS > 0 && nowMs - (lastSeen.get(fromId) || 0) < RL_MIN_MS) {
    log('WARN', `rate-limit user ${fromId}`);
    return;
  }
  lastSeen.set(fromId, nowMs);

  log('INFO', `[private ${fromId}] ${text.slice(0, 200)}`);

  if (text === '/start') {
    return sendText(chatId, `Halo! Saya jembatan Telegram → OpenCode.\nWorkdir: ${getWorkDir()}\n\n${HELP}`, msg.message_id);
  }
  if (text === '/help') return sendText(chatId, HELP, msg.message_id);
  if (text === '/id') return sendText(chatId, `chat_id: ${chatId}\nuser_id: ${fromId}`, msg.message_id);
  if (text.startsWith('/dir')) {
    const arg = text.replace('/dir', '').trim();
    if (!arg) return sendText(chatId, `Workdir opencode:\n${getWorkDir()}\n\nPindah: /dir C:\\path\\ke\\folder`, msg.message_id);
    const target = path.resolve(arg);
    try {
      const st = fs.statSync(target);
      if (!st.isDirectory()) return sendText(chatId, `Bukan folder: ${target}`, msg.message_id);
    } catch {
      return sendText(chatId, `Folder tidak ada: ${target}`, msg.message_id);
    }
    setWorkDir(target);
    return sendText(chatId, `Workdir pindah ke:\n${getWorkDir()}\nSesi direset (konteks folder lama dibuang).`, msg.message_id);
  }
  if (text === '/status') {
    const safe = (s) => String(s || '').replace(/[`*_~[\]()]/g, '').slice(0, 80);
    const runSec = running && getCurrentStartTime() ? Math.round((Date.now() - getCurrentStartTime()) / 1000) : 0;
    const base =
      `**Status Bot**\n` +
      `\n**Konfigurasi**\n` +
      `- Workdir: \`${getWorkDir()}\`\n` +
      `- Model: \`${safe(curModel()) || 'default opencode'}\`\n` +
      `- Auto-approve: \`${state.autoApprove ? 'ON' : 'OFF'}\`\n` +
      `- Timeout: \`${timeoutStatusText()}\`\n` +
      `- Sesi: \`${state.resumeId ? 'resume ' + String(state.resumeId).slice(-8) : (state.hasSession ? 'aktif (--continue)' : 'belum ada')}\`\n` +
      `- Proses: \`${running ? `JALAN (${runSec}s, /stop untuk hentikan)` : 'idle'}\``;
    if (!state.hasSession) {
      const mid = shortModel(curModel() || '');
      const lim = MODEL_CONTEXT_LIMIT[mid] || null;
      const ctxLine = lim ? `\`0 / ${fmtCompact(lim)} (0%)\`` : '`0 (0%)`';
      return sendFormatted(chatId, `${base}\n\n**Token**\n- Konteks: ${ctxLine}\n- _Sesi baru, belum ada pesan. Sama seperti TUI opencode._`, msg.message_id);
    }
    try {
      const t = await getStatusTokens();
      if (!t.found) {
        return sendFormatted(chatId, `${base}\n\n**Token**\n- _Belum ada sesi opencode di workdir ini._`, msg.message_id);
      }
      // gaya footer terminal opencode: "<konteks> / <limit> (<pct>%)"
      let tokenLine;
      if (t.limit) {
        const pct = (t.ctx / t.limit) * 100;
        const pctStr = pct < 10 ? pct.toFixed(2) : pct.toFixed(1);
        tokenLine = `\`${fmtCompact(t.ctx)} / ${fmtCompact(t.limit)} (${pctStr}%)\`\n- Detail: \`${fmtInt(t.ctx)} / ${fmtInt(t.limit)}\``;
      } else {
        tokenLine = `\`${fmtCompact(t.ctx)} (${fmtInt(t.ctx)})\`\n- Limit tak diketahui untuk \`${safe(t.modelId)}\``;
      }
      const cumTotal = t.cum.input + t.cum.output + t.cum.reasoning + t.cum.cacheRead + t.cum.cacheWrite;
      const detail =
        `\n**Token**\n` +
        `- Konteks: ${tokenLine}\n` +
        `- Kumulatif: in \`${fmtCompact(t.cum.input)}\` / out \`${fmtCompact(t.cum.output)}\` / reasoning \`${fmtCompact(t.cum.reasoning)}\`\n` +
        `- Cache: R \`${fmtCompact(t.cum.cacheRead)}\` / W \`${fmtCompact(t.cum.cacheWrite)}\` / total \`${fmtCompact(cumTotal)}\`` +
        (t.cost ? `\n- Cost: \`$${Number(t.cost).toFixed(4)}\`` : '') +
        `\n- Model sesi: \`${safe(t.modelId)}\`` +
        (t.title ? `\n- Judul: _${safe(t.title)}_ (\`${String(t.id).slice(-8)}\`)` : '');
      return sendFormatted(chatId, `${base}\n${detail}`, msg.message_id);
    } catch (e) {
      return sendFormatted(chatId, `${base}\n\n**Token**\n- _Gagal baca: ${safe(e.message || e)}_`, msg.message_id);
    }
  }
  if (text === '/memory') {
    const u = process.memoryUsage();
    const mb = (n) => (n / 1024 / 1024).toFixed(1);
    return sendText(chatId,
      `Memori bot:\n- Heap: ${mb(u.heapUsed)} MB / ${mb(u.heapTotal)} MB\n- RSS: ${mb(u.rss)} MB\n- Limit: ${MEMORY_LIMIT_MB} MB\n- Status: ${checkMemory() ? 'KRITIS' : 'OK'}`,
      msg.message_id);
  }
  if (text === '/new') {
    state.hasSession = false; state.resumeId = null; saveState();
    return sendText(chatId, 'Sesi direset. Pesan berikutnya akan mulai sesi baru. AGENTS.md dimuat otomatis oleh opencode.', msg.message_id);
  }
  if (text === '/stop' || text.startsWith('/stop ') || text === '/cancel' || text.startsWith('/cancel ')) {
    // /stop harus bisa jalan walau `running=true` (itulah gunanya: interupsi)
    if (!running || !isBusy()) {
      return sendText(chatId, 'Tidak ada proses opencode yang sedang jalan.', msg.message_id);
    }
    const sec = getCurrentStartTime() ? Math.round((Date.now() - getCurrentStartTime()) / 1000) : 0;
    console.log(`/stop dari ${fromId} setelah ${sec}s`);
    await sendText(chatId, `⛔ Stop dikirim, menghentikan opencode (jalan ${sec}s)…`, msg.message_id);
    try { cancelCurrent(); } catch (e) { console.error('gagal stop:', e.message); }
    return; // hasil akhir ("Dihentikan via /stop…") dikirim oleh alur runOpencode yang dibatalkan
  }
  if (text.startsWith('/model')) {
    const m = text.replace('/model', '').trim();
    if (!m) return sendText(chatId, `Model saat ini (workdir ini): ${curModel() || '(default opencode)'}\nGanti: /model provider/nama\nLihat daftar: /model list`, msg.message_id);
    // sumber kebenaran = daftar di opencode dulu (jangan hardcode / filter free saja)
    const getAvailableModels = () => new Promise((resolve) => {
      let done = false;
      const fin = (v) => { if (!done) { done = true; clearTimeout(killer); resolve(v); } };
      const c = spawn(OPENCODE_BIN, ['models'], { cwd: getWorkDir(), shell: NEED_SHELL, env: { ...process.env, CI: 'true', TERM: 'dumb' } });
      let o = '';
      c.stdout.on('data', (d) => o += d); c.stderr.on('data', (d) => o += d);
      c.on('close', () => {
        const all = String(o || '').replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith('-') && x.includes('/'));
        fin([...new Set(all)]);
      });
      c.on('error', () => fin([]));
      const killer = setTimeout(() => fin([]), 15000);
    });
    if (m.toLowerCase() === 'list') {
      try {
        const all = await getAvailableModels();
        if (!all.length) return sendText(chatId, '(tidak ketemu model, cek opencode models di VPS)', msg.message_id);
        const cur = String(curModel() || '').toLowerCase();
        const listMd = all.map((x) => (x.toLowerCase() === cur ? `\`${x}\` \u2190 aktif` : `\`${x}\``)).join('\n');
        return sendFormatted(chatId, `**Model tersedia (opencode models) \u2014 tap untuk salin:**\n\n${listMd}\n\n**Ganti, salin salah satu:**\n\`/model ${all[0]}\``, msg.message_id);
      } catch (e) {
        return sendText(chatId, `Gagal ambil daftar model: ${e.message}`, msg.message_id);
      }
    }
    if (/^(default|clear|reset|auto)$/i.test(m)) { state.model = null; delete state.modelsByDir[getWorkDir()]; saveState(); return sendText(chatId, 'Model dikembalikan ke default opencode.', msg.message_id); }
    // cek list opencode dulu sebelum simpan (terima full provider/id atau short id)
    try {
      const all = await getAvailableModels();
      const want = m.toLowerCase();
      const hit = all.find((x) => x.toLowerCase() === want || x.toLowerCase().endsWith('/' + want) || x.split('/').pop().toLowerCase() === want);
      if (!all.length) { state.model = m; state.modelsByDir[getWorkDir()] = m; saveState(); return sendText(chatId, `Model diganti ke: ${m}\n(daftar opencode tak terbaca, validasi dilewati)`, msg.message_id); }
      if (!hit) return sendText(chatId, `Model tidak dikenal: ${m}\nCek dulu via /model list lalu salin nama persisnya.`, msg.message_id);
      state.model = hit; state.modelsByDir[getWorkDir()] = hit; saveState();
      return sendText(chatId, `Model diganti ke: ${hit}`, msg.message_id);
    } catch (e) {
      return sendText(chatId, `Gagal validasi model: ${e.message}`, msg.message_id);
    }
  }
  if (text.startsWith('/auto')) {
    const v = text.replace('/auto', '').trim().toLowerCase();
    if (v === 'on' || v === 'true') { state.autoApprove = true; return sendText(chatId, 'Auto-approve: ON (berhati-hatilah, opencode bisa edit/jalan perintah tanpa tanya)', msg.message_id); }
    if (v === 'off' || v === 'false') { state.autoApprove = false; return sendText(chatId, 'Auto-approve: OFF', msg.message_id); }
    return sendText(chatId, `Auto-approve: ${state.autoApprove ? 'ON' : 'OFF'}\nPakai: /auto on atau /auto off`, msg.message_id);
  }
  if (text.startsWith('/timeout')) {
    const arg = text.replace('/timeout', '').trim();
    const usage = `Timeout saat ini: ${timeoutStatusText()}\n\nPakai:\n/timeout status - lihat status\n/timeout 5 - set 5 menit + aktifkan (1-${TIMEOUT_MAX_LIMIT})\n/timeout enable|on - aktifkan\n/timeout disable|off - matikan (tanpa batas)`;
    const p = parseTimeoutArg(arg, { min: TIMEOUT_MIN_LIMIT, max: TIMEOUT_MAX_LIMIT });
    if (p.action === 'status') {
      return sendText(chatId, `⏱ Timeout: ${timeoutStatusText()}\n${state.timeoutEnabled ? `Opencode akan dihentikan otomatis setelah ${state.timeoutMin} menit.` : 'Opencode TIDAK dibatasi waktu (bisa jalan lama, hati-hati hang).'}\n\n${usage}`, msg.message_id);
    }
    if (p.action === 'enable') {
      state.timeoutEnabled = true; saveState();
      console.log(`Timeout diaktifkan (${state.timeoutMin} mnt) oleh ${fromId}`);
      return sendText(chatId, `⏱ Timeout: ON (${state.timeoutMin} menit)\nOpencode akan dihentikan otomatis setelah ${state.timeoutMin} menit.`, msg.message_id);
    }
    if (p.action === 'disable') {
      state.timeoutEnabled = false; saveState();
      console.log(`Timeout dimatikan oleh ${fromId}`);
      return sendText(chatId, `⏱ Timeout: OFF\nOpencode TIDAK dibatasi waktu. Kirim /timeout enable untuk aktifkan lagi (${state.timeoutMin} menit).`, msg.message_id);
    }
    if (p.action === 'set') {
      state.timeoutMin = p.value;
      state.timeoutEnabled = true; // set angka = langsung aktifkan
      saveState();
      console.log(`Timeout diset ${p.value} mnt + ON oleh ${fromId}`);
      return sendText(chatId, `⏱ Timeout diset: ${p.value} menit + ON\nOpencode akan dihentikan otomatis setelah ${p.value} menit.`, msg.message_id);
    }
    if (p.action === 'invalid') {
      return sendText(chatId, `Nilai harus ${TIMEOUT_MIN_LIMIT}-${TIMEOUT_MAX_LIMIT} menit.\n\n${usage}`, msg.message_id);
    }
    return sendText(chatId, `Argumen tidak dikenal: "${p.raw}"\n\n${usage}`, msg.message_id);
  }
  if (text === '/queue') {
    if (!queue.length) return sendText(chatId, 'Antrean kosong.', msg.message_id);
    const list = queue.map((j, i) => `${i + 1}. ${String(j.text).slice(0, 60)}`).join('\n');
    return sendText(chatId, `Antrean (${queue.length}):\n${list}`, msg.message_id);
  }
  if (text === '/clearqueue') {
    const n = queue.length; queue.length = 0;
    return sendText(chatId, `Antrean dibersihkan (${n} pesan).`, msg.message_id);
  }
  if (text.startsWith('/send') || text.startsWith('/file')) {
    const arg = text.replace(/^\/(send|file)\s*/, '').trim();
    if (!arg) return sendText(chatId, 'Pakai: /send <path> (relatif ke workdir atau absolut)', msg.message_id);
    const p = path.isAbsolute(arg) ? arg : path.join(getWorkDir(), arg);
    if (!fs.existsSync(p)) return sendText(chatId, `File tidak ada: ${p}`, msg.message_id);
    const r = await sendDocumentFile(chatId, p, null);
    return sendText(chatId, r.ok ? `Terkirim: ${path.basename(p)}` : `Gagal kirim: ${r.error || 'unknown'}`, msg.message_id);
  }
  if (text === '/sessions') {
    try {
      const list = await runOpencodeJson(['session', 'list', '--format', 'json']);
      const mine = (Array.isArray(list) ? list : [])
        .filter((s) => s && normDir(s.directory) === normDir(getWorkDir()))
        .sort((a, b) => (b.updated || b.created || 0) - (a.updated || a.created || 0));
      if (!mine.length) return sendText(chatId, 'Belum ada sesi opencode di workdir ini.', msg.message_id);
      const lines = mine.slice(0, 20).map((s, i) => `${i + 1}. \`${String(s.id).slice(-8)}\` ${String(s.title || '').slice(0, 50)}`);
      return sendFormatted(chatId, `**Sesi di workdir ini** (tap untuk salin id):\n\n${lines.join('\n')}\n\nLanjutkan: \`/resume <id>\``, msg.message_id);
    } catch (e) {
      return sendText(chatId, `Gagal baca sesi: ${e.message}`, msg.message_id);
    }
  }
  if (text.startsWith('/resume')) {
    const arg = text.replace('/resume', '').trim();
    if (!arg) return sendText(chatId, `Pakai: /resume <id> (lihat /sessions). Aktif: ${state.resumeId ? String(state.resumeId).slice(-8) : '(tidak ada)'}`, msg.message_id);
    state.resumeId = arg; state.hasSession = true; saveState();
    return sendText(chatId, `Akan lanjutkan sesi ${String(arg).slice(-8)}. Bersihkan dengan /new.`, msg.message_id);
  }
  if (text.startsWith('/')) return sendText(chatId, `Perintah tidak dikenal.\n\n${HELP}`, msg.message_id);

  // --- pesan biasa / lampiran → opencode (T2.4: antre bila sibuk) ---
  const files = [];
  if (hasDoc || hasPhoto) {
    try {
      const fileId = hasDoc ? msg.document.file_id : msg.photo[msg.photo.length - 1].file_id;
      const name = hasDoc ? (msg.document.file_name || 'document') : `photo-${Date.now()}.jpg`;
      const saved = await downloadTelegramFile(fileId, name, getWorkDir());
      files.push(saved);
      if (!text) text = 'Tolong analisa file terlampir.';
      log('INFO', `lampiran disimpan: ${saved}`);
    } catch (e) {
      return sendText(chatId, `Gagal unduh lampiran: ${e.message}`, msg.message_id);
    }
  }
  if (!text && !files.length) return sendText(chatId, 'Pesan kosong.', msg.message_id);
  return enqueueJob({ chatId, text, replyToId: msg.message_id, files });
}

// T2.4: proses satu job opencode (langsung atau dari antrean)
async function runPromptJob(job) {
  const { chatId, text, replyToId, files } = job;
  running = true;
  const typing = setInterval(() => sendTyping(chatId), 4000);
  await sendTyping(chatId);
  // T2.1: tombol inline Stop
  const kb = { inline_keyboard: [[{ text: '⛔ Stop', callback_data: 'stop' }]] };
  const placeholder = await tg('sendMessage', { chat_id: chatId, text: '⏳ Diproses opencode…', reply_to_message_id: replyToId, reply_markup: kb });
  const placeholderId = placeholder.result?.message_id;
  try {
    const isNew = !state.hasSession && !state.resumeId;
    const r = await runOpencode(text, {
      isNew,
      files,
      onProgress: (sec, tail) => {
        sendTyping(chatId);
        if (placeholderId) {
          const safeTail = tail.replace(/```/g, "'''").slice(-400);
          const preview = safeTail ? '\n```\n' + safeTail + '\n```' : '';
          editFormatted(chatId, placeholderId, `⏳ Masih jalan ${sec}s…${preview}`);
        }
      },
    });
    clearInterval(typing);
    if (placeholderId) {
      try { await tg('deleteMessage', { chat_id: chatId, message_id: placeholderId }); } catch {}
    }
    await sendFormatted(chatId, r.output, replyToId);
    // T2.2: auto-kirim file yang ditandai [[send:path]] di output opencode
    for (const m of String(r.output).matchAll(/\[\[send:\s*(.+?)\s*\]\]/gi)) {
      const p = path.isAbsolute(m[1]) ? m[1] : path.join(getWorkDir(), m[1]);
      try { if (fs.existsSync(p)) await sendDocumentFile(chatId, p, 'Lampiran dari opencode'); } catch {}
    }
    log('INFO', `Terkirim ke ${chatId}: ${String(r.output).slice(0, 120)}`);
  } catch (e) {
    clearInterval(typing);
    await sendText(chatId, `Error: ${e.message}`, replyToId);
  } finally {
    running = false;
    if (queue.length) {
      const next = queue.shift();
      log('INFO', `antrean: jalankan job berikutnya (sisa ${queue.length})`);
      void runPromptJob(next);
    }
  }
}

// T2.4: langsung bila idle, kalau sibuk masukkan antrean
async function enqueueJob(job) {
  if (running) {
    queue.push(job);
    log('INFO', `job diantre (posisi #${queue.length}) dari ${job.chatId}`);
    await sendText(job.chatId, `⏳ Bot sibuk — pesan diantre (posisi #${queue.length}). /queue lihat, /clearqueue hapus.`, job.replyToId);
    return;
  }
  return runPromptJob(job);
}

// T2.1: tangani tombol inline (Stop)
async function handleCallbackQuery(cq) {
  const fromId = String(cq.from?.id ?? '');
  if (ALLOWED_ID && fromId !== ALLOWED_ID) { await tg('answerCallbackQuery', { callback_query_id: cq.id, text: 'Akses ditolak' }); return; }
  const data = cq.data || '';
  if (data === 'stop') {
    if (running && isBusy()) {
      await tg('answerCallbackQuery', { callback_query_id: cq.id, text: '⛔ Menghentikan…' });
      try { cancelCurrent(); } catch (e) { log('WARN', 'gagal stop via tombol: ' + e.message); }
    } else {
      await tg('answerCallbackQuery', { callback_query_id: cq.id, text: 'Tidak ada proses yang jalan' });
    }
    return;
  }
  await tg('answerCallbackQuery', { callback_query_id: cq.id });
}

// --- polling loop ---
let offset = 0;
async function poll() {
  try {
    // Memory check before polling
    if (checkMemory()) {
      console.warn('Memory critical, skipping polling to prevent crash');
      await new Promise((r) => setTimeout(r, 5000)); // wait longer if memory critical
      setImmediate(poll);
      return;
    }

    const res = await fetch(`${API}/getUpdates?offset=${offset}&timeout=30&allowed_updates=["message","callback_query"]`, { signal: AbortSignal.timeout(35000) });
    const data = await res.json();
    if (data.ok && Array.isArray(data.result)) {
      for (const u of data.result) {
        offset = u.update_id + 1;
        // non-blocking: command tetap instan walau opencode lagi jalan
        if (u.message) void handleMessage(u.message).catch((e) => console.error(e));
        if (u.callback_query) void handleCallbackQuery(u.callback_query).catch((e) => console.error(e));
      }
    }
  } catch (e) {
    log('ERROR', 'poll error: ' + e.message);
    await new Promise((r) => setTimeout(r, 3000));
  }

  // Force periodic garbage collection
  forceGarbageCollection();

  setImmediate(poll);
}

// --- graceful shutdown (T1.2) ---
let shuttingDown = false;
function gracefulShutdown(sig) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('INFO', `menerima ${sig}, mematikan bot...`);
  try { saveState(); } catch {}
  try { killActive(); } catch {}
  setTimeout(() => process.exit(0), 500);
}
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

(async () => {
  validateConfig();
  const me = await tg('getMe', {});
  log('INFO', `Bot aktif: @${me.result?.username || '?'} | whitelist ID: ${ALLOWED_ID || '(terbuka!)'} | workdir: ${getWorkDir()}`);
  // lewati pesan lama yang menumpuk saat bot mati agar tidak diproses ulang
  try {
    const res = await fetch(`${API}/getUpdates?offset=0&timeout=5&allowed_updates=["message","callback_query"]`, { signal: AbortSignal.timeout(10000) });
    const data = await res.json();
    if (data.ok && Array.isArray(data.result) && data.result.length) {
      offset = data.result[data.result.length - 1].update_id + 1;
      console.log(`Melewati ${data.result.length} pesan lama, offset=${offset}. Kirim pesan BARU untuk test.`);
    } else {
      console.log('Tidak ada pesan lama menumpuk.');
    }
  } catch (e) {
    console.log('Skip-backlog gagal, lanjut polling:', e.message);
  }
  console.log('Kirim /status ke bot dari DM (bukan grup) untuk test.');
  poll();
})();
