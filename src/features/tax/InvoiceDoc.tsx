import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Eye } from 'lucide-react';
import type { SourceDocument } from '@/domain/types';
import type { BuyDocRef } from '@/domain/tax/salesReport';
import { getDb } from '@/db/dexie';
import { plainBlob } from '@/db/blobCrypto';
import { saveFile } from '@/export/download';
import { Sheet } from '@/components/ui/sheet';
import { PasswordDialog } from '@/features/import/PasswordDialog';
import { usePasswordPrompt } from '@/features/review/usePasswordPrompt';

// pdf.js loads only when someone opens an invoice, not with the list.
const PdfPreview = lazy(() => import('@/features/review/PdfPreview').then((m) => ({ default: m.PdfPreview })));

const BTN =
  'inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-primary hover:bg-muted ' +
  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50';

async function loadDoc(id: string): Promise<SourceDocument | null> {
  const doc = await getDb().documents.get(id);
  return doc?.bytes ? doc : null;
}

interface Opened {
  doc: SourceDocument;
  ref: BuyDocRef;
  invoice: string | null;
}

/** One viewer for a list of purchases: opening an invoice shows its PDF on the purchase row's page, highlighted. */
export function useInvoiceViewer() {
  const { t } = useTranslation();
  const prompt = usePasswordPrompt();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [missing, setMissing] = useState<string | null>(null);

  const view = async (ref: BuyDocRef, invoice: string | null) => {
    const doc = await loadDoc(ref.id).catch(() => null);
    if (!doc) return setMissing(ref.id);
    setMissing(null);
    setOpened({ doc, ref, invoice });
  };

  const download = async (ref: BuyDocRef) => {
    try {
      const doc = await loadDoc(ref.id);
      if (!doc?.bytes) return setMissing(ref.id);
      setMissing(null);
      // The original file as Dime sent it (still password-protected), which is what serves as evidence.
      saveFile(await plainBlob(doc.bytes), doc.fileName, 'application/pdf');
    } catch {
      setMissing(ref.id);
    }
  };

  const viewer = (
    <>
      {opened && (
        <Sheet
          open
          onOpenChange={(o) => !o && setOpened(null)}
          // The preview's own bar (file name, pages, close) is the only header: a second one above it was empty space.
          bare
          title={opened.invoice ?? opened.doc.fileName}
          closeLabel={t('review.pdf.close')}
          testId="invoice-viewer"
        >
          <Suspense fallback={null}>
            <PdfPreview
              key={opened.doc.id}
              target={{ doc: opened.doc, page: opened.ref.page, y: opened.ref.y }}
              getPassword={prompt.getPdfPassword}
              onClose={() => setOpened(null)}
            />
          </Suspense>
        </Sheet>
      )}
      <PasswordDialog request={prompt.request} onAnswer={prompt.answer} />
    </>
  );

  return { view, download, missing, viewer };
}

interface InvoiceActionsProps {
  invoice: string | null;
  docRef: BuyDocRef;
  missing: boolean;
  onView(ref: BuyDocRef): void;
  onDownload(ref: BuyDocRef): void;
}

/** The invoice number with "view" and "download" in place of a "purchase invoice" label (saves a line on a phone). */
export function InvoiceActions({ invoice, docRef, missing, onView, onDownload }: InvoiceActionsProps) {
  const { t } = useTranslation();
  const label = invoice ?? '';
  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between gap-x-1">
        {invoice && <span className="num min-w-0 text-xs break-all text-muted-foreground">{invoice}</span>}
        <span className="-mr-2 ml-auto flex shrink-0">
          <button
            type="button"
            className={BTN}
            onClick={() => onView(docRef)}
            aria-label={t('tax.sales.docViewLabel', { invoice: label })}
            data-testid="invoice-view"
          >
            <Eye className="size-3.5" aria-hidden /> {t('tax.sales.docView')}
          </button>
          <button
            type="button"
            className={BTN}
            onClick={() => onDownload(docRef)}
            aria-label={t('tax.sales.docDownloadLabel', { invoice: label })}
            title={t('tax.sales.docDownload')}
            data-testid="invoice-download"
          >
            {/* Icon only on a phone, so the number and both buttons share one line. */}
            <Download className="size-3.5" aria-hidden />
            <span className="max-sm:sr-only">{t('tax.sales.docDownload')}</span>
          </button>
        </span>
      </div>
      {missing && (
        <p role="alert" className="text-xs text-danger">
          {t('tax.sales.docMissing')}
        </p>
      )}
    </div>
  );
}
