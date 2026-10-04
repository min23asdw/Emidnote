import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ShieldCheck, ShieldAlert } from 'lucide-react';
import { getDb } from '@/db/dexie';
import { wipeAll } from '@/db/repository';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { usePrefs, type Theme } from '@/app/prefs';
import type { Locale } from '@/i18n';
import { BackupCard } from './BackupCard';
import { TickerColorsCard } from './TickerColorsCard';

function cspContent(): string | null {
  return document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? null;
}

export function SettingsPage() {
  const { t } = useTranslation();
  const { theme, setTheme, locale, setLocale } = usePrefs();
  const [confirm, setConfirm] = useState('');
  const [wiped, setWiped] = useState(false);
  const csp = cspContent();
  const { hash } = useLocation();
  // Links such as /settings#backup land on that card.
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);

  const wipe = async () => {
    await wipeAll(getDb());
    try {
      localStorage.clear();
    } catch {
      // storage unavailable: nothing to clear
    }
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = (await globalThis.caches?.keys?.()) ?? [];
    await Promise.all(keys.map((k) => caches.delete(k)));
    setConfirm('');
    setWiped(true);
    location.assign('/');
  };

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t('settings.title')}</h1>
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
        {csp && <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap">{csp}</pre>}
      </Card>

      <TickerColorsCard />

      <BackupCard />

      <Card className="space-y-3">
        <CardTitle>{t('settings.data')}</CardTitle>
        <label className="block text-sm">
          {t('settings.wipeConfirm')}
          <input
            className="mt-1 h-11 w-full rounded-xl border bg-background px-3"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </label>
        <Button variant="danger" disabled={confirm !== 'ลบ'} onClick={() => void wipe()}>
          {t('settings.wipe')}
        </Button>
        {wiped && <p role="status">{t('settings.wipeDone')}</p>}
      </Card>
    </div>
  );
}
