import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import { pnd90Lines, PND90_KEYS } from '@/domain/tax/pnd90';
import { taxPackDocument } from '@/export/taxPack/pdf';
import { CONTENT_WIDTH, PAGE_MARGINS } from '@/export/taxPack/pdfParts';
import { renderPdf, type PackFonts, type PdfMakeLike } from '@/export/taxPack/pdfRender';
import { packT } from '@/export/taxPack/i18n';
import { buildTaxPackWorkbook } from '@/export/taxPack/xlsx';
import { breakThai, ZWSP } from '@/export/thaiText';
import { extractPages } from '@/pdf/extract';
import { thb } from '@/features/tax/fmt';
import type { RawPage } from '@/domain/types';
import { pdfjs } from './helpers';
import { samplePack, PACK_DOCUMENTS, PACK_TRANSACTIONS_HASHED } from './taxPack.fixture';
import { buildTaxPack } from '@/export/taxPack/build';
import { sankeyLayout } from '@/export/taxPack/sankey';
import { DEFAULT_TAX_SETTINGS } from '@/domain/tax/types';
import { tx } from './domain.helpers';

const font = (f: string) => readFileSync(new URL(`../../src/assets/fonts/${f}`, import.meta.url)).toString('base64');
const FONTS: PackFonts = { regular: font('Sarabun-Regular.ttf'), bold: font('Sarabun-Bold.ttf') };

async function pdfOf(opts: Parameters<typeof samplePack>[0] = {}) {
  const { pack, model } = samplePack(opts);
  const t = await packT();
  const pdfmake = (await import('pdfmake')).default as unknown as PdfMakeLike;
  const bytes = await renderPdf(pdfmake, taxPackDocument(pack, t), FONTS);
  // TAXPACK_OUT=path writes the file for a look by eye.
  if (process.env.TAXPACK_OUT) writeFileSync(process.env.TAXPACK_OUT, new Uint8Array(bytes));
  const { pages } = await extractPages(await pdfjs(), new Uint8Array(bytes));
  return { pack, model, pages, t };
}

/**
 * A page's text for "contains" checks. pdf.js reads SARA AM back as "ำา" (Sarabun draws it as two glyphs), and puts
 * spaces where items meet, so both are normalised away; the drawn text itself is right.
 */
const flat = (s: string) => s.replaceAll(ZWSP, '').replaceAll('ำา', 'ำ').replace(/\s+/g, '');
const textOf = (p: RawPage) => flat(p.items.map((i) => i.str).join(''));

describe('breakThai', () => {
  it('puts a zero-width space between Thai words only', () => {
    const s = 'เงินต้นที่โอนออกไป AAPL 1,234.56';
    const out = breakThai(s);
    expect(out.replaceAll(ZWSP, '')).toBe(s);
    expect(out).toContain(`เงิน${ZWSP}ต้น`);
    expect(out).not.toMatch(new RegExp(`${ZWSP} |${ZWSP}$| ${ZWSP}`));
    expect(breakThai('AAPL 1,234.56')).toBe('AAPL 1,234.56');
  });
});

describe('buildTaxPack (spec §7.6)', () => {
  it('uses the very lines of the Report tab', () => {
    const { pack, model } = samplePack();
    const year = model.years.find((y) => y.year === 2025)!;
    expect(pack.pnd90).toEqual(pnd90Lines(year));
    expect(pack.pnd90.map((l) => l.key)).toEqual([...PND90_KEYS].filter((k) => !k.startsWith('thai')));
    expect(new Decimal(pack.pnd90.find((l) => l.key === 'remitted')!.amount).gt(0)).toBe(true);
  });

  it('allocates every outflow in full, and the flow balances', () => {
    const { pack } = samplePack();
    const byMove = new Map<string, Decimal>();
    for (const r of pack.allocations)
      byMove.set(r.movementId, (byMove.get(r.movementId) ?? new Decimal(0)).plus(r.usd));
    for (const r of pack.allocations) expect(byMove.get(r.movementId)!.eq(r.amountUSD)).toBe(true);
    const total = (xs: { usd: string }[]) => xs.reduce((s, x) => s.plus(x.usd), new Decimal(0));
    expect(total(pack.flow.sources).eq(total(pack.flow.uses))).toBe(true);
    const remitted = pack.flow.remittedSplit.reduce((s, x) => s.plus(x.thb), new Decimal(0));
    expect(remitted.eq(pack.pnd90.find((l) => l.key === 'remitted')!.amount)).toBe(true);
  });

  it('lists this year only, plus the purchase documents its sales used', () => {
    const { pack } = samplePack();
    expect(pack.transactions.length).toBe(120);
    expect(pack.transactions.every((t) => t.tradeDate.startsWith('2025-'))).toBe(true);
    expect(pack.sales.every((s) => s.sellDate.startsWith('2025-'))).toBe(true);
    expect(pack.dividends).toHaveLength(2);
    // 2024 purchases are behind 2025 sales, so their notes are listed too.
    expect(pack.documents.some((d) => d.date?.startsWith('2024-'))).toBe(true);
    expect(pack.cashFlows.map((c) => c.date)).toEqual(['2025-06-30', '2025-12-20']);
  });

  it('counts only cash purchases as money spent (free reward shares never left the account)', () => {
    const { pack, model } = samplePack();
    const reward = tx({ date: '2025-05-05', type: 'REW', symbol: 'AAPL', units: '1', gross: ['200.00', '6700.00'] });
    const withReward = buildTaxPack({
      model,
      meta: pack.meta,
      settings: DEFAULT_TAX_SETTINGS,
      draftTwoYear: false,
      transactions: [...PACK_TRANSACTIONS_HASHED, reward],
      documents: PACK_DOCUMENTS,
    });
    expect(withReward.flow.uses).toEqual(pack.flow.uses);
  });

  it('flags the draft simulation', () => {
    expect(samplePack().pack.warnings).not.toContain('DRAFT');
    expect(samplePack({ draft: true }).pack.warnings).toContain('DRAFT');
  });
});

