/**
 * pdf.js 6 calls JS built-ins that older Safari/Chrome lack (it throws a TypeError on the first PDF, which the import
 * reports as "file cannot be opened"). Its `legacy/` build ships polyfills, so it is used only when a built-in is missing.
 */
export function needsLegacyPdfjs(): boolean {
  const g = globalThis as unknown as {
    Math: { sumPrecise?: unknown };
    Promise: { try?: unknown; withResolvers?: unknown };
    Map: { prototype: { getOrInsertComputed?: unknown } };
  };
  return !(
    typeof g.Math.sumPrecise === 'function' &&
    typeof g.Promise.try === 'function' &&
    typeof g.Promise.withResolvers === 'function' &&
    typeof g.Map.prototype.getOrInsertComputed === 'function'
  );
}
