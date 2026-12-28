// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@/i18n';
import { RereadDialog } from '@/app/RereadDialog';
import { getRealDb } from '@/db/dexie';
import { toSourceDocument } from '@/db/repository';
import type { SourceDocument } from '@/domain/types';

const meta = { fileName: 'fund.pdf', fileSize: 1, importedAt: '2026-12-04T00:00:00Z', importBatchId: 'b' };

/** A fund note an older build stored as a Thai note with errors, and no classifier stamp. */
const misread = (): SourceDocument => {
  const { classifierVersion: _c, ...rest } = toSourceDocument(
    'a'.repeat(64),
    true,
    { kind: 'unknown', pageCount: 3 },
    meta,
  );
  return {
    ...rest,
    bytes: new Blob(['%PDF-1.4']),
    docType: 'TH_CONFIRMATION_NOTE',
    parseStatus: 'needs_review',
    status: 'ERROR',
  };
};

beforeEach(() => sessionStorage.clear());
afterEach(async () => {
  cleanup();
  await getRealDb().documents.clear();
});

describe('re-read popup after an update', () => {
  it('stays away when nothing was read wrongly', async () => {
    render(<RereadDialog />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('reread-popup')).toBeNull();
  });

  it('offers to read a misread file again, and "Later" hides it for this visit', async () => {
    await getRealDb().documents.put(misread());
    const { unmount } = render(<RereadDialog />);
    expect(await screen.findByTestId('reread-popup')).toBeTruthy();
    expect(screen.getByTestId('reread-popup-run')).toBeTruthy();
    fireEvent.click(screen.getByTestId('reread-popup-later'));
    await waitFor(() => expect(screen.queryByTestId('reread-popup')).toBeNull());
    unmount();
    render(<RereadDialog />); // same visit (page not reloaded): still hidden
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('reread-popup')).toBeNull();
  });

  it('checks once, when it opens: a file stored later does not make it pop up', async () => {
    render(<RereadDialog />);
    await new Promise((r) => setTimeout(r, 50));
    await getRealDb().documents.put(misread());
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId('reread-popup')).toBeNull();
  });
});
