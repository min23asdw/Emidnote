import type { MarketPrices } from './pnlModel';
import type { ISODate, Transaction } from '@/domain/types';
import type { CashMovement } from '@/domain/tax/types';
import type { Concentration, DcaScore } from '@/domain/metrics';
import { buildCashFlow, buildRemit, type CashFlowModel, type RemitModel } from './cashModel';
import { buildProfile, type DispositionModel, type ProfileModel } from './profileModel';
import type { PnlModel } from './pnlModel';
import type { TaxDigest } from './taxDigest';
import type { BalanceModel, Ccy, DividendModel, IdentityModel, TurnoverModel } from './wealthModel';
import { buildCostDrag, buildIncome, fxSpreadOf, type CostDragModel, type IncomeModel } from './yearlyModel';

/** The yearly statements, cash-flow, remittance and investor-profile charts, from what buildDashboard already has. */

export interface ExtrasModel {
  /** Yearly income statement. */
  income: IncomeModel;
  /** Fees, FX spread and taxes per year, as a share of the money in stocks. */
  costDrag: CostDragModel;
  /** Money in and out per month, idle cash. */
  cashFlow: CashFlowModel;
  /** Brought into Thailand by pool vs still abroad, and the latent tax (offshore, whole account). */
  remit: RemitModel;
  /** PGR vs PLR (Odean 1998). */
  disposition: DispositionModel;
  /** Existing scores against reference ranges, with style tags. */
  profile: ProfileModel;
}

/** Tax-page data the worker reads besides the ledger (absent in sample mode). */
export interface DashExtraInput {
  movements?: readonly CashMovement[];
  tax?: TaxDigest | null;
  /** Weekly closes the Experimental page fetched (offshore only). */
  market?: MarketPrices;
}

export interface ExtrasContext {
  trades: readonly Transaction[];
  amount: (t: Transaction) => number;
  currency: Ccy;
  market: Transaction['market'];
  symbols: readonly string[];
  from?: ISODate;
  asOf: ISODate;
  /** Today (a period ending today counts the current tax year as full). */
  today: ISODate;
  /** BOT reference rate per note date (the FX chart's dots). */
  bot: readonly [ISODate, number][];
  fallbackFx: number | null;
  pnl: PnlModel;
  dividends: DividendModel;
  balance: BalanceModel;
  turnover: TurnoverModel;
  identity: IdentityModel;
  dca: readonly DcaScore[];
  dbi: number | null;
  concentration: Concentration | null;
  disposition: DispositionModel;
  extra: DashExtraInput;
}

export function buildExtras(c: ExtrasContext): ExtrasModel {
  const offshore = c.market === 'OFFSHORE';
  // Cash movements and the tax model belong to the whole account: not shown with a ticker filter.
  const whole = offshore && c.symbols.length === 0;
  const movements = whole
    ? (c.extra.movements ?? []).filter((m) => m.date <= c.asOf && (!c.from || m.date >= c.from))
    : [];
  const tax = offshore ? (c.extra.tax ?? null) : null;
  const income = buildIncome({
    trades: c.trades,
    amount: c.amount,
    currency: c.currency,
    sells: c.pnl.sells,
    dividends: c.dividends,
    movements,
    tax: whole ? tax : null,
    fallbackFx: c.fallbackFx,
    ...(c.from ? { from: c.from } : {}),
    to: c.asOf,
    today: c.today,
  });
  return {
    income,
    costDrag: buildCostDrag({ income, spread: fxSpreadOf(c.trades, new Map(c.bot), c.currency), capital: c.turnover }),
    cashFlow: buildCashFlow({
      trades: c.trades,
      amount: c.amount,
      currency: c.currency,
      movements,
      dividends: c.dividends,
      balance: c.balance,
      fallbackFx: c.fallbackFx,
    }),
    remit: { ...buildRemit(whole ? tax : null, c.currency, c.asOf), filtered: offshore && !whole },
    disposition: c.disposition,
    profile: buildProfile({
      dca: c.dca,
      dbi: c.dbi,
      turnover: c.turnover.ratio,
      holdDays: c.pnl.sells.map((s) => s.days),
      effectiveN: c.concentration?.effectiveN ?? null,
      winRate: c.identity.winRate,
      disposition: c.disposition,
    }),
  };
}
