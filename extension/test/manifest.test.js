import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const exists = (f) => fs.existsSync(path.join(dir, f));

test('manifest is MV3 with the expected permissions', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual([...manifest.permissions].sort(),
    ['activeTab', 'alarms', 'contextMenus', 'debugger', 'offscreen', 'scripting', 'storage', 'tabCapture', 'unlimitedStorage'].sort());
  assert.deepEqual(manifest.host_permissions, ['<all_urls>']);
  assert.equal(Object.keys(manifest.commands).length <= 4, true, 'Chrome allows at most 4 suggested shortcuts');
});

test('branding: Moodbook name and token location', () => {
  assert.equal(manifest.name, 'Moodbook');
  assert.equal(manifest.description, 'Save screenshots of web designs you like to Moodbook, your local library of references.');
  const options = fs.readFileSync(path.join(dir, 'options.html'), 'utf8');
  assert.match(options, /~\/\.config\/moodbook\/extension-token/);
  const bg = fs.readFileSync(path.join(dir, 'background.js'), 'utf8');
  for (const t of ['Record area… (Moodbook)', 'Save image or GIF to Moodbook', 'Save visible area to Moodbook', 'Select area… (Moodbook)', 'Saved to Moodbook']) assert.ok(bg.includes(t), t);
  for (const f of ['manifest.json', 'options.html', 'popup.html', 'popup.js', 'background.js', 'lib.js', 'content/picker.js', 'README.md']) {
    assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /taste.?vault/i, f);
  }
});

test('every file the manifest and pages reference exists', () => {
  const files = [
    manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page,
    ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon),
  ];
  for (const page of [manifest.action.default_popup, manifest.options_ui.page]) {
    const html = fs.readFileSync(path.join(dir, page), 'utf8');
    for (const [, ref] of html.matchAll(/(?:src|href)="([^"#:]+)"/g)) files.push(ref);
  }
  const bg = fs.readFileSync(path.join(dir, manifest.background.service_worker), 'utf8');
  for (const [, ref] of bg.matchAll(/files: \['([^']+)'\]/g)) files.push(ref);
  for (const f of files) assert.ok(exists(f), `missing ${f}`);
});

test('icons are PNGs of the declared sizes', () => {
  for (const [size, f] of Object.entries(manifest.icons)) {
    const buf = fs.readFileSync(path.join(dir, f));
    assert.equal(buf.toString('ascii', 1, 4), 'PNG');
    assert.equal(buf.readUInt32BE(16), Number(size));
    assert.equal(buf.readUInt32BE(20), Number(size));
  }
});
