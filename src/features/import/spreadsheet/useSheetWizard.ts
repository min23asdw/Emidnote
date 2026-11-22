import { useCallback, useMemo, useState } from 'react';
import { getDb } from '@/db/dexie';
import type { ImportTemplate } from '@/domain/importTemplate';
import { commitImport, existingTrades } from './commit';
import { classifyRows, countClassified, type Classified, type Counts, type TradeIdentity } from './dedupe';
import { headerNames, type OwnHeaders } from './guessMapping';
import { SheetError, type SheetErrorCode } from './limits';
import { normalizeRows, resolveFormat, detectedDate, type ResolvedFormat } from './normalize';
import { loadOwnHeaders } from './ownHeaders';
import type { DetectedDate } from './parseDate';
import { defaultSheetIndex, loadSpreadsheet, type FileLike } from './readFile';
import { assignColumn, firstNonEmptyRow, setupFor, DEFAULT_FORMAT } from './setup';
import { defaultSideMap, distinctSides, type SideValue } from './sides';
import { deleteTemplate, listTemplates, saveTemplate, toTemplate } from './templates';
import type { DateFormat, DecimalMark, FieldId, FormatSettings, Grid, LoadedFile, Mapping, SideChoice } from './types';

export type Step = 'file' | 'map' | 'format' | 'preview' | 'done';

export interface ImportResult {
  imported: number;
  skipped: number;
  invalid: number;
}

interface State {
  step: Step;
  file: LoadedFile | null;
  sheetIdx: number;
  headerRow: number;
  mapping: Mapping;
  format: FormatSettings;
  template: ImportTemplate | undefined;
  loading: boolean;
  importing: boolean;
  error: SheetErrorCode | 'failed' | null;
  result: ImportResult | null;
}

const INITIAL: State = {
  step: 'file',
  file: null,
  sheetIdx: 0,
  headerRow: 0,
  mapping: {},
  format: DEFAULT_FORMAT,
  template: undefined,
  loading: false,
  importing: false,
  error: null,
  result: null,
};

const EMPTY_GRID: Grid = [];

