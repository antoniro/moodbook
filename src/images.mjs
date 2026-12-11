import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { MAX_WIDTH, MAX_HEIGHT, THUMB_WIDTH, THUMB_MAX_HEIGHT } from './config.mjs';
import { imagePath, thumbPath, itemDir } from './store.mjs';

const run = promisify(execFile);
const MAGICK = 'magick';

const SIGNATURES = [
  ['png', (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ['jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['webp', (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'],
  ['gif', (b) => b.toString('ascii', 0, 4) === 'GIF8'],
  ['avif', (b) => b.toString('ascii', 4, 12) === 'ftypavif'],
];

/** Returns the image type, or null if the bytes are not an image we accept. */
export function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  const hit = SIGNATURES.find(([, test]) => test(buf));
  return hit ? hit[0] : null;
}

export function decodeDataUrl(dataUrl) {
  const m = /^data:image\/[a-z0-9.+-]+;base64,(.+)$/s.exec(String(dataUrl || ''));
  return m ? Buffer.from(m[1], 'base64') : null;
}

/** Converts any accepted image to the item's image.webp + thumb.webp and returns its size. */
export async function storeImage(id, buf) {
  const type = sniff(buf);
  if (!type) throw Object.assign(new Error('That file is not a PNG, JPEG, WebP, GIF or AVIF image.'), { status: 400 });
  await fsp.mkdir(itemDir(id), { recursive: true });
  const tmp = path.join(os.tmpdir(), `moodbook-${id}-${process.pid}.${type}`);
  await fsp.writeFile(tmp, buf);
  try {
    const out = imagePath(id);
    // [0] = first frame only for GIFs. Shrink only, never enlarge.
    await run(MAGICK, [`${tmp}[0]`, '-auto-orient', '-resize', `${MAX_WIDTH}x${MAX_HEIGHT}>`, '-quality', '90', '-define', 'webp:method=5', out]);
    await makeThumb(id);
    return await dimensions(out);
  } finally {
    fs.rm(tmp, { force: true }, () => {});
  }
}

/** Thumbnails keep the top of tall pages (where the hero is), cropped to a sensible height. */
export async function makeThumb(id) {
  await run(MAGICK, [imagePath(id), '-resize', `${THUMB_WIDTH}x>`, '-gravity', 'North', '-crop', `${THUMB_WIDTH}x${THUMB_MAX_HEIGHT}+0+0`, '+repage', '-quality', '82', thumbPath(id)]);
}

export async function ensureThumb(id) {
  if (fs.existsSync(thumbPath(id))) return thumbPath(id);
  if (!fs.existsSync(imagePath(id))) return null;
  await makeThumb(id);
  return thumbPath(id);
}

export async function dimensions(file) {
  const { stdout } = await run(MAGICK, ['identify', '-format', '%w %h', file]);
  const [width, height] = stdout.trim().split(/\s+/).map(Number);
  return { width, height };
}
