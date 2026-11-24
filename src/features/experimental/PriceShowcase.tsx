import { memo, useEffect, useId, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { FX_SYMBOL } from './perfJob';
import type { TrailItem } from './perfJobStore';
import { changeFrom, valueAt } from './showcase';
import { ShowcaseQueue } from './ShowcaseQueue';
import { useShowcase } from './useShowcase';

/**
 * While the quota waits, the series fetched play one at a time as a price chart: the line draws itself, a glowing
 * dot rides its tip and the price above counts along with it (user feedback: spread each burst of 8 over the
 * minute, 7.5 s a symbol, instead of a bare countdown). The rest wait in a queue beside it.
 */

const W = 800;
const H = 300;
const PAD = 20;
/** Share of the dwell the line takes to draw: it reaches the end just before the bar fills and the next one comes
 * (user feedback: the line finished too soon; run it over the whole buffer time). */
const DRAW_SHARE = 0.94;
/** How far the big price lags the tip: long enough to smooth the weekly wiggles, short enough to keep the trend
 * (user feedback: the header number should move smoothly; the bubble shows the exact price). */
const HEAD_LAG_MS = 450;
/** How far (px) the bubble may hang past the chart's side: it keeps the tail clear of the rounded corner when the dot
 * is at the very end, and stays inside the card's padding. */
const TIP_EDGE = 12;

/** Gentle at both ends, close to even in between, so the tip keeps pace with the bar. */
const easeInOut = (t: number) => (1 - Math.cos(Math.PI * t)) / 2;
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Decimals for a whole series, fixed by its highest close: a per-value choice flipped 1.65 → 1.147 as the price
 * crossed 10, the price changed width and the change pill beside it jumped (user feedback). */
function decimalsFor(values: readonly number[]): number {
  return Math.max(...values) < 10 ? 3 : 2;
}
function fmtPrice(v: number, decimals: number): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
/** The longer of two labels: the invisible text that sizes a slot so it never resizes while the numbers count. */
const longer = (a: string, b: string) => (b.length > a.length ? b : a);
function fmtChange(c: number): string {
  return `${c >= 0 ? '+' : '−'}${Math.abs(c * 100).toFixed(2)}%`;
}

interface ChartProps {
  values: readonly number[];
  drawMs: number;
  /** Shown small after the big price: '$' for a stock; none for USD/THB, which is baht per dollar. */
  unit: string;
}

/** One series drawing itself in; the price and change in the header follow the tip frame by frame. */
function ShowcaseChart({ values, drawMs, unit }: ChartProps) {
  const id = useId();
  const clip = useRef<SVGRectElement>(null);
  const dot = useRef<HTMLDivElement>(null);
  const price = useRef<HTMLSpanElement>(null);
  const change = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const tipText = useRef<HTMLSpanElement>(null);
  /** Chart and bubble widths in px, kept by a ResizeObserver: reading them in the frame loop forced a layout every
   * frame (the costliest call on a throttled phone profile). */
  const size = useRef({ chart: 0, tip: 0 });

  useEffect(() => {
    const body = tipText.current;
    const box = tip.current?.parentElement;
    if (!body || !box || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const w = e.borderBoxSize?.[0]?.inlineSize ?? e.contentRect.width;
        if (e.target === box) size.current = { ...size.current, chart: e.contentRect.width };
        else size.current = { ...size.current, tip: w };
      }
    });
    ro.observe(box);
    ro.observe(body);
    return () => ro.disconnect();
  }, []);

  const geo = useMemo(() => {
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const x = (i: number) => (i / (values.length - 1)) * W;
    const y = (v: number) => PAD + (1 - (v - min) / span) * (H - 2 * PAD);
    const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    return { y, line, area: `${line}L${W},${H}L0,${H}Z`, base: y(values[0]!) };
  }, [values]);

  /** One decimal count for the series, and the widest price and change it can show: the header never goes past the
   * series' own min and max, so sizing to those keeps the price and the pill still (tabular digits are equal width). */
  const fmt = useMemo(() => {
    const decimals = decimalsFor(values);
    const min = Math.min(...values);
    const max = Math.max(...values);
    return {
      decimals,
      widestPrice: fmtPrice(max, decimals),
      widestChange: longer(fmtChange(changeFrom(values, min)), fmtChange(changeFrom(values, max))),
    };
  }, [values]);

  useEffect(() => {
    const n = values.length - 1;
    const last = values[n]!;
    /** The big price and its change: they glide behind the tip (the bubble carries the exact price). */
    const head = (v: number) => {
      const c = changeFrom(values, v);
      if (price.current) price.current.textContent = fmtPrice(v, fmt.decimals);
      if (change.current) {
        change.current.textContent = fmtChange(c);
        change.current.dataset.dir = c >= 0 ? 'up' : 'down';
      }
    };
    /** Keeps the bubble inside the chart: centred on the dot while it fits, else held at the side with its tail
     * moved to stay on the dot. Sizes come from the observer, so the loop never reads layout. */
    const placeTip = (p: number) => {
      const body = tipText.current;
      const { chart: cw, tip: bw } = size.current;
      if (!body || !cw) return;
      const x = p * cw;
      const left = Math.min(Math.max(x - bw / 2, -TIP_EDGE), cw - bw + TIP_EDGE);
      body.style.translate = `${left - x}px 0`;
      body.style.setProperty('--tail', `${x - left}px`);
    };
    /** Line, dot and bubble at the exact value under the tip. */
    const paint = (p: number) => {
      const v = valueAt(values, p * n);
      const top = (geo.y(v) / H) * 100;
      placeTip(p);
      clip.current?.setAttribute('width', String(p * W + 2));
      for (const el of [dot.current, tip.current]) {
        if (!el) continue;
        el.style.left = `${p * 100}%`;
        el.style.top = `${top}%`;
      }
      if (tipText.current) tipText.current.textContent = fmtPrice(v, fmt.decimals);
      return v;
    };
    if (reducedMotion()) {
      paint(1);
      return head(last);
    }
    const start = performance.now();
    let prev = start;
    let shown = values[0]!;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / drawMs);
      const v = paint(easeInOut(t));
      // Low-pass toward the tip: the weekly zigzag smooths into a steady count instead of flickering digits.
      shown += (v - shown) * (1 - Math.exp(-(now - prev) / HEAD_LAG_MS));
      prev = now;
      // Lands on the last close soon after the line ends, inside what's left of the dwell.
      const settled =
        t >= 1 && (Math.abs(shown - last) <= Math.abs(last) * 1e-4 || now - start >= drawMs + HEAD_LAG_MS / 2);
      head(settled ? last : shown);
      if (!settled) raf = requestAnimationFrame(tick);
    };
    head(shown);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [values, drawMs, geo, fmt]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-baseline gap-3 whitespace-nowrap">
        <span className="text-4xl font-semibold tracking-tight tabular-nums sm:text-6xl">
          {/* The live number over an invisible copy of the widest one: the slot keeps that width, so the unit and the
              pill after it stay put while the digits count. */}
          <span className="inline-grid">
            <span className="invisible col-start-1 row-start-1">{fmt.widestPrice}</span>
            <span ref={price} className="col-start-1 row-start-1" />
          </span>
          {unit && <span className="ml-1 text-xl font-medium text-muted-foreground sm:text-3xl">{unit}</span>}
        </span>
        <span className="fs-show-change inline-grid rounded-full px-2.5 py-0.5 text-center text-base font-semibold tabular-nums">
          <span className="invisible col-start-1 row-start-1">{fmt.widestChange}</span>
          <span ref={change} className="col-start-1 row-start-1" />
        </span>
      </div>
      {/* A fixed height on a phone, the card's fixed height from md up: a steep series rescales the line, never the
          page (user feedback: the screen grew taller on a stock that shot up). */}
      <div className="relative mt-4 mr-2 h-50 shrink-0 md:mr-0 md:h-auto md:min-h-0 md:flex-1">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
          <defs>
            <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--fs-line)" stopOpacity={0.28} />
              <stop offset="100%" stopColor="var(--fs-line)" stopOpacity={0} />
            </linearGradient>
            <clipPath id={`${id}-clip`}>
              <rect ref={clip} x={0} y={0} width={0} height={H} />
            </clipPath>
          </defs>
          <line x1={0} x2={W} y1={geo.base} y2={geo.base} className="fs-show-base" vectorEffect="non-scaling-stroke" />
          <g clipPath={`url(#${id}-clip)`}>
            <path d={geo.area} fill={`url(#${id}-fill)`} />
            <path
              d={geo.line}
              fill="none"
              stroke="var(--fs-line)"
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        </svg>
        <div ref={dot} className="fs-show-dot" aria-hidden />
        {/* The price at the tip, in a bubble whose tail stays on the dot (user feedback: show the price above the dot,
            tooltip-style). */}
        <div ref={tip} className="fs-show-tip" data-testid="exp-showcase-tip" aria-hidden>
          <span ref={tipText} className="fs-show-tip-body tabular-nums" />
        </div>
      </div>
    </div>
  );
}

