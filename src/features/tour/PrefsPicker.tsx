import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import { usePrefs, type Theme } from '@/app/prefs';
import type { Locale } from '@/i18n';

/** Each language named in itself, so it reads right whichever one is on now. */
const LANGS: readonly { value: Locale; label: string }[] = [
  { value: 'th', label: 'ไทย' },
  { value: 'en', label: 'English' },
];

const THEMES: readonly Theme[] = ['light', 'dark', 'system'];

/** The colours of a little app window in each mode: fixed, so each tile shows its own mode whatever is on now. */
const WINDOW = {
  light: { bg: '#f5f5f7', bar: '#ffffff', line: '#d2d2d7', card: '#ffffff' },
  dark: { bg: '#1c1c1e', bar: '#2c2c2e', line: '#48484a', card: '#2c2c2e' },
} as const;

interface MiniWindowProps {
  mode: keyof typeof WINDOW;
}

/** A tiny app window: title bar, a sidebar and two cards, with one accent bar. */
function MiniWindow({ mode }: MiniWindowProps) {
  const c = WINDOW[mode];
  return (
    <div className="absolute inset-0 flex flex-col" style={{ background: c.bg }}>
      <div className="flex h-[18%] items-center gap-[3px] px-[7%]" style={{ background: c.bar }}>
        {['#ff5f57', '#febc2e', '#28c840'].map((d) => (
          <span key={d} className="size-[5px] rounded-full" style={{ background: d }} />
        ))}
      </div>
      <div className="flex flex-1 gap-[6%] p-[7%]">
        <div className="flex w-[24%] flex-col gap-[5px]">
          {[0, 1, 2].map((i) => (
            <span key={i} className="h-[4px] rounded-full" style={{ background: c.line }} />
          ))}
        </div>
        <div className="flex flex-1 flex-col gap-[8%]">
          <div className="flex-1 rounded-[4px] p-[8%]" style={{ background: c.card }}>
            <span className="block h-[4px] w-2/3 rounded-full bg-primary" />
          </div>
          <div className="flex-1 rounded-[4px]" style={{ background: c.card }} />
        </div>
      </div>
    </div>
  );
}

interface ThemeTileProps {
  theme: Theme;
  on: boolean;
  label: string;
  onPick: () => void;
}

function ThemeTile({ theme, on, label, onPick }: ThemeTileProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onPick}
      data-testid={`tour-theme-${theme}`}
      className="group flex flex-col items-center gap-2 rounded-xl outline-none"
    >
      <span
        className={cn(
          'relative block aspect-[4/3] w-full overflow-hidden rounded-[10px] shadow-sm ring-1 ring-black/10 transition-[box-shadow,transform] duration-200 ease-out motion-reduce:transition-none dark:ring-white/10',
          'group-hover:-translate-y-0.5 group-active:scale-[0.97] group-focus-visible:ring-2 group-focus-visible:ring-primary/60',
          on && 'ring-2 ring-primary ring-offset-2 ring-offset-card dark:ring-primary',
        )}
      >
        {theme === 'system' ? (
          <>
            <MiniWindow mode="light" />
            <span className="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">
              <MiniWindow mode="dark" />
            </span>
          </>
        ) : (
          <MiniWindow mode={theme} />
        )}
        <span
          className={cn(
            'absolute right-1.5 bottom-1.5 grid size-4 place-items-center rounded-full bg-primary text-primary-foreground shadow transition duration-200 motion-reduce:transition-none',
            on ? 'scale-100 opacity-100' : 'scale-50 opacity-0',
          )}
          aria-hidden
        >
          <Check className="size-3" strokeWidth={3} />
        </span>
      </span>
      <span className={cn('text-xs transition-colors', on ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
        {label}
      </span>
    </button>
  );
}

interface LangSegmentProps {
  locale: Locale;
  onPick: (locale: Locale) => void;
  label: string;
}

/** An iOS-style segmented control: a pill track and a thumb that slides to the choice. */
function LangSegment({ locale, onPick, label }: LangSegmentProps) {
  const at = LANGS.findIndex((l) => l.value === locale);
  return (
    <div role="radiogroup" aria-label={label} className="relative grid grid-cols-2 rounded-full bg-muted p-1">
      <span
        className="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-card shadow-sm ring-1 ring-black/5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none dark:ring-white/10"
        style={{ transform: `translateX(${at * 100}%)` }}
        aria-hidden
      />
      {LANGS.map((l) => (
        <button
          key={l.value}
          type="button"
          role="radio"
          aria-checked={locale === l.value}
          onClick={() => onPick(l.value)}
          data-testid={`tour-lang-${l.value}`}
          className={cn(
            'relative z-10 rounded-full py-1.5 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
            locale === l.value ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {l.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The tour's first stop (user feedback): a new visitor picks the language and light or dark before anything else, so
 * the rest of the tour reads in their language and colours. Styled after the system appearance settings (user
 * feedback: "minimal, Apple-like").
 */
export function PrefsPicker() {
  const { t } = useTranslation();
  const { theme, setTheme, locale, setLocale } = usePrefs();
  return (
    <div className="mt-5 space-y-5">
      <section>
        <h3 className="mb-2 text-xs font-medium text-muted-foreground">{t('lang.label')}</h3>
        <LangSegment locale={locale} onPick={setLocale} label={t('lang.label')} />
      </section>
      <section>
        <h3 className="mb-2 text-xs font-medium text-muted-foreground">{t('theme.label')}</h3>
        <div role="radiogroup" aria-label={t('theme.label')} className="grid grid-cols-3 gap-3">
          {THEMES.map((v) => (
            <ThemeTile key={v} theme={v} on={theme === v} label={t(`theme.${v}`)} onPick={() => setTheme(v)} />
          ))}
        </div>
      </section>
    </div>
  );
}
