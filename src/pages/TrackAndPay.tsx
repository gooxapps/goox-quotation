import {
  CheckCircle2,
  CreditCard,
  Download,
  FileText,
  Search,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, downloadAuthorizedFile } from '../lib/api.ts';
import { formatMoney, type CurrencyCode } from '../shared/money.ts';
import type { BootstrapData } from '../types/platform.ts';

interface Props {
  bootstrap: BootstrapData | null;
  onNavigate: (path: string) => void;
}

interface LookupResult {
  kind: 'quotation' | 'invoice';
  quotation?: {
    id: number;
    reference: string;
    customerName: string | null;
    customerEmail: string;
    companyName: string | null;
    projectTitle: string;
    currency: CurrencyCode;
    status: string;
    catalogueSubtotalMinor: number;
    proposedWorkmanshipMinor: number;
    approvedWorkmanshipMinor: number | null;
    discountMinor: number;
    taxMinor: number;
    totalMinor: number;
    adminNotes: string | null;
    validUntil: string | null;
    createdAt: string;
  };
  linkedInvoice?: {
    reference: string;
    status: string;
    totalMinor: number;
    currency: CurrencyCode;
  } | null;
  invoice?: {
    id: number;
    reference: string;
    customerEmail: string;
    invoiceKind: string;
    currency: CurrencyCode;
    status: string;
    subtotalMinor: number;
    taxMinor: number;
    discountMinor: number;
    totalMinor: number;
    amountPaidMinor: number;
    depositPercent: number;
    dueDate: string;
    issuedAt: string;
    paidAt: string | null;
  };
  items: Array<{
    id: number;
    title: string;
    description: string;
    billingCycleLabel: string | null;
    quantity: number;
    unitAmountMinor: number;
    lineTotalMinor: number;
    currency: CurrencyCode;
  }>;
  payments?: Array<{
    id: number;
    reference: string;
    txRef: string;
    amountMinor: number;
    currency: CurrencyCode;
    paymentMethod: string;
    status: string;
    createdAt: string;
  }>;
  receipts?: Array<{
    id: number;
    receiptNumber: string;
    amountMinor: number;
    currency: CurrencyCode;
    issuedAt: string;
  }>;
}

