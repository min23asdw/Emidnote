import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Card, CardTitle } from '@/components/ui/card';
import { usePrefs } from '@/app/prefs';
import { formatDate } from '@/lib/formatDate';
import type { CrossChecks } from '@/domain/checks';
import type { MonthStatus } from '@/domain/checks/cashCheck';
import type { HoldingFinding, SplitRatio } from '@/domain/checks/holdingsCheck';
import type { TaxData } from './useTaxData';
import { AnnualCard } from './AnnualCard';
import { getDb } from '@/db/dexie';
import { actionId } from '@/domain/corporateActions';
import { updateTaxSettings } from './taxStore';
import { Note, SimpleTable, usd } from './ui';

const TONE: Record<MonthStatus, BadgeTone> = { ok: 'positive', timing: 'info', gap: 'negative', uncovered: 'neutral' };

/**
 * M9: the five cross-checks between confirmation notes, monthly statements and KKP deposit statements. Read-only:
 * nothing here changes a tax figure; each finding says what to look at.
 */
export function CrossChecksTab({ data, year }: { data: TaxData; year: number }) {
  const { t } = useTranslation();
  const c = data.model.crossChecks;
  return (
    <div className="space-y-4" data-testid="checks">
      <p className="text-sm text-muted-foreground">{t('tax.checks.intro')}</p>
      {/* M9 order (user feedback): what monthly statements alone can check first; the KKP statements are optional. */}
      <HoldingsSection c={c} data={data} />
      <h3 className="pt-2 text-base font-semibold">{t('tax.checks.optionalTitle')}</h3>
      <p className="text-sm text-muted-foreground" data-testid="checks-optional">
        {t('tax.checks.optionalIntro')}
      </p>
      <CashSection c={c} />
      <ContinuitySection c={c} hasDeposits={data.model.deposits.statements.length > 0} />
      <RatesSection c={c} />
      <TopUpsSection c={c} hasDeposits={data.model.deposits.statements.length > 0} />
      {/* M9: was its own tool tab (user feedback: seven tabs overflowed). */}
      <h3 className="pt-2 text-base font-semibold">{t('tax.checks.annualTitle')}</h3>
      <AnnualCard data={data} year={year} />
    </div>
  );
}

function Section({ n, title, testId, children }: { n: number; title: string; testId: string; children: ReactNode }) {
  return (
    <Card className="space-y-3" data-testid={testId}>
      <CardTitle>
        {n}. {title}
      </CardTitle>
      {children}
    </Card>
  );
}

function CashSection({ c }: { c: CrossChecks }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const [all, setAll] = useState(false);
  const months = c.cash.months;
  const covered = months.filter((m) => m.covered);
  const shown = all ? months : covered;
  const firstCovered = covered[0];
  return (
    <Section n={2} title={t('tax.checks.cash.title')} testId="checks-cash">
      <p className="text-sm text-muted-foreground">{t('tax.checks.cash.intro')}</p>
      {months.length === 0 ? (
        <Note>{t('tax.checks.cash.none')}</Note>
      ) : (
        <>
          {covered.length === 0 && <Note>{t('tax.checks.cash.noCoverage')}</Note>}
          {shown.length > 0 && (
            <SimpleTable
              testId="checks-cash-table"
              head={[
                t('tax.checks.cash.month'),
                t('tax.checks.cash.trades'),
                t('tax.checks.cash.in'),
                t('tax.checks.cash.change'),
                t('tax.checks.cash.dividends'),
                t('tax.checks.cash.after'),
                '',
              ]}
              rows={shown.map((m) => [
                formatDate(m.to, locale),
                usd(m.tradesUSD),
                m.covered ? usd(m.moneyInUSD) : '–',
                usd(m.cashChangeUSD),
                usd(m.dividendsGrossUSD),
                usd(m.afterDividendsUSD),
                <Badge key="s" tone={TONE[m.status]}>
                  {t(`tax.checks.cash.status.${m.status}`)}
                </Badge>,
              ])}
            />
          )}
          {months.length > covered.length && (
            <button type="button" className="text-sm text-primary underline" onClick={() => setAll(!all)}>
              {all ? t('tax.checks.cash.coveredOnly') : t('tax.checks.cash.showAll', { count: months.length })}
            </button>
          )}
          {covered.some((m) => m.status === 'gap') && (
            <Note tone="warn" testId="checks-cash-gap">
              {firstCovered?.status === 'gap' ? t('tax.checks.cash.gapFirst') : t('tax.checks.cash.gap')}
            </Note>
          )}
          <p className="text-xs text-muted-foreground">{t('tax.checks.cash.how')}</p>
        </>
      )}
    </Section>
  );
}

