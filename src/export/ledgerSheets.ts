import type ExcelJS from 'exceljs';
import type { LedgerResult } from '@/domain/lots';
import { excelDate, num, numFmt, styleHeader } from './xlsxStyle';

type Kind = 'text' | 'date' | 'num';
interface Col<T> {
  key: keyof T & string;
  kind: Kind;
  places?: number;
  width?: number;
}

/** One styled table sheet; headers come from `labels['<prefix>.<key>']` (the user's language), else the key. */
function addTable<T extends object>(
  wb: ExcelJS.Workbook,
  name: string,
  prefix: string,
  cols: readonly Col<T>[],
  rows: readonly T[],
  labels: Record<string, string>,
): void {
  const ws = wb.addWorksheet(name);
  ws.columns = cols.map((c) => ({
    header: labels[`${prefix}.${c.key}`] ?? c.key,
    key: c.key,
    width: c.width ?? (c.kind === 'text' ? 14 : 16),
    style: c.kind === 'num' ? { numFmt: numFmt(c.places ?? 2) } : c.kind === 'date' ? { numFmt: 'dd/mm/yyyy' } : {},
  }));
  for (const r of rows) {
    ws.addRow(
      cols.map((c) => {
        const v = (r as Record<string, unknown>)[c.key];
        if (c.kind === 'num') return num(v as string | null);
        if (c.kind === 'date') return v ? excelDate(v as string) : null;
        return v === undefined || v === null ? '' : String(v);
      }),
    );
  }
  styleHeader(ws, cols.length);
}

type PositionRow = LedgerResult['positions'][number];
type LotRow = LedgerResult['lots'][number];
type MatchRow = LedgerResult['matches'][number];
type CheckRow = { kind: string; detail: string; symbol: string; units: string; txId: string };

const POSITION_COLS: Col<PositionRow>[] = [
  { key: 'market', kind: 'text' },
  { key: 'symbol', kind: 'text', width: 22 },
  { key: 'currency', kind: 'text', width: 10 },
  { key: 'units', kind: 'num', places: 7 },
  { key: 'costBasisCcy', kind: 'num' },
  { key: 'costBasisTHB', kind: 'num' },
  { key: 'avgCostCcy', kind: 'num', places: 4 },
  { key: 'firstBuy', kind: 'date' },
  { key: 'lastBuy', kind: 'date' },
  { key: 'buyCount', kind: 'num', places: 0 },
  { key: 'lastPrice', kind: 'num', places: 4 },
  { key: 'lastTradeDate', kind: 'date' },
];

const LOT_COLS: Col<LotRow>[] = [
  { key: 'openDate', kind: 'date' },
  { key: 'market', kind: 'text' },
  { key: 'symbol', kind: 'text', width: 22 },
  { key: 'origin', kind: 'text', width: 10 },
  { key: 'unitsOpen', kind: 'num', places: 7 },
  { key: 'unitsRemaining', kind: 'num', places: 7 },
  { key: 'costCcy', kind: 'num' },
  { key: 'costTHB', kind: 'num' },
  { key: 'costRemainingCcy', kind: 'num' },
  { key: 'costRemainingTHB', kind: 'num' },
  { key: 'fxAtOpen', kind: 'num', places: 4 },
  { key: 'zeroCostReward', kind: 'text' },
  { key: 'openTxId', kind: 'text', width: 18 },
];

const MATCH_COLS: Col<MatchRow>[] = [
  { key: 'sellDate', kind: 'date' },
  { key: 'market', kind: 'text' },
  { key: 'symbol', kind: 'text', width: 22 },
  { key: 'units', kind: 'num', places: 7 },
  { key: 'openDate', kind: 'date' },
  { key: 'proceedsCcy', kind: 'num' },
  { key: 'costCcy', kind: 'num' },
  { key: 'gainCcy', kind: 'num' },
  { key: 'proceedsTHB', kind: 'num' },
  { key: 'costTHB', kind: 'num' },
  { key: 'gainTHB', kind: 'num' },
  { key: 'fxComponentTHB', kind: 'num' },
  { key: 'priceComponentTHB', kind: 'num' },
  { key: 'method', kind: 'text', width: 10 },
  { key: 'lotId', kind: 'text', width: 22 },
  { key: 'sellTxId', kind: 'text', width: 18 },
];

const CHECK_COLS: Col<CheckRow>[] = [
  { key: 'kind', kind: 'text', width: 20 },
  { key: 'symbol', kind: 'text', width: 22 },
  { key: 'units', kind: 'num', places: 7 },
  { key: 'detail', kind: 'text', width: 60 },
  { key: 'txId', kind: 'text', width: 18 },
];

/** Positions, Lots, Realized and Checks from the cost-lot engine (spec §7.7, §5.1–5.2). */
export function addLedgerSheets(wb: ExcelJS.Workbook, ledger: LedgerResult, labels: Record<string, string>): void {
  addTable(wb, 'Positions', 'pos', POSITION_COLS, ledger.positions, labels);
  addTable(wb, 'Lots', 'lot', LOT_COLS, ledger.lots, labels);
  addTable(
    wb,
    'Realized',
    'real',
    MATCH_COLS,
    [...ledger.matches].sort((a, b) => a.sellDate.localeCompare(b.sellDate)),
    labels,
  );
  const checks: CheckRow[] = ledger.warnings.map((w) => ({
    kind: w.kind,
    symbol: w.symbol,
    txId: w.txId,
    units: 'units' in w ? w.units : '',
    detail:
      labels[`check.${w.kind}${w.kind === 'ROUNDING_DUST' ? `.${w.dust}` : ''}`] ?? ('reason' in w ? w.reason : ''),
  }));
  addTable(wb, 'Checks', 'check', CHECK_COLS, checks, labels);
}
