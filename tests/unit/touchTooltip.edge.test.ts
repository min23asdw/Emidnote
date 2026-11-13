import { afterEach, describe, expect, it, vi } from 'vitest';
import { compactAxisTooltip, isTouchPointer, touchTooltipPosition } from '@/features/dashboard/charts/touchTooltip';

// Phone viewport 390x844; screen edge margin 8, fingertip radius 22, above gap 36, side gap 24 (module constants).
const phone = { width: 390, height: 844 };
const flat = { left: 0, top: 0 };
const pos = (p: [number, number], s: [number, number], chart = flat, vp = phone) =>
  touchTooltipPosition(p, s, chart, vp);

describe('touchTooltipPosition exact placement', () => {
  it('centres the tooltip above the finger, 36px clear of it', () => {
    // x = 195 - 100/2 = 145; y = 600 - 36 - 100 = 464
    expect(pos([195, 600], [100, 100])).toEqual([145, 464]);
  });

  it('returns chart-local coordinates (screen position minus the chart origin)', () => {
    // same finger on screen (195, 600) with the chart at (16, 100): screen [145, 464] -> local [129, 364]
    expect(pos([179, 500], [100, 100], { left: 16, top: 100 })).toEqual([129, 364]);
  });

  it('keeps 8px from the left edge', () => {
    // finger at x=30: above would start at -20, clamped to 8; hand is below, so above is clear
    expect(pos([30, 600], [100, 100])).toEqual([8, 464]);
  });

  it('keeps 8px from the right edge', () => {
    // finger at x=380: above x = 330 clamped to 390 - 100 - 8 = 282
    expect(pos([380, 600], [100, 100])).toEqual([282, 464]);
  });

  it('a finger near the bottom still places the tooltip above, clamped inside the screen', () => {
    // y = 800 - 36 - 100 = 664 (<= 844 - 100 - 8 = 736)
    expect(pos([195, 800], [100, 100])).toEqual([145, 664]);
  });

  it('a tooltip wider than the screen is pinned to the left margin instead of going negative', () => {
    expect(pos([195, 600], [500, 100])).toEqual([8, 464]);
  });

  it('prefers the right side for a finger left of centre when above would cover the finger', () => {
    // above clamps to y=8 and overlaps the fingertip; right: x = 100 + 24 = 124, y = max(8, 50+22-100) = 8
    expect(pos([100, 50], [100, 100])).toEqual([124, 8]);
  });

  it('prefers the left side for a finger at or right of centre (boundary: x = 195 is not left of centre)', () => {
    // left: x = 195 - 24 - 100 = 71
    expect(pos([195, 50], [100, 100])).toEqual([71, 8]);
    // one pixel left of centre flips to the right side: x = 194 + 24 = 218
    expect(pos([194, 50], [100, 100])).toEqual([218, 8]);
  });

  it('a side tooltip rises from fingertip level: y = finger + 22 - height', () => {
    // above y clamps to 8 (300-36-300 < 8) and covers the finger; right x = 54, y = 300 + 22 - 300 = 22
    expect(pos([30, 300], [100, 300])).toEqual([54, 22]);
  });

  it('a side tooltip near the left edge is clamped to 8', () => {
    // above: x clamps to 8 and overlaps the finger at x 8..52; right: 30 + 24 = 54
    expect(pos([30, 50], [100, 100])).toEqual([54, 8]);
  });

  it('works in screen space when the chart sits low on the page', () => {
    // chart at (0, 400); finger local (195, 100) = screen (195, 500): above y = 500 - 36 - 100 = 364 -> local -36
    expect(pos([195, 100], [100, 100], { left: 0, top: 400 })).toEqual([145, -36]);
  });

  it('is pure: the same input gives the same output and inputs are not modified', () => {
    const point: [number, number] = [195, 600];
    const size: [number, number] = [100, 100];
    const chart = { left: 3, top: 4 };
    const a = touchTooltipPosition(point, size, chart, phone);
    const b = touchTooltipPosition(point, size, chart, phone);
    expect(a).toEqual(b);
    expect(point).toEqual([195, 600]);
    expect(chart).toEqual({ left: 3, top: 4 });
  });
});

