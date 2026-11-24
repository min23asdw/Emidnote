// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@/i18n';
import { PasswordDialog } from '@/features/import/PasswordDialog';

afterEach(cleanup);
const request = { reason: 'NEED' as const, fileNames: ['a.pdf'] };

describe('password dialog X', () => {
  it('calls onClose (import: stop the batch) instead of answering for one file', () => {
    const onAnswer = vi.fn();
    const onClose = vi.fn();
    render(<PasswordDialog request={request} onAnswer={onAnswer} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('dialog-close'));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('without onClose, X skips this file', () => {
    const onAnswer = vi.fn();
    render(<PasswordDialog request={request} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole('button', { name: 'ปิด และหยุดนำเข้า' }));
    expect(onAnswer).toHaveBeenCalledWith(null);
  });
});
