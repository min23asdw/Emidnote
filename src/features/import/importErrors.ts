export type ImportFailure = 'storage' | 'memory' | 'generic';

const MEMORY_RE = /out of memory|allocation failed|array buffer allocation|invalid array length/i;

/** Maps whatever a failed import threw to a reason the page can explain in plain words. */
export function classifyImportError(error: unknown): ImportFailure {
  if (typeof error !== 'object' || error === null) return 'generic';
  const { name, message } = error as { name?: unknown; message?: unknown };
  if (name === 'QuotaExceededError') return 'storage';
  if (error instanceof RangeError || (typeof message === 'string' && MEMORY_RE.test(message))) return 'memory';
  return 'generic';
}
