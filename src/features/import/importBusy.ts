import { create } from 'zustand';

/**
 * Whether an import is running (reading files, opening PDFs, writing the database). The nav reads it to lock every
 * link, and the Import page reads it so a second import can't start while the first is still finishing.
 */
interface ImportBusy {
  busy: boolean;
  setBusy(busy: boolean): void;
}

export const useImportBusy = create<ImportBusy>((set) => ({ busy: false, setBusy: (busy) => set({ busy }) }));
