/**
 * Prepends a newly created media library item ahead of any existing entries
 * while deduplicating matching item IDs.
 */
export function upsertCreatedMediaItem<T extends { id: string }>(
  items: readonly T[],
  item: T
): T[] {
  return [item, ...items.filter(existing => existing.id !== item.id)];
}

/**
 * Replaces an existing media library item in place by matching ID, or prepends
 * the item if it is not yet present in the list.
 */
export function upsertReplacedMediaItem<T extends { id: string }>(
  items: readonly T[],
  item: T
): T[] {
  const idx = items.findIndex(existing => existing.id === item.id);
  if (idx >= 0) {
    const next = [...items];
    next[idx] = item;
    return next;
  }
  return [item, ...items];
}

/**
 * Returns a shallow copy of media library items excluding the matching ID.
 */
export function removeMediaItemById<T extends { id: string }>(
  items: readonly T[],
  id: string
): T[] {
  return items.filter(existing => existing.id !== id);
}
