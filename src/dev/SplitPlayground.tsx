import { useCallback, type ComponentProps, useEffect, useMemo, useState } from 'react';
import Decimal from 'decimal.js';
import { openDb, type EmidDB } from '@/db/dexie';
import { applyCorporateActions, detectCorporateActions } from '@/domain/corporateActions';
import { runLedger } from '@/domain/lots';
import type { SourceDocument, Transaction, TxType } from '@/domain/types';
import { MemoryRouter } from 'react-router';
import { ImportDone } from '@/features/import/ImportDone';
import { readTaxSettings } from '@/features/tax/taxStore';
import { addManualSplit } from '@/features/transactions/splitStore';

/**
 * Dev server only (`npm run dev`, then /dev/split): the "did any stock split?" card from the end of an import, on a
 * throwaway database of made-up funds (never your own data), with the gain it leads to shown beside it. App.tsx loads
 * it behind `import.meta.env.DEV`, so the production build leaves it out.
 */

const row = (id: string, date: string, type: TxType, symbol: string, units: string, usd: string): Transaction => ({
  id,
  dedupeKey: `DEV|${id}`,
  tradeKey: id,
  documentId: 'dev',
  orderId: id,
  market: 'OFFSHORE',
  instrument: 'STOCK',
  tradeDate: date,
  settlementDate: date,
  type,
  symbol,
  units,
  unitPrice: new Decimal(usd).div(units).toFixed(),
  effectivePrice: new Decimal(usd).div(units).toFixed(),
  currency: 'USD',
  gross: { ccy: usd, thb: new Decimal(usd).mul(33).toFixed(2) },
  feeInclVat: { ccy: '0.00', thb: '0.00' },
  withholdingTax: { ccy: '0.00', thb: '0.00' },
  total: { ccy: usd, thb: new Decimal(usd).mul(33).toFixed(2) },
  impliedFx: '33',
  rowWarnings: [],
  source: { page: 1, y: ROW_Y },
});

