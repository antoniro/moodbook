// Small DOM toolkit: element builder, icons, toasts and in-app dialogs (never window.confirm/alert/prompt).

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'style' && typeof value === 'object') for (const [k, v] of Object.entries(value)) el.style.setProperty(k, v);
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'value') el.value = value;
    else if (key === 'checked' || key === 'selected' || key === 'disabled') el[key] = Boolean(value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

const ICONS = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  external: '<path d="M8 16 16.5 7.5M9.5 7.5h7v7"/>',
  star: '<path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/>',
  chevronLeft: '<path d="m14.5 6-6 6 6 6"/>',
  chevronRight: '<path d="m9.5 6 6 6-6 6"/>',
  chevronDown: '<path d="m7 10 5 5 5-5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
  trash: '<path d="M4.5 7h15M10 11v6M14 11v6M6.5 7l.8 11.2A2 2 0 0 0 9.3 20h5.4a2 2 0 0 0 2-1.8L17.5 7M9.5 7V5.5a1.5 1.5 0 0 1 1.5-1.5h2a1.5 1.5 0 0 1 1.5 1.5V7"/>',
  redo: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4"/>',
  sparkle: '<path d="M12 3.5c.6 4.4 2.1 5.9 6.5 6.5-4.4.6-5.9 2.1-6.5 6.5-.6-4.4-2.1-5.9-6.5-6.5 4.4-.6 5.9-2.1 6.5-6.5zM18.5 15.5c.3 1.9.9 2.5 2.8 2.8-1.9.3-2.5.9-2.8 2.8-.3-1.9-.9-2.5-2.8-2.8 1.9-.3 2.5-.9 2.8-2.8z"/>',
  inbox: '<path d="M4 13.5 6.3 6a2 2 0 0 1 1.9-1.5h7.6A2 2 0 0 1 17.7 6l2.3 7.5V18a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18zM4 13.5h4.5l1 2h5l1-2H20"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  zoomIn: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2M11 8.5v5M8.5 11h5"/>',
  zoomOut: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2M8.5 11h5"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m5 17 4.5-4.5 3 3 2.5-2.5L19.5 17"/>',
  check: '<path d="m5.5 12.5 4 4 9-9"/>',
};

export function icon(name, cls = 'icon') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', cls);
  svg.innerHTML = ICONS[name] || '';
  return svg;
}

// ---- toasts -------------------------------------------------------------

export function toast(message, { kind = 'info', action, timeout = 3800 } = {}) {
  const host = document.getElementById('toasts');
  const el = h('div', { class: `toast toast-${kind}` },
    kind === 'success' ? icon('check', 'icon toast-icon') : null,
    h('span', { class: 'toast-text' }, message),
    action ? h('button', { class: 'toast-action', type: 'button', onclick: () => { action.run(); dismiss(); } }, action.label) : null);
  const dismiss = () => { el.classList.add('leaving'); setTimeout(() => el.remove(), 200); };
  host.append(el);
  if (timeout) setTimeout(dismiss, timeout);
  return { el, dismiss, update(text) { el.querySelector('.toast-text').textContent = text; } };
}

// ---- dialogs (native <dialog>: focus is trapped and Esc cancels) ----------

const closeDialog = (e) => e.currentTarget.closest('dialog').finish('cancel');

/**
 * Opens a modal <dialog>. Close it with `dlg.finish(value)`; `onClose(value)` runs exactly once, also when Esc
 * closes it natively. (We don't rely on the async 'close' event alone: some embedded browsers delay it.)
 */
function openDialog({ title, body, actions = [], className = '', onClose }) {
  const dlg = h('dialog', { class: `dialog ${className}`, 'aria-labelledby': 'dlg-title' },
    h('form', { method: 'dialog', class: 'dialog-form' },
      h('header', { class: 'dialog-head' },
        h('h2', { class: 'dialog-title', id: 'dlg-title' }, title),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: closeDialog }, icon('close'))),
      h('div', { class: 'dialog-body' }, body),
      actions.length ? h('footer', { class: 'dialog-actions' }, actions) : null));
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    setTimeout(() => dlg.remove(), 0);
    onClose?.(dlg.returnValue);
  };
  dlg.finish = (value = '') => { if (dlg.open) dlg.close(value); else dlg.returnValue = value; finish(); };
  dlg.addEventListener('close', finish);
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

/** Asks a yes/no question in the page. Resolves true when confirmed. */
export function confirmAction({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const dlg = openDialog({
      title,
      body: h('p', { class: 'dialog-text' }, message),
      actions: [
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: closeDialog }, 'Cancel'),
        h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'submit', value: 'ok', autofocus: true }, confirmLabel),
      ],
      onClose: (value) => resolve(value === 'ok'),
    });
    dlg.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); dlg.finish('ok'); });
  });
}

/**
 * A small form in a dialog. `fields`: [{ name, label, type: 'text'|'textarea'|'url', value, placeholder, required, hint }].
 * `onSubmit(values)` may throw to show an error and keep the dialog open. Resolves with its result, or null.
 */
export function formDialog({ title, fields, submitLabel = 'Save', extraActions = [], onSubmit }) {
  return new Promise((resolve) => {
    const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const inputs = {};
    const body = h('div', { class: 'form-grid' }, fields.map((f) => {
      const id = `f-${f.name}-${Math.random().toString(36).slice(2, 7)}`;
      const input = f.type === 'textarea'
        ? h('textarea', { id, name: f.name, rows: f.rows || 3, placeholder: f.placeholder || '', required: f.required })
        : h('input', { id, name: f.name, type: f.type || 'text', placeholder: f.placeholder || '', required: f.required, autocomplete: 'off' });
      input.value = f.value || '';
      inputs[f.name] = input;
      return h('div', { class: 'field' },
        h('label', { for: id }, f.label),
        input,
        f.hint ? h('p', { class: 'field-hint' }, f.hint) : null);
    }), error);
    const submit = h('button', { class: 'btn btn-primary', type: 'submit', value: 'ok' }, submitLabel);
    let result = null;
    const dlg = openDialog({
      title, body,
      onClose: (value) => resolve(value === 'ok' ? result : null),
      actions: [
        ...extraActions.map((a) => h('button', { class: `btn ${a.danger ? 'btn-danger-ghost' : 'btn-ghost'} push-left`, type: 'button', onclick: async () => { const r = await a.run(); if (r !== false) dlg.finish('extra'); } }, a.label)),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: closeDialog }, 'Cancel'),
        submit,
      ],
    });
    dlg.querySelector('form').addEventListener('submit', async (e) => {
      if (e.submitter?.value !== 'ok') return;
      e.preventDefault();
      const values = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value.trim()]));
      submit.disabled = true;
      try {
        result = await onSubmit(values);
        dlg.finish('ok');
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
        submit.disabled = false;
      }
    });
    const first = Object.values(inputs)[0];
    if (first) { first.focus(); first.select?.(); }
  });
}

export { openDialog };

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for pages not served from a secure origin (e.g. a Tailscale hostname over http).
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function videoPlayer(item, title) {
  const player = h('video', {
    src: item.motionUrl, poster: item.imageUrl, controls: true, loop: true, playsinline: true,
    'aria-label': title, onerror: () => toast('This browser cannot play the video. Open the original file to view it.', { kind: 'error' }),
  });
  player.muted = true;
  player.autoplay = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  return player;
}
