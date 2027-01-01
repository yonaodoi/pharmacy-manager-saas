import { Component, ReactNode, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from '@/lib/auth';
import { AuthScreen } from '@/components/AuthScreen';
import { AppShell, Page, canOpenPage } from '@/components/AppShell';
import { Dashboard } from '@/components/Dashboard';
import { POS } from '@/components/POS';
import { Products } from '@/components/Products';
import { Purchases } from '@/components/Purchases';
import { Customers } from '@/components/Customers';
import { Suppliers } from '@/components/Suppliers';
import { Expenses } from '@/components/Expenses';
import { Accounting } from '@/components/Accounting';
import { Reports } from '@/components/Reports';
import { AuditTrail } from '@/components/AuditTrail';
import { Stocktake } from '@/components/Stocktake';
import { Settings } from '@/components/Settings';
import { ArchiveRecords } from '@/components/ArchiveRecords';
import { DocPreviewHost } from '@/components/DocPreview';
import { DialogHost, Toaster, Button, Loading } from '@/components/ui';
import { WifiOff, Store, Warehouse } from 'lucide-react';
import { getMode, MODE_EVENT, type Mode } from '@/lib/mode';
import { refreshSnapshot } from '@/lib/offline';
import { startVersionWatch } from '@/lib/versionWatch';
import { prepareAlertSounds } from '@/lib/sound';
import type { StocktakePOSAdjustment } from '@/lib/types';
import { PlatformDashboard } from '@/components/PlatformDashboard';
import { TenantLogin } from '@/components/TenantLogin';
import { UrsForm } from '@/components/UrsForm';

class PageErrorBoundary extends Component<{ page: Page; onReset: () => void; children: ReactNode }, { hasError: boolean; message: string }> {
  state = { hasError: false, message: '' };
  static getDerivedStateFromError(error: unknown) { return { hasError: true, message: error instanceof Error ? error.message : 'An unexpected error occurred while displaying this page.' }; }
  componentDidCatch(error: unknown, info: unknown) { console.error('Pharmacy Manager page error:', error, info); }
  componentDidUpdate(prev: { page: Page }) { if (prev.page !== this.props.page && this.state.hasError) this.setState({ hasError: false, message: '' }); }
  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="max-w-xl mx-auto py-10">
        <div className="rounded-2xl border border-red-200 bg-white p-6 shadow-card">
          <h2 className="text-lg font-semibold text-slate-900">This page could not be displayed</h2>
          <p className="mt-1 text-sm text-slate-600">Your data is safe. Try again or go to the Dashboard.</p>
          <details className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-500"><summary className="cursor-pointer font-medium text-slate-700">Technical details</summary><div className="mt-2 break-words">{this.state.message}</div></details>
          <div className="mt-5 flex gap-2"><Button onClick={() => this.setState({ hasError: false, message: '' })}>Try again</Button><Button variant="outline" onClick={this.props.onReset}>Go to Dashboard</Button></div>
        </div>
      </div>
    );
  }
}

