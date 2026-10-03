import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { getDb } from '@/db/dexie';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { formatDate, formatDec } from '@/lib/format';
import { usePrefs } from '@/app/prefs';
import type { TxType } from '@/domain/types';

const TYPE_TONE: Partial<Record<TxType, BadgeTone>> = {
  BUY: 'positive',
  SEL: 'negative',
  REW: 'reward',
  EXC: 'info',
  EXP: 'info',
};
const PAGE = 300;

/** M1 view: newest first, plain table. TanStack Table/Virtual, filters and export arrive in M3. */
export function TransactionsPage() {
  const { t } = useTranslation();
  const locale = usePrefs((s) => s.locale);
  const [showExcluded, setShowExcluded] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const data = useLiveQuery(async () => {
    const all = await getDb().transactions.orderBy('tradeDate').reverse().toArray();
    const rows = showExcluded ? all : all.filter((x) => !x.excludedReason);
    return { total: rows.length, rows: rows.slice(0, limit) };
  }, [showExcluded, limit]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t('tx.title')}</h1>
          <p className="text-sm text-muted-foreground" data-testid="tx-count">
            {t('tx.count', { count: data?.total ?? 0 })}
          </p>
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={showExcluded}
            onChange={(e) => setShowExcluded(e.target.checked)}
          />
          {t('tx.showExcluded')}
        </label>
      </div>
      {data && data.total === 0 ? (
        <Card className="text-center text-muted-foreground">{t('tx.empty')}</Card>
      ) : (
        <div className="overflow-x-auto rounded-card border bg-card">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">{t('tx.date')}</th>
                <th className="px-3 py-2">{t('tx.type')}</th>
                <th className="px-3 py-2">{t('tx.symbol')}</th>
                <th className="px-3 py-2 text-right">{t('tx.units')}</th>
                <th className="px-3 py-2 text-right">{t('tx.price')}</th>
                <th className="px-3 py-2 text-right">{t('tx.gross')}</th>
                <th className="px-3 py-2 text-right">{t('tx.fee')}</th>
                <th className="px-3 py-2 text-right">{t('tx.totalThb')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data?.rows.map((x) => (
                <tr key={x.id} className={x.excludedReason ? 'text-muted-foreground' : undefined}>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(x.tradeDate, locale)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <Badge tone={TYPE_TONE[x.type] ?? 'neutral'}>{x.type}</Badge>
                    {x.excludedReason && (
                      <Link to={`/review?doc=${x.documentId}`} className="ml-1" title={t('review.bannerLink')}>
                        <Badge tone="warn" className="underline">
                          {x.excludedReason === 'VOIDED' ? t('tx.voided') : t('tx.suspected')}
                        </Badge>
                      </Link>
                    )}
                  </td>
                  <td className={`px-3 py-2 font-medium ${x.excludedReason ? 'line-through' : ''}`}>
                    {x.symbol} {x.exchangeMic && <span className="text-xs text-muted-foreground">{x.exchangeMic}</span>}
                  </td>
                  <td className="num px-3 py-2 text-right">{formatDec(x.units, 7)}</td>
                  <td className="num px-3 py-2 text-right">{formatDec(x.effectivePrice, 2)}</td>
                  <td className="num px-3 py-2 text-right">
                    {formatDec(x.gross.ccy)} <span className="text-xs text-muted-foreground">{x.currency}</span>
                  </td>
                  <td className="num px-3 py-2 text-right">{formatDec(x.feeInclVat.ccy)}</td>
                  <td className="num px-3 py-2 text-right">{formatDec(x.total.thb)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && data.total > limit && (
            <button
              className="min-h-11 w-full text-sm text-primary hover:bg-muted"
              onClick={() => setLimit((l) => l + PAGE)}
            >
              +{Math.min(PAGE, data.total - limit)}
            </button>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t('tx.note')}</p>
    </div>
  );
}
