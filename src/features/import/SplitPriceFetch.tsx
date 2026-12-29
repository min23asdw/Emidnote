import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Eye, EyeOff, Globe } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { EmidDB } from '@/db/dexie';
import type { SplitQuestion } from '@/domain/corporateActions';
import type { ISODate } from '@/domain/types';
import { BulkError, newYorkDate, readMassiveKey, writeMassiveKey } from '@/features/experimental/massive';
import { fetchSplitsNow, oldestSplitDay } from '@/features/experimental/massiveSplits';
import { readConsent, writeConsent } from '@/features/experimental/twelveData';

/** The stocks with an open split question (one entry each) and the day each was sold, to tell which the plan can reach. */
export function askedStocks(open: readonly SplitQuestion[]): { symbol: string; sellDate: ISODate }[] {
  const by = new Map<string, ISODate>();
  for (const q of open) {
    if (q.kind !== 'SPLIT') continue;
    const cur = by.get(q.symbol);
    if (!cur || q.sellDate < cur) by.set(q.symbol, q.sellDate);
  }
  return [...by].map(([symbol, sellDate]) => ({ symbol, sellDate }));
}

type Run =
  | { kind: 'idle' }
  | { kind: 'running'; waitS: number | null }
  | { kind: 'done'; found: string[]; none: string[]; tooOld: string[] }
  | { kind: 'error'; reason: 'KEY' | 'LIMIT' | 'NETWORK' | 'OTHER' };

/**
 * Asks Massive for every US stock split of the last two years (one request for the whole market, so which stocks the
 * user holds never leaves the browser) and answers the cards of the stocks that split. The key is the one the
 * Experimental page uses, and so is the consent. Stocks that did not split in the window are said so, since the
 * answer is then "no"; sales older than the free plan reaches are said so too, since only the user knows those.
 */
export function SplitPriceFetch({
  open,
  db,
  onFetched,
}: {
  open: readonly SplitQuestion[];
  db: EmidDB;
  onFetched: () => void;
}) {
  const { t } = useTranslation();
  const asked = askedStocks(open);
  const [key, setKey] = useState(readMassiveKey);
  const [show, setShow] = useState(false);
  const [agreed, setAgreed] = useState(readConsent);
  const [run, setRun] = useState<Run>({ kind: 'idle' });
  const abort = useRef<AbortController | null>(null);
  if (!asked.length) return null;
  const running = run.kind === 'running';

  const start = async () => {
    writeMassiveKey(key);
    writeConsent(true);
    const ctl = new AbortController();
    abort.current = ctl;
    setRun({ kind: 'running', waitS: null });
    try {
      const txs = await db.transactions.toArray();
      const splits = await fetchSplitsNow(db, txs, key.trim(), ctl.signal);
      const oldest = oldestSplitDay(newYorkDate());
      const split = new Set(splits.map((s) => s.symbol));
      const tooOld = asked.filter((a) => a.sellDate < oldest).map((a) => a.symbol);
      setRun({
        kind: 'done',
        found: asked.filter((a) => split.has(a.symbol)).map((a) => a.symbol),
        none: asked.filter((a) => !split.has(a.symbol) && a.sellDate >= oldest).map((a) => a.symbol),
        tooOld: tooOld.filter((s) => !split.has(s)),
      });
      onFetched();
    } catch (e) {
      if (ctl.signal.aborted) return setRun({ kind: 'idle' });
      const kind = e instanceof BulkError ? e.kind : null;
      setRun({ kind: 'error', reason: kind === 'KEY' || kind === 'LIMIT' || kind === 'NETWORK' ? kind : 'OTHER' });
    }
  };

  const list = (xs: string[]) => xs.join(', ');
  return (
    <section
      className="space-y-3 rounded-card border bg-card p-4"
      aria-labelledby="split-fetch-title"
      data-testid="split-price-fetch"
    >
      <div className="flex items-start gap-2">
        <Globe className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
        <div className="space-y-1">
          <h4 id="split-fetch-title" className="text-base font-semibold">
            {t('import.split.fetch.title')}
          </h4>
          <p className="max-w-prose text-sm text-muted-foreground">{t('import.split.fetch.body')}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-56">
          <input
            type={show ? 'text' : 'password'}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-label={t('import.split.fetch.keyLabel')}
            placeholder={t('import.split.fetch.keyLabel')}
            data-testid="split-fetch-key"
            className="h-12 w-full rounded-xl border-2 bg-background px-3 pr-12 text-base outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring"
          />
          <button
            type="button"
            onClick={() => setShow(!show)}
            aria-label={t(show ? 'import.split.fetch.hide' : 'import.split.fetch.show')}
            className="absolute top-1/2 right-1 grid size-10 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted"
          >
            {show ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
          </button>
        </div>
        {running ? (
          <Button variant="secondary" className="min-h-12" onClick={() => abort.current?.abort()}>
            {t('import.split.fetch.stop')}
          </Button>
        ) : (
          <Button
            className="min-h-12"
            disabled={!agreed || !key.trim()}
            onClick={() => void start()}
            data-testid="split-fetch-go"
          >
            {t('import.split.fetch.go')}
          </Button>
        )}
      </div>
      <label className="flex cursor-pointer items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1 size-4 accent-[var(--color-primary)]"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          disabled={running}
        />
        <span>{t('import.split.fetch.consent')}</span>
      </label>
      <div className="space-y-1 text-sm" role="status" aria-live="polite">
        {run.kind === 'running' && <p className="text-muted-foreground">{t('import.split.fetch.running')}</p>}
        {run.kind === 'done' && (
          <>
            {run.found.length > 0 && (
              <p className="font-medium text-primary">{t('import.split.fetch.found', { list: list(run.found) })}</p>
            )}
            {run.none.length > 0 && (
              <p className="text-muted-foreground">{t('import.split.fetch.none', { list: list(run.none) })}</p>
            )}
            {run.tooOld.length > 0 && (
              <p className="text-muted-foreground">{t('import.split.fetch.tooOld', { list: list(run.tooOld) })}</p>
            )}
          </>
        )}
        {run.kind === 'error' && <p className="text-danger">{t(`import.split.fetch.error.${run.reason}`)}</p>}
        {run.kind === 'idle' && (
          <p className="text-xs text-muted-foreground">
            {t('import.split.fetch.noKey')}{' '}
            <Link to="/experimental" className="underline">
              {t('dash.priceNotice.link')}
            </Link>
          </p>
        )}
      </div>
    </section>
  );
}
