import { ThaiDividendNotice } from './ThaiDividends';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeftRight,
  ChevronRight,
  ClipboardList,
  FileCheck2,
  Calculator,
  Settings2,
  type LucideIcon,
} from 'lucide-react';
import { usePrefs } from '@/app/prefs';
import { Card } from '@/components/ui/card';
import { Sheet } from '@/components/ui/sheet';
import { useTaxData, type TaxData } from './useTaxData';
import { useTaxSession } from './taxSession';
import { DraftBanner, Note, Select, TaxDisclaimer, yearLabel } from './ui';
import type { TaxYearResult } from '@/domain/tax/model';
import { Flags, MarginalChart, ResultCard } from './OverviewTab';
import { PolicyComparison, Pools } from './RemitTab';
import { W8benCard } from './DividendsTab';
import { ReportTab } from './ReportTab';
import { SummaryCard } from './SummaryCard';
import { TaxSteps } from './Steps';
import { TaxSettingsCard } from './TaxSettingsCard';
import { RereadStatements } from './RereadStatements';

const PlannerTab = lazy(() => import('./PlannerTab').then((m) => ({ default: m.PlannerTab })));
// M9 tools, opened on demand (performance audit: they had grown the page chunk from 64 to 92 KB).
const CrossChecksTab = lazy(() => import('./CrossChecksTab').then((m) => ({ default: m.CrossChecksTab })));

/**
 * The page reads top to bottom: the answer, three steps to fill in (one open at a time), then tools as cards. A tool
 * opens in a sheet over the page instead of a row of tabs under it (user feedback: "tab มากมาย เนื้อหาเยอะแยะ");
 * settings sit behind the ⚙ next to the year. The open tool is in `?tool=`, so links and the back button work.
 */
export const TOOLS = ['planner', 'report', 'checks', 'details', 'settings'] as const;
/** M9: the annual-summary tool became part of the cross-checks (user feedback: seven tabs overflowed). */
const MOVED: Record<string, TaxTool> = { annual: 'checks' };
type TaxTool = (typeof TOOLS)[number];

const isTool = (v: string | null): v is TaxTool => (TOOLS as readonly string[]).includes(v ?? '');

/** The tools shown as cards; settings has its own button in the header. */
const CARDS: { id: Exclude<TaxTool, 'settings'>; icon: LucideIcon }[] = [
  { id: 'planner', icon: ArrowLeftRight },
  { id: 'report', icon: ClipboardList },
  { id: 'checks', icon: FileCheck2 },
  { id: 'details', icon: Calculator },
];

const Loading = () => <div className="h-64 animate-pulse rounded-card bg-muted" aria-busy="true" />;

export function TaxPage() {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const data = useTaxData();
  const [params, setParams] = useSearchParams();
  const requested = params.get('tool');
  const tool: TaxTool | null = isTool(requested) ? requested : (MOVED[requested ?? ''] ?? null);
  const { draftTwoYear, setDraftTwoYear } = useTaxSession();
  const years = data?.model.years.map((y) => y.year) ?? [];
  const [picked, setYear] = useState<number | null>(null);
  // Until the user picks one: the latest year with a remittance, else the current year.
  const withMoney = data?.model.allocation.byYear.map((y) => y.year) ?? [];
  const year = picked ?? (withMoney.length ? Math.max(...withMoney) : Number(data?.today.slice(0, 4)));
  const result = data?.model.years.find((y) => y.year === year) ?? data?.model.years[data.model.years.length - 1];

  const open = (next: TaxTool | null) =>
    setParams(next ? { tool: next } : {}, { replace: true, preventScrollReset: true });

  // "Sales and cost" moved to the Transactions page (user feedback); old links follow it.
  if (requested === 'sales') return <Navigate to="/transactions?view=sales" replace />;

  return (
    // A reading width: on wide screens labels and amounts drifted to opposite edges (user feedback).
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="text-2xl font-semibold">{t('tax.title')}</h1>
          <div className="flex items-end gap-2">
            {years.length > 0 && result && (
              <Select
                label={t('tax.year')}
                value={result.year}
                onChange={(e) => setYear(Number(e.target.value))}
                data-testid="tax-year"
                className="w-32"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {yearLabel(y, locale)}
                  </option>
                ))}
              </Select>
            )}
            {data && result && (
              <button
                type="button"
                onClick={() => open('settings')}
                aria-label={t('tax.tools.settings')}
                className="inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-lg border bg-background px-3 text-sm hover:bg-muted"
                data-testid="tax-tool-settings"
              >
                <Settings2 className="size-5" aria-hidden />
                <span className="hidden min-[400px]:inline">{t('tax.sum.settingsLabel')}</span>
              </button>
            )}
          </div>
        </div>
        <TaxDisclaimer />
      </header>

      <RereadStatements />
      {draftTwoYear && <DraftBanner onOff={() => setDraftTwoYear(false)} />}
      {data && data.raw.rejected > 0 && (
        <Note tone="danger" testId="tax-rejected">
          {t('tax.rejected', { count: data.raw.rejected })}
        </Note>
      )}

      {!data || !result ? (
        <Loading />
      ) : (
        <>
          <ThaiDividendNotice data={data} year={result.year} />
          <SummaryCard data={data} result={result} />
          <TaxSteps data={data} result={result} />
          <ToolCards onOpen={open} />
          <ToolSheet tool={tool} onClose={() => open(null)} data={data} result={result} />
        </>
      )}
    </div>
  );
}