const ratio = (s: SplitRatio) => `${s.from}:${s.to}`;

function HoldingsSection({ c, data }: { c: CrossChecks; data: TaxData }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const h = c.holdings;
  const applied = new Map(data.model.corporateActions.map((a) => [a.id, a]));
  const ignored = new Set(data.raw.settings.ignoredCorporateActions);
  const toggle = (id: string, off: boolean) =>
    void updateTaxSettings(getDb(), (s) => ({
      ignoredCorporateActions: off
        ? [...new Set([...s.ignoredCorporateActions, id])]
        : s.ignoredCorporateActions.filter((x) => x !== id),
    }));
  const clean = h.months.filter((m) => m.matched === m.symbols).length;
  const when = (f: HoldingFinding) => `${formatDate(f.from, locale)} – ${formatDate(f.to, locale)}`;
  const line = (f: HoldingFinding): string => {
    switch (f.kind) {
      case 'SPLIT':
        return t(f.split.from > f.split.to ? 'tax.checks.holdings.reverseSplit' : 'tax.checks.holdings.split', {
          symbol: f.symbol,
          ratio: ratio(f.split),
          before: f.before,
          after: f.after,
        });
      case 'RENAME':
        return t(f.split ? 'tax.checks.holdings.renameSplit' : 'tax.checks.holdings.rename', {
          old: f.oldSymbol,
          new: f.newSymbol,
          shares: f.shares,
          ratio: f.split ? ratio(f.split) : '',
        });
      case 'GONE':
        return t('tax.checks.holdings.gone', { symbol: f.symbol, shares: f.shares });
      case 'STATEMENT_ONLY':
        return t('tax.checks.holdings.statementOnly', { symbol: f.symbol, shares: f.shares });
      case 'DIFFERENT':
        return t('tax.checks.holdings.different', {
          symbol: f.symbol,
          statement: f.statementShares,
          ledger: f.ledgerShares,
        });
    }
  };
  return (
    <Section n={1} title={t('tax.checks.holdings.title')} testId="checks-holdings">
      <p className="text-sm text-muted-foreground">{t('tax.checks.holdings.intro')}</p>
      {h.months.length === 0 ? (
        <Note>{t('tax.checks.holdings.none')}</Note>
      ) : (
        <p className="text-sm" data-testid="checks-holdings-summary">
          {t('tax.checks.holdings.summary', { clean, months: h.months.length, findings: h.findings.length })}
        </p>
      )}
      {h.findings.length > 0 && (
        <>
          <ul className="space-y-1 text-sm" data-testid="checks-holdings-findings">
            {h.findings.map((f, i) => (
              // Badge | text and dates | state, in fixed columns so every state lines up (user feedback); stacked on phones.
              <li
                key={i}
                className="grid gap-x-3 gap-y-1 rounded-lg border bg-background px-3 py-2 sm:grid-cols-[8rem_1fr_auto] sm:items-center"
              >
                <span>
                  <Badge tone={f.kind === 'DIFFERENT' ? 'negative' : 'warn'} className="whitespace-nowrap">
                    {t(`tax.checks.holdings.kind.${f.kind}`)}
                  </Badge>
                </span>
                <span className="min-w-0">
                  <span className="block">{line(f)}</span>
                  <span className="block text-xs text-muted-foreground">{when(f)}</span>
                </span>
                <ActionState
                  id={actionId(f)}
                  applies={f.kind === 'SPLIT' || f.kind === 'RENAME'}
                  applied={applied.get(actionId(f))?.date}
                  ignored={ignored.has(actionId(f))}
                  onToggle={toggle}
                />
              </li>
            ))}
          </ul>
          {h.findings.some((f) => f.kind === 'SPLIT' || f.kind === 'RENAME') && (
            <Note testId="checks-holdings-impact">{t('tax.checks.holdings.applied')}</Note>
          )}
          {h.findings.some((f) => f.kind === 'GONE' || f.kind === 'STATEMENT_ONLY' || f.kind === 'DIFFERENT') && (
            <Note tone="warn">{t('tax.checks.holdings.notApplied')}</Note>
          )}
        </>
      )}
    </Section>
  );
}

