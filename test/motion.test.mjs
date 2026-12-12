import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'moodbook-test-'));
process.env.MOODBOOK_DIR = dir;
process.env.MOODBOOK_DESCRIBE = 'off';
const { createServer } = await import('../src/server.mjs');
const { describeMotion } = await import('../src/motion.mjs');
const store = await import('../src/store.mjs');
store.ensureVault();
const server = createServer();
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const base = `http://127.0.0.1:${server.address().port}`;
after(async () => {
  server.close();
  await fs.rm(dir, { recursive: true, force: true });
});

for (const format of ['gif', 'mp4', 'webm']) {
  test(`${format} preserves the original, supports seeking and describes every frame`, async () => {
    const file = path.join(dir, 'clip.' + format);
    const count = format === 'mp4' ? 513 : 5;
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=80x64:rate=10', '-frames:v', String(count), file]);
    const bytes = await fs.readFile(file);
    const type = format === 'gif' ? 'image/gif' : 'video/' + format;
    const response = await fetch(base + '/api/items', {
      method: 'POST', body: JSON.stringify({ image: `data:${type};base64,${bytes.toString('base64')}` }),
    });
    assert.equal(response.status, 201);
    const { item } = await response.json();
    assert.equal(item.motionFormat, format);
    assert.deepEqual(await fs.readFile(item.path), bytes);
    await store.updateItem(item.id, { note: 'transition' });
    store.invalidate();
    assert.equal((await store.getItem(item.id)).motionFormat, format);
    const url = base + item.motionUrl;
    const part = await fetch(url, { headers: { range: 'bytes=4-11' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-type'), type);
    assert.equal(part.headers.get('content-range'), `bytes 4-11/${bytes.length}`);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), bytes.subarray(4, 12));
    assert.equal((await fetch(url, { headers: { range: 'bytes=' + bytes.length + '-' } })).status, 416);
    let seen = 0;
    let temp;
    await describeMotion(item, async (folder, files, prompt) => {
      temp = folder;
      const end = Math.min(count, seen + files.length * 64);
      assert.ok(prompt.includes(`frames ${seen + 1} through ${end} of ${count}`));
      if (seen) assert.ok(prompt.includes('opening scene'));
      else assert.ok(prompt.includes('0, 0.1, 0.2'));
      for (const name of files) assert.ok((await fs.stat(path.join(folder, name))).size > 0);
      seen = end;
      return { description: 'opening scene' };
    });
    assert.equal(seen, count);
    await assert.rejects(fs.access(temp), { code: 'ENOENT' });
    await store.deleteItem(item.id);
    assert.equal((await fetch(url)).status, 404);
  });
}
