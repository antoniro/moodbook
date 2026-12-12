import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeServerUrl, normalizeRecordSeconds, itemUrl, blockedReason, cropToDevice, rectFromPoints, clampClip,
  fullPageClip, screenshotScale, elementPlan, buildPayload, isRetryable, errorMessage, queueAdd, queueRemove,
  queueMarkFailed, queueDue, badgeText, MAX_CAPTURE_HEIGHT, readMedia, recordingCrop,
} from '../lib.js';

test('server address is cleaned up', () => {
  assert.equal(normalizeServerUrl(''), 'http://127.0.0.1:4610');
  assert.equal(normalizeServerUrl('127.0.0.1:4610/'), 'http://127.0.0.1:4610');
  assert.equal(normalizeServerUrl(' https://box.tail1.ts.net/ '), 'https://box.tail1.ts.net');
  assert.equal(normalizeServerUrl('ftp://x'), null);
  assert.equal(itemUrl('http://127.0.0.1:4610', '20261116-114027-2d97'), 'http://127.0.0.1:4610/#item/20261116-114027-2d97');
});

test('recording length is validated and defaults to 15 seconds', () => {
  assert.equal(normalizeRecordSeconds(''), 15);
  assert.equal(normalizeRecordSeconds(undefined), 15);
  assert.equal(normalizeRecordSeconds('3'), 3);
  assert.equal(normalizeRecordSeconds(60), 60);
  assert.equal(normalizeRecordSeconds(' 30 '), 30);
  for (const bad of ['0', '2', '61', '12.5', '-5', 'abc']) assert.equal(normalizeRecordSeconds(bad), null, bad);
});

test('pages that cannot be captured get a reason', () => {
  assert.match(blockedReason('chrome://settings', 'visible'), /Browser pages/);
  assert.match(blockedReason('brave://newtab', 'region'), /Browser pages/);
  assert.match(blockedReason('chrome-extension://abc/popup.html', 'visible'), /Browser pages/);
  assert.match(blockedReason('https://chromewebstore.google.com/detail/x', 'visible'), /Web Store/);
  assert.match(blockedReason('https://chrome.google.com/webstore/category', 'element'), /Web Store/);
  assert.match(blockedReason('https://example.com/doc.pdf', 'region'), /PDF/);
  assert.equal(blockedReason('https://example.com/doc.pdf', 'visible'), '');
  assert.equal(blockedReason('https://linear.app/pricing', 'fullpage'), '');
  assert.equal(blockedReason('https://chrome.google.com/search', 'visible'), '');
  assert.match(blockedReason(undefined, 'visible'), /off-limits/);
});

test('crop uses device pixels (devicePixelRatio 2)', () => {
  const box = cropToDevice({ x: 10.5, y: 20, width: 100, height: 50 }, { width: 800, height: 600 }, { width: 1600, height: 1200 }, 2);
  assert.deepEqual(box, { x: 21, y: 40, width: 200, height: 100 });
});

test('crop scale comes from the screenshot (zoom, fractional ratios)', () => {
  // 1.25 ratio: 1000 CSS px wide viewport, 1250 px screenshot.
  const box = cropToDevice({ x: 3, y: 3, width: 10, height: 10 }, { width: 1000, height: 800 }, { width: 1250, height: 1000 }, 1);
  assert.deepEqual(box, { x: 3, y: 3, width: 14, height: 14 }); // floor(3.75)=3, ceil(16.25)=17
});

test('crop falls back to devicePixelRatio when the viewport size is unknown', () => {
  const box = cropToDevice({ x: 1, y: 1, width: 2, height: 2 }, null, { width: 100, height: 100 }, 3);
  assert.deepEqual(box, { x: 3, y: 3, width: 6, height: 6 });
});

