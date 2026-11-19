/**
 * A pointing hand, filled so it reads on any background. Fingertip at (8, 2) of the 24-unit box.
 * Shape adapted from Lucide's `pointer` icon (ISC License, Copyright (c) Lucide Contributors, https://lucide.dev).
 */
export const HAND_PATH =
  'M8 2a2 2 0 0 1 2 2v5.5a2 2 0 0 1 4 0v.5a2 2 0 0 1 4 0v1a2 2 0 0 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-6-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.83L6 14V4a2 2 0 0 1 2-2z';

export const HAND_FINGERS = 'M10 9.5V12M14 10v2M18 11v2';

interface HandIconProps {
  size?: number;
  className?: string;
}

export function HandIcon({ size = 44, className }: HandIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path d={HAND_PATH} fill="#fff" stroke="#111" strokeWidth={1.4} strokeLinejoin="round" />
      <path d={HAND_FINGERS} fill="none" stroke="#111" strokeWidth={1.2} strokeLinecap="round" />
    </svg>
  );
}
