/**
 * Bumped when classification changes, and stored on files nothing recognised. v1 (M6): a monthly statement is found
 * on any page (December files start with a mutual-fund statement), so files stored as unknown before are re-read.
 * v2 (M9): KKP deposit statements (Dime! Save / FCD) are recognised; stored as unknown before.
 * v3: mutual-fund notes (DIMEMF) are recognised; one stored before was read as a Thai stock note and has errors. Files
 * are stamped with this number (SourceDocument.classifierVersion): bump it when classification changes and every stored
 * file that had errors is read again, from its kept PDF, on the next import or by the "Read again" button.
 * Kept apart from the parser registry so storage code can read it without loading the parsers.
 */
export const CLASSIFIER_VERSION = 3;

/** v1 (M6): the monthly statement summary (date, BOT rate, dividends to date). v2 (M9): cash, total, holdings. */
export const MONTHLY_PARSER_VERSION = 2;

/** v1 (M9): KKP deposit statements (Dime! Save / Dime! FCD): period, balances and rows. */
export const DEPOSIT_PARSER_VERSION = 1;

/** v2: a fund note with no document number is no longer flagged (P1 WARN "documentNo"); v1 files are read again. */
export const MF_PARSER_VERSION = 2;
