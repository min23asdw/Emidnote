import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { FileText, ListChecks, Pencil, Trash2 } from 'lucide-react';
import type { SourceDocument } from '@/domain/types';
import { getDb } from '@/db/dexie';
import { deleteRow, editRow } from '@/review/actions';
import { Sheet } from '@/components/ui/sheet';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/format';
import { useShownDec } from '@/app/useShownDec';
import { columnByKey } from '@/export/columns';
import type { TxRow } from '@/export/txRows';
import { FileCard } from '@/features/review/FileCard';
import { PdfPreview } from '@/features/review/PdfPreview';
import { RowForm } from '@/features/review/RowForm';
import { CheckBadge, TypeBadge } from './TxCell';
import { SplitSection } from './SplitNote';

interface TxDetailProps {
  row: TxRow | null;
  doc: SourceDocument | undefined;
  locale: 'th' | 'en';
  getPdfPassword(reason: 'NEED' | 'INCORRECT'): Promise<string | null>;
  onClose(): void;
}

type Mode = 'view' | 'pdf' | 'edit';

// The tax engine loads only when a sale is opened, not with the table.
const SaleCost = lazy(() => import('./SaleCost').then((m) => ({ default: m.SaleCost })));

const MONEY: [string, keyof TxRow, keyof TxRow][] = [
  ['gross', 'grossCcy', 'grossThb'],
  ['fee', 'feeCcy', 'feeThb'],
  ['wht', 'whtCcy', 'whtThb'],
  ['total', 'totalCcy', 'totalThb'],
];

/** Row detail sheet (spec §8): every field, the source file, and the row actions (PDF + raw text, edit, delete). */
export function TxDetail({ row, doc, locale, getPdfPassword, onClose }: TxDetailProps) {
  const { t } = useTranslation();
  const dec = useShownDec('real');
  const [mode, setMode] = useState<Mode>('view');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!row) return null;
  const tx = doc?.parsedRows?.find((r) => r.id === row.id);

  const run = async (fn: () => Promise<unknown>, after: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      after();
    } catch {
      setError(t('tx.detail.failed'));
    } finally {
      setBusy(false);
    }
  };

  const field = (key: keyof TxRow, value?: ReactNode) => {
    const spec = columnByKey.get(key);
    const raw = row[key];
    const shown =
      value ??
      (spec?.kind === 'date'
        ? formatDate(raw as string, locale)
        : spec?.kind === 'num'
          ? dec(raw as string | null, spec.places)
          : String(raw || '–'));
    return (
      <div key={key} className="min-w-0">
        <dt className="text-xs text-muted-foreground">{t(`tx.col.${key}`)}</dt>
        <dd
          className={spec?.kind === 'num' ? 'num break-all' : 'break-all'}
          data-mask-text={spec?.kind === 'num' && value === undefined ? '' : undefined}
        >
          {shown}
        </dd>
      </div>
    );
  };

  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      closeLabel={t('review.pdf.close')}
      testId="tx-detail"
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className={row.excludedReason ? 'line-through' : undefined}>{row.symbol}</span>
          <TypeBadge row={row} link={false} />
        </span>
      }
      description={`${formatDate(row.tradeDate, locale)} · ${t('tx.col.orderId')} ${row.orderId}`}
    >
      <div className="space-y-5">
        {row.excludedReason && (
          <p className="rounded-xl bg-warn/15 p-3 text-sm">
            {row.excludedReason === 'VOIDED' ? t('tx.detail.voided') : t('tx.detail.suspected')}{' '}
            <Link className="font-medium underline" to={`/review?doc=${row.documentId}`}>
              {t('review.bannerLink')}
            </Link>
          </p>
        )}

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
          {field('units')}
          {field('effectivePrice')}
          {field('unitPrice')}
          {field('settlementDate')}
          {field('currency')}
          {field('impliedFx')}
          {field('market')}
          {field('instrument')}
          {field('exchangeMic')}
          {field('check', <CheckBadge row={row} />)}
        </dl>

        <SplitSection row={row} locale={locale} />

        <table className="w-full text-sm" data-testid="tx-detail-money">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 text-left font-normal" />
              <th className="py-1 text-right font-normal">{row.currency}</th>
              <th className="py-1 text-right font-normal">THB</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {MONEY.map(([label, c, th]) => (
              <tr key={label}>
                <th scope="row" className="py-1.5 text-left font-normal">
                  {t(`review.edit.${label}`)}
                </th>
                <td className="num py-1.5 text-right" data-mask-text>
                  {dec(row[c] as string)}
                </td>
                <td className="num py-1.5 text-right" data-mask-text>
                  {dec(row[th] as string | null)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {row.type === 'SEL' && row.market === 'OFFSHORE' && !row.excludedReason && (
          <Suspense fallback={<div className="h-24 animate-pulse rounded-xl bg-muted" aria-busy="true" />}>
            <SaleCost txId={row.id} />
          </Suspense>
        )}

        {row.rowWarnings.length > 0 && (
          <ul className="list-disc pl-5 text-sm text-muted-foreground">
            {row.rowWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}

        {doc && <FileCard doc={doc} onOpenPdf={() => setMode('pdf')} />}

        <div className="flex flex-wrap gap-2" data-testid="tx-actions">
          <Button variant="secondary" onClick={() => setMode(mode === 'pdf' ? 'view' : 'pdf')} disabled={!doc?.bytes}>
            <FileText className="size-4" aria-hidden /> {t('tx.detail.pdf')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => setMode(mode === 'edit' ? 'view' : 'edit')}
            disabled={!tx}
            data-testid="tx-edit"
          >
            <Pencil className="size-4" aria-hidden /> {t('tx.detail.edit')}
          </Button>
          <Button variant="ghost" onClick={() => setConfirmDelete(true)} disabled={!tx} data-testid="tx-delete">
            <Trash2 className="size-4" aria-hidden /> {t('tx.detail.delete')}
          </Button>
          <Link
            to={`/review?doc=${row.documentId}`}
            className="inline-flex h-11 items-center gap-2 rounded-xl px-4 font-medium hover:bg-muted"
          >
            <ListChecks className="size-4" aria-hidden /> {t('tx.detail.review')}
          </Link>
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}

        {mode === 'pdf' && doc && (
          <PdfPreview
            key={`${doc.id}:${row.id}`}
            target={{ doc, ...(row.source ? { page: row.source.page, y: row.source.y } : {}) }}
            getPassword={getPdfPassword}
            onClose={() => setMode('view')}
            showRowText
          />
        )}
        {mode === 'edit' && doc && tx && (
          <RowForm
            key={row.id}
            doc={doc}
            row={tx}
            onCancel={() => setMode('view')}
            onSave={(v) =>
              'edit' in v &&
              void run(
                () => editRow(getDb(), doc, row.id, v.edit),
                () => setMode('view'),
              )
            }
          />
        )}
        <p className="text-xs text-muted-foreground">{t('tx.detail.auditNote')}</p>
      </div>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete} title={t('tx.detail.deleteTitle')}>
        <p className="text-sm">
          {t('tx.detail.deleteBody', { symbol: row.symbol, file: row.fileName, thb: dec(row.totalThb) })}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
            {t('review.edit.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={busy || !doc}
            data-testid="tx-delete-confirm"
            onClick={() => doc && void run(() => deleteRow(getDb(), doc, row.id), onClose)}
          >
            {t('tx.detail.delete')}
          </Button>
        </div>
      </Dialog>
    </Sheet>
  );
}
