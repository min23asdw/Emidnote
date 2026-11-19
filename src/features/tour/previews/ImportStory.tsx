import { useTranslation } from 'react-i18next';
import { HAND_FINGERS, HAND_PATH } from '../HandIcon';

/**
 * The tour's last stop (user feedback): Dime!'s confirmation PDF arrives by mail, gets dragged into the app, and comes
 * out as charts, an Excel workbook and the tax PDF. Plain SVG + CSS keyframes (tour.css), looping every 6 s.
 */
export function ImportStory() {
  const { t } = useTranslation();
  return (
    <svg
      viewBox="0 0 640 240"
      className="story w-full rounded-xl border bg-muted/40"
      role="img"
      aria-label={t('tour.story.label')}
      data-testid="tour-story"
    >
      <Mailbox from={t('tour.story.from')} subject={t('tour.story.subject')} />
      <AppWindow drop={t('tour.story.drop')} />

      {/* Flow from the app to what it makes. */}
      {[50, 120, 190].map((y) => (
        <path
          key={y}
          d={`M444 120 C 460 120, 456 ${y}, 474 ${y}`}
          className="story-flow fill-none stroke-primary/60"
          strokeWidth={2}
        />
      ))}

      <Outputs
        charts={t('tour.story.charts')}
        excel={t('tour.story.excel')}
        pdf={t('tour.story.pdf')}
        form={t('tour.story.form')}
      />

      {/* The PDF and the hand dragging it travel together. */}
      <g className="story-pdf" style={{ transformOrigin: 'center' }}>
        <PdfDoc x={62} y={96} />
      </g>
      <g className="story-grab">
        <g transform="translate(82 118) scale(1.5)">
          <path d={HAND_PATH} fill="#fff" stroke="#111" strokeWidth={1.2} strokeLinejoin="round" />
          <path d={HAND_FINGERS} fill="none" stroke="#111" strokeWidth={1} strokeLinecap="round" />
        </g>
      </g>
    </svg>
  );
}

function Mailbox({ from, subject }: { from: string; subject: string }) {
  return (
    <g>
      <rect x={16} y={30} width={150} height={180} rx={12} className="fill-card stroke-border" strokeWidth={1.5} />
      <text x={30} y={52} className="fill-muted-foreground text-[11px]">
        ✉ Inbox
      </text>
      <rect x={28} y={62} width={126} height={30} rx={6} className="fill-primary/10" />
      <text x={36} y={75} className="fill-foreground text-[10px] font-semibold">
        {from}
      </text>
      <text x={36} y={87} className="fill-muted-foreground text-[9px]">
        {subject}
      </text>
      {/* Envelope the PDF comes out of. */}
      <rect
        x={40}
        y={128}
        width={90}
        height={60}
        rx={6}
        className="fill-background stroke-muted-foreground"
        strokeWidth={1.5}
      />
      <path d="M40 132 L85 162 L130 132" className="fill-none stroke-muted-foreground" strokeWidth={1.5} />
      <rect x={28} y={196} width={80} height={5} rx={2.5} className="fill-muted" />
    </g>
  );
}

function PdfDoc({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path
        d="M0 4a4 4 0 0 1 4-4h28l14 14v40a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4z"
        fill="#fff"
        stroke="#b91c1c"
        strokeWidth={1.5}
      />
      <path d="M32 0v14h14" fill="none" stroke="#b91c1c" strokeWidth={1.5} />
      <rect x={6} y={22} width={30} height={12} rx={2} fill="#dc2626" />
      <text x={21} y={31} textAnchor="middle" fill="#fff" className="text-[8px] font-bold">
        PDF
      </text>
      {[40, 46].map((ly) => (
        <rect key={ly} x={6} y={ly} width={32} height={3} rx={1.5} fill="#e5e7eb" />
      ))}
    </g>
  );
}

