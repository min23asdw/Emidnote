import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backupFile, exportBackup, readBackupFile, restoreBackup } from '@/db/backup';
import { openDb, type EmidDB } from '@/db/dexie';
import type { SourceDocument, Transaction } from '@/domain/types';
import { toCsv } from '@/export/csv';
import { buildWorkbook } from '@/export/excel';
import { buildTxRows, type TxRow } from '@/export/txRows';
import { commitImport, existingTrades } from '@/features/import/spreadsheet/commit';
import { classifyRows, compositeKey, countClassified, type Classified } from '@/features/import/spreadsheet/dedupe';
import { guessMapping, headerNames } from '@/features/import/spreadsheet/guessMapping';
import { normalizeRows, resolveFormat } from '@/features/import/spreadsheet/normalize';
import { ownHeadersFrom } from '@/features/import/spreadsheet/ownHeaders';
import { loadSpreadsheet } from '@/features/import/spreadsheet/readFile';
import { defaultSideMap, distinctSides } from '@/features/import/spreadsheet/sides';
import {
  headerSetKey,
  listTemplates,
  matchTemplate,
  saveTemplate,
  templateFormat,
  templateMapping,
  toTemplate,
} from '@/features/import/spreadsheet/templates';
import type { Cell, FormatSettings, Mapping } from '@/features/import/spreadsheet/types';
import en from '@/i18n/en.json';
import th from '@/i18n/th.json';
import { buildTransaction } from '@/parsers/dime/rows';

const own = ownHeadersFrom(th.tx.col, en.tx.col);
let db: EmidDB;
let n = 0;
beforeEach(() => {
  db = openDb(`sheet-import-${n++}`);
});
afterEach(async () => {
  await db.delete();
});

type Grid = readonly (readonly Cell[])[];
type Existing = Awaited<ReturnType<typeof existingTrades>>;
type NewRow = Extract<Classified, { kind: 'new' }>;
type InvalidRow = Extract<Classified, { kind: 'invalid' }>;

/** Header row, mapping, rows, classified: the way the wizard drives the pure layer. */
function run(grid: Grid, existing: Existing = [], mapping?: Mapping) {
  const m = mapping ?? guessMapping(headerNames(grid[0]!), own);
  const data = grid.slice(1);
  const side = m.side;
  const sideMap = defaultSideMap(distinctSides(side === undefined ? [] : data.map((r) => r[side] ?? null)));
  const settings: FormatSettings = { dateFormat: 'auto', decimal: 'auto', sideMap };
  const fmt = resolveFormat(settings, data, m);
  return { mapping: m, settings, classified: classifyRows(normalizeRows(data, 2, m, fmt), existing) };
}

const HEAD = ['Date', 'Symbol', 'Side', 'Units', 'Price', 'Currency', 'Fee', 'Order'];

describe('normalising and classifying rows', () => {
  it('turns a good row into a trade and gives invalid ones a reason', () => {
    const { classified } = run([
      HEAD,
      ['25/12/2567', 'aapl', 'Buy', '10', '100.50', 'usd', '1', ''],
      ['26/12/2024', 'MSFT', 'Hold', '1', '5', 'USD', '', ''],
      ['27/12/2024', 'TSLA', 'Buy', 'x', '5', 'USD', '', ''],
      ['28/12/2024', '', 'Buy', '1', '5', 'USD', '', ''],
    ]);
    expect(classified.map((c) => c.kind)).toEqual(['new', 'invalid', 'invalid', 'invalid']);
    const first = classified[0] as NewRow;
    expect(first.tx).toMatchObject({
      tradeDate: '2024-12-25',
      symbol: 'AAPL',
      type: 'BUY',
      units: '10',
      currency: 'USD',
    });
    expect(first.tx.gross.ccy).toBe('1005');
    expect(first.tx.total.ccy).toBe('1006'); // gross + fee on a buy
    const reasons = classified.slice(1).map((c) => (c as InvalidRow).reasons[0]!.code);
    expect(reasons).toEqual(['sideUnassigned', 'badNumber', 'missing']);
  });

  it('marks dividends (SKIP) as skipped rows, not trades', () => {
    const { classified } = run([HEAD, ['25/12/2024', 'AAPL', 'Dividend', '1', '1', 'USD', '', '']]);
    expect(classified[0]).toMatchObject({ kind: 'invalid', reasons: [{ code: 'sideSkipped' }] });
  });

  it('skips duplicates by order number, by composite key and within the file', () => {
    const existing = [
      { orderId: 'A1', tradeDate: '2024-01-02', symbol: 'AAPL', type: 'BUY', units: '10', unitPrice: '100' },
      { orderId: '', tradeDate: '2024-01-03', symbol: 'MSFT', type: 'BUY', units: '5', unitPrice: '10' },
    ];
    const { classified } = run(
      [
        HEAD,
        ['02/01/2024', 'AAPL', 'Buy', '99', '1', 'USD', '', 'A1'], // same order no.: duplicate whatever else
        ['03/01/2024', 'MSFT', 'Buy', '5.0', '10.00', 'USD', '', ''], // composite, equal decimals
        ['03/01/2024', 'MSFT', 'Buy', '5', '10', 'USD', '', 'B9'], // stored one has no order no.: composite decides
        ['04/01/2024', 'NVDA', 'Buy', '1', '10', 'USD', '', 'N1'],
        ['04/01/2024', 'NVDA', 'Buy', '1', '10', 'USD', '', 'N1'], // repeated in the file
        ['04/01/2024', 'NVDA', 'Buy', '1', '10', 'USD', '', 'N2'], // different order no.: a different trade
      ],
      existing,
    );
    expect(classified.map((c) => (c.kind === 'duplicate' ? `dup:${c.why}` : c.kind))).toEqual([
      'dup:existing',
      'dup:existing',
      'dup:existing',
      'new',
      'dup:file',
      'new',
    ]);
    expect(countClassified(classified)).toEqual({ fresh: 2, duplicate: 4, invalid: 0 });
  });

  it('composite keys treat equal decimals as equal', () => {
    const a = { orderId: '', tradeDate: 'd', symbol: 'x', type: 'BUY', units: '1.50', unitPrice: '2' };
    expect(compositeKey(a)).toBe(compositeKey({ ...a, units: '1.5', unitPrice: '2.000' }));
  });
});

