// opencode.js — jalankan opencode run, kontrol proses, token, timeout, memori
// (diextrak dari bot.js pada Tahap 3 tanpa mengubah behavior)
const { spawn } = require('child_process');
const {
  OPENCODE_BIN, NEED_SHELL, STALL_MIN, TIMEOUT_MIN_LIMIT, TIMEOUT_MAX_LIMIT,
  DEFAULT_TIMEOUT_MIN, MODEL_CONTEXT_LIMIT, MEMORY_LIMIT_MB, OUTPUT_LIMIT_CHARS,
  BUFFER_LIMIT_CHARS, GC_INTERVAL_MS, log,
} = require('./config');
const { state, getWorkDir, curModel, saveState } = require('./state');
const { shortModel, normDir, fmtInt, fmtCompact } = require('./format');

// --- memory monitoring ---
let memoryWarningShown = false;
let lastGCTime = 0;
function checkMemory() {
  const usage = process.memoryUsage();
  const usedMB = Math.round(usage.heapUsed / 1024 / 1024);
  const totalMB = Math.round(usage.heapTotal / 1024 / 1024);

  if (usedMB > MEMORY_LIMIT_MB * 0.9) { // 90% threshold
    if (!memoryWarningShown) {
      console.warn(`⚠️ Memory warning: ${usedMB}/${totalMB}MB (${Math.round(usedMB / MEMORY_LIMIT_MB * 100)}%)`);
      memoryWarningShown = true;
    }
    return true; // memory critical
  } else {
    memoryWarningShown = false;
  }
  return false;
}

function forceGarbageCollection() {
  if (Date.now() - lastGCTime < GC_INTERVAL_MS) return;
  lastGCTime = Date.now();
  if (global.gc) {
    try { global.gc(); } catch {}
  }
}

// --- kontrol proses opencode aktif (untuk /stop) ---
let currentChild = null;
let currentCancelFn = null;
let stopRequested = false;
let currentStartTime = 0;

function killTree(child) {
  if (!child) return;
  try {
    // Di Windows (apalagi shell:true / shim .ps1), child.kill saja sering
    // hanya matikan shell pembungkus. taskkill /T membunuh seluruh pohon.
    if (process.platform === 'win32' && child.pid) {
      try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
    }
    try { child.kill('SIGTERM'); } catch {}
    setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 3000);
  } catch {}
}

function isBusy() { return !!currentChild; }
function getCurrentStartTime() { return currentStartTime; }
function killActive() { if (currentChild) killTree(currentChild); }

// dipakai /stop + tombol inline; return true bila ada proses yang dibatalkan
function cancelCurrent() {
  if (currentCancelFn) { try { return currentCancelFn(); } catch { return false; } }
  return false;
}

function runOpencodeJson(args, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const child = spawn(OPENCODE_BIN, args, {
      cwd: getWorkDir(),
      shell: NEED_SHELL,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CI: 'true', TERM: 'dumb' },
    });
    let out = '', err = '';
    let done = false;
    const finish = (fn) => { if (!done) { done = true; clearTimeout(killer); fn(); } };
    const killer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch {}
      finish(() => reject(new Error('timeout baca opencode (' + args.slice(0, 2).join(' ') + ')')));
    }, timeoutMs);
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', (e) => finish(() => reject(e)));
    child.on('close', (code) => {
      finish(() => {
        if (code !== 0) return reject(new Error('opencode exit ' + code + ': ' + String(err || out).slice(0, 200)));
        try {
          resolve(JSON.parse(out));
        } catch (e) {
          reject(new Error('gagal parse JSON ' + args.slice(0, 2).join(' ')));
        }
      });
    });
  });
}

