import { buildTaxModel, type TaxModel } from '@/domain/tax/model';
import {
  DEFAULT_TAX_SETTINGS,
  type CashMovement,
  type Dividend,
  type TaxSettings,
  type TaxYear,
} from '@/domain/tax/types';
import type { Transaction } from '@/domain/types';
import { buildTaxPack, type PackDocument } from '@/export/taxPack/build';
import type { TaxPack } from '@/export/taxPack/types';
import { tx } from './domain.helpers';

/**
 * A synthetic investor (no real data): buys in 2024, many trades in 2025 so the tables run over several pages,
 * two transfers home, dividends and a salary. Long Thai notes test the line breaking.
 */

const SYMBOLS = ['AAPL', 'MSFT', 'GOOGL', 'TSM', 'BRK.B', 'SBLK', 'NVDA', 'AMZN'];

function trades(): Transaction[] {
  const out: Transaction[] = [];
  const doc = (d: string) => `doc-${d}`;
  for (let i = 0; i < SYMBOLS.length; i++) {
    const date = `2024-0${(i % 9) + 1}-1${i % 9}`;
    out.push({
      ...tx({ date, type: 'BUY', symbol: SYMBOLS[i], units: '10', gross: ['1000.00', '35000.00'] }),
      documentId: doc(date),
    });
  }
  for (let k = 0; k < 120; k++) {
    const month = String((k % 12) + 1).padStart(2, '0');
    const day = String((k % 27) + 1).padStart(2, '0');
    const date = `2025-${month}-${day}`;
    const symbol = SYMBOLS[k % SYMBOLS.length]!;
    const buy = k % 3 !== 0;
    out.push({
      ...tx({
        date,
        type: buy ? 'BUY' : 'SEL',
        symbol,
        units: buy ? '0.5000000' : '1.2500000',
        gross: buy ? ['60.25', '2048.50'] : ['187.50', '6262.50'],
        fee: ['0.10', '3.40'],
      }),
      documentId: doc(date),
    });
  }
  return out;
}

export const PACK_TRANSACTIONS = trades();

export const PACK_DOCUMENTS: PackDocument[] = [...new Set(PACK_TRANSACTIONS.map((t) => t.documentId))].map((id, i) => ({
  id: id.padEnd(64, '0').slice(0, 64),
  fileName: `Dime_confirmation_note_ตัวอย่างไฟล์ทดสอบยาวมาก_${i}.pdf`,
  docType: 'OFFSHORE_CONFIRMATION_NOTE',
  taxInvoiceNo: `INV-2025-${String(i).padStart(6, '0')}`,
  effectiveDate: id.slice(4),
}));

// Documents are keyed by sha256 in the app; map the fixture's ids the same way.
const docId = new Map(PACK_DOCUMENTS.map((d) => [`doc-${d.effectiveDate}`, d.id]));
export const PACK_TRANSACTIONS_HASHED: Transaction[] = PACK_TRANSACTIONS.map((t) => ({
  ...t,
  documentId: docId.get(t.documentId) ?? t.documentId,
}));

const movement = (m: Partial<CashMovement> & Pick<CashMovement, 'id' | 'date' | 'kind'>): CashMovement => ({
  isRemittanceToThailand: false,
  source: 'MANUAL',
  ...m,
});

export const PACK_MOVEMENTS: CashMovement[] = [
  movement({ id: 'in-1', date: '2024-01-05', kind: 'THB_TO_USD', amountUSD: '9000', amountTHB: '315000', fx: '35' }),
  movement({
    id: 'home-1',
    date: '2025-06-30',
    kind: 'USD_TO_THB',
    amountUSD: '3000',
    fx: '33.5000',
    isRemittanceToThailand: true,
    evidenceRef: 'KBank 2025-06-30',
    note: 'โอนกลับเข้าบัญชีออมทรัพย์เพื่อใช้จ่ายในครอบครัวและชำระค่าเล่าเรียนบุตรประจำภาคการศึกษาที่หนึ่ง',
  }),
  movement({
    id: 'home-2',
    date: '2025-12-20',
    kind: 'USD_TO_THB',
    amountUSD: '2500',
    fx: '32.1000',
    isRemittanceToThailand: true,
  }),
];

export const PACK_DIVIDENDS: Dividend[] = [
  {
    id: 'd1',
    symbol: 'AAPL',
    payDate: '2025-02-14',
    grossUSD: '25.00',
    whtUSD: '3.75',
    whtRate: '0.15',
    netUSD: '21.25',
  },
  {
    id: 'd2',
    symbol: 'MSFT',
    payDate: '2025-09-11',
    grossUSD: '40.00',
    whtUSD: '6.00',
    whtRate: '0.15',
    netUSD: '34.00',
  },
];

export const PACK_TAX_YEARS: TaxYear[] = [
  {
    year: 2025,
    residentDays: 365,
    otherIncome: [{ id: 's', section: '40(1)', amount: '900000', whtPaid: '30000' }],
    deductions: [{ id: 'sso', code: 'SSO', label: 'ประกันสังคม', amount: '9000' }],
  },
];

export function packModel(settings: TaxSettings = DEFAULT_TAX_SETTINGS, draftTwoYear = false): TaxModel {
  return buildTaxModel({
    transactions: PACK_TRANSACTIONS_HASHED,
    movements: PACK_MOVEMENTS,
    dividends: PACK_DIVIDENDS,
    taxYears: PACK_TAX_YEARS,
    settings,
    draftTwoYear,
    today: '2026-03-01',
  });
}

export function samplePack(opts: { draft?: boolean; name?: string } = {}): { pack: TaxPack; model: TaxModel } {
  const model = packModel(DEFAULT_TAX_SETTINGS, !!opts.draft);
  const pack = buildTaxPack({
    model,
    meta: { year: 2025, createdAt: '2026-03-01T03:00:00.000Z', ...(opts.name ? { taxpayerName: opts.name } : {}) },
    settings: DEFAULT_TAX_SETTINGS,
    draftTwoYear: !!opts.draft,
    transactions: PACK_TRANSACTIONS_HASHED,
    documents: PACK_DOCUMENTS,
  });
  return { pack, model };
}
