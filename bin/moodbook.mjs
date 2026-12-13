#!/usr/bin/env node
// moodbook: command-line access to Moodbook, your library of design references, for you and for coding agents.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { BASE_URL, VAULT_DIR, newAi, describeSetup, writeSettings, DESCRIBE_CHOICES, ENGINES, EFFORTS } from '../src/config.mjs';
import * as store from '../src/store.mjs';

const HELP = `moodbook: your library of web design references

  moodbook serve                         Start the web app (http://127.0.0.1:4610)
  moodbook add <file> [options]          Add an image, GIF, MP4 or WebM
      --title T  --url U  --collection C  --tags a,b  --note N  --source desktop|upload
  moodbook search [words] [options]      Find references (all words must match)
      --collection C  --tag T  --limit N  --json
  moodbook show <id...> [--json]         Everything about one or more references, including image paths
  moodbook collections [--json]          Collections and how many references each holds
  moodbook prefs                         Print "My preferences" (what the owner likes, in their words)
  moodbook describe <id>|--all-missing   (Re)write AI descriptions (needs the server running)
  moodbook ai [auto|claude|codex|off] [--model M] [--effort low|medium|high|xhigh|max]
                                         Show or choose who writes AI descriptions on this computer
                                         (Claude Code or Codex; --model "" goes back to the default)
  moodbook sync                          Commit and sync with the other machine now
  moodbook path                          Print the library folder

Search tips: quote phrases ("dark mode"); results list image paths you can open directly.`;

const [, , cmd, ...rest] = process.argv;

