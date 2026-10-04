import { useTranslation } from 'react-i18next';
import Decimal from 'decimal.js';
import { Card, CardTitle } from '@/components/ui/card';
import { usePrefs } from '@/app/prefs';
import type { TaxYearResult } from '@/domain/tax/model';
import type { TaxData } from './useTaxData';
import { Note, SimpleTable, thb, yearLabel } from './ui';

/**
 * "Report": the figures for ภ.ง.ด.90 (spec §7.6 item 10). The PDF/Excel tax pack is M7; this tab already shows the
 * numbers it will contain, so they can be checked against the form today.
 */
export function ReportTab({ data, result }: { data: TaxData; result: TaxYearResult }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const f = result.foreign;
  const m = result.main;
  const section = data.raw.settings.gainSection;
  const rows: [string, string][] = [
    [t('tax.report.remitted'), f?.remittedTHB ?? '0'],
    [t('tax.report.principal'), f ? new Decimal(f.principalTHB).toFixed() : '0'],
    [t('tax.report.pre2024'), f?.pre2024THB ?? '0'],
    [t('tax.report.gain', { section }), m.assessable.gain],
    [t('tax.report.dividend'), m.assessable.dividend],
    [t('tax.report.interest'), m.assessable.interest],
    [t('tax.report.exempt'), f?.exemptIncomeTHB ?? '0'],
    [t('tax.report.usTax'), f?.dividendWhtTHB ?? '0'],
    [t('tax.report.credit'), m.ftc.credit],
    [t('tax.report.tax'), m.tax],
    [t('tax.report.payable'), m.payable],
  ];
  return (
    <div className="space-y-4">
      <Card className="space-y-3" data-testid="report-card">
        <CardTitle>{t('tax.report.title', { year: yearLabel(result.year, locale) })}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {t('tax.report.basis', {
            cost: t(`tax.settings.${data.raw.settings.costMethod === 'AVERAGE' ? 'average' : 'fifo'}`),
            policy: t(`tax.policy.${data.raw.settings.policy}`),
          })}
        </p>
        <SimpleTable
          head={[t('tax.calc.item'), t('tax.report.amount')]}
          rows={rows.map(([k, v]) => [k, thb(v)])}
          testId="report-table"
        />
        {data.model.allocation.warnings.some((w) => w.kind === 'FX_MISSING' || w.kind === 'SHORTFALL') && (
          <Note tone="danger">{t('tax.report.incomplete')}</Note>
        )}
        <Note>{t('tax.report.form')}</Note>
      </Card>
      <Note>{t('tax.report.m7')}</Note>
    </div>
  );
}
