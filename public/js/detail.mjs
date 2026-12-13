// Detail view (#item/<id>): the full image on the left, everything about the reference on the right.
import { h, videoPlayer, icon, toast, confirmAction, copyText } from './dom.mjs';
import * as api from './api.mjs';
import { state, hooks, collectionName, collectionBySlug } from './state.mjs';
import { itemTitle, hostOf, isWebUrl, formatDate, captureTypeLabel, parseTags, neighbours, dotColor } from './util.mjs';
import { collectionPicker } from './collections.mjs';
import { copyForAgent } from './compare.mjs';

let view = null; // { id, item, root, stage, img, panel, ai }

export const isDetailOpen = () => Boolean(view);
export const detailId = () => view?.id || null;

export async function openDetail(id) {
  let item = state.items.find((i) => i.id === id);
  if (!view) build();
  view.id = id;
  if (item) show(item);
  else view.panel.replaceChildren(h('p', { class: 'muted pad' }, 'Loading…'));
  try {
    const fresh = await api.getItem(id);
    if (view?.id !== id) return;
    item = fresh;
    show(item);
  } catch (err) {
    if (view?.id !== id) return;
    if (!item) {
      toast('That reference doesn’t exist any more.', { kind: 'error' });
      hooks.closeDetail();
    }
  }
}

export function closeDetail() {
  if (!view) return;
  view.root.remove();
  view = null;
  document.body.classList.remove('detail-open');
}

/** Called after live updates: re-reads the open reference without disturbing what is being typed. */
export async function refreshDetail() {
  if (!view) return;
  const id = view.id;
  try {
    const item = await api.getItem(id);
    if (view?.id === id) show(item, { soft: true });
  } catch {
    if (view?.id === id) {
      toast('This reference was deleted.', { kind: 'info' });
      hooks.closeDetail();
    }
  }
}

export function stepDetail(delta) {
  if (!view) return;
  const { prev, next } = neighbours(state.items, view.id);
  const target = delta < 0 ? prev : next;
  if (target) hooks.replaceRoute(`#item/${target.id}`);
}

// ---- layout ---------------------------------------------------------------

