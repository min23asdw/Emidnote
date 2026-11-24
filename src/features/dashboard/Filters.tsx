import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { ISODate } from '@/domain/types';
import type { DashFilters } from './model';

export type Preset = 'all' | 'ytd' | '12m' | 'lastYear' | 'custom';

/** Date range for a preset, relative to today (local date). */
function presetRange(p: Preset, today: ISODate): { from?: ISODate; to?: ISODate } {
  const y = Number(today.slice(0, 4));
  if (p === 'ytd') return { from: `${y}-01-01` };
  if (p === 'lastYear') return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
  if (p === '12m') {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCFullYear(d.getUTCFullYear() - 1);
    d.setUTCDate(d.getUTCDate() + 1);
    return { from: d.toISOString().slice(0, 10) };
  }
  return {};
}

const seg = 'min-h-9 pointer-coarse:min-h-11 rounded-lg px-3 text-sm whitespace-nowrap';
const segOn = 'bg-card font-medium shadow-sm';

interface FiltersProps {
  value: DashFilters;
  preset: Preset;
  symbols: string[];
  hasThai: boolean;
  today: ISODate;
  onChange(f: DashFilters, preset: Preset): void;
}

/** Global filters (spec §6.1 top bar): date range, tickers, THB/USD and, when Thai stocks exist, the market. */
export function Filters({ value, preset, symbols, hasThai, today, onChange }: FiltersProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const pickerId = useId();
  const pickerButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      pickerButton.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  const shown = useMemo(() => symbols.filter((s) => s.toLowerCase().includes(q.toLowerCase())), [symbols, q]);
  const setPreset = (p: Preset) => {
    const { from: _f, to: _t, ...rest } = value;
    onChange({ ...rest, ...presetRange(p, today) }, p);
  };
  const toggle = (s: string) =>
    onChange(
      { ...value, symbols: value.symbols.includes(s) ? value.symbols.filter((x) => x !== s) : [...value.symbols, s] },
      preset,
    );

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="dash-filters">
      <div
        className="flex max-w-full gap-1 overflow-x-auto rounded-xl bg-muted p-1"
        role="group"
        aria-label={t('dash.filters.range')}
      >
        {(['all', 'ytd', '12m', 'lastYear', 'custom'] as const).map((p) => (
          <button
            key={p}
            type="button"
            className={cn(seg, preset === p && segOn)}
            aria-pressed={preset === p}
            onClick={() => setPreset(p)}
            data-testid={`preset-${p}`}
          >
            {t(`dash.filters.${p}`)}
          </button>
        ))}
      </div>
      {preset === 'custom' && (
        <span className="flex items-center gap-1">
          <input
            type="date"
            className="h-10 pointer-coarse:h-11 rounded-lg border bg-background px-2 text-sm"
            value={value.from ?? ''}
            aria-label={t('dash.filters.from')}
            onChange={(e) => onChange({ ...value, from: e.target.value || undefined }, 'custom')}
          />
          –
          <input
            type="date"
            className="h-10 pointer-coarse:h-11 rounded-lg border bg-background px-2 text-sm"
            value={value.to ?? ''}
            aria-label={t('dash.filters.to')}
            onChange={(e) => onChange({ ...value, to: e.target.value || undefined }, 'custom')}
          />
        </span>
      )}

      <div className="relative">
        <button
          type="button"
          className="inline-flex min-h-10 pointer-coarse:min-h-11 items-center gap-1 rounded-xl border bg-background px-3 text-sm"
          ref={pickerButton}
          aria-haspopup="true"
          aria-expanded={open}
          aria-controls={open ? pickerId : undefined}
          onClick={() => setOpen((v) => !v)}
          data-testid="ticker-picker"
        >
          {value.symbols.length === 0
            ? t('dash.filters.allTickers')
            : t('dash.filters.tickers', { count: value.symbols.length })}
          <ChevronDown className="size-4" aria-hidden />
        </button>
        {open && (
          <div
            id={pickerId}
            className="absolute z-20 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-xl border bg-card p-2 shadow-xl"
          >
            <input
              className="mb-2 h-9 w-full rounded-lg border bg-background px-2 text-sm"
              placeholder={t('dash.filters.search')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label={t('dash.filters.search')}
            />
            <ul className="max-h-64 overflow-auto">
              {shown.map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    className="flex min-h-9 pointer-coarse:min-h-11 w-full items-center justify-between rounded-lg px-2 text-left text-sm hover:bg-muted"
                    aria-pressed={value.symbols.includes(s)}
                    onClick={() => toggle(s)}
                  >
                    {s}
                    {value.symbols.includes(s) && <Check className="size-4 text-primary" aria-hidden />}
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex justify-between">
              <button
                type="button"
                className="text-sm text-muted-foreground underline"
                onClick={() => onChange({ ...value, symbols: [] }, preset)}
              >
                {t('dash.filters.clear')}
              </button>
              <button type="button" className="text-sm font-medium text-primary" onClick={() => setOpen(false)}>
                {t('dash.filters.done')}
              </button>
            </div>
          </div>
        )}
      </div>
      {value.symbols.map((s) => (
        <button
          key={s}
          type="button"
          className="inline-flex h-8 pointer-coarse:h-11 items-center gap-1 rounded-full bg-primary/10 px-2 pointer-coarse:px-3 text-xs text-primary"
          onClick={() => toggle(s)}
          aria-label={t('dash.filters.remove', { symbol: s })}
        >
          {s} <X className="size-3" aria-hidden />
        </button>
      ))}

      <div className="ml-auto flex gap-2">
        {hasThai && (
          <div className="flex gap-1 rounded-xl bg-muted p-1" role="group" aria-label={t('dash.filters.market')}>
            {(['OFFSHORE', 'TH'] as const).map((mk) => (
              <button
                key={mk}
                type="button"
                className={cn(seg, value.market === mk && segOn)}
                aria-pressed={value.market === mk}
                onClick={() => onChange({ ...value, market: mk, symbols: [] }, preset)}
              >
                {t(`dash.filters.${mk}`)}
              </button>
            ))}
          </div>
        )}
        {value.market === 'OFFSHORE' && (
          <div className="flex gap-1 rounded-xl bg-muted p-1" role="group" aria-label={t('dash.filters.currency')}>
            {(['THB', 'USD'] as const).map((c) => (
              <button
                key={c}
                type="button"
                className={cn(seg, value.currency === c && segOn)}
                aria-pressed={value.currency === c}
                onClick={() => onChange({ ...value, currency: c }, preset)}
                data-testid={`currency-${c}`}
              >
                {c}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
