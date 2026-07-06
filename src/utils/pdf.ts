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

/**
 * Render a sale invoice as a PDF buffer (design doc §4). White-label branding
 * (business name, address, accent colour, footer) is applied when present —
 * otherwise the tenant name and neutral styling are used.
 */
export function generateInvoicePdf(data: InvoiceData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const accent = data.branding?.primaryColor ?? '#0d9488';
    const title = data.branding?.businessName || data.tenantName;

    // Header
    doc.fillColor(accent).fontSize(20).text(title, { align: 'left' });
    doc.fillColor('#444').fontSize(10);
    if (data.branding?.addressLine) doc.text(data.branding.addressLine);
    if (data.branding?.phone) doc.text(`Tel: ${data.branding.phone}`);
    doc.moveDown();

    doc.fillColor('#000').fontSize(14).text('INVOICE', { align: 'right' });
    doc
      .fontSize(10)
      .fillColor('#444')
      .text(`No: ${data.invoiceNo}`, { align: 'right' })
      .text(`Date: ${data.date.toISOString().slice(0, 10)}`, { align: 'right' });
    if (data.customerName) doc.text(`Customer: ${data.customerName}`, { align: 'right' });
    doc.moveDown();

    // Table header
    const top = doc.y + 10;
    const cols = { item: 50, batch: 250, qty: 330, price: 380, disc: 450, total: 500 };
    doc.fillColor(accent).fontSize(10);
    doc.text('Item', cols.item, top);
    doc.text('Batch', cols.batch, top);
    doc.text('Qty', cols.qty, top);
    doc.text('Price', cols.price, top);
    doc.text('Disc', cols.disc, top);
    doc.text('Total', cols.total, top);
    doc
      .moveTo(50, top + 14)
      .lineTo(545, top + 14)
      .strokeColor(accent)
      .stroke();

    // Rows
    doc.fillColor('#000');
    let y = top + 22;
    for (const line of data.lines) {
      const lineTotal = line.qty * line.unitPrice - line.discount;
      doc.text(line.name, cols.item, y, { width: 190 });
      doc.text(line.batchNo, cols.batch, y, { width: 70 });
      doc.text(String(line.qty), cols.qty, y);
      doc.text(money(line.unitPrice), cols.price, y);
      doc.text(money(line.discount), cols.disc, y);
      doc.text(money(lineTotal), cols.total, y);
      y = doc.y + 6;
    }

    doc.moveTo(50, y).lineTo(545, y).strokeColor('#ccc').stroke();
    y += 10;

    // Totals
    const totalsLabel = (label: string, value: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica');
      doc.text(label, cols.disc - 60, y, { width: 110, align: 'right' });
      doc.text(value, cols.total, y, { width: 45, align: 'left' });
      y = doc.y + 4;
    };
    totalsLabel('Total', money(data.totalAmount), true);
    totalsLabel('Paid', money(data.paidAmount));
    totalsLabel('Due', money(data.dueAmount));
    doc.font('Helvetica').fillColor('#444').text(`Payment: ${data.paymentMethod}`, 50, y + 6);

    // Footer
    if (data.branding?.invoiceFooter) {
      doc
        .fontSize(9)
        .fillColor('#888')
        .text(data.branding.invoiceFooter, 50, 760, { align: 'center', width: 495 });
    }
    // Maker byline — customer-facing, so white-label tenants get a clean document.
    if (!data.whiteLabeled) drawByline(doc);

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
