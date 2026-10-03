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
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        TONES[tone],
        className,
      )}
      {...props}
    />
  );
}
