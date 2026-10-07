import { create } from 'zustand';
import { getRealDb } from '@/db/dexie';
import { readVaultMeta, VaultCorruptError } from '@/db/encryption';
import { setVaultKeys, vaultKeys } from '@/db/vault';

/**
 * Encryption at rest, as the UI sees it (spec §9.3): whether it is on, and whether this tab holds the key. Locking
 * reloads the tab, so no decrypted row survives in React state or a worker. Other tabs follow over a
 * BroadcastChannel (same origin only; nothing leaves the device).
 */

export type VaultStatus = 'checking' | 'locked' | 'open' | 'corrupt';

interface VaultState {
  status: VaultStatus;
  enabled: boolean;
  set(next: Partial<Pick<VaultState, 'status' | 'enabled'>>): void;
}

export const useVault = create<VaultState>((set) => ({
  status: 'checking',
  enabled: false,
  set: (next) => set(next),
}));

const channel: BroadcastChannel | null =
  typeof BroadcastChannel === 'function' ? new BroadcastChannel('emidnote-vault') : null;
channel?.addEventListener('message', () => location.reload());

/** Tell other tabs that encryption was switched or locked; they reload and ask again. */
export const announceVaultChange = (): void => channel?.postMessage('changed');

export async function checkVault(): Promise<void> {
  try {
    const meta = await readVaultMeta(getRealDb());
    useVault.getState().set({ enabled: !!meta, status: meta && !vaultKeys() ? 'locked' : 'open' });
  } catch (err) {
    // A damaged vault record: the rows may be sealed, so the app must not open as if they were not.
    if (!(err instanceof VaultCorruptError)) throw err;
    useVault.getState().set({ enabled: true, status: 'corrupt' });
  }
}

export function lockNow(): void {
  setVaultKeys(null);
  announceVaultChange();
  location.reload();
}
