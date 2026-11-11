import { describe, expect, it } from 'vitest';
import { compactAxisTooltip, touchTooltipPosition } from '@/features/dashboard/charts/touchTooltip';
import { tooltipValue } from '@/features/dashboard/fmt';

const phone = { width: 390, height: 844 };
const R = 22;

/** Screen rect of the tooltip, and whether it touches the fingertip or the hand below it. */
function place(finger: [number, number], size: [number, number], chart = { left: 16, top: 100 }) {
  const [lx, ly] = touchTooltipPosition([finger[0] - chart.left, finger[1] - chart.top], size, chart, phone);
  const x = chart.left + lx;
  const y = chart.top + ly;
  const [w, h] = size;
  const hitsHand = x < finger[0] + R && x + w > finger[0] - R && y + h > finger[1] - R;
  const onScreen = x >= 0 && y >= 0 && x + w <= phone.width && y + h <= phone.height;
  return { x, y, w, h, hitsHand, onScreen };
}

describe('touchTooltipPosition', () => {
  it('puts the tooltip above the finger when there is room', () => {
    const t = place([120, 600], [200, 150]);
    expect(t.y + t.h).toBeLessThan(600);
    expect(t.hitsHand).toBe(false);
    expect(t.onScreen).toBe(true);
  });

  it('goes beside the finger, on the far side, when there is no room above', () => {
    const l = place([60, 200], [150, 260]);
    expect(l.x).toBeGreaterThan(60);
    expect(l.hitsHand).toBe(false);
    const r = place([330, 200], [150, 260]);
    expect(r.x + r.w).toBeLessThan(330);
    expect(r.hitsHand).toBe(false);
  });

  // User report: finger mid-chart (40–60% across) with the chart high on the screen was still covered.
  it.each([0.4, 0.45, 0.5, 0.55, 0.6])('keeps a tall tooltip off a finger at %s of the width', (f) => {
    const t = place([390 * f, 216], [160, 255]);
    expect(t.hitsHand).toBe(false);
    expect(t.onScreen).toBe(true);
  });

  it('when nothing is fully clear, covers as little of finger and hand as it can', () => {
    // Too tall for above, too wide to clear the finger on either side of a 390px screen.
    const t = place([195, 216], [180, 400]);
    expect(t.onScreen).toBe(true);
    // Pushed to one edge rather than centred over the finger.
    expect(t.x === 8 || t.x + t.w === 390 - 8).toBe(true);
  });
});

describe('compactAxisTooltip', () => {
  const fmt = compactAxisTooltip(tooltipValue);
  const p = (seriesName: string, value: unknown) => ({
    seriesName,
    value,
    marker: '<i></i>',
    axisValueLabel: 'ต.ค. 68',
  });

  it('drops empty rows and keeps the rest', () => {
    const html = fmt([p('AMD', 0), p('NVDA', 12906.49), p('TSLA', null), p('Cumulative', 429901.93000000005)]);
    expect(html).toContain('ต.ค. 68');
    expect(html).toContain('NVDA');
    expect(html).toContain('12,906.49');
    expect(html).toContain('429,901.93');
    expect(html).not.toContain('AMD');
    expect(html).not.toContain('TSLA');
  });

  it('keeps every row when all are empty', () => {
    const html = fmt([p('AMD', 0), p('NVDA', 0)]);
    expect(html).toContain('AMD');
    expect(html).toContain('NVDA');
  });

  it('reads [x, y] pairs and escapes names', () => {
    const html = fmt([p('<b>x</b>', ['2026-01', 5])]);
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain('>5<');
  });
});

describe('tooltipValue', () => {
  it('rounds float noise to 2 decimals', () => {
    expect(tooltipValue(8072.959999999999)).toBe('8,072.96');
    expect(tooltipValue(429901.93000000005)).toBe('429,901.93');
    expect(tooltipValue(0)).toBe('0');
  });
  it('handles empty and non-numeric values', () => {
    expect(tooltipValue(null)).toBe('–');
    expect(tooltipValue('x')).toBe('x');
  });
});
