import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { RefreshCw } from 'lucide-react';
import { getDb } from '@/db/dexie';
import { Button } from '@/components/ui/button';
import { PasswordDialog } from '@/features/import/PasswordDialog';
import { outdatedStored, rereadOutdated } from '@/features/import/importService';
import { usePasswordPrompt } from '@/features/review/usePasswordPrompt';
import { Note } from './ui';

/**
 * M9 (user feedback): statements stored by an older parser are read again from the PDFs already kept, after one
 * password prompt; no file has to be picked again. The next import does the same on its own, with its own password.
 * Hidden when there is nothing to re-read.
 */
export function RereadStatements({ testId = 'reread' }: { testId?: string }) {
  const { t } = useTranslation();
  const count = useLiveQuery(async () => (await outdatedStored(getDb())).length);
  const { request, answer, ask } = usePasswordPrompt();
  const [state, setState] = useState<'idle' | 'busy' | { done: number; failed: number }>('idle');

  if (!count && typeof state !== 'object') return null;
  const run = async () => {
    setState('busy');
    try {
      const r = await rereadOutdated(getDb(), { onQueue: () => undefined, onState: () => undefined, askPassword: ask });
      setState({
        done: r.summary.ok + r.summary.warn + r.summary.error,
        failed: r.summary.skipped + r.summary.failed,
      });
    } catch {
      setState({ done: 0, failed: count ?? 0 });
    }
  };
  return (
    <div data-testid={testId}>
      {typeof state === 'object' ? (
        <Note tone={state.failed ? 'warn' : 'info'} testId={`${testId}-done`}>
          {t('tax.reread.done', { done: state.done, failed: state.failed })}
        </Note>
      ) : (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-warn/20 p-3 text-sm">
          <span className="min-w-0 flex-1">{t('tax.reread.text', { count })}</span>
          <Button size="sm" disabled={state === 'busy'} onClick={() => void run()} data-testid={`${testId}-button`}>
            <RefreshCw className="size-4" aria-hidden />{' '}
            {state === 'busy' ? t('tax.reread.busy') : t('tax.reread.button')}
          </Button>
        </div>
      )}
      <PasswordDialog request={request} onAnswer={answer} />
    </div>
  );
}
