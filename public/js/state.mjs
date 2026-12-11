// Shared page state. Modules read it and call the hooks app.mjs installs (keeps imports one-way).

export const state = {
  stats: { total: 0, inbox: 0, starred: 0, collections: [], tags: [] },
  route: { view: 'start' }, // nothing shown yet
  listRoute: { view: 'all' }, // the list shown under the detail view
  items: [], // references in the current list (filtered and sorted)
  q: '',
  sort: 'newest',
  selected: new Set(), // ids picked for compare
  loaded: false,
};

export const hooks = {
  refresh: async () => {},
  navigate: (_hash) => {},
};

export function collectionBySlug(slug) {
  return state.stats.collections.find((c) => c.slug === slug) || null;
}

export function collectionName(slug) {
  if (!slug) return 'Inbox';
  return collectionBySlug(slug)?.name || 'Inbox';
}

/** Where new pastes and drops go: the open collection, else the Inbox. */
export function currentTarget() {
  const r = state.route.view === 'item' ? state.listRoute : state.route;
  if (r.view === 'collection' && collectionBySlug(r.slug)) return { slug: r.slug, name: collectionName(r.slug) };
  return { slug: null, name: 'Inbox' };
}
