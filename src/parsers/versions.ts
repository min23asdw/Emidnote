/**
 * Bumped when classification changes, and stored on files nothing recognised. v1 (M6): a monthly statement is found
 * on any page (December files start with a mutual-fund statement), so files stored as unknown before are re-read.
 * Kept apart from the parser registry so storage code can read it without loading the parsers.
 */
export const CLASSIFIER_VERSION = 2;
// v2 (M9): KKP deposit statements (Dime! Save / FCD) are recognised; stored as unknown before.

/** v1 (M6): the monthly statement summary (date, BOT rate, dividends to date). v2 (M9): cash, total, holdings. */
export const MONTHLY_PARSER_VERSION = 2;

/** v1 (M9): KKP deposit statements (Dime! Save / Dime! FCD): period, balances and rows. */
export const DEPOSIT_PARSER_VERSION = 1;
