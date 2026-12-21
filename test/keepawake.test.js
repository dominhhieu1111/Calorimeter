import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KEEP_AWAKE_MS, startKeepAwake } from '../server/lib/keepawake.js';

const quiet = () => { const log = []; return { log, info: (m) => log.push(m), warn: (m) => log.push(m) }; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('chu kỳ 10 phút, ngắn hơn 15 phút Render cho ngủ', () => assert.equal(KEEP_AWAKE_MS, 600000));

test('không chạy ngoài Render hoặc khi KEEP_AWAKE=off', () => {
  assert.equal(startKeepAwake({ env: {}, logger: quiet() }), null);
  assert.equal(startKeepAwake({ env: { RENDER_EXTERNAL_URL: 'https://a.test', KEEP_AWAKE: 'off' }, logger: quiet() }), null);
});

test('gọi đều /api/health, lỗi mạng không làm sập và gọi tiếp', async () => {
  const urls = [];
  const logger = quiet();
  const fetchImpl = async (url) => {
    urls.push(url);
    if (urls.length === 1) throw new Error('rớt mạng');
    return new Response('{}', { status: 200 });
  };
  const stop = startKeepAwake({ env: { RENDER_EXTERNAL_URL: 'https://a.test/' }, fetchImpl, logger, everyMs: 10 });
  await wait(80);
  stop();
  const n = urls.length;
  assert.ok(n >= 2);
  assert.equal(urls[0], 'https://a.test/api/health');
  assert.ok(logger.log.some((m) => m.includes('rớt mạng')));
  assert.ok(logger.log.some((m) => m.includes('Tự gọi lại được')));
  await wait(40);
  assert.equal(urls.length, n);
});
