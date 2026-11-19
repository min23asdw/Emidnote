import { useCallback, useMemo } from 'react';
import { usePrefs } from '@/app/prefs';
import { formatDec } from '@/lib/format';
import { maskDec, maskDigits } from '@/lib/maskState';
import type { DecStr } from '@/domain/types';

export type ShownDec = (value: DecStr | null | undefined, places?: number) => string;

/**
 * How a masked number is shaped: `fixed` hides how many digits it has (`maskDec`); `real` keeps every digit's place,
 * comma and point ("21.5111794" → "ⵣⵙ.ⵇⵟⵖⵄⴽⵊⵃ"), so a table still looks like real figures (user choice for the
 * Transactions list), at the cost of showing each number's order of magnitude.
 */
export type MaskShape = 'fixed' | 'real';

/**
 * `formatDec` for display only: in mask mode (spec §9.2) the text becomes glyph placeholders. Subscribes to the mask
 * pref, so a memoised component that calls it re-renders when the mode is toggled. Never use it for form values,
 * exports or anything parsed back: the placeholder is not a number.
 */
export function useShownDec(shape: MaskShape = 'fixed'): ShownDec {
  const mask = usePrefs((s) => s.mask);
  return useCallback(
    (value, places = 2) => {
      const text = formatDec(value, places);
      if (!mask || text === '–') return text;
      return shape === 'real' ? maskDigits(text) : maskDec(text, places);
    },
    [mask, shape],
  );
}

export interface ShownMoney {
  dec: ShownDec;
  /** "฿1,234.00" / "-฿1,234.00", like the Tax page's `thb`. */
  thb(value: DecStr | null | undefined): string;
  /** "$1,234.00", like the Tax page's `usd`. */
  usd(value: DecStr | null | undefined): string;
  /** An exchange rate to 4 places, a dash when there is none, like `fxText`. */
  fx(value: string | null): string;
}

/** The Tax page's money texts (`features/tax/fmt.ts`) for display only, masked like `useShownDec`. */
export function useShownMoney(shape: MaskShape = 'fixed'): ShownMoney {
  const dec = useShownDec(shape);
  return useMemo(() => {
    const money = (symbol: string, value: DecStr | null | undefined): string => {
      const text = dec(value);
      return text.startsWith('-') ? `-${symbol}${text.slice(1)}` : `${symbol}${text}`;
    };
    return {
      dec,
      thb: (v) => money('฿', v),
      usd: (v) => money('$', v),
      fx: (v) => (v ? dec(v, 4) : '–'),
    };
  }, [dec]);
}
