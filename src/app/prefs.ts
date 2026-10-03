import { create } from 'zustand';
import i18n, { LOCALE_KEY, type Locale } from '@/i18n';
import { readPref, writePref } from '@/lib/safeStorage';

export type Theme = 'light' | 'dark' | 'system';
const THEME_KEY = 'emidnote.theme';

interface PrefsState {
  theme: Theme;
  locale: Locale;
  setTheme(theme: Theme): void;
  setLocale(locale: Locale): void;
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
  setTheme: (theme) => {
    writePref(THEME_KEY, theme);
    applyTheme(theme);
    set({ theme });
  },
  setLocale: (locale) => {
    writePref(LOCALE_KEY, locale);
    void i18n.changeLanguage(locale);
    document.documentElement.lang = locale;
    set({ locale });
  },
}));

export function initPrefs(): void {
  const { theme, locale } = usePrefs.getState();
  applyTheme(theme);
  document.documentElement.lang = locale;
  if (typeof matchMedia === 'function') {
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(usePrefs.getState().theme));
  }
}
