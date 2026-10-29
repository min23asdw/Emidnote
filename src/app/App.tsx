import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { Layout } from './Layout';
import { NeedsDocuments } from './NeedsDocuments';
import { VaultGate } from './VaultGate';
import { DashboardPage } from '@/features/dashboard/DashboardPage';

/**
 * Routes other than the Dashboard load on first visit, so the first paint doesn't parse the table, review, import
 * and backup code (TanStack Table, zod, …). Everything is precached by the service worker, so it works offline.
 */
const ImportPage = lazy(() => import('@/features/import/ImportPage').then((m) => ({ default: m.ImportPage })));
const TransactionsPage = lazy(() =>
  import('@/features/transactions/TransactionsPage').then((m) => ({ default: m.TransactionsPage })),
);
const ReviewPage = lazy(() => import('@/features/review/ReviewPage').then((m) => ({ default: m.ReviewPage })));
import { TaxErrorBoundary } from '@/features/tax/TaxErrorBoundary';
const TaxPage = lazy(() => import('@/features/tax/TaxPage').then((m) => ({ default: m.TaxPage })));
const GmailGuidePage = lazy(() =>
  import('@/features/import/guide/GmailGuidePage').then((m) => ({ default: m.GmailGuidePage })),
);
const OutlookGuidePage = lazy(() =>
  import('@/features/import/guide/OutlookGuidePage').then((m) => ({ default: m.OutlookGuidePage })),
);
const ExperimentalPage = lazy(() =>
  import('@/features/experimental/ExperimentalPage').then((m) => ({ default: m.ExperimentalPage })),
);
const LegalPage = lazy(() => import('@/features/legal/LegalPage').then((m) => ({ default: m.LegalPage })));
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));

const page = (node: ReactNode) => (
  <Suspense fallback={<div className="h-64 animate-pulse rounded-card bg-muted" aria-busy="true" />}>{node}</Suspense>
);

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
