// Compare and share selected references: compare up to 3 side by side, or copy any selection for an agent.
import { h, videoPlayer, icon, toast, copyText, openDialog } from './dom.mjs';
import * as api from './api.mjs';
import { state, hooks, collectionName } from './state.mjs';
import { itemTitle, dotColor, plural, formatAgentReferences } from './util.mjs';

let root = null;
let lastFocus = null;

export const isCompareOpen = () => Boolean(root);

async function resolveSelectedItems(ids) {
  const items = await Promise.all(ids.map((id) => state.items.find((i) => i.id === id) || api.getItem(id).catch(() => null)));
  return items.filter(Boolean);
}

/** Copies a portable Moodbook snippet for one or more references, falling back to a selectable dialog if needed. */
export async function copyForAgent(items) {
  const text = formatAgentReferences(items, collectionName);
  if (!text) return;
  if (await copyText(text)) {
    toast(`Copied ${plural(items.length, 'reference')} for your agent`, { kind: 'success' });
    return;
  }
  const ta = h('textarea', { class: 'note-input', rows: Math.min(12, Math.max(5, text.split('\n').length + 1)), readonly: true });
  ta.value = text;
  const dlg = openDialog({
    title: 'Copy for agent',
    body: [h('p', { class: 'dialog-text' }, 'Clipboard access was blocked. Copy this text and paste it into your agent:'), ta],
    actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: () => dlg.finish('ok') }, 'Done')],
  });
  ta.focus();
  ta.select();
}

export function renderCompareBar() {
  const bar = document.getElementById('compare-bar');
  const n = state.selected.size;
  bar.hidden = n === 0 || Boolean(root);
  if (!n) { bar.replaceChildren(); return; }
  const tooManyToCompare = n > 3;
  bar.replaceChildren(
    h('span', { class: 'compare-count' }, `${plural(n, 'reference')} selected`),
    h('button', { class: 'text-btn', type: 'button', onclick: () => { state.selected.clear(); hooks.selectionChanged(); } }, 'Clear'),
    h('button', {
      class: 'btn btn-secondary', type: 'button', disabled: tooManyToCompare,
      title: tooManyToCompare ? 'Compare supports up to 3 references at a time' : undefined,
      onclick: () => openCompare(),
    }, `Compare (${n})`),
    h('button', {
      class: 'btn btn-primary', type: 'button',
      onclick: async () => {
        const items = await resolveSelectedItems([...state.selected]);
        if (!items.length) { toast('None of the selected references could be loaded.', { kind: 'error' }); return; }
        await copyForAgent(items);
      },
    }, icon('copy'), 'Copy for agent'));
}

export async function openCompare() {
  if (root || !state.selected.size || state.selected.size > 3) return;
  lastFocus = document.activeElement;
  const cols = await resolveSelectedItems([...state.selected]);
  const close = h('button', { class: 'btn btn-secondary', type: 'button', onclick: closeCompare }, icon('close'), 'Close');
  root = h('div', { class: 'compare', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Compare references' },
    h('header', { class: 'compare-head' },
      h('h2', { class: 'compare-title' }, `Comparing ${cols.length}`),
      h('p', { class: 'muted small compare-sub' }, 'Each column scrolls on its own. Esc closes.'),
      close),
    h('div', { class: 'compare-cols', style: { '--cols': String(cols.length) } }, cols.map((item) =>
      h('figure', { class: 'compare-col' },
        h('figcaption', { class: 'compare-cap' },
          h('a', { href: `#item/${item.id}`, class: 'compare-name', onclick: () => closeCompare() }, itemTitle(item)),
          h('span', { class: 'card-col' }, h('span', { class: 'dot', style: { '--dot': dotColor(item.collection) } }), collectionName(item.collection))),
        h('div', { class: 'compare-scroll', tabindex: '0', 'aria-label': `${itemTitle(item)}, reference` },
          item.motionUrl && item.motionFormat !== 'gif' ? videoPlayer(item, itemTitle(item)) :
            h('img', { src: item.motionUrl || item.imageUrl, alt: itemTitle(item), width: item.width || undefined, height: item.height || undefined }))))));
  document.body.append(root);
  document.body.classList.add('compare-open');
  renderCompareBar();
  close.focus();
}

export function closeCompare() {
  if (!root) return;
  root.remove();
  root = null;
  document.body.classList.remove('compare-open');
  renderCompareBar();
  if (lastFocus?.isConnected) lastFocus.focus();
}
