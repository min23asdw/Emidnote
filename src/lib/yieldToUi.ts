/** Give the main thread back for a frame between chunks of work, so input and paint are never held up for long. */
export const yieldToUi = (): Promise<void> => new Promise<void>((r) => setTimeout(r, 0));