/** A one-page PDF made of text lines, built by hand so the playground needs no file. Line i sits at y = TOP + i * STEP. */
const TOP = 120;
const STEP = 24;
function fakePdf(lines: string[]): Blob {
  const text = lines
    .map((l, i) => `BT /F1 13 Tf 50 ${842 - TOP - i * STEP} Td (${l.replace(/[()\\]/g, '')}) Tj ET`)
    .join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  objs.forEach((o, i) => {
    at.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([out], { type: 'application/pdf' });
}

const doc = (id: string, name: string, lines: string[]): SourceDocument =>
  ({
    id,
    fileName: name,
    fileSize: 1000,
    bytes: fakePdf(lines),
    docKey: id,
    importedAt: '2025-03-01T00:00:00.000Z',
    importBatchId: 'dev',
    docType: 'OFFSHORE_CONFIRMATION',
    parserId: 'dev',
    parserVersion: 1,
    parseStatus: 'ok',
    encrypted: false,
    pageCount: 1,
  }) as unknown as SourceDocument;

/** Each made-up note has its trade on line 2, so its row sits at y = TOP + 2 * STEP. */
const ROW_Y = TOP + 2 * STEP;
const DOCS = [
  ...[
    ['a1', 'FAKEA', 'BUY', '1', '100.00', '2025-01-10'],
    ['a2', 'FAKEA', 'SELL', '4', '120.00', '2025-02-12'],
    ['b1', 'FAKEB', 'BUY', '2', '100.00', '2025-01-15'],
    ['b2', 'FAKEB', 'SELL', '3', '50.00', '2025-03-05'],
    ['c1', 'FAKEC', 'BUY', '1', '50.00', '2025-01-20'],
    ['c2', 'FAKEC', 'SELL', '2', '60.00', '2025-04-02'],
    ['d1', 'FAKED', 'BUY', '300', '10.00', '2025-01-25'],
    ['d2', 'FAKED', 'SELL', '1200', '2.60', '2025-05-06'],
    ['r1', 'FAKER', 'BUY', '100', '10.00', '2025-01-10'],
    ['r2', 'FAKER', 'SELL', '10', '120.00', '2025-02-20'],
    ['s1', 'FAKES', 'BUY', '10', '84.00', '2025-01-10'],
    ['s2', 'FAKES', 'BUY', '4', '27.50', '2025-04-02'],
    ['s3', 'FAKES', 'SELL', '34', '27.90', '2025-05-20'],
    ['p1', 'FAKEP', 'BUY', '10', '84.00', '2025-01-10'],
    ['p2', 'FAKEP', 'BUY', '4', '28.00', '2025-04-02'],
    ['p3', 'FAKEP', 'SELL', '5', '29.00', '2025-04-20'],
  ].map(([id, sym, side, units, price, date]) =>
    doc(`doc-${id}`, `note-${sym}-${side}.pdf`, [
      'MADE-UP TRADE CONFIRMATION (DEV PLAYGROUND)',
      `Trade date ${date}`,
      `${side}  ${sym}  ${units} shares @ ${price} USD`,
    ]),
  ),
  // Two made-up month-end statements: FAKER is on January's and gone from February's (a 10-to-1 merge, then sold out).
  ...[
    ['2025-01-31', 'FAKER', '100'],
    ['2025-02-28', 'FAKEZ', '7.3'],
  ].map(
    ([asOf, symbol, shares]) =>
      ({
        ...doc(`st-${asOf}`, `statement-${asOf}.pdf`, ['MADE-UP STATEMENT (DEV PLAYGROUND)', `As of ${asOf}`, symbol!]),
        docType: 'OFFSHORE_MONTHLY_STATEMENT',
        statement: { asOf, holdings: [{ symbol, shares, avgCostUSD: '10' }] },
      }) as unknown as SourceDocument,
  ),
];

/** FAKEA: bought 1, sold 4 (a 4-for-1 split in between). FAKEB: bought 2, sold 3 (any ratio from 2 up fits). FAKEC: like FAKEA. */
const TRADES = [
  row('a1', '2025-01-10', 'BUY', 'FAKEA', '1', '100'),
  row('a2', '2025-02-12', 'SEL', 'FAKEA', '4', '480'),
  row('b1', '2025-01-15', 'BUY', 'FAKEB', '2', '200'),
  row('b2', '2025-03-05', 'SEL', 'FAKEB', '3', '150'),
  row('c1', '2025-01-20', 'BUY', 'FAKEC', '1', '50'),
  row('c2', '2025-04-02', 'SEL', 'FAKEC', '2', '120'),
  row('d1', '2025-01-25', 'BUY', 'FAKED', '300', '3000'),
  row('d2', '2025-05-06', 'SEL', 'FAKED', '1200', '3120'),
  row('r1', '2025-01-10', 'BUY', 'FAKER', '100', '1000'),
  row('r2', '2025-02-20', 'SEL', 'FAKER', '10', '1200'),
  // FAKES: 10 bought, a 3-for-1 split on 2025-03-10 (in no note), 4 bought after it, all 34 sold.
  row('s1', '2025-01-10', 'BUY', 'FAKES', '10', '840'),
  row('s2', '2025-04-02', 'BUY', 'FAKES', '4', '110'),
  row('s3', '2025-05-20', 'SEL', 'FAKES', '34', '950'),
  // FAKEP (the SCHD report): 84 bought, a 3-for-1 split on 2025-03-10 in no note, 28 bought, 5 sold at 29 before month end.
  row('p1', '2025-01-10', 'BUY', 'FAKEP', '10', '840'),
  row('p2', '2025-04-02', 'BUY', 'FAKEP', '4', '112'),
  row('p3', '2025-04-20', 'SEL', 'FAKEP', '5', '145'),
];

const REPORT = {
  summary: { ok: 6, warn: 0, error: 0, unsupported: 0, duplicate: 0 },
  rows: TRADES.length,
  needsReview: 0,
  rejected: 0,
  counted: TRADES.length,
  toDecide: 0,
} as unknown as ComponentProps<typeof ImportDone>['report'];

const DB_NAME = 'emid-dev-split-playground';

async function reset(db: EmidDB, withKnown: boolean) {
  await db.transaction('rw', db.tables, async () => {
    for (const t of db.tables) await t.clear();
    await db.documents.bulkPut(DOCS);
    await db.transactions.bulkPut(TRADES.map((t) => ({ ...t, documentId: `doc-${t.id}` })));
  });
  // A split the user typed in or Massive reported: answers FAKEC's question without asking.
  if (withKnown) await addManualSplit(db, { symbol: 'FAKEC', date: '2025-03-01', from: 1, to: 2 });
}

/** Adds the made-up funds to a database without clearing it (dev only: the app's demo database, to see the real pages). */
export async function addSplitMock(db: EmidDB) {
  // Each made-up note keeps its own row, so a later import (which rebuilds the rows from the documents) keeps them.
  await db.documents.bulkPut(
    DOCS.map((d) => ({
      ...d,
      // The states the ledger counts, so a real import's rebuild keeps these rows.
      parseStatus: 'parsed',
      status: 'ok',
      validation: { issues: [] },
      parsedRows: TRADES.filter((t) => `doc-${t.id}` === d.id).map((t) => ({ ...t, documentId: d.id })),
    })) as unknown as SourceDocument[],
  );
  await db.transactions.bulkPut(TRADES.map((t) => ({ ...t, documentId: `doc-${t.id}` })));
}

interface Result {
  symbol: string;
  oversold: string;
  gain: string;
}

function summarise(
  statements: { asOf: string; holdings?: { symbol: string; shares: string; avgCostUSD: string }[] }[],
  transactions: Transaction[],
  ignored: ReadonlySet<string>,
): Result[] {
  const actions = detectCorporateActions(statements as never, transactions, ignored);
  const ledger = runLedger({ ...applyCorporateActions(transactions, actions), method: 'FIFO' });
  return [...new Set(transactions.map((t) => t.symbol))].sort().map((symbol) => ({
    symbol,
    oversold: ledger.unmatched
      .filter((u) => u.symbol === symbol)
      .reduce((s, u) => s.plus(u.units), new Decimal(0))
      .toFixed(),
    gain: ledger.matches
      .filter((m) => m.symbol === symbol)
      .reduce((s, m) => s.plus(m.gainCcy), new Decimal(0))
      .toFixed(2),
  }));
}

export function SplitPlayground() {
  // ?frame=390 shows the page in an iframe of that width, so its media queries answer as on a phone.
  const frame = Number(new URLSearchParams(window.location.search).get('frame'));
  if (frame > 0) {
    return (
      <iframe
        title="phone"
        src="/dev/split"
        style={{
          width: frame,
          height: 'calc(100vh - 16px)',
          border: '1px solid #aaa',
          margin: '8px auto',
          display: 'block',
        }}
      />
    );
  }
  return <Playground />;
}

function Playground() {
  const db = useMemo(() => openDb(DB_NAME), []);
  const [ready, setReady] = useState(false);
  const [known, setKnown] = useState(false);
  const [now, setNow] = useState<Result[]>([]);
  const [answers, setAnswers] = useState<string[]>([]);

  const recompute = useCallback(async () => {
    const settings = await readTaxSettings(db);
    setAnswers(settings.ignoredCorporateActions);
    const statements = (await db.documents.toArray()).flatMap((d) => (d.statement ? [d.statement] : []));
    setNow(summarise(statements, await db.transactions.toArray(), new Set(settings.ignoredCorporateActions)));
  }, [db]);

  const start = useCallback(
    async (withKnown: boolean) => {
      setReady(false);
      await reset(db, withKnown);
      await recompute();
      setReady(true);
    },
    [db, recompute],
  );
  useEffect(() => {
    void reset(db, false)
      .then(recompute)
      .then(() => setReady(true));
  }, [db, recompute]);

  const before = useMemo(() => summarise([], TRADES, new Set()), []);

  return (
    <main className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">Split question playground</h1>
      <p className="text-sm text-muted-foreground">
        Made-up funds on a throwaway database ({DB_NAME}). Answer the card as on the import screen and watch the
        realized gain change below.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          className="rounded-lg border px-3 py-2 text-sm"
          onClick={() => {
            setKnown(false);
            void start(false);
          }}
        >
          Start over
        </button>
        <button
          className="rounded-lg border px-3 py-2 text-sm"
          onClick={() => {
            setKnown(true);
            void start(true);
          }}
        >
          Start over with a known FAKEC split (2 for 1, typed in)
        </button>
      </div>
      {known && (
        <p className="text-sm">FAKEC has a typed-in split on 2025-03-01, so its question is answered without asking.</p>
      )}
      {ready && (
        <MemoryRouter>
          <ImportDone
            report={REPORT}
            onAgain={() => void start(known)}
            splitDb={db}
            onSplitAnswered={() => void recompute()}
          />
        </MemoryRouter>
      )}
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="py-1">Fund</th>
            <th>Oversold (before)</th>
            <th>Gain USD (before)</th>
            <th>Oversold (now)</th>
            <th>Gain USD (now)</th>
          </tr>
        </thead>
        <tbody>
          {now.map((r) => {
            const b = before.find((x) => x.symbol === r.symbol)!;
            return (
              <tr key={r.symbol} className="border-t">
                <td className="py-1 font-medium">{r.symbol}</td>
                <td>{b.oversold}</td>
                <td>{b.gain}</td>
                <td>{r.oversold}</td>
                <td className="font-semibold">{r.gain}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground">Saved answers: {answers.length ? answers.join(', ') : 'none yet'}</p>
    </main>
  );
}