describe('compactAxisTooltip exact markup', () => {
  const ROW = 'display:flex;justify-content:space-between;gap:12px;line-height:1.5';
  const row = (name: string, value: string, marker = '') =>
    `<div style="${ROW}"><span>${marker}${name}</span><b style="font-variant-numeric:tabular-nums">${value}</b></div>`;
  const head = (h: string) => `<div style="margin-bottom:2px">${h}</div>`;
  const fmt = compactAxisTooltip((v) => `v=${String(v)}`);

  it('renders header then one row per filled series', () => {
    const html = fmt([
      { seriesName: 'A', value: 5, marker: '<i/>', axisValueLabel: 'Oct' },
      { seriesName: 'B', value: 0, axisValueLabel: 'Oct' },
      { seriesName: 'C', value: -3 },
    ]);
    expect(html).toBe(head('Oct') + row('A', 'v=5', '<i/>') + row('C', 'v=-3'));
  });

  it('accepts a single param that is not wrapped in an array', () => {
    expect(fmt({ seriesName: 'A', value: 7, axisValueLabel: 'Nov' })).toBe(head('Nov') + row('A', 'v=7'));
  });

  it.each([[null], [undefined], [0], ['-'], [''], [[]], [['2026-01', 0]], [['2026-01', null]]])(
    'treats %j as an empty row',
    (empty) => {
      const html = fmt([
        { seriesName: 'E', value: empty },
        { seriesName: 'F', value: 1 },
      ]);
      expect(html).toBe(row('F', 'v=1'));
    },
  );

  it('keeps a non-zero string and the string "0" (only the number 0 is empty)', () => {
    const html = fmt([
      { seriesName: 'S', value: '0' },
      { seriesName: 'T', value: 'x' },
    ]);
    expect(html).toBe(row('S', 'v=0') + row('T', 'v=x'));
  });

  it('shows every row, in order, when all are empty', () => {
    expect(fmt([{ seriesName: 'A', value: 0 }, { seriesName: 'B', value: null }])).toBe(
      row('A', 'v=0') + row('B', 'v=null'),
    );
  });

  it('passes the last entry of a [x, y] pair to the formatter', () => {
    expect(fmt([{ seriesName: 'A', value: ['2026-01', 5] }])).toBe(row('A', 'v=5'));
  });

  it('omits the header when the first param has no axis label, and returns an empty string for no params', () => {
    expect(fmt([{ seriesName: 'A', value: 1 }])).toBe(row('A', 'v=1'));
    expect(fmt([])).toBe('');
  });

  it('escapes the header, series name and formatted value, but passes the marker through', () => {
    const f = compactAxisTooltip(() => `<&"'>`);
    const html = f([{ seriesName: `a&b<"'>`, value: 1, marker: '<span class="m"></span>', axisValueLabel: '<h>' }]);
    const esc = '&lt;&amp;&quot;&#39;&gt;';
    expect(html).toBe(head('&lt;h&gt;') + row(`a&amp;b&lt;&quot;&#39;&gt;`, esc, '<span class="m"></span>'));
  });

  it('ignores a marker that is not a string and a missing series name', () => {
    expect(fmt([{ value: 1, marker: { x: 1 } }])).toBe(row('', 'v=1'));
  });
});

describe('isTouchPointer', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is true only when the primary pointer is coarse', () => {
    const mm = vi.fn((q: string) => ({ matches: q === '(pointer: coarse)' }));
    vi.stubGlobal('matchMedia', mm);
    expect(isTouchPointer()).toBe(true);
    expect(mm).toHaveBeenCalledWith('(pointer: coarse)');
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    expect(isTouchPointer()).toBe(false);
  });

  it('is false when matchMedia does not exist (server, old browsers)', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(isTouchPointer()).toBe(false);
  });
});
