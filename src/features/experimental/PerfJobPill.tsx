import { Link, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { usePerfJob } from './perfJobStore';
import { ProgressRing, useCountdown } from './FetchStage';

/**
 * On every page but the Experimental one: a small glass pill while the price fetch runs (it keeps going in the
 * background), then "done, see the charts" until the user looks, or the error if it stopped.
 */
export function PerfJobPill() {
  const { t } = useTranslation();
  const status = usePerfJob();
  const here = useLocation().pathname.startsWith('/experimental');
  const until = status.kind === 'loading' ? status.waitUntil : null;
  const seconds = useCountdown(until);
  if (here) return null;
  if (status.kind === 'idle' || (status.kind === 'ready' && status.seen)) return null;
  return (
    <Link
      to="/experimental"
      className="fs-pill fixed right-4 bottom-4 z-40 flex items-center gap-3 rounded-full py-2 pr-4 pl-2 text-sm"
      data-testid="exp-pill"
      aria-live="polite"
    >
      {status.kind === 'loading' && (
        <>
          <ProgressRing
            key={status.waitUntil ?? 'run'}
            size={34}
            stroke={4}
            value={status.done / status.total}
            waitUntil={seconds ? status.waitUntil : null}
          />
          <span>
            <span className="block font-medium">
              {t('exp.pill.loading', { done: status.done, total: status.total })}
            </span>
            <span className="block text-xs text-muted-foreground">
              {seconds ? t('exp.waiting', { s: seconds }) : status.current}
            </span>
          </span>
        </>
      )}
      {status.kind === 'ready' && (
        <>
          <CircleCheck className="ml-1 size-6 text-positive" aria-hidden />
          <span className="font-medium">{t('exp.pill.ready')}</span>
        </>
      )}
      {status.kind === 'error' && (
        <>
          <TriangleAlert className="ml-1 size-6 text-danger" aria-hidden />
          <span className="font-medium">{t('exp.pill.error')}</span>
        </>
      )}
    </Link>
  );
}
