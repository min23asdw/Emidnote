// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@/i18n';
import { RangeFilter } from '@/features/transactions/RangeFilter';
import type { FilterValue } from '@/features/transactions/filters';

afterEach(cleanup);

const VALUES = Array.from({ length: 200 }, (_, i) => i * 5); // 0 … 995
type Num = Extract<FilterValue, { kind: 'num' }>;

function Harness({ onValue }: { onValue?: (v: Num) => void }) {
  const [v, setV] = useState<Num>({ kind: 'num' });
  return (
    <RangeFilter
      values={VALUES}
      places={2}
      label="x"
      head={<span>x</span>}
      value={v}
      onChange={(n) => {
        setV(n);
        onValue?.(n);
      }}
    />
  );
}

/** The chart is 206 px wide with a 3 px inset each side, so x = 3 + fraction × 200. */
function press(fraction: number) {
  const chart = screen.getByTestId('range-chart');
  chart.getBoundingClientRect = () => ({ left: 0, width: 206, top: 0, height: 40, right: 206, bottom: 40, x: 0, y: 0, toJSON() {} });
  chart.setPointerCapture = vi.fn();
  const clientX = 3 + fraction * 200;
  fireEvent.pointerDown(chart, { clientX, button: 0, pointerId: 1 });
  fireEvent.pointerUp(chart, { clientX, pointerId: 1 });
}
const handles = () => {
  const [low, high] = screen.getAllByRole('slider') as HTMLInputElement[];
  return [Number(low!.value), Number(high!.value)];
};

describe('pressing the range chart', () => {
  it('first press on the left takes the low handle, the second takes the high one', () => {
    render(<Harness />);
    press(0.3);
    expect(handles()).toEqual([300, 1000]);
    press(0.6);
    expect(handles()).toEqual([300, 600]);
  });

  it('first press on the right takes the high handle, the second the low one', () => {
    render(<Harness />);
    press(0.8);
    expect(handles()).toEqual([0, 800]);
    press(0.4);
    expect(handles()).toEqual([400, 800]);
  });

  it('puts the pair in order when the second press lands beyond the first', () => {
    render(<Harness />);
    press(0.8);
    press(0.9);
    expect(handles()).toEqual([800, 900]);
  });

  it('from the third press on, the nearest handle moves to it', () => {
    render(<Harness />);
    press(0.3);
    press(0.6);
    press(0.5); // nearer 600 than 300
    expect(handles()).toEqual([300, 500]);
    press(0.1); // nearer 300
    expect(handles()).toEqual([100, 500]);
  });

  it('starts over when the range is cleared, and a handle at an end means no limit', () => {
    const seen: Num[] = [];
    render(<Harness onValue={(v) => seen.push(v)} />);
    press(0.3);
    expect(seen.at(-1)).toMatchObject({ kind: 'num' });
    expect(seen.at(-1)!.max).toBeUndefined();
    press(0.9);
    // back to the full range, then a first press again picks by side
    press(0);
    press(1);
    expect(handles()).toEqual([0, 1000]);
    press(0.7);
    expect(handles()).toEqual([0, 700]);
  });
});
