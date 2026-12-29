import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';

const LATER_KEY = 'emidnote.split.later';

const laterThisVisit = (): boolean => {
  try {
    return globalThis.sessionStorage?.getItem(LATER_KEY) === '1';
  } catch {
    return false;
  }
};

/**
 * Pops up on the Dashboard when split questions are still open (new ones, or answers an update asks to be given again),
 * with one button straight to the Review page where the cards are. "Later" hides it for this visit only; the banner on
 * the Dashboard and the badge on the nav stay until the questions are answered.
 */
export function SplitDialog({ count }: { count: number }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [later, setLater] = useState(laterThisVisit);
  if (count <= 0) return null;
  const hide = () => {
    try {
      globalThis.sessionStorage?.setItem(LATER_KEY, '1');
    } catch {
      /* private mode: it just asks again next time */
    }
    setLater(true);
  };
  return (
    <Dialog
      open={!later}
      title={t('dash.splitDialog.title')}
      description={t('dash.splitDialog.body', { count })}
      onClose={hide}
      closeLabel={t('app.close')}
    >
      <div className="flex flex-col gap-2 sm:flex-row-reverse">
        <Button
          data-testid="split-dialog-go"
          className="min-h-12"
          onClick={() => {
            hide();
            void navigate('/review');
          }}
        >
          {t('dash.splitDialog.go')}
        </Button>
        <Button variant="secondary" className="min-h-12" onClick={hide}>
          {t('dash.splitDialog.later')}
        </Button>
      </div>
    </Dialog>
  );
}