function build() {
  const img = h('img', { class: 'stage-img', alt: '' });
  const scroller = h('div', { class: 'stage-scroll', tabindex: '0' }, img);
  const counter = h('span', { class: 'stage-count' });
  const prevBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Previous reference', onclick: () => stepDetail(-1) }, icon('chevronLeft'));
  const nextBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Next reference', onclick: () => stepDetail(1) }, icon('chevronRight'));
  const zoomBtn = h('button', { class: 'text-btn zoom-btn', type: 'button', onclick: () => toggleZoom() }, icon('zoomIn'), h('span', {}, 'Actual size'));
  const bar = h('div', { class: 'stage-bar' },
    h('button', { class: 'text-btn back-btn', type: 'button', onclick: () => hooks.closeDetail() }, icon('chevronLeft'), h('span', {}, 'Back')),
    h('div', { class: 'stage-nav' }, prevBtn, counter, nextBtn),
    zoomBtn);
  const stage = h('div', { class: 'detail-stage' }, bar, scroller);
  const panel = h('div', { class: 'detail-panel' });
  const root = h('div', { class: 'detail', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Reference' }, stage, panel);

  img.addEventListener('click', (e) => toggleZoom(e));
  img.addEventListener('load', () => updateZoomable());
  document.body.append(root);
  document.body.classList.add('detail-open');
  view = { id: null, item: null, root, stage, scroller, img, panel, counter, prevBtn, nextBtn, zoomBtn };
}

function updateZoomable() {
  if (!view) return;
  const { img, scroller } = view;
  const zoomable = img.isConnected && img.naturalWidth > scroller.clientWidth - 48;
  view.stage.classList.toggle('zoomable', zoomable);
  view.zoomBtn.hidden = !zoomable;
}

function toggleZoom(e) {
  if (!view || !view.stage.classList.contains('zoomable')) return;
  const { img, scroller, stage } = view;
  const zoomed = !stage.classList.contains('zoomed');
  // Keep the clicked spot under the pointer.
  const rect = img.getBoundingClientRect();
  const rx = e ? (e.clientX - rect.left) / rect.width : 0.5;
  const ry = e ? (e.clientY - rect.top) / rect.height : scroller.scrollTop / Math.max(1, rect.height);
  const sr = scroller.getBoundingClientRect();
  const px = e ? e.clientX - sr.left : sr.width / 2;
  const py = e ? e.clientY - sr.top : 0;
  stage.classList.toggle('zoomed', zoomed);
  view.zoomBtn.replaceChildren(icon(zoomed ? 'zoomOut' : 'zoomIn'), h('span', {}, zoomed ? 'Fit to width' : 'Actual size'));
  const r2 = img.getBoundingClientRect();
  scroller.scrollLeft = rx * r2.width - px;
  scroller.scrollTop = ry * r2.height - py;
}

// ---- content --------------------------------------------------------------

function show(item, { soft = false } = {}) {
  if (!view) return;
  const sameItem = view.item?.id === item.id;
  view.item = item;
  view.root.setAttribute('aria-label', itemTitle(item));

  const { img } = view;
  if (!sameItem) {
    view.stage.classList.remove('zoomed', 'zoomable');
    view.zoomBtn.hidden = true;
    view.zoomBtn.replaceChildren(icon('zoomIn'), h('span', {}, 'Actual size'));
    view.scroller.scrollTo(0, 0);
    if (item.motionUrl && item.motionFormat !== 'gif') {
      img.removeAttribute('src');
      view.scroller.replaceChildren(videoPlayer(item, itemTitle(item)));
    } else {
      view.scroller.replaceChildren(img);
      img.src = item.motionUrl || item.imageUrl;
      img.width = item.width || 0;
      img.height = item.height || 0;
    }
  }
  img.alt = itemTitle(item);

  const { index, prev, next } = neighbours(state.items, item.id);
  view.counter.textContent = index >= 0 ? `${index + 1} of ${state.items.length}` : '';
  view.prevBtn.disabled = !prev;
  view.nextBtn.disabled = !next;

  const typing = soft && view.panel.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  if (typing && sameItem) {
    view.ai?.replaceWith(view.ai = aiSection(item));
    view.star?.replaceWith(view.star = starButton(item));
    return;
  }
  const scrollTop = sameItem ? view.panel.scrollTop : 0;
  view.panel.replaceChildren(...panelContent(item));
  view.panel.scrollTop = scrollTop;
}

async function save(patch, message) {
  const id = view.item.id;
  try {
    const item = await api.updateItem(id, patch);
    const i = state.items.findIndex((x) => x.id === id);
    if (i >= 0) state.items[i] = item;
    if (view?.id === id) { view.item = item; }
    if (message) toast(message, { kind: 'success' });
    hooks.refresh();
    return item;
  } catch (err) {
    toast(err.message, { kind: 'error' });
    return null;
  }
}

function starButton(item) {
  return h('button', {
    class: `star-btn${item.starred ? ' on' : ''}`, type: 'button', 'aria-pressed': String(item.starred),
    'aria-label': item.starred ? 'Unstar' : 'Star', title: item.starred ? 'Starred' : 'Star',
    onclick: async (e) => {
      const btn = e.currentTarget;
      const updated = await save({ starred: !item.starred });
      if (updated && view) btn.replaceWith(view.star = starButton(updated));
    },
  }, icon('star'));
}

function panelContent(item) {
  const title = h('textarea', { class: 'title-input', rows: 1, 'aria-label': 'Title', placeholder: itemTitle(item) === 'Untitled' ? 'Give it a title' : itemTitle(item), spellcheck: 'false' });
  title.value = item.title;
  const fit = () => { title.style.height = 'auto'; title.style.height = `${title.scrollHeight}px`; };
  requestAnimationFrame(fit);
  title.addEventListener('input', fit);
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); } });
  title.addEventListener('blur', () => {
    const value = title.value.replace(/\s+/g, ' ').trim();
    if (value !== view?.item.title) save({ title: value }, 'Title saved');
  });

  view.star = starButton(item);

  const dot = h('span', { class: 'dot', style: { '--dot': dotColor(item.collection) } });
  const picker = collectionPicker({
    value: item.collection && collectionBySlug(item.collection) ? item.collection : null,
    label: 'Collection',
    onPick: async (slug) => {
      dot.style.setProperty('--dot', dotColor(slug));
      await save({ collection: slug }, `Moved to ${collectionName(slug)}`);
    },
  });

  const noteStatus = h('span', { class: 'field-status', 'aria-live': 'polite' });
  const note = h('textarea', { class: 'note-input', id: 'detail-note', rows: 3, placeholder: 'The type, the spacing, the mood… in your own words.' });
  note.value = item.note;
  note.addEventListener('input', () => { noteStatus.textContent = ''; });
  note.addEventListener('blur', async () => {
    if (note.value === view?.item.note) return;
    noteStatus.textContent = 'Saving…';
    const ok = await save({ note: note.value });
    noteStatus.textContent = ok ? 'Saved' : '';
  });

  view.ai = aiSection(item);

  const source = item.sourceUrl
    ? h('div', { class: 'source' },
      isWebUrl(item.sourceUrl)
        ? h('a', { class: 'source-link', href: item.sourceUrl, target: '_blank', rel: 'noopener noreferrer' }, h('span', {}, hostOf(item.sourceUrl) || item.sourceUrl), icon('external'))
        : h('span', { class: 'source-link' }, item.sourceUrl),
      item.pageTitle ? h('p', { class: 'muted small' }, item.pageTitle) : null)
    : h('p', { class: 'muted small' }, 'No source link.');

  return [
    h('div', { class: 'panel-head' }, title, view.star),
    h('div', { class: 'panel-where' }, dot, picker),
    panelSection('Your tags', tagEditor(item)),
    h('section', { class: 'panel-section' },
      h('div', { class: 'section-head' }, h('label', { class: 'section-title', for: 'detail-note' }, 'What caught my eye?'), noteStatus),
      note),
    panelSection('Source', source),
    panelSection('Details', h('dl', { class: 'facts' },
      fact('Captured', formatDate(item.capturedAt)),
      fact('How', captureTypeLabel(item.captureType)),
      item.machine ? fact('Machine', item.machine) : null,
      item.width ? fact('Size', `${item.width} × ${item.height}px`) : null)),
    view.ai,
    h('div', { class: 'panel-actions' },
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => copyForAgent([view?.item || item]) }, icon('copy'), 'Copy for agent'),
      h('button', { class: 'btn btn-secondary', type: 'button', onclick: async () => {
        const current = view?.item || item;
        toast(await copyText(current.path) ? 'File path copied' : 'Couldn’t copy. The path is ' + current.path, { kind: 'success' });
      } }, icon('copy'), 'Copy file path'),
      h('a', { class: 'btn btn-secondary', href: item.motionUrl || item.imageUrl, target: '_blank', rel: 'noopener' }, icon('external'), item.motionUrl ? 'Open original' : 'Open image'),
      h('button', { class: 'btn btn-danger-ghost push-right', type: 'button', onclick: () => removeItem(item) }, icon('trash'), 'Delete')),
  ];
}

