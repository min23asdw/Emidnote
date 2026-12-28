/** Fixture cases from spec §12 (fake data only). Amounts are derived so every validation rule balances. */
import Decimal from 'decimal.js';
import type { MfNoteSpec, OsNoteSpec, OsRowSpec, Pair, ThNoteSpec } from './dimeFixture';

const fmt = (d: Decimal.Value, places = 2): string => {
  const [i = '0', f] = new Decimal(d).toFixed(places).split('.');
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${f ? `.${f}` : ''}`;
};
const plain = (s: string): Decimal => new Decimal(s.replace(/,/g, ''));

interface RowInput {
  orderId: string;
  settle: string;
  type: 'BUY' | 'SEL' | 'REW';
  symbol: string;
  mic?: string;
  units: string;
  /** Real (unrounded) price; the note prints it rounded to 2dp like Dime does. */
  price: string;
  fee?: string;
  wht?: string;
}

export function osRow(r: RowInput, fx: string): OsRowSpec {
  const grossC = plain(r.units).times(r.price).toDecimalPlaces(2);
  const feeC = new Decimal(r.fee ?? (r.type === 'REW' ? '0' : grossC.times('0.0016').toFixed(2)));
  const whtC = new Decimal(r.wht ?? '0');
  const sign = r.type === 'SEL' ? -1 : 1;
  const thb = (c: Decimal): string => fmt(c.times(fx));
  const pair = (c: Decimal): Pair => [fmt(c), thb(c)];
  const totalC = grossC.plus(feeC.plus(whtC).times(sign));
  const totalT = plain(thb(grossC)).plus(
    plain(thb(feeC))
      .plus(plain(thb(whtC)))
      .times(sign),
  );
  return {
    orderId: r.orderId,
    settle: r.settle,
    type: r.type,
    symbol: r.symbol,
    ...(r.mic ? { mic: r.mic } : {}),
    units: fmt(r.units, 7),
    price: fmt(r.price, 2),
    gross: pair(grossC),
    fee: pair(feeC),
    wht: pair(whtC),
    total: [fmt(totalC), fmt(totalT)],
  };
}

function summaryOf(rows: OsRowSpec[], withDiscount: boolean): OsNoteSpec['summary'] {
  const sum = (sel: (r: OsRowSpec) => boolean, pick: (r: OsRowSpec) => string): Decimal =>
    rows.filter(sel).reduce((a, r) => a.plus(plain(pick(r))), new Decimal(0));
  const feeThb = sum(
    () => true,
    (r) => r.fee[1],
  );
  const feeEx = feeThb.div('1.07').toDecimalPlaces(2);
  const vat = feeThb.minus(feeEx);
  return {
    buy: fmt(
      sum(
        (r) => r.type === 'BUY',
        (r) => r.total[1],
      ),
    ),
    sell: fmt(
      sum(
        (r) => r.type === 'SEL',
        (r) => r.total[1],
      ),
    ),
    feeEx: fmt(withDiscount ? feeEx.plus('0.50') : feeEx),
    ...(withDiscount ? { discount: '(0.50)', feeAfter: fmt(feeEx) } : {}),
    vat: fmt(vat),
    wht: fmt(
      sum(
        () => true,
        (r) => r.wht[1],
      ),
    ),
  };
}

export function osNote(
  p: { inv: string; effective: string; issue: string; fx: string; asOf: string; discount?: boolean; producer?: string },
  rows: RowInput[],
): OsNoteSpec {
  const built = rows.map((r) => osRow(r, p.fx));
  return {
    kind: 'OS',
    taxInvoiceNo: p.inv,
    documentNo: `${p.inv.slice(6, 14)}${p.inv.slice(-8).padStart(8, '0')}`,
    effective: p.effective,
    issue: p.issue,
    rows: built,
    summary: summaryOf(built, p.discount ?? true),
    fx: { rate: p.fx, asOf: p.asOf },
    ...(p.producer ? { producer: p.producer } : {}),
  };
}

/** One BUY, current layout (with Discount lines). */
export const single = osNote(
  { inv: 'DIMEOS20250602000101', effective: '30/05/2025', issue: '02/06/2025', fx: '32.8400', asOf: '29 May 2025' },
  [
    {
      orderId: '512345',
      settle: '02/06/2025',
      type: 'BUY',
      symbol: 'AAPL',
      mic: 'XNAS',
      units: '0.2500000',
      price: '200.10',
    },
  ],
);

/** The user's example (TSM/GOOGL/SBLK), before 27 Jan 2025 so no Discount lines; one Order ID with a leading 0. */
export const threeRows: OsNoteSpec = {
  kind: 'OS',
  taxInvoiceNo: 'DIMEOS20241220000202',
  documentNo: '2024122000000202',
  effective: '19/12/2024',
  issue: '20/12/2024',
  rows: [
    {
      orderId: '043911',
      settle: '20/12/2024',
      type: 'BUY',
      symbol: 'TSM',
      mic: 'XNYS',
      units: '0.2056207',
      price: '290.00',
      gross: ['59.63', '1,981.87'],
      fee: ['0.10', '3.32'],
      wht: ['0.00', '0.00'],
      total: ['59.73', '1,985.20'], // gross+fee THB = 1,985.19: Dime rounds THB per column (spec §4.5 note)
    },
    osRow(
      {
        orderId: '043912',
        settle: '20/12/2024',
        type: 'BUY',
        symbol: 'GOOGL',
        mic: 'XNAS',
        units: '0.5000000',
        price: '170.00',
      },
      '33.2353',
    ),
    osRow(
      {
        orderId: '043913',
        settle: '20/12/2024',
        type: 'BUY',
        symbol: 'SBLK',
        mic: 'XNAS',
        units: '2.0000000',
        price: '18.25',
      },
      '33.2353',
    ),
  ],
  summary: { buy: '0', sell: '0.00', feeEx: '0', vat: '0', wht: '0.00' },
  fx: { rate: '33.2300', asOf: '18 December 2024' },
};
{
  const r = threeRows.rows;
  const total = r.reduce((a, x) => a.plus(plain(x.total[1])), new Decimal(0));
  const fee = r.reduce((a, x) => a.plus(plain(x.fee[1])), new Decimal(0));
  const feeEx = fee.div('1.07').toDecimalPlaces(2);
  threeRows.summary = { buy: fmt(total), sell: '0.00', feeEx: fmt(feeEx), vat: fmt(fee.minus(feeEx)), wht: '0.00' };
}

const SYMBOLS = ['MSFT', 'NVDA', 'AMZN', 'META', 'TSLA', 'AMD', 'BRK.B', 'JPM', 'KO', 'PEP'];

/** 40 rows over three pages: a dotted ticker, a million-baht amount and a penny stock whose price is rounded. */
export const fortyRows = osNote(
  {
    inv: 'DIMEOS20250303000303',
    effective: '28/02/2025',
    issue: '03/03/2025',
    fx: '33.7000',
    asOf: '27 February 2025',
  },
  Array.from({ length: 40 }, (_, i): RowInput => {
    if (i === 7)
      return {
        orderId: '700007',
        settle: '03/03/2025',
        type: 'BUY',
        symbol: 'AIM',
        mic: 'XNAS',
        units: '100.0000000',
        price: '0.1445',
      };
    if (i === 20)
      return {
        orderId: '700020',
        settle: '03/03/2025',
        type: 'BUY',
        symbol: 'BRK.B',
        mic: 'XNYS',
        units: '100.0000000',
        price: '371.45',
      };
    return {
      orderId: String(700000 + i),
      settle: '03/03/2025',
      type: i % 9 === 4 ? 'SEL' : 'BUY',
      symbol: SYMBOLS[i % SYMBOLS.length]!,
      mic: i % 2 ? 'XNAS' : 'XNYS',
      units: (0.05 + i / 100).toFixed(7),
      price: (50 + i * 3.17).toFixed(2),
    };
  }),
);

/** SEL with withholding tax, and a reward share at market price that is not part of Total Buy (V3). */
export const selWhtRew = osNote(
  {
    inv: 'DIMEOS20240904000404',
    effective: '03/09/2024',
    issue: '04/09/2024',
    fx: '34.0903',
    asOf: '03 September 2024',
    discount: false,
  },
  [
    {
      orderId: '043911',
      settle: '04/09/2024',
      type: 'REW',
      symbol: 'TM',
      mic: 'XNYS',
      units: '0.0075612',
      price: '187.80',
    },
    {
      orderId: '073771',
      settle: '04/09/2024',
      type: 'BUY',
      symbol: 'CDP',
      mic: 'XNYS',
      units: '1.9860814',
      price: '29.89',
      fee: '0.00',
    },
    {
      orderId: '073772',
      settle: '05/09/2024',
      type: 'SEL',
      symbol: 'KO',
      mic: 'XNYS',
      units: '3.0000000',
      price: '70.00',
      wht: '0.50',
    },
  ],
);

/** Option contracts: OCC symbol on the Order ID line, no MIC line, price per contract, fee 0. */
export const options = osNote(
  { inv: 'DIMEOS20250825000505', effective: '22/08/2025', issue: '25/08/2025', fx: '32.4941', asOf: '22 August 2025' },
  [
    {
      orderId: '001256',
      settle: '25/08/2025',
      type: 'BUY',
      symbol: 'NVDA250822C00180000',
      units: '1.0000000',
      price: '7.00',
      fee: '0.00',
    },
    {
      orderId: '001264',
      settle: '25/08/2025',
      type: 'SEL',
      symbol: 'NVDA250822C00180000',
      units: '1.0000000',
      price: '5.00',
      fee: '0.00',
    },
    {
      orderId: '971345',
      settle: '25/08/2025',
      type: 'BUY',
      symbol: 'AMD',
      mic: 'XNAS',
      units: '0.2989580',
      price: '166.98',
    },
  ],
);

export const thBuy: ThNoteSpec = {
  kind: 'TH',
  taxInvoiceNo: 'DIMETH2025032100000606',
  documentNo: 'TH2025032100000606',
  effective: '21/03/2025',
  issue: '21/03/2025',
  rows: [
    {
      orderNo: '040405660606',
      settle: '25/03/2025',
      type: 'BUY',
      symbol: 'TTB',
      units: '500.00',
      price: '1.98',
      gross: '990.00',
      fee: '1.56',
      vat: '0.11',
      total: '991.67',
    },
  ],
  summary: { buy: '991.67', sell: '0.00', feeEx: '1.56', vat: '0.11', net: '991.67', netLabel: 'Net Customer Paid' },
};

export const thSell: ThNoteSpec = {
  kind: 'TH',
  taxInvoiceNo: 'DIMETH2025033100000707',
  documentNo: 'TH2025033100000707',
  effective: '31/03/2025',
  issue: '31/03/2025',
  rows: [
    {
      orderNo: '031331480707',
      settle: '02/04/2025',
      type: 'SEL',
      symbol: 'TTB',
      units: '1,000.00',
      price: '1.97',
      gross: '1,970.00',
      fee: '3.10',
      vat: '0.22',
      total: '1,966.68',
    },
  ],
  summary: {
    buy: '0.00',
    sell: '1,966.68',
    feeEx: '3.10',
    vat: '0.22',
    net: '1,966.68',
    netLabel: 'Net Customer Received',
  },
};

// ---- ledger cases (spec §4.6) ----
const dupRows: RowInput[] = [
  {
    orderId: '880001',
    settle: '21/07/2025',
    type: 'BUY',
    symbol: 'MSFT',
    mic: 'XNAS',
    units: '0.1000000',
    price: '500.00',
  },
  {
    orderId: '880002',
    settle: '21/07/2025',
    type: 'SEL',
    symbol: 'KO',
    mic: 'XNYS',
    units: '1.0000000',
    price: '70.00',
  },
];
/** Invoice A and its duplicate B: same rows, different numbers. Dime later cancels B. */
export const dupOriginal = osNote(
  { inv: 'DIMEOS20250721000808', effective: '18/07/2025', issue: '21/07/2025', fx: '32.4000', asOf: '17 July 2025' },
  dupRows,
);
export const dupCopy = osNote(
  { inv: 'DIMEOS20250721000909', effective: '18/07/2025', issue: '21/07/2025', fx: '32.4000', asOf: '17 July 2025' },
  dupRows,
);

/** Same invoice, different bytes, identical text (spec §4.6 "regenerated"). */
export const regenerated = { ...single, producer: 'emidnote-fixture (re-sent)' };

/** Order ID 621903 reused on a later date for a different trade (spec §4.6: never key on orderId alone). */
export const recycledA = osNote(
  { inv: 'DIMEOS20250604001010', effective: '02/06/2025', issue: '04/06/2025', fx: '33.0000', asOf: '30 May 2025' },
  [
    {
      orderId: '621903',
      settle: '03/06/2025',
      type: 'BUY',
      symbol: 'TSM',
      mic: 'XNYS',
      units: '0.1000000',
      price: '195.00',
    },
  ],
);
export const recycledB = osNote(
  { inv: 'DIMEOS20250718001111', effective: '17/07/2025', issue: '18/07/2025', fx: '32.3000', asOf: '16 July 2025' },
  [
    {
      orderId: '621903',
      settle: '18/07/2025',
      type: 'BUY',
      symbol: 'NVDA',
      mic: 'XNAS',
      units: '0.2000000',
      price: '170.00',
    },
  ],
);

export const CASES = { single, threeRows, fortyRows, selWhtRew, options, thBuy, thSell } as const;

/** Review F: `single` with the row total THB misprinted by 0.10 (the summary agrees with the misprint). */
const badThb = (Number(single.rows[0]!.total[1].replace(/,/g, '')) + 0.1).toFixed(2);
export const brokenTotal: OsNoteSpec = {
  ...single,
  taxInvoiceNo: 'DIMEOS20250602000199',
  documentNo: '2025060200000199',
  rows: single.rows.map((r) => ({ ...r, orderId: '519999', total: [r.total[0], badThb] })),
  summary: { ...single.summary, buy: badThb },
};

/** Review E: same invoice number as `single`, a different printed price (a revision). */
export const revisedSingle: OsNoteSpec = {
  ...single,
  rows: single.rows.map((r) => ({ ...r, price: '200.11' })),
  producer: 'emidnote-fixture (revised)',
};

/** Mutual-fund notes (fake fund names and numbers). Total Amount = units × NAV; the fee is charged on top. */
export const mfBuy: MfNoteSpec = {
  kind: 'MF',
  taxInvoiceNo: 'DIMEMF20260105000001',
  documentNo: 'DN 202601070001',
  effective: '05/01/2026',
  issue: '05/01/2026',
  rows: [
    {
      orderId: '2202601050000001',
      type: 'SUB',
      fund: 'TEST GLOBAL-UH-E',
      units: '100.0000',
      nav: '10.0000',
      amount: '1,000.00',
      fee: '2.67',
    },
  ],
  summary: { sub: '1,000.00', swi: '0.00', red: '0.00', swo: '0.00', feeEx: '2.50', vat: '0.17' },
};

export const mfSell: MfNoteSpec = {
  kind: 'MF',
  taxInvoiceNo: 'DIMEMF20260210000002',
  documentNo: 'DN 202602120002',
  effective: '10/02/2026',
  issue: '10/02/2026',
  rows: [
    {
      orderId: '2202602100000002',
      type: 'RED',
      fund: 'TEST GLOBAL-UH-E',
      units: '40.0000',
      nav: '12.5000',
      amount: '500.00',
      fee: '1.07',
    },
  ],
  summary: { sub: '0.00', swi: '0.00', red: '500.00', swo: '0.00', feeEx: '1.00', vat: '0.07' },
};
