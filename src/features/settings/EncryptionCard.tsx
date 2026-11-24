import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyRound, LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { getRealDb } from '@/db/dexie';
import { disableEncryption, enableEncryption, MIN_PASSPHRASE } from '@/db/encryption';
import { announceVaultChange, lockNow, useVault } from '@/app/vaultState';
import { useImportBusy } from '@/features/import/importBusy';

/**
 * Settings › encryption at rest (spec §9.3). Turning it on rewrites every row sealed; turning it off writes them back.
 * The passphrase is never stored, and a forgotten one cannot be recovered, so switching on needs an explicit
 * acknowledgement.
 */
export function EncryptionCard() {
  const { t } = useTranslation();
  const enabled = useVault((v) => v.enabled);
  const importing = useImportBusy((s) => s.busy);
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [ack, setAck] = useState(false);
  const [work, setWork] = useState<{ on: boolean; done: number; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState<boolean | null>(null);

  const short = pass.length > 0 && pass.length < MIN_PASSPHRASE;
  const mismatch = again.length > 0 && again !== pass;
  const canEnable = pass.length >= MIN_PASSPHRASE && again === pass && ack && !work && !importing;

  const run = async (on: boolean) => {
    setFailed(false);
    setDone(null);
    setWork({ on, done: 0, total: 1 });
    try {
      const progress = (done: number, total: number) => setWork({ on, done, total });
      // Other tabs reload as soon as the switch starts, so none of them writes into the rewrite.
      const opts = { onProgress: progress, onStarted: announceVaultChange };
      if (on) await enableEncryption(getRealDb(), pass, opts);
      else await disableEncryption(getRealDb(), opts);
      setPass('');
      setAgain('');
      setAck(false);
      useVault.getState().set({ enabled: on, status: 'open' });
      setDone(on);
    } catch {
      setFailed(true);
    } finally {
      setWork(null);
    }
  };

  return (
    <Card className="space-y-3" id="encryption" data-testid="encryption-card">
      <CardTitle className="flex items-center gap-2">
        <KeyRound className="size-5" aria-hidden /> {t('vault.card.title')}
      </CardTitle>
      <p className="text-sm" data-testid="encryption-status">
        {enabled ? t('vault.card.on') : t('vault.card.off')}
      </p>
      <p className="text-sm text-muted-foreground">{t('vault.card.how')}</p>
      {enabled ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={lockNow} disabled={!!work || importing} data-testid="encryption-lock">
            <LockKeyhole className="size-4" aria-hidden /> {t('vault.lockLabel')}
          </Button>
          <Button
            variant="danger"
            onClick={() => void run(false)}
            disabled={!!work || importing}
            data-testid="encryption-off"
          >
            {t('vault.card.disable')}
          </Button>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (canEnable) void run(true);
          }}
        >
          <label className="block text-sm">
            <span className="text-muted-foreground">{t('vault.card.new', { min: MIN_PASSPHRASE })}</span>
            <input
              type="password"
              autoComplete="new-password"
              className="mt-1 h-11 w-full rounded-lg border bg-background px-3"
              value={pass}
              onChange={(e) => setPass(e.target.value)}
              aria-invalid={short ? true : undefined}
              data-testid="encryption-pass"
            />
            {short && (
              <span className="mt-1.5 block text-xs text-danger">{t('vault.card.short', { min: MIN_PASSPHRASE })}</span>
            )}
          </label>
          <label className="block text-sm">
            <span className="text-muted-foreground">{t('vault.card.confirm')}</span>
            <input
              type="password"
              autoComplete="new-password"
              className="mt-1 h-11 w-full rounded-lg border bg-background px-3"
              value={again}
              onChange={(e) => setAgain(e.target.value)}
              aria-invalid={mismatch ? true : undefined}
              data-testid="encryption-again"
            />
            {mismatch && <span className="mt-1.5 block text-xs text-danger">{t('vault.card.mismatch')}</span>}
          </label>
          <p className="text-sm">
            <a className="text-primary underline" href="#backup" data-testid="encryption-backup-first">
              {t('vault.card.backupFirst')}
            </a>
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1 size-4"
              checked={ack}
              onChange={(e) => setAck(e.target.checked)}
              data-testid="encryption-ack"
            />
            <span>{t('vault.card.ack')}</span>
          </label>
          <p className="text-sm text-muted-foreground">{t('vault.card.managerTip')}</p>
          <Button type="submit" disabled={!canEnable} data-testid="encryption-on">
            {t('vault.card.enable')}
          </Button>
        </form>
      )}
      <p role="status" aria-live="polite" className="text-sm" data-testid="encryption-progress">
        {work && t(work.on ? 'vault.card.working' : 'vault.card.workingOff', { done: work.done, total: work.total })}
        {failed && <span className="text-danger">{t('vault.card.failed')}</span>}
        {!work && done !== null && (
          <span className="text-positive">{t(done ? 'vault.card.doneOn' : 'vault.card.doneOff')}</span>
        )}
      </p>
      <p className="text-xs text-muted-foreground">{t('vault.card.backupNote')}</p>
    </Card>
  );
}
