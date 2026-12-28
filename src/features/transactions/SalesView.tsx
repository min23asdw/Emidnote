import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePrefs } from '@/app/prefs';
import { SalesTab } from '@/features/tax/SalesTab';
import { TaxErrorBoundary } from '@/features/tax/TaxErrorBoundary';
import { useTaxData } from '@/features/tax/useTaxData';
import { Select, yearLabel } from '@/features/tax/ui';
import { cn } from '@/lib/cn';

/**
 * "Sales and cost" on the Transactions page (user feedback: what a sale cost, and from which purchases, is needed
 * often; it was a tool at the foot of the Tax page). The figures are the tax engine's, so they match the Tax page.
 */
export function SalesView() {
  return (
    <TaxErrorBoundary>
      <Sales />
    </TaxErrorBoundary>
  );
}

function Sales() {
  const { t } = useTranslation();
  const locale = usePrefs((s) => s.locale);
  const data = useTaxData({ reuseLast: true });
  const [picked, setPicked] = useState<number | null>(null);
  if (!data) return <div className="h-64 animate-pulse rounded-card bg-muted" aria-busy="true" />;
  const years = data.model.sales.years.map((y) => y.year);
  // Until the user picks one: the latest year with a sale, else the current year.
  const withSales = years.filter((y) => data.model.sales.rows.some((r) => r.sellDate.startsWith(String(y))));
  const year = picked ?? (withSales.length ? Math.max(...withSales) : Number(data.today.slice(0, 4)));
  const choices = [...new Set([...years, year])].sort((a, b) => a - b);
  return (
    <div className="space-y-4">
      {years.length > 0 &&
        (choices.length <= 6 ? (
          // A few years: all of them in sight at once, one press to switch (a dropdown hides them behind a click).
          <div role="group" aria-label={t('tax.sales.pickYear')} data-testid="sales-year" className="flex">
            <div className="inline-flex max-w-full gap-1 overflow-x-auto rounded-xl bg-muted p-1">
              {choices.map((y) => (
                <button
                  key={y}
                  type="button"
                  aria-pressed={y === year}
                  onClick={() => setPicked(y)}
                  className={cn(
                    'num min-h-9 rounded-lg px-4 text-sm whitespace-nowrap transition-[background-color,color,box-shadow] duration-150 pointer-coarse:min-h-11',
                    y === year
                      ? 'bg-card font-semibold text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {yearLabel(y, locale)}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <Select
            label={t('tax.year')}
            value={year}
            onChange={(e) => setPicked(Number(e.target.value))}
            className="w-36"
            data-testid="sales-year"
          >
            {choices.map((y) => (
              <option key={y} value={y}>
                {yearLabel(y, locale)}
              </option>
            ))}
          </Select>
        ))}
      <SalesTab data={data} year={year} />
    </div>
  );
}
