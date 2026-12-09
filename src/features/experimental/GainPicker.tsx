import { useTranslation } from 'react-i18next';
import { compact, type Locale } from '@/features/dashboard/fmt';
import type { ChartTheme } from '@/features/dashboard/charts/theme';

export interface GainChip {
  symbol: string;
  /** Gain now (THB): the sign colours the chip's figure. */
  last: number;
  /** The ticker's line colour, shown on the chip while it is picked. */
  color: string;
}

interface GainPickerProps {
  /** Largest gain first. */
  chips: readonly GainChip[];
  picked: ReadonlySet<string>;
  onToggle: (symbol: string) => void;
  onReset: () => void;
  onClear: () => void;
  theme: ChartTheme;
  locale: Locale;
  /** A phone keeps the chips on one row that swipes sideways, so the page's own scroll never gets caught. */
  phone?: boolean;
}

/** One chip per ticker held: pressing it draws that ticker in colour on the gain chart, pressing again greys it out. */
export function GainPicker({
  chips,
  picked,
  onToggle,
  onReset,
  onClear,
  theme,
  locale,
  phone = false,
}: GainPickerProps) {
  const { t } = useTranslation();
  return (
    <div className="mb-2 flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{t('exp.gain.pick')}</span>
        <span className="flex gap-3">
          <button type="button" className="underline" onClick={onReset}>
            {t('exp.gain.reset')}
          </button>
          <button type="button" className="underline" onClick={onClear}>
            {t('exp.gain.clear')}
          </button>
        </span>
      </div>
      <ul
        className={
          phone
            ? '-mx-1 flex gap-1.5 overflow-x-auto overscroll-x-contain px-1 pb-1'
            : 'flex max-h-24 flex-wrap gap-1.5 overflow-y-auto'
        }
        aria-label={t('exp.gain.pick')}
      >
        {chips.map((c) => {
          const on = picked.has(c.symbol);
          return (
            <li key={c.symbol} className="shrink-0">
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onToggle(c.symbol)}
                className="flex min-h-7 pointer-coarse:min-h-9 items-center gap-1.5 rounded-full border px-2.5 text-xs hover:bg-muted"
                style={on ? { borderColor: c.color, boxShadow: `inset 0 0 0 1px ${c.color}` } : { opacity: 0.7 }}
              >
                <span
                  aria-hidden="true"
                  className="inline-block size-2 shrink-0 rounded-full"
                  style={{ background: on ? c.color : theme.muted }}
                />
                <span className="font-semibold">{c.symbol}</span>
                <span style={{ color: c.last >= 0 ? theme.positive : theme.negative }}>
                  {c.last >= 0 ? '+' : ''}
                  {compact(c.last, locale)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
