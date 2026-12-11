// Creating, editing and deleting collections, plus the collection picker used across the page.
import { h, formDialog, confirmAction, toast } from './dom.mjs';
import * as api from './api.mjs';
import { state, hooks, collectionBySlug } from './state.mjs';
import { plural } from './util.mjs';

const NEW = '__new__';

/** Opens the "New collection" dialog. Resolves with the new collection, or null. */
export async function newCollectionDialog({ go = false } = {}) {
  const col = await formDialog({
    title: 'New collection',
    submitLabel: 'Create collection',
    fields: [
      { name: 'name', label: 'Name', placeholder: 'e.g. Dither Mono', required: true },
      { name: 'description', label: 'Description (optional)', type: 'textarea', rows: 2, placeholder: 'What ties these references together?' },
    ],
    onSubmit: async ({ name, description }) => {
      if (!name) throw new Error('Give the collection a name.');
      return api.createCollection({ name, description });
    },
  });
  if (!col) return null;
  toast(`Created ${col.name}`, { kind: 'success' });
  await hooks.refresh();
  if (go) hooks.navigate(`#c/${encodeURIComponent(col.slug)}`);
  return col;
}

/** "About this collection": rename, describe, or delete. */
export async function editCollectionDialog(slug) {
  const col = collectionBySlug(slug);
  if (!col) return;
  let deleted = false;
  const saved = await formDialog({
    title: 'About this collection',
    submitLabel: 'Save changes',
    fields: [
      { name: 'name', label: 'Name', value: col.name, required: true },
      { name: 'description', label: 'Description', type: 'textarea', rows: 3, value: col.description, placeholder: 'What ties these references together?', hint: 'Shown under the title. Coding agents read it too.' },
    ],
    extraActions: [{
      label: 'Delete collection',
      danger: true,
      run: async () => {
        const ok = await confirmAction({
          title: `Delete ${col.name}?`,
          message: col.count
            ? `Its ${plural(col.count, 'reference')} go back to the Inbox. Nothing else is deleted.`
            : 'It’s empty, so nothing else changes.',
          confirmLabel: 'Delete collection',
          danger: true,
        });
        if (!ok) return false;
        try {
          await api.deleteCollection(slug);
          deleted = true;
          toast(`Deleted ${col.name}`, { kind: 'success' });
          hooks.navigate(col.count ? '#inbox' : '#all');
          await hooks.refresh();
          return true;
        } catch (err) {
          toast(err.message, { kind: 'error' });
          return false;
        }
      },
    }],
    onSubmit: async ({ name, description }) => {
      if (!name) throw new Error('A collection needs a name.');
      return api.updateCollection(slug, { name, description });
    },
  });
  if (saved && !deleted) {
    toast('Collection saved', { kind: 'success' });
    await hooks.refresh();
  }
}

/**
 * A <select> of collections. `onPick(slugOrNull)` runs after a choice (including a freshly created collection).
 * `value` undefined shows the placeholder option.
 */
export function collectionPicker({ value, placeholder, includeInbox = true, onPick, label = 'Collection', className = 'select' }) {
  const select = h('select', { class: className, 'aria-label': label });
  const fill = (selected) => {
    select.replaceChildren(...[
      placeholder ? h('option', { value: '', disabled: true }, placeholder) : null,
      includeInbox ? h('option', { value: 'inbox' }, 'Inbox') : null,
      ...state.stats.collections.map((c) => h('option', { value: c.slug }, c.name)),
      h('option', { value: NEW }, 'New collection…'),
    ].filter(Boolean));
    select.value = selected === undefined ? '' : selected === null ? 'inbox' : selected;
  };
  fill(value);
  let current = value;
  select.addEventListener('change', async () => {
    let picked = select.value;
    if (picked === NEW) {
      const col = await newCollectionDialog();
      if (!col) { fill(current); return; }
      picked = col.slug;
      fill(picked);
    }
    current = picked === 'inbox' ? null : picked;
    await onPick?.(current);
  });
  select.refill = (v) => { current = v; fill(v); };
  return select;
}