function AppWindow({ drop }: { drop: string }) {
  return (
    <g>
      <rect x={196} y={20} width={248} height={200} rx={12} className="fill-card stroke-border" strokeWidth={1.5} />
      <path d="M196 32a12 12 0 0 1 12-12h224a12 12 0 0 1 12 12v12H196z" className="fill-muted" />
      {[210, 222, 234].map((cx, i) => (
        <circle key={cx} cx={cx} cy={32} r={4} fill={['#f87171', '#fbbf24', '#34d399'][i]} />
      ))}
      <image href="/icons/logo.svg" x={250} y={25} width={14} height={14} />
      <text x={268} y={36} className="fill-foreground text-[10px] font-semibold">
        EmidNote
      </text>
      {[0, 1, 2, 3].map((i) => (
        <rect
          key={i}
          x={212 + i * 50}
          y={52}
          width={42}
          height={10}
          rx={5}
          className={i === 1 ? 'fill-primary/30' : 'fill-muted'}
        />
      ))}
      <rect
        x={226}
        y={76}
        width={188}
        height={88}
        rx={10}
        className="fill-none stroke-muted-foreground/60"
        strokeWidth={1.5}
        strokeDasharray="6 5"
      />
      <rect
        x={226}
        y={76}
        width={188}
        height={88}
        rx={10}
        className="story-drop fill-primary/15 stroke-primary"
        strokeWidth={2}
      />
      <path
        d="M320 98v26m-10-16 10-10 10 10"
        className="fill-none stroke-primary"
        strokeWidth={2.5}
        strokeLinecap="round"
      />
      <text x={320} y={150} textAnchor="middle" className="fill-muted-foreground text-[10px]">
        {drop}
      </text>
      <rect x={226} y={182} width={188} height={8} rx={4} className="fill-muted" />
      <rect x={226} y={182} width={188} height={8} rx={4} className="story-progress fill-primary" />
    </g>
  );
}

function Outputs({ charts, excel, pdf, form }: { charts: string; excel: string; pdf: string; form: string }) {
  return (
    <g>
      <g className="story-out" data-n="0">
        <rect x={476} y={22} width={148} height={56} rx={10} className="fill-card stroke-border" strokeWidth={1.5} />
        {[0, 1, 2, 3].map((i) => (
          <rect
            key={i}
            x={488 + i * 12}
            y={62 - (i + 1) * 6}
            width={8}
            height={(i + 1) * 6}
            rx={2}
            className="fill-primary/40"
          />
        ))}
        <path
          d="M540 64 L556 52 L570 58 L590 36 L612 42"
          className="story-line fill-none stroke-primary"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text x={488} y={36} className="fill-foreground text-[10px] font-semibold">
          {charts}
        </text>
      </g>
      <g className="story-out" data-n="1">
        <rect x={476} y={92} width={148} height={56} rx={10} className="fill-card stroke-border" strokeWidth={1.5} />
        {/* A plain sheet grid in the app's teal, not a spreadsheet product's logo. */}
        <rect x={488} y={104} width={32} height={32} rx={6} fill="#127369" />
        <rect x={494} y={110} width={20} height={20} rx={1.5} fill="none" stroke="#fff" strokeWidth={1.5} />
        <path d="M494 116.7h20M494 123.3h20M500.7 110v20" stroke="#fff" strokeWidth={1.2} />
        {[0, 1, 2].map((r) => (
          <rect
            key={r}
            x={528}
            y={106 + r * 10}
            width={84}
            height={6}
            rx={2}
            fill={r === 0 ? '#127369' : '#d1d5db'}
            opacity={r === 0 ? 0.8 : 1}
          />
        ))}
        <text x={528} y={142} className="fill-muted-foreground text-[9px]">
          {excel}
        </text>
      </g>
      <g className="story-out" data-n="2">
        <rect x={476} y={162} width={148} height={56} rx={10} className="fill-card stroke-border" strokeWidth={1.5} />
        <g transform="translate(488 168) scale(0.78)">
          <PdfDoc x={0} y={0} />
        </g>
        <text x={532} y={186} className="fill-foreground text-[10px] font-semibold">
          {pdf}
        </text>
        <text x={532} y={202} className="fill-muted-foreground text-[9px]">
          {form}
        </text>
      </g>
    </g>
  );
}
