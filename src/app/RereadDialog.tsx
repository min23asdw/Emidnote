import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, RefreshCw } from 'lucide-react';
import { getRealDb } from '@/db/dexie';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useImportBusy } from '@/features/import/importBusy';
import { PasswordDialog } from '@/features/import/PasswordDialog';
import { countOutdated, rereadOutdated } from '@/features/import/importService';
import { usePasswordPrompt } from '@/features/review/usePasswordPrompt';

const LATER_KEY = 'emidnote.reread.later';

const laterThisVisit = (): boolean => {
  try {
    return globalThis.sessionStorage?.getItem(LATER_KEY) === '1';
  } catch {
    return false;
  }
};

/**
 * After an update, files the older version read wrongly (e.g. a mutual-fund note read as a Thai stock note) pop up
 * here (checked once when the app opens), so they can be read again in one click, with one PDF password, from the PDFs already kept. Nothing to do on
 * the Review page. "Later" hides it for this visit only; the Review and Tax pages keep the same offer, and the next
 * import reads them again on its own. Always the user's own database, never the demo one.
 */
export function RereadDialog() {
  const { t } = useTranslation();
  const importing = useImportBusy((s) => s.busy);
  const [count, setCount] = useState(0);
  const { request, answer, ask } = usePasswordPrompt();
  const [later, setLater] = useState(laterThisVisit);
  const [state, setState] = useState<'idle' | 'busy' | { done: number; failed: number }>('idle');
  const finished = typeof state === 'object';

  // Asked once, when the app opens (right after an update reloads it), not on every database change: what an older
  // version read wrongly is already stored by then, and an import reads the same files again by itself. Skipped
  // altogether after "Later" in this visit.
  useEffect(() => {
    if (laterThisVisit()) return;
    let live = true;
    countOutdated(getRealDb()).then(
      (n) => live && setCount(n),
      () => undefined, // locked or unreadable database: no popup
    );
    return () => {
      live = false;
    };
  }, []);

  const close = () => {
    setLater(true);
    try {
      globalThis.sessionStorage?.setItem(LATER_KEY, '1');
    } catch {
      // Storage unavailable: it just comes back on the next page load.
    }
  };
  const run = async () => {
    setState('busy');
    try {
      const r = await rereadOutdated(getRealDb(), {
        onQueue: () => undefined,
        onState: () => undefined,
        askPassword: ask,
      });
      setState({ done: r.summary.ok + r.summary.warn + r.summary.error, failed: r.summary.skipped + r.summary.failed });
      setCount(0);
    } catch {
      setState({ done: 0, failed: count });
    }
  };

  // The password question takes the stage while it is open, so two dialogs never stack.
  const open = !later && !importing && !request && (count > 0 || finished);
  return (
    <>
      <Dialog
        open={open}
        title={t('rereadPopup.title')}
        description={finished ? undefined : t('rereadPopup.body', { count })}
        onClose={state === 'busy' ? undefined : close}
        closeLabel={t('rereadPopup.later')}
      >
        <div data-testid="reread-popup">
          {finished ? (
            <p className="text-sm" data-testid="reread-popup-done">
              {t('rereadPopup.done', { done: state.done, failed: state.failed })}
            </p>
          ) : null}
          <div className="mt-4 flex justify-end gap-2">
            {finished ? (
              <Button size="sm" onClick={close} data-testid="reread-popup-close">
                {t('rereadPopup.close')}
              </Button>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={state === 'busy'}
                  onClick={close}
                  data-testid="reread-popup-later"
                >
                  {t('rereadPopup.later')}
                </Button>
                <Button size="sm" disabled={state === 'busy'} onClick={() => void run()} data-testid="reread-popup-run">
                  {state === 'busy' ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <RefreshCw className="size-4" aria-hidden />
                  )}{' '}
                  {state === 'busy' ? t('rereadPopup.busy') : t('rereadPopup.button')}
                </Button>
              </>
            )}
          </div>
        </div>
      </Dialog>
      <PasswordDialog request={request} onAnswer={answer} />
    </>
  );
}
