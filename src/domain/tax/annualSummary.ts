import Decimal from 'decimal.js';
import type { DecStr } from '../types';
import type { CashMovement, Dividend } from './types';

/**
 * M9 (spec §4.8): Dime's "สรุปกระแสเงินสดและเงินปันผลจากต่างประเทศ" is an in-app screen, not a document, so the user
 * copies its yearly totals here and the app compares them with the records it computes from. The totals are only a
 * check: nothing is calculated from them, because a yearly sum can't say when in the year money moved.
 */
export interface DimeAnnualSummary {
  /** Gregorian. */
  year: number;
  /** Money sent from Thailand to the USD account (THB paid and USD received). */
  sentOutTHB?: DecStr;
  sentOutUSD?: DecStr;
  /** Money brought back into Thailand (USD paid out and THB received). */
  broughtInUSD?: DecStr;
  broughtInTHB?: DecStr;
  /** Dividends of the year before US withholding, and the withholding. */
  dividendGrossUSD?: DecStr;
  dividendWhtUSD?: DecStr;
  note?: string;
}

export const ANNUAL_FIELDS = [
  'sentOutUSD',
  'sentOutTHB',
  'broughtInUSD',
  'broughtInTHB',
  'dividendGrossUSD',
  'dividendWhtUSD',
] as const;
export type AnnualField = (typeof ANNUAL_FIELDS)[number];

export type AnnualStatus = 'match' | 'dimeMore' | 'recordsMore' | 'notEntered';

export interface AnnualLine {
  field: AnnualField;
  ccy: 'USD' | 'THB';
  /** As typed from the Dime app; absent when not entered. */
  dime?: DecStr;
  /** What the app's records add up to for the year. */
  records: DecStr;
  /** dime − records; absent when not entered. */
  diff?: DecStr;
  status: AnnualStatus;
  /** How many records make up `records`. */
  count: number;
}

export interface AnnualComparison {
  year: number;
  lines: AnnualLine[];
  /** Some of the year's dividends are statement estimates (withholding assumed 15%). */
  dividendsEstimated: boolean;
}

/** Differences within these are rounding: Dime converts each movement to baht and sums the rounded amounts. */
export const ANNUAL_TOLERANCE: Record<'USD' | 'THB', DecStr> = { USD: '0.01', THB: '1' };

const ccyOf = (f: AnnualField): 'USD' | 'THB' => (f.endsWith('THB') ? 'THB' : 'USD');

/** The records each total is compared with. Sent out = what the allocator counts as principal coming in. */
function recordsOf(
  field: AnnualField,
  moves: readonly CashMovement[],
  divs: readonly Dividend[],
): (DecStr | undefined)[] {
  const out = moves.filter((m) => m.kind === 'THB_TO_USD' || m.kind === 'DEPOSIT_USD');
  const home = moves.filter((m) => m.kind === 'USD_TO_THB' && m.isRemittanceToThailand);
  switch (field) {
    case 'sentOutUSD':
      return out.map((m) => m.amountUSD);
    case 'sentOutTHB':
      return out.filter((m) => m.kind === 'THB_TO_USD').map((m) => m.amountTHB);
    case 'broughtInUSD':
      return home.map((m) => m.amountUSD);
    case 'broughtInTHB':
      return home.map((m) => m.amountTHB);
    case 'dividendGrossUSD':
      return divs.map((d) => d.grossUSD);
    case 'dividendWhtUSD':
      return divs.map((d) => d.whtUSD);
  }
}

/**
 * Line by line: the Dime total, the records' total and their difference. `movements` are the stored ones (not the
 * principal estimate); `dividends` are what the allocator uses (hand-entered, imported and statement estimates).
 */
export function compareAnnual(
  year: number,
  summary: DimeAnnualSummary | undefined,
  movements: readonly CashMovement[],
  dividends: readonly Dividend[],
): AnnualComparison {
  const inYear = (d: string) => d.startsWith(`${year}-`);
  const moves = movements.filter((m) => inYear(m.date) && m.source !== 'ESTIMATE');
  const divs = dividends.filter((d) => inYear(d.payDate));
  const lines = ANNUAL_FIELDS.map((field): AnnualLine => {
    const ccy = ccyOf(field);
    const present = recordsOf(field, moves, divs).filter((v): v is DecStr => !!v);
    const records = present.reduce((s, v) => s.plus(v), new Decimal(0));
    const dime = summary?.[field];
    if (dime === undefined)
      return { field, ccy, records: records.toFixed(), status: 'notEntered', count: present.length };
    const diff = new Decimal(dime).minus(records);
    const status: AnnualStatus = diff.abs().lte(ANNUAL_TOLERANCE[ccy])
      ? 'match'
      : diff.gt(0)
        ? 'dimeMore'
        : 'recordsMore';
    return { field, ccy, dime, records: records.toFixed(), diff: diff.toFixed(), status, count: present.length };
  });
  return { year, lines, dividendsEstimated: divs.some((d) => d.source === 'STATEMENT') };
}
