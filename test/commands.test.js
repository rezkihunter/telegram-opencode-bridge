// T3.2: unit test parser argumen perintah (node:test)
const test = require('node:test');
const assert = require('node:assert');
const { parseTimeoutArg } = require('../src/commands');

const opts = { min: 1, max: 120 };

test('timeout: kosong -> status', () => {
  assert.strictEqual(parseTimeoutArg('', opts).action, 'status');
  assert.strictEqual(parseTimeoutArg(null, opts).action, 'status');
  assert.strictEqual(parseTimeoutArg('status', opts).action, 'status');
});

test('timeout: enable varian', () => {
  for (const v of ['enable', 'on', 'true', 'ON', 'Enable']) {
    assert.strictEqual(parseTimeoutArg(v, opts).action, 'enable', v);
  }
});

test('timeout: disable varian', () => {
  for (const v of ['disable', 'off', 'false', 'OFF']) {
    assert.strictEqual(parseTimeoutArg(v, opts).action, 'disable', v);
  }
});

test('timeout: set angka', () => {
  assert.deepStrictEqual(parseTimeoutArg('5', opts), { action: 'set', value: 5 });
  assert.deepStrictEqual(parseTimeoutArg('10min', opts), { action: 'set', value: 10 });
  assert.deepStrictEqual(parseTimeoutArg('15 menit', opts), { action: 'set', value: 15 });
});

test('timeout: invalid di luar rentang', () => {
  assert.strictEqual(parseTimeoutArg('0', opts).action, 'invalid');
  assert.strictEqual(parseTimeoutArg('999', opts).action, 'invalid');
});

test('timeout: unknown', () => {
  const r = parseTimeoutArg('abc', opts);
  assert.strictEqual(r.action, 'unknown');
  assert.strictEqual(r.raw, 'abc');
});
