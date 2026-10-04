import type { ChartTheme } from '../charts/theme';
import type { DashboardModel } from '../model';

export interface WidgetProps {
  m: DashboardModel;
  theme: ChartTheme;
  locale: 'th' | 'en';
  /** < 768px: shorter charts, vertical calendar (spec §6.1). */
  phone: boolean;
}

/** A ticker's colour, the same in every chart (stored, sector-toned; see features/colors). */
export function colorOf(colors: DashboardModel['colors'], theme: ChartTheme, symbol: string): string {
  const c = colors[symbol];
  if (c) return c;
  let h = 0;
  for (let i = 0; i < symbol.length; i++) h = (h * 31 + symbol.charCodeAt(i)) | 0;
  return theme.palette[Math.abs(h) % theme.palette.length]!; // only before the worker has assigned colours
}
