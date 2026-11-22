import Decimal from 'decimal.js';

/** tradeKey is "order|settlement date|type|symbol|units|gross"; these parts are numbers. */
const NUMBER_PARTS = [4, 5];

const canonicalNumber = (s: string): string => {
  try {
    return new Decimal(s).toFixed();
  } catch {
    return s;
  }
};

/**
 * The tradeKey with its numbers written one way, so a Dime document's `1.0000000|180.00` and a spreadsheet's `1|180`
 * are the same trade. Compare keys with this; the stored keys keep the source's own spelling.
 */
export function canonicalTradeKey(key: string): string {
  const parts = key.split('|');
  if (parts.length !== 6) return key;
  return parts.map((p, i) => (NUMBER_PARTS.includes(i) ? canonicalNumber(p) : p)).join('|');
}
