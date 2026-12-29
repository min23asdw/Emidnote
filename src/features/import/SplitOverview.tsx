import { useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Pencil, RotateCcw, Trash2, X } from 'lucide-react';
import { bumpDataRev } from '@/db/dataRev';
import type { EmidDB } from '@/db/dexie';
import {
  adjustForCorporateActions,
  answerId,
  parseAnswers,
  ratioKeyFromText,
  manualId,
  pinId,
  parseRatioKey,
  ratioKeyOf,
  reverseAnswerId,
  type CorporateAction,
} from '@/domain/corporateActions';
import { declinedId } from '@/domain/trustedSplits';
import { splitDayWarning, type SplitDayWarning } from '@/domain/splitDayCheck';
import type { ISODate } from '@/domain/types';
import { readAllSplits } from '@/features/transactions/splitStore';
import { readTaxSettings, updateTaxSettings } from '@/features/tax/taxStore';
import { todayBangkok } from '@/domain/tax/w8ben';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';

const FIELD =
  'h-12 w-full rounded-xl border-2 bg-background px-3 text-base tabular-nums outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring';

type Source = 'STATEMENT' | 'MASSIVE' | 'YOU';

interface Row {
  id: string;
  symbol: string;
  from: number;
  to: number;
  date: ISODate;
  uncertain: boolean;
  source: Source;
  /** Found by the app from a monthly statement (as opposed to an answer). */
  statement: boolean;
  /** The trades on the split day are still at the old price: the day may be a day off. */
  warn: SplitDayWarning | null;
  /** The stored strings that make this row (an answer, or the id of a statement split that can be turned off). */
  stored: string[];
}

interface TurnedOff {
  id: string;
  symbol: string;
  ratio: string;
  date: ISODate;
}

/** The stored answer strings that produce an action id (an answer is stored under the id it makes). */
const storedFor = (actionId: string, ignored: readonly string[]): string[] =>
  ignored.filter((s) => {
    if (s === actionId) return true;
    const a = parseAnswers(new Set([s]))[0];
    if (!a) return false;
    return (
      (a.tag === 'ANSWER' && a.ratio
        ? answerId(a.symbol, a.sellDate, ratioKeyOf(a.ratio), a.splitDate) === actionId
        : false) ||
      (a.tag === 'REVERSE' && reverseAnswerId(a.symbol, a.sellDate, a.key) === actionId)
    );
  });

/**
 * Every split and reverse split the app is using right now, wherever it came from (a monthly statement, Massive, or
 * the user), so a wrong one can be switched off or taken back, and one that was switched off can be turned on again.
 * To change a ratio or a day, remove the row and enter the right one in the box below.
 */
