import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { SourceDocument, Transaction, ValidationIssue } from '@/domain/types';
import type { ReviewItem } from '@/review/items';
import { issueKeysOf } from '@/review/items';
import * as actions from '@/review/actions';
import { getDb } from '@/db/dexie';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { formatDate, formatDateTime, formatDec } from '@/lib/format';
import { usePrefs } from '@/app/prefs';
import type { ReviewData } from './useReviewData';
import { FileCard } from './FileCard';
import { RowForm } from './RowForm';
import type { PdfTarget } from './PdfPreview';

interface IssueDetailProps {
  item: ReviewItem;
  data: ReviewData;
  onOpenPdf(target: PdfTarget): void;
  /** K: retry failed files (the page owns the password prompt). */
  onRetry(docs: SourceDocument[]): Promise<void>;
}

/** Wrap file names in <strong> inside a translated sentence (spec §10.3.5: names in bold). */
function emphasize(text: string, names: readonly (string | undefined)[]): ReactNode[] {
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

function Section({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="space-y-2" data-testid={testId}>
      <h3 className="text-sm font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Action({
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

function CompareRows({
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

function RowDiff({ a, b }: { a: readonly Transaction[]; b: readonly Transaction[] }) {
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

function Technical({ item, docs }: { item: ReviewItem; docs: SourceDocument[] }) {
  const { t } = useTranslation();
  const issues: ValidationIssue[] = item.issues.length ? item.issues : docs.flatMap((d) => d.validation.issues);
  return (
    <details className="rounded-lg bg-muted p-3 text-xs">
      <summary className="cursor-pointer font-medium">{t('review.sections.technical')}</summary>
      <ul className="mt-2 space-y-1 font-mono">
        <li>key: {item.key}</li>
        {docs.map((d) => (
          <li key={d.id}>
            {d.parserId} · role {d.role ?? '–'} · {d.status}
            {d.voidedBy ? ` · voidedBy ${d.voidedBy.slice(0, 20)}` : ''}
          </li>
        ))}
        {issues.map((i, n) => (
          <li key={n}>
            {i.rule} {i.level} {i.message} {i.details ? JSON.stringify(i.details) : ''}{' '}
            {i.ackAt ? `ack ${i.ackAt}` : ''}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function IssueDetail({ item, data, onOpenPdf, onRetry }: IssueDetailProps) {
  const { t } = useTranslation();
  const locale = usePrefs((s) => s.locale);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmKeepBoth, setConfirmKeepBoth] = useState(false);
  const [form, setForm] = useState<'edit' | 'add' | null>(null);
  const db = getDb();

  const docs = item.docIds.map((id) => data.docs.get(id)).filter((d): d is SourceDocument => !!d);
  const [docA, docB] = docs;
  const notice = item.cancellationId ? data.notices.get(item.cancellationId) : undefined;
  const fileA = docA?.fileName;
  const fileB = docB?.fileName;
  const subject = docs[0];
  const row = item.rowIdx !== undefined ? subject?.parsedRows?.[item.rowIdx] : undefined;
  const rowsOf = (d: SourceDocument | undefined) => (d ? (data.txByDoc.get(d.id) ?? d.parsedRows ?? []) : []);
  const openDoc = (d: SourceDocument, r?: Transaction) =>
    onOpenPdf({ doc: d, ...(r?.source ? { page: r.source.page, y: r.source.y } : {}) });
  const thb = formatDec(item.effect.thb);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setForm(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const files = (cards: { doc: SourceDocument | undefined; label?: string }[]) => (
    <Section title={t('review.sections.files')} testId="files">
      <div className="grid gap-2 lg:grid-cols-2">
        {cards
          .filter((c): c is { doc: SourceDocument; label?: string } => !!c.doc)
          .map((c) => (
            <FileCard
              key={c.doc.id}
              doc={c.doc}
              {...(c.label ? { label: c.label } : {})}
              onOpenPdf={(d) => openDoc(d)}
            />
          ))}
      </div>
    </Section>
  );
  const what = (text: string) => (
    <Section title={t('review.sections.what')} testId="what">
      <p className="leading-relaxed">
        {emphasize(
          text,
          docs.map((d) => d.fileName),
        )}
      </p>
    </Section>
  );
  const effect = (text: string) => (
    <Section title={t('review.sections.effect')} testId="effect">
      <p className="leading-relaxed">
        {emphasize(
          text,
          docs.map((d) => d.fileName),
        )}
      </p>
    </Section>
  );
  const actionsBox = (children: ReactNode) => (
    <Section title={t('review.sections.actions')} testId="actions">
      <div className="grid gap-3">{children}</div>
    </Section>
  );

  let title = '';
  let body: ReactNode = null;

  switch (item.kind) {
    case 'A': {
      if (item.variant === 'OPEN') {
        title = t('review.kinds.A.title');
        const noMail = docs.every((d) => !d.emailDate);
        body = (
          <>
            {what(t('review.kinds.A.what', { fileA, fileB, rows: item.effect.rows }))}
            {noMail && <p className="rounded-lg bg-info/10 p-3 text-sm">{t('review.kinds.A.mboxHint')}</p>}
            {files([
              { doc: docA, label: t('review.kinds.A.compareA') },
              { doc: docB, label: t('review.kinds.A.compareB') },
            ])}
            <Section title={t('review.sections.evidence')}>
              <CompareRows
                a={rowsOf(docA)}
                b={rowsOf(docB)}
                labels={[t('review.kinds.A.compareA'), t('review.kinds.A.compareB')]}
              />
            </Section>
            {effect(t('review.kinds.A.effect', { fileA, fileB, rows: item.effect.rows, thb }))}
            {actionsBox(
              <>
                <Action
                  variant="primary"
                  testId="action-use-a"
                  label={t('review.kinds.A.useA', { fileA, fileB })}
                  help={t('review.kinds.A.useAHelp')}
                  disabled={busy}
                  onClick={() => void run(() => actions.voidDocument(db, docB!.id, docA!.id))}
                />
                <Action
                  testId="action-use-b"
                  label={t('review.kinds.A.useB', { fileA, fileB })}
                  help={t('review.kinds.A.useBHelp')}
                  disabled={busy}
                  onClick={() => void run(() => actions.voidDocument(db, docA!.id, docB!.id))}
                />
                <Action
                  variant="ghost"
                  testId="action-keep-both"
                  label={t('review.kinds.A.keepBoth')}
                  help={t('review.kinds.A.keepBothHelp')}
                  disabled={busy}
                  onClick={() => setConfirmKeepBoth(true)}
                />
              </>,
            )}
            <Dialog
              open={confirmKeepBoth}
              onOpenChange={setConfirmKeepBoth}
              title={t('review.kinds.A.confirmTitle')}
              description={t('review.kinds.A.confirmBody', { rows: item.effect.rows, thb })}
            >
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setConfirmKeepBoth(false)}>
                  {t('review.edit.cancel')}
                </Button>
                <Button
                  variant="danger"
                  data-testid="confirm-keep-both"
                  onClick={() => {
                    setConfirmKeepBoth(false);
                    void run(() => actions.keepBoth(db, docB!.id));
                  }}
                >
                  {t('review.kinds.A.confirmYes')}
                </Button>
              </div>
            </Dialog>
          </>
        );
      } else if (item.variant === 'MANUAL_VOID') {
        title = t('review.kinds.A.manualVoidTitle');
        const voided = docs[docs.length - 1];
        body = (
          <>
            {what(
              docs.length > 1
                ? t('review.kinds.A.manualVoidWhat', { fileA, fileB })
                : t('review.kinds.A.manualVoidWhatSingle', { fileB: voided?.fileName }),
            )}
            {files(docs.map((d) => ({ doc: d })))}
            {effect(t('review.effect.notCounted', { rows: item.effect.rows, thb }))}
          </>
        );
      } else {
        title = t('review.kinds.A.keepBothTitle');
        body = (
          <>
            {what(t('review.kinds.A.keepBothWhat', { fileB: fileA }))}
            {files(docs.map((d) => ({ doc: d })))}
          </>
        );
      }
      break;
    }
    case 'B': {
      title = t('review.kinds.B.title');
      const valid = docs.length > 1 ? docA : undefined;
      const cancelled = docs[docs.length - 1];
      const vars = {
        emailDate: notice ? formatDateTime(notice.emailDate, locale) : '',
        fileA: valid?.fileName ?? '–',
        fileB: cancelled?.fileName ?? '–',
        sentDate: formatDate(notice?.cancelledRef?.sentDate, locale),
        effectiveDate: formatDate(notice?.cancelledRef?.effectiveDate, locale),
        replacementSentDate: formatDate(notice?.replacementRef?.sentDate, locale),
      };
      body = (
        <>
          {what(
            item.variant === 'REISSUED'
              ? t('review.kinds.B.whatReissued', vars)
              : t('review.kinds.B.whatDuplicate', vars),
          )}
          {files([{ doc: valid }, { doc: cancelled }])}
          <Section title={t('review.sections.evidence')} testId="evidence">
            <p className="text-sm text-muted-foreground">
              {t('review.kinds.B.email', { subject: notice?.subject ?? '–', date: vars.emailDate })}
            </p>
            <blockquote className="rounded-lg border-l-4 border-primary bg-muted p-3 text-sm italic">
              {notice?.evidenceText ?? t('review.kinds.B.noEvidence')}
            </blockquote>
          </Section>
          {effect(t('review.effect.notCounted', { rows: item.effect.rows, thb }))}
          {notice &&
            cancelled &&
            actionsBox(
              <Action
                variant="ghost"
                label={t('review.kinds.B.unmatch')}
                help={t('review.kinds.B.unmatchHelp')}
                disabled={busy}
                onClick={() => void run(() => actions.unmatchNotice(db, notice, cancelled.id))}
              />,
            )}
        </>
      );
      break;
    }
    case 'C': {
      title =
        item.variant === 'DISMISSED'
          ? t('review.kinds.C.titleDismissed')
          : item.variant === 'UNKNOWN'
            ? t('review.kinds.C.titleUnknown')
            : t('review.kinds.C.title');
      const vars = {
        emailDate: notice ? formatDateTime(notice.emailDate, locale) : '',
        subject: notice?.subject ?? '–',
        invoice: notice?.cancelledInvoiceNo ?? '',
        sentDate: formatDate(notice?.cancelledRef?.sentDate, locale),
        effectiveDate: formatDate(notice?.cancelledRef?.effectiveDate, locale),
      };
      const text =
        item.variant === 'UNKNOWN'
          ? t('review.kinds.C.whatUnknown', vars)
          : notice?.cancelledInvoiceNo
            ? t('review.kinds.C.whatInvoice', vars)
            : t('review.kinds.C.whatDates', vars);
      body = (
        <>
          {what(text)}
          {notice?.evidenceText && (
            <Section title={t('review.sections.evidence')}>
              <blockquote className="rounded-lg border-l-4 border-primary bg-muted p-3 text-sm italic">
                {notice.evidenceText}
              </blockquote>
            </Section>
          )}
          <Section title={t('review.kinds.C.candidates')} testId="candidates">
            {docs.length === 0 && <p className="text-sm text-muted-foreground">{t('review.kinds.C.noCandidates')}</p>}
            {docs.map((d) => (
              <div key={d.id} className="space-y-2">
                <FileCard doc={d} onOpenPdf={(x) => openDoc(x)} />
                {item.variant !== 'DISMISSED' && notice && (
                  <Action
                    variant="primary"
                    label={t('review.kinds.C.pick')}
                    help={t('review.kinds.C.pickHelp')}
                    disabled={busy}
                    onClick={() => void run(() => actions.matchNotice(db, notice.id, d.id))}
                  />
                )}
              </div>
            ))}
          </Section>
          {item.variant !== 'DISMISSED' &&
            notice &&
            actionsBox(
              <>
                <p className="text-sm">
                  <strong>{t('review.kinds.C.wait')}</strong> — {t('review.kinds.C.waitHelp')}
                </p>
                <Action
                  variant="ghost"
                  label={t('review.kinds.C.dismiss')}
                  help={t('review.kinds.C.dismissHelp')}
                  disabled={busy}
                  onClick={() => void run(() => actions.dismissNotice(db, notice.id))}
                />
              </>,
            )}
        </>
      );
      break;
    }
    case 'D': {
      title = t('review.kinds.D.title');
      body = (
        <>
          {what(t('review.kinds.D.what', { fileA, fileB }))}
          {files(docs.map((d) => ({ doc: d })))}
          {effect(t('review.effect.none'))}
        </>
      );
      break;
    }
    case 'E': {
      const pending = item.variant === 'PENDING';
      title = pending ? t('review.kinds.E.titlePending') : t('review.kinds.E.titleSuperseded');
      const invoice = docA?.taxInvoiceNo ?? '';
      body = (
        <>
          {what(
            pending
              ? t('review.kinds.E.whatPending', { invoice })
              : t('review.kinds.E.whatSuperseded', { invoice, fileA, fileB }),
          )}
          {files(docs.map((d) => ({ doc: d })))}
          <Section title={t('review.sections.evidence')}>
            <RowDiff a={docA?.parsedRows ?? []} b={docB?.parsedRows ?? []} />
          </Section>
          {effect(pending ? t('review.effect.waiting', { rows: item.effect.rows }) : t('review.effect.none'))}
          {pending &&
            actionsBox(
              docs.map((d) => (
                <Action
                  key={d.id}
                  variant="secondary"
                  label={t('review.kinds.E.use', { file: d.fileName })}
                  help={t('review.kinds.E.useHelp')}
                  disabled={busy}
                  onClick={() =>
                    void run(() =>
                      actions.chooseRevision(
                        db,
                        d.id,
                        docs.map((x) => x.id),
                      ),
                    )
                  }
                />
              )),
            )}
        </>
      );
      break;
    }
    case 'F':
    case 'G':
    case 'H': {
      const issue = item.issues[0]!;
      const d = subject!;
      if (item.kind === 'F') {
        title = t('review.kinds.F.title');
        body = (
          <>
            {what(
              t('review.kinds.F.what', {
                file: d.fileName,
                page: row?.source?.page ?? 1,
                symbol: row?.symbol,
                orderId: row?.orderId,
              }),
            )}
            {files([{ doc: d }])}
            <Section title={t('review.sections.evidence')} testId="evidence">
              <ul className="space-y-1 text-sm">
                {item.issues.map((i, n) => (
                  <li key={n} className="num rounded-lg bg-muted px-3 py-2">
                    {t('review.kinds.F.formula', {
                      expected: formatDec(i.details?.expected),
                      printed: formatDec(i.details?.printed),
                      diff: i.details?.diff ?? '',
                      ccy: /THB/.test(i.message) ? 'THB' : (row?.currency ?? ''),
                    })}
                  </li>
                ))}
              </ul>
              {d.bytes && row && (
                <Button size="sm" variant="secondary" onClick={() => openDoc(d, row)}>
                  {t('review.file.openPdf')}
                </Button>
              )}
            </Section>
            {effect(t('review.effect.countedAsPrinted'))}
          </>
        );
      } else if (item.kind === 'G') {
        title = t('review.kinds.G.title');
        const key = issue.rule === 'V3' ? 'whatBuy' : issue.rule === 'V3b' ? 'whatSell' : 'whatFee';
        body = (
          <>
            {what(
              t(`review.kinds.G.${key}`, {
                file: d.fileName,
                sum: formatDec(issue.details?.sum),
                printed: formatDec(issue.details?.printed ?? issue.details?.expected),
                diff: issue.details?.diff ?? '',
              }),
            )}
            {files([{ doc: d }])}
            <Section title={t('review.kinds.G.rowsTitle')}>
              <ul className="divide-y rounded-lg border text-sm">
                {(d.parsedRows ?? []).map((r) => (
                  <li key={r.id} className="num flex justify-between gap-2 px-3 py-1.5">
                    <span>
                      {r.orderId} · {r.type} {r.symbol}
                      {r.manualOverride && (
                        <Badge className="ml-1" tone="info">
                          ✎
                        </Badge>
                      )}
                    </span>
                    <span className="num">{formatDec(r.total.thb)} THB</span>
                  </li>
                ))}
              </ul>
            </Section>
            {effect(t('review.effect.countedAsPrinted'))}
          </>
        );
      } else {
        title = t('review.kinds.H.title');
        const ruleText = ['V1', 'V5', 'V6'].includes(issue.rule)
          ? t(`review.kinds.H.${issue.rule}`, {
              unitPrice: row?.unitPrice,
              gross: row?.gross.ccy,
              impliedFx: row?.impliedFx ?? issue.details?.impliedFx,
              fxNote: issue.details?.fxNote ?? d.fxNote?.rate,
              settlementDate: formatDate(row?.settlementDate, locale),
              tradeDate: formatDate(row?.tradeDate, locale),
            })
          : t('review.kinds.H.other', { message: issue.message });
        const where = row
          ? t('review.kinds.H.where', { file: d.fileName, symbol: row.symbol, orderId: row.orderId })
          : t('review.kinds.H.whereDoc', { file: d.fileName });
        body = (
          <>
            {what(`${where}: ${ruleText}`)}
            {files([{ doc: d }])}
            {effect(t('review.effect.countedAsPrinted'))}
          </>
        );
      }
      if (!item.handled) {
        body = (
          <>
            {body}
            {form ? (
              <RowForm
                doc={d}
                {...(form === 'edit' && row ? { row } : {})}
                onCancel={() => setForm(null)}
                onSave={(v) =>
                  void run(() => ('edit' in v ? actions.editRow(db, d, row!.id, v.edit) : actions.addRow(db, d, v.add)))
                }
              />
            ) : (
              actionsBox(
                <>
                  {item.kind !== 'G' && row && (
                    <Action
                      variant="primary"
                      testId="action-edit"
                      label={t('review.kinds.F.edit')}
                      help={t('review.kinds.F.editHelp')}
                      disabled={busy}
                      onClick={() => setForm('edit')}
                    />
                  )}
                  {item.kind === 'G' && (
                    <Action
                      variant="primary"
                      testId="action-add"
                      label={t('review.kinds.G.addRow')}
                      help={t('review.kinds.G.addRowHelp')}
                      disabled={busy}
                      onClick={() => setForm('add')}
                    />
                  )}
                  <Action
                    testId="action-ack"
                    label={item.kind === 'F' ? t('review.kinds.F.ack') : t('review.kinds.G.ack')}
                    help={item.kind === 'F' ? t('review.kinds.F.ackHelp') : t('review.kinds.G.ackHelp')}
                    disabled={busy}
                    onClick={() => void run(() => actions.acknowledge(db, d, issueKeysOf(item)))}
                  />
                </>,
              )
            )}
          </>
        );
      }
      break;
    }
    case 'I': {
      title = t('review.kinds.I.title');
      const d = subject!;
      const rule = item.issues[0]?.rule ?? 'V8';
      const reason = t(`review.kinds.I.reasons.${rule}`, { defaultValue: item.issues[0]?.message ?? '' });
      body = (
        <>
          {what(t('review.kinds.I.what', { file: d.fileName, reason }))}
          {files([{ doc: d }])}
          {effect(t('review.effect.fileNotCounted'))}
          {!item.handled &&
            (form ? (
              <RowForm
                doc={d}
                onCancel={() => setForm(null)}
                onSave={(v) => 'add' in v && void run(() => actions.addRow(db, d, v.add))}
              />
            ) : (
              actionsBox(
                <>
                  <Action
                    variant="primary"
                    testId="action-add"
                    label={t('review.kinds.I.add')}
                    help={t('review.kinds.I.addHelp')}
                    disabled={busy}
                    onClick={() => setForm('add')}
                  />
                  <Action
                    testId="action-ack"
                    label={t('review.kinds.G.ack')}
                    help={t('review.kinds.G.ackHelp')}
                    disabled={busy}
                    onClick={() => void run(() => actions.acknowledge(db, d, issueKeysOf(item)))}
                  />
                  <Action
                    variant="ghost"
                    label={t('review.kinds.I.ignore')}
                    help={t('review.kinds.I.ignoreHelp')}
                    disabled={busy}
                    onClick={() => void run(() => actions.ignoreFile(db, d.id))}
                  />
                </>,
              )
            ))}
        </>
      );
      break;
    }
    case 'J': {
      const d = subject!;
      const ignored = item.variant === 'IGNORED';
      title = ignored ? t('review.kinds.J.titleIgnored') : t('review.kinds.J.title');
      const text = ignored ? 'whatIgnored' : item.variant === 'UNSUPPORTED' ? 'whatUnsupported' : 'whatNotDime';
      body = (
        <>
          {what(t(`review.kinds.J.${text}`, { file: d.fileName }))}
          {files([{ doc: d }])}
          {effect(t('review.effect.none'))}
          {!ignored &&
            actionsBox(
              <Action
                variant="ghost"
                label={t('review.kinds.J.remove')}
                help={t('review.kinds.J.removeHelp')}
                disabled={busy}
                onClick={() => void run(() => actions.ignoreFile(db, d.id))}
              />,
            )}
        </>
      );
      break;
    }
    case 'K': {
      const d = subject!;
      title = t('review.kinds.K.title');
      const password = item.variant === 'PASSWORD';
      body = (
        <>
          {what(t(password ? 'review.kinds.K.whatPassword' : 'review.kinds.K.whatCorrupt', { file: d.fileName }))}
          {files([{ doc: d }])}
          {effect(t('review.effect.fileNotCounted'))}
          {actionsBox(
            <>
              <Action
                variant="primary"
                testId="action-retry"
                label={password ? t('review.kinds.K.password') : t('review.kinds.K.retry')}
                help={password ? t('review.kinds.K.passwordHelp') : t('review.kinds.K.retryHelp')}
                disabled={busy}
                onClick={() => void run(() => onRetry([d]))}
              />
              <Action
                variant="ghost"
                label={t('review.kinds.K.ignore')}
                help={t('review.kinds.K.ignoreHelp')}
                disabled={busy}
                onClick={() => void run(() => actions.ignoreFile(db, d.id))}
              />
            </>,
          )}
        </>
      );
      break;
    }
  }

  return (
    <article className="space-y-5" aria-labelledby="issue-title" data-testid="issue-detail" data-kind={item.kind}>
      <header className="flex flex-wrap items-center gap-2">
        <h2 id="issue-title" className="text-xl font-semibold">
          {title}
        </h2>
        <Badge tone={item.severity === 'decide' ? 'negative' : item.severity === 'check' ? 'warn' : 'neutral'}>
          {item.handled ? t('review.handled') : t(`review.level.${item.severity}`)}
        </Badge>
      </header>
      {body}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Technical item={item} docs={docs} />
    </article>
  );
}