export function TrackAndPay({ bootstrap, onNavigate }: Props) {
  const params = new URLSearchParams(window.location.search);
  const [reference, setReference] = useState(params.get('ref') || '');
  const [email, setEmail] = useState(params.get('email') || '');
  const [token, setToken] = useState(params.get('token') || '');

  const [result, setResult] = useState<LookupResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [paymentMode, setPaymentMode] = useState<'full' | 'deposit' | 'balance'>('full');
  const [preferredMethod, setPreferredMethod] = useState<'card' | 'bank_transfer'>('card');

  const performLookup = useCallback(
    async (refVal: string, emailVal: string, tokenVal: string) => {
      if (!refVal.trim()) return;
      setLoading(true);
      setError(null);
      try {
        const res = await apiRequest<LookupResult>('/api/public/lookup', {
          method: 'POST',
          body: {
            reference: refVal.trim(),
            email: emailVal.trim() || undefined,
            token: tokenVal.trim() || undefined,
          },
        });
        setResult(res);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Unable to locate record');
        setResult(null);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  // Auto-verify Flutterwave redirect or auto-load from URL query
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const urlRef = p.get('ref') || '';
    const urlToken = p.get('token') || '';
    const urlEmail = p.get('email') || '';
    const paymentVerify = p.get('paymentVerify');
    const txRef = p.get('tx_ref');
    const transactionId = p.get('transaction_id');

    const run = async () => {
      if (paymentVerify === '1' && txRef && transactionId) {
        setLoading(true);
        try {
          const verifyRes = await apiRequest<{
            alreadySettled?: boolean;
            payment: { status: string };
            receipt?: { receiptNumber: string } | null;
          }>('/api/public/payments/verify', {
            method: 'POST',
            body: {
              txRef,
              transactionId,
              token: urlToken || undefined,
              email: urlEmail || undefined,
            },
          });
          if (verifyRes.payment.status === 'successful') {
            setPaymentMessage(
              `Payment verified with Flutterwave. Receipt ${verifyRes.receipt?.receiptNumber || ''} is ready for download.`,
            );
          } else {
            setPaymentMessage(`Flutterwave transaction status: ${verifyRes.payment.status}`);
          }
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Flutterwave verification failed');
        }
      }

      if (urlRef && (urlToken || urlEmail)) {
        await performLookup(urlRef, urlEmail, urlToken);
      }
    };

    void run();
  }, [performLookup]);

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPaymentMessage(null);
    await performLookup(reference, email, token);
  };

  const handlePayWithFlutterwave = async () => {
    if (!result?.invoice) return;
    setPaying(true);
    setError(null);
    try {
      const init = await apiRequest<{ checkoutUrl: string; txRef: string }>(
        `/api/public/invoices/${encodeURIComponent(result.invoice.reference)}/pay/initiate`,
        {
          method: 'POST',
          body: {
            token: token.trim() || undefined,
            email: email.trim() || undefined,
            paymentMode,
            preferredMethod,
          },
        },
      );
      window.location.assign(init.checkoutUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to start Flutterwave checkout');
      setPaying(false);
    }
  };

  const authQuery = token.trim()
    ? `token=${encodeURIComponent(token.trim())}`
    : `email=${encodeURIComponent(email.trim())}`;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
            Track Quotation &amp; Pay Invoice
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Enter your GooxApps Quotation or Invoice number along with your email address or access token. No account required.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer self-start"
        >
          Back to Quote Generator
        </button>
      </div>

      {/* Lookup Form */}
      <form
        onSubmit={handleLookupSubmit}
        className="bg-white border border-slate-200 rounded-xl p-6 grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
      >
        <div className="md:col-span-4">
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Quotation or Invoice Reference *
          </label>
          <input
            type="text"
            required
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="QT-2026-... or INV-2026-..."
            className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
          />
        </div>
        <div className="md:col-span-4">
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Customer Email (or Token below)
          </label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="client@company.com"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Access Token
          </label>
          <input
            type="text"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Optional token"
            className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer min-h-[40px]"
          >
            <Search className="w-4 h-4" />
            {loading ? 'Looking up...' : 'Look Up'}
          </button>
        </div>
      </form>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 text-sm rounded-xl">
          {error}
        </div>
      )}

      {paymentMessage && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm rounded-xl flex items-center gap-3">
          <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
          <span>{paymentMessage}</span>
        </div>
      )}

      {/* Quotation Result View */}
      {result?.kind === 'quotation' && result.quotation && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
            <div>
              <div className="text-xs font-semibold text-amber-700">
                Quotation · {result.quotation.status.replace(/_/g, ' ').toUpperCase()}
              </div>
              <h2 className="font-display text-xl font-bold text-slate-900 mt-0.5">
                {result.quotation.reference} — {result.quotation.projectTitle}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Prepared for {result.quotation.companyName || result.quotation.customerName || result.quotation.customerEmail}
                {result.quotation.validUntil
                  ? ` · Valid until ${result.quotation.validUntil.slice(0, 10)}`
                  : ''}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadAuthorizedFile(
                    `/api/public/quotations/${encodeURIComponent(result.quotation!.reference)}/pdf?${authQuery}`,
                    `${result.quotation!.reference}.pdf`,
                  )
                }
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Download Quotation PDF
              </button>

              {result.linkedInvoice && (
                <button
                  type="button"
                  onClick={() => {
                    setReference(result.linkedInvoice!.reference);
                    void performLookup(result.linkedInvoice!.reference, email, '');
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer"
                >
                  <FileText className="w-4 h-4" />
                  View Official Invoice ({result.linkedInvoice.reference})
                </button>
              )}
            </div>
          </div>

          {result.quotation.adminNotes && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
              <span className="font-semibold text-slate-900">GooxApps Reviewer Note: </span>
              {result.quotation.adminNotes}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-semibold">Item</th>
                  <th className="py-2.5 pr-4 font-semibold">Term</th>
                  <th className="py-2.5 pr-4 font-semibold text-right">Qty</th>
                  <th className="py-2.5 pr-4 font-semibold text-right">Unit</th>
                  <th className="py-2.5 font-semibold text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {result.items.map((item) => (
                  <tr key={item.id}>
                    <td className="py-3 pr-4">
                      <div className="font-medium text-slate-900">{item.title}</div>
                      <div className="text-xs text-slate-500">{item.description}</div>
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-600">{item.billingCycleLabel || 'One-time'}</td>
                    <td className="py-3 pr-4 font-mono text-xs text-right tabular-nums">{item.quantity}</td>
                    <td className="py-3 pr-4 font-mono text-xs text-right tabular-nums">
                      {formatMoney(item.unitAmountMinor, item.currency)}
                    </td>
                    <td className="py-3 font-mono text-xs font-semibold text-right tabular-nums">
                      {formatMoney(item.lineTotalMinor, item.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end border-t border-slate-200 pt-4">
            <div className="w-full max-w-xs space-y-1.5 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(result.quotation.catalogueSubtotalMinor, result.quotation.currency)}
                </span>
              </div>
              {result.quotation.discountMinor > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Discount</span>
                  <span className="font-mono tabular-nums">
                    -{formatMoney(result.quotation.discountMinor, result.quotation.currency)}
                  </span>
                </div>
              )}
              {result.quotation.taxMinor > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Tax</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(result.quotation.taxMinor, result.quotation.currency)}
                  </span>
                </div>
              )}
              <div className="flex justify-between font-bold text-slate-900 pt-2 border-t border-slate-200">
                <span>Total</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(result.quotation.totalMinor, result.quotation.currency)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Invoice Result View + Real Flutterwave Payment */}
      {result?.kind === 'invoice' && result.invoice && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
              <div>
                <div className="text-xs font-semibold text-amber-700">
                  Official Invoice · {result.invoice.status.replace(/_/g, ' ').toUpperCase()}
                </div>
                <h2 className="font-display text-xl font-bold text-slate-900 mt-0.5">
                  {result.invoice.reference}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Billed to {result.invoice.customerEmail} · Due {result.invoice.dueDate.slice(0, 10)}
                </p>
              </div>

              <button
                type="button"
                onClick={() =>
                  downloadAuthorizedFile(
                    `/api/public/invoices/${encodeURIComponent(result.invoice!.reference)}/pdf?${authQuery}`,
                    `${result.invoice!.reference}.pdf`,
                  )
                }
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Download Invoice PDF
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="py-2.5 pr-4 font-semibold">Confirmed Deliverable</th>
                    <th className="py-2.5 pr-4 font-semibold text-right">Qty</th>
                    <th className="py-2.5 pr-4 font-semibold text-right">Unit</th>
                    <th className="py-2.5 font-semibold text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {result.items.map((item) => (
                    <tr key={item.id}>
                      <td className="py-3 pr-4">
                        <div className="font-medium text-slate-900">{item.title}</div>
                        <div className="text-xs text-slate-500">{item.description}</div>
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs text-right tabular-nums">{item.quantity}</td>
                      <td className="py-3 pr-4 font-mono text-xs text-right tabular-nums">
                        {formatMoney(item.unitAmountMinor, item.currency)}
                      </td>
                      <td className="py-3 font-mono text-xs font-semibold text-right tabular-nums">
                        {formatMoney(item.lineTotalMinor, item.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-slate-200 items-start">
              {/* Payment Box */}
              {result.invoice.status !== 'paid' && result.invoice.status !== 'refunded' ? (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-base font-bold text-slate-900">
                      Pay Online via Flutterwave
                    </h3>
                    {!bootstrap?.capabilities.flutterwave.liveConfigured && (
                      <span className="text-xs font-medium text-amber-800">
                        Gateway Key Required
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Payment Mode</label>
                      <select
                        value={paymentMode}
                        onChange={(e) => setPaymentMode(e.target.value as 'full' | 'deposit' | 'balance')}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        {result.invoice.amountPaidMinor === 0 ? (
                          <>
                            <option value="full">Full Balance</option>
                            {bootstrap?.company.enableDepositPayments && (
                              <option value="deposit">
                                Deposit ({result.invoice.depositPercent}%)
                              </option>
                            )}
                          </>
                        ) : (
                          <option value="balance">Remaining Balance</option>
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Method</label>
                      <select
                        value={preferredMethod}
                        onChange={(e) => setPreferredMethod(e.target.value as 'card' | 'bank_transfer')}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="card">Card / Online Checkout</option>
                        {result.invoice.currency === 'NGN' && (
                          <option value="bank_transfer">Nigerian Bank Transfer</option>
                        )}
                      </select>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handlePayWithFlutterwave}
                    disabled={paying}
                    className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <CreditCard className="w-4 h-4" />
                    {paying ? 'Connecting to Flutterwave...' : 'Proceed to Flutterwave Payment'}
                  </button>
                </div>
              ) : (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 text-sm text-emerald-900">
                  This invoice is marked <strong>{result.invoice.status.toUpperCase()}</strong>. Download your verified payment receipt below.
                </div>
              )}

              {/* Totals Breakdown */}
              <div className="space-y-2 text-sm md:pl-8">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(result.invoice.subtotalMinor, result.invoice.currency)}
                  </span>
                </div>
                {result.invoice.discountMinor > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount</span>
                    <span className="font-mono tabular-nums">
                      -{formatMoney(result.invoice.discountMinor, result.invoice.currency)}
                    </span>
                  </div>
                )}
                {result.invoice.taxMinor > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Tax</span>
                    <span className="font-mono tabular-nums">
                      {formatMoney(result.invoice.taxMinor, result.invoice.currency)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-slate-900 pt-2 border-t border-slate-200">
                  <span>Invoice Total</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(result.invoice.totalMinor, result.invoice.currency)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Amount Paid</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(result.invoice.amountPaidMinor, result.invoice.currency)}
                  </span>
                </div>
                <div className="flex justify-between font-bold text-amber-800 pt-1">
                  <span>Balance Due</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(
                      Math.max(0, result.invoice.totalMinor - result.invoice.amountPaidMinor),
                      result.invoice.currency,
                    )}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Receipts & Payments History */}
          {((result.receipts && result.receipts.length > 0) ||
            (result.payments && result.payments.length > 0)) && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h3 className="font-display text-base font-bold text-slate-900">
                Payments &amp; Official Receipts
              </h3>

              {result.receipts && result.receipts.length > 0 && (
                <div className="space-y-2">
                  {result.receipts.map((rcpt) => (
                    <div
                      key={rcpt.id}
                      className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg"
                    >
                      <div className="text-sm">
                        <span className="font-mono font-bold text-emerald-900">
                          {rcpt.receiptNumber}
                        </span>
                        <span className="text-emerald-800 ml-3 font-mono tabular-nums">
                          {formatMoney(rcpt.amountMinor, rcpt.currency)}
                        </span>
                        <span className="text-xs text-emerald-700 ml-3">
                          Issued {rcpt.issuedAt.slice(0, 10)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          downloadAuthorizedFile(
                            `/api/public/receipts/${encodeURIComponent(rcpt.receiptNumber)}/pdf?${authQuery}`,
                            `${rcpt.receiptNumber}.pdf`,
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download PDF Receipt
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {result.payments && result.payments.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-4 font-semibold">Transaction Ref</th>
                        <th className="py-2 pr-4 font-semibold">Method</th>
                        <th className="py-2 pr-4 font-semibold">Status</th>
                        <th className="py-2 font-semibold text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {result.payments.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2.5 pr-4 font-mono">{p.txRef}</td>
                          <td className="py-2.5 pr-4">{p.paymentMethod}</td>
                          <td className="py-2.5 pr-4 font-semibold">{p.status.toUpperCase()}</td>
                          <td className="py-2.5 font-mono text-right tabular-nums">
                            {formatMoney(p.amountMinor, p.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
