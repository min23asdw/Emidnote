import { useId } from 'react';

interface SampleWatermarkProps {
  /** The word repeated across the charts, e.g. "Sample". */
  label: string;
}

/**
 * A faint tilted word repeated over a page or its charts while they show sample data: they share the real layout, so
 * without it a glance could take the made-up figures for the user's own. Its parent must be `relative`; it lets every
 * click through to what lies below.
 */
export function SampleWatermark({ label }: SampleWatermarkProps) {
  const id = useId();
  return (
    <svg
      className="pointer-events-none absolute inset-0 z-10 size-full text-foreground/[0.07] select-none"
      aria-hidden
      data-testid="sample-watermark"
    >
      <defs>
        <pattern id={id} width="280" height="170" patternUnits="userSpaceOnUse" patternTransform="rotate(-24)">
          <text x="20" y="100" fill="currentColor" fontSize="40" fontWeight="700">
            {label}
          </text>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}
