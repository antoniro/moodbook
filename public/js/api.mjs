// Thin client for the Moodbook server (see docs/API.md).

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Can’t reach the Moodbook server. Is it still running?');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `The server replied ${res.status}.`);
  return data;
}

export const getStats = () => api('/api/stats');

export function listItems({ q = '', collection = '', sort = 'newest' } = {}) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (collection) params.set('collection', collection);
  if (sort && sort !== 'newest') params.set('sort', sort);
  const qs = params.toString();
  return api(`/api/items${qs ? `?${qs}` : ''}`).then((d) => d.items);
}

export const getItem = (id) => api(`/api/items/${encodeURIComponent(id)}`).then((d) => d.item);
export const addItem = (fields) => api('/api/items', { method: 'POST', body: fields }).then((d) => d.item);
export const updateItem = (id, patch) => api(`/api/items/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }).then((d) => d.item);
export const deleteItem = (id) => api(`/api/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const redescribe = (id) => api(`/api/items/${encodeURIComponent(id)}/describe`, { method: 'POST' });

export const createCollection = (fields) => api('/api/collections', { method: 'POST', body: fields }).then((d) => d.collection);
export const updateCollection = (slug, patch) => api(`/api/collections/${encodeURIComponent(slug)}`, { method: 'PATCH', body: patch }).then((d) => d.collection);
export const deleteCollection = (slug) => api(`/api/collections/${encodeURIComponent(slug)}`, { method: 'DELETE' });

export const getSettings = () => api('/api/settings');
export const saveSettings = (patch) => api('/api/settings', { method: 'PUT', body: patch });
export const getPreferences = () => api('/api/preferences').then((d) => d.text);
export const savePreferences = (text) => api('/api/preferences', { method: 'PUT', body: { text } });

/** Reads a File as a data: URL (what POST /api/items expects). */
export function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`Couldn’t read ${file.name || 'the image'}.`));
    reader.readAsDataURL(file);
  });
}
