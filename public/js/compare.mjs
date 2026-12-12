// Compare: up to three references side by side, references, each column scrolling on its own.
import { h, videoPlayer, icon } from './dom.mjs';
import * as api from './api.mjs';
import { state, hooks, collectionName } from './state.mjs';
import { itemTitle, dotColor, plural } from './util.mjs';

let root = null;
let lastFocus = null;

export const isCompareOpen = () => Boolean(root);

export function renderCompareBar() {
  const bar = document.getElementById('compare-bar');
  const n = state.selected.size;
  bar.hidden = n === 0 || Boolean(root);
  if (!n) { bar.replaceChildren(); return; }
  bar.replaceChildren(
    h('span', { class: 'compare-count' }, `${plural(n, 'reference')} selected`),
    h('button', { class: 'text-btn', type: 'button', onclick: () => { state.selected.clear(); hooks.selectionChanged(); } }, 'Clear'),
    h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openCompare() }, `Compare (${n})`));
}

export async function openCompare() {
  if (root || !state.selected.size) return;
  lastFocus = document.activeElement;
  const ids = [...state.selected];
  const items = await Promise.all(ids.map((id) => state.items.find((i) => i.id === id) || api.getItem(id).catch(() => null)));
  const cols = items.filter(Boolean);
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