function ToolCards({ onOpen }: { onOpen(tool: TaxTool): void }) {
  const { t } = useTranslation();
  return (
    <section id="tools" className="scroll-mt-24 space-y-3" aria-labelledby="tax-tools-title">
      <h2 id="tax-tools-title" className="text-lg font-semibold">
        {t('tax.tools.title')}
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {CARDS.map(({ id, icon: Icon }) => (
          <li key={id}>
            <button
              type="button"
              onClick={() => onOpen(id)}
              className="flex h-full min-h-20 w-full items-center gap-3 rounded-card border bg-card p-4 text-left shadow-sm transition-colors hover:border-primary/50 hover:bg-primary/5"
              data-testid={`tax-tool-${id}`}
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Icon className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{t(`tax.tools.${id}`)}</span>
                <span className="block text-sm text-muted-foreground">{t(`tax.tools.${id}Desc`)}</span>
              </span>
              <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground" data-testid="tax-sales-moved">
        {t('tax.tools.salesMoved')}{' '}
        <Link className="text-primary underline" to="/transactions?view=sales">
          {t('tax.tools.salesLink')}
        </Link>
      </p>
    </section>
  );
}

function ToolSheet({
  tool,
  onClose,
  data,
  result,
}: {
  tool: TaxTool | null;
  onClose(): void;
  data: TaxData;
  result: TaxYearResult;
}) {
  const { t } = useTranslation();
  const { draftTwoYear, setDraftTwoYear } = useTaxSession();
  const body: Record<TaxTool, () => ReactNode> = {
    planner: () => (
      <Suspense fallback={<Loading />}>
        <PlannerTab data={data} result={result} />
      </Suspense>
    ),
    report: () => <ReportTab data={data} result={result} />,
    checks: () => (
      <Suspense fallback={<Loading />}>
        <CrossChecksTab data={data} year={result.year} />
      </Suspense>
    ),
    details: () => (
      <div className="space-y-4">
        <ResultCard result={result} gainSection={data.raw.settings.gainSection} />
        <PolicyComparison data={data} year={result.year} />
        <Pools data={data} />
        <MarginalChart result={result} />
        <Flags data={data} result={result} />
      </div>
    ),
    settings: () => (
      <div className="space-y-4">
        <TaxSettingsCard settings={data.raw.settings} />
        <Card className="space-y-2">
          <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              className="size-5"
              checked={draftTwoYear}
              onChange={(e) => setDraftTwoYear(e.target.checked)}
              data-testid="draft-toggle"
            />
            {t('tax.draft.toggle')}
          </label>
          <p className="text-xs text-muted-foreground">{t('tax.draft.help')}</p>
        </Card>
        <W8benCard />
      </div>
    ),
  };
  return (
    <Sheet
      open={tool !== null}
      onOpenChange={(o) => !o && onClose()}
      title={tool ? t(`tax.tools.${tool}`) : ''}
      description={tool && tool !== 'settings' ? t(`tax.tools.${tool}Desc`) : undefined}
      closeLabel={t('tax.tools.close')}
      className="max-h-[94dvh] md:w-[min(820px,100vw)]"
    >
      {tool && <div data-testid={`tax-tool-panel-${tool}`}>{body[tool]()}</div>}
    </Sheet>
  );
}
