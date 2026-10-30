import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export type BadgeTone = 'neutral' | 'positive' | 'negative' | 'warn' | 'info' | 'accent' | 'reward';

const TONES: Record<BadgeTone, string> = {
  neutral: 'bg-muted text-muted-foreground',
  positive: 'bg-positive/15 text-positive',
  negative: 'bg-negative/15 text-negative',
  warn: 'bg-warn/20 text-foreground',
  info: 'bg-info/15 text-info',
  accent: 'bg-accent/25 text-foreground',
  reward: 'bg-purple-500/15 text-purple-600 dark:text-purple-300',
};

export function Badge({
  tone = 'neutral',
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }) {
  return (
    <span
      className={cn(
        // rounded-xl, not -full: identical on one line, but a badge allowed to wrap (chart cards on a phone) becomes a
        // soft rectangle instead of a squashed pill; the line height leaves room for Thai tone marks.
        'inline-flex items-center rounded-xl px-2.5 py-[3px] text-xs leading-[1.4] font-medium whitespace-nowrap',
        TONES[tone],
        className,
      )}
      {...props}
    />
  );
}
