import type { WorkbookInput } from './excel';
import type { ExportFromWorker } from '@/workers/export.worker';

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Hand a file to the browser's downloads (a same-origin blob: URL; nothing leaves the device). */
export function saveFile(data: BlobPart, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Local date for file names, e.g. 2026-10-04. */
export const fileDate = (d = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Build the workbook in the export worker. */
export function buildWorkbookInWorker(input: WorkbookInput): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/export.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<ExportFromWorker>) => {
      worker.terminate();
      if (e.data.ok) resolve(e.data.buffer);
      else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || 'export worker failed'));
    };
    worker.postMessage(input);
  });
}
