export type CurrencyCode = 'NGN' | 'USD';

export function formatMoney(amountMinor: number, currency: CurrencyCode, asciiSafe = false): string {
  const major = amountMinor / 100;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(major);

  if (asciiSafe) {
    return `${currency} ${formatted}`;
  }
  return currency === 'NGN' ? `₦${formatted}` : `$${formatted}`;
}

export function majorToMinor(majorValue: number | string): number {
  const num = typeof majorValue === 'string' ? Number(majorValue.replace(/,/g, '').trim()) : majorValue;
  if (!Number.isFinite(num) || num < 0) {
    return 0;
  }
  return Math.round(num * 100);
}

export function minorToMajor(minorValue: number): string {
  return (minorValue / 100).toFixed(2);
}

export function calculateTaxMinor(taxableMinor: number, rateBasisPoints: number): number {
  if (taxableMinor <= 0 || rateBasisPoints <= 0) {
    return 0;
  }
  return Math.round((taxableMinor * rateBasisPoints) / 10000);
}
