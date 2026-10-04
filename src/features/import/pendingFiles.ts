/** Files dropped elsewhere (the Dashboard's empty state), handed to the Import page once, in memory. */
let pending: File[] = [];

export function setPendingFiles(files: File[]): void {
  pending = files;
}

export function takePendingFiles(): File[] {
  const f = pending;
  pending = [];
  return f;
}
