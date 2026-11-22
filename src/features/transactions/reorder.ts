/** A copy of `list` with the item at `from` moved to `to`; out-of-range indexes give an unchanged copy. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return [...list];
  const rest = list.filter((_, i) => i !== from);
  return [...rest.slice(0, to), list[from]!, ...rest.slice(to)];
}

/**
 * Where a dragged row lands: the number of other rows whose midpoint is above the pointer.
 * `mids` are the row midpoints (in the same coordinates as `y`) taken when the drag started.
 */
export function dropIndex(mids: readonly number[], from: number, y: number): number {
  return mids.reduce((n, mid, i) => (i !== from && mid < y ? n + 1 : n), 0);
}
