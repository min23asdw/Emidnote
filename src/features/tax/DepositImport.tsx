import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, FileUp } from 'lucide-react';
import { getDb } from '@/db/dexie';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { runImport } from '@/features/import/importService';
import { useImportBusy } from '@/features/import/importBusy';
import { PasswordDialog } from '@/features/import/PasswordDialog';
import type { PasswordRequest } from '@/import/coordinator';
import { Note } from './ui';

type Result = { statements: number; others: number; failed: number; duplicate: number };

const countStatements = () => getDb().documents.where('docType').equals('DEPOSIT_STATEMENT').count();

/**
 * M9 (user feedback): import Dime! Save / FCD statements right in step 2, with how to get them, instead of sending
 * the user to the Import page. The same import pipeline (password once, dedupe, the nav locked while it runs, a clean
 * stop if the page is left). Any other PDF dropped here is imported as usual and reported as such.
 */
export function DepositImport({ hasStatements }: { hasStatements: boolean }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [request, setRequest] = useState<PasswordRequest | null>(null);
  const answerRef = useRef<((pw: string | null) => void) | null>(null);
  const controller = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState(false);
  const [dragging, setDragging] = useState(false);
  // Once statements are in, the how-to folds to one line (user feedback: step 2 was long); the same element either
  // way, so a running import keeps its progress and result when the first statement lands.
  const [open, setOpen] = useState(!hasStatements);
  const busy = useImportBusy((s) => s.busy);
  const setBusy = useImportBusy((s) => s.setBusy);

  const askPassword = useCallback(
    (req: PasswordRequest) =>
      controller.current?.signal.aborted
        ? Promise.resolve(null)
        : new Promise<string | null>((resolve) => {
            answerRef.current = resolve;
            setRequest(req);
          }),
    [],
  );
  const answer = (pw: string | null) => {
    setRequest(null);
    answerRef.current?.(pw);
    answerRef.current = null;
  };
  // Leaving the page stops the batch and skips any open prompt (as on the Import page).
  useEffect(
    () => () => {
      controller.current?.abort();
      answerRef.current?.(null);
      answerRef.current = null;
    },
    [],
  );

  const start = async (files: File[]) => {
    const pdfs = files.filter((f) => /\.pdf$/i.test(f.name));
    if (pdfs.length === 0 || useImportBusy.getState().busy) return;
    controller.current = new AbortController();
    setBusy(true);
    setResult(null);
    setError(false);
    setProgress({ done: 0, total: pdfs.length });
    const finished = new Set<string>();
    try {
      const before = await countStatements();
      const r = await runImport(getDb(), pdfs, {
        onQueue: (q) => setProgress({ done: 0, total: q.length }),
        onState: (key, state) => {
          if (state === 'queued' || state === 'reading' || state === 'parsing') return;
          finished.add(key);
          setProgress((p) => (p ? { ...p, done: finished.size } : p));
        },
        onMailProgress: () => undefined,
        askPassword,
        signal: controller.current.signal,
      });
      const statements = (await countStatements()) - before;
      const s = r.summary;
      setResult({
        statements,
        others: Math.max(0, s.ok + s.warn + s.error + s.unsupported - statements),
        failed: s.failed + s.skipped,
        duplicate: s.duplicate,
      });
    } catch {
      setError(true);
    } finally {
      setProgress(null);
      setBusy(false);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void start([...e.dataTransfer.files]);
  };

  return (
    <details
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="group/imp rounded-lg border bg-background"
      data-testid="deposit-import"
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 font-medium [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 transition-transform group-open/imp:rotate-90" aria-hidden />
        {t(hasStatements ? 'tax.deposit.importMore' : 'tax.deposit.importTitle')}
      </summary>
      <div className="space-y-3 border-t p-3">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>{t('tax.deposit.how1')}</li>
          <li>{t('tax.deposit.how2')}</li>
          <li>{t('tax.deposit.how3')}</li>
        </ol>
        <div
          className={cn(
            'flex flex-col items-center gap-2 rounded-lg border-2 border-dashed p-4 text-center text-sm',
            dragging && 'border-primary bg-primary/5',
          )}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <FileUp className="size-6 text-muted-foreground" aria-hidden />
          <span className="text-muted-foreground">{t('tax.deposit.drop')}</span>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => input.current?.click()}
            data-testid="deposit-pick"
          >
            {t('tax.deposit.pick')}
          </Button>
          <input
            ref={input}
            type="file"
            multiple
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              void start(files);
            }}
            data-testid="deposit-file-input"
          />
        </div>
        <div role="status" aria-live="polite">
          {progress && (
            <p className="text-sm text-muted-foreground">
              {t('tax.deposit.reading', { done: progress.done, total: progress.total })}
            </p>
          )}
          {result && (
            <Note tone={result.statements > 0 ? 'info' : 'warn'} testId="deposit-import-result">
              {result.statements > 0
                ? t('tax.deposit.imported', { count: result.statements })
                : t('tax.deposit.noneRead')}
              {result.others > 0 && ` ${t('tax.deposit.others', { count: result.others })}`}
              {result.duplicate > 0 && ` ${t('tax.deposit.duplicate', { count: result.duplicate })}`}
              {result.failed > 0 && ` ${t('tax.deposit.failed', { count: result.failed })}`}
            </Note>
          )}
          {error && <Note tone="danger">{t('tax.deposit.error')}</Note>}
        </div>
      </div>
      <PasswordDialog request={request} onAnswer={answer} />
    </details>
  );
}
