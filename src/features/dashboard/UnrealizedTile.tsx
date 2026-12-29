import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { maskCount } from '@/lib/maskState';
import type { HeldReturn } from './pnlModel';
import { buildUnrealizedDigest, SEGMENTS, upSegments, type HeldGain } from './unrealizedDigest';

interface UnrealizedTileProps {
  held: readonly Pick<HeldReturn, 'symbol' | 'value' | 'cost' | 'returnPct'>[];
  value: string;
  valueClass: string;
  sub: string | undefined;
  /** "+฿1,234.00" / "−฿1,234.00". */
  signedCash: (v: number) => string;
  signedPct: (v: number) => string;
  tone: (v: number) => string;
  className: string;
  /** Held tickers a split changed (see `PnlModel.splitHeld`). */
  splitHeld?: readonly string[];
}

interface GainListProps {
  title: string;
  rows: HeldGain[];
  testId: string;
}

/** Up vs down tickers as a row of blocks (▓▓▓▓▓▓▓░░░); shape only, so it gives nothing away when numbers are hidden. */
function UpDownBar({ up, down }: { up: number; down: number }) {
  const { t } = useTranslation();
  if (up + down === 0) return null;
  const filled = upSegments(up, down);
  return (
    <figure className="mt-2" data-testid="kpi-unrealized-split">
      <div className="flex h-2.5 gap-0.5" role="img" aria-label={t('dash.kpi.upDown', { up, down })}>
        {Array.from({ length: SEGMENTS }, (_, i) => (
          <span key={i} className={`flex-1 rounded-[2px] ${i < filled ? 'bg-positive/80' : 'bg-negative/25'}`} />
        ))}
      </div>
      <figcaption className="num mt-0.5 text-[10px] text-muted-foreground">
        {t('dash.kpi.upDown', { up: maskCount(up), down: maskCount(down) })}
      </figcaption>
    </figure>
  );
}

type Fmt = Pick<UnrealizedTileProps, 'signedCash' | 'signedPct' | 'tone'>;

function GainList({ title, rows, testId, fmt }: GainListProps & { fmt: Fmt }) {
  if (!rows.length) return null;
  return (
    <div className="mt-1.5">
      <p className="text-[10px] text-muted-foreground">{title}</p>
      <ul className="num space-y-0.5 text-xs" data-testid={testId}>
        {rows.map((r) => (
          <li key={r.symbol} className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate font-medium">{r.symbol}</span>
            <span className={fmt.tone(r.gain)}>{fmt.signedCash(r.gain)}</span>
            {r.returnPct !== null && (
              <span className={`w-14 text-right ${fmt.tone(r.returnPct)}`}>{fmt.signedPct(r.returnPct)}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The "unrealized gain" card: the total, then how many tickers are up or down and the largest gains and losses. */
export function UnrealizedTile(p: UnrealizedTileProps) {
  const { t } = useTranslation();
  const d = useMemo(() => buildUnrealizedDigest(p.held), [p.held]);

  return (
    <div className={`${p.className} flex flex-col p-3 sm:p-4`}>
      <dt className="truncate text-xs text-muted-foreground">{t('dash.kpi.unrealized')}</dt>
      <dd
        className={`num mt-0.5 text-base font-semibold break-words 2xl:text-lg ${p.valueClass}`}
        data-testid="kpi-unrealized"
      >
        {p.value}
      </dd>
      <dd className="num text-xs break-words text-muted-foreground">{p.sub ?? ' '}</dd>
      {d.up + d.down > 0 && (
        <dd className="mt-auto">
          <UpDownBar up={d.up} down={d.down} />
          <GainList title={t('dash.kpi.topUp')} rows={d.gainers} testId="kpi-unrealized-up" fmt={p} />
          <GainList title={t('dash.kpi.topDown')} rows={d.losers} testId="kpi-unrealized-down" fmt={p} />
        </dd>
      )}
      {!!p.splitHeld?.length && (
        <dd className="mt-1.5 text-[10px] leading-snug text-muted-foreground" data-testid="kpi-unrealized-split-note">
          {t('dash.kpi.splitNote', {
            symbols: p.splitHeld.slice(0, 4).join(', ') + (p.splitHeld.length > 4 ? '…' : ''),
          })}
        </dd>
      )}
    </div>
  );
}
