import { useEffect, useRef, useState } from 'react';
import type { TrailItem } from './perfJobStore';
import { dwellFor } from './showcase';

export type ShowItem = TrailItem & { spark: readonly number[] };

export interface Showcase {
  queue: readonly ShowItem[];
  /** Index of the one on the chart; -1 before the first lands. */
  pos: number;
  /** Ms the one on the chart stays (its line draws over this, and its progress bar fills). */
  dwell: number;
}

const hasSpark = (i: TrailItem): i is ShowItem => (i.spark?.length ?? 0) > 1;

/**
 * The showcase's queue: series join it as the trail grows (a symbol once; one without closes never), and the one on
 * screen moves on after its dwell. With nothing behind it, it stays until the next one lands.
 */
export function useShowcase(trail: readonly TrailItem[]): Showcase {
  const seen = useRef(new Set<string>());
  const [queue, setQueue] = useState<readonly ShowItem[]>([]);
  const [shown, setShown] = useState({ pos: -1, at: 0, dwell: 0 });

  useEffect(() => {
    const fresh = trail.filter((i): i is ShowItem => hasSpark(i) && !seen.current.has(i.symbol));
    if (!fresh.length) return;
    for (const i of fresh) seen.current.add(i.symbol);
    setQueue((q) => [...q, ...fresh]);
  }, [trail]);

  useEffect(() => {
    if (shown.pos >= queue.length - 1) return;
    const advance = () => {
      const p = shown.pos + 1;
      setShown({ pos: p, at: Date.now(), dwell: dwellFor(queue.length - 1 - p) });
    };
    const id = setTimeout(advance, Math.max(0, shown.at + shown.dwell - Date.now()));
    return () => clearTimeout(id);
  }, [queue.length, shown]);

  return { queue, pos: shown.pos, dwell: shown.dwell };
}