describe('sankeyLayout', () => {
  it('keeps every node inside the box, even with many tiny flows', () => {
    const tiny = Array.from({ length: 12 }, (_, i) => ({ key: `s${i}`, label: '', value: 0.001 }));
    const geo = sankeyLayout(
      [...tiny, { key: 'big', label: '', value: 1e6 }],
      [{ key: 'u', label: '', value: 1e6 }],
      '',
      {
        width: 500,
        height: 100,
        columns: [100, 250, 400],
        nodeWidth: 10,
        gap: 6,
      },
    )!;
    for (const b of [...geo.left, geo.middle, ...geo.right]) {
      expect(b.y).toBeGreaterThanOrEqual(-1e-9);
      expect(b.y + b.h).toBeLessThanOrEqual(100 + 1e-9);
    }
    expect(sankeyLayout([], [], '', { width: 1, height: 1, columns: [0, 0, 0], nodeWidth: 1, gap: 0 })).toBeNull();
  });
});

describe('tax pack PDF (spec §13 M7)', () => {
  it('repeats each table header on every page, keeps text inside the margins and the disclaimer on every page', async () => {
    const { pack, pages, t } = await pdfOf({ name: 'นาย ทดสอบ ระบบ' });
    expect(pages.length).toBeGreaterThan(6);

    // Every page that shows a trade of section 8 also shows that table's header.
    const header = flat(t('tax.pack.col.invoiceOrder'));
    const tradePages = pages.filter((p) => pack.transactions.some((r) => textOf(p).includes(r.orderId)));
    expect(tradePages.length).toBeGreaterThan(1);
    for (const p of tradePages) expect(textOf(p), `page ${p.page}`).toContain(header);

    const left = PAGE_MARGINS[0] - 0.5;
    const right = PAGE_MARGINS[0] + CONTENT_WIDTH + 0.5;
    for (const p of pages)
      for (const i of p.items) {
        expect(i.x, `page ${p.page} "${i.str}"`).toBeGreaterThanOrEqual(left);
        expect(i.x + i.w, `page ${p.page} "${i.str}"`).toBeLessThanOrEqual(right);
      }

    const disclaimer = flat(t('tax.disclaimer'));
    for (const p of pages) expect(textOf(p), `page ${p.page}`).toContain(disclaimer);
  });

  it('never starts a line with a Thai vowel or tone mark (words are not cut)', async () => {
    const { pages } = await pdfOf();
    const marks = /^[ัิ-ฺ็-๎]/;
    for (const p of pages)
      for (const i of p.items) expect(i.str.replaceAll(ZWSP, ''), `page ${p.page}`).not.toMatch(marks);
  });

  it('prints the ภ.ง.ด.90 figures exactly as the Report tab shows them', async () => {
    const { pack, pages, t } = await pdfOf();
    const all = pages.map(textOf).join(' ');
    for (const l of pack.pnd90) expect(all).toContain(thb(l.amount));
    // No name given: the cover says so instead of leaving a gap.
    expect(all).toContain(flat(t('tax.pack.taxpayerBlank')));
  });

  it('puts the draft warning on every page while the simulation is on', async () => {
    const { pages, t } = await pdfOf({ draft: true });
    const banner = flat(t('tax.draft.banner'));
    for (const p of pages) expect(textOf(p), `page ${p.page}`).toContain(banner);
  });
});

