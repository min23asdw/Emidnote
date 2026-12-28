import { useMemo, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { NumberInput } from '@/components/ui/number-input';
import type { FilterValue } from './filters';

type NumFilter = Extract<FilterValue, { kind: 'num' }>;

const BINS = 28;
const STEPS = 1000;
/** The axis is a square root: trades pile up at small amounts, and a straight axis would leave the rest empty. */
const toPos = (x: number, lo: number, hi: number) => Math.sqrt(Math.min(Math.max((x - lo) / (hi - lo), 0), 1));
const fromPos = (p: number, lo: number, hi: number) => lo + p * p * (hi - lo);
const shown = (x: number, places: number) => String(Number(x.toFixed(Math.min(places, 4))));

interface RangeFilterProps {
  /** Every value of the column in the rows in scope (null / blank ones left out). */
  values: readonly number[];
  places: number;
  label: string;
  /** The field's title (and its clear button): shares the first line with the two typed bounds. */
  head: ReactNode;
  /** At the far right of the first line: the clear button while the field filters. */
  tail?: ReactNode;
  value: NumFilter;
  onChange(v: NumFilter): void;
}

/**
 * A histogram of the column with two handles, and the two bounds typed beneath (filled with the data's own range).
 * A handle at its end means "no limit" on that side, so a full-range filter is no filter.
 */
export function RangeFilter({ values, places, label, head, tail, value, onChange }: RangeFilterProps) {
  const { t } = useTranslation();
  const { lo, hi, bars } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const x of values) {
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
    const counts = new Array<number>(BINS).fill(0);
    if (hi > lo) for (const x of values) counts[Math.min(Math.floor(toPos(x, lo, hi) * BINS), BINS - 1)]!++;
    const top = Math.max(...counts, 1);
    return { lo, hi, bars: counts.map((c) => (c === 0 ? 0 : Math.max(Math.sqrt(c / top), 0.06))) };
  }, [values]);

  const parse = (s: string | undefined): number | null => {
    if (s === undefined || s === '') return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };
  const hasChart = values.length > 1 && hi > lo;
  const selLo = parse(value.min);
  const selHi = parse(value.max);
  const a = hasChart && selLo !== null ? Math.round(toPos(selLo, lo, hi) * STEPS) : 0;
  const b = hasChart && selHi !== null ? Math.round(toPos(selHi, lo, hi) * STEPS) : STEPS;

  const make = (min: string | undefined, max: string | undefined): NumFilter => ({
    kind: 'num',
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
  });
  const moveLow = (step: number) => {
    presses.current = 2; // a handle was set directly: later presses go to the nearest
    const s = Math.min(step, b);
    onChange(make(s <= 0 ? undefined : shown(fromPos(s / STEPS, lo, hi), places), value.max));
  };
  const moveHigh = (step: number) => {
    presses.current = 2; // a handle was set directly: later presses go to the nearest
    const s = Math.max(step, a);
    onChange(make(value.min, s >= STEPS ? undefined : shown(fromPos(s / STEPS, lo, hi), places)));
  };

  // Press anywhere on the chart. The first two presses set a narrow range: the first takes the handle on the side
  // pressed (left of the middle: the low one), the second takes the other, whichever side it lands on, and the pair
  // is put in order. From the third press on, the nearest handle moves to the press. Holding the press and moving
  // keeps dragging that end. The handles stay native inputs for a direct drag, the arrow keys and a screen reader.
  const chart = useRef<HTMLDivElement>(null);
  const presses = useRef(0);
  const first = useRef<'low' | 'high'>('low');
  const drag = useRef<{ fixed: number } | null>(null);
  const stepAt = (clientX: number): number => {
    const r = chart.current!.getBoundingClientRect();
    return Math.round(Math.min(Math.max((clientX - r.left - 3) / (r.width - 6), 0), 1) * STEPS);
  };
  const apply = (x: number, y: number) => {
    const lowStep = Math.min(x, y);
    const highStep = Math.max(x, y);
    onChange(
      make(
        lowStep <= 0 ? undefined : shown(fromPos(lowStep / STEPS, lo, hi), places),
        highStep >= STEPS ? undefined : shown(fromPos(highStep / STEPS, lo, hi), places),
      ),
    );
  };
  const onDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT' || e.button !== 0) return;
    const s = stepAt(e.clientX);
    if (a === 0 && b === STEPS) presses.current = 0; // nothing set: this is a first press
    let which: 'low' | 'high';
    if (presses.current === 0) {
      which = s < STEPS / 2 ? 'low' : 'high';
      first.current = which;
    } else if (presses.current === 1) which = first.current === 'low' ? 'high' : 'low';
    else which = Math.abs(s - a) < Math.abs(s - b) || (a === b && s < a) ? 'low' : 'high';
    presses.current += 1;
    drag.current = { fixed: which === 'low' ? b : a };
    e.currentTarget.setPointerCapture(e.pointerId);
    apply(drag.current.fixed, s);
  };
  const onMove = (e: ReactPointerEvent) => drag.current && apply(drag.current.fixed, stepAt(e.clientX));
  const onUp = () => {
    drag.current = null;
  };

  const bound = (x: number) => (Number.isFinite(x) ? shown(x, places) : '');
  const inField =
    'h-6 w-[45%] min-w-0 border-0 border-b border-border bg-transparent px-0 text-xs tabular-nums outline-none focus:border-primary';
  const pct = (s: number) => `${(s / STEPS) * 100}%`;

  return (
    <div>
      <div className="mb-1.5 flex min-h-6 items-center justify-between gap-2">
        <div className="min-w-0 flex-1">{head}</div>
        {tail}
      </div>
      {hasChart && (
        <div
          ref={chart}
          className="cursor-pointer touch-pan-y px-[3px]"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          data-testid="range-chart"
        >
          <div className="flex h-5 items-end gap-px" aria-hidden>
            {bars.map((h, i) => {
              const mid = (i + 0.5) / BINS;
              const inside = mid * STEPS >= a && mid * STEPS <= b;
              return (
                <span
                  key={i}
                  className={inside ? 'flex-1 rounded-t-[1px] bg-primary/60' : 'flex-1 rounded-t-[1px] bg-border'}
                  style={{ height: `${Math.max(h * 100, h ? 8 : 0)}%` }}
                />
              );
            })}
          </div>
          <div className="relative mt-1 h-4">
            <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border" aria-hidden />
            <div
              className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-primary"
              style={{ left: pct(a), right: `calc(100% - ${pct(b)})` }}
              aria-hidden
            />
            {/* Thumb centres run from the first to the last pixel of the rail, so the inputs overhang by a thumb radius. */}
            <input
              type="range"
              className="dual-range"
              min={0}
              max={STEPS}
              step={1}
              value={a}
              aria-label={`${label} ${t('tx.filter.min')}`}
              onChange={(e) => moveLow(Number(e.target.value))}
            />
            <input
              type="range"
              className="dual-range"
              min={0}
              max={STEPS}
              step={1}
              value={b}
              aria-label={`${label} ${t('tx.filter.max')}`}
              onChange={(e) => moveHigh(Number(e.target.value))}
            />
          </div>
        </div>
      )}
      {/* The two bounds under the ends of the rail, as in a price filter. */}
      <div className="mt-1 flex items-end justify-between gap-3">
        <NumberInput
          className={inField}
          aria-label={`${label} ${t('tx.filter.min')}`}
          placeholder={bound(lo)}
          value={value.min ?? (hasChart ? bound(lo) : '')}
          onValueChange={(raw) => onChange(make(raw, value.max))}
        />
        <NumberInput
          className={`${inField} text-right`}
          aria-label={`${label} ${t('tx.filter.max')}`}
          placeholder={bound(hi)}
          value={value.max ?? (hasChart ? bound(hi) : '')}
          onValueChange={(raw) => onChange(make(value.min, raw))}
        />
      </div>
    </div>
  );
}
