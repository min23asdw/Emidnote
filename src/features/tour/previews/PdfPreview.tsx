import { useTranslation } from 'react-i18next';
import { usePrefs } from '@/app/prefs';

/**
 * A picture of the tax pack PDF (user feedback: show the document "ตัวเลขสำหรับ ภ.ง.ด.90" makes): its contents page
 * and the money-flow page. Drawn, not a screenshot, so it follows the language and holds no one's figures.
 */
const SECTIONS = ['s2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11'] as const;

const TEAL = '#127369';

export function PdfPreview() {
  const { t } = useTranslation();
  const locale = usePrefs((s) => s.locale);
  const year = new Date().getFullYear();
  const yearText = String(locale === 'th' ? year + 543 : year);
  return (
    <div className="flex gap-3 overflow-hidden rounded-lg bg-neutral-700/90 p-3" data-testid="tour-pdf">
      <Page className="hidden w-[44%] sm:block" footer={t('tour.pdf.page', { n: 1, total: 34 })}>
        <p className="text-[9px] text-neutral-500">EmidNote</p>
        <p className="mt-1 text-[12px] leading-snug font-semibold" style={{ color: TEAL }}>
          {t('tax.pack.title')}
        </p>
        <p className="mt-0.5 text-[9px] text-neutral-600">{t('tax.pack.subtitle', { year: yearText })}</p>
        <ol className="mt-2 space-y-0.5 text-[9.5px]">
          {SECTIONS.map((s, i) => (
            <li
              key={s}
              className="tour-row flex gap-1.5 border-b border-dotted border-neutral-300 pb-0.5"
              style={{ animationDelay: `${i * 60}ms` }}
            >
              <span className="text-neutral-400 tabular-nums">{i + 2}.</span>
              <span className={s === 's10' ? 'font-semibold' : ''} style={s === 's10' ? { color: TEAL } : undefined}>
                {t(`tax.pack.${s}`)}
              </span>
            </li>
          ))}
        </ol>
      </Page>
      <Page className="min-w-0 flex-1" footer={t('tour.pdf.page', { n: 2, total: 34 })}>
        <p className="text-[12px] font-semibold" style={{ color: TEAL }}>
          3. {t('tax.pack.s3')}
        </p>
        <FlowDiagram />
        <table className="mt-1 w-full text-[9.5px]">
          <thead>
            <tr className="text-white" style={{ background: TEAL }}>
              <th className="px-1.5 py-0.5 text-left font-semibold">{t('tour.pdf.item')}</th>
              <th className="px-1.5 py-0.5 text-right font-semibold">USD</th>
            </tr>
          </thead>
          <tbody>
            {(
              [
                ['in1', '$9,379.85'],
                ['in2', '$8,199.28'],
                ['in3', '$84.24'],
                ['out1', '$17,669.78'],
              ] as const
            ).map(([k, v], i) => (
              <tr
                key={k}
                className={`tour-row ${i % 2 ? 'bg-neutral-100' : ''}`}
                style={{ animationDelay: `${300 + i * 80}ms` }}
              >
                <td className="px-1.5 py-0.5">{t(`tour.pdf.${k}`)}</td>
                <td className="px-1.5 py-0.5 text-right tabular-nums">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Page>
    </div>
  );
}

function Page({ className, footer, children }: { className: string; footer: string; children: React.ReactNode }) {
  return (
    <div className={`flex flex-col rounded-sm bg-white p-3 text-neutral-900 shadow-lg ${className}`}>
      <div className="flex-1">{children}</div>
      <p className="mt-2 text-right text-[8px] text-neutral-400">{footer}</p>
    </div>
  );
}

/** The pack's money-flow (Sankey) page in miniature: where the USD came from and where it went. */
function FlowDiagram() {
  const { t } = useTranslation();
  return (
    <svg viewBox="-40 0 340 120" className="mt-1 w-full" aria-hidden>
      <path d="M58 10 C 120 10, 120 30, 150 30 L150 62 C 120 62, 120 50, 58 50 Z" fill="#c4ddd9" />
      <path d="M58 58 C 120 58, 120 62, 150 62 L150 96 C 120 96, 120 96, 58 96 Z" fill="#c7dbe6" />
      <path d="M58 104 C 120 104, 120 97, 150 97 L150 99 C 120 99, 120 107, 58 107 Z" fill="#e8c9b0" />
      <path d="M160 30 L232 12 L232 110 L160 99 Z" fill="#cdd9f6" />
      <rect x={50} y={10} width={8} height={40} fill={TEAL} />
      <rect x={50} y={58} width={8} height={38} fill="#1877a8" />
      <rect x={50} y={104} width={8} height={3} fill="#7c3aed" />
      <rect x={150} y={30} width={10} height={70} fill={TEAL} />
      <rect x={232} y={12} width={8} height={98} fill="#2563eb" />
      <g className="text-[7px]" fill="#111">
        <text x={46} y={26} textAnchor="end" className="font-semibold">
          {t('tour.pdf.n1')}
        </text>
        <text x={46} y={74} textAnchor="end" className="font-semibold">
          {t('tour.pdf.n2')}
        </text>
        <text x={46} y={108} textAnchor="end" className="font-semibold">
          {t('tour.pdf.n3')}
        </text>
        <text x={155} y={112} textAnchor="middle" className="font-semibold">
          {t('tour.pdf.account')}
        </text>
        <text x={244} y={58} className="font-semibold">
          {t('tour.pdf.buy')}
        </text>
        <text x={244} y={67} fill="#64748b">
          $17,669.78
        </text>
      </g>
    </svg>
  );
}
