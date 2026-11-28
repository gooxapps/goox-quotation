import { Menu, X } from 'lucide-react';
import React, { useState } from 'react';
import type { BootstrapData } from '../types/platform.ts';

interface LayoutProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  bootstrap: BootstrapData | null;
  children: React.ReactNode;
}

export function SiteLayout({ currentPath, onNavigate, bootstrap, children }: LayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const brandName = bootstrap?.company?.companyName || 'GooxApps';

  const navItems = [
    { label: 'Quote Generator', path: '/' },
    { label: 'Track & Pay', path: '/track' },
    { label: 'Admin', path: '/admin' },
  ];

  const handleNav = (path: string) => {
    setMobileOpen(false);
    onNavigate(path);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Strict 3-zone Top Bar Contract (Navy wordmark, clean text links, 1 Gold CTA) */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text wordmark */}
          <button
            type="button"
            onClick={() => handleNav('/')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 rounded"
          >
            {brandName}
          </button>

          {/* Zone 2: Clean single-line text nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            {navItems.map((item) => {
              const active =
                item.path === '/'
                  ? currentPath === '/' || currentPath === '/quote'
                  : currentPath.startsWith(item.path);
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => handleNav(item.path)}
                  className={`whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer border-b-2 ${
                    active
                      ? 'text-slate-900 border-amber-600 font-semibold'
                      : 'border-transparent hover:text-slate-900 hover:border-slate-300'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary CTA */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => handleNav(currentPath === '/track' ? '/' : '/track')}
              className="hidden sm:inline-flex items-center justify-center px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
            >
              {currentPath === '/track' ? 'New Quotation' : 'Pay Invoice'}
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="md:hidden inline-flex items-center justify-center w-11 h-11 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="md:hidden bg-white border-t border-slate-200 px-4 py-4 space-y-2">
            {navItems.map((item) => (
              <button
                key={item.path}
                type="button"
                onClick={() => handleNav(item.path)}
                className="w-full text-left px-3 py-3 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg min-h-[44px]"
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => handleNav('/track')}
              className="w-full text-center px-4 py-3 text-sm font-semibold text-white bg-slate-900 rounded-lg min-h-[44px]"
            >
              Pay Invoice
            </button>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      {/* Focused Application Footer (no marketing clutter) */}
      <footer className="bg-slate-900 text-slate-300 border-t border-slate-800 mt-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-1">
            <div className="font-display text-base font-bold text-white">{brandName}</div>
            <p className="text-xs text-slate-400">
              {bootstrap?.company?.legalName || 'GooxApps Digital Solutions Ltd.'} ·{' '}
              {bootstrap?.company?.email || 'billing@gooxapps.com'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs text-slate-400">
            <button type="button" onClick={() => handleNav('/')} className="hover:text-white cursor-pointer">
              Quote Generator
            </button>
            <button type="button" onClick={() => handleNav('/track')} className="hover:text-white cursor-pointer">
              Track Quotation &amp; Pay Invoice
            </button>
            <button type="button" onClick={() => handleNav('/admin')} className="hover:text-white cursor-pointer">
              Admin Dashboard
            </button>
            <span className="text-slate-500">
              © {new Date().getFullYear()} {brandName}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
