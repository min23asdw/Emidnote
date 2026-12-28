import { Suspense, useMemo, useState } from 'react';
import { lazyPage, loadSalesView } from '@/app/routeLoaders';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Columns3, FileUp, Filter, FlaskConical, Rows3, Rows4, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { Card } from '@/components/ui/card';
import { Sheet } from '@/components/ui/sheet';
import { usePrefs } from '@/app/prefs';
import { useShownDec } from '@/app/useShownDec';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { TX_COLUMNS } from '@/export/columns';
import { PasswordDialog } from '@/features/import/PasswordDialog';
import { usePasswordPrompt } from '@/features/review/usePasswordPrompt';
import { flowSums } from './filters';
import { DEFAULT_PREFS, useTablePrefs, type GroupBy } from './tablePrefs';
import { useTxData } from './useTxData';
import { useTxTable } from './useTxTable';
import { StockSplitsProvider, useStockSplitsIndex } from './useStockSplits';
import { TxTable } from './TxTable';
import { TxCards } from './TxCards';
import { FilterPanel } from './FilterPanel';
import { QuickFilter } from './QuickFilter';
import { ColumnsPanel } from './ColumnsPanel';
import { TxDetail } from './TxDetail';
import { ExportMenu } from './ExportMenu';

const GROUPS: GroupBy[] = ['none', 'symbol', 'month', 'type', 'fileName'];
const select = 'h-11 rounded-xl border bg-background px-3 text-sm';

// Opened on demand: it runs the tax engine (worker), which the table never needs. Shown at once when fetched ahead
// (the tour, user feedback: the switch to Sales lagged).
const SalesView = lazyPage(loadSalesView, (m) => m.SalesView);

const VIEWS = ['list', 'sales'] as const;
type View = (typeof VIEWS)[number];

/**
 * Spec §8 Transactions tab, with a second view: every sale with its cost and the purchases behind it (user feedback:
 * moved here from the Tax page's tools, where it was hard to find). The view is in `?view=`.
 */
export function TransactionsPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const view: View = params.get('view') === 'sales' ? 'sales' : 'list';
  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-semibold">{t('tx.title')}</h1>
      <nav aria-label={t('tx.views.label')} className="flex gap-x-1 border-b" data-testid="tx-views">
        {VIEWS.map((v) => (
          <Link
            key={v}
            to={v === 'list' ? '/transactions' : '/transactions?view=sales'}
            aria-current={view === v ? 'page' : undefined}
            className={cn(
              'inline-flex min-h-11 items-center border-b-2 px-3 text-sm whitespace-nowrap',
              view === v
                ? 'border-primary font-medium text-primary'
                : 'border-transparent text-foreground/75 hover:text-foreground',
            )}
            data-testid={`tx-view-${v}`}
          >
            {t(`tx.views.${v}`)}
          </Link>
        ))}
      </nav>
      {view === 'sales' ? (
        <Suspense fallback={<div className="h-64 animate-pulse rounded-card bg-muted" aria-busy="true" />}>
          <SalesView />
        </Suspense>
      ) : (
        <TxList />
      )}
    </div>
  );
}

