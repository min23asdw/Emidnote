import { createInstance, type TFunction } from 'i18next';
import taxTh from '@/i18n/tax.th.json';

/**
 * The tax pack is always Thai (spec §7.6: "PDF ภาษาไทย"), whatever the UI language: it is a document for the Revenue
 * Department. Only the Tax strings are loaded, under the same `tax.` prefix as the app.
 */
let ready: Promise<TFunction> | null = null;

export function packT(): Promise<TFunction> {
  ready ??= (async () => {
    const i18n = createInstance();
    await i18n.init({
      resources: { th: { translation: { tax: taxTh } } },
      lng: 'th',
      fallbackLng: 'th',
      interpolation: { escapeValue: false }, // PDF and Excel text, not HTML
      returnNull: false,
    });
    return i18n.t;
  })();
  return ready;
}
