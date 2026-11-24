import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { Card, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { usePrefs } from '@/app/prefs';
import type { TaxYearResult } from '@/domain/tax/model';
import { pnd90Lines } from '@/domain/tax/pnd90';
import { saveFile } from '@/export/download';
import type { PackFormat } from '@/export/taxPack/make';
import { requestTaxPack, type TaxData } from './useTaxData';
import { Field, Note, SimpleTable, TaxDisclaimer, thb, TitleInfo, yearLabel } from './ui';

/**
 * "Report": the figures for ภ.ง.ด.90 (spec §7.6 item 10) and the tax pack (M7). Both read `pnd90Lines`, so the PDF
 * and Excel files always carry the numbers shown here.
 */
export function ReportTab({ data, result }: { data: TaxData; result: TaxYearResult }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const section = data.raw.settings.gainSection;
  const rows = pnd90Lines(result).map((l) => [
    l.key === 'gain' ? t('tax.report.gain', { section }) : t(`tax.report.${l.key}`),
    thb(l.amount),
  ]);
  return (
    <div className="space-y-4">
      <TaxDisclaimer large />
      <Card className="space-y-3" data-testid="report-card">
        <TitleInfo
          as="h2"
          className="text-lg"
          title={t('tax.report.title', { year: yearLabel(result.year, locale) })}
          info={t('tax.report.form')}
          testId="report-info"
        />
        <p className="text-sm text-muted-foreground">
          {t('tax.report.basis', {
            cost: t(`tax.settings.${data.raw.settings.costMethod === 'AVERAGE' ? 'average' : 'fifo'}`),
            policy: t(`tax.policy.${data.raw.settings.policy}`),
          })}
        </p>
        <SimpleTable head={[t('tax.calc.item'), t('tax.report.amount')]} rows={rows} testId="report-table" />
        {data.model.allocation.warnings.some((w) => w.kind === 'FX_MISSING' || w.kind === 'SHORTFALL') && (
          <Note tone="danger">{t('tax.report.incomplete')}</Note>
        )}
      </Card>
      <TaxPackCard data={data} year={result.year} />
    </div>
  );
}

type Status =
  { kind: 'idle' } | { kind: 'busy'; format: PackFormat } | { kind: 'done'; file: string } | { kind: 'failed' };

/** Download the Thai PDF or the Excel file of the tax pack (spec §7.6). The name is for the cover only, never stored. */
function TaxPackCard({ data, year }: { data: TaxData; year: number }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const [name, setName] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const draft = data.source.input.draftTwoYear;
  // `disabled` only lands on the next render; a fast double click must not start two builds (review).
  const running = useRef(false);

  const download = async (format: PackFormat) => {
    if (running.current) return;
    running.current = true;
    setStatus({ kind: 'busy', format });
    try {
      const out = await requestTaxPack(data, {
        year,
        format,
        createdAt: new Date().toISOString(),
        ...(name.trim() ? { taxpayerName: name.trim().slice(0, 120) } : {}),
      });
      saveFile(out.file, out.name, out.mime);
      setStatus({ kind: 'done', file: out.name });
    } catch {
      setStatus({ kind: 'failed' });
    } finally {
      running.current = false;
    }
  };
  const busy = status.kind === 'busy';
  return (
    <Card className="space-y-3" data-testid="taxpack-card">
      <CardTitle className="flex items-center gap-2">
        <Download className="size-5" aria-hidden /> {t('tax.pack.card.title', { year: yearLabel(year, locale) })}
      </CardTitle>
      <p className="text-sm text-muted-foreground">{t('tax.pack.card.lead')}</p>
      <Field
        label={t('tax.pack.card.name')}
        value={name}
        maxLength={120}
        autoComplete="off"
        onChange={(e) => setName(e.target.value)}
        data-testid="taxpack-name"
      />
      {draft && <Note tone="warn">{t('tax.pack.card.draft')}</Note>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void download('pdf')} disabled={busy} data-testid="taxpack-pdf">
          <FileText className="size-4" aria-hidden />
          {status.kind === 'busy' && status.format === 'pdf' ? t('tax.pack.button.busy') : t('tax.pack.button.pdf')}
        </Button>
        <Button variant="secondary" onClick={() => void download('xlsx')} disabled={busy} data-testid="taxpack-xlsx">
          <FileSpreadsheet className="size-4" aria-hidden />
          {status.kind === 'busy' && status.format === 'xlsx' ? t('tax.pack.button.busy') : t('tax.pack.button.xlsx')}
        </Button>
      </div>
      <p role="status" aria-live="polite" className="text-sm" data-testid="taxpack-status">
        {status.kind === 'done' && t('tax.pack.button.done', { file: status.file })}
        {status.kind === 'failed' && <span className="text-danger">{t('tax.pack.button.failed')}</span>}
      </p>
    </Card>
  );
}
