import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import th from './th.json';
import en from './en.json';
import { readPref } from '@/lib/safeStorage';

export type Locale = 'th' | 'en';
export const LOCALE_KEY = 'emidnote.locale';

void i18n.use(initReactI18next).init({
  resources: { th: { translation: th }, en: { translation: en } },
  lng: readPref<Locale>(LOCALE_KEY, 'th'),
  fallbackLng: 'th',
  interpolation: { escapeValue: false }, // React escapes
  returnNull: false,
});

export default i18n;
