import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { MAX_WIDTH, MAX_HEIGHT, THUMB_WIDTH, THUMB_MAX_HEIGHT } from './config.mjs';
import { imagePath, thumbPath, itemDir, motionPath } from './store.mjs';

const run = promisify(execFile);
const MAGICK = 'magick';

const SIGNATURES = [
  ['png', (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ['jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['webp', (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'],
  ['gif', (b) => b.toString('ascii', 0, 4) === 'GIF8'],
  ['webm', (b) => b.readUInt32BE(0) === 0x1a45dfa3 && b.subarray(4, 128).includes('webm')],
  ['mp4', (b) => b.toString('latin1', 4, 8) === 'ftyp' && /^(isom|iso[2-9]|mp4[12]|avc1|M4V |dash|MSNV)$/.test(b.toString('latin1', 8, 12))],
  ['avif', (b) => b.toString('ascii', 4, 12) === 'ftypavif'],
];

/** Returns the image type, or null if the bytes are not an image we accept. */
export function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  const hit = SIGNATURES.find(([, test]) => test(buf));
  return hit ? hit[0] : null;
}

export function decodeDataUrl(dataUrl) {
  const m = /^data:(?:image|video)\/[a-z0-9.+-]+;base64,([a-zA-Z0-9+/=]+)$/.exec(String(dataUrl || ''));
  return m ? Buffer.from(m[1], 'base64') : null;
}

// Keep the existing WebP paths for thumbnails, AI descriptions and older clients.
export async function storeImage(id, buf) {
  if (buf.length > 60 * 1024 * 1024) throw Object.assign(new Error('Choose a file up to 60 MiB.'), { status: 413 });
  const type = sniff(buf);
  if (!type) throw Object.assign(new Error('Choose a PNG, JPEG, WebP, GIF, AVIF, MP4 or WebM file.'), { status: 400 });
  const video = type === 'mp4' || type === 'webm';
  const motion = video || type === 'gif';
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'moodbook-'));
  try {
    const original = path.join(tmp, `input.${type}`);
    await fsp.writeFile(original, buf);
    let frame = original;
    if (video) {
      frame = path.join(tmp, 'frame.png');
      try {
        await run('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file',
          '-f', type === 'mp4' ? 'mov' : 'matroska', '-i', original, '-map', '0:V:0',
          '-frames:v', '1', frame], { timeout: 30000 });
        await fsp.access(frame);
      } catch (err) {
        if (err.code === 'ENOENT' && err.syscall === 'spawn ffmpeg') {
          throw Object.assign(new Error('Install FFmpeg to add videos.'), { status: 503 });
        }
        throw Object.assign(new Error('Could not read a video frame. Try another MP4 or WebM file.'), { status: 400 });
      }
    }
    await fsp.mkdir(itemDir(id), { recursive: true });
    const out = imagePath(id);
    await run(MAGICK, [`${frame}[0]`, '-auto-orient', '-resize', `${MAX_WIDTH}x${MAX_HEIGHT}>`, '-quality', '90', '-define', 'webp:method=5', out]);
    await makeThumb(id);
    const size = await dimensions(out);
    if (!motion) return size;
    await fsp.copyFile(original, motionPath(id, type));
    return { ...size, motionFormat: type };
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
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
