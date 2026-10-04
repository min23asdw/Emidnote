import { describe, expect, it } from 'vitest';
import DecimalBase from 'decimal.js';

// Pro-rata shares carry 20 decimals; the default 20 significant digits would round their sums.
const Decimal = DecimalBase.clone({ precision: 40 });
import fc from 'fast-check';
import { allocate, comparePolicies, summariseByYear, type AllocatorInput } from '@/domain/tax/allocator';
import type { RealizedMatch } from '@/domain/lots';
import type { CashMovement, Dividend } from '@/domain/tax/types';

const eq = (a: string | undefined, b: string) => expect(new Decimal(a ?? 'NaN').eq(b), `${a} = ${b}`).toBe(true);
const sum = (xs: readonly string[]) => xs.reduce((s, x) => s.plus(x), new Decimal(0));

const move = (id: string, date: string, kind: CashMovement['kind'], usd: string, extra: Partial<CashMovement> = {}) =>
  ({
    id,
    date,
    kind,
    amountUSD: usd,
    isRemittanceToThailand: kind === 'USD_TO_THB',
    source: 'MANUAL',
    ...extra,
  }) as CashMovement;

const sale = (id: string, date: string, gainUSD: string, gainTHB: string, market: 'OFFSHORE' | 'TH' = 'OFFSHORE') =>
  ({
    sellTxId: id,
    lotId: `lot-${id}`,
    market,
    symbol: 'AAPL',
    currency: 'USD',
    sellDate: date,
    openDate: '2024-01-10',
    units: '1',
    proceedsCcy: '0',
    proceedsTHB: '0',
    costCcy: '0',
    costTHB: '0',
    gainCcy: gainUSD,
    gainTHB,
    fxComponentTHB: '0',
    priceComponentTHB: gainTHB,
    method: 'FIFO',
  }) as RealizedMatch;

const div = (id: string, payDate: string, gross: string, wht: string): Dividend => ({
  id,
  symbol: 'KO',
  payDate,
  grossUSD: gross,
  whtUSD: wht,
  whtRate: '0.15',
  netUSD: new Decimal(gross).minus(wht).toFixed(),
});

/**
 * The reference case: 1,000 USD from before 2024, 2,000 USD sent out in 2024, a 500 USD gain (18,000 THB by THB
 * cost/proceeds) and a 100 USD dividend (15 withheld), then 3,400 USD brought home at 35 THB/USD.
 */
const base: AllocatorInput = {
  pre2024USD: '1000',
  movements: [
    move('in', '2024-02-01', 'THB_TO_USD', '2000', { amountTHB: '72000', fx: '36' }),
    move('home', '2024-09-01', 'USD_TO_THB', '3400', { fx: '35' }),
  ],
  matches: [sale('s1', '2024-06-01', '500', '18000')],
  dividends: [div('d1', '2024-07-01', '100', '15')],
  policy: 'PRE2024_FIRST_THEN_PRINCIPAL',
};

