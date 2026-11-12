import { useEffect, useRef, useState } from 'react';
import { TaxInputError } from './taxStore';

export type AutoSaveStatus = 'idle' | 'pending' | 'saved' | 'error';

export interface AutoSaveState {
  status: AutoSaveStatus;
  /** When the last save finished, for "saved 14:05". */
  savedAt: Date | null;
  /** Field paths the store rejected on the last attempt. */
  errors: ReadonlySet<string>;
}

interface Options {
  /** Wait after the last keystroke before saving. */
  delay?: number;
  /** False while the value is known to be invalid (shown at the field already): nothing is saved. */
  enabled?: boolean;
}

const NO_ERRORS: ReadonlySet<string> = new Set();

/**
 * Saves a form's value by itself a moment after the user stops typing (user feedback: a "บันทึก" button that only
 * printed "saved" and left the values in place made it unclear whether anything had been stored). Nothing is saved
 * on mount; a change still waiting when the form unmounts (a step folded, the page left) is saved right away.
 */
export function useAutoSave<T>(
  value: T,
  save: (v: T) => Promise<unknown>,
  { delay = 600, enabled = true }: Options = {},
) {
  const [state, setState] = useState<AutoSaveState>({ status: 'idle', savedAt: null, errors: NO_ERRORS });
  const key = JSON.stringify(value);
  const lastSaved = useRef(key);
  const latest = useRef({ value, key, save, enabled });
  latest.current = { value, key, save, enabled };

  const run = useRef(async () => {
    const { value: v, key: k, save: s } = latest.current;
    try {
      await s(v);
      lastSaved.current = k;
      // A newer edit typed during the save keeps the status at "pending" until its own save.
      if (latest.current.key === k) setState({ status: 'saved', savedAt: new Date(), errors: NO_ERRORS });
    } catch (e) {
      if (!(e instanceof TaxInputError)) throw e;
      setState((x) => ({ ...x, status: 'error', errors: new Set(e.fields) }));
    }
  });

  useEffect(() => {
    if (key === lastSaved.current) return;
    if (!enabled) {
      setState((x) => ({ ...x, status: 'error' }));
      return;
    }
    setState((x) => ({ ...x, status: 'pending' }));
    const timer = setTimeout(() => void run.current(), delay);
    return () => clearTimeout(timer);
  }, [key, enabled, delay]);

  // Flush on unmount so a quick edit before folding the step is not lost.
  useEffect(
    () => () => {
      const { key: k, enabled: ok } = latest.current;
      if (ok && k !== lastSaved.current) void run.current();
    },
    [],
  );

  return state;
}