function sample(): Transaction[] {
  const mk = (
    order: string,
    date: string,
    type: string,
    symbol: string,
    units: string,
    price: string,
    fee: string,
    fx: number,
  ) => {
    const canon = (v: number) => String(Number(v.toFixed(2)));
    const gross = canon(Number(units) * Number(price));
    const total = canon(type === 'BUY' ? Number(gross) + Number(fee) : Number(gross) - Number(fee));
    const thb = (v: string) => canon(Number(v) * fx);
    return buildTransaction({
      taxInvoiceNo: 'INV-1',
      lineIdx: 0,
      orderId: order,
      market: 'OFFSHORE',
      tradeDate: date,
      settlementDate: date,
      typeRaw: type,
      symbol,
      exchangeMic: 'XNAS',
      units,
      unitPrice: price,
      currency: 'USD',
      gross: { ccy: gross, thb: thb(gross) },
      feeInclVat: { ccy: fee, thb: thb(fee) },
      withholdingTax: { ccy: '0', thb: '0' },
      total: { ccy: total, thb: thb(total) },
      rowWarnings: [],
      source: { page: 1, y: 0 },
    }).tx;
  };
  return [
    mk('O-1', '2024-03-04', 'BUY', 'AAPL', '10', '170.25', '0.5', 35.5),
    mk('O-2', '2024-04-05', 'SEL', 'AAPL', '4', '180', '0.5', 36.1),
    mk('O-3', '2024-05-06', 'BUY', 'MSFT', '2.5', '400', '1', 36.2),
  ].map((t, i) => ({ ...t, documentId: 'doc-1', id: `t${i}`, dedupeKey: `INV-1|${t.orderId}` }));
}

const rowsOf = (txs: Transaction[]): TxRow[] => buildTxRows(txs, new Map<string, SourceDocument>());
const essence = (t: Transaction) => ({
  d: t.tradeDate,
  s: t.settlementDate,
  type: t.type,
  sym: t.symbol,
  u: t.units,
  p: t.unitPrice,
  ccy: t.currency,
  g: t.gross,
  f: t.feeInclVat,
  tot: t.total,
  mkt: t.market,
  o: t.orderId,
});
const byOrder = (a: Transaction, b: Transaction) => a.orderId.localeCompare(b.orderId);

async function importGrid(grid: Grid, target: EmidDB) {
  const r = run(grid, await existingTrades(target));
  const fresh = r.classified.flatMap((c) => (c.kind === 'new' ? [c.tx] : []));
  const result = await commitImport(target, { fileName: 'x.xlsx', fileSize: 1, rows: fresh });
  return { ...r, result, counts: countClassified(r.classified) };
}

