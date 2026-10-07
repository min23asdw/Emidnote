import { useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import { getDb } from '@/db/dexie';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardTitle } from '@/components/ui/card';
import { usePrefs } from '@/app/prefs';
import { formatDate } from '@/lib/formatDate';
import type { TaxYearResult } from '@/domain/tax/model';
import type { Dividend } from '@/domain/tax/types';
import { dividendsWithoutTreaty } from '@/domain/tax/w8ben';
import { deleteDividend, newId, saveDividend, TaxInputError } from './taxStore';
import type { TaxData } from './useTaxData';
import { Field, InfoTip, Note, pct, ScrollBox, SimpleTable, Stat, thb, TitleInfo, usd, yearLabel } from './ui';

const DEC = /^\d*(\.\d*)?$/;

export function CreditCard({ result }: { result: TaxYearResult }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const f = result.foreign;
  const c = result.main.ftc;
  return (
    <Card className="space-y-3" data-testid="ftc-card">
      <TitleInfo
        as="h2"
        className="text-lg"
        title={t('tax.ftc.title', { year: yearLabel(result.year, locale) })}
        info={
          <>
            <span className="block">{t('tax.ftc.formula')}</span>
            <span className="block">{t('tax.ftc.no47bis')}</span>
            <span className="block">{t('tax.ftc.cashflow')}</span>
            <span className="block">{t('tax.ftc.rdTool')}</span>
          </>
        }
        testId="ftc-info"
      />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label={t('tax.ftc.gross')} value={thb(f?.dividendGrossTHB ?? '0')} />
        <Stat label={t('tax.ftc.usTax')} value={thb(f?.dividendWhtTHB ?? '0')} />
        <Stat label={t('tax.ftc.limit')} value={thb(c.limit)} />
        <Stat
          label={t('tax.ftc.credit')}
          value={thb(c.credit)}
          sub={t('tax.ftc.excess', { v: thb(c.excess) })}
          testId="ftc-credit"
        />
      </div>
    </Card>
  );
}

export function DividendList({ data }: { data: TaxData }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const [adding, setAdding] = useState(false);
  const remove = (id: string) => (
    <Button
      variant="ghost"
      size="sm"
      aria-label={t('tax.form.remove')}
      onClick={() => void deleteDividend(getDb(), id)}
    >
      <Trash2 className="size-4" aria-hidden />
    </Button>
  );
  const suspicious = new Set(dividendsWithoutTreaty(data.raw.dividends).map((d) => d.id));
  // Hand-entered rows and statement estimates together, as the allocator sees them.
  const rows = data.model.dividends;
  const sd = data.model.statementDividends;
  const name = (d: Dividend) =>
    d.source === 'STATEMENT' ? (
      <span className="flex flex-wrap items-center gap-1">
        {t('tax.div.fromStatement')} <Badge tone="info">{t('tax.div.estimated')}</Badge>
      </span>
    ) : (
      <span>
        {d.symbol} {suspicious.has(d.id) && <Badge tone="negative">{pct(d.whtRate, 0)}</Badge>}
      </span>
    );
  const when = (d: Dividend) =>
    d.source === 'STATEMENT' && d.periodFrom
      ? `${formatDate(d.periodFrom, locale)} – ${formatDate(d.payDate, locale)}`
      : formatDate(d.payDate, locale);
  // Estimates are derived from the statements on every read, so there is nothing to delete.
  const action = (d: Dividend) => (d.source === 'STATEMENT' ? null : remove(d.id));
  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>{t('tax.div.title')}</CardTitle>
        {!adding && (
          <Button size="sm" onClick={() => setAdding(true)} data-testid="div-add">
            <Plus className="size-4" aria-hidden /> {t('tax.div.add')}
          </Button>
        )}
      </div>
      {suspicious.size > 0 && (
        <Note tone="danger" testId="div-30">
          {t('tax.div.thirty', { count: suspicious.size })}
        </Note>
      )}
      {sd.latest && (
        <p className="flex items-center gap-1 text-sm text-muted-foreground" data-testid="div-statement-note">
          <span>{t('tax.div.statementShort')}</span>
          <InfoTip testId="div-statement-info">
            {t('tax.div.statementNote', {
              count: sd.estimates.length,
              total: usd(sd.latest.dividendsToDateUSD),
              date: formatDate(sd.latest.asOf, locale),
            })}
          </InfoTip>
        </p>
      )}
      {sd.warnings.map((w) => (
        <Note key={w.asOf} tone="warn">
          {t('tax.div.statementDrop', { date: formatDate(w.asOf, locale), from: usd(w.fromUSD), to: usd(w.toUSD) })}
        </Note>
      ))}
      {adding && <DividendForm onDone={() => setAdding(false)} />}
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
          {t('tax.div.empty')}
        </p>
      ) : (
        <>
          <ScrollBox label={t('tax.div.title')} className="sm:hidden">
            <ul className="space-y-2" data-testid="div-cards">
              {rows.map((d) => (
                <li
                  key={d.id}
                  className="flex items-start justify-between gap-2 rounded-lg border bg-background p-3 text-sm"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="font-medium">{name(d)}</div>
                    <div className="text-xs text-muted-foreground">{when(d)}</div>
                    <div className="num text-xs">
                      {t('tax.div.gross')} {usd(d.grossUSD)} · {t('tax.div.wht')} {usd(d.whtUSD)} · {t('tax.div.net')}{' '}
                      {usd(d.netUSD)}
                    </div>
                  </div>
                  {action(d)}
                </li>
              ))}
            </ul>
          </ScrollBox>
          <SimpleTable
            className="hidden sm:block"
            scroll={t('tax.div.title')}
            testId="div-table"
            head={[
              t('tax.div.symbol'),
              t('tax.div.payDate'),
              t('tax.div.gross'),
              t('tax.div.wht'),
              t('tax.div.net'),
              '',
            ]}
            rows={rows.map((d) => [
              <span key="s" className="font-medium">
                {name(d)}
              </span>,
              when(d),
              usd(d.grossUSD),
              usd(d.whtUSD),
              usd(d.netUSD),
              <span key="x">{action(d)}</span>,
            ])}
          />
        </>
      )}
    </Card>
  );
}

