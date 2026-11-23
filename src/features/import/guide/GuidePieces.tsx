import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, Copy, ExternalLink, FileUp, X, ZoomIn } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { cn } from '@/lib/cn';

/** "**bold**" in the guide's strings, so each instruction can mark the button names to look for. */
export function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split('**').map((part, i) =>
        i % 2 === 1 ? (
          <strong key={i} className="font-semibold text-foreground">
            {part}
          </strong>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** "**bold**" markers removed, for places that take plain text (the zoom dialog's title). */
const plain = (text: string): string => text.replaceAll('**', '');

/**
 * A screenshot that opens full size on tap (they are small on a phone). The dialog is titled with the step it belongs
 * to and closes with the X, Esc or a tap outside (review: the old "close" link at the bottom was easy to miss).
 */
export function Shot({
  src,
  alt,
  title,
  className,
}: {
  src: string;
  alt: string;
  /** Shown as the dialog's title, e.g. "ขั้นที่ 7 · …"; the alt text otherwise. */
  title?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          'group relative block w-full overflow-hidden rounded-xl border bg-white shadow-sm transition hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          className,
        )}
        aria-label={`${t('guide.zoom')}: ${alt}`}
      >
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          className="mx-auto block h-auto max-h-80 w-auto max-w-full object-contain"
        />
        <span
          className="absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center rounded-full bg-black/45 text-white opacity-70 transition group-hover:opacity-100"
          aria-hidden
        >
          <ZoomIn className="size-3.5" />
        </span>
      </button>
      <Dialog open={open} onOpenChange={setOpen} title={title ?? alt} className="max-w-5xl p-3 pr-14 sm:p-4 sm:pr-14">
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="absolute top-2 right-2 flex size-10 items-center justify-center rounded-full hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          aria-label={t('guide.close')}
        >
          <X className="size-5" aria-hidden />
        </button>
        <img src={src} alt={alt} className="mx-auto max-h-[78dvh] w-auto max-w-full rounded-lg border bg-white" />
      </Dialog>
    </>
  );
}

/** A text to paste somewhere else, with a copy button. */
export function CopyText({ text }: { text: string }) {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setDone(false), 1500);
    } catch {
      // no clipboard (insecure context, permission): the text is selectable anyway
    }
  };
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-lg border bg-muted/60 py-1 pr-1 pl-3">
      <code className="truncate font-mono text-sm select-all">{text}</code>
      <button
        type="button"
        onClick={() => void copy()}
        className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-sm text-primary hover:bg-background"
        aria-live="polite"
      >
        {done ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        {done ? t('guide.copied') : t('guide.copy')}
      </button>
    </span>
  );
}

/** One line of caution under a step, where people usually slip. */
export function Warn({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-sm text-foreground/80">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

interface StepProps {
  n: number;
  /** The action itself, one line ("**bold**" marks what to click). */
  action: string;
  /** Left out where there is no screenshot yet (Outlook guide). */
  shot?: { src: string; alt: string; small?: boolean };
  /** Lines between the action and its screenshot (a caution, a button). */
  children?: ReactNode;
  /** A sub-step, after the screenshot it follows from. */
  sub?: ReactNode;
}

/**
 * One step, stacked: the action, its one-line extras, the screenshot, then any sub-step (user feedback: the phone
 * layout on every screen; side by side left the text column mostly empty beside tall screenshots).
 */
export function GuideStep({ n, action, shot, children, sub }: StepProps) {
  const { t } = useTranslation();
  const stepN = t('guide.stepN', { n });
  return (
    <li id={`step-${n}`} className="scroll-mt-28 py-4 first:pt-0 last:pb-0" data-testid={`guide-step-${n}`}>
      <div className="flex gap-3">
        <span
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground"
          aria-hidden
        >
          {n}
        </span>
        <div className="min-w-0 flex-1 space-y-2.5 pt-0.5">
          <h3 className="leading-relaxed font-normal">
            <span className="sr-only">{stepN}: </span>
            <Rich text={action} />
          </h3>
          {children}
          {shot && (
            <Shot
              src={shot.src}
              alt={shot.alt}
              title={`${stepN} · ${plain(action)}`}
              className={shot.small ? 'w-fit max-w-full' : undefined}
            />
          )}
          {sub}
        </div>
      </div>
    </li>
  );
}

/**
 * A smaller box inside a step for what happens in between (user feedback: the new label is part of step 3): its own
 * number, one line and a small screenshot, so it reads as a detail of the step, not a step of its own.
 */
export function SubStep({ n, action, shot }: { n: string; action: string; shot: { src: string; alt: string } }) {
  const { t } = useTranslation();
  return (
    <div
      className="flex items-center gap-3 rounded-lg border border-dashed bg-muted/40 p-2.5"
      data-testid={`guide-substep-${n}`}
    >
      <div className="min-w-0 flex-1 space-y-1">
        <span className="inline-block rounded-full bg-primary/10 px-2 text-xs font-semibold text-primary">{n}</span>
        <p className="text-sm leading-relaxed">
          <Rich text={action} />
        </p>
      </div>
      <Shot
        src={shot.src}
        alt={shot.alt}
        title={`${t('guide.stepN', { n })} · ${plain(action)}`}
        className="w-32 shrink-0 sm:w-40"
      />
    </div>
  );
}

/** A part of the guide (1 label · 2 export · 3 import): a small heading and one card holding its steps. */
export function GuidePart({
  n,
  title,
  note,
  children,
}: {
  n: number;
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section id={`part-${n}`} className="scroll-mt-28 space-y-2" aria-labelledby={`part-${n}-title`}>
      <h2 id={`part-${n}-title`} className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-primary">
        <span>
          {n}. {title}
        </span>
        {note && <span className="font-normal text-muted-foreground">· {note}</span>}
      </h2>
      <ol className="divide-y rounded-card border bg-card px-4 py-4 shadow-sm sm:px-5">{children}</ol>
    </section>
  );
}

const BUTTON =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

/** A button-styled link that opens another site in a new tab. */
export function ExternalButton({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`${BUTTON} bg-muted text-foreground hover:bg-border`}
    >
      {children} <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}

/** The last step's closing lines: the password note and the way back to the Import page (shared by both guides). */
export function GoImport() {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        <Rich text={t('guide.gmail.s11.password')} />
      </p>
      <Link
        to="/import"
        className={`${BUTTON} bg-primary text-primary-foreground shadow-sm hover:opacity-90`}
        data-testid="guide-go-import"
      >
        <FileUp className="size-4" aria-hidden /> {t('guide.gmail.s11.go')}
      </Link>
    </div>
  );
}
