/**
 * Bumped when classification changes, and stored on files nothing recognised. v1 (M6): a monthly statement is found
 * on any page (December files start with a mutual-fund statement), so files stored as unknown before are re-read.
 * Kept apart from the parser registry so storage code can read it without loading the parsers.
 */
export const CLASSIFIER_VERSION = 1;

/** v1 (M6): the monthly statement summary (date, BOT rate, dividends to date). */
export const MONTHLY_PARSER_VERSION = 1;
