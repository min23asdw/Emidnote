import { useCallback, useEffect, useRef, useState, type DragEvent, useEffectEvent } from 'react';
import { useBlocker } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { FolderOpen, Upload } from 'lucide-react';
import { getDb } from '@/db/dexie';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import type { FileState } from '@/import/coordinator';
import type { EmailStats } from '@/workers/emailProtocol';
import { runImport, type ImportReport, type QueueEntry } from './importService';
import { useImportBusy } from './importBusy';
import { takePendingFiles } from './pendingFiles';
import { ImportDone } from './ImportDone';
import { PasswordDialog } from './PasswordDialog';
import { usePasswordPrompt } from '@/features/review/usePasswordPrompt';
import { FileQueue } from './FileQueue';
import { ImportProgress } from './ImportProgress';
import { ImportFailed, ImportStopped } from './ImportOutcome';
import { classifyImportError, type ImportFailure } from './importErrors';
import { FromMail } from './guide/FromMail';

type Phase = 'idle' | 'running' | 'done' | 'error' | 'stopped';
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
  const [dragging, setDragging] = useState(false);
  const [failure, setFailure] = useState<ImportFailure>('generic');
  const [stopping, setStopping] = useState(false);
  const [busyDrop, setBusyDrop] = useState(false);
  const pickButton = useRef<HTMLButtonElement>(null);
  const wasActive = useRef(false);
  const controller = useRef<AbortController | null>(null);
  // After the user left (import stopped) there is no dialog to answer: skip at once, or the batch would wait
  // forever for a second file's prompt (found by the import-lock e2e test).
  const {
    request,
    answer,
    ask: askPassword,
  } = usePasswordPrompt({
    isStopped: () => controller.current?.signal.aborted ?? false,
  });
  const fileInput = useRef<HTMLInputElement>(null);
  const touch = useMediaQuery('(pointer: coarse)');
  const folderInput = useRef<HTMLInputElement>(null);

  const running = useRef(false); // state is stale between two quick drops; a ref is not
  const busy = useImportBusy((s) => s.busy);
  const setBusy = useImportBusy((s) => s.setBusy);
  const start = async (files: File[]) => {
    // A previous import may still be finishing in the background after the user left and came back.
    if (files.length === 0) return;
    if (running.current || useImportBusy.getState().busy) {
      setBusyDrop(true);
      return;
    }
    running.current = true;
    setBusyDrop(false);
    setStopping(false);
    controller.current = new AbortController();
    setBusy(true);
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
        signal: controller.current.signal,
      });
      flushStates();
      // Stopping is not a failure: runImport simply returns what was saved before the abort.
      if (controller.current.signal.aborted) {
        setPhase('stopped');
        return;
      }
      setReport(r);
      if (r.mail) setMail({ ...r.mail, bytesRead: 1, totalBytes: 1 });
      setPhase('done');
    } catch (e) {
      flushStates();
      setFailure(classifyImportError(e));
      setPhase('error');
    } finally {
      running.current = false;
      setBusy(false);
      setBusyDrop(false);
    }
  };

  const stop = () => {
    setStopping(true);
    controller.current?.abort();
    answer(null); // an open password question has nobody left to wait for it
  };
  const backToIdle = () => setPhase('idle');

  // Back at the start (after "import more", retry or stop) the keyboard lands on the main action.
  useEffect(() => {
    if (phase === 'idle' && wasActive.current) pickButton.current?.focus();
    wasActive.current = phase !== 'idle';
  }, [phase]);

  // Leaving while importing (after confirming): stop the batch; the prompt hook skips any open password prompt, so
  // nothing waits for a dialog that is gone. Files already saved stay; importing again later skips them.
  useEffect(() => () => controller.current?.abort(), []);

  // Browser Back / any in-app navigation while importing asks first; closing or reloading the tab gets the browser's
  // own confirmation.
  const blocker = useBlocker(busy);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (window.confirm(t('import.leaveConfirm'))) blocker.proceed();
    else blocker.reset();
  }, [blocker, t]);
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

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
      ? Math.min(100, (mail.bytesRead / Math.max(1, mail.totalBytes)) * 100)
      : 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{t('import.title')}</h1>
        <p className="mt-1 text-muted-foreground">{t('import.intro')}</p>
      </div>

      {phase === 'idle' && <FromMail />}
      {phase !== 'done' && <WhatToImport />}

      {phase === 'done' && report && <ImportDone report={report} onAgain={backToIdle} />}

      <div
        hidden={phase === 'done'}
        role="region"
        data-tour="import-drop"
        aria-label={t('import.drop')}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center justify-center gap-3 rounded-card border-2 border-dashed p-6 text-center transition sm:p-10 ${
          dragging ? 'border-primary bg-primary/5' : 'border-border'
        }`}
      >
        <Upload className="size-10 text-primary" aria-hidden />
        {/* Phones cannot drag files in: say what can be picked instead of "drop here … or". */}
        <p className="font-medium text-balance">{touch ? t('import.dropTouch') : t('import.drop')}</p>
        {!touch && <p className="text-sm text-muted-foreground">{t('import.or')}</p>}
        <div className="flex flex-wrap justify-center gap-2">
          <Button
            ref={pickButton}
            className="min-h-11"
            onClick={() => fileInput.current?.click()}
            disabled={phase === 'running'}
          >
            {t('import.pick')}
          </Button>
          {!touch && (
            <Button
              variant="secondary"
              className="min-h-11"
              onClick={() => folderInput.current?.click()}
              disabled={phase === 'running'}
            >
              <FolderOpen className="size-4" aria-hidden /> {t('import.pickFolder')}
            </Button>
          )}
        </div>
        {busyDrop && (
          <p role="status" className="text-sm font-medium text-primary" data-testid="busy-drop">
            {t('import.busyDrop')}
          </p>
        )}
        <input
          ref={fileInput}
          type="file"
          multiple
          // Mobile pickers map extensions to MIME types and grey out .mbox (no registered type); unsupported files
          // are skipped after picking anyway, so phones get no filter.
          accept={touch ? undefined : '.pdf,.mbox,.eml,application/pdf'}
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

      {phase === 'done' && report && (report.mailPartial || (mail && (mail.unreadable > 0 || mail.oversized > 0))) && (
        <Card role="status" className="border-warn/40" data-testid="mail-warning">
          {report.mailPartial && <p className="text-sm">{t('import.mailPartial')}</p>}
          {mail && (mail.unreadable > 0 || mail.oversized > 0) && (
            <p className="text-sm">
              {t('import.mailSkipped', { unreadable: mail.unreadable, oversized: mail.oversized })}
            </p>
          )}
        </Card>
      )}

      {phase === 'done' && (
        <details className="rounded-card border bg-card p-4" data-testid="import-details">
          <summary className="cursor-pointer text-sm font-medium">
            {t('import.details', { count: queue.length })}
          </summary>
          {mail && (
            <p className="mt-2 text-sm text-muted-foreground" data-testid="mail-stats">
              {t('import.mailStats', { emails: mail.emails, pdfs: mail.pdfs, cancellations: mail.cancellations })}
            </p>
          )}
          <FileQueue entries={queue} states={states} />
        </details>
      )}

      <div aria-live="polite" data-testid="import-progress">
        {(phase === 'running' || phase === 'error') && (
          <ImportProgress
            running={phase === 'running'}
            stopping={stopping}
            finished={finished}
            total={queue.length}
            pct={pct}
            onStop={stop}
          >
            {mail && (
              <p className="mt-2 text-sm text-muted-foreground" data-testid="mail-stats">
                {t('import.mailStats', { emails: mail.emails, pdfs: mail.pdfs, cancellations: mail.cancellations })}
              </p>
            )}
            <FileQueue entries={queue} states={states} />
          </ImportProgress>
        )}
      </div>

      {phase === 'error' && <ImportFailed reason={failure} onRetry={backToIdle} />}
      {phase === 'stopped' && <ImportStopped onAgain={backToIdle} />}

      <PasswordDialog request={request} onAnswer={answer} onClose={stop} />
    </div>
  );
}

/**
 * M9 (user feedback): what to bring, in order of need. Notes are required; monthly statements come in the same
 * e-mails; KKP deposit statements are optional and have to be requested in the Dime app.
 */
function WhatToImport() {
  const { t } = useTranslation();
  const rows = [
    { key: 'notes', tone: 'positive' as const },
    { key: 'monthly', tone: 'info' as const },
    { key: 'kkp', tone: 'neutral' as const },
  ];
  return (
    <details className="rounded-card border bg-card p-4 text-sm" data-testid="what-to-import">
      <summary className="cursor-pointer font-medium">{t('import.guide.title')}</summary>
      <ul className="mt-3 space-y-2">
        {rows.map((r) => (
          <li key={r.key} className="flex flex-wrap items-start gap-2">
            <Badge tone={r.tone}>{t(`import.guide.${r.key}.level`)}</Badge>
            <span className="min-w-0 flex-1">
              <span className="font-medium">{t(`import.guide.${r.key}.name`)}</span>
              <span className="block text-muted-foreground">{t(`import.guide.${r.key}.why`)}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-muted-foreground">{t('import.guide.home')}</p>
    </details>
  );
}
