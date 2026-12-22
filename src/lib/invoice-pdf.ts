import PDFDocument from 'pdfkit';

export type InvoicePdfItem = {
  productType: string;
  title: string;
  specification: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type InvoicePdfData = {
  company: {
    name: string;
    address?: string | null;
    phone?: string | null;
    email?: string | null;
    bankName?: string | null;
    bankAccountNumber?: string | null;
    bankAccountHolder?: string | null;
  };
  client: {
    name: string;
    institutionName?: string | null;
    address?: string | null;
    email: string;
    phone?: string | null;
  };
  order: {
    orderNumber: string;
    issuedAt: Date;
    deadlineAt?: Date | null;
    paymentScheme: 'FULL' | 'DP' | null;
    subtotal: number;
    discountAmount: number;
    shippingCost: number;
    taxAmount: number;
    totalAmount: number;
    dpAmount: number;
    paidAmount: number;
  };
  items: InvoicePdfItem[];
};

function formatRupiah(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString('id-ID')}`;
}

function getPaymentStatusLabel(totalAmount: number, paidAmount: number): string {
  if (totalAmount > 0 && paidAmount >= totalAmount) return 'PAID (LUNAS)';
  if (paidAmount > 0) return 'DP PAID';
  return 'UNPAID';
}

export function generateInvoicePdfBuffer(data: InvoicePdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];

    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Company Header
    doc.fontSize(20).font('Helvetica-Bold').text(data.company.name, { align: 'left' });
    doc.fontSize(9).font('Helvetica').fillColor('#444444');
    if (data.company.address) doc.text(data.company.address);
    const contactParts = [data.company.phone, data.company.email].filter(Boolean).join(' • ');
    if (contactParts) doc.text(contactParts);

    doc.moveUp(2.5);
    doc
      .fontSize(18)
      .font('Helvetica-Bold')
      .fillColor('#111111')
      .text('INVOICE', { align: 'right' });
    doc
      .fontSize(10)
      .font('Helvetica')
      .fillColor('#333333')
      .text(data.order.orderNumber, { align: 'right' });

    const paymentStatus = getPaymentStatusLabel(data.order.totalAmount, data.order.paidAmount);
    doc
      .fontSize(9)
      .font('Helvetica-Bold')
      .fillColor(paymentStatus === 'PAID (LUNAS)' ? '#0F766E' : paymentStatus === 'DP PAID' ? '#B45309' : '#B91C1C')
      .text(paymentStatus, { align: 'right' });

    doc.moveDown(2);
    doc.fillColor('#111111').strokeColor('#E5E7EB').lineWidth(1).moveTo(48, doc.y).lineTo(547, doc.y).stroke();
    doc.moveDown(1);

    // Client & Dates
    const metaTop = doc.y;
    doc.fontSize(9).font('Helvetica-Bold').fillColor('#6B7280').text('DITAGIHKAN KEPADA', 48, metaTop);
    doc.fontSize(10).font('Helvetica-Bold').fillColor('#111111').text(data.client.name, 48, metaTop + 14);
    doc.fontSize(9).font('Helvetica').fillColor('#374151');
    let clientY = metaTop + 28;
    if (data.client.institutionName) {
      doc.text(data.client.institutionName, 48, clientY);
      clientY += 13;
    }
    if (data.client.address) {
      doc.text(data.client.address, 48, clientY, { width: 250 });
      clientY = doc.y + 2;
    }
    doc.text(`${data.client.email}${data.client.phone ? ` • ${data.client.phone}` : ''}`, 48, clientY);

    doc.fontSize(9).font('Helvetica-Bold').fillColor('#6B7280').text('INFORMASI PESANAN', 340, metaTop);
    doc.fontSize(9).font('Helvetica').fillColor('#111111');
    doc.text(`Tanggal Terbit: ${data.order.issuedAt.toISOString().slice(0, 10)}`, 340, metaTop + 14);
    if (data.order.deadlineAt) {
      doc.text(`Deadline: ${data.order.deadlineAt.toISOString().slice(0, 10)}`, 340, metaTop + 28);
    }
    if (data.order.paymentScheme) {
      doc.text(`Skema Bayar: ${data.order.paymentScheme}`, 340, metaTop + 42);
    }

    doc.y = Math.max(clientY + 24, metaTop + 70);

    // Items Table Header
    const tableTop = doc.y;
    doc.rect(48, tableTop, 499, 22).fill('#F3F4F6');
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9);
    doc.text('PRODUK / SPESIFIKASI', 56, tableTop + 7, { width: 250 });
    doc.text('QTY', 310, tableTop + 7, { width: 50, align: 'right' });
    doc.text('HARGA', 368, tableTop + 7, { width: 80, align: 'right' });
    doc.text('SUBTOTAL', 456, tableTop + 7, { width: 84, align: 'right' });

    let rowY = tableTop + 30;
    doc.font('Helvetica').fontSize(9).fillColor('#111827');

    for (const item of data.items) {
      doc.font('Helvetica-Bold').text(`${item.title} (${item.productType})`, 56, rowY, { width: 246 });
      doc.font('Helvetica').fillColor('#4B5563').text(item.specification, 56, doc.y + 1, { width: 246 });
      const rowBottom = doc.y;

      doc.fillColor('#111827');
      doc.text(String(item.quantity), 310, rowY, { width: 50, align: 'right' });
      doc.text(formatRupiah(item.unitPrice), 368, rowY, { width: 80, align: 'right' });
      doc.text(formatRupiah(item.lineTotal), 456, rowY, { width: 84, align: 'right' });

      rowY = rowBottom + 12;
      doc.strokeColor('#E5E7EB').lineWidth(0.5).moveTo(48, rowY - 4).lineTo(547, rowY - 4).stroke();
    }

    // Totals
    const summaryY = rowY + 12;
    const summaryRows: [string, string, boolean?][] = [
      ['Subtotal', formatRupiah(data.order.subtotal)],
      ['Diskon', `- ${formatRupiah(data.order.discountAmount)}`],
      ['Ongkos Kirim', formatRupiah(data.order.shippingCost)],
      ['PPN / Pajak', formatRupiah(data.order.taxAmount)],
      ['Total Tagihan', formatRupiah(data.order.totalAmount), true],
      ['Sudah Dibayar', formatRupiah(data.order.paidAmount)],
      ['Sisa Tagihan', formatRupiah(Math.max(0, data.order.totalAmount - data.order.paidAmount)), true],
    ];

    let curY = summaryY;
    for (const [label, value, bold] of summaryRows) {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10 : 9).fillColor('#111827');
      doc.text(label, 330, curY, { width: 115, align: 'right' });
      doc.text(value, 450, curY, { width: 90, align: 'right' });
      curY += bold ? 18 : 14;
    }

    // Payment Info
    if (data.company.bankName || data.company.bankAccountNumber) {
      const bankY = Math.max(curY + 20, summaryY);
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#6B7280').text('REKENING PEMBAYARAN', 48, bankY);
      doc.font('Helvetica').fontSize(9).fillColor('#111827');
      if (data.company.bankName) doc.text(`Bank: ${data.company.bankName}`, 48, bankY + 14);
      if (data.company.bankAccountNumber) {
        doc.text(`No. Rekening: ${data.company.bankAccountNumber}`, 48, doc.y + 1);
      }
      if (data.company.bankAccountHolder) {
        doc.text(`Atas Nama: ${data.company.bankAccountHolder}`, 48, doc.y + 1);
      }
    }

    doc.end();
  });
}
