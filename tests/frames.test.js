const test = require('node:test');
const assert = require('node:assert');
const { sniff } = require('../server/brainsuite/frames');

test('sniff knows images by their first bytes, whatever the host says', () => {
  const pad = (b) => Buffer.concat([Buffer.from(b), Buffer.alloc(16)]);
  assert.strictEqual(sniff(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
  assert.strictEqual(sniff(pad([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.strictEqual(sniff(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])), 'image/webp');
  assert.strictEqual(sniff(pad(Buffer.from('GIF89a'))), 'image/gif');
});

test('sniff turns away pages and short answers', () => {
  assert.strictEqual(sniff(Buffer.from('<html><body>Access denied</body></html>')), null);
  assert.strictEqual(sniff(Buffer.from([0xff, 0xd8])), null);
  assert.strictEqual(sniff(null), null);
});