/** The card the fetch view plays its series in: the chart, the queue beside it, a bar for the time left. Memoised on
 * the trail, so the countdown and the preview redraws that re-render the fetch view leave it alone. */
export const PriceShowcase = memo(function PriceShowcase({ trail }: { trail: readonly TrailItem[] }) {
  const { t } = useTranslation();
  const { queue, pos, dwell } = useShowcase(trail);
  const item = queue[pos];
  const up = item ? item.spark.at(-1)! >= item.spark[0]! : true;
  return (
    <div className="fs-show" data-testid="exp-showcase" aria-hidden>
      <div className="fs-show-main flex min-h-0 min-w-0 flex-col" data-dir={up ? 'up' : 'down'}>
        {item ? (
          <div key={item.symbol} className="fs-show-in flex min-h-0 flex-1 flex-col">
            <div className="text-left">
              <p className="text-3xl font-semibold tracking-tight" data-testid="exp-showcase-symbol">
                {item.symbol}
              </p>
              <p className="text-xs text-muted-foreground">
                {t('exp.stage.showcase.since')} · {t(`exp.stage.source.${item.source}`)}
              </p>
            </div>
            <div className="mt-4 flex min-h-0 flex-1 flex-col">
              <ShowcaseChart
                values={item.spark}
                drawMs={dwell * DRAW_SHARE}
                unit={item.symbol === FX_SYMBOL ? '' : '$'}
              />
            </div>
            <div className="fs-show-track mt-5">
              <div className="fs-show-bar" style={{ animationDuration: `${dwell}ms` }} />
            </div>
          </div>
        ) : (
          <div className="fs-show-empty">
            <div className="fs-show-shimmer" />
            <p className="relative text-sm text-muted-foreground">{t('exp.stage.showcase.first')}</p>
          </div>
        )}
      </div>
      <ShowcaseQueue queue={queue} pos={pos} />
    </div>
  );
});
