// Moodbook page: routing, sidebar, the reference grid, preferences, keyboard and live updates.
import { h, icon, toast } from './dom.mjs';
import * as api from './api.mjs';
import { state, hooks, collectionBySlug, collectionName } from './state.mjs';
import { parseRoute, routeHash, isListView, collectionParam, dotColor, itemTitle, hostOf, isWebUrl, plural, toggleSelection, debounce } from './util.mjs';
import { openAddDialog, installCapture } from './add.mjs';
import { newCollectionDialog, editCollectionDialog, collectionPicker } from './collections.mjs';
import { openDetail, closeDetail, refreshDetail, stepDetail, isDetailOpen, detailId } from './detail.mjs';
import { renderCompareBar, isCompareOpen, closeCompare } from './compare.mjs';

const $ = (id) => document.getElementById(id);
const main = $('main');
const sidebar = $('sidebar');

const SORTS = [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['title', 'Title A–Z'], ['relevance', 'Best match']];
const DEFAULT_LINES = {
  all: 'Everything that made you stop scrolling.',
  inbox: 'New captures land here. Sort them when you have a minute.',
  starred: 'The ones you keep coming back to.',
};

let shell = null; // refs to the list view's header and grid while it is on screen: { key, title, count, desc, grid, search, ... }
let prefs = null; // { textarea, dirty, status }
let detailFromList = false;
let listRequest = 0;

// ---- data ------------------------------------------------------------------

async function loadStats() {
  state.stats = await api.getStats();
}

async function loadItems() {
  const n = ++listRequest;
  const items = await api.listItems({ q: state.q, collection: collectionParam(state.listRoute), sort: state.sort });
  if (n !== listRequest) return false; // a newer request is on its way
  // The server sorts by the stored title; untitled references read better sorted by the name we show.
  if (state.sort === 'title') items.sort((a, b) => itemTitle(a).localeCompare(itemTitle(b), undefined, { sensitivity: 'base' }));
  state.items = items;
  state.loaded = true;
  return true;
}

let refreshTimer = null;
let refreshWaiters = [];
/** Re-reads counts and the current list (debounced, so bursts of events cost one round trip). */
function refresh() {
  return new Promise((resolve) => {
    refreshWaiters.push(resolve);
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(runRefresh, 150);
  });
}

async function runRefresh() {
  const waiters = refreshWaiters;
  refreshWaiters = [];
  try {
    await loadStats();
    if (state.listRoute.view === 'collection' && !collectionBySlug(state.listRoute.slug)) {
      if (!isDetailOpen()) { navigate('#all'); return; }
      state.listRoute = { view: 'all' };
    }
    renderSidebar();
    if (isListView(state.route.view) || state.route.view === 'item') {
      if (await loadItems()) { updateHeader(); renderGrid(); }
    }
    if (isDetailOpen()) await refreshDetail();
  } catch (err) {
    toast(err.message, { kind: 'error' });
  } finally {
    waiters.forEach((r) => r());
  }
}

// ---- routing ---------------------------------------------------------------

function navigate(hash) {
  if (location.hash === hash) onRoute();
  else location.hash = hash;
}

function replaceRoute(hash) {
  history.replaceState(null, '', hash);
  onRoute();
}

function closeDetailRoute() {
  const back = routeHash(state.listRoute);
  if (detailFromList) history.back();
  else replaceRoute(back);
}

async function onRoute() {
  const prev = state.route;
  const route = parseRoute(location.hash);
  state.route = route;
  document.body.classList.remove('nav-open');
  $('menu-btn').setAttribute('aria-expanded', 'false');

  if (prev.view === 'prefs' && route.view !== 'prefs') await savePrefsIfDirty();

  if (route.view === 'item') {
    if (isListView(prev.view)) detailFromList = true;
    else if (prev.view !== 'item') detailFromList = false;
    if (!shell) { await showList(state.listRoute); }
    closeCompare();
    await openDetail(route.id);
    const back = document.querySelector('.detail .back-btn');
    if (prev.view !== 'item' && back) back.focus();
    renderSidebar();
    return;
  }

  const returning = prev.view === 'item' ? detailId() : null;
  closeDetail();
  closeCompare();
  if (route.view === 'prefs') {
    await showPrefs();
  } else {
    const sameList = shell && shell.key === routeHash(route);
    if (!sameList) await showList(route);
    else if (returning) {
      // Back from the detail view: keep the grid where it was and return focus to that card.
      main.querySelector(`.card[data-id="${CSS.escape(returning)}"] .card-title`)?.focus({ preventScroll: false });
    }
  }
  renderSidebar();
}