async function api(pathname, init = {}) {
  const res = await fetch(BASE_URL + pathname, { ...init, headers: { 'content-type': 'application/json', ...(init.headers || {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Server replied ${res.status}`);
  return body;
}

async function serverUp() {
  try { const r = await fetch(BASE_URL + '/api/health', { signal: AbortSignal.timeout(800) }); return r.ok; } catch { return false; }
}

function line(item, cols) {
  const col = item.collection ? (cols.find((c) => c.slug === item.collection)?.name || item.collection) : 'Inbox';
  const tags = [...item.tags, ...(item.ai?.tags || []).filter((t) => !item.tags.includes(t))].slice(0, 8).join(', ');
  const parts = [`${item.id}  ${item.title || '(untitled)'}  [${col}]`];
  if (item.sourceUrl) parts.push(`  source: ${item.sourceUrl}`);
  if (item.note) parts.push(`  note: ${item.note}`);
  if (item.ai?.description) parts.push(`  ai: ${item.ai.description}`);
  if (tags) parts.push(`  tags: ${tags}`);
  if (item.motionFormat) parts.push(`  original: ${store.motionPath(item.id, item.motionFormat)}`);
  parts.push(`  image: ${store.imagePath(item.id)}  (${item.width}x${item.height})`);
  return parts.join('\n');
}

const forJson = (item) => ({ ...item, image: store.imagePath(item.id), original: item.motionFormat && store.motionPath(item.id, item.motionFormat) });

async function main() {
  switch (cmd) {
    case 'serve': {
      const { startServer } = await import('../src/server.mjs');
      await startServer();
      return;
    }
    case 'add': {
      const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: {
        title: { type: 'string' }, url: { type: 'string' }, collection: { type: 'string' }, tags: { type: 'string' }, note: { type: 'string' }, source: { type: 'string' },
      } });
      const file = positionals[0];
      if (!file || !fs.existsSync(file)) throw new Error('Give the path of a file to add.');
      const buf = fs.readFileSync(file);
      if (!buf.length) throw new Error('The file is empty.');
      const meta = { title: values.title || '', sourceUrl: values.url || '', collection: values.collection || null, tags: values.tags || '', note: values.note || '', captureType: values.source || 'upload' };
      let item;
      if (await serverUp()) {
        item = (await api('/api/items', { method: 'POST', body: JSON.stringify({ ...meta, image: `data:image/png;base64,${buf.toString('base64')}` }) })).item;
      } else {
        // Server is off: store it directly; the server writes the AI description next time it starts.
        store.ensureVault();
        const { storeImage } = await import('../src/images.mjs');
        const id = store.newId();
        const media = await storeImage(id, buf);
        const collection = meta.collection ? await store.resolveCollection(meta.collection, { create: true }) : null;
        item = await store.saveItem({ ...meta, id, collection, tags: store.cleanTags(meta.tags), ...media, capturedAt: new Date().toISOString(), machine: os.hostname(), ai: newAi() });
      }
      console.log(`Added ${item.id}${item.title ? ` (${item.title})` : ''}`);
      return;
    }
    case 'search':
    case 'find':
    case 'ls': {
      const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: {
        collection: { type: 'string' }, tag: { type: 'string' }, limit: { type: 'string' }, json: { type: 'boolean' },
      } });
      const cols = await store.listCollections();
      let collection = values.collection;
      if (collection && collection !== 'inbox' && collection !== 'starred') collection = await store.resolveCollection(collection) || '__none__';
      const items = await store.search({ q: positionals.join(' '), collection, tag: values.tag, limit: Number(values.limit) || undefined, sort: 'relevance' });
      if (values.json) return console.log(JSON.stringify(items.map(forJson), null, 2));
      if (!items.length) return console.log('No matching references.');
      console.log(items.map((i) => line(i, cols)).join('\n\n'));
      console.log(`\n${items.length} reference${items.length === 1 ? '' : 's'}`);
      return;
    }
    case 'show': {
      const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' } } });
      if (!positionals.length) throw new Error('Give at least one reference id.');
      const found = [];
      const missing = [];
      for (const id of positionals) {
        const item = await store.getItem(id);
        if (item) found.push(item);
        else missing.push(id);
      }
      if (values.json) {
        if (positionals.length === 1) {
          if (found.length) console.log(JSON.stringify(forJson(found[0]), null, 2));
        } else {
          console.log(JSON.stringify(found.map(forJson), null, 2));
        }
      } else if (found.length) {
        const cols = await store.listCollections();
        const blocks = found.map((item) => {
          const out = [line(item, cols)];
          for (const k of ['pageType', 'palette', 'typography', 'layout', 'mood']) if (item.ai?.[k]) out.push(`  ${k}: ${item.ai[k]}`);
          return out.join('\n');
        });
        console.log(blocks.join('\n\n'));
      }
      if (missing.length) {
        for (const id of missing) {
          console.error(`Reference ${id} not found locally. If it was saved on another machine, run \`moodbook sync\` first.`);
        }
        process.exitCode = 1;
      }
      return;
    }
    case 'collections': {
      const { values } = parseArgs({ args: rest, options: { json: { type: 'boolean' } } });
      const s = await store.stats();
      if (values.json) return console.log(JSON.stringify(s, null, 2));
      console.log(`Inbox (not sorted yet): ${s.inbox}`);
      for (const c of s.collections) console.log(`${c.name} (${c.slug}): ${c.count}${c.description ? `  ${c.description}` : ''}`);
      console.log(`\n${s.total} references in total`);
      return;
    }
    case 'prefs':
    case 'preferences':
      console.log(await store.readPreferences());
      return;
    case 'describe': {
      if (!(await serverUp())) throw new Error('Start the server first (moodbook serve).');
      const ids = rest[0] === '--all-missing'
        ? (await store.allItems()).filter((i) => i.ai?.status !== 'done').map((i) => i.id)
        : [rest[0]];
      for (const id of ids) await api(`/api/items/${id}/describe`, { method: 'POST' });
      console.log(`Queued ${ids.length} for description.`);
      return;
    }
    case 'ai': {
      const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { model: { type: 'string' }, effort: { type: 'string' } } });
      const choice = positionals[0];
      if (choice && !DESCRIBE_CHOICES.includes(choice)) throw new Error(`Choose one of: ${DESCRIBE_CHOICES.join(', ')}`);
      if (values.effort && !EFFORTS.includes(values.effort)) throw new Error(`Effort must be one of: ${EFFORTS.join(', ')}`);
      const patch = {
        // Model names belong to one agent, so switching agents goes back to the new agent's default model.
        ...(choice ? { describe: choice, describeModel: '' } : {}),
        ...(values.model !== undefined ? { describeModel: values.model.trim() } : {}),
        ...(values.effort !== undefined ? { describeEffort: values.effort } : {}),
      };
      if (Object.keys(patch).length) writeSettings(patch);
      const s = describeSetup();
      const installed = Object.entries(ENGINES).map(([k, e]) => `${e.label}: ${s.installed[k] ? 'installed' : 'not installed'}`).join(', ');
      console.log(`Choice: ${s.choice}${s.fromEnv ? ' (from MOODBOOK_DESCRIBE)' : ''}`);
      console.log(s.engine ? `Now using: ${ENGINES[s.engine].label} with ${s.model || 'its default model'}, ${s.effort} effort` : s.reason);
      console.log(installed);
      return;
    }
    case 'sync': {
      if (await serverUp()) console.log(await api('/api/sync', { method: 'POST' }));
      else { const sync = await import('../src/sync.mjs'); await sync.initSync(); console.log(await sync.syncNow()); }
      return;
    }
    case 'path':
      console.log(VAULT_DIR);
      return;
    default:
      console.log(HELP);
  }
}

main().catch((err) => { console.error(`moodbook: ${err.message}`); process.exit(1); });
