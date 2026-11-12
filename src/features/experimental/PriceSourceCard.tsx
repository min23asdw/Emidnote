import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, CircleCheck, Clock, Eye, EyeOff, KeyRound, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/formatDate';
import { clearPriceCache, readApiKey, readConsent, writeApiKey, writeConsent } from './twelveData';
import { readMassiveKey, writeMassiveKey } from './massive';
import { startPerfJob, type PerfLedger, type PerfStatus } from './perfJob';

interface PriceSourceCardProps {
  status: PerfStatus;
  ledger: PerfLedger | null;
  /** The ledger could not be read. */
  failed: boolean;
  today: string;
  locale: 'th' | 'en';
}

/**
 * Where the prices come from (user feedback: redesign it). Two faces:
 * - set-up, before prices are in or while the key or consent is missing: two numbered steps and the fetch button;
 * - status, once prices are drawn: how far they reach and how many tickers they cover, "update prices" beside it, and
 *   the key, consent and "clear stored prices" folded into a footer row.
 * A fetch folds the footer again, so when it finishes only the status and the update button show.
 */
export function PriceSourceCard({ status, ledger, failed, today, locale }: PriceSourceCardProps) {
  const { t } = useTranslation();
  const [apiKey, setApiKey] = useState(readApiKey);
  const [massiveKey, setMassiveKey] = useState(readMassiveKey);
  const [agreed, setAgreed] = useState(readConsent);
  const [open, setOpen] = useState(false);
  const loading = status.kind === 'loading';
  if (loading && open) setOpen(false);

  const ready = status.kind === 'ready' ? status : null;
  const settled = !!ready && !!readApiKey().trim() && agreed;
  const symbols = ledger ? new Set(ledger.trades.map((x) => x.symbol)).size : 0;
  const canRun = agreed && !!apiKey.trim() && !loading && !!ledger?.trades.length;
  const staleNote = ready?.stale && t('exp.stale', { count: ready.pending, min: ready.etaMin });
  const bulkNote = ready?.bulkError && !ready.fromStore && t(`exp.massive.failed.${ready.bulkError}`);
  const run = () => {
    writeApiKey(apiKey);
    writeMassiveKey(massiveKey);
    // Fold the key and consent away now: a run with nothing to fetch never shows the progress view.
    setOpen(false);
    if (ledger) void startPerfJob(ledger, apiKey.trim(), today);
  };

  const keyAndConsent = (
    <>
      <Step n={settled ? undefined : 1}>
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
          />
        </div>
      </Step>
      <Step n={settled ? undefined : 2}>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1 size-4 shrink-0 accent-primary"
            checked={agreed}
            onChange={(e) => {
              setAgreed(e.target.checked);
              writeConsent(e.target.checked);
            }}
            data-testid="exp-consent"
          />
          {t('exp.consent', { n: symbols + 4 })}
        </label>
      </Step>
    </>
  );
  const error = (status.kind === 'error' || failed) && (
    <p className="flex items-start gap-2 text-sm text-danger" role="alert" data-testid="exp-error">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      {t(`exp.error.${status.kind === 'error' ? status.error : 'UNKNOWN'}`)}
    </p>
  );

  if (settled && ready.result) {
    const r = ready.result;
    const last = r.weeks[r.weeks.length - 1];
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
          <Button className="w-full sm:w-auto" disabled={!canRun} onClick={run} data-testid="exp-run">
            <RefreshCw className="size-4" aria-hidden /> {t('exp.update')}
          </Button>
        </div>
        {ready.stale && <p className="mx-4 mb-4 rounded-lg bg-warn/15 px-3 py-2 text-xs">{staleNote}</p>}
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
            <Button
              variant="ghost"
              size="sm"
              className="text-danger hover:bg-danger/10"
              onClick={() => void clearPriceCache()}
            >
              <Trash2 className="size-4" aria-hidden /> {t('exp.clearCache')}
            </Button>
          </div>
        )}
      </Card>
    );
  }

  return (
    <Card className={cn('space-y-4', loading && 'hidden')} data-testid="exp-source">
      <div className="flex gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary" aria-hidden>
          <KeyRound className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="font-medium">{t('exp.card.setupTitle')}</p>
          <p className="text-sm text-muted-foreground">{t('exp.card.setupBody')}</p>
        </div>
      </div>
      {keyAndConsent}
      <Button size="lg" className="w-full sm:w-auto" disabled={!canRun} onClick={run} data-testid="exp-run">
        {t(ready ? 'exp.update' : 'exp.run')}
      </Button>
      {ready && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground" data-testid={ready.fromStore ? 'exp-from-store' : undefined}>
            {t('exp.fromStore')} {ready.stale && staleNote}
          </p>
          <Button variant="ghost" size="sm" onClick={() => void clearPriceCache()}>
            {t('exp.clearCache')}
          </Button>
        </div>
      )}
      {error}
    </Card>
  );
}

/** One set-up step, numbered while setting up; plain once set up. */
function Step({ n, children }: { n?: number; children: ReactNode }) {
  if (n === undefined) return <div>{children}</div>;
  return (
    <div className="flex gap-3">
      <span
        className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold"
        aria-hidden
      >
        {n}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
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
}

function KeyField({ id, label, help, href, value, onChange }: KeyFieldProps) {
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
