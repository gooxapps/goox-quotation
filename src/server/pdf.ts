import PDFDocument from 'pdfkit';
import { formatMoney, type CurrencyCode } from '../shared/money.ts';

export type DocumentThemeKey = 'minimalist' | 'corporate' | 'executive' | 'modern_technology';
export type DocumentTypeKey =
  | 'quotation'
  | 'official_quotation'
  | 'proforma_invoice'
  | 'invoice'
  | 'receipt';

export interface DocumentLineItem {
  title: string;
  description: string;
  billingCycleLabel?: string | null;
  quantity: number;
  unitAmountMinor: number;
  lineTotalMinor: number;
  currency: CurrencyCode;
}

export interface DocumentRenderPayload {
  documentType: DocumentTypeKey;
  themeKey?: DocumentThemeKey;
  reference: string;
  issueDate: string;
  dueOrValidDate?: string | null;
  statusLabel: string;
  currency: CurrencyCode;
  paymentLink?: string | null;
  company: {
    companyName: string;
    legalName: string;
    email: string;
    phone: string;
    websiteUrl: string;
    addressLine1: string;
    addressLine2?: string;
    city: string;
    country: string;
    taxId: string;
    registrationNumber: string;
    bankDetailsNote: string;
    termsAndConditions?: string;
  };
  customer: {
    customerType: string;
    customerName?: string | null;
    companyName?: string | null;
    customerEmail: string;
    customerPhone?: string | null;
    billingAddress?: string | null;
  };
  projectTitle?: string;
  items: DocumentLineItem[];
  subtotalMinor: number;
  workmanshipMinor?: number | null;
  taxMinor: number;
  discountMinor: number;
  totalMinor: number;
  amountPaidMinor?: number;
  balanceDueMinor?: number;
  taxBreakdown?: Array<{ name: string; rateBasisPoints: number; amountMinor: number }>;
  paymentTermsText: string;
  footerLegalText: string;
  receiptTransaction?: {
    paymentReference: string;
    txRef: string;
    providerTxId?: string | null;
    paymentMethod: string;
    verifiedAt: string;
  } | null;
}

const DOCUMENT_TITLES: Record<DocumentTypeKey, string> = {
  quotation: 'SERVICE QUOTATION',
  official_quotation: 'OFFICIAL APPROVED QUOTATION',
  proforma_invoice: 'PROFORMA INVOICE',
  invoice: 'OFFICIAL INVOICE',
  receipt: 'OFFICIAL PAYMENT RECEIPT',
};

// GooxApps Navy + White + Gold Visual System
const PALETTE = {
  navy: '#0F172A',
  charcoal: '#1E293B',
  gold: '#B45309',
  goldLight: '#F59E0B',
  goldSurface: '#FFFBEB',
  goldBorder: '#FDE68A',
  surface: '#F8FAFC',
  border: '#E2E8F0',
  muted: '#475569',
};

