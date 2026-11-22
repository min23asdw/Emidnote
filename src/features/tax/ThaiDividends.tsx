import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import Decimal from 'decimal.js';
import { getDb } from '@/db/dexie';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardTitle } from '@/components/ui/card';
import { usePrefs } from '@/app/prefs';
import { formatDate } from '@/lib/formatDate';
import type { TaxYearResult } from '@/domain/tax/model';
import { thaiCredit } from '@/domain/tax/thaiDividends';
import type { ThaiDividend, ThaiDividendOption } from '@/domain/tax/types';
import { deleteThaiDividend, saveTaxYear } from './taxStore';
import type { TaxData } from './useTaxData';
import { ThaiDividendForm } from './ThaiDividendForm';
import { Note, Stat, thb, yearLabel } from './ui';

/** "ปันผลหุ้นไทย": Thai (SET) dividends of the selected year, the FINAL / INCLUDE choice and what each costs. */
export function ThaiDividendSection({ data, result }: { data: TaxData; result: TaxYearResult }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const [editing, setEditing] = useState<ThaiDividend | 'new' | null>(null);
  const year = result.year;
  const rows = data.raw.thaiDividends.filter((d) => d.payDate.startsWith(`${year}-`));
  const th = result.thai;

  const row = (d: ThaiDividend) => (
    <li key={d.id} className="flex items-start justify-between gap-2 rounded-lg border bg-background p-3 text-sm">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2 font-medium">
          {d.symbol} <Badge tone="info">{t(`tax.thai.rate.${d.creditRate}`)}</Badge>
        </div>
        <div className="text-xs text-muted-foreground">
          {formatDate(d.payDate, locale)}
          {d.note ? ` · ${d.note}` : ''}
        </div>
        <div className="num text-xs">
          {t('tax.thai.gross')} {thb(d.grossTHB)} · {t('tax.thai.wht')} {thb(d.whtTHB)} · {t('tax.thai.credit')}{' '}
          {thb(thaiCredit(d.grossTHB, d.creditRate))}
        </div>
      </div>
      <div className="flex shrink-0 gap-1">
        <Button
          variant="ghost"
          className="min-h-11 min-w-11 px-0"
          aria-label={t('tax.thai.edit')}
          onClick={() => setEditing(d)}
          data-testid="thdiv-edit"
        >
          <Pencil className="size-4" aria-hidden />
        </Button>
        <Button
          variant="ghost"
          className="min-h-11 min-w-11 px-0"
          aria-label={t('tax.form.remove')}
          onClick={() => void deleteThaiDividend(getDb(), d.id)}
          data-testid="thdiv-remove"
        >
          <Trash2 className="size-4" aria-hidden />
        </Button>
      </div>
    </li>
  );

  return (
    <Card className="space-y-3" data-testid="thai-dividends">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>{t('tax.thai.title', { year: yearLabel(year, locale) })}</CardTitle>
        {editing === null && (
          <Button size="sm" className="min-h-11" onClick={() => setEditing('new')} data-testid="thdiv-add">
            <Plus className="size-4" aria-hidden /> {t('tax.thai.add')}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">{t('tax.thai.intro')}</p>
      {editing !== null && (
        <ThaiDividendForm
          key={editing === 'new' ? 'new' : editing.id}
          {...(editing === 'new' ? {} : { initial: editing })}
          onDone={() => setEditing(null)}
        />
      )}
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
          {t('tax.thai.empty')}
        </p>
      ) : (
        <>
          <ul className="space-y-2" data-testid="thdiv-list">
            {rows.map(row)}
          </ul>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="thdiv-totals">
            <Stat label={t('tax.thai.totalGross')} value={thb(th.totals.grossTHB)} testId="thdiv-total-gross" />
            <Stat label={t('tax.thai.totalWht')} value={thb(th.totals.whtTHB)} testId="thdiv-total-wht" />
            <Stat label={t('tax.thai.totalCredit')} value={thb(th.totals.creditTHB)} testId="thdiv-total-credit" />
            <Stat
              label={t('tax.thai.totalAssessable')}
              value={thb(th.totals.assessableTHB)}
              testId="thdiv-total-assessable"
            />
          </div>
          <OptionChoice result={result} />
        </>
      )}
    </Card>
  );
}

/** The all-or-nothing choice for the year, with both outcomes and the cheaper one marked. */
function OptionChoice({ result }: { result: TaxYearResult }) {
  const { t } = useTranslation();
  const { thai: th, year } = result;
  const extra = new Decimal(th.comparison.extraIfInclude);
  const pick = (option: ThaiDividendOption) =>
    void saveTaxYear(getDb(), { ...result.record, thaiDividendOption: option });
  const choices: { id: ThaiDividendOption; label: string; help: string }[] = [
    { id: 'FINAL', label: t('tax.thai.final'), help: t('tax.thai.finalHelp', { wht: thb(th.totals.whtTHB) }) },
    { id: 'INCLUDE', label: t('tax.thai.include'), help: t('tax.thai.includeHelp') },
  ];
  return (
    <fieldset className="space-y-2" data-testid="thdiv-option">
      <legend className="text-sm font-medium">{t('tax.thai.optionTitle', { year })}</legend>
      {choices.map((c) => (
        <label
          key={c.id}
          className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm has-checked:border-primary has-checked:bg-primary/5"
        >
          <input
            type="radio"
            name={`thai-option-${year}`}
            className="mt-0.5 size-5 shrink-0"
            checked={th.option === c.id}
            onChange={() => pick(c.id)}
            data-testid={`thdiv-opt-${c.id}`}
          />
          <span className="space-y-0.5">
            <span className="flex flex-wrap items-center gap-2 font-medium">
              {c.label}
              {th.comparison.recommended === c.id && <Badge tone="info">{t('tax.thai.recommended')}</Badge>}
            </span>
            <span className="block text-muted-foreground">{c.help}</span>
          </span>
        </label>
      ))}
      <div className="space-y-1 rounded-lg bg-muted/50 p-3 text-sm" data-testid="thdiv-compare">
        <p className="num">
          {t('tax.thai.cmpInclude', {
            delta: thb(th.comparison.deltaTax),
            credit: thb(th.totals.creditTHB),
            wht: thb(th.totals.whtTHB),
          })}
        </p>
        <p className="font-medium" data-testid="thdiv-verdict">
          {extra.lt(0)
            ? t('tax.thai.verdictRefund', { v: thb(extra.abs().toFixed()) })
            : extra.gt(0)
              ? t('tax.thai.verdictPay', { v: thb(extra.toFixed()) })
              : t('tax.thai.verdictSame')}
        </p>
      </div>
      {th.comparison.recommended !== th.option && (
        <Note tone="warn" testId="thdiv-switch">
          {t('tax.thai.switch', {
            option: t(`tax.thai.${th.comparison.recommended === 'FINAL' ? 'final' : 'include'}`),
          })}
        </Note>
      )}
    </fieldset>
  );
}

/** Shown when the ledger has Thai-market trades up to this year but no Thai dividend is entered for it. */
export function ThaiDividendNotice({ data, year }: { data: TaxData; year: number }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const first = data.model.firstThaiTradeYear;
  if (first === null || first > year) return null;
  if (data.raw.thaiDividends.some((d) => d.payDate.startsWith(`${year}-`))) return null;
  return (
    <Note tone="warn" testId="thai-div-notice">
      <span>
        {t('tax.thai.notice', { year: yearLabel(year, locale) })}{' '}
        <a className="text-primary underline" href="#step-dividends">
          {t('tax.thai.noticeLink')}
        </a>
      </span>
    </Note>
  );
}
