import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ColumnFiltersState } from '@tanstack/react-table';
import { ChevronDown, X } from 'lucide-react';
import { columnByKey } from '@/export/columns';
import type { TxRow } from '@/export/txRows';
import { cn } from '@/lib/cn';
import { RangeFilter } from './RangeFilter';
import { emptyFilter, isEmptyFilter, matchesFilter, type FilterValue } from './filters';

interface FilterPanelProps {
  base: readonly TxRow[];
  filters: ColumnFiltersState;
  setFilters(f: ColumnFiltersState): void;
  /** Rows the view shows now, and rows in scope before the column filters: the header tells how much is left. */
  shown: number;
  total: number;
}

type Key = keyof TxRow & string;

/**
 * What most people narrow by, in the order they reach for it: when, which trades, how much. Every filterable column
 * is here whether or not it is on screen; the rarer ones sit behind "more". Market and kind of holding are the chips
 * above the table.
 */
const CHOICES: Key[] = ['type', 'currency', 'check'];
const FIND: Key[] = ['tradeDate', 'symbol', 'orderId'];
const AMOUNTS: Key[] = ['units', 'effectivePrice', 'grossThb', 'feeCcy', 'totalThb'];
const MAIN: Key[] = [...CHOICES, ...FIND, ...AMOUNTS];
const MORE: Key[] = [
  'settlementDate',
  'taxInvoiceNo',
  'fileName',
  'exchangeMic',
  'unitPrice',
  'grossCcy',
  'feeThb',
  'whtCcy',
  'whtThb',
  'totalCcy',
  'impliedFx',
];

/** The box of one field: its padding is taken back by the margin, so the layout does not move when it lights up. */
const box = (on: boolean) =>
  cn('-m-2 min-w-0 rounded-lg p-2', on && 'bg-primary/10 ring-1 ring-primary/25');
const field = 'h-8 w-full min-w-0 rounded-md border bg-background px-2 text-sm';
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Ready-made ranges for the date filter, from today's date. */
export function datePresets(today: Date): { id: string; from: string; to: string }[] {
  const y = today.getFullYear();
  const back = (days: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() - days);
    return iso(d);
  };
  const yearBack = new Date(today);
  yearBack.setFullYear(y - 1);
  return [
    { id: 'thisYear', from: `${y}-01-01`, to: iso(today) },
    { id: 'lastYear', from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
    { id: 'days90', from: back(90), to: iso(today) },
    { id: 'months12', from: iso(yearBack), to: iso(today) },
  ];
}

