import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import th from './th.json';
import taxTh from './tax.th.json';
import guideTh from './guide.th.json';
import legalTh from './legal.th.json';
import sheetTh from './sheet.th.json';
import { readPref } from '@/lib/safeStorage';

export type Locale = 'th' | 'en';
export const LOCALE_KEY = 'emidnote.locale';

/**
 * Thai, the default and the fallback, ships in the main bundle; English is fetched only when it is used (about 37 kB
 * gzipped that every Thai visitor downloaded for nothing). The Tax page's strings (M6), the import guides and the
 * legal page live in their own files to keep th/en.json manageable.
 */
const loadEnglish = async () => {
  const [en, tax, guide, legal, sheet] = await Promise.all([
    import('./en.json'),
    import('./tax.en.json'),
    import('./guide.en.json'),
    import('./legal.en.json'),
    import('./sheet.en.json'),
  ]);
  return { ...en.default, tax: tax.default, guide: guide.default, legal: legal.default, sheet: sheet.default };
};

let english: Promise<void> | null = null;

/** Resolves once the locale's strings are in i18next; switch language only after this. */
export function ensureLocale(locale: Locale): Promise<void> {
  if (locale === 'th') return Promise.resolve();
  english ??= loadEnglish().then((bundle) => {
    i18n.addResourceBundle('en', 'translation', bundle, true, true);
  });
  // A failed fetch (offline) must not be remembered: the next switch to English retries.
  english.catch(() => {
    english = null;
  });
  return english;
}

const initial = readPref<Locale>(LOCALE_KEY, 'th');

void i18n.use(initReactI18next).init({
  resources: { th: { translation: { ...th, tax: taxTh, guide: guideTh, legal: legalTh, sheet: sheetTh } } },
  // English starts in Thai and switches as soon as its strings arrive (see `i18nReady`).
  lng: 'th',
  fallbackLng: 'th',
  partialBundledLanguages: true,
  interpolation: { escapeValue: false }, // React escapes
  returnNull: false,
});

/** main.tsx waits for this before the first render, so an English user never sees a Thai flash. */
export const i18nReady: Promise<unknown> =
  initial === 'th'
    ? Promise.resolve()
    : ensureLocale(initial)
        .then(() => i18n.changeLanguage(initial))
        // Offline with an old cache, say: show Thai rather than nothing.
        .catch(() => undefined);

export default i18n;
