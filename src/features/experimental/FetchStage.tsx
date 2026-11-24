import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { PerfStatus } from './perfJobStore';
import { PriceShowcase } from './PriceShowcase';
import './fetchStage.css';

type Loading = Extract<PerfStatus, { kind: 'loading' }>;

/** Seconds left until `until` (epoch ms), ticking; null when not waiting. */
export function useCountdown(until: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return;
    const left = (t: number) => Math.ceil((until - t) / 1000);
    // Checks every 250 ms but keeps the old time while the whole second is unchanged, so it re-renders once a second.
    const id = setInterval(() => setNow((prev) => (left(Date.now()) === left(prev) ? prev : Date.now())), 250);
    return () => clearInterval(id);
  }, [until]);
  return until === null ? null : Math.max(0, Math.ceil((until - now) / 1000));
}

interface RingProps {
  size: number;
  stroke: number;
  /** 0–1 */
  value: number;
  /** Quota wait: an inner ring that empties over `waitMs`. */
  waitUntil: number | null;
  className?: string;
}

/** Progress ring with a gradient stroke; while waiting for the quota, an inner ring counts down and the whole breathes. */
export function ProgressRing({ size, stroke, value, waitUntil, className }: RingProps) {
  const id = useId();
  const r = (size - stroke) / 2;
  const len = 2 * Math.PI * r;
  const inner = r - stroke * 1.8;
  const innerLen = 2 * Math.PI * inner;
  // Captured once per wait, so the CSS animation runs from now to the slot's time.
  const [waitMs] = useState(() => (waitUntil ? Math.max(0, waitUntil - Date.now()) : 0));
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={cn(waitUntil !== null && 'fs-breathe', className)}
      aria-hidden
    >
      <defs>
        <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--primary)" />
          <stop offset="100%" stopColor="var(--info)" />
        </linearGradient>
      </defs>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="color-mix(in oklch, var(--foreground) 8%, transparent)"
        strokeWidth={stroke}
      />
      <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
        <circle
          className="fs-ring-progress"
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#${id}-g)`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={len}
          strokeDashoffset={len * (1 - Math.min(1, Math.max(0, value)))}
        />
        {waitUntil !== null && (
          <circle
            key={waitUntil}
            className="fs-ring-wait"
            cx={size / 2}
            cy={size / 2}
            r={inner}
            fill="none"
            stroke="var(--accent)"
            strokeOpacity={0.8}
            strokeWidth={Math.max(2, stroke / 2.5)}
            strokeLinecap="round"
            strokeDasharray={innerLen}
            strokeDashoffset={0}
            style={{ ['--fs-len' as string]: `${innerLen}`, animationDuration: `${waitMs}ms` }}
          />
        )}
      </g>
      {waitUntil === null && value < 1 && (
        // A small comet orbiting while a request is in flight.
        <g className="fs-spin">
          <circle cx={size / 2} cy={stroke / 2} r={stroke / 2.6} fill="var(--info)" opacity={0.9} />
        </g>
      )}
    </svg>
  );
}

/** The fetch in progress: aurora behind glass, a compact ring and status, the showcase playing each series fetched,
 * with the ones fetched queueing beside it. */
export function FetchStage({ status, onCancel }: { status: Loading; onCancel: () => void }) {
  const { t } = useTranslation();
  const seconds = useCountdown(status.waitUntil);
  const waiting = seconds !== null && seconds > 0;
  return (
    <section className="fs-stage px-2.5 py-8 sm:px-6 sm:py-10" aria-labelledby="fs-title" data-testid="exp-stage">
      <div className="fs-blob fs-blob-a" aria-hidden />
      <div className="fs-blob fs-blob-b" aria-hidden />
      <div className="fs-blob fs-blob-c" aria-hidden />
      <div className="fs-glass" aria-hidden />

      <div className="flex flex-col items-center text-center">
        <div className="flex w-full items-center gap-4 text-left">
          <div className="relative shrink-0">
            <ProgressRing
              key={status.waitUntil ?? 'run'}
              size={72}
              stroke={6}
              value={status.done / status.total}
              waitUntil={waiting ? status.waitUntil : null}
            />
            <span
              className="num absolute inset-0 flex items-center justify-center text-base font-semibold tabular-nums"
              data-unmasked
            >
              {status.done}
              <span className="text-[0.7rem] font-medium text-muted-foreground">/{status.total}</span>
            </span>
          </div>
          <div className="min-w-0 flex-1" aria-live="polite" data-testid="exp-progress">
            <p id="fs-title" className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {t('exp.stage.title')}
            </p>
            <p key={status.current} className="fs-rise truncate text-lg font-semibold">
              {t('exp.stage.fetching', { symbol: status.current })}
            </p>
            <p
              key={waiting ? 'wait' : 'go'}
              className={cn('fs-rise text-sm', waiting ? 'text-foreground/80' : 'text-muted-foreground')}
            >
              {waiting ? t('exp.waiting', { s: seconds }) : t('exp.stage.hint')}
            </p>
            <span className="sr-only">
              {t('exp.progress', { done: status.done, total: status.total, symbol: status.current })}
            </span>
          </div>
        </div>

        <div className="mt-6 flex w-full justify-center">
          <PriceShowcase trail={status.trail} />
        </div>

        <button
          type="button"
          onClick={onCancel}
          data-testid="exp-cancel"
          className="fs-chip mt-8 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium hover:opacity-80"
        >
          <X className="size-4" aria-hidden /> {t('exp.cancel')}
        </button>
        <p className="mt-3 text-xs text-muted-foreground">{t('exp.stage.background')}</p>
      </div>
    </section>
  );
}