function panelSection(title, ...content) {
  return h('section', { class: 'panel-section' }, h('h3', { class: 'section-title' }, title), content);
}

function fact(label, value) {
  return [h('dt', {}, label), h('dd', {}, value)];
}

function tagEditor(item) {
  let tags = [...item.tags];
  const list = h('div', { class: 'chips' });
  const input = h('input', { class: 'chip-input', type: 'text', placeholder: 'Add a tag', 'aria-label': 'Add a tag', autocomplete: 'off', list: 'tag-suggestions' });
  const datalist = h('datalist', { id: 'tag-suggestions' }, state.stats.tags.slice(0, 50).map((t) => h('option', { value: t.name })));
  const commit = async (next) => {
    tags = next;
    render();
    await save({ tags });
  };
  const render = () => {
    list.replaceChildren(...tags.map((t) => h('span', { class: 'chip' }, t,
      h('button', { type: 'button', class: 'chip-x', 'aria-label': `Remove tag ${t}`, onclick: () => commit(tags.filter((x) => x !== t)) }, icon('close')))), input);
  };
  const addFromInput = () => {
    const add = parseTags(input.value).filter((t) => !tags.includes(t));
    input.value = '';
    if (add.length) commit([...tags, ...add]);
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addFromInput(); }
    else if (e.key === 'Backspace' && !input.value && tags.length) commit(tags.slice(0, -1));
  });
  input.addEventListener('blur', () => { if (input.value.trim()) addFromInput(); });
  render();
  return [list, datalist];
}

