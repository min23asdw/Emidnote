import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { ChevronDown, CircleCheck, Clock, Eye, EyeOff, KeyRound, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/formatDate';
import { clearPriceCache, readApiKey, readConsent, writeApiKey, writeConsent } from './twelveData';
import { readMassiveKey, writeMassiveKey } from './massive';
import { countPrices, newestFetchDay } from './priceStore';
import { lastCloseDay } from './closeDay';
import { releaseAutoUpdate } from './autoUpdate';
import { resetPerfJob, startPerfJob, type PerfLedger, type PerfStatus } from './perfJob';

interface PriceSourceCardProps {
  status: PerfStatus;
  ledger: PerfLedger | null;
  /** The ledger could not be read. */
  failed: boolean;
  today: string;
  locale: 'th' | 'en';
  /** A stored key or the consent changed outside a fetch: the page may now update by itself (autoUpdate.ts). */
  onSettingsSaved(): void;
}

/**
 * Where the prices come from (user feedback: redesign it). Two faces:
 * - set-up, before prices are in or while the key or consent is missing: two numbered steps and the fetch button;
 * - status, once prices are drawn: how far they reach and how many tickers they cover, "update prices" beside it, and
 *   the key, consent and "clear stored prices" folded into a footer row.
 * A fetch folds the footer again, so when it finishes only the status and the update button show.
 */
export function PriceSourceCard({ status, ledger, failed, today, locale, onSettingsSaved }: PriceSourceCardProps) {
  const { t } = useTranslation();
  const [apiKey, setApiKey] = useState(readApiKey);
  const [massiveKey, setMassiveKey] = useState(readMassiveKey);
  const [agreed, setAgreed] = useState(readConsent);
  const [open, setOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  // Follows the store live: turns on as a fetch writes the first series, off once they are cleared.
  const stored = useLiveQuery(countPrices) ?? 0;
  const fetchedOn = useLiveQuery(newestFetchDay) ?? null;
  const loading = status.kind === 'loading';
  if (loading && open) setOpen(false);

  const ready = status.kind === 'ready' ? status : null;
  const settled = !!ready && !!readApiKey().trim() && agreed;
  const symbols = ledger ? new Set(ledger.trades.map((x) => x.symbol)).size : 0;
  const canRun = agreed && !!apiKey.trim() && !loading && !!ledger?.trades.length;
  const staleNote = ready?.stale && t('exp.stale', { count: ready.pending, min: ready.etaMin });
  const bulkNote = ready?.bulkError && !ready.fromStore && t(`exp.massive.failed.${ready.bulkError}`);
  const tickerNote = ready?.tickerOnly.length ? t('exp.tickerOnly', { list: ready.tickerOnly.join(', ') }) : null;
  const run = () => {
    writeApiKey(apiKey);
    writeMassiveKey(massiveKey);
    setOpen(false);
    releaseAutoUpdate();
    if (ledger) void startPerfJob(ledger, apiKey.trim(), today);
  };

  // Back to the set-up face at once: the drawn charts came from the prices just deleted.
  const clear = async () => {
    setConfirmClear(false);
    await clearPriceCache();
    resetPerfJob();
  };
  // The prices took many minutes of rate-limited requests to fetch: deleting them asks first.
  const clearButton = (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="text-danger hover:bg-danger/10"
        disabled={stored === 0}
        onClick={() => setConfirmClear(true)}
        data-testid="exp-clear"
      >
        <Trash2 className="size-4" aria-hidden /> {t('exp.clearCache')}
      </Button>
      <Dialog open={confirmClear} onOpenChange={setConfirmClear} title={t('exp.clearConfirm.title')}>
        <p className="text-sm">{t('exp.clearConfirm.body')}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmClear(false)} data-testid="exp-clear-cancel">
            {t('exp.clearConfirm.cancel')}
          </Button>
          <Button variant="danger" onClick={() => void clear()} data-testid="exp-clear-confirm">
            <Trash2 className="size-4" aria-hidden /> {t('exp.clearConfirm.confirm')}
          </Button>
        </div>
      </Dialog>
    </>
  );

  const keyAndConsent = (
    <div className="space-y-3">
      <KeyField
        id="exp-api-key"
        label={t('exp.key.label')}
        help={t('exp.key.help')}
        href="https://twelvedata.com/pricing"
        value={apiKey}
        onChange={setApiKey}
      />
      <KeyField
        id="exp-massive-key"
        label={t('exp.massive.label')}
        help={t('exp.massive.help')}
        href="https://massive.com/pricing"
        value={massiveKey}
        onChange={setMassiveKey}
        // Saved when the field is left, not per keystroke: a half-typed key must not start a fetch.
        onBlur={() => {
          if (massiveKey.trim() === readMassiveKey()) return;
          writeMassiveKey(massiveKey);
          onSettingsSaved();
        }}
      />
      <label className="flex items-start gap-2 pt-1 text-sm">
        <input
          type="checkbox"
          className="mt-1 size-4 shrink-0 accent-primary"
          checked={agreed}
          onChange={(e) => {
            setAgreed(e.target.checked);
            writeConsent(e.target.checked);
            onSettingsSaved();
          }}
          data-testid="exp-consent"
        />
        {t('exp.consent', { n: symbols + 4 })}
      </label>
    </div>
  );

  const error = (status.kind === 'error' || failed) && (
    <p className="flex items-start gap-2 text-sm text-danger" role="alert" data-testid="exp-error">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      {t(`exp.error.${status.kind === 'error' ? status.error : 'UNKNOWN'}`)}
    </p>
  );

  if (settled && ready.result) {
    const r = ready.result;
    // Weeks are keyed by their Monday; the title names the trading day of the newest close instead.
    const lastWeek = r.weeks[r.weeks.length - 1]!;
    const last = lastCloseDay(lastWeek, fetchedOn ?? today);
    // Every held ticker and benchmark already reaches this week: an update would ask for nothing.
    const upToDate = !ready.stale;
    return (
      <Card className={cn('overflow-hidden p-0', loading && 'hidden')} data-testid="exp-source">
        <div className="flex flex-wrap items-center gap-3 p-4">
          <span
            className={cn(
              'grid size-10 shrink-0 place-items-center rounded-full',
              ready.stale ? 'bg-warn/20 text-foreground' : 'bg-positive/15 text-positive',
            )}
            aria-hidden
          >
            {ready.stale ? <Clock className="size-5" /> : <CircleCheck className="size-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-medium">{t('exp.card.readyTitle', { date: formatDate(last, locale) })}</p>
            <p className="text-xs text-muted-foreground" data-testid={ready.fromStore ? 'exp-from-store' : undefined}>
              {t('exp.card.readyMeta', { priced: Object.keys(r.market).length })}
              {` · ${ready.fromStore ? t('exp.card.noNetwork') : t('exp.card.usedNetwork', { count: ready.requests })}`}
            </p>
          </div>
          <Button
            className="w-full sm:w-auto"
            variant={upToDate ? 'secondary' : 'primary'}
            disabled={!canRun || upToDate}
            onClick={run}
            data-testid="exp-run"
          >
            {upToDate ? <CircleCheck className="size-4" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
            {t(upToDate ? 'exp.upToDate' : 'exp.update')}
          </Button>
        </div>
        {ready.stale && <p className="mx-4 mb-4 rounded-lg bg-warn/15 px-3 py-2 text-xs">{staleNote}</p>}
        {tickerNote && (
          <p className="mx-4 mb-4 rounded-lg bg-warn/15 px-3 py-2 text-xs" data-testid="exp-ticker-only">
            {tickerNote}
          </p>
        )}
        {bulkNote && (
          <p className="mx-4 mb-4 rounded-lg bg-warn/15 px-3 py-2 text-xs" data-testid="exp-bulk-failed">
            {bulkNote}
          </p>
        )}
        {error && <div className="mx-4 mb-4">{error}</div>}
        <button
          type="button"
          className="flex w-full items-center justify-between gap-2 border-t px-4 py-3 text-sm text-muted-foreground hover:bg-muted/50"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          data-testid="exp-key-toggle"
        >
          <span className="inline-flex items-center gap-2">
            <KeyRound className="size-4" aria-hidden /> {t('exp.key.show')}
          </span>
          <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
        {open && (
          <div className="space-y-3 border-t bg-muted/30 p-4">
            {keyAndConsent}
            <div className="flex justify-end">{clearButton}</div>
          </div>
        )}
      </Card>
    );
  }

  return (
    <Card className={cn('overflow-hidden p-0', loading && 'hidden')} data-testid="exp-source">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary" aria-hidden>
          <KeyRound className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">{t('exp.card.setupTitle')}</p>
          <p className="text-xs text-muted-foreground">{t('exp.card.setupBody')}</p>
        </div>
        <Button className="w-full sm:w-auto" disabled={!canRun} onClick={run} data-testid="exp-run">
          <RefreshCw className="size-4" aria-hidden /> {t(ready ? 'exp.update' : 'exp.run')}
        </Button>
      </div>
      {error && <div className="mx-4 mb-4">{error}</div>}
      <div className="space-y-3 border-t bg-muted/30 p-4">
        {keyAndConsent}
        <div className="flex justify-end">{clearButton}</div>
      </div>
    </Card>
  );
}

interface KeyFieldProps {
  /** Also the input's test id. */
  id: string;
  label: string;
  help: string;
  /** Where to get a free key. */
  href: string;
  value: string;
  onChange(v: string): void;
  onBlur?(): void;
}

function KeyField({ id, label, help, href, value, onChange, onBlur }: KeyFieldProps) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={shown ? 'text' : 'password'}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          className="h-11 w-full rounded-xl border bg-background ps-3 pe-11"
          data-testid={id}
        />
        <button
          type="button"
          className="absolute inset-y-0 end-0 grid w-11 place-items-center text-muted-foreground hover:text-foreground"
          aria-label={t(shown ? 'exp.card.hideKey' : 'exp.card.showKey')}
          aria-pressed={shown}
          onClick={() => setShown((v) => !v)}
        >
          {shown ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        </button>
      </div>
      <p className="text-xs text-muted-foreground">
        {help}{' '}
        <a href={href} target="_blank" rel="noreferrer noopener" className="underline">
          {new URL(href).hostname}
        </a>
      </p>
    </div>
  );
}