test('crop is clamped to the image and empty crops return null', () => {
  const img = { width: 200, height: 100 };
  assert.deepEqual(cropToDevice({ x: -10, y: 90, width: 50, height: 50 }, { width: 200, height: 100 }, img), { x: 0, y: 90, width: 40, height: 10 });
  assert.equal(cropToDevice({ x: 300, y: 0, width: 50, height: 50 }, { width: 200, height: 100 }, img), null);
});

test('drag rectangle works in any direction', () => {
  assert.deepEqual(rectFromPoints({ x: 50, y: 80 }, { x: 10, y: 20 }), { x: 10, y: 20, width: 40, height: 60 });
});

test('clip is clamped to the document and capped in height', () => {
  assert.deepEqual(clampClip({ x: -5, y: 100, width: 2000, height: 300 }, { width: 1200, height: 5000 }), { clip: { x: 0, y: 100, width: 1200, height: 300 }, truncated: false });
  const tall = clampClip({ x: 0, y: 0, width: 1200, height: 40000 }, { width: 1200, height: 40000 });
  assert.equal(tall.clip.height, MAX_CAPTURE_HEIGHT);
  assert.equal(tall.truncated, true);
  assert.equal(clampClip({ x: 0, y: 6000, width: 10, height: 10 }, { width: 100, height: 5000 }), null);
});

test('full-page clip prefers cssContentSize', () => {
  const r = fullPageClip({ cssContentSize: { x: 0, y: 0, width: 1280.4, height: 9000 }, contentSize: { width: 2560, height: 18000 } });
  assert.deepEqual(r, { clip: { x: 0, y: 0, width: 1281, height: 9000 }, truncated: false });
  assert.equal(fullPageClip({ contentSize: { width: 1000, height: 20000 } }).truncated, true);
});

test('screenshot scale keeps the image under the device pixel limit', () => {
  assert.equal(screenshotScale({ width: 1280, height: 8000 }, 1), 1);
  assert.equal(screenshotScale({ width: 1280, height: 16000 }, 2), 0.5);
  assert.equal(screenshotScale({ width: 1280, height: 10000 }, 2), 0.8);
});

test('element plan: crop when on screen, full-page clip when too tall', () => {
  const vp = { width: 1200, height: 800 }; const doc = { width: 1200, height: 5000 };
  assert.deepEqual(elementPlan({ x: 10, y: 20, width: 300, height: 200 }, vp, { x: 0, y: 400 }, doc),
    { method: 'crop', rect: { x: 10, y: 20, width: 300, height: 200 } });
  const tall = elementPlan({ x: 0, y: -100, width: 1200, height: 2000 }, vp, { x: 0, y: 400 }, doc);
  assert.deepEqual(tall, { method: 'fullpage', clip: { x: 0, y: 300, width: 1200, height: 2000 }, truncated: false });
  // Fits but partly off screen (should normally be scrolled into view first): use the clip so nothing is cut.
  assert.equal(elementPlan({ x: 0, y: 700, width: 100, height: 200 }, vp, { x: 0, y: 0 }, doc).method, 'fullpage');
  assert.equal(elementPlan({ x: 0, y: 0, width: 0, height: 0 }, vp, { x: 0, y: 6000 }, doc), null);
});

test('payload leaves out the Inbox and empty notes', () => {
  assert.deepEqual(buildPayload({ image: 'data:x', sourceUrl: 'https://a', pageTitle: 'A', captureType: 'visible', collection: '', note: '  ' }),
    { image: 'data:x', sourceUrl: 'https://a', pageTitle: 'A', captureType: 'visible' });
  assert.deepEqual(buildPayload({ image: 'd', captureType: 'region', collection: 'dither-mono', note: ' nice ' }),
    { image: 'd', sourceUrl: '', pageTitle: '', captureType: 'region', collection: 'dither-mono', note: 'nice' });
});