async function showList(route) {
  const changed = shell?.key !== routeHash(route);
  state.listRoute = route;
  if (changed) { state.q = ''; }
  try {
    await Promise.all([state.stats.collections.length || state.loaded ? null : loadStats(), loadItems()]);
  } catch (err) {
    toast(err.message, { kind: 'error' });
  }
  if (route.view === 'collection' && !collectionBySlug(route.slug)) {
    await loadStats().catch(() => {});
    if (!collectionBySlug(route.slug)) {
      toast('That collection doesn’t exist any more.', { kind: 'error' });
      history.replaceState(null, '', '#all');
      return showList({ view: 'all' });
    }
  }
  buildShell(route);
  renderGrid();
  if (changed) window.scrollTo(0, 0);
}

// ---- sidebar ---------------------------------------------------------------

function renderSidebar() {
  const s = state.stats;
  const onPrefs = state.route.view === 'prefs';
  $('prefs-link').classList.toggle('active', onPrefs);
  if (onPrefs) $('prefs-link').setAttribute('aria-current', 'page'); else $('prefs-link').removeAttribute('aria-current');
  const active = state.route.view === 'item' ? state.listRoute : state.route;
  const isActive = (r) => r.view === active.view && (r.view !== 'collection' || r.slug === active.slug);
  const link = (route, label, count) => h('a', {
    class: `side-item${isActive(route) ? ' active' : ''}`, href: routeHash(route), 'aria-current': isActive(route) ? 'page' : null,
  }, h('span', { class: 'side-name' }, label), h('span', { class: 'side-count' }, String(count ?? '')));

  sidebar.replaceChildren(
    h('nav', { class: 'side-nav', 'aria-label': 'Library' },
      h('h2', { class: 'side-label' }, 'Library'),
      link({ view: 'inbox' }, 'Inbox', s.inbox),
      link({ view: 'all' }, 'Everything', s.total),
      link({ view: 'starred' }, 'Starred', s.starred)),
    h('nav', { class: 'side-nav', 'aria-label': 'Collections' },
      h('h2', { class: 'side-label side-label-row' }, h('span', {}, 'Collections'), h('span', { class: 'side-count' }, String(s.collections.length))),
      s.collections.map((c) => link({ view: 'collection', slug: c.slug }, c.name, c.count)),
      h('button', { class: 'side-item side-new', type: 'button', onclick: () => newCollectionDialog({ go: true }) }, icon('plus'), h('span', {}, 'New collection'))),
    h('footer', { class: 'side-foot' },
      h('p', {}, 'Paste or drop an image or video anywhere to add it.'),
      h('p', {}, `${plural(s.total, 'reference')} · ${plural(s.collections.length, 'collection')}`)));
}

// ---- list view -------------------------------------------------------------

function buildShell(route) {
  const search = h('input', { type: 'search', class: 'search-input', id: 'search', placeholder: 'Search references, styles, details…', 'aria-label': 'Search references', autocomplete: 'off', spellcheck: 'false' });
  search.value = state.q;
  const runSearch = debounce(async () => {
    state.q = search.value.trim();
    if (await loadItems().catch((err) => { toast(err.message, { kind: 'error' }); return false; })) renderGrid();
  }, 180);
  search.addEventListener('input', runSearch);
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (search.value) { search.value = ''; runSearch(); } else search.blur();
    }
  });

  const sort = h('select', { class: 'sort-select', id: 'sort', 'aria-label': 'Sort references' },
    SORTS.map(([v, label]) => h('option', { value: v, selected: state.sort === v }, label)));
  sort.addEventListener('change', async () => {
    state.sort = sort.value;
    if (await loadItems().catch(() => false)) renderGrid();
  });

  const title = h('h1', { class: 'headline' });
  const count = h('sup', { class: 'count-sup' });
  const desc = h('p', { class: 'lede' });
  const about = route.view === 'collection'
    ? h('button', { class: 'text-btn about-btn', type: 'button', onclick: () => editCollectionDialog(route.slug) }, 'About this collection', icon('external'))
    : null;
  const results = h('span', { class: 'results-count', 'aria-live': 'polite' });
  const grid = h('div', { class: 'grid' });

  main.replaceChildren(
    h('header', { class: 'page-head' },
      h('div', { class: 'title-row' }, title, count),
      about),
    desc,
    h('div', { class: 'toolbar' },
      h('div', { class: 'search' },
        icon('search', 'icon search-icon'),
        search,
        h('kbd', { class: 'kbd', 'aria-hidden': 'true' }, '/')),
      h('div', { class: 'toolbar-right' },
        h('label', { class: 'sort' }, h('span', { class: 'sort-label' }, 'Sort'), sort, icon('chevronDown', 'icon sort-chevron')),
        h('p', { class: 'compare-hint' }, results, h('span', { class: 'hint-text' }, 'Select references to compare or copy for an agent')))),
    grid);
  shell = { key: routeHash(route), route, title, count, desc, grid, search, results, cards: new Map() };
  prefs = null;
  updateHeader();
}

