/**
 * The tour's stops, in order: language and theme first (user feedback: a new visitor is sent through the tour, so they
 * pick these before reading it), then Dashboard → Transactions → Tax → Experimental → Import (user feedback). Text lives in
 * i18n under `tour.steps.<id>`; a step names the page it needs and the element it points at.
 */
/** 'setup' (language and theme) has no chip of its own. */
export type TourSection = 'setup' | 'dashboard' | 'transactions' | 'tax' | 'experimental' | 'import';

/** What the tour shows after the hand taps: a picture of the file that button makes, or the import story. */
export type TourPreview = 'xlsx' | 'salesXlsx' | 'pdf' | 'story';

export interface TourStep {
  id: string;
  section: TourSection;
  /** Path and query the step needs; the tour navigates there when it differs. */
  route: string;
  /** CSS selector of the element to spotlight. None: a centred card. */
  target?: string;
  /** The hand taps the target (and then the preview, if any, opens). */
  tap?: boolean;
  preview?: TourPreview;
  /** Opens one sale's purchases and words the caption from it. */
  action?: 'openSale';
  /** Auto-advance: how long this stop stays before the tour moves on by itself (user feedback, per stop; 5 s by default).
   *  The first stop and the last one wait for the user, so theirs is not used. */
  autoMs: number;
}

const DASH = '/?sample=1';
const EXP = '/experimental?sample=1';

export const TOUR_STEPS: readonly TourStep[] = [
  { id: 'prefs', section: 'setup', route: DASH, autoMs: 5_000 },
  // Opens on the whole idea in one picture (user feedback: the import story first, not last), then what it does.
  { id: 'welcome', section: 'dashboard', route: DASH, preview: 'story', autoMs: 6_000 },
  { id: 'features', section: 'dashboard', route: DASH, autoMs: 5_000 },
  { id: 'kpi', section: 'dashboard', route: DASH, target: '[data-testid="kpi-strip"]', autoMs: 5_000 },
  { id: 'insights', section: 'dashboard', route: DASH, target: '[data-testid="insights"]', autoMs: 4_000 },
  { id: 'charts', section: 'dashboard', route: DASH, target: '[data-testid="widgets"] [data-tile]', autoMs: 4_000 },
  {
    id: 'txExcel',
    section: 'transactions',
    route: '/transactions',
    target: '[data-testid="export-xlsx"]',
    tap: true,
    preview: 'xlsx',
    autoMs: 5_000,
  },
  {
    id: 'salesTab',
    section: 'transactions',
    route: '/transactions',
    target: '[data-testid="tx-view-sales"]',
    tap: true,
    autoMs: 2_000,
  },
  {
    id: 'salesExcel',
    section: 'transactions',
    route: '/transactions?view=sales',
    target: '[data-testid="sales-xlsx"]',
    tap: true,
    preview: 'salesXlsx',
    autoMs: 5_000,
  },
  {
    id: 'saleLots',
    section: 'transactions',
    route: '/transactions?view=sales',
    target: '[data-testid="sales-rows"] li[data-testid^="sale-"]',
    tap: true,
    action: 'openSale',
    autoMs: 4_000,
  },
  { id: 'taxSummary', section: 'tax', route: '/tax', target: '[data-testid="tax-summary"]', autoMs: 4_000 },
  {
    id: 'taxReport',
    section: 'tax',
    route: '/tax',
    target: '[data-testid="tax-tool-report"]',
    tap: true,
    preview: 'pdf',
    autoMs: 5_000,
  },
  { id: 'expEquity', section: 'experimental', route: EXP, target: '[data-tile="exp-equity"]', autoMs: 4_000 },
  { id: 'expHindsight', section: 'experimental', route: EXP, target: '[data-tile="exp-hindsight"]', autoMs: 4_000 },
  { id: 'import', section: 'import', route: '/import', target: '[data-tour="import-drop"]', autoMs: 5_000 },
];

/** What the user has of their own: imported documents, and (Experimental) market prices already fetched. */
export interface OwnData {
  documents: boolean;
  perf: boolean;
}

/**
 * The page a step opens. With the user's own data the tour shows it, not the sample (user feedback: sample numbers
 * next to their own were confusing). Experimental needs fetched prices too; without them it stays on the sample.
 */
export function routeFor(step: TourStep, own: OwnData): string {
  if (!step.route.endsWith('?sample=1')) return step.route;
  const mine = step.section === 'experimental' ? own.documents && own.perf : own.documents;
  return mine ? step.route.slice(0, -'?sample=1'.length) : step.route;
}

export const TOUR_SECTIONS: readonly Exclude<TourSection, 'setup'>[] = ['dashboard', 'transactions', 'tax', 'experimental', 'import'];