test('which failures are worth retrying', () => {
  for (const s of [0, undefined, 403, 401, 429, 500, 503]) assert.equal(isRetryable(s), true, String(s));
  for (const s of [400, 404, 413]) assert.equal(isRetryable(s), false, String(s));
  assert.match(errorMessage(0, '', 'http://127.0.0.1:4610'), /Can't reach Moodbook at http:\/\/127\.0\.0\.1:4610/);
  assert.match(errorMessage(403, 'x', 's'), /token/);
  assert.equal(errorMessage(400, 'Bad image', 's'), 'Bad image');
});

test('queue: add, fail, retry order, remove', () => {
  let q = [];
  q = queueAdd(q, { id: 'b', createdAt: 2 });
  q = queueAdd(q, { id: 'a', createdAt: 1 });
  q = queueAdd(q, { id: 'a', createdAt: 1 }); // no duplicates
  assert.deepEqual(q.map((e) => e.id), ['a', 'b']);
  q = queueMarkFailed(q, 'a', { error: 'down', status: 0 }, 10);
  q = queueMarkFailed(q, 'b', { error: 'bad image', status: 400 }, 11);
  assert.equal(q[0].attempts, 1); assert.equal(q[0].stuck, false); assert.equal(q[0].lastTry, 10);
  assert.equal(q[1].stuck, true);
  assert.deepEqual(queueDue(q).map((e) => e.id), ['a']);
  assert.deepEqual(queueDue(q, { includeStuck: true }).map((e) => e.id), ['a', 'b']);
  q = queueMarkFailed(q, 'b', { error: 'down', status: 0 }); // a later network error makes it retryable again
  assert.equal(q[1].stuck, false); assert.equal(q[1].attempts, 2);
  q = queueRemove(q, 'a');
  assert.deepEqual(q.map((e) => e.id), ['b']);
  assert.deepEqual(queueRemove(undefined, 'x'), []);
});

test('badge text', () => {
  assert.equal(badgeText(0), '');
  assert.equal(badgeText(3), '3');
  assert.equal(badgeText(120), '99+');
});

test('right-click downloads keep the original bytes even without a useful MIME type', async () => {
  for (const [prefix, type] of [
    ['GIF89a', 'image/gif'],
    ['0000ftypisom', 'video/mp4'],
    ['\x1a\x45\xdf\xa3webm', 'video/webm'],
  ]) {
    const bytes = Buffer.from(prefix + 'payload', 'latin1');
    const file = await readMedia(new Response(bytes), type.startsWith('video/'));
    assert.equal(file.type, type);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
  }
});

test('video downloads reject partial files, playlists and oversized responses', async () => {
  await assert.rejects(readMedia(new Response('partial', { status: 206 }), true), /complete/);
  for (const header of ['#EXTM3U', '0000ftypqt  ', '\x1a\x45\xdf\xa3matroska']) {
    await assert.rejects(readMedia(new Response(Buffer.from(header, 'latin1')), true), /MP4 or WebM/);
  }
  await assert.rejects(readMedia(new Response('too long'), true, 4), /too large/);
  await assert.rejects(readMedia(new Response('x', { headers: { 'Content-Length': '80' } }), true, 4), /too large/);
});

test('recording maps the selection at fractional scaling and bounds the encoded dimensions', () => {
  const viewport = { width: 978, height: 1131 };
  const size = { width: 1222, height: 1414 };
  assert.deepEqual(recordingCrop({ x: 160, y: 100, width: 360, height: 240 }, viewport, size),
    { x: 199, y: 125, width: 451, height: 301, outputWidth: 450, outputHeight: 300 });
  const large = recordingCrop({ x: 0, y: 0, ...viewport }, viewport, { width: 2160, height: 3840 });
  assert.equal(large.outputHeight, 1920);
  assert.equal(large.outputWidth, 1080);
  assert.equal(recordingCrop({ x: -30, y: 0, width: 20, height: 40 }, viewport, size), null);
  assert.ok(blockedReason('file:///tmp/video.html', 'record'));
});
