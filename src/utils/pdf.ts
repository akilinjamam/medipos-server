import PDFDocument from 'pdfkit';
import { TenantBranding } from '../modules/tenants/tenant.model';
import { pdfByline } from '../config/company';

/** Small centered maker byline at the very bottom of the current page. */
function drawByline(doc: PDFKit.PDFDocument): void {
  doc.fontSize(8).fillColor('#aaa').text(pdfByline(), 50, 790, { align: 'center', width: 495 });
}

export interface InvoiceLine {
  name: string;
  batchNo: string;
  qty: number;
  unitPrice: number;
  discount: number;
}

export interface InvoiceData {
  invoiceNo: string;
  date: Date;
  tenantName: string;
  branding?: TenantBranding;
  customerName?: string;
  lines: InvoiceLine[];
  totalAmount: number;
  paidAmount: number;
  dueAmount: number;
  paymentMethod: string;
  /** Platinum white-labeling: suppresses the maker byline on this customer document. */
  whiteLabeled?: boolean;
}

const money = (n: number): string => n.toFixed(2);

const MM = 72 / 25.4;
/** 80 mm thermal-roll geometry (PDF points). */
const ROLL_WIDTH = 80 * MM;
const ROLL_PAD = 3 * MM;
const ROLL_TEXT_WIDTH = ROLL_WIDTH - ROLL_PAD * 2;

/** Dashed separator across the roll, receipt-style. */
function receiptRule(doc: PDFKit.PDFDocument): void {
  const y = doc.y + 3;
  doc
    .moveTo(ROLL_PAD, y)
    .lineTo(ROLL_PAD + ROLL_TEXT_WIDTH, y)
    .dash(2, { space: 2 })
    .stroke()
    .undash();
  doc.y = y + 6;
}

/** One label/amount receipt line: left text, right-aligned amount. */
function receiptRow(doc: PDFKit.PDFDocument, left: string, right: string): void {
  const y = doc.y;
  doc.text(left, ROLL_PAD, y, { width: ROLL_TEXT_WIDTH - 55 });
  const leftBottom = doc.y;
  doc.text(right, ROLL_PAD, y, { width: ROLL_TEXT_WIDTH, align: 'right' });
  doc.y = Math.max(leftBottom, doc.y);
}

function renderInvoice(doc: PDFKit.PDFDocument, data: InvoiceData): void {
  const center = { width: ROLL_TEXT_WIDTH, align: 'center' as const };
  const full = { width: ROLL_TEXT_WIDTH };
  const title = data.branding?.businessName || data.tenantName;

  // Thermal printers are monochrome — everything renders pure black.
  doc.fillColor('#000').strokeColor('#000');

  doc.font('Courier-Bold').fontSize(12).text(title, ROLL_PAD, doc.y, center);
  doc.font('Courier').fontSize(7);
  if (data.branding?.addressLine) doc.text(data.branding.addressLine, ROLL_PAD, doc.y, center);
  if (data.branding?.phone) doc.text(`Tel: ${data.branding.phone}`, ROLL_PAD, doc.y, center);

  receiptRule(doc);

  doc.fontSize(7);
  doc.text(`No:   ${data.invoiceNo}`, ROLL_PAD, doc.y, full);
  doc.text(`Date: ${data.date.toISOString().slice(0, 16).replace('T', ' ')}`, ROLL_PAD, doc.y, full);
  if (data.customerName) doc.text(`Customer: ${data.customerName}`, ROLL_PAD, doc.y, full);

  receiptRule(doc);

  for (const line of data.lines) {
    const lineTotal = line.qty * line.unitPrice - line.discount;
    doc.font('Courier-Bold').fontSize(8).text(line.name, ROLL_PAD, doc.y, full);
    doc.font('Courier').fontSize(7).text(`batch ${line.batchNo}`, ROLL_PAD, doc.y, full);
    doc.fontSize(8);
    receiptRow(doc, `${line.qty} x ${money(line.unitPrice)}`, money(lineTotal));
    if (line.discount > 0) {
      doc.fontSize(7);
      receiptRow(doc, 'discount', `-${money(line.discount)}`);
    }
    doc.y += 3;
  }

  receiptRule(doc);

  doc.font('Courier-Bold').fontSize(10);
  receiptRow(doc, 'TOTAL', money(data.totalAmount));
  doc.font('Courier').fontSize(8);
  receiptRow(doc, `Paid (${data.paymentMethod})`, money(data.paidAmount));
  if (data.dueAmount > 0) receiptRow(doc, 'Due', money(data.dueAmount));

  receiptRule(doc);

  doc.fontSize(7).text(data.branding?.invoiceFooter || 'Thank you!', ROLL_PAD, doc.y, center);
  // Maker byline — customer-facing, so white-label tenants get a clean document.
  if (!data.whiteLabeled) {
    doc.y += 2;
    doc.fontSize(6).text(pdfByline(), ROLL_PAD, doc.y, center);
  }
}

/**
 * Render a sale invoice as a PDF buffer (design doc §4), styled like an 80 mm
 * thermal-roll receipt: monochrome, monospace, dashed rules. White-label
 * branding (business name, address, footer) is applied when present; the
 * accent colour is deliberately ignored — receipts print black-only.
 *
 * Roll printers take a fixed width and arbitrary length, so the content is
 * measured on an oversized probe page first and the real page is cut to fit
 * (no blank paper feeds out after the footer).
 */
export function generateInvoicePdf(data: InvoiceData): Promise<Buffer> {
  const probe = new PDFDocument({ size: [ROLL_WIDTH, 10_000], margin: 0 });
  probe.y = ROLL_PAD;
  renderInvoice(probe, data);
  const height = Math.max(probe.y + ROLL_PAD, 50 * MM);
  probe.end();

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [ROLL_WIDTH, height], margin: 0 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.y = ROLL_PAD;
    renderInvoice(doc, data);
    doc.end();
  });
}

