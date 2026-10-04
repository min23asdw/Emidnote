import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { Palette, Pencil, RotateCcw } from 'lucide-react';
import { getDb } from '@/db/dexie';
import { Card, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  ensureColors,
  readColorStore,
  resetUserColors,
  setTickerSector,
  setUserColor,
} from '@/features/colors/colorStore';
import { SECTOR_HUE, type SectorKey } from '@/features/colors/tickerColors';

/** Unknown first: that's where the user has something to do. */
const SECTOR_ORDER: SectorKey[] = ['Unknown', ...(Object.keys(SECTOR_HUE) as SectorKey[])];

/** Light swatches get a dark pencil, dark ones a white pencil (relative luminance of #rrggbb). */
function iconOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6 ? '#1f2328' : '#ffffff';
}

/**
 * A colour swatch that looks clickable: the colour, a pencil on it, and the native picker on top (invisible).
 * While the user drags in the picker only the swatch follows; the colour is saved once, when the picker closes
 * (the native `change` event) or the swatch loses focus. Saving on every drag step wrote IndexedDB dozens of times.
 */
function ColorSwatch({
  color,
  label,
  onChange,
  testId,
}: {
  color: string;
  label: string;
  onChange(color: string): void;
  testId: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const commit = useRef<() => void>(() => undefined);
  useEffect(() => {
    commit.current = () => {
      const v = input.current?.value;
      if (v && v.toLowerCase() !== color.toLowerCase()) onChange(v);
      setDraft(null);
    };
  });
  // React's onChange is the browser's `input` event (every drag step); `change` fires once, when the pick is done.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const done = () => commit.current();
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, []);
  const shown = draft ?? color;
  return (
    <span
      className="relative inline-flex size-9 shrink-0 items-center justify-center rounded-lg shadow-sm ring-1 ring-border transition focus-within:ring-2 focus-within:ring-ring hover:scale-105 hover:ring-2 hover:ring-ring"
      style={{ backgroundColor: shown }}
      title={label}
    >
      <Pencil className="pointer-events-none size-4" style={{ color: iconOn(shown) }} aria-hidden />
      <input
        ref={input}
        type="color"
        className="absolute inset-0 size-full cursor-pointer opacity-0"
        value={shown}
        aria-label={label}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== null && commit.current()}
        data-testid={testId}
      />
    </span>
  );
}

/**
 * Ticker colours (shared by every Dashboard chart): grouped by sector, each with a colour picker. A picked colour
 * overrides the automatic, sector-toned one until reset.
 */
export function TickerColorsCard() {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  // Give tickers imported since the Dashboard was last opened their colour, so the list is complete.
  useEffect(() => {
    void getDb()
      .transactions.toArray()
      .then((txs) => ensureColors(getDb(), txs));
  }, []);
  const store = useLiveQuery(() => readColorStore(getDb()));

  const groups = useMemo(() => {
    if (!store) return [];
    const needle = q.trim().toLowerCase();
    return SECTOR_ORDER.map((sector) => ({
      sector,
      tickers: Object.entries(store.auto)
        .filter(([s, a]) => a.sector === sector && s.toLowerCase().includes(needle))
        .map(([symbol, a]) => ({ symbol, auto: a.color, user: store.user[symbol] }))
        .sort((a, b) => a.symbol.localeCompare(b.symbol)),
    })).filter((g) => g.tickers.length > 0);
  }, [store, q]);

  const total = store ? Object.keys(store.auto).length : 0;
  const custom = store ? Object.keys(store.user).length : 0;
  const unknown = store ? Object.values(store.auto).filter((a) => a.sector === 'Unknown').length : 0;

  return (
    <Card className="space-y-4" id="colors" data-testid="ticker-colors">
      <CardTitle className="flex items-center gap-2">
        <Palette className="size-5" aria-hidden /> {t('settings.colors.title')}
      </CardTitle>
      <p className="text-sm text-muted-foreground">{t('settings.colors.body')}</p>
      {unknown > 0 && (
        <p className="rounded-lg bg-warn/15 p-3 text-sm" data-testid="colors-unknown">
          {t('settings.colors.unknownHint', { count: unknown })}
        </p>
      )}
      {total === 0 ? (
        <p className="text-sm text-muted-foreground">{t('settings.colors.empty')}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              className="h-11 min-w-0 flex-1 basis-48 rounded-xl border bg-background px-3 text-sm"
              placeholder={t('settings.colors.search', { count: total })}
              aria-label={t('settings.colors.search', { count: total })}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <Button
              variant="secondary"
              size="sm"
              disabled={custom === 0}
              onClick={() => void resetUserColors(getDb())}
              data-testid="colors-reset-all"
            >
              <RotateCcw className="size-4" aria-hidden /> {t('settings.colors.resetAll', { count: custom })}
            </Button>
          </div>
          <div className="max-h-[28rem] space-y-4 overflow-auto pr-1">
            {groups.map((g) => (
              <section key={g.sector} aria-label={t(`dash.sector.${g.sector}`)}>
                <h3 className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  {t(`dash.sector.${g.sector}`)}
                </h3>
                <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3">
                  {g.tickers.map((x) => (
                    <li key={x.symbol} className="flex min-h-11 items-center gap-2 rounded-lg px-2 hover:bg-muted">
                      <ColorSwatch
                        color={x.user ?? x.auto}
                        label={t('settings.colors.pick', { symbol: x.symbol })}
                        onChange={(c) => void setUserColor(getDb(), x.symbol, c)}
                        testId={`color-${x.symbol}`}
                      />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{x.symbol}</span>
                      <select
                        className="h-8 max-w-28 rounded-lg border bg-background px-1 text-xs"
                        value={g.sector}
                        aria-label={t('settings.colors.sector', { symbol: x.symbol })}
                        onChange={(e) => void setTickerSector(getDb(), x.symbol, e.target.value as SectorKey)}
                        data-testid={`sector-${x.symbol}`}
                      >
                        {SECTOR_ORDER.map((s) => (
                          <option key={s} value={s}>
                            {t(`dash.sector.${s}`)}
                          </option>
                        ))}
                      </select>
                      {x.user && (
                        <button
                          type="button"
                          className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-border"
                          title={t('settings.colors.reset')}
                          aria-label={`${t('settings.colors.reset')}: ${x.symbol}`}
                          onClick={() => void setUserColor(getDb(), x.symbol, null)}
                        >
                          <RotateCcw className="size-4" aria-hidden />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}
