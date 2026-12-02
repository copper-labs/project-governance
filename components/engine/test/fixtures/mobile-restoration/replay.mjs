export function replay(store, ids) { for (const id of ids) if (!store.ids.has(id)) store.write(id); }
