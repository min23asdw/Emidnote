import { describe, expect, it } from 'vitest';
import i18n from 'i18next';
import th from '@/i18n/th.json';
import { priceSourceText } from '@/features/dashboard/PriceSource';

describe('price source caption', () => {
  const t = i18n.createInstance();
  void t.init({ lng: 'th', resources: { th: { translation: th } } });
  const base = { statement: 0, lastTrade: 0, market: 0, statementAsOf: null, marketAsOf: null };

  it('dates the statement prices in the Thai calendar', () => {
    const text = priceSourceText({ ...base, statement: 35, lastTrade: 14, statementAsOf: '2026-08-31' }, 'th', t.t);
    expect(text).toBe('ราคา ณ 31 ส.ค. 69 จากราคาในเอกสาร (35 ตัว) · ราคาที่ซื้อขายล่าสุดของคุณ (14 ตัว)');
  });

  it('names the API prices first when the Experimental page fetched them', () => {
    const text = priceSourceText(
      { ...base, market: 40, statement: 9, marketAsOf: '2026-11-13', statementAsOf: '2026-08-31' },
      'th',
      t.t,
    );
    expect(text).toBe('ราคา ณ 13 พ.ย. 69 จาก API (40 ตัว) · ราคา ณ 31 ส.ค. 69 จากราคาในเอกสาร (9 ตัว)');
  });

  it('says when only own trade prices are known', () => {
    expect(priceSourceText({ ...base, lastTrade: 3 }, 'th', t.t)).toBe(th.dash.price.lastTradeOnly);
  });
});
