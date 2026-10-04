import { Component, type ReactNode } from 'react';
import { Link } from 'react-router';
import i18n from '@/i18n';

interface State {
  failed: boolean;
}

/**
 * If anything in the Tax page throws (bad stored data that slipped past validation), show what to do instead of a
 * blank router error page (audit). Nothing is logged or sent anywhere: the app has no telemetry.
 */
export class TaxErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className="space-y-3 rounded-card border border-danger/40 bg-danger/10 p-5"
        data-testid="tax-crash"
      >
        <p className="font-medium">{i18n.t('tax.crash.title')}</p>
        <p className="text-sm">{i18n.t('tax.crash.body')}</p>
        <div className="flex flex-wrap gap-3 text-sm">
          <button type="button" className="min-h-11 underline" onClick={() => location.reload()}>
            {i18n.t('tax.crash.reload')}
          </button>
          <Link to="/settings#backup" className="inline-flex min-h-11 items-center underline">
            {i18n.t('tax.crash.backup')}
          </Link>
        </div>
      </div>
    );
  }
}