function aiSection(item) {
  const ai = item.ai || { status: 'pending' };
  // AI descriptions were not set up on the machine that saved it: show nothing (an empty placeholder keeps refreshes simple).
  if (ai.status === 'off') return h('section', { class: 'panel-section ai-section', hidden: true });
  const redo = h('button', { class: 'text-btn small', type: 'button', disabled: ai.status === 'running' || ai.status === 'pending', onclick: async () => {
    try { await api.redescribe(item.id); toast('Asked for a new description'); refreshDetail(); } catch (err) { toast(err.message, { kind: 'error' }); }
  } }, icon('redo'), 'Redo');

  let body;
  if (ai.status === 'done') {
    const suggested = !item.collection && ai.suggestedCollection && collectionBySlug(ai.suggestedCollection);
    body = [
      ai.description ? h('p', { class: 'ai-desc' }, ai.description) : null,
      h('dl', { class: 'facts ai-facts' },
        ai.pageType ? fact('Page type', ai.pageType) : null,
        ai.palette ? fact('Palette', ai.palette) : null,
        ai.typography ? fact('Typography', ai.typography) : null,
        ai.layout ? fact('Layout', ai.layout) : null,
        ai.mood ? fact('Mood', ai.mood) : null),
      ai.tags?.length ? h('div', { class: 'chips ai-tags', 'aria-label': 'AI tags' }, ai.tags.map((t) => h('span', { class: 'chip chip-ai' }, t))) : null,
      suggested ? h('button', { class: 'suggest-chip', type: 'button', onclick: () => save({ collection: suggested.slug }, `Moved to ${suggested.name}`) },
        h('span', { class: 'dot', style: { '--dot': dotColor(suggested.slug) } }), `Move to ${suggested.name}`) : null,
    ];
  } else if (ai.status === 'error') {
    body = h('p', { class: 'ai-status error' }, `Couldn’t describe this one. ${ai.error || ''}`.trim());
  } else {
    body = h('p', { class: 'ai-status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }),
      ai.status === 'running' ? 'Describing this reference…' : 'Waiting for a description…');
  }
  return h('section', { class: 'panel-section ai-section', 'aria-label': 'AI description' },
    h('div', { class: 'section-head' },
      h('h3', { class: 'section-title ai-title' }, icon('sparkle'), 'AI description'),
      redo),
    h('p', { class: 'ai-note' }, item.motionFormat ? 'AI reviews frames in order, without audio. Longer clips take multiple calls.' : 'Written by AI, kept apart from your own tags and notes.'),
    body);
}

async function removeItem(item) {
  const ok = await confirmAction({
    title: 'Delete this reference?',
    message: `“${itemTitle(item)}” and its files are removed from Moodbook. This can’t be undone.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!ok) return;
  try {
    await api.deleteItem(item.id);
    state.items = state.items.filter((i) => i.id !== item.id);
    state.selected.delete(item.id);
    toast('Reference deleted', { kind: 'success' });
    hooks.closeDetail();
    hooks.refresh();
  } catch (err) {
    toast(err.message, { kind: 'error' });
  }
}