/** Applied (with its date) or turned off, with the button to switch; nothing for kinds that are not applied. */
function ActionState(p: {
  id: string;
  applies: boolean;
  applied: string | undefined;
  ignored: boolean;
  onToggle(id: string, off: boolean): void;
}) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  if (!p.applies) return null;
  return (
    <span className="flex flex-wrap items-center gap-2 sm:justify-end" data-testid="action-state">
      {p.ignored ? (
        <Badge tone="neutral">{t('tax.checks.holdings.off')}</Badge>
      ) : (
        p.applied && (
          <Badge tone="positive">{t('tax.checks.holdings.on', { date: formatDate(p.applied, locale) })}</Badge>
        )
      )}
      <button
        type="button"
        className="min-h-9 text-xs text-primary underline"
        onClick={() => p.onToggle(p.id, !p.ignored)}
        data-testid="action-toggle"
      >
        {p.ignored ? t('tax.checks.holdings.turnOn') : t('tax.checks.holdings.turnOff')}
      </button>
    </span>
  );
}

function ContinuitySection({ c, hasDeposits }: { c: CrossChecks; hasDeposits: boolean }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const { issues, uncovered } = c.continuity;
  const span = (x: { from: string; to: string }) => `${formatDate(x.from, locale)} – ${formatDate(x.to, locale)}`;
  const product = (p: 'SAVE' | 'FCD') => (p === 'SAVE' ? 'Dime! Save' : 'Dime! FCD');
  return (
    <Section n={3} title={t('tax.checks.continuity.title')} testId="checks-continuity">
      {!hasDeposits ? (
        <Note>{t('tax.checks.needDeposits')}</Note>
      ) : (
        <>
          {issues.length === 0 ? (
            <p className="text-sm text-positive">{t('tax.checks.continuity.ok')}</p>
          ) : (
            issues.map((x, i) => (
              <Note key={i} tone="warn">
                {x.kind === 'GAP'
                  ? t('tax.checks.continuity.gap', { product: product(x.product), span: span(x) })
                  : t('tax.checks.continuity.break', {
                      product: product(x.product),
                      date: formatDate(x.to, locale),
                      closing: x.closing,
                      opening: x.opening,
                    })}
              </Note>
            ))
          )}
          {uncovered.length > 0 && (
            <Note testId="checks-uncovered">
              {t('tax.checks.continuity.uncovered', { spans: uncovered.map(span).join(', ') })}
            </Note>
          )}
        </>
      )}
    </Section>
  );
}

function RatesSection({ c }: { c: CrossChecks }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const rows = c.rates.filter((r) => r.diffPct !== undefined);
  const flagged = c.rates.filter((r) => r.flagged);
  const pcts = rows.map((r) => Number(r.diffPct));
  return (
    <Section n={4} title={t('tax.checks.rates.title')} testId="checks-rates">
      <p className="text-sm text-muted-foreground">{t('tax.checks.rates.intro')}</p>
      {rows.length === 0 ? (
        <Note>{t('tax.checks.rates.none')}</Note>
      ) : (
        <p className="text-sm" data-testid="checks-rates-summary">
          {t('tax.checks.rates.summary', {
            count: rows.length,
            min: Math.min(...pcts).toFixed(2),
            max: Math.max(...pcts).toFixed(2),
            flagged: flagged.length,
          })}
        </p>
      )}
      {flagged.map((r, i) => (
        <Note key={i} tone="warn">
          {t('tax.checks.rates.flag', {
            date: formatDate(r.date, locale),
            kind: t(`tax.checks.rates.kind.${r.kind}`),
            rate: r.rate,
            bot: r.bot,
            pct: r.diffPct,
          })}
        </Note>
      ))}
    </Section>
  );
}

function TopUpsSection({ c, hasDeposits }: { c: CrossChecks; hasDeposits: boolean }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const { unused, short } = c.topUps;
  return (
    <Section n={5} title={t('tax.checks.topups.title')} testId="checks-topups">
      <p className="text-sm text-muted-foreground">{t('tax.checks.topups.intro')}</p>
      {!hasDeposits ? (
        <Note>{t('tax.checks.needDeposits')}</Note>
      ) : unused.length === 0 && short.length === 0 ? (
        <p className="text-sm text-positive">{t('tax.checks.topups.ok')}</p>
      ) : (
        <>
          {short.map((s, i) => (
            <Note key={`s${i}`} tone="warn" testId="checks-short">
              {t('tax.checks.topups.short', {
                span:
                  s.from === s.to
                    ? formatDate(s.from, locale)
                    : `${formatDate(s.from, locale)} – ${formatDate(s.to, locale)}`,
                usd: usd(s.maxUSD),
              })}
            </Note>
          ))}
          {unused.map((u, i) => (
            <Note key={`u${i}`} tone="warn">
              {t('tax.checks.topups.unused', { date: formatDate(u.date, locale), usd: usd(u.usd) })}
            </Note>
          ))}
        </>
      )}
    </Section>
  );
}
