import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { FileUp, FlaskConical, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * The band across the sticky header while a page shows demo data (user feedback: "มีป้ายคาดกำกับไว้ว่าเป็น demo"). It
 * stays in view on every scroll position, says the figures are made up, and leads to Import.
 */
export function DemoStrip() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const reset = async () => {
    setBusy(true);
    try {
      const { resetDemo } = await import('@/features/demo/demoSeed');
      await resetDemo();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="status" className="border-t border-warn/50 bg-warn/25" data-testid="demo-banner">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 text-sm">
        <span className="flex items-center gap-2 font-semibold">
          <FlaskConical className="size-4 shrink-0" aria-hidden /> {t('demo.title')}
        </span>
        <span className="text-foreground/80">{t('demo.body')}</span>
        <span className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void reset()} data-testid="demo-reset">
            <RotateCcw className="size-4" aria-hidden /> {t('demo.reset')}
          </Button>
          <Link
            to="/import"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground"
            data-testid="demo-import"
          >
            <FileUp className="size-4" aria-hidden /> {t('demo.import')}
          </Link>
        </span>
      </div>
    </div>
  );
}