function updateHeader() {
  if (!shell) return;
  const r = shell.route;
  const s = state.stats;
  let name; let count; let line;
  if (r.view === 'collection') {
    const col = collectionBySlug(r.slug);
    name = col?.name || 'Collection';
    count = col?.count ?? 0;
    line = col?.description || 'No description yet. Add one in About this collection.';
  } else {
    name = { all: 'Everything', inbox: 'Inbox', starred: 'Starred' }[r.view];
    count = { all: s.total, inbox: s.inbox, starred: s.starred }[r.view];
    line = DEFAULT_LINES[r.view];
  }
  shell.title.textContent = name;
  shell.count.textContent = String(count);
  shell.count.setAttribute('aria-label', plural(count, 'reference'));
  shell.desc.textContent = line;
  shell.desc.classList.toggle('placeholder', r.view === 'collection' && !collectionBySlug(r.slug)?.description);
  document.title = `${name} · Moodbook`;
}

// Only load motion originals for visible cards. Release decoders offscreen.
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const previewsAllowed = () => !reducedMotion.matches && !document.hidden && !isDetailOpen() && !isCompareOpen();
function setPreview(el, play) {
  if (el.tagName === 'IMG') {
    const url = play ? el.dataset.motion : el.dataset.still;
    if (el.getAttribute('src') !== url) el.src = url;
  } else if (play) {
    if (!el.hasAttribute('src')) el.src = el.dataset.motion;
    el.play().catch(() => {}); // Autoplay can be disabled by the browser.
  } else if (el.hasAttribute('src')) {
    el.removeAttribute('src');
    el.load();
  }
}

const previews = new IntersectionObserver((entries) => {
  for (const entry of entries) setPreview(entry.target, entry.isIntersecting && entry.target.isConnected && previewsAllowed());
});
function observePreviews() {
  previews.disconnect();
  const allowed = previewsAllowed();
  shell?.grid.querySelectorAll('[data-motion]').forEach((el) => {
    if (allowed) previews.observe(el);
    else setPreview(el, false);
  });
}
reducedMotion.addEventListener('change', observePreviews);
document.addEventListener('visibilitychange', observePreviews);
new MutationObserver(observePreviews).observe(document.body, { attributeFilter: ['class'] });

function thumbnail(item, title) {
  if (!item.motionUrl || item.motionFormat === 'gif') {
    return h('img', { src: item.thumbUrl, alt: title, loading: 'lazy', decoding: 'async',
      dataset: item.motionUrl ? { motion: item.motionUrl, still: item.thumbUrl } : undefined });
  }
  const video = h('video', { poster: item.thumbUrl, loop: true, playsinline: true, preload: 'none',
    'aria-label': title, dataset: { motion: item.motionUrl } });
  video.muted = true;
  return video;
}

function renderGrid() {
  if (!shell) return;
  const { grid } = shell;
  const inboxMode = shell.route.view === 'inbox';
  shell.results.textContent = state.q ? `${plural(state.items.length, 'result')} · ` : '';
  if (!state.items.length) {
    previews.disconnect();
    grid.replaceChildren(emptyState());
    grid.classList.add('is-empty');
    shell.cards.clear();
    return;
  }
  grid.classList.remove('is-empty');
  // Reuse unchanged cards so images don't reload on every live update.
  const names = state.stats.collections.map((c) => c.slug + c.name).join('|');
  const next = new Map();
  const nodes = state.items.map((item) => {
    const key = `${item.updatedAt}|${inboxMode}|${names}`;
    const old = shell.cards.get(item.id);
    const el = old && old.key === key ? old.el : card(item, inboxMode);
    syncCheck(el, item.id);
    next.set(item.id, { key, el });
    return el;
  });
  shell.cards = next;
  grid.replaceChildren(...nodes);
  observePreviews();
}

