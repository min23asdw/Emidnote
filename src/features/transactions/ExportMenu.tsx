import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { readTaxSettings } from '@/features/tax/taxStore';
import { pendingSplitQuestions } from '@/features/import/pendingSplits';
import { readAllSplits } from '@/features/transactions/splitStore';
import { splitsInEffect } from '@/domain/stockSplits';
import { todayBangkok } from '@/domain/tax/w8ben';
import { getDb } from '@/db/dexie';
import { DatabaseBackup, Download } from 'lucide-react';
import type { SourceDocument, Transaction } from '@/domain/types';
import { Button } from '@/components/ui/button';
import { toCsv } from '@/export/csv';
import { buildDocRows, DOC_COLUMNS } from '@/export/docRows';
import { EXPORT_COLUMNS, EXPORT_EXTRA } from '@/export/columns';
import { buildWorkbookInWorker, fileDate, saveFile, XLSX_TYPE } from '@/export/download';
import type { TxRow } from '@/export/txRows';

interface ExportMenuProps {
  /** Every row, excluded ones too (struck through in the workbook). */
  all: readonly TxRow[];
  /** The current view: filters and sort applied. */
  view: readonly TxRow[];
  docs: ReadonlyMap<string, SourceDocument>;
  /** The materialised ledger, for the Positions / Lots / Realized sheets. */
  transactions: readonly Transaction[];
}

/** Same faint green as the "local only" badge in the header. */
const EXPORT_TONE = 'bg-primary/10 text-primary hover:bg-primary/20';

/** Spec §8 export: Excel workbook (§7.7), CSV of the current view (UTF-8 BOM), and a link to backup (§9.5). */
export function ExportMenu({ all, view, docs, transactions }: ExportMenuProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const labels = (): Record<string, string> => ({
    ...Object.fromEntries([...EXPORT_COLUMNS.map((c) => c.key), ...EXPORT_EXTRA].map((k) => [k, t(`tx.col.${k}`)])),
    ...Object.fromEntries(DOC_COLUMNS.map((k) => [`doc.${k}`, t(`tx.doc.${k}`)])),
    // Positions / Lots / Realized / Checks headers: tx.xlsx.<sheet>.<key> → "<sheet>.<key>"
    ...Object.fromEntries(
      Object.entries(t('tx.xlsx', { returnObjects: true }) as Record<string, Record<string, string>>).flatMap(
        ([sheet, keys]) => Object.entries(keys).map(([k, v]) => [`${sheet}.${k}`, v]),
      ),
    ),
  });

  const excel = async () => {
    setBusy(true);
    setStatus(t('tx.export.building'));
    try {
      // M9: the same splits and ticker changes as the Tax page (read from the monthly statements).
      const db = getDb();
      const [statementDocs, settings] = await Promise.all([
        db.documents.where('docType').equals('OFFSHORE_MONTHLY_STATEMENT').toArray(),
        readTaxSettings(db),
      ]);
      const pending = pendingSplitQuestions(
        statementDocs,
        transactions,
        settings.ignoredCorporateActions,
        splitsInEffect(await readAllSplits(db), todayBangkok()),
      );
      const buffer = await buildWorkbookInWorker({
        ...(pending.length
          ? {
              pendingSplits: {
                note: t('tx.export.pendingNote', { count: pending.length }),
                rows: pending.map((q) => ({ symbol: q.symbol, date: q.sellDate, kind: q.kind })),
              },
            }
          : {}),
        rows: [...all],
        transactions: [...transactions],
        corporate: {
          statements: statementDocs.filter((d) => d.statement?.holdings && !d.ignoredAt).map((d) => d.statement!),
          ignored: settings.ignoredCorporateActions,
        },
        docs: buildDocRows([...docs.values()]),
        labels: labels(),
        readme: t('tx.export.readme', { returnObjects: true }) as [string, string][],
        exportedAt: new Date().toISOString(),
      });
      saveFile(buffer, `emidnote-${fileDate()}.xlsx`, XLSX_TYPE);
      setStatus(t('tx.export.done', { count: all.length }));
    } catch {
      setStatus(t('tx.export.failed'));
    } finally {
      setBusy(false);
    }
  };

  const csv = () => {
    saveFile(
      toCsv(view, (k) => t(`tx.col.${k}`)),
      `emidnote-view-${fileDate()}.csv`,
      'text/csv;charset=utf-8',
    );
    setStatus(t('tx.export.done', { count: view.length }));
  };

  return (
    <div
      className="flex flex-wrap items-center gap-2"
      role="group"
      aria-labelledby="export-label"
      data-testid="export-menu"
    >
      <span id="export-label" className="text-sm font-medium text-muted-foreground">
        {t('tx.export.label')}
      </span>
      <Button
        variant="secondary"
        className={EXPORT_TONE}
        size="sm"
        disabled={busy || all.length === 0}
        onClick={() => void excel()}
        data-testid="export-xlsx"
        title={t('tx.export.excelHint')}
      >
        <Download className="size-4" aria-hidden /> {t('tx.export.excel', { count: all.length })}
      </Button>
      <Button
        variant="secondary"
        className={EXPORT_TONE}
        size="sm"
        disabled={view.length === 0}
        onClick={csv}
        data-testid="export-csv"
        title={t('tx.export.csvHint')}
      >
        <Download className="size-4" aria-hidden /> {t('tx.export.csv', { count: view.length })}
      </Button>
      <Link
        to="/settings#backup"
        className="inline-flex h-9 items-center gap-2 rounded-xl px-3 text-sm font-medium hover:bg-muted"
      >
        <DatabaseBackup className="size-4" aria-hidden /> {t('tx.export.backup')}
      </Link>
      {status && (
        <span role="status" className="text-xs text-muted-foreground">
          {status}
        </span>
      )}
    </div>
  );
}
