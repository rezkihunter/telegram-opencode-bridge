// commands.js — parser murni argumen perintah (mudah di-unit-test)
// (Tahap 3: pisahkan logika parse dari side-effect di bot.js)

// Parse argumen /timeout → { action, value? }
// action: 'status' | 'enable' | 'disable' | 'set' | 'invalid' | 'unknown'
function parseTimeoutArg(arg, { min, max }) {
  const a = String(arg == null ? '' : arg).trim().toLowerCase();
  if (!a || a === 'status') return { action: 'status' };
  if (a === 'enable' || a === 'on' || a === 'true') return { action: 'enable' };
  if (a === 'disable' || a === 'off' || a === 'false') return { action: 'disable' };
  const m = a.match(/(\d+)/);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n < min || n > max) return { action: 'invalid', value: n };
    return { action: 'set', value: n };
  }
  return { action: 'unknown', raw: a };
}

module.exports = { parseTimeoutArg };