function syncCheck(el, id) {
  const on = state.selected.has(id);
  el.classList.toggle('selected', on);
  const box = el.querySelector('.card-check input');
  if (box) box.checked = on;
}

function selectionChanged() {
  if (shell) for (const [id, { el }] of shell.cards) syncCheck(el, id);
  renderCompareBar();
}

function card(item, inboxMode) {
  const title = itemTitle(item);
  const href = `#item/${encodeURIComponent(item.id)}`;
  const check = h('input', { type: 'checkbox', 'aria-label': `Select ${title}` });
  check.addEventListener('change', () => {
    const { selected, ok } = toggleSelection(state.selected, item.id, 20);
    if (!ok) { check.checked = false; toast('You can select up to 20 references at a time.'); return; }
    state.selected = selected;
    selectionChanged();
  });
  const host = isWebUrl(item.sourceUrl) ? hostOf(item.sourceUrl) : '';
  return h('article', { class: 'card', dataset: { id: item.id } },
    h('div', { class: 'card-media' },
      h('a', { class: 'card-thumb', href, tabindex: '-1' },
        thumbnail(item, title),
        item.motionFormat && h('span', { class: 'card-format' }, item.motionFormat.toUpperCase())),
      h('label', { class: 'card-check', title: 'Select reference' }, check, h('span', { class: 'check-box', 'aria-hidden': 'true' }, icon('check'))),
      item.starred ? h('span', { class: 'card-star', title: 'Starred' }, icon('star')) : null,
      host ? h('a', { class: 'card-src', href: item.sourceUrl, target: '_blank', rel: 'noopener noreferrer', title: `Open ${host}`, 'aria-label': `Open ${host} in a new tab` }, h('span', {}, host), icon('external')) : null),
    h('div', { class: 'card-row' },
      h('a', { class: 'card-title', href }, title),
      h('span', { class: 'card-col' }, h('span', { class: 'dot', style: { '--dot': dotColor(item.collection) } }), h('span', { class: 'card-col-name' }, collectionName(item.collection)))),
    inboxMode ? inboxActions(item) : null);
}

function inboxActions(item) {
  const suggestion = item.ai?.status === 'done' && item.ai.suggestedCollection && collectionBySlug(item.ai.suggestedCollection);
  const move = async (slug) => {
    try {
      await api.updateItem(item.id, { collection: slug });
      toast(`Moved to ${collectionName(slug)}`, { kind: 'success' });
      refresh();
    } catch (err) { toast(err.message, { kind: 'error' }); }
  };
  return h('div', { class: 'card-sort' },
    suggestion ? h('button', { class: 'suggest-chip', type: 'button', title: 'Suggested by AI', onclick: () => move(suggestion.slug) },
      h('span', { class: 'dot', style: { '--dot': dotColor(suggestion.slug) } }), `Move to ${suggestion.name}`) : null,
    collectionPicker({ value: undefined, placeholder: 'Move to…', includeInbox: false, label: `Move ${itemTitle(item)} to a collection`, className: 'select select-sm', onPick: (slug) => move(slug) }));
}

function emptyState() {
  const r = shell.route;
  const box = (title, line, ...extra) => h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, title), h('p', { class: 'empty-line' }, line), extra);
  if (state.q) {
    return box(`Nothing matches “${state.q}”`, 'Try fewer or different words. Search looks at titles, tags, notes and AI descriptions.',
      h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => { shell.search.value = ''; shell.search.dispatchEvent(new Event('input')); shell.search.focus(); } }, 'Clear search'));
  }
  if (!state.stats.total) {
    return h('div', { class: 'empty empty-vault' },
      h('p', { class: 'empty-title' }, 'Nothing under the moodbook yet'),
      h('p', { class: 'empty-line' }, 'Add the first design you like. Any of these works:'),
      h('ul', { class: 'ways' },
        h('li', {}, h('kbd', { class: 'kbd' }, 'Ctrl'), h('kbd', { class: 'kbd' }, 'V'), h('span', {}, 'Paste a screenshot right here')),
        h('li', {}, icon('image'), h('span', {}, 'Drag images or videos onto this window')),
        h('li', {}, icon('external'), h('span', {}, 'Click the Moodbook extension on any page'))),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openAddDialog() }, icon('plus'), 'Add reference'));
  }
  if (r.view === 'inbox') return box('Inbox is clear', 'New captures wait here until you sort them into a collection.');
  if (r.view === 'starred') return box('Nothing starred yet', 'Open a reference and star the ones you keep coming back to.');
  if (r.view === 'collection') return box(`Nothing in ${collectionName(r.slug)} yet`, 'Paste or drop images or videos while this collection is open, or move references here from the Inbox.');
  return box('Nothing here yet', 'Paste or drop an image or video to add it.');
}