async function getStatusTokens() {
  // sesi opencode terakhir di WORK_DIR + tokennya (via CLI publik, tanpa baca DB langsung)
  const list = await runOpencodeJson(['session', 'list', '--format', 'json']);
  if (!Array.isArray(list) || !list.length) return { found: false };
  const mine = list
    .filter((s) => s && normDir(s.directory) === normDir(getWorkDir()))
    .sort((a, b) => (b.updated || b.created || 0) - (a.updated || a.created || 0));
  if (!mine.length) return { found: false };
  const top = mine[0];
  const exp = await runOpencodeJson(['export', top.id]);
  const info = exp && exp.info ? exp.info : {};
  const tk = info.tokens || {};
  const cum = {
    input: tk.input || 0,
    output: tk.output || 0,
    reasoning: tk.reasoning || 0,
    cacheRead: (tk.cache && tk.cache.read) || 0,
    cacheWrite: (tk.cache && tk.cache.write) || 0,
  };
  // konteks saat ini = total tokens pesan assistant terakhir (itu yang ditampilkan footer terminal)
  let ctx = 0;
  const msgs = Array.isArray(exp.messages) ? exp.messages : [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const mi = msgs[i] && msgs[i].info;
    const t = mi && mi.tokens;
    if (mi && mi.role === 'assistant' && t && (t.total || t.input || t.output)) {
      ctx = t.total || ((t.input || 0) + (t.output || 0) + (t.reasoning || 0) + ((t.cache && t.cache.read) || 0) + ((t.cache && t.cache.write) || 0));
      break;
    }
  }
  const modelId = shortModel((info.model && info.model.id) || curModel() || '');
  const limit = MODEL_CONTEXT_LIMIT[modelId] || null;
  return {
    found: true,
    id: top.id,
    title: info.title || top.title || '',
    modelId: modelId || '(default opencode)',
    limit,
    ctx,
    cum,
    cost: info.cost || 0,
  };
}

// --- helper timeout dinamis untuk /timeout ---
function getTimeoutMs() {
  if (!state.timeoutEnabled) return 0; // 0 = tanpa batas
  const m = Number(state.timeoutMin) || DEFAULT_TIMEOUT_MIN;
  return Math.min(Math.max(m, TIMEOUT_MIN_LIMIT), TIMEOUT_MAX_LIMIT) * 60 * 1000;
}
function timeoutStatusText() {
  if (state.timeoutEnabled) return `ON (${state.timeoutMin} menit)`;
  return `OFF (terakhir ${state.timeoutMin} menit)`;
}