function TxList() {
  const { t } = useTranslation();
  const dec = useShownDec('real');
  const locale = usePrefs((s) => s.locale);
  const prefs = useTablePrefs();
  const data = useTxData();
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const [params] = useSearchParams();
  // Dashboard drill-downs: ?date=YYYY-MM-DD (heatmap day) and ?q=TICKER (timeline row). Read once, on entry.
  const [init] = useState(() => {
    const date = params.get('date');
    const q = params.get('q');
    return {
      ...(q ? { search: q } : {}),
      ...(date && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? { filters: [{ id: 'tradeDate', value: { kind: 'date', from: date, to: date } }] }
        : {}),
    };
  });
  const { table, leaves, search, setSearch, searching, filters, setFilters, base } = useTxTable(rows, init);
  const [panel, setPanel] = useState<'filters' | 'columns' | null>(init.filters ? 'filters' : null);
  const phone = useMediaQuery('(max-width: 767px)');
  const [openId, setOpenId] = useState<string | null>(null);
  const prompt = usePasswordPrompt();
  const splits = useStockSplitsIndex(data?.transactions);

  const flow = useMemo(() => flowSums(leaves, 'totalThb'), [leaves]);
  // Rows the excluded toggle lets in, before search and filters.
  const scoped = useMemo(
    () => (prefs.showExcluded ? rows : rows.filter((r) => !r.excludedReason)),
    [rows, prefs.showExcluded],
  );
  const inScope = scoped.length;
  const open = openId ? rows.find((r) => r.id === openId) : undefined;
  const activeFilters = filters.length + (search ? 1 : 0);

  const clearAll = () => {
    setFilters([]);
    setSearch('');
  };
  // Sort and grouping are only inside the filter sheet on a phone: the button says when they are not the default.
  const viewTweaks =
    (JSON.stringify(prefs.sorting) !== JSON.stringify(DEFAULT_PREFS.sorting) ? 1 : 0) +
    (prefs.groupBy !== 'none' ? 1 : 0);
  const filterBadge = filters.length + (phone ? viewTweaks : 0);

  if (!data) return null;
  if (rows.length === 0) return <EmptyLedger />;

  const sortSelect = (
    <label className="block text-sm">
      <span className="text-xs text-muted-foreground">{t('tx.sortBy')}</span>
      <select
        className={`${select} mt-1 w-full`}
        value={`${prefs.sorting[0]?.id ?? 'tradeDate'}:${prefs.sorting[0]?.desc ? 'desc' : 'asc'}`}
        onChange={(e) => {
          const [id, dir] = e.target.value.split(':');
          prefs.set({ sorting: [{ id: id!, desc: dir === 'desc' }] });
        }}
      >
        {TX_COLUMNS.filter((c) => !c.tableOnly).flatMap((c) =>
          (['desc', 'asc'] as const).map((d) => (
            <option key={`${c.key}:${d}`} value={`${c.key}:${d}`}>
              {t(`tx.col.${c.key}`)} {d === 'desc' ? '↓' : '↑'}
            </option>
          )),
        )}
      </select>
    </label>
  );
  const groupSelect = (
    <label className="flex items-center gap-2 text-sm">
      <span className="whitespace-nowrap text-muted-foreground">{t('tx.groupBy')}</span>
      <select
        className={select}
        value={prefs.groupBy}
        onChange={(e) => prefs.set({ groupBy: e.target.value as GroupBy })}
        data-testid="group-by"
      >
        {GROUPS.map((g) => (
          <option key={g} value={g}>
            {t(`tx.group.${g}`)}
          </option>
        ))}
      </select>
    </label>
  );
  const excludedToggle = (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="size-4"
        checked={prefs.showExcluded}
        onChange={(e) => prefs.set({ showExcluded: e.target.checked })}
        data-testid="show-excluded"
      />
      {t('tx.showExcluded')}
    </label>
  );

  return (
    <StockSplitsProvider value={splits}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p
              className="text-sm text-muted-foreground"
              data-testid="tx-count"
              data-rows={leaves.length}
              aria-busy={searching || undefined}
            >
              {t('tx.showing', { shown: leaves.length, total: inScope })}
              {' · '}
              <span className="num" data-testid="tx-sum" title={t('tx.flowHint')} data-mask-text>
                {t('tx.flow', { bought: dec(flow.bought), sold: dec(flow.sold), net: dec(flow.net) })}
              </span>
            </p>
          </div>
          <ExportMenu all={rows} view={leaves} docs={data.docs} transactions={data.transactions} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 basis-60">
            <span className="sr-only">{t('tx.search')}</span>
            <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground" aria-hidden />
            <input
              type="search"
              className="h-11 w-full rounded-xl border bg-background pr-3 pl-9 text-sm"
              placeholder={t('tx.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="tx-search"
            />
          </label>
          <Button
            variant={panel === 'filters' ? 'primary' : 'secondary'}
            onClick={() => setPanel(panel === 'filters' ? null : 'filters')}
            aria-expanded={panel === 'filters'}
            data-testid="toggle-filters"
          >
            <Filter className="size-4" aria-hidden /> {t('tx.filters')}
            {filterBadge > 0 && (
              <span className="num" data-testid="filters-badge">
                ({filterBadge})
              </span>
            )}
          </Button>
          {!phone && (
            <>
              {groupSelect}
              <Button variant="secondary" onClick={() => setPanel('columns')} data-testid="toggle-columns">
                <Columns3 className="size-4" aria-hidden /> {t('tx.columns.title')}
              </Button>
              <Button
                variant="ghost"
                aria-label={t('tx.density', { mode: t(`tx.densityMode.${prefs.density}`) })}
                title={t('tx.density', { mode: t(`tx.densityMode.${prefs.density}`) })}
                onClick={() => prefs.set({ density: prefs.density === 'compact' ? 'comfortable' : 'compact' })}
              >
                {prefs.density === 'compact' ? (
                  <Rows4 className="size-4" aria-hidden />
                ) : (
                  <Rows3 className="size-4" aria-hidden />
                )}
              </Button>
              {excludedToggle}
            </>
          )}
          {activeFilters > 0 && (
            <Button variant="ghost" size="sm" onClick={clearAll}>
              <X className="size-4" aria-hidden /> {t('tx.clearFilters')}
            </Button>
          )}
        </div>

        <QuickFilter rows={scoped} filters={filters} setFilters={setFilters} />

        {panel === 'filters' && !phone && (
          <Card className="p-4">
            <FilterPanel base={base} filters={filters} setFilters={setFilters} shown={leaves.length} total={inScope} />
          </Card>
        )}

        {leaves.length === 0 ? (
          <Card className="text-center text-muted-foreground" data-testid="tx-no-match">
            <p>{t('tx.noMatch')}</p>
            <Button variant="secondary" className="mt-3" onClick={clearAll} data-testid="tx-no-match-clear">
              <X className="size-4" aria-hidden /> {t('tx.clearFilters')}
            </Button>
          </Card>
        ) : phone ? (
          <TxCards table={table} locale={locale} onOpen={(r) => setOpenId(r.id)} />
        ) : (
          <TxTable table={table} density={prefs.density} locale={locale} onOpen={(r) => setOpenId(r.id)} />
        )}
        <p className="text-xs text-muted-foreground">{t('tx.note')}</p>
        {/* Also a title on the sum; a tooltip never opens on touch. */}
        <p className="text-xs text-muted-foreground" data-testid="tx-flow-hint">
          {t('tx.flowHint')}
        </p>

        <Sheet
          open={phone && panel === 'filters'}
          onOpenChange={(o) => !o && setPanel(null)}
          title={t('tx.filters')}
          closeLabel={t('review.pdf.close')}
          testId="filter-sheet"
        >
          <div className="space-y-4">
            {sortSelect}
            {groupSelect}
            {excludedToggle}
            <FilterPanel base={base} filters={filters} setFilters={setFilters} shown={leaves.length} total={inScope} />
          </div>
        </Sheet>
        <Sheet
          open={panel === 'columns'}
          onOpenChange={(o) => !o && setPanel(null)}
          title={t('tx.columns.title')}
          closeLabel={t('review.pdf.close')}
        >
          <ColumnsPanel table={table} />
        </Sheet>

        {open && (
          <TxDetail
            key={open.id}
            row={open}
            doc={data.docs.get(open.documentId)}
            locale={locale}
            getPdfPassword={prompt.getPdfPassword}
            onClose={() => setOpenId(null)}
          />
        )}
        <PasswordDialog request={prompt.request} onAnswer={prompt.answer} />
      </div>
    </StockSplitsProvider>
  );
}

/** Nothing imported yet: the way forward is a click away (import, or look around with sample data). */
function EmptyLedger() {
  const { t } = useTranslation();
  return (
    <Card className="space-y-4 text-center" data-testid="tx-empty">
      <p className="text-muted-foreground">{t('tx.empty')}</p>
      <div className="flex flex-wrap justify-center gap-3">
        <Link
          to="/import"
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-5 py-2 font-medium text-primary-foreground"
          data-testid="tx-empty-import"
        >
          <FileUp className="size-5 shrink-0" aria-hidden /> {t('tx.emptyImport')}
        </Link>
        <Link
          to="/?sample=1"
          className="inline-flex min-h-11 items-center gap-2 rounded-xl px-4 font-medium text-primary hover:bg-primary/10"
          data-testid="tx-empty-sample"
        >
          <FlaskConical className="size-5 shrink-0" aria-hidden /> {t('dash.trySample')}
        </Link>
      </div>
    </Card>
  );
}
