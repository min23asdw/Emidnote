import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ShieldCheck, ShieldAlert } from 'lucide-react';
import { countWipeTargets, wipeEverything, type WipeCounts } from '@/app/wipe';
import { isWipeConfirmed, WIPE_WORD } from '@/lib/wipeConfirm';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { usePrefs, type Theme } from '@/app/prefs';
import type { Locale } from '@/i18n';
import { BackupCard } from './BackupCard';
import { TickerColorsCard } from './TickerColorsCard';
import { EncryptionCard } from './EncryptionCard';

/** M8: whether workers get the CSP too (it comes from response headers, not the page's <meta>). */
function useWorkerCsp(): 'checking' | 'blocked' | 'open' {
  const [state, setState] = useState<'checking' | 'blocked' | 'open'>('checking');
  useEffect(() => {
    const w = new Worker(new URL('../../workers/cspProbe.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<'blocked' | 'open'>) => {
      setState(e.data);
      w.terminate();
    };
    return () => w.terminate();
  }, []);
  return state;
}

function cspContent(): string | null {
  return document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? null;
}

export function SettingsPage() {
  const { t } = useTranslation();
  const { theme, setTheme, locale, setLocale, mask, setMask } = usePrefs();
  const workerCsp = useWorkerCsp();
  const [confirm, setConfirm] = useState('');
  const [wipeState, setWipe] = useState<'idle' | 'done' | 'failed'>('idle');
  const [counts, setCounts] = useState<WipeCounts | null>(null);
  useEffect(() => {
    void countWipeTargets().then(setCounts);
  }, []);
  const csp = cspContent();
  const { hash } = useLocation();
  // Links such as /settings#backup land on that card.
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);

  const wipe = async () => {
    try {
      await wipeEverything();
    } catch {
      // e.g. the database delete is blocked by another open tab
      setWipe('failed');
      return;
    }
    setConfirm('');
    setWipe('done');
    // Leave the "done" message up for a moment before the reload.
    setTimeout(() => location.assign('/'), 2000);
  };

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t('settings.title')}</h1>
      <div className="grid gap-6 md:grid-cols-2">
        <Card className="space-y-4">
          <CardTitle>{t('settings.appearance')}</CardTitle>
          <label className="flex items-center justify-between gap-4">
            <span>{t('theme.label')}</span>
            <select
              className="h-11 rounded-xl border bg-background px-3"
              value={theme}
              onChange={(e) => setTheme(e.target.value as Theme)}
            >
              {(['system', 'light', 'dark'] as const).map((v) => (
                <option key={v} value={v}>
                  {t(`theme.${v}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center justify-between gap-4">
            <span>{t('lang.label')}</span>
            <select
              className="h-11 rounded-xl border bg-background px-3"
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
            >
              <option value="th">{t('lang.th')}</option>
              <option value="en">{t('lang.en')}</option>
            </select>
          </label>
          <label className="flex items-center justify-between gap-4">
            <span>
              {t('mask.label')}
              <span className="block text-xs text-muted-foreground">{t('mask.help')}</span>
            </span>
            <span className="relative inline-flex shrink-0">
              <input
                type="checkbox"
                role="switch"
                className="peer sr-only"
                checked={mask}
                onChange={(e) => setMask(e.target.checked)}
                data-testid="mask-setting"
              />
              <span
                aria-hidden
                className="h-6 w-11 cursor-pointer rounded-full bg-muted transition-colors peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-background after:shadow after:transition-transform peer-checked:after:translate-x-5"
              />
            </span>
          </label>
        </Card>

        <Card className="space-y-3">
          <CardTitle>{t('settings.privacy')}</CardTitle>
          <p className="text-sm text-muted-foreground">{t('settings.privacyBody')}</p>
          <p className="flex items-center gap-2 text-sm font-medium" data-testid="csp-status">
            {csp ? (
              <ShieldCheck className="size-4 text-positive" aria-hidden />
            ) : (
              <ShieldAlert className="size-4 text-warn" aria-hidden />
            )}
            {csp ? t('settings.cspActive') : t('settings.cspMissing')}
          </p>
          {csp && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">{t('settings.cspShow')}</summary>
              <pre className="mt-2 overflow-x-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap">{csp}</pre>
            </details>
          )}
          {workerCsp !== 'checking' && (
            <p className="flex items-start gap-2 text-sm" data-testid="worker-csp-status" data-state={workerCsp}>
              {workerCsp === 'blocked' ? (
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-positive" aria-hidden />
              ) : (
                <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
              )}
              {workerCsp === 'blocked' ? t('settings.workerCspActive') : t('settings.workerCspMissing')}
            </p>
          )}
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <EncryptionCard />
        <BackupCard />
      </div>

      <TickerColorsCard />

      <Card className="space-y-3">
        <CardTitle>{t('settings.data')}</CardTitle>
        <p id="wipe-warning" className="text-sm" data-testid="wipe-warning">
          {t('settings.wipeWarn')}
          {counts && (
            <>
              {' '}
              <span className="num font-medium" data-testid="wipe-counts">
                {t('settings.wipeCounts', { docs: counts.documents, tx: counts.transactions })}
              </span>
            </>
          )}
        </p>
        <a className="inline-block text-sm text-primary underline" href="#backup" data-testid="wipe-backup-first">
          {t('settings.wipeBackupFirst')}
        </a>
        <label className="block text-sm">
          {t('settings.wipeConfirm', { word: WIPE_WORD })}
          <input
            aria-describedby="wipe-warning"
            className="mt-1 h-11 w-full rounded-xl border bg-background px-3"
            value={confirm}
            autoCapitalize="characters"
            autoComplete="off"
            onChange={(e) => setConfirm(e.target.value)}
          />
        </label>
        <Button variant="danger" disabled={!isWipeConfirmed(confirm)} onClick={() => void wipe()}>
          {t('settings.wipe')}
        </Button>
        {wipeState === 'done' && <p role="status">{t('settings.wipeDone')}</p>}
        {wipeState === 'failed' && (
          <p role="alert" className="text-sm text-negative">
            {t('settings.wipeFailed')}
          </p>
        )}
      </Card>
    </div>
  );
}
