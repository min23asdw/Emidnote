import { useDeferredValue, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';
import type { Classified } from '../dedupe';
import type { RowSummary } from '../normalize';
import type { SheetWizard } from '../useSheetWizard';

type Kind = Classified['kind'];
const SHOWN = 200;
const KINDS: readonly Kind[] = ['new', 'duplicate', 'invalid'];
const COLS: readonly (keyof RowSummary)[] = ['tradeDate', 'symbol', 'side', 'units', 'price'];
const NUMERIC = new Set<keyof RowSummary>(['units', 'price']);
const TONE: Record<Kind, { dot: string; text: string; ring: string }> = {
  new: { dot: 'bg-positive', text: 'text-positive', ring: 'ring-positive/60' },
  duplicate: { dot: 'bg-muted-foreground/60', text: 'text-foreground', ring: 'ring-foreground/30' },
  invalid: { dot: 'bg-danger', text: 'text-danger', ring: 'ring-danger/60' },
};
const LABEL: Record<Kind, string> = { new: 'freshLabel', duplicate: 'duplicateLabel', invalid: 'invalidLabel' };
const LIST: Record<Kind, string> = { new: 'listNew', duplicate: 'listDuplicate', invalid: 'listInvalid' };

const haystack = (c: Classified): string => `${c.rowNo} ${Object.values(c.summary).join(' ')}`.toLowerCase();

function firstTab(n: Record<Kind, number>): Kind {
  if (n.invalid > 0) return 'invalid';
  return n.new > 0 ? 'new' : 'duplicate';
}

/** The three counts double as tabs: tap one to list its rows below. */
function Tabs({ n, tab, onTab }: { n: Record<Kind, number>; tab: Kind; onTab: (k: Kind) => void }) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-3" role="tablist" data-testid="sheet-counts">
      {KINDS.map((k) => {
        const on = k === tab;
        const tone = k === 'invalid' && n.invalid === 0 ? 'text-foreground' : TONE[k].text;
        return (
          <button
            key={k}
            type="button"
            role="tab"
            id={`sheet-tab-${k}`}
            aria-selected={on}
            aria-controls="sheet-panel"
            disabled={n[k] === 0}
            onClick={() => onTab(k)}
            data-testid={`sheet-count-${k}`}
            className={cn(
              'rounded-2xl px-4 py-3 text-left transition disabled:cursor-default',
              on ? cn('bg-card shadow-sm ring-2', TONE[k].ring) : 'bg-muted/60 ring-1 ring-border/50 hover:bg-muted',
            )}
          >
            <span className={cn('num block text-3xl font-semibold tracking-tight', tone)}>{n[k].toLocaleString()}</span>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className={cn('size-1.5 rounded-full', TONE[k].dot)} aria-hidden />
              {t(`sheet.preview.${LABEL[k]}`)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Note({ c }: { c: Classified }) {
  const { t } = useTranslation();
  if (c.kind === 'invalid') {
    return (
      <span className="text-danger">
        {c.reasons.map((r) => t(`sheet.reason.${r.code}`, { detail: r.detail ?? '', defaultValue: r.code })).join('; ')}
      </span>
    );
  }
  if (c.kind === 'duplicate') {
    return (
      <Badge tone="neutral">
        {t(c.why === 'existing' ? 'sheet.preview.alreadyExisting' : 'sheet.preview.alreadyFile')}
      </Badge>
    );
  }
  return null;
}

const FIELD_OF_CODE: Partial<Record<string, keyof RowSummary>> = {
  sideUnassigned: 'side',
  sideSkipped: 'side',
  zeroUnits: 'units',
  negativePrice: 'price',
};

/** The summary cells an invalid row's reasons point at, to tint them red. */
function badFields(c: Classified): ReadonlySet<string | undefined> {
  if (c.kind !== 'invalid') return new Set();
  return new Set(
    c.reasons.map((r) => FIELD_OF_CODE[r.code] ?? (r.code === 'missing' ? r.detail : r.detail?.split(':')[0])),
  );
}

function Table({ kind, rows }: { kind: Kind; rows: readonly Classified[] }) {
  const { t } = useTranslation();
  const th = 'sticky top-0 z-10 bg-muted/95 px-3 py-2 font-medium text-muted-foreground backdrop-blur';
  return (
    <div className="max-h-[28rem] overflow-auto rounded-2xl bg-card ring-1 ring-border/60" tabIndex={0}>
      <table className="w-full min-w-[36rem] text-sm" aria-label={t(`sheet.preview.${LIST[kind]}`)}>
        <thead className="text-left text-xs">
          <tr>
            <th scope="col" className={cn(th, 'w-14 text-right')}>
              {t('sheet.preview.colRow')}
            </th>
            {COLS.map((f) => (
              <th key={f} scope="col" className={cn(th, NUMERIC.has(f) && 'text-right')}>
                {t(`sheet.field.${f}`)}
              </th>
            ))}
            {kind !== 'new' && (
              <th scope="col" className={th}>
                {t('sheet.preview.colNote')}
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/50" data-testid={`sheet-list-${kind}`}>
          {rows.map((c) => {
            const bad = badFields(c);
            return (
              <tr
                key={c.rowNo}
                className={cn('transition-colors hover:bg-muted/40', kind === 'duplicate' && 'text-muted-foreground')}
                data-testid={`sheet-row-${kind}`}
              >
                <td className="num px-3 py-2 text-right text-xs text-muted-foreground">{c.rowNo}</td>
                {COLS.map((f) => (
                  <td
                    key={f}
                    className={cn(
                      'max-w-40 truncate px-3 py-2',
                      NUMERIC.has(f) && 'num text-right',
                      f === 'symbol' && 'font-medium',
                      bad.has(f) && 'bg-danger/10 font-medium text-danger',
                    )}
                    title={c.summary[f]}
                  >
                    {c.summary[f] || <span className="text-muted-foreground/60">–</span>}
                  </td>
                ))}
                {kind !== 'new' && (
                  <td className="px-3 py-2 text-xs">
                    <Note c={c} />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function PreviewStep({ w }: { w: SheetWizard }) {
  const { t } = useTranslation();
  const { classified, counts } = w;
  const n: Record<Kind, number> = { new: counts.fresh, duplicate: counts.duplicate, invalid: counts.invalid };
  const [tab, setTab] = useState<Kind>(() => firstTab(n));
  const [query, setQuery] = useState('');
  const q = useDeferredValue(query.trim().toLowerCase());

  const inTab = useMemo(() => classified.filter((c) => c.kind === tab), [classified, tab]);
  const matched = useMemo(() => (q ? inTab.filter((c) => haystack(c).includes(q)) : inTab), [inTab, q]);

  return (
    <div className="space-y-4">
      <Tabs n={n} tab={tab} onTab={setTab} />
      {counts.fresh === 0 && (
        <p role="status" className="rounded-xl bg-muted/60 px-4 py-3 text-center text-sm text-muted-foreground">
          {t('sheet.preview.nothing')}
        </p>
      )}

      {inTab.length > 0 && (
        <div id="sheet-panel" role="tabpanel" aria-labelledby={`sheet-tab-${tab}`} className="space-y-3">
          <label className="relative block">
            <span className="sr-only">{t('sheet.preview.search')}</span>
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('sheet.preview.search')}
              className="h-10 w-full rounded-xl bg-muted/70 pr-9 pl-9 text-sm ring-1 ring-border/50 placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label={t('sheet.cancel')}
                className="absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded-full bg-muted-foreground/30 text-card"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </label>

          {matched.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('sheet.preview.noMatch')}</p>
          ) : (
            <Table kind={tab} rows={matched.slice(0, SHOWN)} />
          )}
          {matched.length > SHOWN && (
            <p className="px-1 text-xs text-muted-foreground">
              {t('sheet.preview.more', { shown: SHOWN, count: matched.length })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