// ---- preferences -----------------------------------------------------------

async function showPrefs() {
  previews.disconnect();
  shell = null;
  const textarea = h('textarea', { class: 'prefs-editor', id: 'prefs-text', spellcheck: 'true', 'aria-label': 'My preferences (Markdown)' });
  const status = h('span', { class: 'field-status', 'aria-live': 'polite' });
  const saveBtn = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => savePrefs() }, 'Save preferences');
  main.replaceChildren(
    h('header', { class: 'page-head' }, h('div', { class: 'title-row' }, h('h1', { class: 'headline' }, 'My preferences'))),
    h('p', { class: 'lede' }, 'What you like and avoid, in your own words. Coding agents read this before they look at your references.'),
    h('div', { class: 'prefs' },
      textarea,
      h('div', { class: 'prefs-foot' },
        h('span', { class: 'muted small' }, 'Markdown. Ctrl+S saves.'),
        status, saveBtn)),
    aiSettingsSection());
  prefs = { textarea, status, saveBtn, dirty: false };
  document.title = 'My preferences · Moodbook';
  textarea.disabled = true;
  try {
    textarea.value = await api.getPreferences();
  } catch (err) { toast(err.message, { kind: 'error' }); }
  textarea.disabled = false;
  textarea.addEventListener('input', () => { if (prefs) { prefs.dirty = true; status.textContent = 'Unsaved changes'; } });
  textarea.focus();
  textarea.setSelectionRange(0, 0);
  window.scrollTo(0, 0);
}

/** "AI descriptions": which coding agent on this computer describes new references. Saves on change. */
function aiSettingsSection() {
  const select = h('select', { class: 'select', id: 'ai-engine', disabled: true });
  const model = h('input', { type: 'text', id: 'ai-model', autocomplete: 'off', spellcheck: 'false', disabled: true });
  const effort = h('select', { class: 'select', id: 'ai-effort', disabled: true });
  const status = h('p', { class: 'ai-settings-status muted small', 'aria-live': 'polite' });
  const section = h('section', { class: 'ai-settings', 'aria-labelledby': 'ai-settings-title' },
    h('h2', { class: 'section-title', id: 'ai-settings-title' }, 'AI descriptions'),
    h('p', { class: 'muted small ai-settings-intro' },
      'After each save, an AI writes a short description and tags so you can search by words. It uses a coding agent already on this computer, and the image or every frame of a motion reference goes to that agent’s company (Anthropic for Claude Code, OpenAI for Codex). Long clips can take multiple AI calls.'),
    h('div', { class: 'ai-settings-row' },
      h('div', { class: 'field' }, h('label', { for: 'ai-engine' }, 'Written by'), select),
      h('div', { class: 'field' }, h('label', { for: 'ai-model' }, 'Model (optional)'), model),
      h('div', { class: 'field' }, h('label', { for: 'ai-effort' }, 'Effort'), effort)),
    status);

  let current = null;
  const render = (s) => {
    current = s;
    const opt = (value, text, ok = true) => h('option', { value, disabled: !ok }, ok ? text : `${text} (not installed)`);
    select.replaceChildren(
      opt('auto', 'Automatic: Claude Code, or Codex if Claude Code is missing'),
      opt('claude', 'Claude Code', s.engines.claude.installed),
      opt('codex', 'Codex', s.engines.codex.installed),
      opt('off', 'Off'));
    select.value = s.describe;
    model.value = s.describeModel;
    const engine = s.active.engine || (s.describe in s.engines ? s.describe : null);
    model.placeholder = engine ? s.engines[engine].defaultModel : '';
    const defaultEffort = engine ? s.engines[engine].defaultEffort : 'low';
    effort.replaceChildren(
      h('option', { value: '' }, `Default (${defaultEffort})`),
      ...s.efforts.map((e) => h('option', { value: e }, e)));
    effort.value = s.describeEffort;
    select.disabled = model.disabled = effort.disabled = s.active.fromEnv;
    model.disabled ||= s.describe === 'off';
    effort.disabled ||= s.describe === 'off';
    status.textContent = s.active.fromEnv
      ? 'Set by the MOODBOOK_DESCRIBE environment variable on this computer; change it there.'
      : s.active.engine
        ? `Now using ${s.engines[s.active.engine].label} with ${s.active.model || 'its default model'}, ${s.active.effort} effort. The defaults are a low-cost model that reads images well.`
        : s.active.reason;
  };
  const save = async (patch) => {
    try { render(await api.saveSettings(patch)); toast('AI setting saved', { kind: 'success' }); }
    catch (err) { toast(err.message, { kind: 'error' }); if (current) render(current); }
  };
  // Model names belong to one agent, so switching agents goes back to the new agent's default model.
  select.addEventListener('change', () => save({ describe: select.value, describeModel: '' }));
  model.addEventListener('change', () => save({ describeModel: model.value }));
  effort.addEventListener('change', () => save({ describeEffort: effort.value }));
  api.getSettings().then(render).catch((err) => { status.textContent = err.message; });
  return section;
}

