// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import '@/i18n';
import type { FileState } from '@/import/coordinator';
import { classifyImportError } from '@/features/import/importErrors';
import { FileQueue } from '@/features/import/FileQueue';
import { PasswordDialog } from '@/features/import/PasswordDialog';
import { ImportPage } from '@/features/import/ImportPage';
import { useImportBusy } from '@/features/import/importBusy';
import * as service from '@/features/import/importService';

vi.mock('@/db/dexie', () => ({ getDb: () => ({}) }));
vi.mock('@/features/import/importService', () => ({ runImport: vi.fn() }));

const pdf = (name: string) => new File(['x'], name, { type: 'application/pdf' });
const report = {
  summary: { ok: 1, warn: 0, error: 0, unsupported: 0, duplicate: 0 },
  rows: 1,
  needsReview: 0,
  toDecide: 0,
  rejected: 0,
} as unknown as service.ImportReport;

function renderPage() {
  const router = createMemoryRouter([{ path: '/', element: <ImportPage /> }]);
  return render(<RouterProvider router={router} />);
}
const drop = (...names: string[]) =>
  fireEvent.change(screen.getByTestId('file-input'), { target: { files: names.map(pdf) } });

beforeEach(() => {
  useImportBusy.setState({ busy: false });
  vi.mocked(service.runImport).mockReset();
});
afterEach(cleanup);

describe('classifyImportError', () => {
  it('maps storage, memory and everything else to a reason', () => {
    expect(classifyImportError(new DOMException('full', 'QuotaExceededError'))).toBe('storage');
    expect(classifyImportError(new RangeError('Array buffer allocation failed'))).toBe('memory');
    expect(classifyImportError(new Error('Out of memory'))).toBe('memory');
    expect(classifyImportError(new Error('boom'))).toBe('generic');
    expect(classifyImportError('x')).toBe('generic');
  });
});

describe('FileQueue', () => {
  it('lists at most 60 rows and says how many more files there are', () => {
    const entries = Array.from({ length: 75 }, (_, i) => ({ key: `k${i}`, fileName: `f${i}.pdf`, size: 1 }));
    render(<FileQueue entries={entries} states={new Map<string, FileState>()} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(60);
    expect(screen.getByText('และอีก 15 ไฟล์')).toBeTruthy();
  });
  it('adds a what-to-do line to warn rows', () => {
    const entries = [{ key: 'a', fileName: 'a.pdf', size: 1 }];
    render(<FileQueue entries={entries} states={new Map<string, FileState>([['a', 'warn']])} />);
    expect(screen.getByText(/หน้าตรวจทาน/)).toBeTruthy();
  });
});

describe('PasswordDialog', () => {
  it('uses plain text, not a disabled checkbox, for the batch note, and shows the file asking', () => {
    render(<PasswordDialog request={{ reason: 'NEED', fileNames: ['a.pdf'] }} onAnswer={() => undefined} />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('จะใช้รหัสนี้กับไฟล์อื่นในรอบนี้ให้อัตโนมัติ')).toBeTruthy();
    expect(screen.getByText(/a\.pdf/)).toBeTruthy();
    expect(screen.getByText('เช่น 01021990')).toBeTruthy();
  });
  it('selects the text after a wrong password', () => {
    const { rerender } = render(
      <PasswordDialog request={{ reason: 'NEED', fileNames: ['a.pdf'] }} onAnswer={() => undefined} />,
    );
    const input = screen.getByLabelText('รหัสผ่าน') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '01021990' } });
    rerender(<PasswordDialog request={{ reason: 'INCORRECT', fileNames: ['a.pdf'] }} onAnswer={() => undefined} />);
    expect(document.activeElement).toBe(input);
  });
});

describe('ImportPage', () => {
  it('ends in a calm stopped state, not the error state, when the user stops', async () => {
    vi.mocked(service.runImport).mockImplementation(
      (_db, _files, cb) => new Promise((resolve) => cb.signal?.addEventListener('abort', () => resolve(report))),
    );
    renderPage();
    drop('a.pdf');
    fireEvent.click(await screen.findByRole('button', { name: 'หยุดนำเข้า' }));
    expect(await screen.findByTestId('import-stopped')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('import-failed')).toBeNull();
  });

  it('explains a failed import and links to what was imported', async () => {
    vi.mocked(service.runImport).mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
    renderPage();
    drop('a.pdf');
    const failed = await screen.findByTestId('import-failed');
    expect(failed.textContent).toContain('พื้นที่เก็บข้อมูล');
    expect(screen.getByRole('link', { name: 'ดูรายการที่นำเข้าแล้ว' }).getAttribute('href')).toBe('/transactions');
    expect(screen.queryByText('กำลังนำเข้า…')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'เลือกไฟล์' })));
  });

  it('tells the user when a drop arrives during a running import', async () => {
    vi.mocked(service.runImport).mockImplementation(() => new Promise(() => undefined));
    renderPage();
    drop('a.pdf');
    await screen.findByRole('button', { name: 'หยุดนำเข้า' });
    act(() => drop('b.pdf'));
    expect((await screen.findByTestId('busy-drop')).textContent).toBe('กำลังนำเข้าอยู่ รอให้เสร็จก่อนนะ');
    expect(service.runImport).toHaveBeenCalledTimes(1);
  });
});
