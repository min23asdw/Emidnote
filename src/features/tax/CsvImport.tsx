import { useId, useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Upload } from 'lucide-react';
import i18n from '@/i18n';
import { getDb } from '@/db/dexie';
import { Button } from '@/components/ui/button';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { usePrefs } from '@/app/prefs';
import { formatDate } from '@/lib/formatDate';
import { saveFile } from '@/export/download';
import type { CashMovement, Dividend } from '@/domain/tax/types';
import {
  MOVE_KINDS,
  readCashCsv,
  templateCsv,
  type CsvKind,
  type FileProblem,
  type KindAliases,
  type RowError,
} from '@/import/csv/cashCsv';
import { commitCsv, previewCsv, undoCsv, type CsvPreview, type PreviewRow, type RowStatus } from './csvRecords';
import { newId } from './taxStore';
import { Note, thb, usd } from './ui';

/** Larger than any real FCD statement export; stops a wrong file (a video) being read into memory. */
const MAX_BYTES = 2 * 1024 * 1024;
/** Rows listed in the preview; the counts above the list cover every row. */
const SHOWN = 200;

const TONE: Record<RowStatus, BadgeTone> = { new: 'positive', exists: 'neutral', similar: 'warn', error: 'negative' };

const EXAMPLES: Record<CsvKind, string[][]> = {
  movements: [
    ['2025-01-15', 'THB_TO_USD', '1000.00', '34500.00', '', '', 'FCD-0001', ''],
    ['2025-11-20', 'USD_TO_THB', '500.00', '16750.00', '33.50', 'yes', '', ''],
  ],
  dividends: [['2025-03-10', 'AAPL', '1.20', '0.18', '', '']],
};

/** The kind labels in both languages, so a row typed from the app's own list is understood. */
function kindAliases(): KindAliases {
  const out: Record<string, string[]> = {};
  for (const lng of ['th', 'en']) {
    const t = i18n.getFixedT(lng);
    for (const k of MOVE_KINDS) (out[k] ??= []).push(t(`tax.kind.${k}`));
  }
  return out as KindAliases;
}

/** UTF-8 first; a file Excel saved as plain "CSV" on a Thai Windows is Windows-874. */
async function readText(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-874').decode(bytes);
  }
}

type State =
  | { step: 'idle' }
  | { step: 'problem'; problem: FileProblem | 'tooLarge' | 'unreadable'; missing?: string[] }
  | { step: 'preview'; file: string; preview: CsvPreview; dayOrderAssumed: boolean }
  | { step: 'done'; count: number; batchId: string }
  | { step: 'undone'; count: number };

/**
 * M9: "import CSV" and "download template" for one record type. The file's header decides what it holds, so a
 * dividend file dropped on the movements button still imports as dividends (and says so).
 */
export function CsvImport({ kind, estimatedPrincipalUSD }: { kind: CsvKind; estimatedPrincipalUSD?: string }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<State>({ step: 'idle' });
  const [withSimilar, setWithSimilar] = useState(false);
  const [busy, setBusy] = useState(false);

  const download = () => {
    const help = t(`tax.csv.help.${kind}`, { returnObjects: true }) as string[];
    saveFile(templateCsv(kind, help, EXAMPLES[kind]), t(`tax.csv.templateFile.${kind}`), 'text/csv;charset=utf-8');
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_BYTES) return setState({ step: 'problem', problem: 'tooLarge' });
    setBusy(true);
    try {
      const read = readCashCsv(await readText(file), kindAliases());
      if (!read.ok) return setState({ step: 'problem', problem: read.problem, missing: read.missing });
      setWithSimilar(false);
      setState({
        step: 'preview',
        file: file.name,
        preview: await previewCsv(getDb(), read),
        dayOrderAssumed: read.dayOrderAssumed,
      });
    } catch {
      setState({ step: 'problem', problem: 'unreadable' });
    } finally {
      setBusy(false);
    }
  };

  const commit = async (preview: CsvPreview) => {
    setBusy(true);
    try {
      const batchId = newId('csv');
      const count = await commitCsv(getDb(), preview, withSimilar, batchId);
      setState({ step: 'done', count, batchId });
    } finally {
      setBusy(false);
    }
  };

  const undo = async (batchId: string) => {
    setBusy(true);
    try {
      setState({ step: 'undone', count: await undoCsv(getDb(), batchId) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3" data-testid={`csv-${kind}`}>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || state.step === 'preview'}
          onClick={() => input.current?.click()}
          data-testid={`csv-import-${kind}`}
        >
          <Upload className="size-4" aria-hidden /> {t('tax.csv.import')}
        </Button>
        <Button size="sm" variant="ghost" onClick={download} data-testid={`csv-template-${kind}`}>
          <Download className="size-4" aria-hidden /> {t('tax.csv.template')}
        </Button>
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(e) => void onFile(e)}
          data-testid={`csv-file-${kind}`}
        />
      </div>
      <div role="status" aria-live="polite">
        {busy && state.step !== 'preview' && <p className="text-sm text-muted-foreground">{t('tax.csv.reading')}</p>}
        {state.step === 'problem' && (
          <Note tone="danger" testId="csv-problem">
            {state.missing
              ? t('tax.csv.problem.missing', { columns: state.missing.join(', ') })
              : t(`tax.csv.problem.${state.problem}`)}
          </Note>
        )}
        {state.step === 'done' && (
          <div
            className="flex flex-wrap items-center gap-3 rounded-lg bg-positive/10 p-3 text-sm"
            data-testid="csv-done"
          >
            <span>{t('tax.csv.done', { count: state.count })}</span>
            {state.count > 0 && (
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => void undo(state.batchId)}
                data-testid="csv-undo"
              >
                {t('tax.csv.undo')}
              </Button>
            )}
          </div>
        )}
        {state.step === 'undone' && <Note testId="csv-undone">{t('tax.csv.undone', { count: state.count })}</Note>}
      </div>
      {state.step === 'preview' && (
        <PreviewPanel
          file={state.file}
          preview={state.preview}
          dayOrderAssumed={state.dayOrderAssumed}
          expected={kind}
          estimatedPrincipalUSD={estimatedPrincipalUSD}
          withSimilar={withSimilar}
          onWithSimilar={setWithSimilar}
          busy={busy}
          onCommit={() => void commit(state.preview)}
          onCancel={() => setState({ step: 'idle' })}
        />
      )}
    </div>
  );
}

