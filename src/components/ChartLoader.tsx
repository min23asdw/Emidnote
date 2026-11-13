import { useTranslation } from 'react-i18next';

/**
 * The loading animation: a chart line drawing itself upward, as in the logo. The same markup is the boot screen in
 * index.html, whose inline <style> holds the `boot-*` classes (they must work before the app's CSS arrives, and that
 * <style> stays in <head> for the app's lifetime). Keep the two SVGs in sync. Fades in after 0.3 s, so a fast load
 * shows nothing at all.
 */
export function ChartLoader() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-64 items-center justify-center" aria-busy="true" data-testid="chart-loader">
      <svg className="boot-chart" width="96" height="96" viewBox="0 0 100 100" role="img" aria-label={t('app.loading')}>
        <path
          d="M14 30H86M14 50H86M14 70H86"
          stroke="#059669"
          strokeOpacity="0.15"
          strokeWidth="2"
          strokeDasharray="2 6"
          strokeLinecap="round"
        />
        <path d="M14 82H86" stroke="#059669" strokeOpacity="0.3" strokeWidth="2" strokeLinecap="round" />
        <g fill="none" stroke="#059669" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round">
          <path className="boot-line" pathLength={100} d="M18 70L40 48L55 59L80 30" />
          <path className="boot-arrow" d="M69 27H83V41" />
        </g>
      </svg>
    </div>
  );
}
