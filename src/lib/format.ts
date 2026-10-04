import Decimal from 'decimal.js';
import type { DecStr } from '@/domain/types';

/** Group digits without going through float (spec §5: round only for display). */
export function formatDec(value: DecStr | null | undefined, places = 2): string {
  if (value === null || value === undefined || value === '') return '–';
  const fixed = new Decimal(value).toFixed(places);
  const [int = '0', frac] = fixed.split('.');
  const sign = int.startsWith('-') ? '-' : '';
  const grouped = int.replace('-', '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${grouped}${frac ? `.${frac}` : ''}`;
}

export { formatDate, formatDateTime } from './formatDate';
