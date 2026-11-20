import type { SamplePerf } from './samplePerf';

/** The sample performance for one date, kept so the page can draw it in its first frame. It is made-up data. */
let kept: { today: string; perf: SamplePerf } | undefined;

export const peekSamplePerf = (today: string): SamplePerf | null => (kept?.today === today ? kept.perf : null);

export function keepSamplePerf(today: string, perf: SamplePerf): void {
  kept = { today, perf };
}
