import { Fragment, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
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
  SHARES_MATCH_TOL,
  splitQuestions,
  type SplitQuestion,
} from '@/domain/corporateActions';
import { readTaxSettings, updateTaxSettings } from '@/features/tax/taxStore';
import { bumpDataRev } from '@/db/dataRev';
import { readAllSplits } from '@/features/transactions/splitStore';
import { splitsInEffect } from '@/domain/stockSplits';

const PdfPreview = lazy(() => import('@/features/review/PdfPreview').then((m) => ({ default: m.PdfPreview })));

/**
 * After an import: a sale of more shares than the notes ever bought is usually a stock split the notes don't mention
 * (Dime's confirmations never do), but it can also be a note that wasn't imported. Nothing is guessed: the user, who
 * knows, says whether the stock split and into how many shares. The answer is kept with the turned-off actions.
 */
async function load(db: EmidDB): Promise<SplitQuestion[]> {
  // Only the statements are read, not every note: a document row carries its PDF.
  const [transactions, docs, settings] = await Promise.all([
    db.transactions.toArray(),
    db.documents.where('docType').equals('OFFSHORE_MONTHLY_STATEMENT').toArray(),
    readTaxSettings(db),
  ]);
  const open = splitQuestions(
    docs
      .filter((d) => d.docType === 'OFFSHORE_MONTHLY_STATEMENT' && d.statement?.holdings && !d.ignoredAt)
      .map((d) => d.statement!),
    transactions.filter((t) => !t.excludedReason && t.market === 'OFFSHORE'),
    new Set(settings.ignoredCorporateActions),
  );
  if (!open.length) return open;
  // Splits the user typed in or Massive reported answer a question by themselves: one for this symbol that took
  // effect after the last purchase and by the sale day, going 1 → n whole. Those answers are written like the
  // user's own, so the ledger, the tax pages and the Excel export all see the same cost. Splits are not applied
  // wholesale: the statements already cover the stocks still held, and doing both would count a split twice.
  const known = splitsInEffect(
    await readAllSplits(db),
    open.reduce((m, q) => (q.sellDate > m ? q.sellDate : m), ''),
  );
  const auto = open.flatMap((q) => {
    if (q.kind !== 'SPLIT') return [];
    const hit = known.find(
      (s) =>
        s.symbol === q.symbol &&
        s.date > q.lastBuy &&
        s.date <= q.sellDate &&
        s.from === 1 &&
        s.to >= 2 &&
        // A known split that does not cover the sale is not an answer to it.
        new Decimal(q.held).mul(s.to).gte(q.sold),
    );
    return hit ? [{ q, to: hit.to }] : [];
  });
  if (!auto.length) return open;
  await updateTaxSettings(db, (s) => ({
    ignoredCorporateActions: [
      ...new Set([...s.ignoredCorporateActions, ...auto.map(({ q, to }) => answerId(q.symbol, q.sellDate, to))]),
    ],
  }));
  await bumpDataRev(db);
  return open.filter((q) => !auto.some((a) => a.q === q));
}

/** `db` and `onAnswered` are for the dev playground, which runs on its own throwaway database. */
export function SplitQuestions({ db = getDb(), onAnswered }: { db?: EmidDB; onAnswered?: () => void } = {}) {
  const { t } = useTranslation();
  const [questions, setQuestions] = useState<SplitQuestion[]>([]);
  const [n, setN] = useState<Record<string, string>>({});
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

  const answer = async (q: SplitQuestion, to: number) => {
    setBusy(true);
    try {
      await updateTaxSettings(db, (s) => ({
        ignoredCorporateActions: [
          ...new Set([
            ...s.ignoredCorporateActions,
            q.kind === 'REVERSE' ? reverseAnswerId(q.symbol, q.answerDate, to) : answerId(q.symbol, q.sellDate, to),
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
      <div className="grid gap-3 @3xl:grid-cols-2 @6xl:grid-cols-3">
        {ordered.map((q, i) => {
          const reverse = q.kind === 'REVERSE';
          const key = `${q.kind}|${q.symbol}|${q.answerDate}`;
          const text = n[key] ?? '';
          const to = Number(text);
          const held = new Decimal(q.held);
          const sold = new Decimal(q.sold);
          const whole = Number.isInteger(to) && to >= 2;
          // The split has to leave enough shares for the sale it is meant to explain.
          const after = whole ? (reverse ? held.plus(sold).div(to).minus(sold) : held.mul(to)) : null;
          // A reverse split has to land on the shares the statement shows (0 when the stock is gone), counting the sale.
          const stmt = new Decimal(q.statementShares ?? 0);
          const enough = after
            ? reverse
              ? after.minus(stmt).abs().lte(SHARES_MATCH_TOL)
              : after.gte(sold) && (q.expectedTo === undefined || q.expectedTo === to)
            : false;
          const hint = !text
            ? null
            : !whole
              ? t('import.split.hintWhole')
              : reverse
                ? enough
                  ? t('import.split.hintRevOk', { after: fmt(after!.toFixed()) })
                  : t('import.split.hintRevOff', { after: fmt(after!.toFixed()), stmt: fmt(stmt.toFixed()) })
                : !enough && after!.gte(sold) && q.expectedTo !== undefined
                  ? t('import.split.hintStmt', { n: q.expectedTo })
                  : enough
                    ? t('import.split.hintOk', { after: fmt(after!.toFixed()), sold: fmt(q.sold) })
                    : t('import.split.hintShort', { n: to, after: fmt(after!.toFixed()), sold: fmt(q.sold) });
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
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 @xl:block @xl:space-y-3">
                      <label htmlFor={`split-${key}`} className="block text-base font-medium">
                        {reverse ? t('import.split.revBecame') : t('import.split.oneBecame')}
                      </label>
                      <div className="flex items-center gap-3">
                        <input
                          id={`split-${key}`}
                          inputMode="numeric"
                          autoComplete="off"
                          placeholder="N"
                          className="h-11 w-20 rounded-xl border-2 bg-background px-3 text-center text-2xl font-bold @xl:h-14 @xl:w-28 @xl:text-3xl tabular-nums outline-none placeholder:font-normal placeholder:text-muted-foreground/40 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring"
                          value={text}
                          onChange={(e) => setN({ ...n, [key]: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                          aria-describedby={`split-hint-${key}`}
                        />
                        <span className="text-base text-muted-foreground">
                          {reverse ? t('import.split.revSuffix') : t('import.split.shares')}
                        </span>
                      </div>
                    </div>
                    <p
                      id={`split-hint-${key}`}
                      aria-live="polite"
                      className={cn(
                        'text-sm empty:hidden @xl:min-h-5 @xl:empty:block',
                        whole && enough ? 'text-positive' : 'text-muted-foreground',
                      )}
                    >
                      {hint}
                    </p>
                    <div className="mt-auto grid grid-cols-2 gap-2 @xl:grid-cols-[3fr_2fr]">
                      <Button
                        size="lg"
                        className="h-11 whitespace-nowrap px-2 text-sm font-semibold @xl:h-12 @xl:px-3 @xl:text-base disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none"
                        disabled={!whole || !enough || busy}
                        onClick={() => void answer(q, to)}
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
