// format.js — util format murni (Markdown→Telegram HTML, chunk, angka)
// (diextrak dari bot.js pada Tahap 3; pure functions → mudah di-test)
const { BUFFER_LIMIT_CHARS } = require('./config');

function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// --- markdown (output opencode) -> Telegram HTML agar rapi ---
function mdToTelegramHtml(src) {
  let s = String(src || '');
  s = s.replace(/\x1b\[[0-9;]*m/g, '');
  // 1) amankan ```blok kode``` dulu
  const blocks = [];
  s = s.replace(/```(\w*)\n?([\s\S]*?)(?:```|$)/g, (m, lang, code) => {
    blocks.push(`<pre><code>${escHtml(code.replace(/\n+$/, ''))}</code></pre>`);
    return `\u0000B${blocks.length - 1}\u0000`;
  });
  // 1b) lindungi tag HTML Telegram yang valid
  const tags = [];
  s = s.replace(/<\/?(?:b|strong|i|em|u|ins|s|strike|del|code|pre|a|blockquote|span)(?:\s+[^<>]*)?>/gi, (m) => {
    tags.push(m);
    return `\u0000T${tags.length - 1}\u0000`;
  });
  // 2) amankan `inline code`
  const inlines = [];
  s = s.replace(/`([^`\n]+?)`/g, (m, c) => {
    inlines.push(`<code>${escHtml(c)}</code>`);
    return `\u0000I${inlines.length - 1}\u0000`;
  });
  // 3) escape sisa teks
  s = escHtml(s);
  // 4) link [teks](https://...)
  s = s.replace(/\[([^\]]+?)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
  // 5) bold **x** / __x__, strike ~~x~~, italic *x* / _x_
  s = s.replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>').replace(/__([^_]+?)__/g, '<u>$1</u>');
  s = s.replace(/~~([^~]+?)~~/g, '<s>$1</s>');
  s = s.replace(/(^|\W)\*([^*\n]+?)\*/g, '$1<i>$2</i>').replace(/(^|\W)_([^_\n]+?)_/g, '$1<i>$2</i>');
  // 6) heading ### Judul -> bold
  s = s.replace(/^(\s*)#{1,6}\s+(.+)$/gm, '$1<b>$2</b>');
  // 7) quote "&gt; ..." -> blockquote
  s = s.replace(/^(\s*)&gt;\s?(.*)$/gm, '<blockquote>$2</blockquote>');
  s = s.replace(/<\/blockquote>\n<blockquote>/g, '\n');
  // 8) hr & bullet
  s = s.replace(/^(\s*)(---|\*\*\*|___)(\s*)$/gm, '─────────');
  s = s.replace(/^(\s*)[-*]\s+/gm, '$1• ');
  // 9) kembalikan kode + tag HTML valid
  s = s.replace(/\u0000I(\d+)\u0000/g, (m, i) => inlines[+i] || '').replace(/\u0000B(\d+)\u0000/g, (m, i) => blocks[+i] || '').replace(/\u0000T(\d+)\u0000/g, (m, i) => tags[+i] || '');
  return s;
}

function chunkHtml(html, limit = 3900) {
  // potong per baris agar tag tidak terbelah; seimbangkan <pre> per chunk
  const input = String(html || '');
  if (input.length > BUFFER_LIMIT_CHARS) {
    logWarn('HTML input too large, truncating');
    return ['Input terlalu besar, dipotong untuk mencegah crash.'];
  }
  const lines = input.split('\n');
  const chunks = [];
  let cur = '';
  let inPre = false;
  const push = () => { if (cur) { if (inPre) cur += '</code></pre>'; chunks.push(cur); cur = inPre ? '<pre><code>' : ''; } };
  for (const line of lines) {
    if (line.includes('<pre>')) inPre = true;
    const add = cur ? '\n' + line : line;
    if ((cur + add).length > limit && cur) push();
    cur = cur && !cur.endsWith('<pre><code>') ? cur + '\n' + line : (cur + line.replace(/^<pre><code>/, cur ? '' : '<pre><code>'));
    if (cur.length >= limit) push();
    if (line.includes('</pre>')) inPre = false;
  }
  if (cur && cur !== '<pre><code>') { chunks.push(cur); }
  return chunks.length ? chunks : ['(kosong)'];
}

// hindari circular: pakai logger minimal via console (format.js tetap pure)
function logWarn(msg) { console.warn(msg); }

function fmtInt(n) {
  n = Math.round(Number(n) || 0);
  return n.toLocaleString('en-US');
}
function fmtCompact(n) {
  n = Number(n) || 0;
  if (n >= 1000000) return (n / 1000000).toFixed(2) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
  return String(Math.round(n));
}
function shortModel(m) {
  // "opencode/muse-spark-1.3-contributor-free" -> "muse-spark-1.3-contributor-free"
  const s = String(m || '');
  const i = s.lastIndexOf('/');
  return i >= 0 ? s.slice(i + 1) : s;
}
function normDir(d) {
  return String(d || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

module.exports = {
  escHtml, mdToTelegramHtml, chunkHtml,
  fmtInt, fmtCompact, shortModel, normDir,
};
