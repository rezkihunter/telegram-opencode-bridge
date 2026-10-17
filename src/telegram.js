// telegram.js — helper Telegram Bot API (send/edit/typing/document/download)
// (diextrak dari bot.js pada Tahap 3)
const fs = require('fs');
const path = require('path');
const { API, TOKEN, TG_MAX_UPLOAD, log } = require('./config');
const { mdToTelegramHtml, chunkHtml } = require('./format');

async function tg(method, body) {
  const res = await fetch(`${API}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) console.error('Telegram API error:', method, JSON.stringify(data).slice(0, 500));
  return data;
}

async function sendText(chatId, text, replyTo) {
  // plain text (untuk pesan sistem / fallback)
  const chunks = [];
  const s = String(text || '(kosong)');
  for (let i = 0; i < s.length; i += 4000) chunks.push(s.slice(i, i + 4000));
  for (const c of chunks) {
    await tg('sendMessage', { chat_id: chatId, text: c, reply_to_message_id: replyTo });
  }
}

async function sendFormatted(chatId, markdown, replyTo) {
  // kirim sebagai HTML; kalau gagal parse, fallback plain
  const html = mdToTelegramHtml(markdown);
  const chunks = chunkHtml(html).slice(0, 4); // batasi 4 pesan (~16rb char)
  for (const c of chunks) {
    const r = await tg('sendMessage', { chat_id: chatId, text: c, parse_mode: 'HTML', reply_to_message_id: replyTo });
    if (!r.ok && JSON.stringify(r).includes('parse')) {
      await tg('sendMessage', { chat_id: chatId, text: String(markdown).slice(0, 4000), reply_to_message_id: replyTo });
    }
  }
  if (chunkHtml(html).length > 4) {
    await tg('sendMessage', { chat_id: chatId, text: '…(dipotong, cek terminal untuk lengkapnya)' });
  }
}

async function editFormatted(chatId, messageId, markdown) {
  try {
    const html = mdToTelegramHtml(markdown).slice(0, 3900);
    await tg('editMessageText', { chat_id: chatId, message_id: messageId, text: html, parse_mode: 'HTML' });
  } catch {}
}

async function sendTyping(chatId) {
  try { await tg('sendChatAction', { chat_id: chatId, action: 'typing' }); } catch {}
}

// T2.2: kirim file/dokumen ke Telegram (upload multipart, tanpa dependency)
async function sendDocumentFile(chatId, filePath, caption) {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile()) return { ok: false, error: 'bukan file' };
    if (st.size > TG_MAX_UPLOAD) return { ok: false, error: `file ${(st.size / 1048576).toFixed(1)}MB > 50MB` };
    const buf = fs.readFileSync(filePath);
    const fd = new FormData();
    fd.append('chat_id', String(chatId));
    if (caption) fd.append('caption', String(caption).slice(0, 1024));
    fd.append('document', new Blob([buf]), path.basename(filePath));
    const res = await fetch(`${API}/sendDocument`, { method: 'POST', body: fd });
    const data = await res.json().catch(() => ({}));
    if (!data.ok) log('ERROR', 'sendDocument gagal: ' + JSON.stringify(data).slice(0, 300));
    return data;
  } catch (e) {
    log('ERROR', 'sendDocument error: ' + e.message);
    return { ok: false, error: e.message };
  }
}

// T2.3: unduh file dari Telegram ke folder inbox workdir
async function downloadTelegramFile(fileId, suggestedName, workDir) {
  const info = await tg('getFile', { file_id: fileId });
  if (!info.ok || !info.result?.file_path) throw new Error('getFile gagal');
  const url = `https://api.telegram.org/file/bot${TOKEN}/${info.result.file_path}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error('unduh gagal HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  const inbox = path.join(workDir, '.inbox');
  fs.mkdirSync(inbox, { recursive: true });
  const base = (suggestedName || path.basename(info.result.file_path) || 'file.bin').replace(/[^\w.\-]+/g, '_');
  const dest = path.join(inbox, `${Date.now()}-${base}`);
  fs.writeFileSync(dest, buf);
  return dest;
}

module.exports = { tg, sendText, sendFormatted, editFormatted, sendTyping, sendDocumentFile, downloadTelegramFile };
