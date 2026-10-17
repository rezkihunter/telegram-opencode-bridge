// T3.2: unit test fungsi murni format.js (node:test, tanpa dependency)
const test = require('node:test');
const assert = require('node:assert');
const { escHtml, mdToTelegramHtml, chunkHtml, fmtCompact, shortModel, normDir } = require('../src/format');

test('escHtml escapes <> &', () => {
  assert.strictEqual(escHtml('<a> & <b>'), '&lt;a&gt; &amp; &lt;b&gt;');
});

test('md: bold', () => {
  assert.strictEqual(mdToTelegramHtml('**halo**'), '<b>halo</b>');
});

test('md: inline code', () => {
  assert.strictEqual(mdToTelegramHtml('a `x=1` b'), 'a <code>x=1</code> b');
});

test('md: code block -> pre/code', () => {
  const out = mdToTelegramHtml('```js\nlet a=1;\n```');
  assert.ok(out.includes('<pre><code>'), 'harus ada <pre><code>');
  assert.ok(out.includes('let a=1;'));
});

test('md: heading -> bold', () => {
  assert.strictEqual(mdToTelegramHtml('## Judul'), '<b>Judul</b>');
});

test('md: bullet -> bullet char', () => {
  assert.strictEqual(mdToTelegramHtml('- item'), '• item');
});

test('md: link', () => {
  assert.strictEqual(mdToTelegramHtml('[x](https://a.com)'), '<a href="https://a.com">x</a>');
});

test('md: raw html chars escaped', () => {
  assert.strictEqual(mdToTelegramHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
});

test('chunkHtml: short stays single', () => {
  assert.deepStrictEqual(chunkHtml('abc'), ['abc']);
});

test('chunkHtml: long splits and respects limit', () => {
  const html = Array.from({ length: 60 }, () => 'x'.repeat(50)).join('\n');
  const chunks = chunkHtml(html, 500);
  assert.ok(chunks.length > 1, 'harus terpecah');
  for (const c of chunks) assert.ok(c.length <= 500, `chunk ${c.length} > 500`);
});

test('chunkHtml: <pre> balanced per chunk', () => {
  const html = '<pre><code>' + Array.from({ length: 100 }, () => 'a'.repeat(20)).join('\n') + '</code></pre>';
  const chunks = chunkHtml(html, 300);
  for (const c of chunks) {
    const open = (c.match(/<pre>/g) || []).length;
    const close = (c.match(/<\/pre>/g) || []).length;
    assert.strictEqual(open, close, 'pre tidak seimbang: ' + c.slice(0, 40));
  }
});

test('fmtCompact', () => {
  assert.strictEqual(fmtCompact(999), '999');
  assert.strictEqual(fmtCompact(1500), '1.5K');
  assert.strictEqual(fmtCompact(2000000), '2.00M');
});

test('shortModel strips provider', () => {
  assert.strictEqual(shortModel('opencode/muse-spark-1.3'), 'muse-spark-1.3');
  assert.strictEqual(shortModel('solo'), 'solo');
});

test('normDir normalizes slash/backslash/case', () => {
  assert.strictEqual(normDir('C:/Users/X/'), normDir('c:\\users\\x'));
});
