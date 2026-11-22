import { useId, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import './tileSkeleton.css';

/** The rough shape of the chart a tile will hold. */
export type SkeletonShape = 'stats' | 'bars' | 'line' | 'heatmap' | 'scatter';

interface TileSkeletonProps {
  title: string;
  shape: SkeletonShape;
}

/**
 * An analytics tile while prices are still arriving: the real title over a placeholder in the chart's shape, in the
 * same card as the charts so the grid doesn't jump when they land (user feedback: three lines of "waiting" text
 * looked broken).
 */
export function TileSkeleton({ title, shape }: TileSkeletonProps) {
  const { t } = useTranslation();
  // SVG url(#…) references want a plain id: React's has ':' or '«»' in it.
  const id = `ts${useId().replace(/[^\w-]/g, '')}`;
  return (
    <section className="ts-card min-w-0 p-5" aria-busy="true" aria-label={title} data-testid="exp-tile-wait">
      <header className="mb-4 flex items-center justify-between gap-2">
        <h2 className="min-w-0 text-[15px] font-semibold tracking-tight text-muted-foreground">{title}</h2>
        <span className="inline-flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          <Spinner />
          {t('exp.preview.tile')}
        </span>
      </header>
      <div aria-hidden>{shapes(shape, id)}</div>
    </section>
  );
}

/** The iOS activity indicator. */
function Spinner() {
  return (
    <span className="ts-spinner" aria-hidden>
      {Array.from({ length: 8 }, (_, i) => (
        <span key={i} style={{ rotate: `${i * 45}deg`, animationDelay: `${(i - 8) * 0.1}s` }} />
      ))}
    </span>
  );
}

/** Fixed pseudo-random points around a rising line (a small LCG, so every render looks the same). */
const SCATTER: readonly (readonly [number, number])[] = (() => {
  let seed = 7;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  return Array.from({ length: 34 }, () => {
    const x = 12 + next() * 276;
    return [x, Math.min(112, Math.max(8, 96 - x * 0.24 + (next() - 0.5) * 34))] as const;
  });
})();

const BAR_HEIGHTS = [38, 62, 48, 80, 56, 70, 44, 88, 60, 74, 52, 66];
const LINE = 'M0 92 C 30 88, 45 70, 70 74 S 110 52, 135 58 S 175 36, 200 44 S 245 22, 270 28 S 290 18, 300 16';
const GRID_YS = [30, 60, 90];

const grid = GRID_YS.map((y) => (
  <line key={y} className="ts-grid" x1="0" x2="300" y1={y} y2={y} strokeWidth="1" vectorEffect="non-scaling-stroke" />
));

function shapes(shape: SkeletonShape, id: string): ReactElement {
  switch (shape) {
    case 'stats':
      return (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="ts-fill-2 space-y-3 rounded-[18px] p-4">
              <div className="ts-fill h-3 w-1/2 rounded-full" />
              <div className="ts-fill h-7 w-3/4 rounded-full" />
              <div className="space-y-2 pt-1">
                <div className="ts-fill h-2.5 w-full rounded-full" />
                <div className="ts-fill h-2.5 w-5/6 rounded-full" />
                <div className="ts-fill h-2.5 w-2/3 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      );
    case 'bars':
      return (
        <div className="flex h-60 items-end gap-2.5 px-1 pb-1">
          {BAR_HEIGHTS.map((h, i) => (
            <div key={i} className="ts-fill flex-1 rounded-t-[10px] rounded-b-[4px]" style={{ height: `${h}%` }} />
          ))}
        </div>
      );
    case 'line':
      return (
        <svg className="h-60 w-full" viewBox="0 0 300 120" preserveAspectRatio="none">
          <defs>
            <linearGradient id={`${id}-area`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" className="ts-area-top" />
              <stop offset="100%" className="ts-area-bottom" />
            </linearGradient>
          </defs>
          {grid}
          <path d={`${LINE} L300 120 L0 120 Z`} fill={`url(#${id}-area)`} />
          <path
            className="ts-line"
            d={LINE}
            fill="none"
            strokeWidth="2.5"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      );
    case 'heatmap':
      return (
        <div className="grid h-60 grid-cols-12 gap-1.5">
          {Array.from({ length: 60 }, (_, i) => (
            <div key={i} className="ts-fill rounded-[8px]" style={{ opacity: 0.5 + ((i * 37) % 11) / 20 }} />
          ))}
        </div>
      );
    case 'scatter':
      return (
        <svg className="h-60 w-full" viewBox="0 0 300 120" preserveAspectRatio="xMidYMid meet">
          {grid}
          {SCATTER.map(([x, y], i) => (
            <circle key={i} className="ts-point" cx={x} cy={y} r="4" />
          ))}
        </svg>
      );
  }
}
