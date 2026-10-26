import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Clock, ExternalLink, FileUp, FlaskConical, Lock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { CopyText, GuidePart, GuideStep, Rich, Warn } from './GuidePieces';
import demo from './img/outlook-guide.mp4';
import poster from './img/outlook-poster.webp';

const DIME_SEARCH = 'from:no-reply@dime.co.th hasattachments:yes';
const button =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

interface Step {
  /** The step's strings: guide.outlook.<key>. Display numbers follow the order below. */
  key: string;
  part: 1 | 2 | 3;
  /** One caution line, where people slip. */
  warn?: true;
}

/** The steps follow the owner's screen recording. */
const STEPS: Step[] = [
  { key: 's1', part: 1 },
  { key: 's2', part: 1 },
  { key: 's3', part: 2 },
  { key: 's4', part: 2, warn: true },
  { key: 's5', part: 2 },
  { key: 's6', part: 3 },
];

const HELP = ['forward', 'size', 'noPdf', 'desktop'] as const;

/** Plays by itself, muted and looping, unless the user asked for less motion. */
const reducedMotion = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * "Import from Outlook" (experimental): Outlook has no Takeout, but a new mail with Dime's e-mails dragged into it
 * downloads as one .eml that carries them all, and the Import page reads the e-mails inside (readEmlFile). Laid out
 * like the Gmail guide; the demo video sits on top on a phone and beside the steps on a computer (user feedback).
 */
export function OutlookGuidePage() {
  const { t } = useTranslation();
  const o = (k: string) => t(`guide.outlook.${k}`);
  const autoPlay = !reducedMotion();

  const extra: Record<string, ReactNode> = {
    s1: (
      <div className="flex flex-wrap items-center gap-2">
        <CopyText text={DIME_SEARCH} />
        <a
          href="https://outlook.live.com/mail/"
          target="_blank"
          rel="noopener noreferrer"
          className={`${button} bg-muted text-foreground hover:bg-border`}
        >
          {o('s1.open')} <ExternalLink className="size-3.5" aria-hidden />
        </a>
      </div>
    ),
    s6: (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">
          <Rich text={t('guide.gmail.s11.password')} />
        </p>
        <Link
          to="/import"
          className={`${button} bg-primary text-primary-foreground shadow-sm hover:opacity-90`}
          data-testid="guide-go-import"
        >
          <FileUp className="size-4" aria-hidden /> {t('guide.gmail.s11.go')}
        </Link>
      </div>
    ),
  };

  const part = (n: 1 | 2 | 3) => (
    <GuidePart n={n} title={o(`part${n}.title`)}>
      {STEPS.map((s, i) => ({ ...s, n: i + 1 }))
        .filter((s) => s.part === n)
        .map((s) => (
          <GuideStep key={s.key} n={s.n} action={o(`${s.key}.action`)}>
            {s.warn && <Warn>{o(`${s.key}.warn`)}</Warn>}
            {extra[s.key]}
          </GuideStep>
        ))}
    </GuidePart>
  );

  const chips = [
    { icon: Clock, label: o('chips.time') },
    { icon: Lock, label: t('guide.gmail.chips.private') },
  ];

  return (
    <article className="mx-auto max-w-2xl space-y-6 lg:max-w-none" data-testid="outlook-guide">
      <header className="space-y-2">
        <Link
          to="/import"
          className="inline-flex min-h-9 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden /> {t('guide.back')}
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold">{o('title')}</h1>
          <Badge tone="info">{o('badge')}</Badge>
        </div>
        <p className="text-muted-foreground">{o('lead')}</p>
        <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <FlaskConical className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
          <span>{o('experiment')}</span>
        </p>
        <ul className="flex flex-wrap gap-2 pt-1">
          {chips.map(({ icon: Icon, label }) => (
            <li
              key={label}
              className="flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground"
            >
              <Icon className="size-3.5" aria-hidden /> {label}
            </li>
          ))}
        </ul>
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(22rem,2fr)_minmax(0,3fr)] lg:items-start">
        {/* First in the markup, so it is on top on a phone; the right column on a computer. */}
        <figure className="lg:sticky lg:top-24 lg:order-2" data-testid="outlook-video">
          <video
            src={demo}
            poster={poster}
            controls
            muted
            loop
            playsInline
            autoPlay={autoPlay}
            preload="metadata"
            className="aspect-[944/540] w-full rounded-xl border bg-muted shadow-sm"
            aria-label={o('video.alt')}
          />
        </figure>

        <div className="space-y-6 lg:order-1">
          {part(1)}
          {part(2)}
          {part(3)}

          <footer className="space-y-2 text-sm text-muted-foreground">
            <details className="group">
              <summary className="cursor-pointer font-medium text-foreground">{o('help.title')}</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {HELP.map((k) => (
                  <li key={k}>{o(`help.${k}`)}</li>
                ))}
              </ul>
            </details>
            <p>
              {o('gmailToo')}{' '}
              <Link to="/import/gmail" className="text-primary underline">
                {o('toGmail')}
              </Link>
            </p>
          </footer>
        </div>
      </div>
    </article>
  );
}