interface PreviewPanelProps {
  file: string;
  preview: CsvPreview;
  dayOrderAssumed: boolean;
  expected: CsvKind;
  estimatedPrincipalUSD?: string;
  withSimilar: boolean;
  onWithSimilar(v: boolean): void;
  busy: boolean;
  onCommit(): void;
  onCancel(): void;
}

function PreviewPanel(p: PreviewPanelProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const rows: PreviewRow<CashMovement | Dividend>[] = p.preview.rows;
  const count = (s: RowStatus) => rows.filter((r) => r.status === s).length;
  const toImport = count('new') + (p.withSimilar ? count('similar') : 0);
  // Recorded THB→USD (or USD deposits) replace the whole principal estimate (DECISIONS M6).
  const replacesEstimate =
    p.estimatedPrincipalUSD !== undefined &&
    p.preview.kind === 'movements' &&
    p.preview.rows.some(
      (r) => r.status === 'new' && (r.record?.kind === 'THB_TO_USD' || r.record?.kind === 'DEPOSIT_USD'),
    );
  // Errors first: they are what the user has to act on.
  const ordered = [...rows].sort((a, b) => Number(b.status === 'error') - Number(a.status === 'error'));

  return (
    <section
      className="space-y-3 rounded-xl border bg-background p-3"
      aria-labelledby={titleId}
      data-testid="csv-preview"
    >
      <h3 id={titleId} className="font-semibold break-all">
        {t('tax.csv.previewTitle', { file: p.file })}
      </h3>
      {p.preview.kind !== p.expected && (
        <Note>{t(p.preview.kind === 'movements' ? 'tax.csv.kindMovements' : 'tax.csv.kindDividends')}</Note>
      )}
      <p className="text-sm" data-testid="csv-counts">
        {t('tax.csv.counts', {
          new: count('new'),
          exists: count('exists'),
          similar: count('similar'),
          error: count('error'),
        })}
      </p>
      {p.dayOrderAssumed && <Note tone="warn">{t('tax.csv.dayOrder')}</Note>}
      {replacesEstimate && (
        <Note tone="warn" testId="csv-estimate">
          {t('tax.csv.estimateReplaced', { usd: usd(p.estimatedPrincipalUSD!) })}
        </Note>
      )}
      {count('error') > 0 && <Note tone="danger">{t('tax.csv.errorsHelp')}</Note>}
      {count('similar') > 0 && (
        <div className="space-y-2">
          <Note tone="warn">{t('tax.csv.similarHelp')}</Note>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-5"
              checked={p.withSimilar}
              onChange={(e) => p.onWithSimilar(e.target.checked)}
              data-testid="csv-with-similar"
            />
            {t('tax.csv.withSimilar', { count: count('similar') })}
          </label>
        </div>
      )}
      <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border text-sm" data-testid="csv-rows">
        {ordered.slice(0, SHOWN).map((r) => (
          <PreviewItem key={r.line} row={r} />
        ))}
        {rows.length > SHOWN && (
          <li className="px-3 py-2 text-muted-foreground">{t('tax.csv.more', { count: rows.length - SHOWN })}</li>
        )}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button disabled={p.busy || toImport === 0} onClick={p.onCommit} data-testid="csv-commit">
          {toImport === 0 ? t('tax.csv.commit_zero') : t('tax.csv.commit', { count: toImport })}
        </Button>
        <Button variant="ghost" onClick={p.onCancel} disabled={p.busy}>
          {t('tax.csv.cancel')}
        </Button>
      </div>
    </section>
  );
}

function PreviewItem({ row }: { row: PreviewRow<CashMovement | Dividend> }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const r = row.record;
  const describe = (): string => {
    if (!r) return '';
    if ('kind' in r) {
      const amounts = [r.amountUSD && usd(r.amountUSD), r.amountTHB && thb(r.amountTHB)].filter(Boolean).join(' · ');
      return `${formatDate(r.date, locale)} · ${t(`tax.kind.${r.kind}`)} · ${amounts}`;
    }
    return `${formatDate(r.payDate, locale)} · ${r.symbol} · ${usd(r.grossUSD)} (−${usd(r.whtUSD)})`;
  };
  const message = (e: RowError) =>
    e.code === 'check'
      ? t(`tax.csv.check.${e.column}`, { defaultValue: t('tax.csv.check.other', { column: e.column }) })
      : t(`tax.csv.err.${e.code}`, { column: e.column });
  return (
    <li className="space-y-1 px-3 py-2" data-testid={`csv-row-${row.line}`} data-status={row.status}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{t('tax.csv.line', { line: row.line })}</span>
        <Badge tone={TONE[row.status]}>{t(`tax.csv.status.${row.status}`)}</Badge>
        <span className="num" data-money>
          {describe()}
        </span>
      </div>
      {row.errors.length > 0 && (
        <ul className="list-disc pl-5 text-xs text-danger">
          {row.errors.map((e, i) => (
            <li key={i}>{message(e)}</li>
          ))}
        </ul>
      )}
    </li>
  );
}
