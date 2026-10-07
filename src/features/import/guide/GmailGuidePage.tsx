import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Clock, ExternalLink, FileUp, Lock } from 'lucide-react';
import { CopyText, GuidePart, GuideStep, Rich, SubStep, Warn } from './GuidePieces';
import s1 from './img/step_1.webp';
import s2 from './img/step_2.webp';
import s3 from './img/step_3.webp';
import s4 from './img/step_4.webp';
import s5 from './img/step_5.webp';
import s6 from './img/step_6.webp';
import s7 from './img/step_7.webp';
import s8 from './img/step_8.webp';
import s9 from './img/step_9.webp';
import s10 from './img/step_10.webp';
import s11 from './img/step_11.webp';

const DIME_SENDER = 'no-reply@dime.co.th';
const button =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

interface Step {
  /** The step's strings: guide.gmail.<key>. Display numbers follow the order below. */
  key: string;
  part: 1 | 2 | 3;
  img: string;
  /** Screenshots smaller than the column show at their own size. */
  small?: true;
  /** One caution line, where people slip. */
  warn?: true;
}

/**
 * The owner's screenshots (docs/Guide_pic, as in step.md): step_3 is the filter's options and step_4 the new-label
 * dialog opened from it, so the label is a sub-step of step 3 (user feedback), not a step of its own.
 */
const STEPS: Step[] = [
  { key: 's1', part: 1, img: s1 },
  { key: 's2', part: 1, img: s2 },
  { key: 's3', part: 1, img: s3, warn: true },
  { key: 's5', part: 2, img: s5 },
  { key: 's6', part: 2, img: s6 },
  { key: 's7', part: 2, img: s7, warn: true },
  { key: 's8', part: 2, img: s8 },
  { key: 's9', part: 2, img: s9 },
  { key: 's10', part: 3, img: s10 },
  { key: 's11', part: 3, img: s11, small: true },
];

/** What tends to go wrong, folded at the foot of the page (review). */
const HELP = ['noLabel', 'account', 'noMail', 'relogin', 'expired', 'noMbox', 'zip'] as const;

/**
 * "Import from Gmail" (user feedback: less text, "ลายตา"): one line per step beside its screenshot, the parts as small
 * headings, and everything else (troubleshooting) folded.
 */
export function GmailGuidePage() {
  const { t } = useTranslation();
  const g = (k: string) => t(`guide.gmail.${k}`);

  // What a step needs besides its action line.
  const extra: Record<string, ReactNode> = {
    s1: (
      <div className="flex flex-wrap items-center gap-2">
        <CopyText text={DIME_SENDER} />
        <a
          href="https://mail.google.com"
          target="_blank"
          rel="noopener noreferrer"
          className={`${button} bg-muted text-foreground hover:bg-border`}
        >
          {g('s1.open')} <ExternalLink className="size-3.5" aria-hidden />
        </a>
      </div>
    ),
    s5: (
      <a
        href="https://takeout.google.com"
        target="_blank"
        rel="noopener noreferrer"
        className={`${button} bg-muted text-foreground hover:bg-border`}
      >
        {g('s5.open')} <ExternalLink className="size-3.5" aria-hidden />
      </a>
    ),
    s11: (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">{g('s11.done')}</p>
        <p className="text-sm text-muted-foreground">
          <Rich text={g('s11.password')} />
        </p>
        <Link
          to="/import"
          className={`${button} bg-primary text-primary-foreground shadow-sm hover:opacity-90`}
          data-testid="guide-go-import"
        >
          <FileUp className="size-4" aria-hidden /> {g('s11.go')}
        </Link>
      </div>
    ),
  };

  const part = (n: 1 | 2 | 3, note?: string) => (
    <GuidePart n={n} title={g(`part${n}.title`)} note={note}>
      {STEPS.map((s, i) => ({ ...s, n: i + 1 }))
        .filter((s) => s.part === n)
        .map((s) => (
          <GuideStep
            key={s.key}
            n={s.n}
            action={g(`${s.key}.action`)}
            shot={{ src: s.img, alt: g(`${s.key}.alt`), ...(s.small ? { small: true } : {}) }}
            sub={
              s.key === 's3' ? (
                <SubStep n="3.1" action={g('s3.sub')} shot={{ src: s4, alt: g('s3.subAlt') }} />
              ) : undefined
            }
          >
            {s.warn && <Warn>{g(`${s.key}.warn`)}</Warn>}
            {extra[s.key]}
          </GuideStep>
        ))}
    </GuidePart>
  );

  const chips = [
    { icon: Clock, label: g('chips.time') },
    { icon: Lock, label: g('chips.private') },
  ];

  return (
    <article className="mx-auto max-w-2xl space-y-6" data-testid="gmail-guide">
      <header className="space-y-2">
        <Link
          to="/import"
          className="inline-flex min-h-9 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden /> {t('guide.back')}
        </Link>
        <h1 className="text-2xl font-semibold">{g('title')}</h1>
        <p className="text-muted-foreground">{g('lead')}</p>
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

      {part(1, g('part1.note'))}
      {part(2)}
      {part(3)}

      <footer className="space-y-2 text-sm text-muted-foreground">
        <p>{g('next')}</p>
        <details className="group">
          <summary className="cursor-pointer font-medium text-foreground">{g('help.title')}</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {HELP.map((k) => (
              <li key={k}>{g(`help.${k}`)}</li>
            ))}
          </ul>
        </details>
      </footer>
    </article>
  );
}
