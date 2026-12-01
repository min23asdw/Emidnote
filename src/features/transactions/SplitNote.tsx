import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Split, Trash2 } from 'lucide-react';
import { getDb } from '@/db/dexie';
import { isReverse, ratioLabel, splitAdjustment, type StockSplit } from '@/domain/stockSplits';
import type { DecStr } from '@/domain/types';
import type { TxRow } from '@/export/txRows';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/format';
import { useShownDec } from '@/app/useShownDec';
import { addManualSplit, removeManualSplit } from './splitStore';
import { useRowSplit, useSymbolSplits } from './useStockSplits';

type Locale = 'th' | 'en';

/** "8:1 split (20 Nov 2026)" for each split, joined. */
function useEventsText(locale: Locale): (splits: readonly StockSplit[]) => string {
  const { t } = useTranslation();
  return (splits) =>
    splits
      .map((s) =>
        t(isReverse(s) ? 'tx.split.reverse' : 'tx.split.forward', {
          ratio: ratioLabel(s),
          date: formatDate(s.date, locale),
        }),
      )
      .join(', ');
}

/**
 * A price cell. The note's price stays the number shown; a later split adds a marker whose tooltip gives the price
 * in today's shares (the row height is fixed, so there is no room for a second line).
 */
export function PriceCell({
  row,
  value,
  places,
  locale,
}: {
  row: TxRow;
  value: DecStr;
  places?: number;
  locale: Locale;
}) {
  const { t } = useTranslation();
  const dec = useShownDec('real');
  const events = useEventsText(locale);
  const shown = dec(value, places);
  const adj = useRowSplit(row);
  if (!adj) return <>{shown}</>;
  const price = splitAdjustment(adj.splits, row.tradeDate, value, row.units)?.price ?? adj.price;
  const hint = t('tx.split.cellHint', { price: dec(price, places), events: events(adj.splits) });
  return (
    <span className="inline-flex items-center gap-1" title={hint} data-testid="split-marker">
      <Split className="size-3 shrink-0 text-info" aria-hidden />
      <span className="sr-only">{hint}</span>
      {shown}
    </span>
  );
}

/** Detail sheet: the trade in today's shares, the symbol's splits, and a form to record one. */
export function SplitSection({ row, locale }: { row: TxRow; locale: Locale }) {
  const { t } = useTranslation();
  const dec = useShownDec('real');
  const events = useEventsText(locale);
  const adj = useRowSplit(row);
  const splits = useSymbolSplits(row.symbol);
  const [open, setOpen] = useState(false);
  if (row.instrument !== 'STOCK') return null;

  return (
    <section className="space-y-2 text-sm" data-testid="tx-split">
      {adj && (
        <div className="rounded-xl bg-info/10 p-3">
          <p className="font-medium">
            {t('tx.split.adjusted', {
              price: dec(adj.price, 4),
              ccy: row.currency,
              units: dec(adj.units, 7),
            })}
          </p>
          <p className="text-muted-foreground">
            {t('tx.split.after', { events: events(adj.splits) })} {t('tx.split.note')}
          </p>
        </div>
      )}

      {splits.length > 0 && (
        <ul className="space-y-1" aria-label={t('tx.split.title', { symbol: row.symbol })}>
          {splits.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2">
              <span>
                {events([s])}{' '}
                <span className="text-xs text-muted-foreground">
                  · {t(s.source === 'manual' ? 'tx.split.sourceManual' : 'tx.split.sourceMassive')}
                </span>
              </span>
              {s.source === 'manual' && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t('tx.split.remove')}
                  title={t('tx.split.remove')}
                  onClick={() => void removeManualSplit(getDb(), s.id)}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {open ? (
        <SplitForm symbol={row.symbol} onDone={() => setOpen(false)} />
      ) : (
        <Button variant="secondary" size="sm" onClick={() => setOpen(true)} data-testid="split-add">
          <Split className="mr-1 size-4" aria-hidden />
          {t('tx.split.add', { symbol: row.symbol })}
        </Button>
      )}
    </section>
  );
}

const field = 'h-11 w-full rounded-xl border bg-background px-3 text-sm';
const WHOLE = /^\d{0,6}$/;

function SplitForm({ symbol, onDone }: { symbol: string; onDone(): void }) {
  const { t } = useTranslation();
  const [date, setDate] = useState('');
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: { preventDefault(): void }) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await addManualSplit(getDb(), { symbol, date, from: Number(from), to: Number(to) });
      onDone();
    } catch {
      setError(t('tx.split.invalid'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="space-y-2 rounded-xl border p-3" onSubmit={(e) => void submit(e)} data-testid="split-form">
      <label className="block">
        <span className="text-xs text-muted-foreground">{t('tx.split.date')}</span>
        <input type="date" required className={field} value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="text-xs text-muted-foreground">{t('tx.split.from')}</span>
          <input
            required
            inputMode="numeric"
            className={field}
            value={from}
            onChange={(e) => WHOLE.test(e.target.value) && setFrom(e.target.value)}
          />
        </label>
        <label className="block">
          <span className="text-xs text-muted-foreground">{t('tx.split.to')}</span>
          <input
            required
            inputMode="numeric"
            className={field}
            value={to}
            onChange={(e) => WHOLE.test(e.target.value) && setTo(e.target.value)}
          />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">{t('tx.split.formHint')}</p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {t('tx.split.save')}
        </Button>
        <Button variant="ghost" size="sm" onClick={onDone}>
          {t('tx.split.cancel')}
        </Button>
      </div>
    </form>
  );
}
