import { useCallback, useEffect, useRef, useState, type DragEvent, useEffectEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { FolderOpen, Upload } from 'lucide-react';
import { getDb } from '@/db/dexie';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import type { FileState, PasswordRequest } from '@/import/coordinator';
import type { EmailStats } from '@/workers/emailProtocol';
import { runImport, type ImportReport, type QueueEntry } from './importService';
import { takePendingFiles } from './pendingFiles';
import { PasswordDialog } from './PasswordDialog';
import { FileQueue } from './FileQueue';

type Phase = 'idle' | 'running' | 'done' | 'error';
type MailProgress = { bytesRead: number; totalBytes: number } & EmailStats;

/** File states change thousands of times per batch; React only sees them a few times per second. */
function useThrottledStates(): [Map<string, FileState>, (key: string, s: FileState) => void, () => void, () => void] {
  const ref = useRef(new Map<string, FileState>());
  const [snapshot, setSnapshot] = useState(new Map<string, FileState>());
  const dirty = useRef(false);
  useEffect(() => {
    const id = setInterval(() => {
      if (!dirty.current) return;
      dirty.current = false;
      setSnapshot(new Map(ref.current));
    }, 250);
    return () => clearInterval(id);
  }, []);
  const set = useCallback((key: string, s: FileState) => {
    ref.current.set(key, s);
    dirty.current = true;
  }, []);
  const reset = useCallback(() => {
    ref.current = new Map();
    setSnapshot(new Map());
  }, []);
  const flush = useCallback(() => {
    dirty.current = false;
    setSnapshot(new Map(ref.current));
  }, []);
  return [snapshot, set, reset, flush];
}

export function ImportPage() {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<Phase>('idle');
  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const [states, setFileState, resetStates, flushStates] = useThrottledStates();
  const [mail, setMail] = useState<MailProgress | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [request, setRequest] = useState<PasswordRequest | null>(null);
  const [dragging, setDragging] = useState(false);
  const answerRef = useRef<((pw: string | null) => void) | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const askPassword = useCallback(
    (req: PasswordRequest) =>
      new Promise<string | null>((resolve) => {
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

  const running = useRef(false); // state is stale between two quick drops; a ref is not
  const start = async (files: File[]) => {
    if (files.length === 0 || running.current) return;
    running.current = true;
    resetStates();
    setQueue([]);
    setMail(null);
    setReport(null);
    setPhase('running');
    try {
      const r = await runImport(getDb(), files, {
        onQueue: setQueue,
        onState: setFileState,
        onMailProgress: setMail,
        askPassword,
      });
      flushStates();
      setReport(r);
      if (r.mail) setMail({ ...r.mail, bytesRead: 1, totalBytes: 1 });
      setPhase('done');
    } catch (e) {
      flushStates();
      console.error('import failed', e instanceof Error ? e.name : 'unknown');
      setPhase('error');
    } finally {
      running.current = false;
    }
  };

  // Reset the input so choosing the same files again still fires a change event.
  const pick = (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])];
    input.value = '';
    void start(files);
  };

  // Files dropped on the Dashboard's empty state start importing as soon as this page opens.
  const startPending = useEffectEvent(() => {
    const files = takePendingFiles();
    if (files.length) void start(files);
  });
  useEffect(() => {
    // A task, not the effect body: the import sets state as it runs. StrictMode's second mount re-schedules it.
    const id = setTimeout(startPending);
    return () => clearTimeout(id);
  }, []);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void start([...e.dataTransfer.files]);
  };

  const finished = [...states.values()].filter((s) => !['queued', 'reading', 'parsing'].includes(s)).length;
  const pct = queue.length
    ? (finished / queue.length) * 100
    : mail
      ? (mail.bytesRead / Math.max(1, mail.totalBytes)) * 100
      : 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{t('import.title')}</h1>
        <p className="mt-1 text-muted-foreground">{t('import.intro')}</p>
      </div>

      <div
        role="region"
        aria-label={t('import.drop')}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center justify-center gap-3 rounded-card border-2 border-dashed p-10 text-center transition ${
          dragging ? 'border-primary bg-primary/5' : 'border-border'
        }`}
      >
        <Upload className="size-10 text-primary" aria-hidden />
        <p className="font-medium">{t('import.drop')}</p>
        <p className="text-sm text-muted-foreground">{t('import.or')}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => fileInput.current?.click()} disabled={phase === 'running'}>
            {t('import.pick')}
          </Button>
          <Button variant="secondary" onClick={() => folderInput.current?.click()} disabled={phase === 'running'}>
            <FolderOpen className="size-4" aria-hidden /> {t('import.pickFolder')}
          </Button>
        </div>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept=".pdf,.mbox,.eml,application/pdf"
          className="hidden"
          tabIndex={-1}
          data-testid="file-input"
          onChange={(e) => pick(e.currentTarget)}
        />
        <input
          ref={folderInput}
          type="file"
          multiple
          className="hidden"
          tabIndex={-1}
          // @ts-expect-error non-standard but supported by every engine we target (spec §10.2)
          webkitdirectory=""
          onChange={(e) => pick(e.currentTarget)}
        />
        <p className="text-xs text-muted-foreground">{t('import.notUploaded')}</p>
      </div>

      {phase !== 'idle' && (
        <Card aria-live="polite">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span>{phase === 'running' ? t('import.busy') : t('import.progress')}</span>
            <span className="num">
              {finished} / {queue.length}
            </span>
          </div>
          <Progress value={phase === 'done' ? 100 : pct} label={t('import.progress')} />
          {mail && (
            <p className="mt-2 text-sm text-muted-foreground" data-testid="mail-stats">
              {t('import.mailStats', { emails: mail.emails, pdfs: mail.pdfs, cancellations: mail.cancellations })}
            </p>
          )}
          <FileQueue entries={queue} states={states} />
        </Card>
      )}

      {phase === 'error' && (
        <Card role="alert" className="border-danger/40">
          <CardTitle>{t('import.failed')}</CardTitle>
          <Button className="mt-3" variant="secondary" onClick={() => setPhase('idle')}>
            {t('import.again')}
          </Button>
        </Card>
      )}

      {phase === 'done' && report && (
        <Card data-testid="import-summary">
          <CardTitle>{t('import.summaryTitle')}</CardTitle>
          <p className="mt-2">
            {t('import.summary', {
              files: report.summary.ok + report.summary.warn + report.summary.error + report.summary.unsupported,
              rows: report.rows,
              dup: report.summary.duplicate,
              review: report.needsReview,
            })}
          </p>
          {report.rejected > 0 && (
            <p className="mt-1 text-sm text-muted-foreground">{t('import.rejected', { count: report.rejected })}</p>
          )}
          {report.toDecide > 0 && (
            <p
              role="status"
              className="mt-3 rounded-lg bg-danger/10 p-3 text-sm font-medium"
              data-testid="decide-banner"
            >
              ⛔ {t('review.banner', { count: report.toDecide })}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {(report.needsReview > 0 || report.toDecide > 0) && (
              <Link
                to="/review"
                className="inline-flex h-11 items-center rounded-xl bg-primary px-4 font-medium text-primary-foreground"
              >
                {t('import.toReview')}
              </Link>
            )}
            <Link to="/transactions" className="inline-flex h-11 items-center rounded-xl bg-muted px-4 font-medium">
              {t('import.toTransactions')}
            </Link>
            <Button variant="ghost" onClick={() => setPhase('idle')}>
              {t('import.again')}
            </Button>
          </div>
        </Card>
      )}

      <PasswordDialog request={request} onAnswer={answer} />
    </div>
  );
}
