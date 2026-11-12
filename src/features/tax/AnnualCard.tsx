import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/dexie';
import { Button } from '@/components/ui/button';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { usePrefs } from '@/app/prefs';
import {
  ANNUAL_FIELDS,
  compareAnnual,
  type AnnualField,
  type AnnualLine,
  type AnnualStatus,
  type DimeAnnualSummary,
} from '@/domain/tax/annualSummary';
import { deleteAnnualSummary, readAnnualSummaries, saveAnnualSummary } from './annualStore';
import { useAutoSave } from './useAutoSave';
import { listedMovements, type TaxData } from './useTaxData';
import { AutoSaveStatus, Field, Note, SimpleTable, thb, TitleInfo, usd, yearLabel } from './ui';

const DEC = /^\d*(\.\d*)?$/;
const TONE: Record<AnnualStatus, BadgeTone> = {
  match: 'positive',
  dimeMore: 'negative',
  recordsMore: 'warn',
  notEntered: 'neutral',
};
const GROUP: Record<AnnualField, 'sentOut' | 'broughtIn' | 'dividend'> = {
  sentOutUSD: 'sentOut',
  sentOutTHB: 'sentOut',
  broughtInUSD: 'broughtIn',
  broughtInTHB: 'broughtIn',
  dividendGrossUSD: 'dividend',
  dividendWhtUSD: 'dividend',
};

const money = (l: AnnualLine, v: string) => (l.ccy === 'USD' ? usd(v) : thb(v));

/**
 * M9 (spec §4.8): the yearly totals from Dime's in-app summary, typed in and compared with the records. One hint per
 * group (sent out, brought in, dividends) for the first line that differs, so the card says what to do next.
 */
export function AnnualCard({ data, year }: { data: TaxData; year: number }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const summaries = useLiveQuery(() => readAnnualSummaries(getDb()));
  if (!summaries) return <div className="h-64 animate-pulse rounded-card bg-muted" aria-busy="true" />;
  const summary = summaries[year];
  const cmp = compareAnnual(year, summary, listedMovements(data), data.model.dividends);
  const hints = new Map<string, AnnualLine>();
  for (const l of cmp.lines) {
    if ((l.status === 'dimeMore' || l.status === 'recordsMore') && !hints.has(GROUP[l.field]))
      hints.set(GROUP[l.field], l);
  }

  return (
    <Card className="space-y-4" data-testid="annual-card">
      <TitleInfo
        as="h2"
        className="text-lg"
        title={t('tax.annual.title', { year: yearLabel(year, locale) })}
        info={
          <>
            <span className="block">{t('tax.annual.intro')}</span>
            <span className="block">{t('tax.annual.tolerance')}</span>
            {data.model.principal.source === 'ESTIMATE' && (
              <span className="block">{t('tax.annual.principalEstimated')}</span>
            )}
            {cmp.dividendsEstimated && <span className="block">{t('tax.annual.estimated')}</span>}
          </>
        }
        testId="annual-info"
      />
      <AnnualForm key={year} year={year} summary={summary} />
      <SimpleTable
        testId="annual-table"
        head={[
          t('tax.annual.head.item'),
          t('tax.annual.head.dime'),
          t('tax.annual.head.records'),
          t('tax.annual.head.diff'),
          '',
        ]}
        rows={cmp.lines.map((l) => [
          t(`tax.annual.field.${l.field}`),
          l.dime === undefined ? '–' : money(l, l.dime),
          <span key="r" title={t('tax.annual.count', { count: l.count })}>
            {money(l, l.records)}
          </span>,
          l.diff === undefined ? '–' : money(l, l.diff),
          <Badge key="s" tone={TONE[l.status]} data-testid={`annual-status-${l.field}`}>
            {t(`tax.annual.status.${l.status}`)}
          </Badge>,
        ])}
      />
      {[...hints.entries()].map(([group, l]) => (
        <Note key={group} tone={l.status === 'dimeMore' ? 'danger' : 'warn'} testId={`annual-hint-${group}`}>
          {t(`tax.annual.hint.${group}_${l.status}`, { diff: money(l, l.diff!.replace(/^-/, '')) })}
        </Note>
      ))}
    </Card>
  );
}

function AnnualForm({ year, summary }: { year: number; summary: DimeAnnualSummary | undefined }) {
  const { t } = useTranslation();
  const valuesOf = (s: DimeAnnualSummary | undefined): Record<string, string> => ({
    ...Object.fromEntries(ANNUAL_FIELDS.map((f) => [f, s?.[f] ?? ''])),
    note: s?.note ?? '',
  });
  const [v, setV] = useState(() => valuesOf(summary));
  // Saves by itself like step 1 (user feedback); emptying every box removes the year's summary.
  const save = useAutoSave(v, (x) =>
    Object.values(x).every((s) => s.trim() === '')
      ? deleteAnnualSummary(getDb(), year)
      : saveAnnualSummary(getDb(), { year, ...x } as DimeAnnualSummary),
  );

  return (
    <div className="space-y-3" data-testid="annual-form">
      <div className="grid gap-3 sm:grid-cols-2">
        {ANNUAL_FIELDS.map((f) => (
          <Field
            key={f}
            label={t(`tax.annual.field.${f}`)}
            inputMode="decimal"
            value={v[f]}
            onChange={(e) => DEC.test(e.target.value) && setV((x) => ({ ...x, [f]: e.target.value }))}
            error={save.errors.has(f) ? t('tax.err.number') : null}
            data-testid={`annual-${f}`}
          />
        ))}
      </div>
      <Field
        label={t('tax.annual.note')}
        value={v.note}
        maxLength={500}
        onChange={(e) => setV((x) => ({ ...x, note: e.target.value }))}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AutoSaveStatus state={save} testId="annual-status" />
        {summary && (
          <Button variant="ghost" onClick={() => setV(valuesOf(undefined))} data-testid="annual-remove">
            {t('tax.annual.remove')}
          </Button>
        )}
      </div>
    </div>
  );
}