export function FilterPanel({ base, filters, setFilters, shown, total }: FilterPanelProps) {
  const { t } = useTranslation();
  /**
   * Rows a column's own control should describe: those that pass every OTHER filter (chips above the table, other
   * fields), so the histogram and the choices follow what is on screen, while its own filter never shrinks them.
   * Results are kept by what they depend on (the other filters' values), so moving one handle leaves every other
   * column's rows and histogram as they were and costs one pass over the rows for the filter that moved.
   */
  const memo = useMemo(
    () => ({
      masks: new Map<string, Uint8Array>(),
      scopes: new Map<string, readonly TxRow[]>(),
      numbers: new Map<string, number[]>(),
    }),
    [base],
  );
  const scope = (key: Key): readonly TxRow[] => {
    const others = filters.filter((f) => f.id !== key && !isEmptyFilter(f.value as FilterValue));
    if (others.length === 0) return base;
    const sig = others.map((f) => `${f.id}=${JSON.stringify(f.value)}`).join('|');
    const hit = memo.scopes.get(sig);
    if (hit) return hit;
    const masks = others.map((f) => {
      const id = `${f.id}=${JSON.stringify(f.value)}`;
      let m = memo.masks.get(id);
      if (!m) {
        m = new Uint8Array(base.length);
        const fv = f.value as FilterValue;
        for (let i = 0; i < base.length; i++) m[i] = matchesFilter(base[i]![f.id as Key], fv) ? 1 : 0;
        memo.masks.set(id, m);
      }
      return m;
    });
    const rows = base.filter((_, i) => masks.every((m) => m[i] === 1));
    memo.scopes.set(sig, rows);
    // A drag makes a new value at every step; keep the cache to the last few.
    for (const cache of [memo.masks, memo.scopes, memo.numbers]) {
      while (cache.size > 24) cache.delete(cache.keys().next().value!);
    }
    return rows;
  };

  const [moreShown, setMoreOpen] = useState(() =>
    MORE.some((k) => !isEmptyFilter(filters.find((f) => f.id === k)?.value as FilterValue | undefined)),
  );
  const options = (() => {
    const out = new Map<string, string[]>();
    for (const key of moreShown ? ['type', 'currency', 'check', 'exchangeMic'] : ['type', 'currency', 'check']) {
      out.set(key, [...new Set(scope(key as Key).map((r) => String(r[key as Key] ?? '')))].filter(Boolean).sort());
    }
    return out;
  })();

  // The numbers of each amount column, for its histogram: only worked out when a range is shown. The same array
  // comes back while the rows behind it are the same, so the histogram is not drawn again for nothing.
  const numbers = (key: Key): number[] => {
    const rows = scope(key);
    const id = `${key}@${rows.length}@${rows === base ? 'all' : filters.filter((f) => f.id !== key).map((f) => JSON.stringify(f.value)).join('|')}`;
    let xs = memo.numbers.get(id);
    if (!xs) {
      xs = [];
      for (const r of rows) {
        const raw = r[key];
        if (raw === null || raw === undefined || raw === '') continue;
        const n = Number(raw);
        if (Number.isFinite(n)) xs.push(n);
      }
      memo.numbers.set(id, xs);
    }
    return xs;
  };

  const value = (key: Key): FilterValue =>
    (filters.find((f) => f.id === key)?.value as FilterValue | undefined) ?? emptyFilter(columnByKey.get(key)!.kind);
  const active = (key: Key) => !isEmptyFilter(filters.find((f) => f.id === key)?.value as FilterValue | undefined);
  const set = (key: Key, v: FilterValue) =>
    setFilters([...filters.filter((f) => f.id !== key), ...(isEmptyFilter(v) ? [] : [{ id: key, value: v }])]);
  const clear = (key: Key) => setFilters(filters.filter((f) => f.id !== key));

  const used = [...MAIN, ...MORE].filter(active).length;
  const presets = useMemo(() => datePresets(new Date()), []);

  const clearButton = (key: Key, label: string) => (
    <button
      type="button"
      className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-full bg-primary pr-1.5 pl-2.5 text-xs font-medium text-primary-foreground hover:bg-primary/85"
      aria-label={t('tx.filter.clearField', { name: label })}
      title={t('tx.filter.clearField', { name: label })}
      onClick={() => clear(key)}
    >
      {t('tx.filter.clear')}
      <X className="size-3.5" aria-hidden />
    </button>
  );
  /** The small label above a control, with the clear button while the field filters. */
  const caption = (key: Key, label: string, extra?: ReactNode) => (
    <div className="mb-1.5 flex h-5 items-center gap-1">
      <span className={cn('truncate text-xs', active(key) ? 'font-medium text-primary' : 'text-muted-foreground')}>
        {label}
      </span>
      {extra && <div className="ml-auto flex min-w-0 gap-1">{extra}</div>}
      {active(key) && <span className={extra ? 'shrink-0' : 'ml-auto'}>{clearButton(key, label)}</span>}
    </div>
  );
  const cell = (key: Key, body: ReactNode, span = false) => (
    <div key={key} className={cn(box(active(key)), span && 'md:col-span-2')} data-testid={`filter-${key}`} data-active={active(key) || undefined}>
      {body}
    </div>
  );
  const chip = (on: boolean, label: string, onClick: () => void) => (
    <button
      key={label}
      type="button"
      aria-pressed={on}
      className={cn(
        'min-h-7 rounded-full border px-3 text-xs',
        on ? 'border-primary bg-primary/12 font-medium text-primary' : 'hover:bg-muted',
      )}
      onClick={onClick}
    >
      {label}
    </button>
  );

  const render = (key: Key): ReactNode => {
    const kind = columnByKey.get(key)?.kind;
    const label = t(`tx.col.${key}`);
    const v = value(key);
    if (v.kind === 'date') {
      const bound = (side: 'from' | 'to') => (
        <input
          type="date"
          className={cn(field, 'text-xs')}
          aria-label={`${label} ${t(`tx.filter.${side}`)}`}
          value={v[side] ?? ''}
          onChange={(e) => set(key, { ...v, [side]: e.target.value })}
        />
      );
      return cell(
        key,
        <>
          {caption(
            key,
            label,
            key === 'tradeDate' &&
              presets.map((p) => chip(v.from === p.from && v.to === p.to, t(`tx.filter.preset.${p.id}`), () =>
                set(key, { kind: 'date', from: p.from, to: p.to }),
              )),
          )}
          <div className="flex items-center gap-1.5">
            {bound('from')}
            <span aria-hidden className="text-muted-foreground">
              –
            </span>
            {bound('to')}
          </div>
        </>,
        true,
      );
    }
    if (v.kind === 'num' && kind === 'num')
      return cell(
        key,
        <RangeFilter
          values={numbers(key)}
          places={columnByKey.get(key)?.places ?? 2}
          label={label}
          value={v}
          onChange={(next) => set(key, next)}
          head={
            <span className={cn('truncate text-xs', active(key) ? 'font-medium text-primary' : 'text-muted-foreground')}>
              {label}
            </span>
          }
          tail={active(key) ? clearButton(key, label) : undefined}
        />,
      );
    if (v.kind === 'enum') {
      const opts = options.get(key) ?? [];
      if (opts.length === 0) return null;
      return (
        <div
          key={key}
          className={cn(box(active(key)), 'flex min-h-8 flex-wrap items-center gap-1.5')}
          data-testid={`filter-${key}`}
          data-active={active(key) || undefined}
        >
          <span className={cn('mr-1 text-xs', active(key) ? 'font-medium text-primary' : 'text-muted-foreground')}>
            {label}
          </span>
          {opts.map((o) =>
            chip(v.values.includes(o), key === 'check' ? t(`tx.check.${o}`) : o, () =>
              set(key, { kind: 'enum', values: v.values.includes(o) ? v.values.filter((x) => x !== o) : [...v.values, o] }),
            ),
          )}
          {active(key) && <span className="ml-auto">{clearButton(key, label)}</span>}
        </div>
      );
    }
    if (v.kind === 'text')
      return cell(
        key,
        <>
          {caption(key, label)}
          <input
            className={field}
            value={v.q}
            aria-label={label}
            placeholder={t('tx.filter.contains')}
            onChange={(e) => set(key, { kind: 'text', q: e.target.value })}
          />
        </>,
      );
    return null;
  };

  return (
    <div className="space-y-5" data-testid="filter-panel">
      <div className="text-xs">
        <p data-testid="filter-summary" aria-live="polite">
          {used > 0 ? (
            <>
              <span className="font-medium text-primary">{t('tx.filter.used', { count: used })}</span>
              <span className="text-muted-foreground">
                {' · '}
                {t('tx.filter.found', { shown: shown.toLocaleString(), total: total.toLocaleString() })}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">{t('tx.filter.none', { total: total.toLocaleString() })}</span>
          )}
        </p>
      </div>
      {/* 1. choices you tap, on one line */}
      <div className="flex flex-wrap items-center gap-x-7 gap-y-4">{CHOICES.map((k) => render(k))}</div>
      {/* 2. what you look for by name or date */}
      <div className="grid gap-x-7 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">{FIND.map((k) => render(k))}</div>
      {/* 3. how much */}
      <div className="grid gap-x-7 gap-y-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {AMOUNTS.map((k) => render(k))}
      </div>
      {/* Not built while closed: seven more histograms to work out on every move of a handle. */}
      {moreShown && (
        <div className="grid gap-x-7 gap-y-5 border-t pt-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {MORE.map((k) => render(k))}
        </div>
      )}
      <button
        type="button"
        className="flex min-h-9 w-full items-center justify-center gap-1 border-t pt-2 text-xs text-muted-foreground hover:text-foreground"
        aria-expanded={moreShown}
        onClick={() => setMoreOpen(!moreShown)}
        data-testid="filter-more"
      >
        <ChevronDown className={cn('size-3.5 transition-transform', moreShown && 'rotate-180')} aria-hidden />
        {moreShown ? t('tx.filter.less') : t('tx.filter.more')}
      </button>
    </div>
  );
}
