import { useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, EyeOff } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import type { PasswordRequest } from '@/import/coordinator';

interface PasswordDialogProps {
  request: PasswordRequest | null;
  onAnswer(password: string | null): void;
}

/** Spec §10.2 step 3. The value lives in component state only until submitted; nothing is persisted. */
export function PasswordDialog({ request, onAnswer }: PasswordDialogProps) {
  const { t } = useTranslation();
  const [value, setValue] = useState('');
  const [visible, setVisible] = useState(false);
  const other = request?.reason === 'OTHER';

  const submit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!value) return;
    const pw = value;
    setValue('');
    onAnswer(pw);
  };
  const skip = () => {
    setValue('');
    onAnswer(null);
  };

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => !open && skip()}
      title={other ? t('password.otherTitle') : t('password.title')}
      description={t('password.hint')}
    >
      <form onSubmit={submit} className="space-y-4" autoComplete="off">
        {request && (other || request.fileNames.length > 0) && (
          <ul
            className="max-h-28 overflow-auto rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground"
            aria-label={t('import.files')}
          >
            {other && (
              <li className="mb-1 font-medium">{t('password.otherBody', { count: request.fileNames.length })}</li>
            )}
            {request.fileNames.map((n) => (
              <li key={n} className="truncate">
                {n}
              </li>
            ))}
          </ul>
        )}
        <div>
          <label htmlFor="pdf-password" className="mb-1 block text-sm font-medium">
            {t('password.label')}
          </label>
          <div className="flex gap-2">
            <input
              id="pdf-password"
              name="pdf-password"
              type={visible ? 'text' : 'password'}
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-invalid={request?.reason === 'INCORRECT'}
              aria-describedby={request?.reason === 'INCORRECT' ? 'pdf-password-error' : undefined}
              className="h-11 w-full rounded-xl border bg-background px-3 tracking-widest"
            />
            <Button
              variant="secondary"
              aria-label={visible ? t('password.hide') : t('password.show')}
              onClick={() => setVisible((v) => !v)}
            >
              {visible ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
            </Button>
          </div>
          {request?.reason === 'INCORRECT' && (
            <p id="pdf-password-error" role="alert" className="mt-1 text-sm text-danger">
              {t('password.incorrect')}
            </p>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked disabled className="size-4" /> {t('password.useForBatch')}
        </label>
        <p className="text-xs text-muted-foreground">{t('password.notStored')}</p>
        <p className="text-xs text-muted-foreground">{t('password.weak')}</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={skip}>
            {other ? t('password.skipAll') : t('password.skip')}
          </Button>
          <Button type="submit" disabled={!value}>
            {t('password.submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
