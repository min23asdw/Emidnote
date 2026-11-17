import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { getRealDb } from '@/db/dexie';
import { unlock } from '@/db/encryption';
import { checkVault, useVault } from './vaultState';
import { isWipeConfirmed, WIPE_WORD } from '@/lib/wipeConfirm';
import { wipeEverything } from './wipe';

/**
 * Nothing that reads the database renders until the vault is open (spec §9.3): with encryption on, every query
 * would fail with LockedError while the key is missing.
 */
export function VaultGate({ children }: { children: ReactNode }) {
  const status = useVault((s) => s.status);
  useEffect(() => {
    void checkVault();
  }, []);
  if (status === 'checking') return null;
  if (status === 'locked' || status === 'corrupt') return <LockScreen corrupt={status === 'corrupt'} />;
  return children;
}

function LockScreen({ corrupt }: { corrupt: boolean }) {
  const { t } = useTranslation();
  const [pass, setPass] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'wrong'>('idle');
  const [progress, setProgress] = useState<string | null>(null);
  const [forgot, setForgot] = useState(corrupt);
  const [confirm, setConfirm] = useState('');

  const submit = async (e: { preventDefault(): void }) => {
    e.preventDefault();
    if (!pass || state === 'busy') return;
    setState('busy');
    let ok: boolean;
    try {
      ok = await unlock(getRealDb(), pass, (done, total) => setProgress(t('vault.resume', { done, total })));
    } catch {
      // An IndexedDB or WebCrypto failure, not a wrong passphrase: give the form back instead of a stuck button.
      setProgress(null);
      return setState('idle');
    }
    setPass('');
    if (!ok) return setState('wrong');
    // Unlocking may have finished an interrupted switch-off: read the vault again rather than assume it is on.
    await checkVault();
  };

  const wipe = async () => {
    await wipeEverything();
    location.assign('/');
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4" id="main">
      <Card className="w-full space-y-4" data-testid="lock-screen">
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="size-5" aria-hidden /> {t('vault.title')}
        </CardTitle>
        <p className="text-sm text-muted-foreground">{corrupt ? t('vault.corrupt') : t('vault.lead')}</p>
        {!corrupt && (
          <form className="space-y-3" onSubmit={(e) => void submit(e)}>
            <label className="block text-sm">
              <span className="text-muted-foreground">{t('vault.passphrase')}</span>
              <input
                type="password"
                autoComplete="current-password"
                autoFocus
                className="mt-0.5 h-11 w-full rounded-lg border bg-background px-3"
                value={pass}
                onChange={(e) => {
                  setPass(e.target.value);
                  if (state === 'wrong') setState('idle');
                }}
                aria-invalid={state === 'wrong' ? true : undefined}
                aria-describedby={state === 'wrong' ? 'vault-wrong' : undefined}
                data-testid="vault-pass"
              />
            </label>
            {state === 'wrong' && (
              <p id="vault-wrong" role="alert" className="text-sm font-medium text-danger" data-testid="vault-wrong">
                {t('vault.wrong')}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={!pass || state === 'busy'} data-testid="vault-unlock">
              {state === 'busy' ? (progress ?? t('vault.unlocking')) : t('vault.unlock')}
            </Button>
          </form>
        )}
        <details open={forgot} onToggle={(e) => setForgot(e.currentTarget.open)} className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">{t('vault.forgot')}</summary>
          <div className="mt-2 space-y-2">
            <p>{t('vault.forgotBody', { word: WIPE_WORD })}</p>
            <input
              className="h-11 w-full rounded-lg border bg-background px-3"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              aria-label={t('settings.wipeConfirm', { word: WIPE_WORD })}
              autoCapitalize="characters"
              autoComplete="off"
              data-testid="vault-wipe-confirm"
            />
            <Button
              variant="danger"
              disabled={!isWipeConfirmed(confirm)}
              onClick={() => void wipe()}
              data-testid="vault-wipe"
            >
              {t('vault.wipe')}
            </Button>
          </div>
        </details>
      </Card>
      {/* The first screen with encryption on, so it carries the same disclaimer as the Layout footer. */}
      <p className="text-center text-xs text-muted-foreground">{t('app.disclaimer')}</p>
    </main>
  );
}
