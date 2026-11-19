/**
 * The "this sale came from these purchases" stop: picks a sale worth showing on the Sales and cost view (user
 * feedback example: a META sale and the buys behind it), opens it, and words the caption from what the page shows,
 * so the text always matches the figures on screen.
 */
export interface PickedSale {
  el: HTMLElement;
  symbol: string;
  sellDate: string;
  buyDates: string[];
}

/** Marks the chosen card so the overlay can find it again after re-renders. */
export const PICK_ATTR = 'data-tour-pick';

const PREFERRED = ['META', 'NVDA', 'MSFT'];

function read(li: HTMLElement): PickedSale | null {
  const summary = li.querySelector('summary');
  const spans = summary?.querySelectorAll<HTMLElement>('span.flex span');
  const symbol = spans?.[0]?.textContent?.trim() ?? '';
  const sellDate = spans?.[1]?.textContent?.trim() ?? '';
  if (!symbol) return null;
  const buyDates = [...li.querySelectorAll<HTMLElement>('[data-testid="sale-cost-lots"] > li span.font-medium')]
    .map((s) => s.textContent?.trim() ?? '')
    .filter(Boolean);
  return { el: li, symbol, sellDate, buyDates };
}

/** Several purchases make the point best; a preferred ticker breaks ties. */
function score(s: PickedSale): number {
  const lots = Math.min(s.buyDates.length, 4);
  const preferred = PREFERRED.indexOf(s.symbol);
  return lots * 10 + (preferred >= 0 ? PREFERRED.length - preferred : 0);
}

export function pickSale(root: ParentNode = document): PickedSale | null {
  const cards = [...root.querySelectorAll<HTMLElement>('[data-testid="sales-rows"] li[data-testid^="sale-"]')];
  const sales = cards.map(read).filter((s): s is PickedSale => s !== null);
  if (sales.length === 0) return null;
  const best = sales.reduce((a, b) => (score(b) > score(a) ? b : a));
  for (const c of cards) c.removeAttribute(PICK_ATTR);
  best.el.setAttribute(PICK_ATTR, '');
  return best;
}

export function openSale(sale: PickedSale): void {
  const details = sale.el.querySelector('details');
  if (details) details.open = true;
}

export function clearPick(): void {
  for (const el of document.querySelectorAll(`[${PICK_ATTR}]`)) el.removeAttribute(PICK_ATTR);
}