export async function generateDocumentPdfBuffer(payload: DocumentRenderPayload): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 44,
      info: {
        Title: `${DOCUMENT_TITLES[payload.documentType]} - ${payload.reference}`,
        Author: payload.company.legalName || 'GooxApps',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (err) => reject(err));

    const pageWidth = doc.page.width - 88;
    const leftX = 44;
    let y = 38;

    // Navy header band with Gold accent rule
    const headerHeight = 78;
    doc.rect(leftX, y, pageWidth, headerHeight).fill(PALETTE.navy);
    doc.rect(leftX, y + headerHeight, pageWidth, 3).fill(PALETTE.goldLight);

    doc
      .fillColor('#FFFFFF')
      .font('Helvetica-Bold')
      .fontSize(19)
      .text(payload.company.companyName || 'GooxApps', leftX + 18, y + 15, { width: pageWidth * 0.5 });

    doc
      .fillColor('#CBD5E1')
      .font('Helvetica')
      .fontSize(8.5)
      .text(
        `${payload.company.legalName} · ${payload.company.websiteUrl || 'gooxapps.com'}`,
        leftX + 18,
        y + 41,
        { width: pageWidth * 0.55 },
      );

    doc
      .fillColor(PALETTE.goldLight)
      .font('Helvetica-Bold')
      .fontSize(11.5)
      .text(DOCUMENT_TITLES[payload.documentType], leftX + 18, y + 16, {
        width: pageWidth - 36,
        align: 'right',
      });

    doc
      .fillColor('#F8FAFC')
      .font('Helvetica')
      .fontSize(9)
      .text(`No: ${payload.reference}\nStatus: ${payload.statusLabel}`, leftX + 18, y + 34, {
        width: pageWidth - 36,
        align: 'right',
      });

    y += headerHeight + 18;

    // Two-column Issuer & Customer Block
    const colW = (pageWidth - 20) / 2;
    const startBlockY = y;

    doc.fillColor(PALETTE.navy).font('Helvetica-Bold').fontSize(8.5).text('FROM', leftX, y);
    doc
      .fillColor(PALETTE.charcoal)
      .font('Helvetica')
      .fontSize(8.5)
      .text(
        [
          payload.company.legalName,
          payload.company.addressLine1,
          payload.company.addressLine2,
          `${payload.company.city}, ${payload.company.country}`,
          `Email: ${payload.company.email} · Tel: ${payload.company.phone}`,
          `Reg: ${payload.company.registrationNumber} · Tax ID: ${payload.company.taxId}`,
        ]
          .filter(Boolean)
          .join('\n'),
        leftX,
        y + 13,
        { width: colW },
      );

    const rightX = leftX + colW + 20;
    doc.fillColor(PALETTE.navy).font('Helvetica-Bold').fontSize(8.5).text('PREPARED FOR', rightX, startBlockY);
    doc
      .fillColor(PALETTE.charcoal)
      .font('Helvetica')
      .fontSize(8.5)
      .text(
        [
          payload.customer.companyName || payload.customer.customerName || 'Valued Client',
          payload.customer.companyName && payload.customer.customerName
            ? `Attn: ${payload.customer.customerName}`
            : null,
          `Account Type: ${payload.customer.customerType.toUpperCase()}`,
          `Email: ${payload.customer.customerEmail}`,
          payload.customer.customerPhone ? `Phone: ${payload.customer.customerPhone}` : null,
          payload.customer.billingAddress ? `Address: ${payload.customer.billingAddress}` : null,
        ]
          .filter(Boolean)
          .join('\n'),
        rightX,
        startBlockY + 13,
        { width: colW },
      );

    y = Math.max(doc.y, startBlockY + 84) + 12;

    // Dates & Currency Metadata Strip
    doc.rect(leftX, y, pageWidth, 28).fill(PALETTE.surface);
    doc.rect(leftX, y, pageWidth, 28).strokeColor(PALETTE.border).lineWidth(0.6).stroke();
    doc
      .fillColor(PALETTE.navy)
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .text(`Issue Date: ${payload.issueDate}`, leftX + 10, y + 9);
    if (payload.dueOrValidDate) {
      const dateLabel =
        payload.documentType === 'invoice' || payload.documentType === 'proforma_invoice'
          ? 'Payment Due Date'
          : 'Valid Until';
      doc.text(`${dateLabel}: ${payload.dueOrValidDate}`, leftX + 185, y + 9);
    }
    doc.text(`Currency: ${payload.currency}`, leftX + pageWidth - 115, y + 9, { width: 105, align: 'right' });
    y += 38;

    if (payload.projectTitle) {
      doc
        .fillColor(PALETTE.navy)
        .font('Helvetica-Bold')
        .fontSize(10)
        .text(`Project: ${payload.projectTitle}`, leftX, y);
      y += 18;
    }

    // Line items table header
    const colDescX = leftX + 8;
    const colCycleX = leftX + 275;
    const colQtyX = leftX + 358;
    const colUnitX = leftX + 392;
    const colTotalX = leftX + 462;

    doc.rect(leftX, y, pageWidth, 24).fill(PALETTE.navy);
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
    doc.text('SERVICE / PACKAGE / FEATURE', colDescX, y + 8);
    doc.text('TERM', colCycleX, y + 8, { width: 80 });
    doc.text('QTY', colQtyX, y + 8, { width: 30, align: 'right' });
    doc.text('UNIT PRICE', colUnitX - 8, y + 8, { width: 70, align: 'right' });
    doc.text('TOTAL', colTotalX - 8, y + 8, { width: 50, align: 'right' });
    y += 26;

    for (let idx = 0; idx < payload.items.length; idx++) {
      const item = payload.items[idx];
      if (y > doc.page.height - 170) {
        doc.addPage();
        y = 44;
      }

      const combined = item.description ? `${item.title}\n${item.description}` : item.title;
      const rowHeight = Math.max(28, doc.heightOfString(combined, { width: 258, align: 'left' }) + 12);

      if (idx % 2 === 1) {
        doc.rect(leftX, y, pageWidth, rowHeight).fill(PALETTE.surface);
      }

      doc.fillColor(PALETTE.navy).font('Helvetica-Bold').fontSize(8.5).text(item.title, colDescX, y + 6, { width: 258 });
      const titleH = doc.heightOfString(item.title, { width: 258 });
      if (item.description) {
        doc
          .fillColor(PALETTE.muted)
          .font('Helvetica')
          .fontSize(7.5)
          .text(item.description, colDescX, y + 7 + titleH, { width: 258 });
      }

      doc
        .fillColor(PALETTE.charcoal)
        .font('Helvetica')
        .fontSize(8)
        .text(item.billingCycleLabel || 'One-time', colCycleX, y + 7, { width: 80 });
      doc.text(String(item.quantity), colQtyX, y + 7, { width: 30, align: 'right' });
      doc.text(formatMoney(item.unitAmountMinor, item.currency, true), colUnitX - 18, y + 7, {
        width: 80,
        align: 'right',
      });
      doc
        .fillColor(PALETTE.navy)
        .font('Helvetica-Bold')
        .fontSize(8)
        .text(formatMoney(item.lineTotalMinor, item.currency, true), colTotalX - 38, y + 7, {
          width: 80,
          align: 'right',
        });

      y += rowHeight;
      doc.moveTo(leftX, y).lineTo(leftX + pageWidth, y).lineWidth(0.5).strokeColor(PALETTE.border).stroke();
    }

    y += 14;
    if (y > doc.page.height - 190) {
      doc.addPage();
      y = 44;
    }

    // Totals summary block
    const summaryX = leftX + pageWidth - 235;
    const drawSummaryRow = (label: string, val: string, bold = false) => {
      doc.fillColor(PALETTE.charcoal).font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10 : 8.5);
      doc.text(label, summaryX, y, { width: 125 });
      doc.fillColor(PALETTE.navy).text(val, summaryX + 125, y, { width: 110, align: 'right' });
      y += bold ? 18 : 14;
    };

    drawSummaryRow('Subtotal:', formatMoney(payload.subtotalMinor, payload.currency, true));
    if (typeof payload.workmanshipMinor === 'number' && payload.workmanshipMinor > 0) {
      drawSummaryRow('Custom Scope / Workmanship:', formatMoney(payload.workmanshipMinor, payload.currency, true));
    }
    if (payload.discountMinor > 0) {
      drawSummaryRow('Discount:', `-${formatMoney(payload.discountMinor, payload.currency, true)}`);
    }
    if (payload.taxBreakdown && payload.taxBreakdown.length > 0) {
      for (const tx of payload.taxBreakdown) {
        drawSummaryRow(
          `${tx.name}:`,
          formatMoney(tx.amountMinor, payload.currency, true),
        );
      }
    } else if (payload.taxMinor > 0) {
      drawSummaryRow('Tax:', formatMoney(payload.taxMinor, payload.currency, true));
    }

    doc.moveTo(summaryX, y).lineTo(leftX + pageWidth, y).lineWidth(1).strokeColor(PALETTE.gold).stroke();
    y += 7;
    drawSummaryRow('TOTAL AMOUNT:', formatMoney(payload.totalMinor, payload.currency, true), true);

    if (typeof payload.amountPaidMinor === 'number' && payload.amountPaidMinor > 0) {
      drawSummaryRow('Amount Paid:', formatMoney(payload.amountPaidMinor, payload.currency, true));
      drawSummaryRow('Balance Due:', formatMoney(payload.balanceDueMinor ?? 0, payload.currency, true), true);
    }

    if (payload.paymentLink) {
      y += 6;
      doc.rect(leftX, y, pageWidth, 40).fill(PALETTE.goldSurface);
      doc.rect(leftX, y, pageWidth, 40).strokeColor(PALETTE.goldBorder).lineWidth(0.7).stroke();
      doc
        .fillColor(PALETTE.gold)
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .text('ONLINE PAYMENT LINK (FLUTTERWAVE)', leftX + 10, y + 7);
      doc
        .fillColor(PALETTE.navy)
        .font('Helvetica')
        .fontSize(8)
        .text(payload.paymentLink, leftX + 10, y + 20, { width: pageWidth - 20, link: payload.paymentLink });
      y += 48;
    }

    if (payload.receiptTransaction) {
      y += 6;
      doc.rect(leftX, y, pageWidth, 48).fill('#ECFDF5');
      doc.rect(leftX, y, pageWidth, 48).strokeColor('#10B981').lineWidth(0.7).stroke();
      doc
        .fillColor('#065F46')
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .text('VERIFIED FLUTTERWAVE PAYMENT RECEIPT', leftX + 10, y + 8);
      doc
        .font('Helvetica')
        .fontSize(8)
        .text(
          `Payment Ref: ${payload.receiptTransaction.paymentReference} · TxRef: ${payload.receiptTransaction.txRef} · Provider ID: ${payload.receiptTransaction.providerTxId || 'Verified'} · Method: ${payload.receiptTransaction.paymentMethod} · Verified: ${payload.receiptTransaction.verifiedAt}`,
          leftX + 10,
          y + 22,
          { width: pageWidth - 20 },
        );
      y += 58;
    }

    // Terms & Conditions
    y += 10;
    if (y > doc.page.height - 130) {
      doc.addPage();
      y = 44;
    }

    doc.fillColor(PALETTE.navy).font('Helvetica-Bold').fontSize(8.5).text('TERMS & CONDITIONS', leftX, y);
    y += 12;
    doc
      .fillColor(PALETTE.muted)
      .font('Helvetica')
      .fontSize(8)
      .text(
        [
          payload.company.termsAndConditions,
          payload.paymentTermsText,
          payload.company.bankDetailsNote,
          payload.footerLegalText,
        ]
          .filter(Boolean)
          .join('\n\n'),
        leftX,
        y,
        { width: pageWidth },
      );

    doc.end();
  });
}
