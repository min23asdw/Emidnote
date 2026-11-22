import { useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { FileSpreadsheet, Loader2, UploadCloud } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { cellText } from '../parseNumber';
import type { SheetWizard } from '../useSheetWizard';
import { Group, Row, Select } from './parts';

const PREVIEW_ROWS = 6;
const PREVIEW_COLS = 8;
const HEADER_CHOICES = 30;

function DropZone({ w, onPick }: { w: SheetWizard; onPick: () => void }) {
  const { t } = useTranslation();
  const [over, setOver] = useState(false);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void w.actions.openFile(f);
  };
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed px-6 py-10 text-center transition',
        over ? 'border-primary bg-primary/5' : 'border-border bg-muted/40',
      )}
    >
      <span className="grid size-14 place-items-center rounded-2xl bg-card shadow-sm ring-1 ring-border/60">
        {w.state.loading ? (
          <Loader2 className="size-6 animate-spin text-primary" aria-hidden />
        ) : (
          <UploadCloud className="size-6 text-primary" aria-hidden />
        )}
      </span>
      <div>
        <p className="font-medium">{w.state.loading ? t('sheet.file.loading') : t('sheet.file.drop')}</p>
        <p className="text-xs text-muted-foreground">{t('sheet.file.types')}</p>
      </div>
      <Button className="rounded-full" onClick={onPick} disabled={w.state.loading}>
        {t('sheet.file.choose')}
      </Button>
    </div>
  );
}

function SheetPreview({ w }: { w: SheetWizard }) {
  const { t } = useTranslation();
  const rows = w.sheet?.rows ?? [];
  return (
    <div
      className="overflow-x-auto rounded-2xl bg-card ring-1 ring-border/60"
      tabIndex={0}
      aria-label={t('sheet.file.preview')}
    >
      <table className="w-full text-xs">
        <tbody>
          {rows.slice(0, PREVIEW_ROWS).map((r, i) => (
            <tr
              key={i}
              className={cn(
                'border-b border-border/50 last:border-0',
                i === w.state.headerRow && 'bg-primary/10 font-semibold text-foreground',
              )}
            >
              <th scope="row" className="w-8 px-3 py-2 text-right font-normal text-muted-foreground">
                {i + 1}
              </th>
              {r.slice(0, PREVIEW_COLS).map((c, j) => (
                <td key={j} className="max-w-40 truncate px-3 py-2">
                  {cellText(c)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function FileStep({ w }: { w: SheetWizard }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const { state, actions } = w;
  const sheets = state.file?.sheets ?? [];
  const rows = w.sheet?.rows ?? [];
  const pick = () => input.current?.click();

  return (
    <div className="space-y-5">
      <input
        ref={input}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('sheet.file.label')}
        data-testid="sheet-file-input"
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) void actions.openFile(f);
        }}
      />

      {state.file ? (
        <div className="flex items-center gap-3 rounded-2xl bg-muted/60 p-3 ring-1 ring-border/50">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-positive/15 text-positive">
            <FileSpreadsheet className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium" title={state.file.fileName}>
              {state.file.fileName}
            </p>
            <p className="text-xs text-muted-foreground">{t('sheet.file.rows', { count: w.data.length })}</p>
          </div>
          <Button variant="ghost" size="sm" className="rounded-full text-primary" onClick={pick}>
            {state.loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {t('sheet.file.change')}
          </Button>
        </div>
      ) : (
        <DropZone w={w} onPick={pick} />
      )}

      {state.error && (
        <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger" data-testid="sheet-error">
          {t(`sheet.errors.${state.error}`)}
        </p>
      )}

      {state.file && (
        <>
          <Group footer={<span id="sheet-header-hint">{t('sheet.file.headerRowHint')}</span>}>
            <Row
              trailing={
                <Select
                  aria-label={t('sheet.file.sheet')}
                  value={state.sheetIdx}
                  onChange={(e) => actions.chooseSheet(Number(e.target.value))}
                >
                  {sheets.map((s, i) => (
                    <option key={s.name + i} value={i}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              }
            >
              <span className="text-sm font-medium">{t('sheet.file.sheet')}</span>
            </Row>
            <Row
              trailing={
                <Select
                  aria-label={t('sheet.file.headerRow')}
                  aria-describedby="sheet-header-hint"
                  value={state.headerRow}
                  onChange={(e) => actions.chooseHeaderRow(Number(e.target.value))}
                >
                  {rows.slice(0, HEADER_CHOICES).map((_, i) => (
                    <option key={i} value={i}>
                      {i + 1}
                    </option>
                  ))}
                </Select>
              }
            >
              <span className="text-sm font-medium">{t('sheet.file.headerRow')}</span>
            </Row>
          </Group>
          <SheetPreview w={w} />
        </>
      )}
    </div>
  );
}