describe('remittance allocator (spec §7.3)', () => {
  it('default policy: pre-2024 → principal → dividend → gain', () => {
    const r = allocate(base);
    const a = r.allocations[0]!;
    expect(a.parts.map((p) => [p.kind, p.usd])).toEqual([
      ['PRE2024', '1000'],
      ['PRINCIPAL', '2000'],
      ['DIV', '85'],
      ['GAIN', '315'],
    ]);
    expect(a.parts.map((p) => p.taxable)).toEqual([false, false, true, true]);
    const y = r.byYear[0]!;
    expect(y.year).toBe(2024);
    eq(y.remittedTHB, '119000');
    eq(y.gainTHB, '11025'); // 315 × 35
    eq(y.refGainTHB, '11340'); // 315 × 18,000 / 500
    eq(y.dividendNetTHB, '2975');
    eq(y.dividendGrossTHB, '3500'); // grossed up: 85 × 100/85 × 35
    eq(y.dividendWhtTHB, '525');
    eq(y.principalTHB, '70000');
    eq(y.pre2024THB, '35000');
    eq(y.shortfallUSD, '0');
    expect(r.warnings).toEqual([]);
    expect(r.pools.find((p) => p.id === 'GAIN_2024')).toMatchObject({ balanceUSD: '185' });
  });

  it('gains first takes the whole gain; principal first matches the default here', () => {
    const g = allocate({ ...base, policy: 'GAINS_FIRST' }).byYear[0]!;
    eq(g.gainTHB, '17500');
    eq(g.dividendGrossTHB, '3500');
    const p = allocate({ ...base, policy: 'PRINCIPAL_FIRST' });
    expect(p.allocations[0]!.parts.map((x) => x.kind)).toEqual(['PRINCIPAL', 'PRE2024', 'DIV', 'GAIN']);
    eq(p.byYear[0]!.gainTHB, '11025');
  });

  it('pro rata splits by balance and adds up exactly', () => {
    const r = allocate({ ...base, policy: 'PRO_RATA' });
    const parts = r.allocations[0]!.parts;
    eq(sum(parts.map((p) => p.usd)).toFixed(), '3400');
    const gain = parts.find((p) => p.kind === 'GAIN')!;
    expect(new Decimal(gain.usd).toFixed(6)).toBe(new Decimal(3400).mul(500).div(3585).toFixed(6));
  });

  it('more than every pool → shortfall ERROR', () => {
    const r = allocate({
      ...base,
      movements: [base.movements[0]!, move('home', '2024-09-01', 'USD_TO_THB', '4000', { fx: '35' })],
    });
    eq(r.allocations[0]!.shortfallUSD, '415');
    expect(r.warnings).toContainEqual({ kind: 'SHORTFALL', movementId: 'home', usd: '415' });
  });

  it('only what existed by the date: a gain after the remittance is not used', () => {
    const r = allocate({ ...base, matches: [sale('s1', '2024-10-01', '500', '18000')], policy: 'GAINS_FIRST' });
    expect(r.allocations[0]!.parts.find((p) => p.kind === 'GAIN')).toBeUndefined();
  });

  it('Thai-market sales never enter the pools (spec §7.1)', () => {
    const r = allocate({ ...base, matches: [sale('th', '2024-06-01', '999', '999', 'TH')] });
    expect(r.pools.some((p) => p.kind === 'GAIN')).toBe(false);
  });

  it('a non-resident year makes its income exempt even when brought in later', () => {
    const r = allocate({ ...base, residentDays: { 2024: 100 } });
    const gain = r.allocations[0]!.parts.find((p) => p.kind === 'GAIN')!;
    expect(gain).toMatchObject({ taxable: false, exempt: 'NON_RESIDENT' });
    eq(r.byYear[0]!.gainTHB, '0');
    eq(r.byYear[0]!.exemptIncomeTHB, '14525'); // 11,025 gain + 3,500 gross dividend
  });

  it('draft 2-year rule (simulation): exempt within the year after, taxable later', () => {
    const later = (date: string) =>
      allocate({
        ...base,
        draftTwoYear: true,
        movements: [base.movements[0]!, move('home', date, 'USD_TO_THB', '3400', { fx: '35' })],
      }).allocations[0]!.parts.find((p) => p.kind === 'GAIN')!;
    expect(later('2025-03-01')).toMatchObject({ taxable: false, exempt: 'DRAFT_2Y' });
    expect(later('2026-03-01')).toMatchObject({ taxable: true });
  });

  it('a withdrawal kept abroad uses pools but is not income', () => {
    const r = allocate({ ...base, movements: [base.movements[0]!, move('out', '2024-09-01', 'WITHDRAW_USD', '3400')] });
    expect(r.allocations[0]!.parts.every((p) => p.exempt === 'NOT_REMITTED')).toBe(true);
    expect(r.byYear).toEqual([]);
  });

  it('losses: conservative shrinks principal; netting shrinks the same year gains', () => {
    const matches = [sale('s1', '2024-06-01', '500', '18000'), sale('s2', '2024-06-02', '-300', '-10000')];
    const cons = allocate({ ...base, matches, policy: 'GAINS_FIRST' });
    expect(cons.pools.find((p) => p.id === 'PRINCIPAL')).toMatchObject({ lossUSD: '300' });
    eq(cons.byYear[0]!.gainTHB, '17500');
    const net = allocate({ ...base, matches, policy: 'GAINS_FIRST', lossNetting: true });
    expect(net.pools.find((p) => p.id === 'GAIN_2024')).toMatchObject({ lossUSD: '300' });
    eq(net.byYear[0]!.gainTHB, '7000'); // 200 × 35
  });

  it('netting does not depend on whether the loss or the gain came first in the year (audit fix)', () => {
    const run = (lossDate: string, gainDate: string) =>
      allocate({
        movements: [
          move('in', '2025-01-02', 'THB_TO_USD', '1000'),
          move('home', '2025-12-01', 'USD_TO_THB', '1000', { fx: '33' }),
        ],
        matches: [sale('loss', lossDate, '-200', '-6600'), sale('gain', gainDate, '200', '6600')],
        dividends: [],
        policy: 'PRE2024_FIRST_THEN_PRINCIPAL',
        lossNetting: true,
      });
    const gainFirst = run('2025-03-02', '2025-03-01');
    const lossFirst = run('2025-03-01', '2025-03-02');
    eq(gainFirst.byYear[0]!.gainTHB, '0');
    eq(lossFirst.byYear[0]!.gainTHB, '0');
    expect(lossFirst.pools).toEqual(gainFirst.pools);
  });

  it('a loss larger than principal and pre-2024 money eats income pools, newest first', () => {
    const r = allocate({
      ...base,
      pre2024USD: '0',
      movements: [move('in', '2024-02-01', 'THB_TO_USD', '100')],
      matches: [sale('s1', '2024-06-01', '500', '18000'), sale('s2', '2025-01-02', '-300', '-1')],
      dividends: [],
    });
    expect(r.pools.find((p) => p.id === 'PRINCIPAL')).toMatchObject({ balanceUSD: '0' });
    expect(r.pools.find((p) => p.id === 'GAIN_2024')).toMatchObject({ balanceUSD: '300' });
  });

  it('one sale over several lots nets inside the sale (per transaction)', () => {
    const r = allocate({
      ...base,
      matches: [sale('s1', '2024-06-01', '500', '18000'), sale('s1', '2024-06-01', '-100', '-3000')],
    });
    expect(r.pools.find((p) => p.id === 'GAIN_2024')).toMatchObject({ inUSD: '400' });
  });

  it('manual split: kinds as given, overflow reported, rest in default order', () => {
    const r = allocate({ ...base, policy: 'MANUAL', manual: { home: { PRINCIPAL: '5000', GAIN: '100' } } });
    const parts = r.allocations[0]!.parts;
    expect(Object.fromEntries(parts.map((p) => [p.kind, p.usd]))).toEqual({
      PRINCIPAL: '2000',
      GAIN: '315',
      PRE2024: '1000',
      DIV: '85',
    });
    expect(r.warnings.map((w) => w.kind)).toEqual(['MANUAL_EXCEEDS', 'MANUAL_INCOMPLETE']);
    const exact = allocate({
      ...base,
      policy: 'MANUAL',
      manual: { home: { PRINCIPAL: '2000', PRE2024: '1000', GAIN: '400' } },
    });
    expect(exact.warnings).toEqual([]);
    eq(exact.byYear[0]!.gainTHB, '14000');
  });

  it('FX: the movement, else the rate table, else what Dime paid; missing is reported', () => {
    const fx = (m: CashMovement, table?: Map<string, string>) =>
      allocate({ ...base, movements: [base.movements[0]!, m], ...(table ? { fxByDate: table } : {}) }).allocations[0]!;
    const plain = move('home', '2024-09-01', 'USD_TO_THB', '100');
    expect(fx(plain, new Map([['2024-09-01', '34.5']]))).toMatchObject({ fx: '34.5', fxSource: 'TABLE' });
    expect(fx({ ...plain, amountTHB: '3300' })).toMatchObject({ fx: '33', fxSource: 'IMPLIED' });
    const missing = allocate({ ...base, movements: [plain] });
    expect(missing.allocations[0]!.fxSource).toBe('MISSING');
    expect(missing.warnings).toContainEqual({ kind: 'FX_MISSING', movementId: 'home' });
    expect(
      allocate({ ...base, movements: [move('z', '2024-09-01', 'USD_TO_THB', '0', { fx: '35' })] }).warnings,
    ).toContainEqual({
      kind: 'NO_AMOUNT',
      movementId: 'z',
    });
  });

  it('money and income before 2024 go to the pre-2024 pool; interest has its own pool', () => {
    const r = allocate({
      movements: [
        move('old', '2023-05-01', 'THB_TO_USD', '300'),
        move('int', '2024-03-01', 'INTEREST', '4'),
        move('oldInt', '2023-03-01', 'INTEREST', '1'),
        move('home', '2024-09-01', 'USD_TO_THB', '316', { fx: '35' }),
      ],
      matches: [sale('s0', '2023-06-01', '5', '150')],
      dividends: [div('d0', '2023-07-01', '10', '1.5')],
      policy: 'PRE2024_FIRST_THEN_PRINCIPAL',
    });
    expect(r.pools.find((p) => p.id === 'PRE2024')).toMatchObject({ inUSD: '314.5' });
    // 316 = all 314.5 of pre-2024 money + 1.5 of the 2024 interest (40(4)(ก), taxable)
    eq(r.allocations[0]!.parts.find((p) => p.kind === 'INTEREST')!.usd, '1.5');
    eq(r.byYear[0]!.interestTHB, '52.5');
  });

  it('unmatched sales count as gain unless a cost is given', () => {
    const unmatched = [
      {
        txId: 'u',
        sellDate: '2024-06-01',
        market: 'OFFSHORE' as const,
        symbol: 'X',
        units: '2',
        proceedsCcy: '200',
        proceedsTHB: '7000',
      },
    ];
    const r0 = allocate({ ...base, unmatched });
    expect(r0.pools.find((p) => p.id === 'GAIN_2024')).toMatchObject({ inUSD: '700' });
    const r1 = allocate({ ...base, unmatched, unmatchedCostUSD: { u: '150' } });
    expect(r1.pools.find((p) => p.id === 'GAIN_2024')).toMatchObject({ inUSD: '550' });
    const r2 = allocate({ ...base, unmatched, unmatchedCostUSD: { u: '250' } });
    expect(r2.pools.find((p) => p.id === 'PRINCIPAL')).toMatchObject({ lossUSD: '50' });
  });

  it('compares every policy, adding MANUAL only when there are manual splits', () => {
    expect(comparePolicies(base).map((r) => r.policy)).toEqual([
      'PRE2024_FIRST_THEN_PRINCIPAL',
      'PRINCIPAL_FIRST',
      'PRO_RATA',
      'GAINS_FIRST',
    ]);
    expect(comparePolicies({ ...base, manual: { home: { GAIN: '1' } } })).toHaveLength(5);
    expect(summariseByYear([])).toEqual([]);
  });

  it('invariants hold for random histories (fast-check)', () => {
    const amount = fc.integer({ min: 0, max: 5000 }).map(String);
    const date = fc
      .integer({ min: 0, max: 900 })
      .map((d) => new Date(Date.UTC(2023, 6, 1) + d * 86_400_000).toISOString().slice(0, 10));
    const ev = fc.oneof(
      fc.record({ t: fc.constant('in' as const), date, usd: amount }),
      fc.record({ t: fc.constant('out' as const), date, usd: amount, home: fc.boolean() }),
      fc.record({ t: fc.constant('gain' as const), date, usd: fc.integer({ min: -2000, max: 2000 }).map(String) }),
      fc.record({ t: fc.constant('div' as const), date, usd: amount }),
    );
    const policy = fc.constantFrom(
      'PRE2024_FIRST_THEN_PRINCIPAL',
      'PRINCIPAL_FIRST',
      'PRO_RATA',
      'GAINS_FIRST',
    ) as fc.Arbitrary<AllocatorInput['policy']>;
    fc.assert(
      fc.property(fc.array(ev, { maxLength: 25 }), policy, fc.boolean(), amount, (events, pol, netting, pre) => {
        const movements: CashMovement[] = [];
        const matches: RealizedMatch[] = [];
        const dividends: Dividend[] = [];
        events.forEach((e, i) => {
          if (e.t === 'in') movements.push(move(`m${i}`, e.date, 'THB_TO_USD', e.usd));
          if (e.t === 'out')
            movements.push(move(`m${i}`, e.date, e.home ? 'USD_TO_THB' : 'WITHDRAW_USD', e.usd, { fx: '35' }));
          if (e.t === 'gain') matches.push(sale(`s${i}`, e.date, e.usd, String(Number(e.usd) * 34)));
          if (e.t === 'div') dividends.push(div(`d${i}`, e.date, e.usd, String(Number(e.usd) * 0.15)));
        });
        const r = allocate({ movements, matches, dividends, policy: pol, lossNetting: netting, pre2024USD: pre });
        for (const a of r.allocations) {
          const used = sum(a.parts.map((p) => p.usd)).plus(a.shortfallUSD);
          if (!used.eq(a.amountUSD)) return false;
          if (a.parts.some((p) => new Decimal(p.usd).lte(0))) return false;
        }
        return r.pools.every((p) => {
          const bal = new Decimal(p.balanceUSD);
          return bal.gte(0) && new Decimal(p.inUSD).minus(p.outUSD).minus(p.lossUSD).eq(bal);
        });
      }),
      { numRuns: 300 },
    );
  });
});
