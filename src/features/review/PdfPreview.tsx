import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Lock, X } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { SourceDocument } from '@/domain/types';
import { openPdf, renderPage, rowText } from '@/pdf/render';
import { Button } from '@/components/ui/button';

export interface PdfTarget {
  doc: SourceDocument;
  page?: number;
  /** Row anchor (y from the top, PDF points) to highlight: the row band is y ± 12pt (spec §4.3). */
  y?: number;
  /** Changes on every click on "open PDF", so opening the same target again remounts the preview. */
  nonce?: number;
}

interface PdfPreviewProps {
  target: PdfTarget;
  /** Session-only password; asked from the user when the file needs one (never stored). */
  getPassword(reason: 'NEED' | 'INCORRECT'): Promise<string | null>;
  onClose(): void;
  /** Also show the row's raw text from the PDF (Transactions detail, spec §8). */
  showRowText?: boolean;
  /** Cap on the page area's height; a popup passes a smaller one so it fits the screen. */
  bodyClassName?: string;
}

const ROW_HALF = 12;

export function PdfPreview({
  target,
  getPassword,
  onClose,
  showRowText = false,
  bodyClassName = 'max-h-[70vh]',
}: PdfPreviewProps) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // Keyed by document id so a new target never shows the previous file (the parent also remounts per target).
  const [loaded, setLoaded] = useState<{ docId: string; pdf: PDFDocumentProxy | null; locked?: boolean } | null>(null);
  // Bumped by "Enter password": runs the open again after the user dismissed the password prompt.
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(target.page ?? 1);
  const [scale, setScale] = useState(1);
  const [text, setText] = useState<string[] | null>(null);
  const bytes = target.doc.bytes;
  const current = loaded?.docId === target.doc.id ? loaded : null;
  const pdf = current?.pdf ?? null;
  const state: 'loading' | 'ready' | 'failed' | 'locked' = !bytes
    ? 'failed'
    : !current
      ? 'loading'
      : pdf
        ? 'ready'
        : current.locked
          ? 'locked'
          : 'failed';

  useEffect(() => {
    if (!bytes) return;
    const docId = target.doc.id;
    let cancelled = false;
    let close: (() => Promise<void>) | undefined;
    void (async () => {
      let password: string | undefined;
      let reason: 'NEED' | 'INCORRECT' | null = null;
      for (;;) {
        if (reason) {
          const pw = await getPassword(reason);
          if (cancelled) return;
          if (pw === null) return setLoaded({ docId, pdf: null, locked: true });
          password = pw;
        }
        const r = await openPdf(bytes, password);
        if (cancelled) return r.kind === 'open' ? void r.close() : undefined;
        if (r.kind === 'open') {
          close = r.close;
          return setLoaded({ docId, pdf: r.doc });
        }
        if (r.kind === 'error') return setLoaded({ docId, pdf: null });
        reason = r.reason;
      }
    })();
    return () => {
      cancelled = true;
      void close?.();
    };
  }, [bytes, target.doc.id, getPassword, attempt]);

  useEffect(() => {
    if (!pdf || !canvas.current || !box.current) return;
    // The box has 8px of padding on each side; a page as wide as the box would spill past it.
    const width = Math.max(1, Math.min(box.current.clientWidth - 16, 900));
    void renderPage(pdf, page, canvas.current, width).then(setScale);
  }, [pdf, page]);

  useEffect(() => {
    if (!pdf || !showRowText || target.y === undefined) return;
    let cancelled = false;
    void rowText(pdf, target.page ?? 1, target.y).then((lines) => !cancelled && setText(lines));
    return () => {
      cancelled = true;
    };
  }, [pdf, showRowText, target.page, target.y]);

  const showHighlight = state === 'ready' && target.y !== undefined && (target.page ?? 1) === page;

  return (
    <section aria-label={t('review.pdf.title')} className="rounded-card border bg-card">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2 text-sm">
        <span className="truncate font-medium">{target.doc.fileName}</span>
        <div className="flex items-center gap-1">
          {pdf && (
            <>
              <Button
                size="sm"
                variant="ghost"
                aria-label={t('review.pdf.prev')}
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                <ChevronLeft className="size-4" aria-hidden />
              </Button>
              <span className="num whitespace-nowrap">{t('review.pdf.page', { page, pages: pdf.numPages })}</span>
              <Button
                size="sm"
                variant="ghost"
                aria-label={t('review.pdf.next')}
                disabled={page >= pdf.numPages}
                onClick={() => setPage((p) => p + 1)}
              >
                <ChevronRight className="size-4" aria-hidden />
              </Button>
            </>
          )}
          <Button size="sm" variant="ghost" aria-label={t('review.pdf.close')} onClick={onClose}>
            <X className="size-4" aria-hidden />
          </Button>
        </div>
      </div>
      <div ref={box} className={`relative overflow-auto bg-muted p-2 ${bodyClassName}`}>
        {state === 'loading' && <p className="p-4 text-sm text-muted-foreground">{t('review.pdf.loading')}</p>}
        {state === 'locked' && (
          <div className="flex flex-col items-start gap-3 p-4 text-sm">
            <p className="text-muted-foreground">{t('review.pdf.locked')}</p>
            <Button
              size="sm"
              onClick={() => {
                setLoaded(null);
                setAttempt((n) => n + 1);
              }}
            >
              <Lock className="size-4" aria-hidden /> {t('review.pdf.enterPassword')}
            </Button>
          </div>
        )}
        {state === 'failed' && (
          <p className="p-4 text-sm text-danger">
            {target.doc.bytes ? t('review.pdf.failed') : t('review.pdf.noBytes')}
          </p>
        )}
        <div className="relative mx-auto w-fit" data-money>
          <canvas ref={canvas} className="block bg-white shadow" data-testid="pdf-canvas" />
          {showHighlight && (
            <div
              aria-label={t('review.pdf.highlight')}
              data-testid="pdf-highlight"
              className="pointer-events-none absolute right-0 left-0 rounded border-2 border-accent bg-accent/20"
              style={{ top: (target.y! - ROW_HALF) * scale, height: ROW_HALF * 2 * scale }}
            />
          )}
        </div>
      </div>
      {showRowText && text && (
        <div className="border-t px-3 py-2">
          <p className="text-xs font-medium text-muted-foreground">{t('review.pdf.rowText')}</p>
          <pre className="mt-1 overflow-x-auto text-xs whitespace-pre-wrap" data-testid="pdf-row-text">
            {text.length ? text.join('\n') : '–'}
          </pre>
        </div>
      )}
    </section>
  );
}
