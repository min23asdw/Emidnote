import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useImportBusy } from '@/features/import/importBusy';
import { usePerfJob } from '@/features/experimental/perfJobStore';

/**
 * "A new version is ready" (user feedback: a tab opened before a release should say so, nicely). Sits in the
 * bottom-right stack. Updating reloads the page, so it waits while an import or a price fetch is running rather than
 * cutting it off. "Later" hides it until the page is next opened; the new version then starts by itself.
 */
export function UpdatePrompt({ update, onDismiss }: { update: () => Promise<void>; onDismiss?: () => void }) {
  const { t } = useTranslation();
  const importing = useImportBusy((s) => s.busy);
  const fetching = usePerfJob().kind === 'loading';
  const [hidden, setHidden] = useState(false);
  const [applying, setApplying] = useState(false);
  if (hidden) return null;
  const dismiss = () => {
    setHidden(true);
    onDismiss?.();
  };
  const busy = importing || fetching;
  // One quiet row (user feedback: the banded, ringed card with two dismiss buttons looked busy): a soft green tint,
  // the message, one action, and ✕ for "later". Dark mode keeps the same shape on its own lifted surface, because a
  // shadow alone doesn't show on a dark page.
  return (
    <div
      role="status"
      className="pointer-events-auto relative flex w-full max-w-sm animate-rise flex-wrap items-center gap-3 rounded-2xl border border-primary/25 bg-card bg-linear-to-r from-primary/10 to-transparent py-3 ps-3 pe-10 shadow-lg dark:border-primary/40 dark:bg-muted dark:shadow-black/40"
      data-testid="update-prompt"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary" aria-hidden>
        <Sparkles className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{t('pwa.title')}</p>
        <p className="text-xs text-muted-foreground">{t(busy ? 'pwa.busy' : 'pwa.body')}</p>
      </div>
      <div className="flex w-full justify-end gap-2">
        <Button
          size="sm"
          variant="ghost"
          className="shrink-0 rounded-full px-3"
          onClick={dismiss}
          data-testid="update-later"
        >
          {t('pwa.later')}
        </Button>
        <Button
          size="sm"
          className="shrink-0 rounded-full px-4"
          disabled={busy || applying}
          onClick={() => {
            setApplying(true);
            // The update reloads the page itself (and retries if the new worker is slow); it only comes back here
            // if the reload was refused, so offer the button again.
            void update().finally(() => setApplying(false));
          }}
          data-testid="update-apply"
        >
          {applying ? <Loader2 className="size-4 animate-spin" aria-label={t('pwa.applying')} /> : t('pwa.apply')}
        </Button>
      </div>
      <button
        type="button"
        className="absolute end-0.5 top-0.5 grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
        aria-label={t('pwa.later')}
        title={t('pwa.later')}
        onClick={dismiss}
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}
