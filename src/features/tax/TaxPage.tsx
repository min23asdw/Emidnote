import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/cn';
import { usePrefs } from '@/app/prefs';
import { Card } from '@/components/ui/card';
import { useTaxData } from './useTaxData';
import { useTaxSession } from './taxSession';
import { DraftBanner, Note, Select, TaxDisclaimer, yearLabel } from './ui';
import { Flags, MarginalChart, ResultCard } from './OverviewTab';
import { PolicyComparison, Pools } from './RemitTab';
import { W8benCard } from './DividendsTab';
import { ReportTab } from './ReportTab';
import { SummaryCard } from './SummaryCard';
import { TaxSteps } from './Steps';
import { TaxSettingsCard } from './TaxSettingsCard';
import { RereadStatements } from './RereadStatements';
import { JumpBar } from './JumpBar';

const PlannerTab = lazy(() => import('./PlannerTab').then((m) => ({ default: m.PlannerTab })));
// M9 tools, opened on demand (performance audit: they had grown the page chunk from 64 to 92 KB).
const CrossChecksTab = lazy(() => import('./CrossChecksTab').then((m) => ({ default: m.CrossChecksTab })));

/**
 * The page reads top to bottom (user feedback: the five tabs were hard to use): the answer, three steps to fill in,
 * then tools for those who want more. Tools sit in WAI-ARIA tabs; the open tool is in `?tool=`.
 */
export const TOOLS = ['planner', 'report', 'checks', 'details', 'settings'] as const;
/** M9: the annual-summary tool became part of the cross-checks (user feedback: seven tabs overflowed). */
const MOVED: Record<string, TaxTool> = { annual: 'checks' };
export type TaxTool = (typeof TOOLS)[number];

const isTool = (v: string | null): v is TaxTool => (TOOLS as readonly string[]).includes(v ?? '');

