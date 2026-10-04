import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import th from './th.json';
import en from './en.json';
import taxTh from './tax.th.json';
import taxEn from './tax.en.json';
import { readPref } from '@/lib/safeStorage';

export type Locale = 'th' | 'en';
export const LOCALE_KEY = 'emidnote.locale';

void i18n.use(initReactI18next).init({
  // The Tax page's strings live in their own files (M6) to keep th/en.json manageable.
  resources: { th: { translation: { ...th, tax: taxTh } }, en: { translation: { ...en, tax: taxEn } } },
  lng: readPref<Locale>(LOCALE_KEY, 'th'),
  fallbackLng: 'th',
  interpolation: { escapeValue: false }, // React escapes
  returnNull: false,
});

export default i18n;