function DividendForm({ onDone }: { onDone(): void }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ symbol: '', payDate: '', gross: '', wht: '', note: '' });
  const [errors, setErrors] = useState<Set<string> | null>(null);
  const err = (path: string, message = t('tax.err.number')) => (errors?.has(path) ? message : null);
  const num = (k: 'gross' | 'wht') => (e: { target: { value: string } }) =>
    DEC.test(e.target.value) && setV((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      await saveDividend(getDb(), {
        id: newId('div'),
        symbol: v.symbol,
        payDate: v.payDate,
        grossUSD: v.gross,
        whtUSD: v.wht || '0',
        ...(v.note ? { note: v.note } : {}),
      });
      onDone();
    } catch (err) {
      if (!(err instanceof TaxInputError)) throw err;
      setErrors(new Set(err.fields));
    }
  };
  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="space-y-3 rounded-xl border bg-background p-3"
      data-testid="div-form"
    >
      <div className="grid gap-3 sm:grid-cols-4">
        <Field
          label={t('tax.div.symbol')}
          value={v.symbol}
          maxLength={24}
          onChange={(e) => setV({ ...v, symbol: e.target.value })}
          error={err('symbol', t('tax.err.required'))}
          data-testid="div-symbol"
        />
        <Field
          label={t('tax.div.payDate')}
          type="date"
          value={v.payDate}
          onChange={(e) => setV({ ...v, payDate: e.target.value })}
          error={err('payDate', t('tax.err.date'))}
          data-testid="div-date"
        />
        <Field
          label={t('tax.div.gross')}
          inputMode="decimal"
          value={v.gross}
          onChange={num('gross')}
          error={err('grossUSD')}
          data-testid="div-gross"
        />
        <Field
          label={t('tax.div.wht')}
          inputMode="decimal"
          value={v.wht}
          onChange={num('wht')}
          error={err('whtUSD', t('tax.err.wht'))}
          data-testid="div-wht"
        />
      </div>
      {errors && (
        <p role="alert" className="text-sm text-danger">
          {t('tax.form.invalidMarked')}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" data-testid="div-save">
          {t('tax.form.save')}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          {t('tax.form.cancel')}
        </Button>
      </div>
    </form>
  );
}

/** Dime files and renews the W-8BEN; the app only explains what a lapse looks like (spec §7.8, changed in M6). */
export function W8benCard() {
  const { t } = useTranslation();
  return (
    <Card className="space-y-3" data-testid="w8ben-card">
      <CardTitle>W-8BEN</CardTitle>
      <p className="text-sm">{t('tax.w8ben.dime')}</p>
      <p className="text-sm text-muted-foreground">{t('tax.w8ben.check')}</p>
    </Card>
  );
}
