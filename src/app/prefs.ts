import { create } from 'zustand';
import i18n, { ensureLocale, LOCALE_KEY, type Locale } from '@/i18n';
import { readPref, writePref } from '@/lib/safeStorage';
import { setNumbersMasked } from '@/lib/maskState';

export type Theme = 'light' | 'dark' | 'system';
const THEME_KEY = 'emidnote.theme';

const MASK_KEY = 'emidnote.mask';

interface PrefsState {
  theme: Theme;
  locale: Locale;
  /** M8: blur amounts for screen sharing (spec §9.2). Kept across reloads: forgetting it on is the safe side. */
  mask: boolean;
  setTheme(theme: Theme): void;
  setLocale(locale: Locale): void;
  setMask(mask: boolean): void;
}

export function applyMask(mask: boolean): void {
  setNumbersMasked(mask);
  if (typeof document === 'undefined') return;
  if (mask) document.documentElement.dataset.mask = 'on';
  else delete document.documentElement.dataset.mask;
}

function systemDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return;
  const dark = theme === 'dark' || (theme === 'system' && systemDark());
  document.documentElement.classList.toggle('dark', dark);
}

export const usePrefs = create<PrefsState>((set) => ({
  theme: readPref<Theme>(THEME_KEY, 'system'),
  locale: readPref<Locale>(LOCALE_KEY, 'th'),
  mask: readPref<boolean>(MASK_KEY, false) === true,
  setMask: (mask) => {
    writePref(MASK_KEY, mask);
    applyMask(mask);
    set({ mask });
  },
  setTheme: (theme) => {
    writePref(THEME_KEY, theme);
    applyTheme(theme);
    set({ theme });
  },
  setLocale: (locale) => {
    writePref(LOCALE_KEY, locale);
    // English is loaded on first use; the labels switch once its strings are in.
    void ensureLocale(locale).then(() => i18n.changeLanguage(locale));
    document.documentElement.lang = locale;
    set({ locale });
  },
}));

export function initPrefs(): void {
  const { theme, locale, mask } = usePrefs.getState();
  applyTheme(theme);
  applyMask(mask);
  document.documentElement.lang = locale;
  if (typeof matchMedia === 'function') {
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(usePrefs.getState().theme));
  }
}
