/// <reference lib="webworker" />
import { buildWorkbook, type WorkbookInput } from '@/export/excel';

declare const self: DedicatedWorkerGlobalScope;

export type ExportFromWorker = { ok: true; buffer: ArrayBuffer } | { ok: false; error: string };

/** Builds the Excel workbook off the main thread (spec §11 export.worker.ts); 20,000 rows take a few seconds. */
self.onmessage = async (e: MessageEvent<WorkbookInput>) => {
  try {
    const buffer = await buildWorkbook(e.data);
    self.postMessage({ ok: true, buffer } satisfies ExportFromWorker, [buffer]);
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof Error ? err.name : 'Error' } satisfies ExportFromWorker);
  }
};
