import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { Layout } from './Layout';
import { NeedsDocuments } from './NeedsDocuments';
import { VaultGate } from './VaultGate';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { TaxErrorBoundary } from '@/features/tax/TaxErrorBoundary';
import { ChartLoader } from '@/components/ChartLoader';
import * as load from './routeLoaders';

/**
 * Routes other than the Dashboard load on first visit, so the first paint doesn't parse the table, review, import
 * and backup code (TanStack Table, zod, …). They are also fetched ahead of time (routeLoaders.ts: when idle, and on
 * hover or touch of a nav link), and everything is precached by the service worker, so it works offline.
 */
const ImportPage = lazy(() => load.loadImport().then((m) => ({ default: m.ImportPage })));
const TransactionsPage = lazy(() => load.loadTransactions().then((m) => ({ default: m.TransactionsPage })));
const ReviewPage = lazy(() => load.loadReview().then((m) => ({ default: m.ReviewPage })));
const TaxPage = lazy(() => load.loadTax().then((m) => ({ default: m.TaxPage })));
const GmailGuidePage = lazy(() => load.loadGmailGuide().then((m) => ({ default: m.GmailGuidePage })));
const OutlookGuidePage = lazy(() => load.loadOutlookGuide().then((m) => ({ default: m.OutlookGuidePage })));
const ExperimentalPage = lazy(() => load.loadExperimental().then((m) => ({ default: m.ExperimentalPage })));
const LegalPage = lazy(() => load.loadLegal().then((m) => ({ default: m.LegalPage })));
const SettingsPage = lazy(() => load.loadSettings().then((m) => ({ default: m.SettingsPage })));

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
