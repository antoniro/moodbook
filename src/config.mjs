import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

// Settings come from MOODBOOK_* environment variables.
const env = (name) => process.env[`MOODBOOK_${name}`];

export const VAULT_DIR = path.resolve(env('DIR') || path.join(os.homedir(), 'Moodbook'));
export const PORT = Number(env('PORT') || 4610);
export const HOST = env('HOST') || '127.0.0.1';
export const BASE_URL = `http://127.0.0.1:${PORT}`;
export const CONFIG_DIR = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'moodbook');

/** True when an executable called `name` is on the PATH. */
export function commandExists(name) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    try { fs.accessSync(path.join(dir, name), fs.constants.X_OK); return true; } catch { /* keep looking */ }
  }
  return false;
}

// AI descriptions need the Claude Code command (`claude`). Without it, or with MOODBOOK_DESCRIBE=off,
// Moodbook works the same, just without descriptions.
export const DESCRIBE_MODEL = env('DESCRIBE_MODEL') || 'claude-sonnet-5-5';
export const DESCRIBE_OFF_REASON = (env('DESCRIBE') || 'on') === 'off'
  ? 'AI descriptions are turned off (MOODBOOK_DESCRIBE=off).'
  : commandExists('claude') ? '' : 'AI descriptions are off: the `claude` command (Claude Code) is not installed.';
export const DESCRIBE_ENABLED = !DESCRIBE_OFF_REASON;
/** The `ai` field a new reference starts with. */
export const newAi = () => ({ status: DESCRIBE_ENABLED ? 'pending' : 'off' });

// Images are stored as WebP, at most this wide (tall full-page captures keep their height up to the WebP limit).
export const MAX_WIDTH = 2400;
export const MAX_HEIGHT = 16000;
export const THUMB_WIDTH = 800;
export const THUMB_MAX_HEIGHT = 1100;

/** Token the browser extension must send. Created on first use, kept outside the synced library. */
export function extensionToken() {
  const file = path.join(CONFIG_DIR, 'extension-token');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    const token = crypto.randomBytes(24).toString('base64url');
    fs.writeFileSync(file, token + '\n', { mode: 0o600 });
    return token;
  }
}