/** Everything the wizard shows, and the actions that change it. State is replaced, never mutated. */
export function useSheetWizard() {
  const [state, setState] = useState<State>(INITIAL);
  const [own, setOwn] = useState<OwnHeaders | null>(null);
  const [templates, setTemplates] = useState<ImportTemplate[]>([]);
  const [existing, setExisting] = useState<TradeIdentity[]>([]);
  const patch = useCallback((p: Partial<State>) => setState((s) => ({ ...s, ...p })), []);

  const refreshTemplates = useCallback(async () => setTemplates(await listTemplates(getDb())), []);

  const sheet = state.file?.sheets[state.sheetIdx];
  const rows = sheet?.rows ?? EMPTY_GRID;
  const headers = useMemo(() => headerNames(rows[state.headerRow] ?? []), [rows, state.headerRow]);
  const data = useMemo(() => rows.slice(state.headerRow + 1), [rows, state.headerRow]);
  const firstRowNo = state.headerRow + 2;

  const sideValues: SideValue[] = useMemo(
    () => (state.mapping.side === undefined ? [] : distinctSides(data.map((r) => r[state.mapping.side!] ?? null))),
    [data, state.mapping.side],
  );
  const format: FormatSettings = useMemo(
    () => ({ ...state.format, sideMap: defaultSideMap(sideValues, state.format.sideMap) }),
    [state.format, sideValues],
  );
  const dateDetected: DetectedDate = useMemo(() => detectedDate(data, state.mapping), [data, state.mapping]);
  const resolved: ResolvedFormat = useMemo(
    () => resolveFormat(format, data, state.mapping),
    [format, data, state.mapping],
  );

  const classified: Classified[] = useMemo(
    () =>
      state.step === 'preview' ? classifyRows(normalizeRows(data, firstRowNo, state.mapping, resolved), existing) : [],
    [state.step, data, firstRowNo, state.mapping, resolved, existing],
  );
  const counts: Counts = useMemo(() => countClassified(classified), [classified]);

  /** Re-read the header row: the mapping and format come from a matching saved template, else from the names. */
  const applyHeader = useCallback(
    (file: LoadedFile, sheetIdx: number, headerRow: number, ownNow: OwnHeaders, saved: readonly ImportTemplate[]) => {
      const setup = setupFor(file.sheets[sheetIdx]?.rows ?? EMPTY_GRID, headerRow, ownNow, saved);
      return { mapping: setup.mapping, format: setup.format, template: setup.template };
    },
    [],
  );

  const openFile = useCallback(
    async (f: FileLike) => {
      patch({ loading: true, error: null });
      try {
        const [file, ownNow, saved] = await Promise.all([loadSpreadsheet(f), loadOwnHeaders(), listTemplates(getDb())]);
        setOwn(ownNow);
        setTemplates(saved);
        const sheetIdx = defaultSheetIndex(file.sheets);
        const headerRow = firstNonEmptyRow(file.sheets[sheetIdx]?.rows ?? EMPTY_GRID);
        setState({
          ...INITIAL,
          file,
          sheetIdx,
          headerRow,
          ...applyHeader(file, sheetIdx, headerRow, ownNow, saved),
        });
      } catch (e) {
        patch({ loading: false, error: e instanceof SheetError ? e.code : 'UNREADABLE' });
      }
    },
    [patch, applyHeader],
  );

  const chooseSheet = useCallback(
    (sheetIdx: number) =>
      setState((s) => {
        if (!s.file) return s;
        const headerRow = firstNonEmptyRow(s.file.sheets[sheetIdx]?.rows ?? EMPTY_GRID);
        return { ...s, sheetIdx, headerRow, ...applyHeader(s.file, sheetIdx, headerRow, own ?? {}, templates) };
      }),
    [applyHeader, own, templates],
  );

  const chooseHeaderRow = useCallback(
    (headerRow: number) =>
      setState((s) =>
        s.file ? { ...s, headerRow, ...applyHeader(s.file, s.sheetIdx, headerRow, own ?? {}, templates) } : s,
      ),
    [applyHeader, own, templates],
  );

  const setField = useCallback(
    (col: number, field: FieldId | undefined) =>
      setState((s) => ({ ...s, mapping: assignColumn(s.mapping, col, field), template: undefined })),
    [],
  );
  const setDateFormat = useCallback(
    (dateFormat: DateFormat) => setState((s) => ({ ...s, format: { ...s.format, dateFormat } })),
    [],
  );
  const setDecimal = useCallback(
    (decimal: DecimalMark) => setState((s) => ({ ...s, format: { ...s.format, decimal } })),
    [],
  );
  const setSide = useCallback(
    (key: string, choice: SideChoice) =>
      setState((s) => ({ ...s, format: { ...s.format, sideMap: { ...format.sideMap, [key]: choice } } })),
    [format.sideMap],
  );

  const goto = useCallback(
    async (step: Step) => {
      if (step === 'preview') setExisting(await existingTrades(getDb()));
      patch({ step, error: null });
    },
    [patch],
  );

  const save = useCallback(
    async (name: string) => {
      await saveTemplate(getDb(), toTemplate(name, headers, state.mapping, format, crypto.randomUUID(), new Date()));
      await refreshTemplates();
    },
    [headers, state.mapping, format, refreshTemplates],
  );
  const remove = useCallback(
    async (id: string) => {
      await deleteTemplate(getDb(), id);
      await refreshTemplates();
    },
    [refreshTemplates],
  );

  const runImport = useCallback(async () => {
    if (!state.file || state.importing) return;
    patch({ importing: true, error: null });
    try {
      const fresh = classified.flatMap((c) => (c.kind === 'new' ? [c.tx] : []));
      const { imported } = await commitImport(getDb(), {
        fileName: state.file.fileName,
        fileSize: state.file.fileSize,
        rows: fresh,
      });
      patch({
        importing: false,
        step: 'done',
        result: { imported, skipped: counts.duplicate, invalid: counts.invalid },
      });
    } catch {
      patch({ importing: false, error: 'failed' });
    }
  }, [state.file, state.importing, classified, counts, patch]);

  const reset = useCallback(() => setState(INITIAL), []);

  return {
    state,
    sheet,
    headers,
    data,
    firstRowNo,
    format,
    resolved,
    dateDetected,
    sideValues,
    classified,
    counts,
    templates,
    actions: {
      openFile,
      chooseSheet,
      chooseHeaderRow,
      setField,
      setDateFormat,
      setDecimal,
      setSide,
      goto,
      save,
      remove,
      runImport,
      reset,
    },
  };
}

export type SheetWizard = ReturnType<typeof useSheetWizard>;
