import fs from 'fs';
import path from 'path';
import { parentPort } from 'worker_threads';
import PDFDocument from 'pdfkit';

function generateInvoicePdf({ invoiceDir, order }) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(invoiceDir, { recursive: true });
    const filename = `invoice-${order.orderId}.pdf`;
    const filePath = path.join(invoiceDir, filename);

    const doc = new PDFDocument({ margin: 50 });
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);

    doc.fontSize(20).fillColor('#0f172a').text('RideBook — Official Tax Invoice', { align: 'left' });
    doc.moveDown(0.5);
    doc.fontSize(10).fillColor('#475569').text(`Generated: ${new Date().toISOString()}`);
    doc.text(`Order ID: ${order.orderId}`);
    doc.text(`Order Type: ${order.orderType || 'RIDE'}`);
    doc.moveDown(1);

    doc.fontSize(12).fillColor('#0f172a').text('Trip / Delivery Summary', { underline: true });
    doc.moveDown(0.4);
    doc.fontSize(10).fillColor('#1e293b');
    doc.text(`Pickup: ${order.pickupAddress || 'N/A'}`);
    doc.text(`Dropoff: ${order.dropoffAddress || 'N/A'}`);
    doc.text(`Rider ID: ${order.riderId || 'N/A'}`);
    doc.text(`Driver ID: ${order.driverId || 'Unassigned'}`);
    doc.text(`Completed At: ${order.completedAt || new Date().toISOString()}`);
    doc.moveDown(1);

    const fare = Number(order.fareAmount || 0);
    const tax = Number((fare * 0.05).toFixed(2));
    const total = Number((fare + tax).toFixed(2));

    doc.fontSize(12).fillColor('#0f172a').text('Fare Breakdown (INR)', { underline: true });
    doc.moveDown(0.4);
    doc.fontSize(10);
    doc.text(`Base & Distance Fare (${order.surgeMultiplier || 1}x surge): INR ${fare.toFixed(2)}`);
    doc.text(`GST (5%): INR ${tax.toFixed(2)}`);
    doc.moveDown(0.3);
    doc.fontSize(13).fillColor('#0369a1').text(`Grand Total: INR ${total.toFixed(2)}`);

    doc.moveDown(2);
    doc
      .fontSize(9)
      .fillColor('#64748b')
      .text('Generated asynchronously via Node.js worker_threads PDF pool. Zero paid APIs.');

    doc.end();
    stream.on('finish', () => resolve({ filename, filePath, total }));
    stream.on('error', reject);
  });
}

parentPort.on('message', async ({ taskId, invoiceDir, order }) => {
  try {
    const result = await generateInvoicePdf({ invoiceDir, order });
    parentPort.postMessage({ taskId, ok: true, result });
  } catch (err) {
    parentPort.postMessage({ taskId, ok: false, error: err.message });
  }
});