function runOpencode(prompt, { isNew, onProgress, files }) {
  return new Promise((resolve) => {
    // Sesi baru: CATATAN.md/AGENTS.md sudah dimuat opencode sebagai instruksi
    // native dari workdir (keduanya disarankan ada). Tidak perlu injeksi manual
    // yang menambah token user-message tiap sesi.
    let finalPrompt = prompt;
    const args = ['run', finalPrompt];
    args.push('--dir', getWorkDir());
    if (state.resumeId) { args.push('--session', state.resumeId); }
    else if (!isNew && state.hasSession) { args.push('--continue'); }
    const mdl = curModel();
    if (mdl) { args.push('--model', mdl); }
    if (Array.isArray(files) && files.length) { for (const f of files) { args.push('--file', f); } }
    if (state.autoApprove) { args.push('--auto'); }

    log('INFO', `> ${OPENCODE_BIN} run ... (${finalPrompt.slice(0, 120)}) [timeout=${timeoutStatusText()}]`);
    // stdio ignore untuk stdin: opencode tidak boleh nunggu input (penyebab hang "typing terus").
    // env CI=true agar mode non-interaktif, tidak coba buka TUI/prompt.
    const child = spawn(OPENCODE_BIN, args, {
      cwd: getWorkDir(),
      shell: NEED_SHELL,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CI: 'true', TERM: 'dumb' },
    });
    // daftarkan sebagai proses aktif agar bisa dihentikan via /stop
    currentChild = child;
    stopRequested = false;
    currentStartTime = Date.now();
    let out = '', err = '';
    let done = false;
    let lastOutputTime = Date.now();
    const t0 = Date.now();
    const timeoutMs = getTimeoutMs();
    const finish = (r) => { if (!done) { done = true; if (killer) clearTimeout(killer); clearInterval(prog); currentChild = null; currentCancelFn = null; resolve(r); } };
    // dipanggil oleh /stop — kill proses + selesaikan promise dengan pesan berhenti
    currentCancelFn = () => {
      if (done) return false;
      stopRequested = true;
      const sec = Math.round((Date.now() - t0) / 1000);
      console.log(`STOP diminta setelah ${sec}s, kill opencode pid=${child.pid}`);
      killTree(child);
      finish({ ok: false, stopped: true, output: `⛔ Dihentikan via /stop setelah ${sec}s.\nSebagian output (kalau ada):\n${(out || '').replace(/\x1b\[[0-9;]*m/g, '').trim().slice(-3000) || '(belum ada output)'}` });
      return true;
    };
    // kabari progres tiap 10 detik agar tidak terasa "lama banget" (bottleneck = LLM + scan folder)
    const prog = setInterval(() => {
      if (done) return;
      try {
        // T1.1: stall watchdog — tak ada output BARU selama STALL_MIN menit → kill
        const idle = Date.now() - lastOutputTime;
        if (idle > STALL_MIN * 60000) {
          log('WARN', `stall ${Math.round(idle / 1000)}s tanpa output, kill opencode pid=${child.pid}`);
          killTree(child);
          finish({ ok: false, output: `⏱ Tidak ada output baru ${STALL_MIN} menit — opencode dihentikan (mungkin menunggu izin). Coba /new + perintah lebih spesifik, atau /auto on.` });
          return;
        }
        const sec = Math.round((Date.now() - t0) / 1000);
        const tail = (out || '').replace(/\x1b\[[0-9;]*m/g, '').trim().slice(-600);
        if (onProgress) onProgress(sec, tail);
      } catch {}
    }, 10000);
    let killer = null;
    if (timeoutMs > 0) {
      const label = state.timeoutMin + ' menit';
      killer = setTimeout(() => {
        try { child.kill('SIGTERM'); } catch {}
        setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 5000);
        finish({ ok: false, output: `Timeout ${label} — opencode kelamaan (mungkin menunggu permission). Coba /new lalu perintah lebih spesifik, /timeout ${state.timeoutMin + 5} untuk tambah waktu, atau /timeout disable.` });
      }, timeoutMs);
    }
    // Stream output with memory limits
    const maxBuffer = BUFFER_LIMIT_CHARS;
    let bufferCount = 0;

    child.stdout.on('data', (d) => {
      const chunk = d.toString();
      bufferCount += chunk.length;

      // Memory check
      if (checkMemory() || bufferCount > maxBuffer) {
        log('WARN', 'Memory or buffer limit exceeded, stopping output');
        child.kill('SIGTERM');
        return;
      }

      lastOutputTime = Date.now();
      out += chunk;

      // Force GC periodically
      forceGarbageCollection();
    });

    child.stderr.on('data', (d) => {
      const chunk = d.toString();
      bufferCount += chunk.length;

      // Memory check
      if (checkMemory() || bufferCount > maxBuffer) {
        log('WARN', 'Memory or buffer limit exceeded, stopping error output');
        child.kill('SIGTERM');
        return;
      }

      lastOutputTime = Date.now();
      err += chunk;

      // Force GC periodically
      forceGarbageCollection();
    });

    child.on('error', (e) => finish({ ok: false, output: `Gagal jalan opencode: ${e.message}` }));
    child.on('close', (code) => {
      // bersihkan ANSI + header "> build · ..." agar enak dibaca di HP
      let cleaned = (out || '').replace(/\x1b\[[0-9;]*m/g, '').trim();
      if (!cleaned && err) cleaned = err.replace(/\x1b\[[0-9;]*m/g, '').trim().slice(0, 4000);
      if (!cleaned) cleaned = `(opencode selesai, exit ${code}, tanpa output teks)`;
      // batasi OUTPUT_LIMIT_CHARS char biar tidak spam
      if (cleaned.length > OUTPUT_LIMIT_CHARS) cleaned = cleaned.slice(0, OUTPUT_LIMIT_CHARS) + '\n\n…(dipotong, cek terminal untuk lengkapnya)';
      if (code === 0) {
        state.hasSession = true; saveState();
        finish({ ok: true, output: cleaned });
      } else {
        console.error(`opencode exit ${code} stderr: ${String(err).slice(0, 500)}`);
        finish({ ok: false, output: `Exit ${code}:\n${cleaned}` });
      }
    });
  });
}

module.exports = {
  checkMemory, forceGarbageCollection, killTree,
  isBusy, getCurrentStartTime, cancelCurrent, killActive,
  runOpencodeJson, getStatusTokens, getTimeoutMs, timeoutStatusText, runOpencode,
};
