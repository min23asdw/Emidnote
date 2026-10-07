import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import Decimal from 'decimal.js';
import { getDb } from '@/db/dexie';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { usePrefs } from '@/app/prefs';
import { formatDate } from '@/lib/formatDate';
import { taxTable } from '@/domain/tax/brackets';
import { computeTax } from '@/domain/tax/income';
import type { Allocation, AllocWarning } from '@/domain/tax/allocator';
import type { CashMovement, ManualSplit, PoolKind } from '@/domain/tax/types';
import { deleteMovement, TaxInputError, updateTaxSettings } from './taxStore';
import { MovementForm } from './MovementForm';
import { listedMovements, type TaxData } from './useTaxData';
import { DepositStatements } from './DepositStatements';
import { DepositImport } from './DepositImport';
import { cn } from '@/lib/cn';
import { Field, Note, SaveState, SCROLL_BOX, ScrollBox, SimpleTable, thb, usd, yearLabel } from './ui';

const KINDS: PoolKind[] = ['PRE2024', 'PRINCIPAL', 'DIV', 'INTEREST', 'GAIN'];
const DEC = /^\d*(\.\d*)?$/;
const NUM = /^\d+(\.\d+)?$/;

/** Lists longer than this start folded: 88 outgoing exchanges hid the step's one question (user feedback). */
const LIST_OPEN_MAX = 10;

/**
 * Step 2, in the order a reader needs it (user feedback: "ใช้งานง่าย เข้าใจง่าย"): the one question (did money come
 * home this year?), anything that blocks the figures, where principal came from, then the statements and the list.
 */
