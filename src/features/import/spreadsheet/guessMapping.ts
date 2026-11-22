import type { Cell, FieldId, Mapping } from './types';
import { cellText } from './parseNumber';

/** Headers compare lower-case, without spaces or punctuation: `Trade Date`, `trade_date` and `tradedate` are one. */
export const normalizeHeader = (h: string): string => h.toLowerCase().replace(/[\s_\-./():[\]]+/g, '');

/** The app's own export column (tx.col.<key>) → the field it maps to. The export is read back exactly. */
export const OWN_COLUMN_FIELD: Readonly<Record<string, FieldId>> = {
  tradeDate: 'tradeDate',
  type: 'side',
  symbol: 'symbol',
  exchangeMic: 'exchangeMic',
  units: 'units',
  unitPrice: 'price',
  currency: 'currency',
  grossCcy: 'gross',
  grossThb: 'thbAmount',
  feeCcy: 'fee',
  feeThb: 'feeThb',
  whtCcy: 'wht',
  whtThb: 'whtThb',
  totalCcy: 'net',
  totalThb: 'netThb',
  impliedFx: 'fxRate',
  settlementDate: 'settlementDate',
  orderId: 'orderId',
  market: 'market',
  instrument: 'instrument',
};

/** Other names people use, Thai and English. Whole-header matches. */
const ALIASES: Readonly<Record<FieldId, readonly string[]>> = {
  tradeDate: [
    'date',
    'tradedate',
    'transactiondate',
    'orderdate',
    'executiondate',
    'วันที่',
    'วันที่ซื้อขาย',
    'วันที่ทำรายการ',
    'วันที่ส่งคำสั่ง',
  ],
  symbol: [
    'symbol',
    'ticker',
    'stock',
    'security',
    'name',
    'หุ้น',
    'ชื่อหุ้น',
    'หลักทรัพย์',
    'ชื่อหลักทรัพย์',
    'สัญลักษณ์',
  ],
  side: [
    'side',
    'type',
    'action',
    'buysell',
    'transactiontype',
    'tradetype',
    'ประเภท',
    'ประเภทรายการ',
    'ซื้อขาย',
    'ซื้อ/ขาย',
  ],
  units: [
    'units',
    'unit',
    'quantity',
    'qty',
    'shares',
    'volume',
    'amountofshares',
    'จำนวน',
    'จำนวนหุ้น',
    'จำนวนหน่วย',
    'หน่วย',
  ],
  price: [
    'price',
    'unitprice',
    'priceperunit',
    'executionprice',
    'ราคา',
    'ราคาต่อหน่วย',
    'ราคาต่อหุ้น',
    'ราคาที่พิมพ์',
  ],
  currency: ['currency', 'ccy', 'cur', 'สกุลเงิน', 'สกุล'],
  fee: ['fee', 'fees', 'commission', 'ค่าธรรมเนียม', 'ค่าคอมมิชชั่น', 'ค่าคอม'],
  wht: ['wht', 'withholdingtax', 'tax', 'ภาษีหักณที่จ่าย', 'ภาษีหัก', 'ภาษี'],
  net: ['net', 'netamount', 'total', 'totalamount', 'ยอดรวม', 'ยอดสุทธิ', 'จำนวนเงินสุทธิ'],
  gross: ['gross', 'grossamount', 'amount', 'value', 'มูลค่า', 'มูลค่าซื้อขาย', 'จำนวนเงิน'],
  thbAmount: ['thb', 'amountthb', 'thbamount', 'valuethb', 'มูลค่าthb', 'จำนวนเงินบาท', 'บาท', 'มูลค่าบาท'],
  feeThb: ['feethb', 'ค่าธรรมเนียมthb', 'ค่าธรรมเนียมบาท'],
  whtThb: ['whtthb', 'taxthb', 'ภาษีหักณที่จ่ายthb', 'ภาษีบาท'],
  netThb: ['netthb', 'totalthb', 'ยอดรวมthb', 'ยอดสุทธิบาท'],
  fxRate: ['fx', 'fxrate', 'exchangerate', 'rate', 'usdthb', 'อัตราแลกเปลี่ยน', 'เรทแลกเปลี่ยน'],
  market: ['market', 'region', 'ตลาด'],
  exchangeMic: ['mic', 'exchange', 'exchangemic', 'bourse', 'ตลาดหลักทรัพย์', 'ตลาดmic'],
  orderId: [
    'orderid',
    'orderno',
    'ordernumber',
    'order',
    'reference',
    'referenceno',
    'ref',
    'refno',
    'tradeid',
    'เลขคำสั่ง',
    'เลขที่คำสั่ง',
    'เลขอ้างอิง',
    'เลขที่อ้างอิง',
  ],
  settlementDate: [
    'settlementdate',
    'settledate',
    'settlement',
    'valuedate',
    'วันชำระ',
    'วันที่ชำระ',
    'วันที่ชำระเงิน',
  ],
  instrument: ['instrument', 'assettype', 'securitytype', 'ประเภทหลักทรัพย์'],
};

/** Order matters: a header is given to the first field in this list that claims it and has no column yet. */
const ORDER: readonly FieldId[] = [
  'settlementDate',
  'feeThb',
  'whtThb',
  'netThb',
  'thbAmount',
  'exchangeMic',
  'tradeDate',
  'orderId',
  'symbol',
  'units',
  'price',
  'currency',
  'fee',
  'wht',
  'net',
  'gross',
  'fxRate',
  'market',
  'instrument',
  'side',
];

/** `own` is what the export writes for each column key, in every language: `{ tradeDate: ['วันที่', 'Date'], … }`. */
export type OwnHeaders = Readonly<Record<string, readonly string[]>>;

const NAME_SETS = new Map<FieldId, Set<string>>(
  ORDER.map((f) => [f, new Set(ALIASES[f].map(normalizeHeader))] as const),
);

/**
 * Which column is which field, from the header names. The app's own export headers (exact) win over general names so
 * its columns map as the export wrote them. Each field and each column is used at most once.
 */
export function guessMapping(headers: readonly string[], own: OwnHeaders = {}): Mapping {
  const normalized = headers.map(normalizeHeader);
  const mapping: Mapping = {};
  const used = new Set<number>();
  const take = (field: FieldId, col: number) => {
    mapping[field] = col;
    used.add(col);
  };
  for (const [key, field] of Object.entries(OWN_COLUMN_FIELD)) {
    if (mapping[field] !== undefined) continue;
    const names = new Set((own[key] ?? []).map(normalizeHeader));
    const col = normalized.findIndex((h, i) => !used.has(i) && h !== '' && names.has(h));
    if (col >= 0) take(field, col);
  }
  for (const field of ORDER) {
    if (mapping[field] !== undefined) continue;
    const col = normalized.findIndex((h, i) => !used.has(i) && h !== '' && NAME_SETS.get(field)!.has(h));
    if (col >= 0) take(field, col);
  }
  return mapping;
}

/** Headers of a grid row as text; empty ones are named by position so every column can be mapped. */
export function headerNames(row: readonly Cell[]): string[] {
  return row.map((c, i) => cellText(c).trim() || `#${i + 1}`);
}
