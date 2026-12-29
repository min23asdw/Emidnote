import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { bumpDataRev } from '@/db/dataRev';
import type { EmidDB } from '@/db/dexie';
import { declinedId } from '@/domain/trustedSplits';
import { answerId, manualId, parseAnswers, ratioKeyFromText, ratioKeyOf } from '@/domain/corporateActions';
import type { StockSplit } from '@/domain/stockSplits';
import { BulkError, readMassiveKey, writeMassiveKey } from '@/features/experimental/massive';
import { fetchSplitsNow } from '@/features/experimental/massiveSplits';
import { readConsent, writeConsent } from '@/features/experimental/twelveData';
import { todayBangkok } from '@/domain/tax/w8ben';
import { readTaxSettings, updateTaxSettings } from '@/features/tax/taxStore';

const FIELD =
  'h-12 w-full rounded-xl border-2 bg-background px-3 text-base tabular-nums outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring';

interface Saved {
  id: string;
  symbol: string;
  /** The split day, or the sale day for an answer that has none. */
  day: string;
  /** "1:4", or null for a "no split" answer. */
  ratio: string | null;
  reverse: boolean;
}

/** Each saved answer with the exact id it is stored under, so removing it removes that entry. */
const asSaved = (ignored: readonly string[]): Saved[] =>
  ignored.flatMap((id) =>
    parseAnswers(new Set([id])).map((a) => ({
      id,
      symbol: a.symbol,
      day: a.splitDate ?? a.sellDate,
      ratio: a.ratio ? `${a.ratio.from}:${a.ratio.to}` : null,
      reverse: a.tag === 'REVERSE',
    })),
  );

/**
 * For when the app got it wrong: a split it never asked about can be entered here (stock, day, ratio), and any answer
 * saved so far (typed on a card, or filled in from the prices or Massive) can be taken back, which brings the question
 * back if it still applies. Reverse splits are not entered here: they are read from the monthly statement, which is
 * what says how many shares are left.
 */