export function SplitOverview({
  db,
  onChanged,
  top,
  bottom,
}: {
  db: EmidDB;
  onChanged: () => void;
  /** Shown first inside the box (the Massive key: the easy way). */
  top?: ReactNode;
  /** Shown last (adding a split by hand). */
  bottom?: ReactNode;
}) {
  const { t } = useTranslation();
  const data = useLiveQuery(async () => {
    const [txs, docs, settings, all] = await Promise.all([
      db.transactions.toArray(),
      db.documents.where('docType').equals('OFFSHORE_MONTHLY_STATEMENT').toArray(),
      readTaxSettings(db),
      readAllSplits(db),
    ]);
    const ignored = settings.ignoredCorporateActions;
    const statements = docs.filter((d) => d.statement?.holdings && !d.ignoredAt).map((d) => d.statement!);
    const offshore = txs.filter((x) => !x.excludedReason && x.market === 'OFFSHORE');
    const actions = adjustForCorporateActions(statements, offshore, new Set(ignored)).actions.filter(
      (a): a is CorporateAction & { split: NonNullable<CorporateAction['split']> } => a.kind === 'SPLIT' && !!a.split,
    );
    const massive = new Set(all.filter((s) => s.source === 'massive').map((s) => `${s.symbol}|${s.date}`));
    const rows: Row[] = actions.map((a) => {
      const stored = storedFor(a.id, ignored);
      const fromStatement = a.id.startsWith('SPLIT|');
      return {
        id: a.id,
        symbol: a.symbol,
        from: a.split.from,
        to: a.split.to,
        date: a.date,
        uncertain: a.uncertain,
        // A split dated by Massive's own day is Massive's, even when a statement's share count is what found it.
        source: massive.has(`${a.symbol}|${a.date}`) ? 'MASSIVE' : fromStatement ? 'STATEMENT' : 'YOU',
        statement: fromStatement,
        warn: splitDayWarning(offshore, a.symbol, a.split, a.date),
        stored: fromStatement ? [a.id] : stored,
      };
    });
    const off: TurnedOff[] = ignored
      .filter((s) => s.startsWith('SPLIT|'))
      .flatMap((s) => {
        const [, symbol, ratio, date] = s.split('|');
        return symbol && ratio && date ? [{ id: s, symbol, ratio, date }] : [];
      });
    return { rows: rows.sort((x, y) => x.date.localeCompare(y.date) || x.symbol.localeCompare(y.symbol)), off };
  }, [db]);

  // The row being edited: a split's two sides and its day, as typed.
  const [edit, setEdit] = useState<{ id: string; oldN: string; newN: string; day: string } | null>(null);
  if (!data) return null;

  const change = async (edit: (ids: string[]) => string[]) => {
    await updateTaxSettings(db, (s) => ({ ignoredCorporateActions: edit(s.ignoredCorporateActions) }));
    await bumpDataRev(db);
    onChanged();
  };
  const today = todayBangkok();
  const rowsById = new Map(data.rows.map((r) => [r.id, r]));
  const whole = (n: string) => /^\d{1,4}$/.test(n) && Number(n) >= 1;
  const editKey = edit ? ratioKeyFromText(Number(edit.oldN) === 1 ? edit.newN : `${edit.newN}/${edit.oldN}`) : null;
  const editRow = edit ? rowsById.get(edit.id) : undefined;
  // A reverse split keeps the ratio the statement gives; only its day can be changed.
  const reverseEdit = !!editRow && editRow.from > editRow.to && !editRow.id.startsWith('MANUAL|');
  // Typed by hand, "2 → 1" is a reverse split (more old shares than new), saved with its day.
  const typedReverse = !!edit && whole(edit.oldN) && whole(edit.newN) && Number(edit.newN) < Number(edit.oldN);
  const editOk =
    !!edit && (reverseEdit || !!editKey || typedReverse) && /^\d{4}-\d{2}-\d{2}$/.test(edit.day) && edit.day <= today;
  // Editing = taking the old one away (a statement split is switched off, an answer is deleted) and saving the corrected
  // one as the user's own answer. A split from Massive is also marked taken back, so it does not come back by itself.
  const PIN = /^PIN\|([^|]+)\|(\d+):(\d+)\|/;
  /**
   * Gives a row the user's ratio and day. A reverse split a statement or Massive found keeps its ratio, so only its day
   * is pinned (the pin saved last wins); anything else is replaced by the user's own entry. A split from Massive is also
   * marked taken back, so it does not come back by itself.
   */
  const apply = (r: Row, day: ISODate, from: number, to: number) => {
    const lockedReverse = r.from > r.to && !r.id.startsWith('MANUAL|');
    return lockedReverse
      ? change((ids) => [
          ...ids.filter((id) => {
            const m = PIN.exec(id);
            return !(m && m[1] === r.symbol && Number(m[2]) * r.to === Number(m[3]) * r.from);
          }),
          ...(r.source === 'MASSIVE' ? [declinedId(r.symbol, r.date)] : []),
          pinId(r.symbol, { from: r.from, to: r.to }, day),
        ])
      : change((ids) => [
          ...ids.filter((id) => !r.stored.includes(id) || r.statement),
          ...(r.statement ? [r.id] : []),
          ...(r.source === 'MASSIVE' ? [declinedId(r.symbol, r.date)] : []),
          to < from ? manualId(r.symbol, { from, to }, day) : answerId(r.symbol, day, ratioKeyOf({ from, to }), day),
        ]);
  };
  const save = (r: Row) => {
    const key = editKey;
    const ratio = key ? parseRatioKey(key) : null;
    // The typed ratio, reduced; a reverse split is the two whole numbers as typed.
    const from = typedReverse ? Number(edit!.oldN) : (ratio?.from ?? r.from);
    const to = typedReverse ? Number(edit!.newN) : (ratio?.to ?? r.to);
    return apply(r, edit!.day, from, to).then(() => setEdit(null));
  };
  const shift = (r: Row) => apply(r, r.warn!.nextDay, r.from, r.to);
  const remove = (r: Row) =>
    change((ids) => [
      // A statement split is switched off (kept in the list, so it can be turned on again); an answer is deleted.
      ...ids.filter((id) => !r.stored.includes(id) || r.statement),
      ...(r.statement ? [r.id] : r.from < r.to ? [declinedId(r.symbol, r.date)] : []),
    ]);

  return (
    <details
      className="group overflow-hidden rounded-card border-2 border-warn bg-warn/15 shadow-sm"
      aria-labelledby="split-all-title"
      data-testid="split-overview"
    >
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
        <span id="split-all-title" className="text-base font-semibold sm:text-lg">
          {t('import.split.all.title', { count: data.rows.length })}
        </span>
        <ChevronDown className="size-6 shrink-0 transition group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-3 border-t-2 border-warn/40 bg-card px-4 py-4">
        {top}
        <p className="text-sm text-muted-foreground">{t('import.split.all.intro')}</p>
        <ul className="space-y-1.5">
          {data.rows.map((r) => {
            const editing = edit?.id === r.id;
            const canEdit = true;
            const label = t(r.statement ? 'import.split.all.turnOff' : 'import.split.manual.remove', {
              symbol: r.symbol,
            });
            return (
              <li key={r.id} className="space-y-2 rounded-xl border px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 space-y-0.5">
                    <span className="block">
                      <span className="font-medium">{r.symbol}</span>{' '}
                      {t(r.from > r.to ? 'import.split.manual.rowReverse' : 'import.split.manual.rowSplit', {
                        from: r.from,
                        to: r.to,
                      })}{' '}
                      <span className="text-muted-foreground">{r.date}</span>
                    </span>
                    <span className="flex flex-wrap gap-1.5 text-xs">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium',
                          r.source === 'MASSIVE' && 'bg-primary text-primary-foreground',
                          r.source === 'YOU' && 'bg-muted text-foreground',
                          r.source === 'STATEMENT' && 'border border-dashed border-warn bg-warn/10',
                        )}
                      >
                        {r.source === 'MASSIVE' && <Check className="size-3.5" aria-hidden />}
                        {t(`import.split.all.source.${r.source}`)}
                      </span>
                      {r.uncertain && (
                        <span className="rounded-full bg-warn/15 px-2 py-0.5">{t('import.split.all.uncertain')}</span>
                      )}
                    </span>
                  </span>
                  <span className="flex shrink-0">
                    {canEdit && !editing && (
                      <button
                        type="button"
                        onClick={() => setEdit({ id: r.id, oldN: String(r.from), newN: String(r.to), day: r.date })}
                        aria-label={t('import.split.all.edit', { symbol: r.symbol })}
                        title={t('import.split.all.edit', { symbol: r.symbol })}
                        className="grid size-11 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-primary"
                      >
                        <Pencil className="size-5" aria-hidden />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void remove(r)}
                      aria-label={label}
                      title={label}
                      className="grid size-11 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-danger"
                    >
                      <Trash2 className="size-5" aria-hidden />
                    </button>
                  </span>
                </div>
                {r.warn && !editing && (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warn/15 px-3 py-2 text-xs"
                    data-testid="split-day-warn"
                  >
                    <span className="min-w-0 flex-1">
                      {t('import.split.all.dayWarn', {
                        count: r.warn.count,
                        price: r.warn.before,
                        day: r.warn.nextDay,
                      })}
                    </span>
                    <Button variant="secondary" className="min-h-11 shrink-0" onClick={() => void shift(r)}>
                      {t('import.split.all.dayShift', { day: r.warn.nextDay })}
                    </Button>
                  </div>
                )}
                {editing && edit && (
                  <div className="flex flex-wrap items-end gap-2 border-t pt-2" data-testid="split-edit">
                    <label className="space-y-1 text-xs font-medium">
                      {t('import.split.oldShares')}
                      <input
                        inputMode="numeric"
                        value={edit.oldN}
                        disabled={reverseEdit}
                        onChange={(e) => setEdit({ ...edit, oldN: e.target.value })}
                        className={`${FIELD} w-20 text-center`}
                      />
                    </label>
                    <label className="space-y-1 text-xs font-medium">
                      {t('import.split.manual.became')}
                      <input
                        inputMode="numeric"
                        value={edit.newN}
                        disabled={reverseEdit}
                        onChange={(e) => setEdit({ ...edit, newN: e.target.value })}
                        className={`${FIELD} w-20 text-center`}
                      />
                    </label>
                    <label className="min-w-40 flex-1 space-y-1 text-xs font-medium">
                      {t('import.split.manual.day')}
                      <input
                        type="date"
                        max={today}
                        value={edit.day}
                        onChange={(e) => setEdit({ ...edit, day: e.target.value })}
                        className={FIELD}
                      />
                    </label>
                    <Button
                      className="min-h-12"
                      disabled={!editOk}
                      onClick={() => void save(r)}
                      data-testid="split-edit-save"
                    >
                      <Check className="size-5" aria-hidden /> {t('import.split.all.save')}
                    </Button>
                    <Button variant="secondary" className="min-h-12" onClick={() => setEdit(null)}>
                      <X className="size-5" aria-hidden /> {t('import.split.all.cancel')}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {data.off.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <h4 className="text-sm font-semibold">{t('import.split.all.off')}</h4>
            <ul className="space-y-1.5">
              {data.off.map((o) => (
                <li
                  key={o.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-dashed px-3 py-2 text-sm"
                >
                  <span className="min-w-0 text-muted-foreground">
                    <span className="font-medium text-foreground">{o.symbol}</span> {o.ratio.replace(':', ' → ')}{' '}
                    {o.date}
                  </span>
                  <button
                    type="button"
                    onClick={() => void change((ids) => ids.filter((id) => id !== o.id))}
                    aria-label={t('import.split.all.turnOn', { symbol: o.symbol })}
                    title={t('import.split.all.turnOn', { symbol: o.symbol })}
                    className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-primary"
                  >
                    <RotateCcw className="size-5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {bottom}
      </div>
    </details>
  );
}
