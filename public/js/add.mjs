// Adding references: the "+ Add reference" dialog, Ctrl+V anywhere, and drag-and-drop anywhere.
import { h, icon, toast, openDialog } from './dom.mjs';
import * as api from './api.mjs';
import { hooks, currentTarget, collectionName } from './state.mjs';
import { mediaFiles, parseTags, plural } from './util.mjs';
import { collectionPicker } from './collections.mjs';

let dialogApi = null; // set while the add dialog is open: { addFiles(files) }

/** Saves image files as new references, one after the other, with a single progress toast. */
export async function uploadFiles(files, fields = {}) {
  const images = mediaFiles(files);
  if (!images.length) {
    toast('Choose an image, GIF, MP4 or WebM file.', { kind: 'error' });
    return [];
  }
  const where = collectionName(fields.collection || null);
  const progress = toast(images.length > 1 ? `Saving ${images.length} references…` : 'Saving…', { timeout: 0 });
  const added = [];
  const failed = [];
  for (const [i, file] of images.entries()) {
    if (images.length > 1) progress.update(`Saving ${i + 1} of ${images.length}…`);
    try {
      if (file.size > 60 * 1024 * 1024) throw new Error(`${file.name} exceeds 60 MiB.`);
      const image = await api.readAsDataUrl(file);
      added.push(await api.addItem({ captureType: 'upload', ...fields, image }));
    } catch (err) {
      failed.push(err.message);
    }
  }
  progress.dismiss();
  if (added.length) {
    const first = added[0];
    toast(added.length > 1 ? `Saved ${plural(added.length, 'reference')} to ${where}` : `Saved to ${where}`, {
      kind: 'success',
      action: added.length === 1 ? { label: 'Open', run: () => hooks.navigate(`#item/${first.id}`) } : undefined,
    });
  }
  if (failed.length) toast(failed[0], { kind: 'error', timeout: 6000 });
  await hooks.refresh();
  return added;
}

// ---- the dialog ---------------------------------------------------------

export function openAddDialog(initialFiles = []) {
  if (dialogApi) { dialogApi.addFiles(initialFiles); return; }
  const files = [];
  const target = currentTarget();
  let collection = target.slug;

  const fileInput = h('input', { type: 'file', accept: 'image/*,video/mp4,video/webm', multiple: true, class: 'visually-hidden', id: 'add-files', tabindex: '-1' });
  const previews = h('ul', { class: 'add-previews', 'aria-label': 'References to add' });
  const chooseBtn = h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => fileInput.click() }, 'Choose files');
  const zone = h('div', { class: 'add-zone' },
    icon('image', 'icon add-zone-icon'),
    h('p', { class: 'add-zone-title' }, 'Paste, drop or choose images and videos'),
    h('p', { class: 'add-zone-sub' }, 'Images, GIFs, MP4 and WebM up to 60 MiB each.'),
    chooseBtn);
  const title = h('input', { type: 'text', id: 'add-title', placeholder: 'e.g. Linear – pricing page', autocomplete: 'off' });
  const tags = h('input', { type: 'text', id: 'add-tags', placeholder: 'mono, serif, editorial', autocomplete: 'off' });
  const url = h('input', { type: 'url', id: 'add-url', placeholder: 'https://…', autocomplete: 'off' });
  const note = h('textarea', { id: 'add-note', rows: 2, placeholder: 'What caught your eye?' });
  const picker = collectionPicker({ value: collection, onPick: (slug) => { collection = slug; }, label: 'Collection', className: 'select' });
  picker.id = 'add-collection';
  const submit = h('button', { class: 'btn btn-primary', type: 'submit', value: 'ok', disabled: true }, 'Add reference');

  const body = h('div', { class: 'add-body' },
    zone, previews, fileInput,
    h('div', { class: 'form-grid two' },
      h('div', { class: 'field' }, h('label', { for: 'add-title' }, 'Title'), title),
      h('div', { class: 'field' }, h('label', { for: 'add-collection' }, 'Collection'), picker),
      h('div', { class: 'field' }, h('label', { for: 'add-tags' }, 'Tags'), tags),
      h('div', { class: 'field' }, h('label', { for: 'add-url' }, 'Source link'), url),
      h('div', { class: 'field span-2' }, h('label', { for: 'add-note' }, 'Note'), note)));

  const urls = [];
  const release = () => urls.splice(0).forEach((url) => URL.revokeObjectURL(url));
  const dlg = openDialog({
    title: 'Add reference',
    className: 'dialog-wide',
    body,
    actions: [h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => dlg.finish('cancel') }, 'Cancel'), submit],
    onClose: () => { release(); dialogApi = null; },
  });

  const render = () => {
    release();
    previews.replaceChildren(...files.map((f, i) => {
      const src = URL.createObjectURL(f);
      urls.push(src);
      return h('li', { class: 'add-preview' },
        f.type.startsWith('video/') ? h('video', { src, muted: true, playsinline: true, 'aria-label': f.name }) : h('img', { src, alt: f.name || 'Pasted image' }),
        h('button', { type: 'button', class: 'add-preview-remove', 'aria-label': `Remove ${f.name || 'image'}`, onclick: () => { files.splice(i, 1); render(); } }, icon('close')));
    }));
    zone.classList.toggle('has-files', files.length > 0);
    submit.disabled = files.length === 0;
    submit.textContent = files.length > 1 ? `Add ${files.length} references` : 'Add reference';
  };
  const addFiles = (list) => {
    const imgs = mediaFiles(list);
    if (list.length && !imgs.length) toast('Choose an image, GIF, MP4 or WebM file.', { kind: 'error' });
    files.push(...imgs);
    render();
  };
  fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); zone.classList.remove('over'); addFiles(e.dataTransfer.files); });

  dlg.querySelector('form').addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'ok') return;
    e.preventDefault();
    if (!files.length) return;
    submit.disabled = true;
    const fields = { title: title.value.trim(), collection, tags: parseTags(tags.value), note: note.value.trim(), sourceUrl: url.value.trim() };
    const toSave = files.slice();
    dlg.finish('ok');
    await uploadFiles(toSave, fields);
  });
  dialogApi = { addFiles };
  addFiles(initialFiles);
  chooseBtn.focus();
}

// ---- paste and drop anywhere ---------------------------------------------

function clipboardMedia(e) {
  const items = [...(e.clipboardData?.items || [])];
  const files = items.filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean);
  return mediaFiles(files.length ? files : e.clipboardData?.files);
}

function otherDialogOpen() {
  return [...document.querySelectorAll('dialog[open]')].length > 0;
}

export function installCapture() {
  document.addEventListener('paste', (e) => {
    const files = clipboardMedia(e);
    if (!files.length) return;
    e.preventDefault();
    if (dialogApi) return dialogApi.addFiles(files);
    if (otherDialogOpen()) return;
    uploadFiles(files, { collection: currentTarget().slug });
  });

  const overlay = document.getElementById('drop-overlay');
  const sub = document.getElementById('drop-sub');
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const hide = () => { depth = 0; overlay.hidden = true; };

  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e) || dialogApi || otherDialogOpen()) return;
    e.preventDefault();
    depth++;
    sub.textContent = `to ${currentTarget().name}`;
    overlay.hidden = false;
  });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e) || overlay.hidden) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) overlay.hidden = true;
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    hide();
    if (dialogApi) return dialogApi.addFiles(e.dataTransfer.files);
    if (otherDialogOpen()) return;
    uploadFiles(e.dataTransfer.files, { collection: currentTarget().slug });
  });
}
