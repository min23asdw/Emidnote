// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@/i18n';
import { ChartCard } from '@/features/dashboard/ChartCard';

afterEach(cleanup);

describe('ChartCard info panel', () => {
  it('links the button to the panel and closes on Escape', () => {
    render(
      <ChartCard id="x" title="T" info="how it works" empty="none" table={() => ({ columns: [], rows: [] })}>
        {() => null}
      </ChartCard>,
    );
    const button = screen.getByRole('button', { expanded: false });
    fireEvent.click(button);
    const panel = screen.getByText('how it works');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-controls')).toBe(panel.id);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('how it works')).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });
});
