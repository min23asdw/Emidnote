import type { ChartTheme } from '../charts/theme';
import type { DashboardModel } from '../model';

export interface WidgetProps {
  m: DashboardModel;
  theme: ChartTheme;
  locale: 'th' | 'en';
  /** < 768px: shorter charts, vertical calendar (spec §6.1). */
  phone: boolean;
}
