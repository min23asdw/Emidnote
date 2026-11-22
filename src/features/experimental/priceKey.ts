/**
 * How price series are keyed in the price store, and how a Dime exchange (MIC) becomes Twelve Data's `exchange`.
 * Kept free of imports so the dashboard worker can read series without loading the fetcher.
 */

/** `<symbol>|<adjust>` for a ticker alone, `<symbol>|<adjust>|<exchange>` when the exchange was sent too. */
export const seriesKey = (symbol: string, adjust: 'none' | 'splits', exchange?: string): string =>
  exchange ? `${symbol}|${adjust}|${exchange}` : `${symbol}|${adjust}`;

/**
 * Twelve Data's `exchange` for a Dime MIC. `mic_code=XNAS` is refused (its Nasdaq MICs are the segments XNGS and
 * XNMS), while `exchange=NASDAQ` and `exchange=NYSE` (also NYSE Arca) and `exchange=CBOE` (Cboe BZX, Dime's BATS) were checked to work. Only seen-working MICs
 * are mapped; any other is asked by ticker alone.
 */
const EXCHANGES: Readonly<Record<string, string>> = { XNAS: 'NASDAQ', XNYS: 'NYSE', ARCX: 'NYSE', BATS: 'CBOE' };
export const exchangeParam = (mic: string | undefined): string | undefined => (mic ? EXCHANGES[mic] : undefined);