async function savePrefs() {
  if (!prefs) return;
  const p = prefs;
  p.saveBtn.disabled = true;
  try {
    await api.savePreferences(p.textarea.value);
    p.dirty = false;
    p.status.textContent = 'Saved';
    toast('Preferences saved', { kind: 'success' });
  } catch (err) {
    toast(err.message, { kind: 'error' });
  } finally {
    p.saveBtn.disabled = false;
  }
}

async function savePrefsIfDirty() {
  if (prefs?.dirty) await savePrefs();
  prefs = null;
}

async function reloadPrefsIfClean() {
  if (!prefs || prefs.dirty) return;
  try { prefs.textarea.value = await api.getPreferences(); } catch { /* keep what is shown */ }
}

// ---- keyboard --------------------------------------------------------------

function isTyping(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit'].includes(el.type);
}

function onKeydown(e) {
  if (document.querySelector('dialog[open]')) return; // dialogs handle their own keys
  const typing = isTyping(e.target);

  if (isCompareOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); closeCompare(); }
    return;
  }
  if (isDetailOpen()) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (typing) e.target.blur(); else hooks.closeDetail();
    } else if (!typing && e.target.tagName !== 'VIDEO' && !e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      stepDetail(e.key === 'ArrowLeft' ? -1 : 1);
    }
    return;
  }
  if (state.route.view === 'prefs' && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    savePrefs();
    return;
  }
  if (e.key === '/' && !typing && shell) {
    e.preventDefault();
    shell.search.focus();
    shell.search.select();
  } else if (e.key === 'Escape' && document.body.classList.contains('nav-open')) {
    toggleNav(false);
  }
}

function toggleNav(open) {
  document.body.classList.toggle('nav-open', open);
  $('menu-btn').setAttribute('aria-expanded', String(open));
}

// ---- live updates ----------------------------------------------------------

function connectEvents() {
  if (!('EventSource' in window)) return;
  const es = new EventSource('/api/events');
  let opened = false;
  const again = () => refresh();
  for (const name of ['item', 'collections', 'reload']) es.addEventListener(name, again);
  es.addEventListener('preferences', () => reloadPrefsIfClean());
  es.addEventListener('open', () => { if (opened) refresh(); opened = true; }); // catch up after a reconnect
}

// ---- start -----------------------------------------------------------------

Object.assign(hooks, {
  refresh,
  navigate,
  replaceRoute,
  closeDetail: closeDetailRoute,
  selectionChanged,
});

async function start() {
  $('add-btn').addEventListener('click', () => openAddDialog());
  $('menu-btn').addEventListener('click', () => toggleNav(!document.body.classList.contains('nav-open')));
  $('scrim').addEventListener('click', () => toggleNav(false));
  document.addEventListener('keydown', onKeydown);
  window.addEventListener('hashchange', onRoute);
  window.addEventListener('beforeunload', (e) => { if (prefs?.dirty) e.preventDefault(); });
  installCapture();
  try { await loadStats(); } catch (err) { toast(err.message, { kind: 'error', timeout: 0 }); }
  renderSidebar();
  await onRoute();
  connectEvents();
}

start();