export function MovementSection({
  data,
  year,
  broughtHome,
  principalNote,
}: {
  data: TaxData;
  year: number;
  broughtHome: boolean;
  principalNote?: ReactNode;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<CashMovement | 'new' | null>(null);
  const { model } = data;
  const listed = listedMovements(data);
  const byMovement = new Map(model.allocation.allocations.map((a) => [a.movementId, a]));
  // Open when short, when this year has money brought home, or when the user has typed rows of their own to edit.
  const listOpen = listed.length <= LIST_OPEN_MAX || broughtHome || data.raw.movements.length > 0;

  return (
    <div className="space-y-3">
      {!broughtHome && (
        <NoRemittance key={year} year={year} confirmed={data.raw.settings.noRemittanceYears.includes(year)} />
      )}
      <Warnings warnings={model.allocation.warnings} movements={listed} />
      {principalNote}
      {/* M9 (user feedback): the statements are imported here, where they are used. */}
      <DepositStatements data={data} />
      <DepositImport hasStatements={model.deposits.statements.length > 0} />
      {editing === null && (
        <div className="flex flex-wrap items-start gap-2">
          <Button size="sm" onClick={() => setEditing('new')} data-testid="move-add">
            <Plus className="size-4" aria-hidden /> {t('tax.move.add')}
          </Button>
        </div>
      )}
      {editing !== null && (
        <MovementForm
          key={editing === 'new' ? 'new' : editing.id}
          movement={editing === 'new' ? undefined : editing}
          onDone={() => setEditing(null)}
        />
      )}
      {listed.length === 0 ? (
        <p
          className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground"
          data-testid="move-empty"
        >
          {t('tax.move.empty')}
        </p>
      ) : (
        <details open={listOpen} className="group/list rounded-lg border" data-testid="move-list">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 transition-transform group-open/list:rotate-90" aria-hidden />
            {t('tax.move.listToggle', { count: listed.length })}
          </summary>
          <div className="space-y-2 border-t p-3">
            <MovementTable data={data} byMovement={byMovement} onEdit={setEditing} />
          </div>
        </details>
      )}
      <Unmatched data={data} />
    </div>
  );
}

/** "Nothing came home this year": shown at once, saved in the tax settings (the model follows a moment later). */
function NoRemittance({ year, confirmed }: { year: number; confirmed: boolean }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const [checked, setChecked] = useState(confirmed);
  const change = (none: boolean) => {
    setChecked(none);
    void updateTaxSettings(getDb(), (s) => ({
      noRemittanceYears: none
        ? [...new Set([...s.noRemittanceYears, year])].sort()
        : s.noRemittanceYears.filter((y) => y !== year),
    }));
  };
  return (
    <label
      className="flex min-h-11 items-center gap-3 rounded-lg border bg-muted/40 px-3 text-sm font-medium"
      data-testid="no-remittance"
    >
      <input type="checkbox" className="size-5" checked={checked} onChange={(e) => change(e.target.checked)} />
      {t('tax.move.noHome', { year: yearLabel(year, locale) })}
    </label>
  );
}

export function MovementTable({
  data,
  byMovement,
  onEdit,
}: {
  data: TaxData;
  byMovement: Map<string, Allocation>;
  onEdit(m: CashMovement): void;
}) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const manual = data.raw.settings.policy === 'MANUAL';
  const listed = listedMovements(data);
  const fxText = (m: CashMovement, a: Allocation | undefined) =>
    a
      ? `${new Decimal(a.fx).toFixed(4)} ${a.fxSource === 'MOVEMENT' ? '' : `(${t(`tax.fxSource.${a.fxSource}`)})`}`
      : (m.fx ?? '–');
  // M9: rows read from a deposit statement change only with the statement, so they have no edit or delete.
  const actions = (m: CashMovement) =>
    m.source === 'PARSED' ? (
      <Badge tone="neutral" title={m.evidenceRef}>
        {t('tax.deposit.badge')}
      </Badge>
    ) : (
      <>
        <Button variant="ghost" size="sm" aria-label={t('tax.move.edit')} onClick={() => onEdit(m)}>
          <Pencil className="size-4" aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t('tax.form.remove')}
          onClick={() => void deleteMovement(getDb(), m.id)}
        >
          <Trash2 className="size-4" aria-hidden />
        </Button>
      </>
    );
  return (
    <>
      <p className="text-sm text-muted-foreground" data-testid="move-count">
        {t('tax.move.count', { count: listed.length })}
      </p>
      {/* Phones: one card per movement, so the actions are never scrolled off-screen (audit). */}
      <ScrollBox label={t('tax.move.listLabel')} className="sm:hidden">
        <ul className="space-y-2" data-testid="move-cards">
          {listed.map((m) => {
            const a = byMovement.get(m.id);
            return (
              <li key={m.id} className="space-y-2 rounded-lg border bg-background p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-medium">{t(`tax.kind.${m.kind}`)}</div>
                    <div className="text-xs text-muted-foreground">{formatDate(m.date, locale)}</div>
                  </div>
                  <div className="flex shrink-0">{actions(m)}</div>
                </div>
                <div className="num flex flex-wrap gap-x-4 gap-y-1">
                  {m.amountUSD && <span>{usd(m.amountUSD)}</span>}
                  {m.amountTHB && <span>{thb(m.amountTHB)}</span>}
                  {(a || m.fx) && (
                    <span className="text-muted-foreground">
                      {t('tax.move.fxShort')} {fxText(m, a)}
                    </span>
                  )}
                  {a?.remittance && <Badge tone="info">{t('tax.move.remittance')}</Badge>}
                </div>
                {a && <Parts a={a} />}
                {a && manual && <ManualSplitEditor movementId={m.id} split={data.raw.settings.manual[m.id]} />}
              </li>
            );
          })}
        </ul>
      </ScrollBox>
      {/* The list scrolls in its own box under a header that stays put (user feedback: 88 rows took ~3 screens). */}
      <div
        role="region"
        aria-label={t('tax.move.listLabel')}
        tabIndex={0}
        className={cn(
          'hidden rounded-lg border focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:block',
          SCROLL_BOX,
        )}
        data-testid="move-table"
      >
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-muted text-xs text-muted-foreground">
            <tr>
              {[t('tax.move.date'), t('tax.move.kind'), 'USD', 'THB', t('tax.move.fxShort'), ''].map((h, i) => (
                <th
                  key={i}
                  scope="col"
                  className={i < 2 ? 'px-3 py-2 text-left font-medium' : 'px-3 py-2 text-right font-medium'}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {listed.map((m) => {
              const a = byMovement.get(m.id);
              return (
                <Fragment key={m.id}>
                  <tr data-testid={`move-row-${m.id}`}>
                    <td className="px-3 py-1.5 whitespace-nowrap">{formatDate(m.date, locale)}</td>
                    <td className="px-3 py-1.5">
                      {t(`tax.kind.${m.kind}`)}
                      {a?.remittance && (
                        <Badge tone="info" className="ml-2">
                          {t('tax.move.remittance')}
                        </Badge>
                      )}
                    </td>
                    <td className="num px-3 py-1.5 text-right">{m.amountUSD ? usd(m.amountUSD) : '–'}</td>
                    <td className="num px-3 py-1.5 text-right">{m.amountTHB ? thb(m.amountTHB) : '–'}</td>
                    <td className="num px-3 py-1.5 text-right">{fxText(m, a)}</td>
                    <td className="px-1 py-1 text-right whitespace-nowrap">{actions(m)}</td>
                  </tr>
                  {a && (
                    <tr className="bg-muted/30">
                      <td colSpan={6} className="px-3 py-2">
                        <Parts a={a} />
                        {manual && <ManualSplitEditor movementId={m.id} split={data.raw.settings.manual[m.id]} />}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Parts({ a }: { a: Allocation }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  return (
    <ul className="flex flex-wrap gap-2 text-xs" data-testid={`parts-${a.movementId}`}>
      {a.parts.map((p) => (
        <li key={p.poolId} className="rounded-full border bg-background px-2 py-1">
          {t(`tax.pool.${p.kind}`)}
          {p.sourceYear ? ` ${yearLabel(p.sourceYear, locale)}` : ''}: <span className="num">{usd(p.usd)}</span>
          {a.remittance && <span className="num"> · {thb(p.kind === 'DIV' ? (p.grossTHB ?? p.thb) : p.thb)}</span>}
          {' · '}
          <span className={p.taxable ? 'font-semibold text-negative' : 'text-positive'}>
            {p.taxable ? t('tax.part.taxable') : t(`tax.exempt.${p.exempt}`)}
          </span>
        </li>
      ))}
      {new Decimal(a.shortfallUSD).gt(0) && (
        <li className="rounded-full bg-danger/10 px-2 py-1 font-medium">
          {t('tax.part.shortfall', { usd: usd(a.shortfallUSD) })}
        </li>
      )}
    </ul>
  );
}

function ManualSplitEditor({ movementId, split }: { movementId: string; split: ManualSplit | undefined }) {
  const { t } = useTranslation();
  const [v, setV] = useState<ManualSplit>(split ?? {});
  const [state, setState] = useState<'idle' | 'saved' | 'error'>('idle');
  const save = async () => {
    const entries = Object.entries(v).filter(([, x]) => x !== undefined && x !== '');
    if (entries.some(([, x]) => !NUM.test(x!))) return setState('error');
    try {
      const clean = Object.fromEntries(entries.filter(([, x]) => new Decimal(x!).gt(0)));
      // Only this movement's split, merged inside one transaction (audit: concurrent saves lost updates).
      await updateTaxSettings(getDb(), (s) => ({ manual: { ...s.manual, [movementId]: clean } }));
      setState('saved');
    } catch (e) {
      if (!(e instanceof TaxInputError)) throw e;
      setState('error');
    }
  };
  return (
    <div className="mt-2 flex flex-wrap items-end gap-2" data-testid={`manual-${movementId}`}>
      {KINDS.map((k) => (
        <Field
          key={k}
          className="w-28"
          label={t(`tax.pool.${k}`)}
          inputMode="decimal"
          value={v[k] ?? ''}
          onChange={(e) => DEC.test(e.target.value) && setV({ ...v, [k]: e.target.value })}
        />
      ))}
      <Button size="sm" variant="secondary" onClick={() => void save()}>
        {t('tax.form.save')}
      </Button>
      <SaveState state={state} />
    </div>
  );
}

const WARN_TONE: Record<AllocWarning['kind'], 'danger' | 'warn'> = {
  SHORTFALL: 'danger',
  FX_MISSING: 'danger',
  NO_AMOUNT: 'warn',
  MANUAL_EXCEEDS: 'warn',
  MANUAL_INCOMPLETE: 'warn',
};

export function Warnings({
  warnings,
  movements,
}: {
  warnings: readonly AllocWarning[];
  movements: readonly CashMovement[];
}) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  if (warnings.length === 0) return null;
  const dateOf = (id: string) => formatDate(movements.find((m) => m.id === id)?.date, locale);
  return (
    <div className="space-y-2" data-testid="alloc-warnings">
      {warnings.map((w, i) => (
        <Note key={i} tone={WARN_TONE[w.kind]}>
          {t(`tax.warn.${w.kind}`, {
            date: dateOf(w.movementId),
            usd: 'usd' in w ? usd(w.usd) : '',
            kind: 'kindName' in w ? t(`tax.pool.${w.kindName}`) : '',
          })}
        </Note>
      ))}
    </div>
  );
}

/** Spec §7.3: every policy side by side for the chosen year, with the extra tax each one implies. */
export function PolicyComparison({ data, year }: { data: TaxData; year: number }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const record = data.model.years.find((y) => y.year === year)?.record;
  const rows = useMemo(
    () =>
      data.model.comparison.map((r) => {
        const y = r.byYear.find((b) => b.year === year);
        const tax = record
          ? computeTax({
              table: taxTable(year).table,
              otherIncome: record.otherIncome,
              deductions: record.deductions,
              gainSection: data.raw.settings.gainSection,
              foreign: y ?? { gainTHB: '0', dividendGrossTHB: '0', dividendWhtTHB: '0', interestTHB: '0' },
            })
          : null;
        return { policy: r.policy, y, tax };
      }),
    [data, year, record],
  );
  if (!data.model.allocation.byYear.some((y) => y.year === year)) {
    return (
      <Card>
        <CardTitle>{t('tax.compare.title', { year: yearLabel(year, locale) })}</CardTitle>
        <p className="mt-2 text-sm text-muted-foreground">{t('tax.compare.none')}</p>
      </Card>
    );
  }
  return (
    <Card className="space-y-3">
      <CardTitle>{t('tax.compare.title', { year: yearLabel(year, locale) })}</CardTitle>
      <SimpleTable
        testId="policy-compare"
        head={[
          t('tax.compare.policy'),
          t('tax.compare.exempt'),
          t('tax.compare.gain'),
          t('tax.compare.dividend'),
          t('tax.compare.delta'),
        ]}
        rows={rows.map(({ policy, y, tax }) => [
          <span key="p" className={policy === data.raw.settings.policy ? 'font-semibold' : ''}>
            {t(`tax.policy.${policy}`)}{' '}
            {policy === data.raw.settings.policy && <Badge tone="positive">{t('tax.compare.chosen')}</Badge>}
          </span>,
          thb(y ? new Decimal(y.principalTHB).plus(y.pre2024THB).toFixed() : '0'),
          thb(y?.gainTHB ?? '0'),
          thb(y?.dividendGrossTHB ?? '0'),
          thb(tax?.foreignDeltaTax ?? '0'),
        ])}
      />
      <p className="text-xs text-muted-foreground">{t('tax.compare.note')}</p>
    </Card>
  );
}

export function Pools({ data }: { data: TaxData }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const pools = data.model.allocation.pools;
  if (pools.length === 0) return null;
  return (
    <Card className="space-y-3">
      <CardTitle>{t('tax.pools.title')}</CardTitle>
      <SimpleTable
        testId="pool-table"
        head={[t('tax.pools.pool'), t('tax.pools.in'), t('tax.pools.out'), t('tax.pools.loss'), t('tax.pools.balance')]}
        rows={pools.map((p) => [
          `${t(`tax.pool.${p.kind}`)}${p.year ? ` ${yearLabel(p.year, locale)}` : ''}`,
          usd(p.inUSD),
          usd(p.outUSD),
          usd(p.lossUSD),
          usd(p.balanceUSD),
        ])}
      />
      <p className="text-xs text-muted-foreground">{t('tax.pools.note')}</p>
    </Card>
  );
}

/** Sales with no purchase in the documents (DECISIONS M4): their cost has to come from the user. */
export function Unmatched({ data }: { data: TaxData }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const list = data.model.ledger.unmatched.filter((u) => u.market === 'OFFSHORE');
  const [costs, setCosts] = useState<Record<string, string>>(data.raw.settings.unmatchedCostUSD);
  const [state, setState] = useState<'idle' | 'saved' | 'error'>('idle');
  if (list.length === 0) return null;
  const save = async () => {
    const entries = Object.entries(costs).filter(([, v]) => v !== '');
    if (entries.some(([, v]) => !NUM.test(v))) return setState('error');
    try {
      // Only the sales listed here; other entries stay as they are in storage.
      const mine = new Set(list.map((u) => u.txId));
      await updateTaxSettings(getDb(), (s) => ({
        unmatchedCostUSD: {
          ...Object.fromEntries(Object.entries(s.unmatchedCostUSD).filter(([k]) => !mine.has(k))),
          ...Object.fromEntries(entries.filter(([k]) => mine.has(k))),
        },
      }));
      setState('saved');
    } catch (e) {
      if (!(e instanceof TaxInputError)) throw e;
      setState('error');
    }
  };
  return (
    <Card className="space-y-3" data-testid="unmatched-card">
      <CardTitle>{t('tax.unmatched.title')}</CardTitle>
      <p className="text-sm text-muted-foreground">{t('tax.unmatched.intro')}</p>
      {list.map((u) => (
        <div key={u.txId} className="grid grid-cols-[1fr_10rem] items-end gap-3">
          <div className="text-sm">
            <div className="font-medium">
              {u.symbol} · {formatDate(u.sellDate, locale)}
            </div>
            <div className="num text-xs text-muted-foreground">
              {t('tax.unmatched.units', { units: u.units })} · {usd(u.proceedsCcy)}
            </div>
          </div>
          <Field
            label={t('tax.unmatched.cost')}
            inputMode="decimal"
            value={costs[u.txId] ?? ''}
            onChange={(e) => DEC.test(e.target.value) && setCosts({ ...costs, [u.txId]: e.target.value })}
          />
        </div>
      ))}
      <div className="flex items-center gap-3">
        <Button variant="secondary" onClick={() => void save()}>
          {t('tax.form.save')}
        </Button>
        <SaveState state={state} />
      </div>
    </Card>
  );
}
