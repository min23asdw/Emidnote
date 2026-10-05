import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/cn';

const SECTIONS = [
  { id: 'tax-summary', label: 'tax.jump.summary' },
  { id: 'step-year', label: 'tax.jump.year' },
  { id: 'step-money', label: 'tax.jump.money' },
  { id: 'step-dividends', label: 'tax.jump.dividends' },
  { id: 'tools', label: 'tax.jump.tools' },
] as const;

const headerHeight = () => document.querySelector('header')?.getBoundingClientRect().height ?? 0;

/**
 * The page's parts in one bar that stays under the app header (user feedback: reaching step 3 or the tools took a
 * lot of scrolling). A jump opens a folded step, and the part being read is marked.
 */
export function JumpBar() {
  const { t } = useTranslation();
  const bar = useRef<HTMLElement>(null);
  const [top, setTop] = useState(0);
  const [active, setActive] = useState<string>(SECTIONS[0].id);
  // After a jump the chosen part stays marked until the reader scrolls on their own: the page can still grow under a
  // smooth scroll (a tool loading), which would otherwise mark the part above it.
  const pinned = useRef<string | null>(null);

  // Sits right under the app header, whose height changes with the screen width.
  useEffect(() => {
    const header = document.querySelector('header');
    if (!header) return;
    const ro = new ResizeObserver(() => setTop(headerHeight()));
    ro.observe(header);
    return () => ro.disconnect();
  }, []);

  // The last part whose top has passed under the bar is the one being read.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      if (pinned.current) return;
      const line = headerHeight() + (bar.current?.offsetHeight ?? 0) + 16;
      // At the foot of the page the last parts can't scroll up to the bar: the last one in view counts.
      const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      let current: string = SECTIONS[0].id;
      for (const s of SECTIONS) {
        const el = document.getElementById(s.id);
        const top = el?.getBoundingClientRect().top;
        if (top !== undefined && (top <= line || (atEnd && top < window.innerHeight))) current = s.id;
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    // The first reading waits for a frame, so it uses the layout the browser makes anyway (performance guard rail).
    onScroll();
    const unpin = () => {
      pinned.current = null;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('wheel', unpin, { passive: true });
    window.addEventListener('touchstart', unpin, { passive: true });
    window.addEventListener('keydown', unpin);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', unpin);
      window.removeEventListener('touchstart', unpin);
      window.removeEventListener('keydown', unpin);
      cancelAnimationFrame(frame);
    };
  }, []);

  const jump = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (el instanceof HTMLDetailsElement) el.open = true;
    const y = el.getBoundingClientRect().top + window.scrollY - headerHeight() - (bar.current?.offsetHeight ?? 0) - 8;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    pinned.current = id;
    window.scrollTo({ top: y, behavior: reduce ? 'auto' : 'smooth' });
    setActive(id);
  };

  return (
    <nav
      ref={bar}
      aria-label={t('tax.jump.label')}
      className="sticky z-20 -mx-4 border-b bg-background/90 px-4 backdrop-blur"
      style={{ top }}
      data-testid="tax-jump"
    >
      <ul className="flex gap-1 overflow-x-auto py-1.5 [scrollbar-width:none]">
        {SECTIONS.map((s) => (
          <li key={s.id} className="shrink-0">
            <button
              type="button"
              onClick={() => jump(s.id)}
              aria-current={active === s.id ? 'location' : undefined}
              className={cn(
                'min-h-9 rounded-full px-3 text-sm whitespace-nowrap focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                active === s.id ? 'bg-primary/10 font-medium text-primary' : 'text-foreground/75 hover:bg-muted',
              )}
              data-testid={`tax-jump-${s.id}`}
            >
              {t(s.label)}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
