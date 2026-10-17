// config.js — load .env + konstanta statis bot Telegram→OpenCode
// (diextrak dari bot.js pada Tahap 3 tanpa mengubah nilai/behavior)
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ENV_PATH = path.join(ROOT, '.env');
const SESSION_PATH = path.join(ROOT, 'session.json');

// --- load .env manual (tanpa library) ---
function loadEnv(p) {
  if (!fs.existsSync(p)) return;
  const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i === -1) continue;
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!(k in process.env)) process.env[k] = v;
  }
}
loadEnv(ENV_PATH);

const TOKEN = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
const ALLOWED_ID = String(process.env.TELEGRAM_ALLOWED_USER_ID || '').trim();
const WORK_DIR_DEFAULT = (process.env.OPENCODE_WORK_DIR || path.join(ROOT, 'workspace')).trim();
const DEFAULT_MODEL = (process.env.OPENCODE_MODEL || '').trim(); // kosong = pakai default opencode
const AUTO_APPROVE_DEFAULT = (process.env.OPENCODE_AUTO_APPROVE || 'false').toLowerCase() === 'true';

// --- timeout opencode run (konfigurabel via /timeout) ---
const DEFAULT_TIMEOUT_MIN = Math.max(1, parseInt(process.env.OPENCODE_TIMEOUT_MIN || '5', 10) || 5);
const DEFAULT_TIMEOUT_ENABLED = (process.env.OPENCODE_TIMEOUT_ENABLED || 'true').toLowerCase() !== 'false';
const TIMEOUT_MIN_LIMIT = 1;
const TIMEOUT_MAX_LIMIT = 120;

// --- memory limits ---
const MEMORY_LIMIT_MB = parseInt(process.env.OPENCODE_MEMORY_LIMIT_MB || '512', 10);
const OUTPUT_LIMIT_CHARS = parseInt(process.env.OPENCODE_OUTPUT_LIMIT || '15000', 10);
const BUFFER_LIMIT_CHARS = parseInt(process.env.OPENCODE_BUFFER_LIMIT || '100000', 10);
const GC_INTERVAL_MS = parseInt(process.env.OPENCODE_GC_INTERVAL || '300000', 10);

// --- stall watchdog (T1.1) + rate-limit user (T1.4) ---
const STALL_MIN = Math.max(1, parseInt(process.env.OPENCODE_STALL_MIN || '10', 10) || 10);
const RL_MIN_MS = Math.max(0, parseInt(process.env.OPENCODE_RATE_LIMIT_MS || '1000', 10) || 1000);

// batas upload Telegram
const TG_MAX_UPLOAD = 50 * 1024 * 1024;

const API = `https://api.telegram.org/bot${TOKEN}`;

// context limit per model (untuk /status footer)
const MODEL_CONTEXT_LIMIT = {
  'muse-spark-1.3-contributor-free': 1048576,
  'muse-spark-1.3-contributor': 1048576,
  'muse-spark-1.2-contributor-free': 1048576,
  'muse-spark-1.2-contributor': 1048576,
};

// --- structured logging: [ISO] [LEVEL] pesan ---
function log(level, ...args) {
  const ts = new Date().toISOString();
  const parts = args.map((a) => {
    if (typeof a === 'string') return a;
    try { return JSON.stringify(a); } catch { return String(a); }
  });
  const line = `[${ts}] [${level}] ${parts.join(' ')}`;
  if (level === 'ERROR') console.error(line);
  else if (level === 'WARN') console.warn(line);
  else console.log(line);
}

// --- resolusi binary opencode ---
function resolveOpencodeBin() {
  if (process.env.OPENCODE_BIN && fs.existsSync(process.env.OPENCODE_BIN)) return process.env.OPENCODE_BIN;
  const candidates = [
    'C:\\Users\\Administrator\\AppData\\Roaming\\npm\\node_modules\\opencode-ai\\bin\\opencode.exe',
    'C:\\Program Files\\nodejs\\opencode.exe',
  ];
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch {} }
  return 'opencode';
}
const OPENCODE_BIN = resolveOpencodeBin();
const NEED_SHELL = !OPENCODE_BIN.toLowerCase().endsWith('.exe');

module.exports = {
  ROOT, ENV_PATH, SESSION_PATH,
  TOKEN, ALLOWED_ID, WORK_DIR_DEFAULT, DEFAULT_MODEL, AUTO_APPROVE_DEFAULT,
  DEFAULT_TIMEOUT_MIN, DEFAULT_TIMEOUT_ENABLED, TIMEOUT_MIN_LIMIT, TIMEOUT_MAX_LIMIT,
  MEMORY_LIMIT_MB, OUTPUT_LIMIT_CHARS, BUFFER_LIMIT_CHARS, GC_INTERVAL_MS,
  STALL_MIN, RL_MIN_MS, TG_MAX_UPLOAD, API, MODEL_CONTEXT_LIMIT,
  OPENCODE_BIN, NEED_SHELL, log,
};
