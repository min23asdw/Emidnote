/** The word typed to confirm deleting everything on this device. The same on every keyboard and in every language. */
export const WIPE_WORD = 'DELETE';

/** Phone keyboards capitalise the first letter and may add a space, so neither blocks the confirmation. */
export const isWipeConfirmed = (typed: string): boolean => typed.trim().toUpperCase() === WIPE_WORD;
