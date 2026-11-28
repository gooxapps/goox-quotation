import React, { useCallback, useEffect, useState } from 'react';
import { SiteLayout } from './components/Layout.tsx';
import { AuthProvider } from './context/AuthContext.tsx';
import { apiRequest } from './lib/api.ts';
import { AdminDashboard } from './pages/AdminDashboard.tsx';
import { QuotationGenerator } from './pages/QuotationGenerator.tsx';
import { TrackAndPay } from './pages/TrackAndPay.tsx';
import type { BootstrapData } from './types/platform.ts';

function PlatformRouter() {
  const [path, setPath] = useState<string>(() => window.location.pathname || '/');
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);

  const loadBootstrap = useCallback(async () => {
    try {
      const data = await apiRequest<BootstrapData>('/api/public/bootstrap');
      setBootstrap(data);
      setBootstrapError(null);
    } catch (err) {
      setBootstrapError(err instanceof Error ? err.message : 'Unable to load GooxApps catalogue');
    }
  }, []);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    const targetUrl = new URL(nextPath, window.location.origin);
    if (nextPath !== `${window.location.pathname}${window.location.search}`) {
      window.history.pushState({}, '', nextPath);
    }
    setPath(targetUrl.pathname);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  return (
    <SiteLayout currentPath={path} onNavigate={navigate} bootstrap={bootstrap}>
      {bootstrapError && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
          <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 text-sm rounded-xl">
            {bootstrapError}
          </div>
        </div>
      )}

      {path === '/admin' ? (
        <AdminDashboard
          bootstrap={bootstrap}
          onBootstrapRefresh={loadBootstrap}
          onNavigate={navigate}
        />
      ) : path === '/track' || path === '/invoice' ? (
        <TrackAndPay bootstrap={bootstrap} onNavigate={navigate} />
      ) : (
        <QuotationGenerator bootstrap={bootstrap} onNavigate={navigate} />
      )}
    </SiteLayout>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <PlatformRouter />
    </AuthProvider>
  );
}
