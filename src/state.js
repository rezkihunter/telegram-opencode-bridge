// state.js — runtime state persisten (session.json) + WORK_DIR mutable
// (diextrak dari bot.js pada Tahap 3)
const fs = require('fs');
const {
  SESSION_PATH, WORK_DIR_DEFAULT, DEFAULT_MODEL,
  DEFAULT_TIMEOUT_MIN, DEFAULT_TIMEOUT_ENABLED,
  TIMEOUT_MIN_LIMIT, TIMEOUT_MAX_LIMIT, AUTO_APPROVE_DEFAULT,
} = require('./config');

let state = {
  hasSession: false,
  model: DEFAULT_MODEL || null,
  workdir: null,
  timeoutMin: DEFAULT_TIMEOUT_MIN,
  timeoutEnabled: DEFAULT_TIMEOUT_ENABLED,
  resumeId: null,       // T2.5: sesi opencode spesifik (--session)
  modelsByDir: {},      // T2.5: model per-workdir (override state.model)
  autoApprove: AUTO_APPROVE_DEFAULT,
};

try {
  if (fs.existsSync(SESSION_PATH)) {
    state = { ...state, ...JSON.parse(fs.readFileSync(SESSION_PATH, 'utf8')) };
  }
} catch {}

// migrasi/validasi nilai dari session lama
if (!Number.isFinite(state.timeoutMin) || state.timeoutMin < TIMEOUT_MIN_LIMIT || state.timeoutMin > TIMEOUT_MAX_LIMIT) {
  state.timeoutMin = DEFAULT_TIMEOUT_MIN;
}
if (typeof state.timeoutEnabled !== 'boolean') state.timeoutEnabled = DEFAULT_TIMEOUT_ENABLED;
if (typeof state.resumeId !== 'string') state.resumeId = null;
if (!state.modelsByDir || typeof state.modelsByDir !== 'object') state.modelsByDir = {};
if (typeof state.autoApprove !== 'boolean') state.autoApprove = AUTO_APPROVE_DEFAULT;

// WORK_DIR mutable (berubah via /dir); disimpan di state agar persisten
let WORK_DIR = WORK_DIR_DEFAULT;
if (state.workdir && typeof state.workdir === 'string' && fs.existsSync(state.workdir)) {
  WORK_DIR = state.workdir;
}

function saveState() {
  // autoApprove sengaja TIDAK dipersist (sama seperti versi lama: reset tiap restart)
  const { autoApprove, ...persist } = state;
  try { fs.writeFileSync(SESSION_PATH, JSON.stringify(persist, null, 2)); } catch {}
}

function getWorkDir() { return WORK_DIR; }

// ganti folder kerja = reset sesi (konteks folder lama dibuang)
function setWorkDir(dir) {
  WORK_DIR = dir;
  state.workdir = dir;
  state.hasSession = false;
  state.resumeId = null;
  saveState();
}

// model efektif = override per-workdir, jika tidak ada pakai model global
function curModel() {
  const perDir = state.modelsByDir && state.modelsByDir[WORK_DIR];
  return perDir || state.model || null;
}

module.exports = { state, saveState, getWorkDir, setWorkDir, curModel };
