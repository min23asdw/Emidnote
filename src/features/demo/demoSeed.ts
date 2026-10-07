import { getDemoDb, type EmidDB } from '@/db/dexie';
import { CLASSIFIER_VERSION } from '@/parsers/versions';
import { runImport } from '@/features/import/importService';
import { dividendRecord, movementRecord, saveTaxYear } from '@/features/tax/taxStore';
import type { CashMovement, Dividend, TaxYear } from '@/domain/tax/types';

/**
 * Fills the demo database for the tour (user feedback: open Transactions, Review and Tax before importing anything).
 * The demo notes go through the real import pipeline, then the tax records a user would type in are added, so every
 * page shows exactly what it would show for real notes. Fake data only; the user's own database is never opened here.
 */

/** Bump when the demo's content changes; the classifier version re-imports it when parsing changes. */
const DEMO_VERSION = 1;
const SEED_KEY = 'demo.seed';
const seedTag = `${DEMO_VERSION}|${CLASSIFIER_VERSION}`;

/** The notes as data: URLs in their own chunk, loaded only when the tour starts (no fetch: CSP connect-src 'none'). */
const NOTES = import.meta.glob<string>('./files/*.pdf', { query: '?inline', import: 'default' });

async function noteFiles(): Promise<File[]> {
  // Generated before dev/build (`npm run demo:files`), not kept in git. Without them the demo would look empty.
  if (Object.keys(NOTES).length === 0) throw new Error('demo notes missing: run `npm run demo:files`');
  return Promise.all(
    Object.entries(NOTES).map(async ([path, load]) => {
      const url = await load();
      const bin = atob(url.slice(url.indexOf(',') + 1));
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return new File([bytes], path.slice(path.lastIndexOf('/') + 1), { type: 'application/pdf' });
    }),
  );
}

const move = (m: Omit<CashMovement, 'source' | 'isRemittanceToThailand'> & { home?: true }): CashMovement => {
  const { home, ...rest } = m;
  return movementRecord({ ...rest, source: 'MANUAL', isRemittanceToThailand: home === true });
};

/** Money sent out before each purchase and one transfer home: the part of Tax a user records by hand. */
const MOVEMENTS: CashMovement[] = [
  move({ id: 'demo-m1', date: '2024-09-06', kind: 'THB_TO_USD', amountUSD: '3000', amountTHB: '101400', fx: '33.8' }),
  move({ id: 'demo-m2', date: '2024-11-12', kind: 'THB_TO_USD', amountUSD: '2900', amountTHB: '100340', fx: '34.6' }),
  move({ id: 'demo-m3', date: '2025-03-03', kind: 'THB_TO_USD', amountUSD: '1400', amountTHB: '47740', fx: '34.1' }),
  move({
    id: 'demo-m4',
    date: '2026-06-20',
    kind: 'USD_TO_THB',
    amountUSD: '2500',
    amountTHB: '82000',
    fx: '32.8',
    home: true,
    note: 'ตัวอย่าง: โอนกลับเข้าบัญชีในไทย',
  }),
];

const div = (id: string, symbol: string, payDate: string, grossUSD: string, whtUSD: string): Dividend =>
  dividendRecord({ id, symbol, payDate, grossUSD, whtUSD });

const DIVIDENDS: Dividend[] = [
  div('demo-d1', 'KO', '2025-04-01', '4.85', '0.73'),
  div('demo-d2', 'MSFT', '2025-06-12', '2.49', '0.37'),
  div('demo-d3', 'VOO', '2025-09-30', '4.62', '0.69'),
  div('demo-d4', 'MSFT', '2026-03-12', '3.32', '0.50'),
];

const TAX_YEARS: TaxYear[] = [
  {
    year: 2026,
    residentDays: 365,
    otherIncome: [{ id: 'demo-i1', section: '40(1)', amount: '720000', whtPaid: '18000' }],
    deductions: [{ id: 'demo-x1', code: 'USER', label: 'ประกันสังคม', amount: '9000' }],
  },
];

async function clearAll(db: EmidDB): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });
}

async function seed(): Promise<void> {
  const db = getDemoDb();
  if ((await db.kv.get(SEED_KEY))?.value === seedTag) return;
  await clearAll(db);
  await runImport(db, await noteFiles(), {
    onQueue: () => {},
    onState: () => {},
    onMailProgress: () => {},
    // The demo notes have no password.
    askPassword: async () => null,
  });
  await db.cash.bulkPut(MOVEMENTS);
  await db.dividends.bulkPut(DIVIDENDS);
  for (const y of TAX_YEARS) await saveTaxYear(db, y);
  await db.kv.put({ key: SEED_KEY, value: seedTag });
}

let pending: Promise<void> | null = null;

/** Ready to read once resolved; seeding runs once per tab (and not at all when the demo is already current). */
export function ensureDemo(): Promise<void> {
  pending ??= seed().catch((err: unknown) => {
    pending = null;
    throw err;
  });
  return pending;
}

/** "Start the demo over": the tour's own edits are dropped and the notes are imported again. */
export async function resetDemo(): Promise<void> {
  await pending?.catch(() => undefined);
  await getDemoDb().kv.delete(SEED_KEY);
  pending = null;
  await ensureDemo();
}
