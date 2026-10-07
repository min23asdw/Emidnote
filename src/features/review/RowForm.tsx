import { useMemo, useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Money2, SourceDocument, Transaction } from '@/domain/types';
import { Button } from '@/components/ui/button';
import { NumberInput } from '@/components/ui/number-input';
import { validateParse } from '@/parsers/validate';
import { isAmount } from '@/parsers/numbers';
import { rederive } from '@/parsers/dime/rows';
import type { NewRow, RowEdit } from '@/review/actions';

type Field = 'units' | 'unitPrice' | 'grossC' | 'grossT' | 'feeC' | 'feeT' | 'whtC' | 'whtT' | 'totalC' | 'totalT';
type Values = Record<Field, string> & { orderId: string; type: string; symbol: string; settlementDate: string };

const blank: Values = {
  orderId: '',
  type: 'BUY',
  symbol: '',
  settlementDate: '',
  units: '',
  unitPrice: '',
  grossC: '',
  grossT: '',
  feeC: '0.00',
  feeT: '0.00',
  whtC: '0.00',
  whtT: '0.00',
  totalC: '',
  totalT: '',
};

function fromRow(r: Transaction): Values {
  return {
    orderId: r.orderId,
    type: r.type,
    symbol: r.symbol,
    settlementDate: r.settlementDate,
    units: r.units,
    unitPrice: r.unitPrice,
    grossC: r.gross.ccy,
    grossT: r.gross.thb ?? '',
    feeC: r.feeInclVat.ccy,
    feeT: r.feeInclVat.thb ?? '',
    whtC: r.withholdingTax.ccy,
    whtT: r.withholdingTax.thb ?? '',
    totalC: r.total.ccy,
    totalT: r.total.thb ?? '',
  };
}

const money = (c: string, t: string): Money2 => ({ ccy: c, thb: t === '' ? null : t });
const ROW_INPUT = 'num mt-0.5 h-10 w-full rounded-lg border bg-background px-2 text-sm';
const NUMERIC: Field[] = ['units', 'unitPrice', 'grossC', 'grossT', 'feeC', 'feeT', 'whtC', 'whtT', 'totalC', 'totalT'];

interface RowFormProps {
  doc: SourceDocument;
  /** The row to edit; omit to add a new row. */
  row?: Transaction;
  onSave(value: { edit: RowEdit } | { add: NewRow }): void;
  onCancel(): void;
}