export function TaxPage() {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const data = useTaxData();
  const [params, setParams] = useSearchParams();
  const requested = params.get('tool');
  const tool: TaxTool = isTool(requested) ? requested : (MOVED[requested ?? ''] ?? 'planner');
  const { draftTwoYear, setDraftTwoYear } = useTaxSession();
  const years = data?.model.years.map((y) => y.year) ?? [];
  const [picked, setYear] = useState<number | null>(null);
  // Until the user picks one: the latest year with a remittance, else the current year.
  const withMoney = data?.model.allocation.byYear.map((y) => y.year) ?? [];
  const year = picked ?? (withMoney.length ? Math.max(...withMoney) : Number(data?.today.slice(0, 4)));

  const go = (next: TaxTool) => setParams({ tool: next }, { replace: true, preventScrollReset: true });
  const result = data?.model.years.find((y) => y.year === year) ?? data?.model.years[data.model.years.length - 1];
  // Keyboard tab changes move focus after the new panel has rendered.
  const focusTab = useRef<TaxTool | null>(null);
  useEffect(() => {
    if (focusTab.current !== tool) return;
    focusTab.current = null;
    document.getElementById(`tax-tool-${tool}`)?.focus();
  });
  // A link such as /tax?tool=planner#tools lands on the tools.
  const ready = !!data && !!result;
  useEffect(() => {
    if (ready && requested && location.hash === '#tools') document.getElementById('tools')?.scrollIntoView();
  }, [ready, requested]);

  // "Sales and cost" moved to the Transactions page (user feedback); old links follow it.
  if (requested === 'sales') return <Navigate to="/transactions?view=sales" replace />;

  const onTabKey = (e: React.KeyboardEvent) => {
    const i = TOOLS.indexOf(tool);
    const next =
      e.key === 'ArrowRight'
        ? TOOLS[(i + 1) % TOOLS.length]
        : e.key === 'ArrowLeft'
          ? TOOLS[(i - 1 + TOOLS.length) % TOOLS.length]
          : e.key === 'Home'
            ? TOOLS[0]
            : e.key === 'End'
              ? TOOLS[TOOLS.length - 1]
              : null;
    if (!next) return;
    e.preventDefault();
    focusTab.current = next;
    go(next);
  };

  return (
    // A reading width: on wide screens labels and amounts drifted to opposite edges (user feedback).
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t('tax.title')}</h1>
        {years.length > 0 && result && (
          <Select
            label={t('tax.year')}
            value={result.year}
            onChange={(e) => setYear(Number(e.target.value))}
            data-testid="tax-year"
            className="w-36"
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {yearLabel(y, locale)}
              </option>
            ))}
          </Select>
        )}
      </div>
      <TaxDisclaimer />
      <RereadStatements />
      {draftTwoYear && <DraftBanner onOff={() => setDraftTwoYear(false)} />}
      {data && data.raw.rejected > 0 && (
        <Note tone="danger" testId="tax-rejected">
          {t('tax.rejected', { count: data.raw.rejected })}
        </Note>
      )}

      {!data || !result ? (
        <div className="h-64 animate-pulse rounded-card bg-muted" aria-busy="true" />
      ) : (
        <>
          <JumpBar />
          <SummaryCard data={data} result={result} />
          <TaxSteps data={data} result={result} />

          <section id="tools" className="scroll-mt-40 space-y-3" aria-labelledby="tax-tools-title">
            <h2 id="tax-tools-title" className="text-lg font-semibold">
              {t('tax.tools.title')}
            </h2>
            <p className="text-sm text-muted-foreground" data-testid="tax-sales-moved">
              {t('tax.tools.salesMoved')}{' '}
              <Link className="text-primary underline" to="/transactions?view=sales">
                {t('tax.tools.salesLink')}
              </Link>
            </p>
            {/* WAI-ARIA tabs: one Tab stop, arrows/Home/End move between tools, each tab names its panel. */}
            <div
              role="tablist"
              aria-labelledby="tax-tools-title"
              className="flex flex-wrap gap-x-1 border-b"
              onKeyDown={onTabKey}
            >
              {TOOLS.map((k) => (
                <button
                  key={k}
                  id={`tax-tool-${k}`}
                  type="button"
                  role="tab"
                  aria-selected={tool === k}
                  aria-controls="tax-tool-panel"
                  tabIndex={tool === k ? 0 : -1}
                  className={cn(
                    'min-h-11 shrink-0 border-b-2 px-3 text-sm whitespace-nowrap',
                    tool === k
                      ? 'border-primary font-medium text-primary'
                      : 'border-transparent text-foreground/75 hover:text-foreground',
                  )}
                  onClick={() => go(k)}
                  data-testid={`tax-tool-${k}`}
                >
                  {t(`tax.tools.${k}`)}
                </button>
              ))}
            </div>
            <div
              id="tax-tool-panel"
              role="tabpanel"
              aria-labelledby={`tax-tool-${tool}`}
              tabIndex={0}
              data-testid={`tax-tool-panel-${tool}`}
            >
              {tool === 'planner' && (
                <Suspense fallback={<div className="h-64 animate-pulse rounded-card bg-muted" aria-busy="true" />}>
                  <PlannerTab data={data} result={result} />
                </Suspense>
              )}
              {tool === 'report' && <ReportTab data={data} result={result} />}
              {tool === 'checks' && (
                <Suspense fallback={<div className="h-64 animate-pulse rounded-card bg-muted" aria-busy="true" />}>
                  <CrossChecksTab data={data} year={result.year} />
                </Suspense>
              )}
              {tool === 'details' && (
                <div className="space-y-4">
                  <ResultCard result={result} gainSection={data.raw.settings.gainSection} />
                  <PolicyComparison data={data} year={result.year} />
                  <Pools data={data} />
                  <MarginalChart result={result} />
                  <Flags data={data} result={result} />
                </div>
              )}
              {tool === 'settings' && (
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
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
