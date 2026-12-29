import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { getDb } from '@/db/dexie';
import { clearAutoNew, readAutoNew } from '@/features/transactions/splitStore';

/**
 * Tells the user once that splits and reverse splits from Massive were put to use by themselves, since no question card
 * appears for those. "Got it" (or the close button) clears the list; the other button clears it and opens the Review
 * page, where the box "All splits the app uses" shows each one and lets it be edited. Held back while split questions
 * are open, so the two pop-ups never stack.
 */
export function MassiveSplitDialog({ hold }: { hold: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const db = getDb();
  const ids = useLiveQuery(() => readAutoNew(db), [db]);
  const count = ids?.length ?? 0;
  if (count <= 0) return null;
  const done = () => void clearAutoNew(db);
  return (
    <Dialog
      open={!hold}
      title={t('dash.massiveDialog.title')}
      description={t('dash.massiveDialog.body', { count })}
      onClose={done}
      closeLabel={t('app.close')}
    >
      <div className="flex flex-col gap-2 sm:flex-row-reverse">
        <Button
          data-testid="massive-dialog-go"
          className="min-h-12"
          onClick={() => {
            done();
            void navigate('/review');
          }}
        >
          {t('dash.massiveDialog.go')}
        </Button>
        <Button variant="secondary" className="min-h-12" onClick={done} data-testid="massive-dialog-ok">
          {t('dash.massiveDialog.ok')}
        </Button>
      </div>
    </Dialog>
  );
}