/** Spec §10.3.5 F/G/I: edit or add a row, with V1/V2 re-checked as you type. */
export function RowForm({ doc, row, onSave, onCancel }: RowFormProps) {
  const { t } = useTranslation();
  const [v, setV] = useState<Values>(row ? fromRow(row) : { ...blank, settlementDate: doc.effectiveDate ?? '' });
  const ccy = doc.docType === 'TH_CONFIRMATION_NOTE' ? 'THB' : 'USD';
  const valid =
    NUMERIC.every((f) =>
      f === 'grossT' || f === 'feeT' || f === 'whtT' || f === 'totalT' ? v[f] === '' || isAmount(v[f]) : isAmount(v[f]),
    ) &&
    (!!row || (v.orderId !== '' && v.symbol !== '' && /^\d{4}-\d{2}-\d{2}$/.test(v.settlementDate)));

  const live = useMemo(() => {
    if (!valid) return null;
    const base: Transaction =
      row ??
      ({
        id: 'new',
        dedupeKey: '',
        tradeKey: '',
        documentId: doc.id,
        orderId: v.orderId,
        market: ccy === 'THB' ? 'TH' : 'OFFSHORE',
        instrument: 'STOCK',
        tradeDate: doc.effectiveDate ?? v.settlementDate,
        currency: ccy,
        rowWarnings: [],
      } as unknown as Transaction);
    const candidate = rederive({
      ...base,
      type: v.type as Transaction['type'],
      symbol: v.symbol,
      settlementDate: v.settlementDate,
      units: v.units.replace(/,/g, ''),
      unitPrice: v.unitPrice.replace(/,/g, ''),
      gross: money(v.grossC.replace(/,/g, ''), v.grossT.replace(/,/g, '')),
      feeInclVat: money(v.feeC.replace(/,/g, ''), v.feeT.replace(/,/g, '')),
      withholdingTax: money(v.whtC.replace(/,/g, ''), v.whtT.replace(/,/g, '')),
      total: money(v.totalC.replace(/,/g, ''), v.totalT.replace(/,/g, '')),
    });
    return validateParse({
      docType: doc.docType,
      parserId: '',
      parserVersion: 0,
      pageCount: 0,
      header: {},
      rows: [candidate],
      issues: [],
    }).filter((i) => i.rule === 'V1' || i.rule === 'V2');
  }, [v, valid, row, doc, ccy]);

  const submit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!valid) return;
    const common = {
      type: v.type as Transaction['type'],
      symbol: v.symbol,
      settlementDate: v.settlementDate,
      units: v.units,
      unitPrice: v.unitPrice,
      gross: money(v.grossC, v.grossT),
      feeInclVat: money(v.feeC, v.feeT),
      withholdingTax: money(v.whtC, v.whtT),
      total: money(v.totalC, v.totalT),
    };
    onSave(row ? { edit: common } : { add: { ...common, orderId: v.orderId } });
  };

  const input = (f: keyof Values, label: string, extra = '') => (
    <label className={`block text-xs ${extra}`}>
      <span className="text-muted-foreground">{label}</span>
      {NUMERIC.includes(f as Field) ? (
        <NumberInput
          className={ROW_INPUT}
          name={f}
          value={v[f]}
          onValueChange={(raw) => setV((old) => ({ ...old, [f]: raw }))}
        />
      ) : (
        <input
          className={ROW_INPUT}
          name={f}
          value={v[f]}
          onChange={(e) => setV((old) => ({ ...old, [f]: e.target.value }))}
        />
      )}
    </label>
  );
  const pair = (c: Field, th: Field, label: string) => (
    <fieldset className="grid grid-cols-2 gap-2">
      <legend className="mb-0.5 text-xs font-medium">{label}</legend>
      {input(c, ccy)}
      {ccy !== 'THB' && input(th, t('review.edit.thb'))}
    </fieldset>
  );

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border bg-background p-3" data-testid="row-form">
      <p className="font-medium">{row ? t('review.edit.title') : t('review.edit.addTitle')}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {row ? null : input('orderId', t('review.edit.orderId'))}
        <label className="block text-xs">
          <span className="text-muted-foreground">{t('review.edit.type')}</span>
          <select
            className="mt-0.5 h-10 w-full rounded-lg border bg-background px-2 text-sm"
            value={v.type}
            onChange={(e) => setV((o) => ({ ...o, type: e.target.value }))}
          >
            {['BUY', 'SEL', 'REW', 'EXC', 'EXP'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        {input('symbol', t('review.edit.symbol'))}
        {input('settlementDate', t('review.edit.settlementDate'))}
        {input('units', t('review.edit.units'))}
        {input('unitPrice', t('review.edit.unitPrice'))}
      </div>
      {pair('grossC', 'grossT', t('review.edit.gross'))}
      {pair('feeC', 'feeT', t('review.edit.fee'))}
      {ccy !== 'THB' && pair('whtC', 'whtT', t('review.edit.wht'))}
      {pair('totalC', 'totalT', t('review.edit.total'))}
      <div aria-live="polite" className="text-sm" data-testid="row-form-check">
        {!valid ? (
          <span className="text-danger">{t('review.edit.invalid')}</span>
        ) : live && live.length > 0 ? (
          <ul className="list-disc pl-5 text-danger">
            {live.map((i, n) => (
              <li key={n}>
                {i.message} {i.details?.diff ? `(${i.details.diff})` : ''}
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-positive">{t('review.edit.ok')}</span>
        )}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {t('review.edit.cancel')}
        </Button>
        <Button type="submit" disabled={!valid}>
          {t('review.edit.save')}
        </Button>
      </div>
    </form>
  );
}
