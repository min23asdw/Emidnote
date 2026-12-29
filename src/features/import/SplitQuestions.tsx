import { Fragment, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { SplitPriceFetch } from './SplitPriceFetch';
import { useTranslation } from 'react-i18next';
import Decimal from 'decimal.js';
import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import type { PdfTarget } from '@/features/review/PdfPreview';
import { usePasswordPrompt } from '@/features/review/usePasswordPrompt';
import { PasswordDialog } from './PasswordDialog';
import { cn } from '@/lib/cn';
import { getDb, type EmidDB } from '@/db/dexie';
import {
  answerId,
  reverseAnswerId,
  parseRatioKey,
  ratioKeyFromText,
  ratioKeyOf,
  reverseAccepts,
  sameRatio,
  SHARES_MATCH_TOL,
  splitAccepts,
  splitDayRange,
  splitGaps,
  splitTradeDays,
  priceBreak,
  splitFit,
  splitQuestions,
  type SplitQuestion,
} from '@/domain/corporateActions';
import type { Transaction } from '@/domain/types';
import { readTaxSettings, updateTaxSettings } from '@/features/tax/taxStore';
import { bumpDataRev } from '@/db/dataRev';
import { readAllSplits } from '@/features/transactions/splitStore';
import { applyTrustedSplits } from '@/features/transactions/trustedSplits';
import { splitsInEffect } from '@/domain/stockSplits';
import { todayBangkok } from '@/domain/tax/w8ben';
import { suggestFromPrices } from '@/domain/priceSplits';
import { exchangeParam, seriesKey } from '@/features/experimental/priceKey';
import { readSeriesMany } from '@/features/experimental/priceStore';

const PdfPreview = lazy(() => import('@/features/review/PdfPreview').then((m) => ({ default: m.PdfPreview })));

/**
 * Weekly closes saved by the Experimental page are raw (not split-adjusted), so a split shows as a fall to about 1/r in
 * one week. A fall that also fits the notes is offered as a suggestion on the card (the user still confirms).
 */
async function withPriceHints(open: SplitQuestion[], transactions: readonly Transaction[]): Promise<SplitQuestion[]> {
  const wanted = open.filter((q) => q.kind === 'SPLIT');
  if (!wanted.length) return open;
  const exchange = new Map<string, string | undefined>();
  for (const t of transactions) if (t.market === 'OFFSHORE') exchange.set(t.symbol, exchangeParam(t.exchangeMic));
  const keys = wanted.flatMap((q) => [
    seriesKey(q.symbol, 'none', exchange.get(q.symbol)),
    seriesKey(q.symbol, 'none'),
  ]);
  const rows = await readSeriesMany(keys);
  const hinted = new Map<SplitQuestion, SplitQuestion>();
  wanted.forEach((q, i) => {
    const series = [rows[i * 2], rows[i * 2 + 1]].find((r) => r && !r.missing && r.rows.length > 1);
    if (!series) return;
    const hint = suggestFromPrices(q, series.rows);
    // Prices saved, but no week where they fell like a split: said on the card, so a fetch never looks like nothing happened.
    hinted.set(q, hint ? { ...q, fromPrices: hint } : { ...q, pricesChecked: true });
  });
  return hinted.size ? open.map((q) => hinted.get(q) ?? q) : open;
}

/**
 * After an import: a sale of more shares than the notes ever bought is usually a stock split the notes don't mention
 * (Dime's confirmations never do), but it can also be a note that wasn't imported. Nothing is guessed: the user, who
 * knows, says whether the stock split and into how many shares. The answer is kept with the turned-off actions.
 */
async function load(db: EmidDB): Promise<SplitQuestion[]> {
  // Splits Massive reported earlier are applied before the questions are worked out, so they are never asked.
  await applyTrustedSplits(db).catch(() => 0);
  // Only the statements are read, not every note: a document row carries its PDF.
  const [transactions, docs, settings] = await Promise.all([
    db.transactions.toArray(),
    db.documents.where('docType').equals('OFFSHORE_MONTHLY_STATEMENT').toArray(),
    readTaxSettings(db),
  ]);
  // Splits the user typed in or Massive reported: they answer a question by themselves, and also raise one when a
  // sale did not exceed the holding but a split fell between the purchase and the sale.
  const known = splitsInEffect(await readAllSplits(db), todayBangkok());
  const open = splitQuestions(
    docs
      .filter((d) => d.docType === 'OFFSHORE_MONTHLY_STATEMENT' && d.statement?.holdings && !d.ignoredAt)
      .map((d) => d.statement!),
    transactions.filter((t) => !t.excludedReason && t.market === 'OFFSHORE'),
    new Set(settings.ignoredCorporateActions),
    known,
  );
  if (!open.length) return open;
  // One of those splits for this symbol that took effect after the first purchase and by the sale day, and fits the
  // notes (covers the sale, agrees with the next statement, and for a sale that did not exceed the holding lands
  // near the sale price), is the answer. It is written like the user's own, so the ledger, the tax pages and the
  // Excel export all see the same cost. Splits are not applied wholesale: the statements already cover the stocks
  // still held, and doing both would count a split twice.
  const auto = open.flatMap((q) => {
    if (q.kind === 'REVERSE') {
      // A reverse split that really happened (to < from, e.g. 10 old became 1) and that makes the shares match the
      // statement answers the question. The answer key is "old per new".
      for (const sp of known) {
        if (sp.symbol !== q.symbol || sp.to >= sp.from || sp.date > q.answerDate) continue;
        if (reverseAccepts(transactions, q, { from: sp.from, to: sp.to }, sp.date)) {
          return [
            { q, key: ratioKeyOf({ from: sp.to, to: sp.from }), day: undefined as string | undefined, reverse: true },
          ];
        }
      }
      return [];
    }
    if (q.kind !== 'SPLIT') return [];
    const first = splitDayRange(q)?.min ?? q.lastBuy;
    for (const sp of known) {
      if (sp.symbol !== q.symbol || sp.to <= sp.from || sp.date <= first || sp.date > q.sellDate) continue;
      if (splitAccepts(q, new Decimal(sp.to).div(sp.from), sp.date))
        return [{ q, key: ratioKeyOf(sp), day: sp.date as string | undefined, reverse: false }];
    }
    return [];
  });
  if (!auto.length) return withPriceHints(open, transactions);
  await updateTaxSettings(db, (s) => ({
    ignoredCorporateActions: [
      ...new Set([
        ...s.ignoredCorporateActions.filter((id) => !auto.some(({ q }) => q.redo === id)),
        ...auto.map(({ q, key, day, reverse }) =>
          reverse ? reverseAnswerId(q.symbol, q.answerDate, key) : answerId(q.symbol, q.sellDate, key, day),
        ),
      ]),
    ],
  }));
  await bumpDataRev(db);
  return withPriceHints(
    open.filter((q) => !auto.some((a) => a.q === q)),
    transactions,
  );
}

/** `db` and `onAnswered` are for the dev playground, which runs on its own throwaway database. */
export function SplitQuestions({ db = getDb(), onAnswered }: { db?: EmidDB; onAnswered?: () => void } = {}) {
  const { t } = useTranslation();
  const [questions, setQuestions] = useState<SplitQuestion[]>([]);
  // The two sides of "old shares became new shares", as typed (the side that is 1 by default is filled in).
  const [n, setN] = useState<Record<string, { a?: string; b?: string }>>({});
  const [days, setDays] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const fmt = useShares();
  const [view, setView] = useState<{ q: SplitQuestion; which: 'sell' | 'buy'; target: PdfTarget | null } | null>(null);
  const { request, answer: answerPassword, getPdfPassword } = usePasswordPrompt();

  // The note a row came from, so the user can read the sale (and the purchase) before saying whether it split.
  const openNote = async (q: SplitQuestion, which: 'sell' | 'buy') => {
    const id = which === 'sell' ? q.sellTxId : q.buyTxId;
    const row = id ? await db.transactions.get(id) : undefined;
    const doc = row ? await db.documents.get(row.documentId) : undefined;
    setView({
      q,
      which,
      target: doc ? { doc, ...(row?.source ? { page: row.source.page, y: row.source.y } : {}) } : null,
    });
  };

  // Tells the playground after every load, including one that answered a question from a known split.
  const told = useRef(onAnswered);
  useEffect(() => {
    told.current = onAnswered;
  });
  const refresh = useCallback(
    () =>
      void load(db).then(
        (q) => {
          setQuestions(q);
          told.current?.();
        },
        () => setQuestions([]),
      ),
    [db],
  );
  useEffect(refresh, [refresh]);

  const answer = async (q: SplitQuestion, to: number | string, day?: string) => {
    setBusy(true);
    try {
      await updateTaxSettings(db, (s) => ({
        ignoredCorporateActions: [
          ...new Set([
            ...s.ignoredCorporateActions.filter((id) => id !== q.redo),
            q.kind === 'REVERSE'
              ? reverseAnswerId(q.symbol, q.answerDate, to)
              : answerId(q.symbol, q.sellDate, to, day),
          ]),
        ],
      }));
      await bumpDataRev(db);
      refresh();
    } finally {
      setBusy(false);
    }
  };

  if (!questions.length) return null;
  // Splits first, reverse splits after, each group under its own heading.
  const ordered = [...questions].sort((a, b) => Number(a.kind === 'REVERSE') - Number(b.kind === 'REVERSE'));
  return (
    <section className="@container mt-5 space-y-3" aria-labelledby="split-q-title" data-testid="split-questions">
      <div>
        <h3 id="split-q-title" className="text-xl font-semibold">
          {t('import.split.title')}
        </h3>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">{t('import.split.intro')}</p>
      </div>
      {questions.some((q) => q.kind === 'SPLIT') && <SplitPriceFetch open={questions} db={db} onFetched={refresh} />}
      <div className="grid gap-3 @3xl:grid-cols-2 @6xl:grid-cols-3">
        {ordered.map((q, i) => {
          const reverse = q.kind === 'REVERSE';
          const key = `${q.kind}|${q.symbol}|${q.answerDate}`;
          const held = new Decimal(q.held);
          const sold = new Decimal(q.sold);
          // "Old shares became new shares": a split starts with 1 old share, a reverse split with 1 new share. A
          // suggestion from the saved prices fills the card in; the user can change it before confirming.
          const impliedKey = q.redoRatio !== undefined ? ratioKeyFromText(String(q.redoRatio)) : null;
          const pre = q.fromPrices ? parseRatioKey(q.fromPrices.key) : impliedKey ? parseRatioKey(impliedKey) : null;
          const oldTxt = n[key]?.a ?? (reverse ? '' : String(pre?.from ?? 1));
          const newTxt = n[key]?.b ?? (reverse ? '1' : pre ? String(pre.to) : '');
          const whole4 = (v: string) => /^\d{1,4}$/.test(v) && Number(v) >= 1;
          const oldN = whole4(oldTxt) ? Number(oldTxt) : 0;
          const newN = whole4(newTxt) ? Number(newTxt) : 0;
          // More shares after a split, fewer after a reverse split.
          const goodSide = reverse ? oldN > newN && newN > 0 : newN > oldN && oldN > 0;
          const splitKey = goodSide
            ? reverse
              ? ratioKeyOf({ to: oldN, from: newN })
              : ratioKeyOf({ to: newN, from: oldN })
            : null;
          const typed = reverse ? oldTxt : newTxt;
          const parsed = splitKey ? parseRatioKey(splitKey) : null;
          const ratio = parsed ? new Decimal(parsed.to).div(parsed.from) : null;
          const whole = !!ratio;
          // A split multiplies only what was bought before it, so the day matters when there is more than one trade
          // day before the sale: the user says when it happened (a purchase after it must not be multiplied).
          const gaps = reverse ? [] : splitGaps(q);
          // One gap (a single purchase day, then the sale): nothing to choose. Otherwise the user says where the split sat.
          const choose = gaps.length >= 2;
          const suggested = q.fromPrices?.day ? (gaps.find((g) => g.day >= q.fromPrices!.day!)?.day ?? '') : '';
          const day = choose ? (days[key] ?? suggested) : (gaps[0]?.day ?? q.sellDate);
          const dayOk = !choose || gaps.some((g) => g.day === day);
          const fit = ratio && dayOk ? splitFit(q, ratio, day) : null;
          // A reverse split has to land on the shares the statement shows (0 when the stock is gone), counting the sale.
          const pb = ratio && dayOk && !reverse ? priceBreak(q, ratio, day) : null;
          const stmt = new Decimal(q.statementShares ?? 0);
          const after = reverse
            ? whole
              ? held.plus(sold).div(ratio!).minus(sold)
              : null
            : fit
              ? new Decimal(fit.before)
              : null;
          const stmtMiss = !!fit && !!ratio && fit.expectedTo !== undefined && !sameRatio(fit.expectedTo, ratio);
          const enough = reverse
            ? !!after && after.minus(stmt).abs().lte(SHARES_MATCH_TOL)
            : !!ratio && dayOk && splitAccepts(q, ratio, day);
          const hint = !typed
            ? null
            : !whole
              ? t(reverse ? 'import.split.hintWholeRev' : 'import.split.hintWhole')
              : reverse
                ? enough
                  ? t('import.split.hintRevOk', { after: fmt(after!.toFixed()) })
                  : t('import.split.hintRevOff', { after: fmt(after!.toFixed()), stmt: fmt(stmt.toFixed()) })
                : !dayOk
                  ? t('import.split.hintPickDay')
                  : !fit
                    ? t('import.split.hintBroken')
                    : !fit.enough
                      ? t('import.split.hintShort', {
                          n: `${newTxt}:${oldTxt}`,
                          after: fmt(fit.before),
                          sold: fmt(q.sold),
                        })
                      : stmtMiss
                        ? t('import.split.hintStmt', { n: fit.expectedTo })
                        : !enough
                          ? t('import.split.hintPrice', { buy: q.partial?.buyPrice, sell: q.partial?.sellPrice })
                          : pb && !pb.ok
                            ? t('import.split.hintContinuity', {
                                before: money2(pb.before),
                                n: ratio ? ratio.toFixed() : '',
                                adjusted: money2(pb.adjusted),
                                after: money2(pb.after),
                              })
                            : t('import.split.hintOk', { after: fmt(fit.before), sold: fmt(q.sold) });
          const first = i === 0 || ordered[i - 1]!.kind !== q.kind;
          return (
            <Fragment key={key}>
              {first && (
                <div className={cn('col-span-full flex items-center gap-3', i > 0 && 'pt-4')}>
                  <h4 className="text-base font-semibold">
                    {reverse ? t('import.split.groupReverse') : t('import.split.groupSplit')}
                  </h4>
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary tabular-nums">
                    {ordered.filter((o) => o.kind === q.kind).length}
                  </span>
                  <span className="h-px flex-1 bg-primary/25" aria-hidden />
                </div>
              )}
              <div className="@container h-full min-w-0">
                <article
                  className="relative grid h-full grid-rows-[auto_1fr] overflow-hidden rounded-card border bg-card shadow-sm @xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] @xl:grid-rows-1"
                  data-testid="split-question"
                  aria-label={q.symbol}
                >
                  <div className="space-y-2 bg-muted/50 px-3 py-2.5 @xl:space-y-3 @xl:p-5">
                    <header className="flex items-center justify-between gap-2">
                      <h4 className="text-xl font-bold tracking-tight @xl:text-2xl">{q.symbol}</h4>
                      <button
                        type="button"
                        onClick={() => void openNote(q, 'sell')}
                        className="flex min-h-10 items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-2.5 text-xs font-semibold text-primary transition hover:bg-primary/15 focus-visible:outline-2 focus-visible:outline-ring @xl:hidden"
                      >
                        <FileText className="size-3.5 shrink-0" aria-hidden />
                        <span>{q.sellDate}</span>
                        <span className="font-normal underline underline-offset-2">{t('import.split.viewNote')}</span>
                      </button>
                    </header>
                    {reverse ? (
                      <p className="text-sm">
                        <span className="font-medium text-primary">{t('import.split.held', { n: fmt(q.held) })}</span>
                        <span className="text-muted-foreground"> · </span>
                        <span className="font-medium">
                          {t('import.split.statementShows', { n: fmt(q.statementShares ?? '0'), date: q.answerDate })}
                        </span>
                      </p>
                    ) : (
                      <Shares held={q.held} sold={q.sold} />
                    )}
                    {q.fromPrices && (
                      <p className="text-sm font-medium text-primary" data-testid="split-price-hint">
                        {t('import.split.priceHint', { week: q.fromPrices.week })}
                      </p>
                    )}
                    {q.pricesChecked && (
                      <p className="text-sm font-medium text-primary" data-testid="split-price-none">
                        {t('import.split.priceNone')}
                      </p>
                    )}
                    {q.partial && (
                      <p className="text-sm text-muted-foreground" data-testid="split-partial">
                        {t(q.partial.known ? 'import.split.partialKnown' : 'import.split.partialNote', {
                          buy: q.partial.buyPrice.replace(/(\.\d{2})\d+$/, '$1'),
                          sell: q.partial.sellPrice.replace(/(\.\d{2})\d+$/, '$1'),
                        })}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col gap-2 px-3 py-2.5 @xl:gap-3 @xl:p-5">
                    <button
                      type="button"
                      onClick={() => void openNote(q, 'sell')}
                      className="hidden min-h-11 w-full items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3 text-sm font-semibold text-primary transition hover:bg-primary/15 focus-visible:outline-2 focus-visible:outline-ring @xl:flex"
                    >
                      <FileText className="size-4 shrink-0" aria-hidden />
                      <span>{t('import.split.soldOn', { date: q.sellDate })}</span>
                      <span className="ml-auto font-normal underline underline-offset-2">
                        {t('import.split.viewNote')}
                      </span>
                    </button>
                    {q.redo && (
                      <p className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-900" data-testid="split-redo">
                        {q.redoWhy === 'STATEMENT'
                          ? t('import.split.redoStatement', { n: q.redoRatio })
                          : t('import.split.redo')}
                      </p>
                    )}
                    {choose && (
                      <fieldset className="space-y-1.5" data-testid="split-gaps">
                        <legend className="mb-1 text-base font-medium">{t('import.split.whichGap')}</legend>
                        {splitTradeDays(q).map((d, i, all) => {
                          const fixed = i === 0 ? 'before' : i === all.length - 1 ? 'after' : null;
                          // Before the split when it fell later than this day; undecided until the user picks.
                          const side = fixed ?? (day ? (d.date >= day ? 'after' : 'before') : null);
                          const nextDay = all[i + 1]?.date;
                          const set = (v: 'before' | 'after') =>
                            setDays({ ...days, [key]: v === 'after' ? d.date : (nextDay ?? d.date) });
                          return (
                            <div
                              key={d.date}
                              className="flex items-center justify-between gap-2 rounded-xl border bg-background px-2.5 py-1.5"
                            >
                              <span className="min-w-0 text-sm">
                                {d.trades.map((tr, k) => (
                                  <span key={k} className="block truncate">
                                    <span className="font-medium">
                                      {t(tr.kind === 'BUY' ? 'import.split.buy' : 'import.split.sell')} {fmt(tr.units)}{' '}
                                      {t('import.split.shares')}
                                    </span>
                                    {tr.px && <span className="num"> · ${money2(tr.px)}</span>}
                                  </span>
                                ))}
                                <span className="block text-xs text-muted-foreground">{d.date}</span>
                              </span>
                              {fixed ? (
                                <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
                                  {t(fixed === 'before' ? 'import.split.beforeSplit' : 'import.split.afterSplit')}
                                </span>
                              ) : (
                                <span className="flex shrink-0 overflow-hidden rounded-lg border" role="group">
                                  {(['before', 'after'] as const).map((v) => (
                                    <button
                                      key={v}
                                      type="button"
                                      aria-pressed={side === v}
                                      onClick={() => set(v)}
                                      className={cn(
                                        'min-h-9 px-2.5 text-xs font-semibold transition',
                                        side === v
                                          ? 'bg-primary text-primary-foreground'
                                          : 'bg-background text-muted-foreground hover:bg-muted',
                                      )}
                                    >
                                      {t(v === 'before' ? 'import.split.beforeSplit' : 'import.split.afterSplit')}
                                    </button>
                                  ))}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </fieldset>
                    )}
                    {choose && splitTradeDays(q).length > 4 && !q.fromPrices && (
                      <p className="text-xs text-muted-foreground" data-testid="split-api-tip">
                        {t('import.split.apiTip')}{' '}
                        <Link to="/experimental" className="underline">
                          {t('dash.priceNotice.link')}
                        </Link>
                      </p>
                    )}
                    <div
                      className="grid grid-cols-[auto_auto_1fr] items-center gap-x-2 gap-y-2 text-base @xl:gap-x-3"
                      role="group"
                      aria-label={reverse ? t('import.split.revBecame') : t('import.split.oneBecame')}
                    >
                      <span className="font-medium">{t('import.split.oldShares')}</span>
                      <input
                        id={`split-${key}`}
                        inputMode="numeric"
                        autoComplete="off"
                        aria-label={t('import.split.oldShares')}
                        className={INPUT}
                        value={oldTxt}
                        placeholder="N"
                        onChange={(e) =>
                          setN({ ...n, [key]: { ...n[key], a: e.target.value.replace(/\D/g, '').slice(0, 4) } })
                        }
                        aria-describedby={`split-hint-${key}`}
                      />
                      <span className="text-muted-foreground">{t('import.split.shares')}</span>
                      <span className="font-medium">{t('import.split.becomes')}</span>
                      <input
                        inputMode="numeric"
                        autoComplete="off"
                        aria-label={t('import.split.newShares')}
                        className={INPUT}
                        value={newTxt}
                        placeholder="N"
                        onChange={(e) =>
                          setN({ ...n, [key]: { ...n[key], b: e.target.value.replace(/\D/g, '').slice(0, 4) } })
                        }
                        aria-describedby={`split-hint-${key}`}
                      />
                      <span className="text-muted-foreground">{t('import.split.shares')}</span>
                    </div>
                    <p
                      id={`split-hint-${key}`}
                      aria-live="polite"
                      className={cn(
                        'text-sm empty:hidden @xl:min-h-5 @xl:empty:block',
                        whole && enough ? (pb && !pb.ok ? 'text-warn' : 'text-positive') : 'text-muted-foreground',
                      )}
                    >
                      {hint}
                    </p>
                    <div className="mt-auto grid grid-cols-2 gap-2 @xl:grid-cols-[3fr_2fr]">
                      <Button
                        size="lg"
                        className="h-11 whitespace-nowrap px-2 text-sm font-semibold @xl:h-12 @xl:px-3 @xl:text-base disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none"
                        disabled={!whole || !enough || busy}
                        onClick={() => void answer(q, splitKey!, choose ? day : undefined)}
                      >
                        {reverse ? t('import.split.yesRev') : t('import.split.yes')}
                      </Button>
                      <Button
                        size="lg"
                        variant="secondary"
                        className="h-11 whitespace-nowrap border bg-transparent px-2 text-sm hover:bg-muted @xl:h-12 @xl:px-3 @xl:text-base"
                        disabled={busy}
                        onClick={() => void answer(q, 0)}
                      >
                        {reverse ? t('import.split.noRev') : t('import.split.no')}
                      </Button>
                    </div>
                  </div>
                </article>
              </div>
            </Fragment>
          );
        })}
      </div>
      <Dialog
        open={view !== null}
        onOpenChange={(open) => !open && setView(null)}
        title={t('import.split.noteTitle', { symbol: view?.q.symbol ?? '' })}
        description={t('import.split.noteHint')}
        className="max-h-[92dvh] max-w-3xl overflow-y-auto p-3 sm:p-5"
      >
        {view && (
          <div className="space-y-3">
            {view.q.buyTxId && (
              <div className="flex gap-1" role="tablist">
                {(['sell', 'buy'] as const).map((w) => (
                  <Button
                    key={w}
                    role="tab"
                    aria-selected={view.which === w}
                    size="sm"
                    variant={view.which === w ? 'primary' : 'secondary'}
                    onClick={() => void openNote(view.q, w)}
                  >
                    {t(w === 'sell' ? 'import.split.tabSell' : 'import.split.tabBuy')}
                  </Button>
                ))}
              </div>
            )}
            {view.target ? (
              <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">…</p>}>
                <PdfPreview
                  key={`${view.target.doc.id}:${view.which}`}
                  target={view.target}
                  getPassword={getPdfPassword}
                  onClose={() => setView(null)}
                  showRowText
                  bodyClassName="max-h-[40dvh]"
                />
              </Suspense>
            ) : (
              <p className="rounded-lg bg-muted p-4 text-sm">{t('import.split.noteMissing')}</p>
            )}
          </div>
        )}
      </Dialog>
      <PasswordDialog request={request} onAnswer={answerPassword} />
    </section>
  );
}

/** Up to this many share tiles are drawn; past that the strip is scaled down and says what a tile stands for. */
const MAX_TILES = 6;

/** A price per share, at most two decimals. */
const money2 = (v: string): string => v.replace(/(\.\d{2})\d+$/, '$1').replace(/\.00$/, '');

const INPUT =
  'h-11 w-16 rounded-xl border-2 bg-background px-2 text-center text-2xl font-bold @xl:h-12 @xl:w-20 tabular-nums outline-none placeholder:font-normal placeholder:text-muted-foreground/40 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring';

/** Share counts as people read them: grouped, and without the trailing zeros the notes print (7 decimals). */
const useShares = () => {
  const { i18n } = useTranslation();
  return (v: string) => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 6 }).format(Number(v));
};

/**
 * What the ledger saw, as tiles: the shares it held (solid), and the shares sold beyond them (dashed, amber). The gap
 * is the whole question, so it is the one thing on the card that is drawn. Once more than {@link MAX_TILES} shares
 * were sold it is one short bar in proportion (300 held, 1,200 sold: a quarter solid), so a big position takes no
 * more room than a small one.
 */
function Shares({ held, sold }: { held: string; sold: string }) {
  const { t } = useTranslation();
  const fmt = useShares();
  const heldN = Number(held);
  const soldN = Number(sold);
  const scaled = soldN > MAX_TILES;
  const total = Math.max(2, Math.ceil(soldN));
  const solid = Math.min(total - 1, Math.max(1, Math.ceil(heldN)));
  // A big position is one short bar split in proportion, so the card stays as small as a card for a few shares.
  const heldPct = Math.min(90, Math.max(10, Math.round((heldN / soldN) * 100)));
  const over = new Decimal(sold).minus(held).toFixed();
  // A sale the holding covered (asked because of its price): there is nothing missing to draw or count.
  if (heldN >= soldN) {
    return (
      <p className="text-sm">
        <span className="font-medium text-primary">{t('import.split.held', { n: fmt(held) })}</span>
        <span className="text-muted-foreground"> · </span>
        <span className="font-medium">{t('import.split.sold', { n: fmt(sold) })}</span>
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 @xl:block @xl:space-y-2">
      {scaled ? (
        <div className="order-2 flex h-7 w-28 shrink-0 gap-0.5 @xl:order-none @xl:h-10 @xl:w-full" aria-hidden>
          <span className="rounded bg-primary @xl:rounded-md" style={{ width: `${heldPct}%` }} />
          <span className="flex-1 rounded border-2 border-dashed border-warn bg-warn/15 @xl:rounded-md" />
        </div>
      ) : (
        <div className="order-2 flex shrink-0 flex-wrap justify-end gap-1 @xl:order-none @xl:gap-1.5" aria-hidden>
          {Array.from({ length: total }, (_, i) => (
            <span
              key={i}
              className={cn(
                'h-7 w-5 rounded @xl:h-10 @xl:w-7 @xl:rounded-md',
                i < solid ? 'bg-primary' : 'border-2 border-dashed border-warn bg-warn/15',
              )}
            />
          ))}
        </div>
      )}
      <div className="min-w-40 flex-1 space-y-1 order-1 @xl:order-none @xl:min-w-0 @xl:space-y-2">
        <p className="text-sm">
          <span className="font-medium text-primary">{t('import.split.held', { n: fmt(held) })}</span>
          <span className="text-muted-foreground"> · </span>
          <span className="font-medium">{t('import.split.sold', { n: fmt(sold) })}</span>
        </p>
        <p className="inline-block rounded-full bg-warn/20 px-2.5 py-0.5 text-xs font-semibold text-foreground @xl:px-3 @xl:py-1 @xl:text-sm">
          {t('import.split.over', { n: fmt(over) })}
        </p>
      </div>
    </div>
  );
}
