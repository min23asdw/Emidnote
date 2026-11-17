import Decimal from 'decimal.js';
import type { DecStr } from './types';

/**
 * The two Decimal setups the money code uses. Both keep 40 significant digits for intermediate maths; results are
 * written as plain decimal strings (never exponent form). Each is its own clone, so neither depends on the global
 * `Decimal.set` in parsers/numbers.ts or on import order.
 */

/** Money and tax maths. */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export const ZERO = new D(0);

/**
 * Cost lots (lots.ts) and outflow allocation (tax/allocator.ts) round half-even. Their shares are rounded with the
 * default mode, so switching to half-up would change cost basis; the golden tests pin the current results.
 */
export const DEven = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });
export const ZERO_EVEN = new DEven(0);

/** An instance of either setup; operations use the rounding of the instance they are called on. */
export type Dec = Decimal;

export const str = (d: Dec): DecStr => d.toFixed();