export interface ReportRow {
  date: Date;
  revenue: number;
  cost: number;
  profit: number;
  due: number;
  transactions: number;
}

export interface ReportPdfData {
  title: string;
  tenantName: string;
  branding?: TenantBranding;
  from: Date;
  to: Date;
  rows: ReportRow[];
  totals: Omit<ReportRow, 'date'>;
}

/**
 * Render a pre-aggregated sales/profit report (one row per day) as a PDF buffer
 * (design doc §11). Reads from the same `DailySummary`-backed numbers the JSON
 * report uses, so the export never re-scans raw sales.
 */
export function generateReportPdf(data: ReportPdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const accent = data.branding?.primaryColor ?? '#0d9488';
    const day = (d: Date) => new Date(d).toISOString().slice(0, 10);

    doc.fillColor(accent).fontSize(18).text(data.branding?.businessName || data.tenantName);
    doc.fillColor('#000').fontSize(13).text(data.title);
    doc
      .fontSize(10)
      .fillColor('#444')
      .text(`Period: ${day(data.from)} → ${day(data.to)}`);
    doc.moveDown();

    const cols = { date: 50, rev: 170, cost: 260, profit: 350, due: 440, txn: 510 };
    const top = doc.y + 6;
    doc.fillColor(accent).fontSize(10);
    doc.text('Date', cols.date, top);
    doc.text('Revenue', cols.rev, top);
    doc.text('Cost', cols.cost, top);
    doc.text('Profit', cols.profit, top);
    doc.text('Due', cols.due, top);
    doc.text('Txns', cols.txn, top);
    doc.moveTo(50, top + 14).lineTo(545, top + 14).strokeColor(accent).stroke();

    doc.fillColor('#000');
    let y = top + 22;
    for (const r of data.rows) {
      if (y > 760) {
        doc.addPage();
        y = 50;
      }
      doc.text(day(r.date), cols.date, y);
      doc.text(money(r.revenue), cols.rev, y);
      doc.text(money(r.cost), cols.cost, y);
      doc.text(money(r.profit), cols.profit, y);
      doc.text(money(r.due), cols.due, y);
      doc.text(String(r.transactions), cols.txn, y);
      y = doc.y + 6;
    }

    doc.moveTo(50, y).lineTo(545, y).strokeColor('#ccc').stroke();
    y += 8;
    doc.font('Helvetica-Bold');
    doc.text('Total', cols.date, y);
    doc.text(money(data.totals.revenue), cols.rev, y);
    doc.text(money(data.totals.cost), cols.cost, y);
    doc.text(money(data.totals.profit), cols.profit, y);
    doc.text(money(data.totals.due), cols.due, y);
    doc.text(String(data.totals.transactions), cols.txn, y);
    doc.font('Helvetica');

    // Staff-facing document — the byline always applies.
    drawByline(doc);

    doc.end();
  });
}

export interface TableColumn {
  header: string;
  /** Left x-offset of the column (page content runs 50 → 545 on A4). */
  x: number;
  /** Text box width — required for wrapping and right-alignment. */
  width?: number;
  align?: 'left' | 'right';
}

export interface TablePdfData {
  title: string;
  /** Optional line under the title (e.g. active filters / row count). */
  subtitle?: string;
  tenantName: string;
  branding?: TenantBranding;
  columns: TableColumn[];
  /** One string per column, in column order. Pre-formatted by the caller. */
  rows: string[][];
}

/**
 * Render an arbitrary tabular listing (products, batches/stock, sales history)
 * as a PDF buffer. Generic counterpart to the invoice/report renderers above —
 * services pass pre-formatted cell strings and column geometry; this handles the
 * branded header, column headings and page breaks. Reused by every "export the
 * on-screen list" endpoint so the look stays consistent.
 */
export function generateTablePdf(data: TablePdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const accent = data.branding?.primaryColor ?? '#0d9488';
    const colOpts = (col: TableColumn) =>
      col.width ? { width: col.width, align: col.align ?? 'left' } : {};

    doc.fillColor(accent).fontSize(18).text(data.branding?.businessName || data.tenantName);
    doc.fillColor('#000').fontSize(13).text(data.title);
    if (data.subtitle) doc.fontSize(10).fillColor('#444').text(data.subtitle);
    doc
      .fontSize(9)
      .fillColor('#888')
      .text(`Generated: ${new Date().toISOString().slice(0, 10)}`);
    doc.moveDown();

    const drawHeadings = (): number => {
      const top = doc.y + 6;
      doc.fillColor(accent).fontSize(9);
      for (const col of data.columns) doc.text(col.header, col.x, top, colOpts(col));
      doc.moveTo(50, top + 13).lineTo(545, top + 13).strokeColor(accent).stroke();
      doc.fillColor('#000');
      return top + 20;
    };

    let y = drawHeadings();
    for (const row of data.rows) {
      if (y > 780) {
        doc.addPage();
        y = drawHeadings();
      }
      let rowBottom = y;
      row.forEach((cell, i) => {
        const col = data.columns[i];
        doc.fontSize(9).fillColor('#000').text(cell, col.x, y, colOpts(col));
        rowBottom = Math.max(rowBottom, doc.y);
      });
      y = rowBottom + 6;
    }

    if (data.rows.length === 0) {
      doc.fillColor('#888').fontSize(10).text('No records match the current filters.', 50, y + 4);
    }

    // Staff-facing document — the byline always applies.
    drawByline(doc);

    doc.end();
  });
}
