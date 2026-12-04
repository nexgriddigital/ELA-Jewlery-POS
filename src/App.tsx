import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Menu, Cloud, CloudOff, RefreshCw, X } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PosProvider, usePos } from './context/PosContext';
import { WelcomeGate } from './components/WelcomeGate';
import { AccessPendingGate } from './components/AccessPendingGate';
import { WelcomeLoadingScreen } from './components/WelcomeLoadingScreen';
import { Sidebar } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { ActiveView } from './types/pos';

const PosRegisterView = lazy(() =>
  import('./components/PosRegisterView').then((m) => ({ default: m.PosRegisterView }))
);
const SalesLedgerView = lazy(() =>
  import('./components/SalesLedgerView').then((m) => ({ default: m.SalesLedgerView }))
);
const InventoryView = lazy(() =>
  import('./components/InventoryView').then((m) => ({ default: m.InventoryView }))
);
const PurchasesView = lazy(() =>
  import('./components/PurchasesView').then((m) => ({ default: m.PurchasesView }))
);
const LabelStudioView = lazy(() =>
  import('./components/LabelStudioView').then((m) => ({ default: m.LabelStudioView }))
);
const ReportsView = lazy(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const DebtCreditView = lazy(() =>
  import('./components/DebtCreditView').then((m) => ({ default: m.DebtCreditView }))
);
const StaffView = lazy(() =>
  import('./components/StaffView').then((m) => ({ default: m.StaffView }))
);
const ResetCenterView = lazy(() =>
  import('./components/ResetCenterView').then((m) => ({ default: m.ResetCenterView }))
);

const VIEW_LABELS: Record<ActiveView, string> = {
  dashboard: 'Dashboard',
  pos: 'POS Register',
  sales: 'Sales Ledger',
  inventory: 'Inventory',
  purchases: 'Purchases',
  labels: 'Label Studio',
  reports: 'Reports & Valuation',
  debts: 'Debt & Credit',
  staff: 'Users & Staff',
  reset: 'System Reset',
};

const ViewLoadingFallback: React.FC = () => (
  <div className="bg-white border border-[#E8DFD3] rounded-xl p-8 flex items-center justify-center gap-3 text-sm text-[#766257]">
    <RefreshCw className="w-4 h-4 text-[#BE1A1A] animate-spin" aria-hidden="true" />
    <span>Loading workspace view...</span>
  </div>
);

const PosShell: React.FC = () => {
  const {
    user,
    enteredApp,
    authReady,
    accessStatus,
    currentUserRole,
    can,
    authorizedMemberCount,
    autoSyncStatus,
    pendingSyncCount,
    lastSyncedAt,
    activeCashierName,
    toast,
    dismissToast,
  } = usePos();

  const [activeView, setActiveView] = useState<ActiveView>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Redirect to POS if current role loses permission for the active tab
  useEffect(() => {
    if (activeView === 'purchases' && !can('purchases')) setActiveView('pos');
    if (activeView === 'staff' && !can('staff_admin')) setActiveView('pos');
    if (activeView === 'reset' && !can('system_reset')) setActiveView('pos');
  }, [activeView, can]);

  if (!authReady || (user && accessStatus === 'checking')) {
    return (
      <WelcomeLoadingScreen
        userName={user?.displayName || undefined}
        subtitle="Connecting to shared ELA Jewelry database..."
      />
    );
  }

  if (user && accessStatus === 'unauthorized') {
    return <AccessPendingGate />;
  }

  if (!enteredApp) {
    return <WelcomeGate />;
  }

  return (
    <div className="min-h-screen flex bg-[#FAF8F5] text-[#231712]">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb Left — Shared Store & Operator Context Right */}
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#E8DFD3] px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 rounded-lg text-[#231712] hover:bg-[#FAF8F5] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-display font-semibold text-[#231712] whitespace-nowrap">
                ELA Jewelry
              </span>
              <span className="text-[#C8B9AE]" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-[#766257] truncate">
                {VIEW_LABELS[activeView]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs text-[#766257] shrink-0 whitespace-nowrap">
            <span className="hidden sm:inline">
              {activeCashierName}{' '}
              <span className="text-[#BE1A1A] font-semibold">({currentUserRole})</span>
            </span>
            <span className="hidden sm:inline text-[#D8CBBF]" aria-hidden="true">
              ·
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-[#231712]">
              {autoSyncStatus === 'offline' ? (
                <CloudOff className="w-3.5 h-3.5 text-[#D0311E]" aria-hidden="true" />
              ) : autoSyncStatus === 'syncing' ? (
                <RefreshCw className="w-3.5 h-3.5 text-[#B45309] animate-spin" aria-hidden="true" />
              ) : (
                <Cloud className="w-3.5 h-3.5 text-[#16A34A]" aria-hidden="true" />
              )}
              <span className="sm:hidden">
                {autoSyncStatus === 'offline'
                  ? 'Offline'
                  : autoSyncStatus === 'syncing'
                  ? 'Syncing'
                  : 'Auto-Sync'}
              </span>
              <span className="hidden sm:inline">
                {autoSyncStatus === 'offline'
                  ? `Auto-Sync · Offline${pendingSyncCount > 0 ? ` (${pendingSyncCount} queued)` : ''}`
                  : autoSyncStatus === 'syncing'
                  ? 'Auto-Sync · Syncing...'
                  : pendingSyncCount > 0
                  ? `Auto-Sync · ${pendingSyncCount} pending · ${authorizedMemberCount} users`
                  : `Auto-Sync · ${authorizedMemberCount} users`}
              </span>
              <span className="hidden md:inline font-mono text-[#766257]">({lastSyncedAt})</span>
            </span>
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <main className="flex-1 p-4 pb-20 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          <Suspense fallback={<ViewLoadingFallback />}>
            {activeView === 'dashboard' && <DashboardView onNavigate={setActiveView} />}
            {activeView === 'pos' && <PosRegisterView />}
            {activeView === 'sales' && <SalesLedgerView />}
            {activeView === 'inventory' && <InventoryView />}
            {activeView === 'purchases' && can('purchases') && <PurchasesView />}
            {activeView === 'labels' && <LabelStudioView />}
            {activeView === 'reports' && <ReportsView />}
            {activeView === 'debts' && <DebtCreditView />}
            {activeView === 'staff' && can('staff_admin') && <StaffView />}
            {activeView === 'reset' && can('system_reset') && <ResetCenterView />}
          </Suspense>
        </main>
      </div>

      {/* Live Toast Feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 left-4 right-4 sm:left-auto sm:right-5 z-50 sm:max-w-md px-4 py-3 rounded-xl border shadow-lg flex items-center justify-between gap-3 text-sm no-print ${
            toast.kind === 'error'
              ? 'bg-[#BE1A1A] border-[#D0311E] text-white'
              : toast.kind === 'success'
              ? 'bg-[#231712] border-[#F7D87F]/50 text-[#F8EBAB]'
              : 'bg-white border-[#E8DFD3] text-[#231712]'
          }`}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Dismiss notification"
            className="p-1 opacity-75 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <PosProvider>
        <PosShell />
      </PosProvider>
    </ErrorBoundary>
  );
}
