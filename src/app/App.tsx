import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { Layout } from './Layout';
import { NeedsDocuments } from './NeedsDocuments';
import { VaultGate } from './VaultGate';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { TaxErrorBoundary } from '@/features/tax/TaxErrorBoundary';
import { ChartLoader } from '@/components/ChartLoader';
import * as load from './routeLoaders';
import type { PageLoader } from './routeLoaders';

/**
 * Routes other than the Dashboard load on first visit, so the first paint doesn't parse the table, review, import
 * and backup code (TanStack Table, zod, …). They are also fetched ahead of time (routeLoaders.ts: when idle, and on
 * hover or touch of a nav link), and everything is precached by the service worker, so it works offline.
 */
/**
 * A lazy page that shows at once when its code was already fetched (ahead of time, or by an earlier visit). React reads
 * a thenable that resolves on the spot without suspending; a real promise always suspended the first render, and React
 * held that page back for about 300 ms (user feedback: the tour's switch to Experimental lagged).
 */
function lazyPage<M>(loader: PageLoader<M>, pick: (m: M) => ComponentType) {
  return lazy(() => {
    const m = loader.loaded();
    if (!m) return loader().then((mod) => ({ default: pick(mod) }));
    const ready = { default: pick(m) };
    return { then: (ok: (v: typeof ready) => unknown) => ok(ready) } as unknown as Promise<typeof ready>;
  });
}

const ImportPage = lazyPage(load.loadImport, (m) => m.ImportPage);
const TransactionsPage = lazyPage(load.loadTransactions, (m) => m.TransactionsPage);
const ReviewPage = lazyPage(load.loadReview, (m) => m.ReviewPage);
const TaxPage = lazyPage(load.loadTax, (m) => m.TaxPage);
const GmailGuidePage = lazyPage(load.loadGmailGuide, (m) => m.GmailGuidePage);
const OutlookGuidePage = lazyPage(load.loadOutlookGuide, (m) => m.OutlookGuidePage);
const ExperimentalPage = lazyPage(load.loadExperimental, (m) => m.ExperimentalPage);
const LegalPage = lazyPage(load.loadLegal, (m) => m.LegalPage);
const SettingsPage = lazyPage(load.loadSettings, (m) => m.SettingsPage);

const page = (node: ReactNode) => <Suspense fallback={<ChartLoader />}>{node}</Suspense>;

// Spec §10.1 information architecture.
const router = createBrowserRouter([
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'import', element: page(<ImportPage />) },
      // How to get the files out of the mailbox Dime writes to (user feedback).
      { path: 'import/gmail', element: page(<GmailGuidePage />) },
      { path: 'import/outlook', element: page(<OutlookGuidePage />) },
      {
        path: 'transactions',
        element: page(
          <NeedsDocuments page="transactions">
            <TransactionsPage />
          </NeedsDocuments>,
        ),
      },
      {
        path: 'review',
        element: page(
          <NeedsDocuments page="review">
            <ReviewPage />
          </NeedsDocuments>,
        ),
      },
      {
        path: 'tax',
        element: page(
          <NeedsDocuments page="tax">
            <TaxErrorBoundary>
              <TaxPage />
            </TaxErrorBoundary>
          </NeedsDocuments>,
        ),
      },
      { path: 'experimental', element: page(<ExperimentalPage />) },
      { path: 'settings', element: page(<SettingsPage />) },
      { path: 'legal', element: page(<LegalPage />) },
    ],
  },
]);

export function App() {
  return (
    <VaultGate>
      <RouterProvider router={router} />
    </VaultGate>
  );
}
