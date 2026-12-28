import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { SourceDocument, Transaction, ValidationIssue } from '@/domain/types';
import type { ReviewItem } from '@/review/items';
import { traceCode, TRACE_LEGEND } from '@/review/trace';
import { formatTrace } from '@/parsers/trace';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { formatDec } from '@/lib/format';

/** Wrap file names in <strong> inside a translated sentence (spec §10.3.5: names in bold). */
export function emphasize(text: string, names: readonly (string | undefined)[]): ReactNode[] {
  const list = [...new Set(names.filter((n): n is string => !!n))].sort((a, b) => b.length - a.length);
  if (list.length === 0) return [text];
  const re = new RegExp(`(${list.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
  return text.split(re).map((part, i) =>
    list.includes(part) ? (
      <strong key={i} className="break-all">
        {part}
      </strong>
    ) : (
      part
    ),
  );
}

export function Section({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="space-y-2" data-testid={testId}>
      <h3 className="text-sm font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

export function Action({
  label,
  help,
  onClick,
  variant = 'secondary',
  disabled,
  testId,
}: {
  label: string;
  help: string;
  onClick(): void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <div className="space-y-1">
      <Button
        variant={variant}
        onClick={onClick}
        disabled={disabled}
        className="h-auto min-h-11 w-full justify-start py-2 text-left break-all whitespace-normal sm:w-auto"
        data-testid={testId}
      >
        {label}
      </Button>
      <p className="text-xs text-muted-foreground">{help}</p>
    </div>
  );
}

const rowLabel = (r: Transaction | undefined) =>
  r ? `${r.type} ${r.symbol} · ${formatDec(r.units, 7)} · ${formatDec(r.total.thb)} THB` : '–';

export function CompareRows({
  a,
  b,
  labels,
}: {
  a: readonly Transaction[];
  b: readonly Transaction[];
  labels: [string, string];
}) {
  const { t } = useTranslation();
  const keys = [...new Set([...a, ...b].map((r) => r.tradeKey))];
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-xs" data-testid="compare-rows">
        <thead className="bg-muted text-left">
          <tr>
            <th className="px-2 py-1">{t('review.edit.orderId')}</th>
            <th className="px-2 py-1">{labels[0]}</th>
            <th className="px-2 py-1">{labels[1]}</th>
            <th className="px-2 py-1" />
          </tr>
        </thead>
        <tbody className="divide-y">
          {keys.map((k) => {
            const ra = a.find((r) => r.tradeKey === k);
            const rb = b.find((r) => r.tradeKey === k);
            const same = !!ra && !!rb;
            return (
              <tr key={k} className={same ? 'bg-warn/10' : undefined}>
                <td className="num px-2 py-1">{(ra ?? rb)!.orderId}</td>
                <td className="px-2 py-1" data-money>
                  {rowLabel(ra)}
                </td>
                <td className="px-2 py-1" data-money>
                  {rowLabel(rb)}
                </td>
                <td className="px-2 py-1">
                  {same ? (
                    <Badge tone="warn">{t('review.kinds.A.same')}</Badge>
                  ) : (
                    <Badge>{t('review.kinds.A.onlyIn', { side: ra ? 'A' : 'B' })}</Badge>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const DIFF_FIELDS = [
  'type',
  'symbol',
  'settlementDate',
  'units',
  'unitPrice',
  'gross',
  'feeInclVat',
  'withholdingTax',
  'total',
] as const;
const show = (v: unknown): string =>
  v && typeof v === 'object' ? Object.values(v as object).join(' / ') : String(v ?? '–');

export function RowDiff({ a, b }: { a: readonly Transaction[]; b: readonly Transaction[] }) {
  const { t } = useTranslation();
  const orders = [...new Set([...a, ...b].map((r) => r.orderId))];
  let same = 0;
  const lines = orders.flatMap((o) => {
    const ra = a.find((r) => r.orderId === o);
    const rb = b.find((r) => r.orderId === o);
    const fields = DIFF_FIELDS.filter((f) => JSON.stringify(ra?.[f]) !== JSON.stringify(rb?.[f]));
    if (fields.length === 0) {
      same++;
      return [];
    }
    return fields.map((f) => ({ key: `${o}-${f}`, order: o, field: f, from: show(rb?.[f]), to: show(ra?.[f]) }));
  });
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium">{t('review.kinds.E.diff')}</p>
      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('review.kinds.E.noDiff')}</p>
      ) : (
        <ul className="space-y-1 text-sm" data-testid="row-diff">
          {lines.map((l) => (
            <li key={l.key} className="num">
              {l.order} · {l.field}: <span className="text-negative line-through">{l.from}</span> →{' '}
              <span className="text-positive">{l.to}</span>
            </li>
          ))}
        </ul>
      )}
      {same > 0 && <p className="text-xs text-muted-foreground">{t('review.kinds.E.sameRows', { count: same })}</p>}
    </div>
  );
}

export function Technical({ item, docs }: { item: ReviewItem; docs: SourceDocument[] }) {
  const { t } = useTranslation();
  const issues: ValidationIssue[] = item.issues.length ? item.issues : docs.flatMap((d) => d.validation.issues);
  return (
    <details className="rounded-lg bg-muted p-3 text-xs">
      <summary className="cursor-pointer font-medium">{t('review.sections.technical')}</summary>
      <ul className="mt-2 space-y-1 font-mono break-all">
        <li>key: {item.key}</li>
        {docs.map((d) => (
          <li key={d.id}>
            {d.parserId} · role {d.role ?? '–'} · {d.status}
            {d.voidedBy ? ` · voidedBy ${d.voidedBy.slice(0, 20)}` : ''}
            <br />
            {traceCode(d)}
            {d.trace && <TraceBlock doc={d} trace={d.trace} />}
          </li>
        ))}
        {issues.map((i, n) => (
          <li key={n}>
            {i.rule} {i.level} {i.message} {i.details ? JSON.stringify(i.details) : ''}{' '}
            {i.ackAt ? `ack ${i.ackAt}` : ''}
          </li>
        ))}
        <li className="text-muted-foreground">{TRACE_LEGEND}</li>
      </ul>
    </details>
  );
}

/** The full read-out of a file, with nothing from the file in it, ready to copy into a report. Built when opened. */
function TraceBlock({ doc, trace }: { doc: SourceDocument; trace: NonNullable<SourceDocument['trace']> }) {
  const [open, setOpen] = useState(false);
  const text = open ? `${traceCode(doc)}\n${formatTrace(trace)}` : '';
  return (
    <details className="mt-1" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer">trace (no file content)</summary>
      {open && (
        <>
          <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap" data-testid="parse-trace">
            {text}
          </pre>
          <button type="button" className="underline" onClick={() => void navigator.clipboard?.writeText(text)}>
            copy
          </button>
        </>
      )}
    </details>
  );
}