describe('round trip: export, wipe, import', () => {
  it('the Excel export maps by itself and imports the same trades', async () => {
    const txs = sample();
    const buffer = await buildWorkbook({
      rows: rowsOf(txs),
      docs: [],
      labels: { ...th.tx.col },
      readme: [],
      exportedAt: '2025-01-01T00:00:00Z',
    });
    const file = await loadSpreadsheet({
      name: 'export.xlsx',
      size: buffer.byteLength,
      arrayBuffer: async () => buffer,
    });
    const grid = file.sheets.find((s) => s.name === 'Transactions')!.rows;
    const mapping = guessMapping(headerNames(grid[0]!), own);
    for (const f of ['tradeDate', 'symbol', 'side', 'units', 'price', 'currency'] as const) {
      expect(mapping[f]).toBeDefined();
    }

    const out = await importGrid(grid, db); // the database is empty: the wipe
    expect(out.counts).toEqual({ fresh: 3, duplicate: 0, invalid: 0 });
    const stored = await db.transactions.toArray();
    expect(stored.sort(byOrder).map(essence)).toEqual([...txs].sort(byOrder).map(essence));
    expect((await db.documents.toArray())[0]).toMatchObject({ docType: 'SPREADSHEET', parserId: 'spreadsheet-v1' });

    const again = await importGrid(grid, db);
    expect(again.counts).toEqual({ fresh: 0, duplicate: 3, invalid: 0 });
    expect(again.result.imported).toBe(0);
    expect(await db.transactions.count()).toBe(3);
  });

  it('the English CSV export round trips too', async () => {
    const txs = sample();
    const csv = toCsv(rowsOf(txs), (k) => (en.tx.col as Record<string, string>)[k] ?? k);
    const bytes = new TextEncoder().encode(csv);
    const file = await loadSpreadsheet({
      name: 'export.csv',
      size: bytes.length,
      arrayBuffer: async () => bytes.buffer as ArrayBuffer,
    });
    const out = await importGrid(file.sheets[0]!.rows, db);
    expect(out.counts).toEqual({ fresh: 3, duplicate: 0, invalid: 0 });
    const stored = (await db.transactions.toArray()).sort(byOrder);
    expect(stored.map(essence)).toEqual(txs.map(essence));
  });
});

describe('commit', () => {
  it('imports only new rows, keeps them in the ledger and rolls back on failure', async () => {
    const out = await importGrid(
      [
        HEAD,
        ['02/01/2024', 'AAPL', 'Buy', '1', '10', 'USD', '', 'A1'],
        ['03/01/2024', 'MSFT', 'Sell', '2', '10', 'USD', '1', ''],
      ],
      db,
    );
    expect(out.result.imported).toBe(2);
    expect(await db.transactions.count()).toBe(2);

    // The last step of the transaction fails: the saved document and the rebuilt ledger must not stay.
    const spy = vi.spyOn(db.kv, 'put').mockRejectedValue(new Error('disk full'));
    const rows = [(out.classified[0] as NewRow).tx];
    await expect(commitImport(db, { fileName: 'y.csv', fileSize: 1, rows })).rejects.toThrow('disk full');
    spy.mockRestore();
    expect(await db.transactions.count()).toBe(2);
    expect(await db.documents.count()).toBe(1);
  });

  it('two imports of different files never overwrite each other', async () => {
    await importGrid([HEAD, ['02/01/2024', 'AAPL', 'Buy', '1', '10', 'USD', '', '']], db);
    await importGrid([HEAD, ['03/01/2024', 'AAPL', 'Buy', '1', '10', 'USD', '', '']], db);
    expect(await db.transactions.count()).toBe(2);
    expect(await db.documents.count()).toBe(2);
  });
});

describe('templates and backup', () => {
  const grid = [HEAD, ['02/01/2024', 'AAPL', 'Buy', '1', '10', 'USD', '', '']];

  it('saves, lists and matches a template by its header set', async () => {
    const r = run(grid);
    const t = toTemplate('My broker', HEAD, r.mapping, r.settings, 'tpl-1', new Date('2025-01-01'));
    await saveTemplate(db, t);
    await saveTemplate(db, { ...t, id: 'tpl-2' }); // the same name replaces
    const list = await listTemplates(db);
    expect(list.map((x) => x.id)).toEqual(['tpl-2']);
    expect(matchTemplate(list, [...HEAD].reverse())?.name).toBe('My broker');
    expect(matchTemplate(list, ['a', 'b'])).toBeUndefined();
    expect(headerSetKey(['Trade Date'])).toBe(headerSetKey(['trade_date']));
    expect(templateMapping(list[0]!, 3)).toEqual({ tradeDate: 0, symbol: 1, side: 2 });
    expect(templateFormat(list[0]!).sideMap).toMatchObject({ buy: 'BUY' });
  });

  async function wipe() {
    const name = db.name;
    await db.delete();
    db = openDb(name);
  }

  it('survives backup, wipe and restore', async () => {
    const r = run(grid);
    await saveTemplate(db, toTemplate('T', HEAD, r.mapping, r.settings, 'tpl-9', new Date('2025-01-01')));
    const file = await backupFile(await exportBackup(db));
    await wipe();
    await restoreBackup(db, await readBackupFile(file));
    expect((await listTemplates(db)).map((x) => x.id)).toEqual(['tpl-9']);
  });

  it('restores an older backup that has no importTemplates key', async () => {
    const backup = await exportBackup(db);
    const { importTemplates: _dropped, ...older } = backup.tables;
    void _dropped;
    const bytes = new TextEncoder().encode(JSON.stringify({ ...backup, schemaVersion: 3, tables: older }));
    await wipe();
    const restored = await readBackupFile(bytes);
    expect(restored.tables.importTemplates).toEqual([]);
    await restoreBackup(db, restored);
    expect(await db.importTemplates.count()).toBe(0);
  });
});
