// Tests for the web page's pure helpers (public/js/util.mjs). Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseRoute, routeHash, isListView, collectionParam, dotColor, DOT_COLORS, INBOX_COLOR, itemTitle,
  hostOf, isWebUrl, plural, formatDate, captureTypeLabel, parseTags, toggleSelection, neighbours, mediaFiles,
  formatAgentReferences,
} from '../public/js/util.mjs';

test('parseRoute reads every hash the page uses', () => {
  assert.deepEqual(parseRoute(''), { view: 'all' });
  assert.deepEqual(parseRoute('#all'), { view: 'all' });
  assert.deepEqual(parseRoute('#inbox'), { view: 'inbox' });
  assert.deepEqual(parseRoute('#starred'), { view: 'starred' });
  assert.deepEqual(parseRoute('#prefs'), { view: 'prefs' });
  assert.deepEqual(parseRoute('#c/dither-mono'), { view: 'collection', slug: 'dither-mono' });
  assert.deepEqual(parseRoute('#item/20261116-114027-2d97'), { view: 'item', id: '20261116-114027-2d97' });
  assert.deepEqual(parseRoute('#nonsense'), { view: 'all' });
  assert.deepEqual(parseRoute('#c/%E0%A4%A'), { view: 'collection', slug: '%E0%A4%A' }, 'bad escapes do not throw');
});

test('routeHash is the inverse of parseRoute', () => {
  for (const hash of ['#all', '#inbox', '#starred', '#prefs', '#c/dither-mono', '#item/20261116-114027-2d97']) {
    assert.equal(routeHash(parseRoute(hash)), hash);
  }
});

test('list views and their API collection parameter', () => {
  assert.ok(isListView('collection'));
  assert.ok(!isListView('item'));
  assert.ok(!isListView('prefs'));
  assert.equal(collectionParam({ view: 'all' }), '');
  assert.equal(collectionParam({ view: 'inbox' }), 'inbox');
  assert.equal(collectionParam({ view: 'starred' }), 'starred');
  assert.equal(collectionParam({ view: 'collection', slug: 'x' }), 'x');
});

test('dotColor is stable per slug and grey for the Inbox', () => {
  assert.equal(dotColor('dither-mono'), dotColor('dither-mono'));
  assert.ok(DOT_COLORS.includes(dotColor('dither-mono')));
  assert.equal(dotColor(null), INBOX_COLOR);
  const spread = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(dotColor));
  assert.ok(spread.size > 3, 'different slugs get different colours');
});

test('dot colours stay clear of the turquoise accent and read on near-black', () => {
  const hsl = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b); const min = Math.min(r, g, b); const l = (max + min) / 2; const d = max - min;
    if (!d) return { h: 0, s: 0, l };
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, s, l };
  };
  const accent = hsl('#3ce0cf').h;
  for (const c of DOT_COLORS) {
    const { h, s, l } = hsl(c);
    const gap = Math.min(Math.abs(h - accent), 360 - Math.abs(h - accent));
    assert.ok(gap >= 35 || s < 0.25, `${c} looks too close to the accent`);
    assert.ok(l >= 0.55, `${c} is too dark for a near-black background`);
  }
});

test('itemTitle falls back from title to AI title to page title', () => {
  assert.equal(itemTitle({ title: 'Mine', ai: { title: 'AI' } }), 'Mine');
  assert.equal(itemTitle({ title: '', ai: { title: 'AI' }, pageTitle: 'Page' }), 'AI');
  assert.equal(itemTitle({ title: '', pageTitle: 'Page' }), 'Page');
  assert.equal(itemTitle({ title: '  ' }), 'Untitled');
});

test('links: host names and only web URLs are clickable', () => {
  assert.equal(hostOf('https://www.linear.app/pricing'), 'linear.app');
  assert.equal(hostOf('not a url'), '');
  assert.ok(isWebUrl('https://x.com'));
  assert.ok(!isWebUrl('javascript:alert(1)'));
  assert.ok(!isWebUrl(''));
});

test('small text helpers', () => {
  assert.equal(plural(1, 'reference'), '1 reference');
  assert.equal(plural(46, 'reference'), '46 references');
  assert.equal(formatDate('nope'), '');
  assert.match(formatDate('2026-11-16T16:40:27.000Z', 'en-CA'), /2026/);
  assert.equal(captureTypeLabel('fullpage'), 'Full page');
  assert.equal(captureTypeLabel('weird'), 'weird');
});

test('parseTags cleans like the server', () => {
  assert.deepEqual(parseTags('Mono, serif ,mono,, '), ['mono', 'serif']);
  assert.deepEqual(parseTags(['A', 'a', 'b']), ['a', 'b']);
});

test('toggleSelection keeps at most three references for compare', () => {
  let sel = new Set();
  for (const id of ['a', 'b', 'c']) ({ selected: sel } = toggleSelection(sel, id));
  const full = toggleSelection(sel, 'd');
  assert.equal(full.ok, false);
  assert.equal(full.selected.size, 3);
  const removed = toggleSelection(sel, 'b');
  assert.equal(removed.ok, true);
  assert.deepEqual([...removed.selected], ['a', 'c']);
  assert.equal(sel.size, 3, 'the original set is not changed');
});

test('neighbours finds previous and next in the browsed list', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(neighbours(items, 'b'), { index: 1, prev: items[0], next: items[2] });
  assert.deepEqual(neighbours(items, 'a').prev, null);
  assert.deepEqual(neighbours(items, 'zz'), { index: -1, prev: null, next: null });
});

test('mediaFiles keeps images, MP4 and WebM', () => {
  const files = [{ type: 'image/png' }, { type: 'text/plain' }, { type: 'image/webp' }, { type: 'video/mp4' }, { type: 'video/webm' }, { type: 'video/quicktime' }, null];
  assert.equal(mediaFiles(files).length, 4);
  assert.deepEqual(mediaFiles(undefined), []);
});

test('formatAgentReferences produces a portable, sanitized snippet', () => {
  assert.equal(formatAgentReferences([]), '');
  const single = formatAgentReferences([{
    id: '20261212-194253-35f4',
    title: 'Hand lettering',
    motionFormat: 'gif',
    collection: null,
    note: 'Line 1\n`code`   line 2',
    sourceUrl: 'https://dribbble.com/shots/1',
  }], (slug) => slug || 'Inbox');
  assert.equal(single, [
    'Moodbook reference. Check my preferences and inspect the actual file before designing:',
    '',
    '1. `20261212-194253-35f4` — Hand lettering [GIF] · Inbox',
    '   Note: Line 1 code line 2',
    '   Source: https://dribbble.com/shots/1',
    '',
    'moodbook show 20261212-194253-35f4',
  ].join('\n'));

  const multi = formatAgentReferences([
    { id: '20261212-194253-35f4', title: 'First', collection: 'motion', note: 'x'.repeat(250), sourceUrl: 'javascript:alert(1)' },
    { id: '20261212-190842-285c', ai: { title: 'Second' }, collection: null, note: '' },
  ], (slug) => (slug === 'motion' ? 'Motion' : 'Inbox'));
  assert.match(multi, /^Moodbook references \(2\)\./);
  assert.match(multi, /1\. `20261212-194253-35f4` — First · Motion\n   Note: x{199}…\n2\. `20261212-190842-285c` — Second · Inbox/);
  assert.doesNotMatch(multi, /javascript:/);
  assert.match(multi, /moodbook show 20261212-194253-35f4 20261212-190842-285c$/);
});
