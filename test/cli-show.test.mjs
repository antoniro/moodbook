import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'bin', 'moodbook.mjs');

function runCli(args, dir) {
  return spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MOODBOOK_DIR: dir, MOODBOOK_PORT: '1', MOODBOOK_DESCRIBE: 'off' },
  });
}

test('moodbook show supports one or more IDs, preserves order, and reports missing IDs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moodbook-show-'));
  try {
    const itemsDir = path.join(dir, 'items');
    fs.mkdirSync(path.join(itemsDir, '20261212-100000-aaaa'), { recursive: true });
    fs.mkdirSync(path.join(itemsDir, '20261212-100001-bbbb'), { recursive: true });
    fs.writeFileSync(path.join(itemsDir, '20261212-100000-aaaa', 'item.json'), JSON.stringify({
      id: '20261212-100000-aaaa', title: 'Alpha', collection: null, tags: [], note: 'first note', width: 100, height: 100,
    }));
    fs.writeFileSync(path.join(itemsDir, '20261212-100001-bbbb', 'item.json'), JSON.stringify({
      id: '20261212-100001-bbbb', title: 'Beta', collection: null, tags: [], note: '', width: 200, height: 200,
    }));

    // Single ID --json stays a plain object for backwards compatibility.
    const single = runCli(['show', '20261212-100000-aaaa', '--json'], dir);
    assert.equal(single.status, 0);
    assert.equal(JSON.parse(single.stdout).id, '20261212-100000-aaaa');

    // Multi ID --json returns an array in the exact requested order.
    const multi = runCli(['show', '20261212-100001-bbbb', '20261212-100000-aaaa', '--json'], dir);
    assert.equal(multi.status, 0);
    assert.deepEqual(JSON.parse(multi.stdout).map((i) => i.id), ['20261212-100001-bbbb', '20261212-100000-aaaa']);

    // Mixed found and missing prints found items, warns about missing with sync hint, and exits 1.
    const mixed = runCli(['show', '20261212-100000-aaaa', '20261212-999999-ffff'], dir);
    assert.equal(mixed.status, 1);
    assert.match(mixed.stdout, /20261212-100000-aaaa\s+Alpha/);
    assert.match(mixed.stderr, /20261212-999999-ffff.*moodbook sync/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