export function SplitManual({
  db,
  onChanged,
  part,
}: {
  db: EmidDB;
  onChanged: () => void;
  /** `api` is the Massive key box (shown first, it is the easy way); `form` is the do-it-yourself form. */
  part: 'api' | 'form';
}) {
  const { t } = useTranslation();
  const [symbol, setSymbol] = useState('');
  const [day, setDay] = useState('');
  const [oldN, setOldN] = useState('1');
  const [newN, setNewN] = useState('');
  const [busy, setBusy] = useState(false);
  // The Massive part: every US split of about two years, of the stocks the user held before the split.
  const [apiKey, setApiKey] = useState(readMassiveKey);
  const [showKey, setShowKey] = useState(false);
  const [agreed, setAgreed] = useState(readConsent);
  const [fetched, setFetched] = useState<
    { kind: 'none' } | { kind: 'busy' } | { kind: 'ok'; rows: StockSplit[] } | { kind: 'error'; reason: string }
  >({ kind: 'none' });
  const today = todayBangkok();

  // Follows the database, so a save or a removal shows at once.
  const data = useLiveQuery(async () => {
    const [txs, settings] = await Promise.all([db.transactions.toArray(), readTaxSettings(db)]);
    return {
      symbols: [
        ...new Set(txs.filter((x) => !x.excludedReason && x.market === 'OFFSHORE' && !x.option).map((x) => x.symbol)),
      ].sort(),
      saved: asSaved(settings.ignoredCorporateActions),
    };
  }, [db]);
  const symbols = data?.symbols ?? [];
  const saved = data?.saved ?? [];

  const fetchReal = async () => {
    writeMassiveKey(apiKey);
    writeConsent(true);
    setFetched({ kind: 'busy' });
    try {
      const txs = await db.transactions.toArray();
      const got = await fetchSplitsNow(db, txs, apiKey.trim());
      // Forward splits of stocks bought before the split day (a stock first bought after it needs nothing).
      const bought = (symbol: string, before: string) =>
        txs.some((x) => x.symbol === symbol && !x.excludedReason && x.type === 'BUY' && x.tradeDate < before);
      setFetched({
        kind: 'ok',
        rows: got.filter((g) => g.to > g.from && bought(g.symbol, g.date)).sort((a, b) => a.date.localeCompare(b.date)),
      });
    } catch (e) {
      const kind = e instanceof BulkError ? e.kind : 'OTHER';
      setFetched({ kind: 'error', reason: ['KEY', 'LIMIT', 'NETWORK'].includes(kind) ? kind : 'OTHER' });
    }
  };

  const key = ratioKeyFromText(Number(oldN) === 1 ? newN : `${newN}/${oldN}`);
  const whole = (n: string) => /^\d{1,4}$/.test(n) && Number(n) >= 1;
  // "2 → 1": more old shares than new is a reverse split, saved with its day (no statement needed).
  const reverse = whole(oldN) && whole(newN) && Number(newN) < Number(oldN);
  const ratioOk = reverse || !!key;
  const valid = !!symbol && /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= today && ratioOk;

  const change = async (edit: (ids: string[]) => string[]) => {
    setBusy(true);
    try {
      await updateTaxSettings(db, (s) => ({ ignoredCorporateActions: edit(s.ignoredCorporateActions) }));
      await bumpDataRev(db);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid={`split-manual-${part}`}>
      {part === 'api' && (
        <div className="space-y-2 rounded-xl border-2 border-warn bg-warn/10 p-3" data-testid="manual-api">
          <h4 className="text-base font-semibold">{t('import.split.manual.apiTitle')}</h4>
          <p className="text-sm text-muted-foreground">{t('import.split.manual.apiWhy')}</p>
          <a
            href="https://massive.com"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline"
            data-testid="massive-link"
          >
            {t('import.split.manual.apiSignup')}
          </a>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1 basis-56">
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={t('import.split.fetch.keyLabel')}
                aria-label={t('import.split.fetch.keyLabel')}
                data-testid="manual-api-key"
                className={`${FIELD} pr-12`}
              />
              <button
                type="button"
                onClick={() => setShowKey(!showKey)}
                aria-label={t(showKey ? 'import.split.fetch.hide' : 'import.split.fetch.show')}
                className="absolute top-1/2 right-0.5 grid size-11 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted"
              >
                {showKey ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
              </button>
            </div>
            <Button
              className="min-h-12"
              disabled={!agreed || !apiKey.trim() || fetched.kind === 'busy'}
              onClick={() => void fetchReal()}
              data-testid="manual-api-go"
            >
              {t('import.split.manual.apiGo')}
            </Button>
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1 size-4 accent-[var(--color-primary)]"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
            />
            <span>{t('import.split.fetch.consent')}</span>
          </label>
          {fetched.kind === 'busy' && (
            <p className="text-sm text-muted-foreground">{t('import.split.fetch.running')}</p>
          )}
          {fetched.kind === 'error' && (
            <p className="text-sm text-danger">{t(`import.split.fetch.error.${fetched.reason}`)}</p>
          )}
          {fetched.kind === 'ok' && fetched.rows.length === 0 && (
            <p className="text-sm text-muted-foreground">{t('import.split.manual.apiNone')}</p>
          )}
          {fetched.kind === 'ok' && fetched.rows.length > 0 && (
            <ul className="space-y-1.5">
              {fetched.rows.map((g) => {
                const k = ratioKeyOf(g);
                const id = answerId(g.symbol, g.date, k, g.date);
                const has = saved.some((x) => x.id === id);
                return (
                  <li
                    key={g.id}
                    className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm"
                  >
                    <span className="min-w-0">
                      <span className="font-medium">{g.symbol}</span>{' '}
                      {t('import.split.manual.rowSplit', { from: g.from, to: g.to })}{' '}
                      <span className="text-muted-foreground">{g.date}</span>
                    </span>
                    <Button
                      variant="secondary"
                      className="min-h-11 shrink-0"
                      disabled={has || busy}
                      onClick={() => void change((ids) => [...new Set([...ids, id])])}
                    >
                      {t(has ? 'import.split.manual.applied' : 'import.split.manual.apply')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      {part === 'form' && (
        <>
          <h4 className="text-sm font-semibold">{t('import.split.manual.formTitle')}</h4>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm font-medium">
              {t('import.split.manual.symbol')}
              <select
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                className={FIELD}
                data-testid="manual-symbol"
              >
                <option value="">{t('import.split.manual.pick')}</option>
                {symbols.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm font-medium">
              {t('import.split.manual.day')}
              <input
                type="date"
                max={today}
                value={day}
                onChange={(e) => setDay(e.target.value)}
                className={FIELD}
                data-testid="manual-day"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-end gap-2 text-base">
            <label className="space-y-1 text-sm font-medium">
              {t('import.split.oldShares')}
              <input
                inputMode="numeric"
                value={oldN}
                onChange={(e) => setOldN(e.target.value)}
                className={`${FIELD} w-24 text-center`}
                data-testid="manual-old"
              />
            </label>
            <span className="pb-3">{t('import.split.manual.became')}</span>
            <label className="space-y-1 text-sm font-medium">
              {t('import.split.newShares')}
              <input
                inputMode="numeric"
                value={newN}
                onChange={(e) => setNewN(e.target.value)}
                placeholder="N"
                className={`${FIELD} w-24 text-center`}
                data-testid="manual-new"
              />
            </label>
            <span className="pb-3 text-sm text-muted-foreground">{t('import.split.shares')}</span>
            <Button
              className="ml-auto min-h-12"
              disabled={!valid || busy}
              data-testid="manual-save"
              onClick={() =>
                void change((ids) => [
                  ...new Set([
                    ...ids,
                    reverse
                      ? manualId(symbol, { from: Number(oldN), to: Number(newN) }, day)
                      : answerId(symbol, day, key!, day),
                  ]),
                ]).then(() => {
                  setDay('');
                  setNewN('');
                })
              }
            >
              {t('import.split.manual.save')}
            </Button>
          </div>
          {newN && !ratioOk && <p className="text-sm text-warn">{t('import.split.manual.badRatio')}</p>}

          {saved.some((x) => !x.ratio) && (
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">{t('import.split.manual.saved')}</h4>
              <ul className="space-y-1.5">
                {saved
                  .filter((x) => !x.ratio)
                  .map((x) => (
                    <li
                      key={x.id}
                      className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm"
                    >
                      <span className="min-w-0">
                        <span className="font-medium">{x.symbol}</span>{' '}
                        {x.ratio
                          ? t(x.reverse ? 'import.split.manual.rowReverse' : 'import.split.manual.rowSplit', {
                              from: x.ratio.split(':')[0],
                              to: x.ratio.split(':')[1],
                            })
                          : t('import.split.manual.rowNo')}{' '}
                        <span className="text-muted-foreground">{x.day}</span>
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void change((ids) => [
                            ...ids.filter((id) => id !== x.id),
                            // Taken back: a split from Massive is not applied again behind the user's back.
                            ...(!x.reverse && x.ratio ? [declinedId(x.symbol, x.day)] : []),
                          ])
                        }
                        aria-label={t('import.split.manual.remove', { symbol: x.symbol })}
                        className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-danger"
                      >
                        <Trash2 className="size-5" aria-hidden />
                      </button>
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