describe('tax pack workbook', () => {
  it('has the sheets of spec §7.7 with the same figures as real numbers', async () => {
    const { pack } = samplePack();
    const t = await packT();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildTaxPackWorkbook(pack, t));
    const names = wb.worksheets.map((w) => w.name);
    for (const n of ['Tax_2568', 'CashFlows', 'Remittance_Allocation', 'Dividends', 'FX', 'Transactions', 'Documents'])
      expect(names).toContain(n);
    const tax = wb.getWorksheet('Tax_2568')!;
    pack.pnd90.forEach((l, i) => expect(tax.getRow(i + 2).getCell(2).value).toBe(Number(l.amount)));
    expect(wb.getWorksheet('Transactions')!.rowCount).toBe(1 + pack.transactions.length);
    expect(tax.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    const raw = wb.getWorksheet('Raw')!;
    expect(raw.getRow(2).getCell(2).value).toBe(pack.pnd90[0]!.amount);
  });
});

describe('Thai-market trades in the pack', () => {
  const fundTx = (o: Parameters<typeof tx>[0]) => ({ ...tx({ market: 'TH', ...o }), instrument: 'FUND' as const });
  const extra = [
    fundTx({ date: '2025-02-03', type: 'BUY', symbol: 'KKP US500-UH-E', units: '1000', gross: ['10000.00', '10000.00'], fee: ['16.05', '16.05'] }),
    fundTx({ date: '2025-06-03', type: 'SEL', symbol: 'KKP US500-UH-E', units: '400', gross: ['5000.00', '5000.00'] }),
    tx({ market: 'TH', date: '2024-06-03', type: 'BUY', symbol: 'PTT', units: '100', gross: ['3500.00', '3500.00'] }),
  ];
  const build = (more: typeof extra) => {
    const { model } = samplePack();
    const transactions = [...PACK_TRANSACTIONS_HASHED, ...more];
    return buildTaxPack({ model, meta: { year: 2025, createdAt: '2026-03-01T03:00:00.000Z' }, settings: DEFAULT_TAX_SETTINGS, draftTwoYear: false, transactions, documents: PACK_DOCUMENTS });
  };

  it('lists this year\'s Thai trades and leaves every other part of the pack as it was', () => {
    const base = build([]);
    const withThai = build(extra);
    expect(base.thaiTrades).toEqual([]);
    expect(withThai.thaiTrades.map((r) => [r.symbol, r.instrument, r.type])).toEqual([
      ['KKP US500-UH-E', 'FUND', 'BUY'],
      ['KKP US500-UH-E', 'FUND', 'SEL'],
    ]);
    const { thaiTrades: _a, ...restBase } = base;
    const { thaiTrades: _b, ...restThai } = withThai;
    expect(restThai).toEqual(restBase);
  });

  it('adds a sheet and a section only when there are Thai trades', async () => {
    const t = await packT();
    const sheets = async (p: ReturnType<typeof build>) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await buildTaxPackWorkbook(p, t));
      return wb;
    };
    const none = await sheets(build([]));
    expect(none.getWorksheet('Thai_Trades')).toBeUndefined();
    const some = await sheets(build(extra));
    const ws = some.getWorksheet('Thai_Trades')!;
    expect(ws.rowCount).toBe(3);
    expect(ws.getRow(2).getCell(4).value).toBe('KKP US500-UH-E');
    const pdf = (p: ReturnType<typeof build>) => JSON.stringify(taxPackDocument(p, t)).replaceAll(ZWSP, '');
    expect(pdf(build([]))).not.toContain(t('tax.pack.s8b'));
    expect(pdf(build(extra))).toContain(t('tax.pack.s8b'));
  });
});

describe('money-flow labels', () => {
  it('keeps labels of tiny flows apart, inside the diagram', async () => {
    const { labelTops } = await import('@/export/taxPack/pdfSections');
    const { sankeyLayout } = await import('@/export/taxPack/sankey');
    const geo = sankeyLayout(
      [
        { key: 'proceeds', label: 'a', value: 8831.05 },
        { key: 'dividends', label: 'b', value: 5.04 },
        { key: 'balanceUsed', label: 'c', value: 6.41 },
      ],
      [{ key: 'bought', label: 'd', value: 8842.5 }],
      'm',
      { width: 500, height: 200, columns: [160, 244, 330], nodeWidth: 12, gap: 10 },
    )!;
    const tops = labelTops(geo.left);
    for (let i = 1; i < tops.length; i++) expect(tops[i]! - tops[i - 1]!).toBeGreaterThanOrEqual(22);
    expect(tops[0]).toBeGreaterThanOrEqual(0);
    expect(tops.at(-1)! + 22).toBeLessThanOrEqual(208);
  });
});