const PAGE_KEY = 'pm-last-page';
function MainApp() {
  const { session, profile, loading, connectionError, retry, hasPermission, adminCan, settings, offlineStart } = useAuth();
  const [page, setPageState] = useState<Page>(() => { try { return (sessionStorage.getItem(PAGE_KEY) as Page) || 'dashboard'; } catch { return 'dashboard'; } });
  const [creditSaleCustomerId, setCreditSaleCustomerId] = useState<string | null>(null);
  const [stocktakePOSAdjustment, setStocktakePOSAdjustment] = useState<StocktakePOSAdjustment | null>(null);
  const [resumeStocktakeId, setResumeStocktakeId] = useState<string | null>(null);
  const setPage = (p: Page) => { setPageState(p); try { sessionStorage.setItem(PAGE_KEY, p); } catch { /* ignore */ } };
  const startCreditSale = (customerId: string) => { setCreditSaleCustomerId(customerId); setPage('pos'); };
  const startStocktakePOSAdjustment = (request: StocktakePOSAdjustment) => { setStocktakePOSAdjustment(request); setPage('pos'); };
  const returnToStocktake = (stocktakeId: string) => { setStocktakePOSAdjustment(null); setResumeStocktakeId(stocktakeId); setPage('stocktake'); };
  useEffect(() => { if (profile && !canOpenPage(page, profile.role, hasPermission, settings, adminCan)) setPage('dashboard'); });
  useEffect(() => { if (offlineStart) setPage('pos'); }, [offlineStart]);
  // Retail / Wholesale: reopen every screen on the other data set, staying on the same page.
  const { refreshSettings } = useAuth();
  const [mode, setMode] = useState<Mode>(getMode());
  const [switching, setSwitching] = useState<Mode | null>(null);
  useEffect(() => {
    const h = async () => {
      const m = getMode();
      setSwitching(m);
      const started = Date.now();
      try { await refreshSettings(); } catch { /* shown by the page */ }
      void refreshSnapshot();
      window.setTimeout(() => { setMode(m); setSwitching(null); }, Math.max(0, 450 - (Date.now() - started)));
    };
    window.addEventListener(MODE_EVENT, h);
    return () => window.removeEventListener(MODE_EVENT, h);
  }, [refreshSettings]);

  if (loading) return <div className="min-h-screen flex items-center justify-center"><Loading label="Opening your pharmacy…" /></div>;
  if (connectionError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md text-center bg-white rounded-2xl border border-slate-200 shadow-card p-8">
          <WifiOff className="mx-auto text-amber-600 mb-3" size={32} />
          <h1 className="text-lg font-semibold">Cannot reach the pharmacy server</h1>
          <p className="text-sm text-slate-600 mt-2">{connectionError}</p>
          <Button className="mt-5" onClick={retry}>Try again</Button>
        </div>
      </div>
    );
  }
  if (!session || !profile) return <AuthScreen />;

  const pages: Record<Page, ReactNode> = {
    dashboard: <Dashboard setPage={setPage} />, pos: <POS initialCustomerId={creditSaleCustomerId} onCustomerPrefillHandled={() => setCreditSaleCustomerId(null)} stocktakeAdjustment={stocktakePOSAdjustment} onStocktakeAdjustmentHandled={() => setStocktakePOSAdjustment(null)} onReturnToStocktake={returnToStocktake} />, products: <Products />, purchases: <Purchases />, customers: <Customers onCreditSale={startCreditSale} />, suppliers: <Suppliers />,
    expenses: <Expenses />, accounting: <Accounting />, reports: <Reports />, stocktake: <Stocktake onAdjustInPOS={startStocktakePOSAdjustment} resumeStocktakeId={resumeStocktakeId} onResumeHandled={() => setResumeStocktakeId(null)} />, audit: <AuditTrail onNavigate={setPage} />, settings: <Settings />, archives: <ArchiveRecords />,
  };
  return (
    <>
      <AppShell key={mode} page={page} setPage={setPage}>
        <PageErrorBoundary page={page} onReset={() => setPage('dashboard')}>{pages[page]}</PageErrorBoundary>
      </AppShell>
      {switching && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-white/70 backdrop-blur-sm pm-fade-in" role="status" data-testid="mode-switching">
          <div className="flex items-center gap-3 rounded-2xl bg-white shadow-pop border border-slate-200 px-6 py-4">
            <span className={`h-10 w-10 rounded-xl flex items-center justify-center ${switching === 'wholesale' ? 'bg-amber-100 text-amber-700' : 'bg-brand-100 text-brand-700'}`}>{switching === 'wholesale' ? <Warehouse size={20} /> : <Store size={20} />}</span>
            <div><div className="font-semibold text-slate-900">Opening {switching === 'wholesale' ? 'Wholesale' : 'Retail'}…</div><div className="text-xs text-slate-500">{switching === 'wholesale' ? 'Wholesale stock, prices and customers' : 'Retail stock, prices and customers'}</div></div>
          </div>
        </div>
      )}
    </>
  );
}

export default function App() {
  if (window.location.pathname === '/urs' || window.location.pathname.startsWith('/urs/')) return <UrsForm />;
  if (window.location.pathname === '/platform' || window.location.pathname.startsWith('/platform/')) return <PlatformDashboard />;
  if (window.location.pathname === '/tenant-activate' || window.location.pathname.startsWith('/tenant-activate/')) return <TenantLogin activation />;
  if (window.location.pathname === '/tenant' || window.location.pathname.startsWith('/tenant/')) return <TenantLogin />;
  return <PharmacyApp />;
}

function PharmacyApp() {
  useEffect(() => { startVersionWatch(); }, []);
  useEffect(() => { prepareAlertSounds(); }, []);
  return (
    <AuthProvider>
      <DialogHost>
        <MainApp />
        <Toaster />
        <DocPreviewHost />
      </DialogHost>
    </AuthProvider>
  );
}
