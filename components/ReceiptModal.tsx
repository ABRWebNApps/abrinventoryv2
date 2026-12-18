import React, { useRef, useState } from 'react';
import { Sale, AppSettings } from '../types';
import { X, Printer, Download, CheckCircle, AlertCircle, Maximize2, Minimize2 } from 'lucide-react';
import { jsPDF } from 'jspdf';
import { formatCurrency as sharedFormatCurrency } from '../services/format';

// Receipt header is fixed by the business; it must read exactly this way on
// every printed receipt, independent of the editable company settings.
const RECEIPT_HEADER_NAME = 'ABR TECHNOLOGIES LIMITED';
const RECEIPT_HEADER_ADDRESS = 'NO 65 OTHURO ROAD OPPOSITE MADAM GHANA, OGHAREFE DELTA STATE NIGERIA';

interface ReceiptModalProps {
  sale: Sale & { change?: number }; // Extended Sale type to include optional change
  settings: AppSettings;
  onClose: () => void;
  isOpen: boolean;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({ sale, settings, onClose, isOpen }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const receiptRef = useRef<HTMLDivElement>(null);
  const currencySymbol = settings.currencySymbol || '₦';
  const formatMoney = (amount: number) => sharedFormatCurrency(amount, currencySymbol);

  if (!isOpen) return null;

  const handlePrint = () => {
    // We create a hidden iframe or new window to print just the receipt content cleanly
    const printContent = receiptRef.current?.innerHTML;
    const printWindow = window.open('', '', 'width=400,height=600');
    
    if (printWindow && printContent) {
        printWindow.document.write(`
            <html>
                <head>
                    <title>Receipt #${sale.id}</title>
                    <style>
                        @page { size: 4in 5.5in; margin: 0; }
                        html, body { margin: 0; }
                        body { font-family: 'Inter', sans-serif; background: #fff; color: #111827; }
                        .receipt-paper { width: 4in; height: 5.5in; box-sizing: border-box; background: #fff; padding: 4mm; text-align: center; position: relative; overflow: hidden; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                        .receipt-accent { height: 4px; background: linear-gradient(90deg, #0E134F, #2E3192); border-radius: 999px; margin-bottom: 6px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                        .header { margin-bottom: 6px; }
                        .logo { max-height: 34px; max-width: 90%; margin: 0 auto 3px; display: block; object-fit: contain; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                        h1 { font-size: 15px; margin: 0; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; }
                        p { font-size: 9px; margin: 1px 0; color: #4b5563; }
                        .tagline { display: inline-block; margin-top: 4px; padding: 2px 8px; background: #EDEDF9; color: #0E134F; border-radius: 999px; font-size: 7px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
                        .divider { border-top: 1px dashed #cbd5e1; margin: 6px 0; }
                        .details { text-align: left; font-size: 9px; margin-bottom: 6px; }
                        .details-row { display: flex; justify-content: space-between; gap: 10px; margin-bottom: 2px; }
                        .details-row span:last-child { text-align: right; font-weight: 600; color: #111827; }
                        .items-table { width: 100%; font-size: 9px; text-align: left; margin-bottom: 6px; border-collapse: collapse; }
                        .items-table th { border-bottom: 1px solid #d1d5db; padding: 4px 0; font-size: 8px; text-transform: uppercase; letter-spacing: 0.06em; color: #6b7280; }
                        .items-table td { padding: 3px 0; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
                        .item-meta { display: block; font-size: 8px; color: #6b7280; margin-top: 1px; text-transform: uppercase; }
                        .totals { text-align: right; font-size: 10px; }
                        .total-row { display: flex; justify-content: space-between; gap: 10px; margin-bottom: 2px; }
                        .payment-pill { display: inline-block; margin-top: 4px; padding: 3px 8px; border-radius: 999px; background: #f3f4f6; color: #111827; font-size: 8px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; }
                        .receipt-bank { margin-top: 3px; font-size: 8px; color: #374151; font-weight: 600; }
                        .footer { margin-top: 8px; font-size: 8px; color: #6b7280; }
                    </style>
                </head>
                <body>
                    ${printContent}
                    <script>
                        window.onload = function() {
                            window.print();
                            window.close();
                        }
                    </script>
                </body>
            </html>
        `);
        printWindow.document.close();
        
        // Show success dialog after initiating print
        setTimeout(() => setShowSuccess(true), 1000);
    }
  };

  const handleExportPDF = () => {
    const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: [80, 200] // Receipt roll size approximation
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    let yPos = 10;
    const leftMargin = 5;
    const rightMargin = 5;
    const contentWidth = pageWidth - leftMargin - rightMargin;

    // Helper for centering text
    const centerText = (text: string, y: number, size = 10, bold = false) => {
        doc.setFontSize(size);
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        const textWidth = doc.getTextWidth(text);
        doc.text(text, (pageWidth - textWidth) / 2, y);
    };

    // Header
    centerText(RECEIPT_HEADER_NAME, yPos, 11, true);
    yPos += 4;
    const addressLines = doc.splitTextToSize(RECEIPT_HEADER_ADDRESS, contentWidth);
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    addressLines.forEach((line: string) => {
        const lineWidth = doc.getTextWidth(line);
        doc.text(line, (pageWidth - lineWidth) / 2, yPos);
        yPos += 3.5;
    });
    yPos += 1.5;
    centerText(settings.phone || '', yPos, 8);
    yPos += 5;
    centerText(settings.email || '', yPos, 8);
    yPos += 8;

    doc.setLineWidth(0.1);
    doc.line(leftMargin, yPos, pageWidth - rightMargin, yPos);
    yPos += 5;

    // Meta Details
    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    
    const addRow = (label: string, value: string, boldValue = false) => {
        doc.text(label, leftMargin, yPos);
        if (boldValue) doc.setFont('helvetica', 'bold');
        doc.text(value, pageWidth - rightMargin - doc.getTextWidth(value), yPos);
        if (boldValue) doc.setFont('helvetica', 'normal');
        yPos += 4;
    };

    addRow('Receipt No:', `#${sale.id}`, true);
    addRow('Date:', new Date(sale.date).toLocaleDateString());
    addRow('Time:', new Date(sale.date).toLocaleTimeString());
    addRow('Customer:', sale.customerName || 'Walk-in Customer');
    if (sale.customerPhone) addRow('Phone:', sale.customerPhone);
    if (sale.customerAddress) addRow('Address:', sale.customerAddress);
    addRow('Staff:', sale.staffName || 'Admin');
    yPos += 2;

    doc.line(leftMargin, yPos, pageWidth - rightMargin, yPos);
    yPos += 5;

    // Items
    doc.setFont('helvetica', 'bold');
    doc.text("Item", leftMargin, yPos);
    doc.text("Qty", leftMargin + 35, yPos);
    doc.text("Total", pageWidth - rightMargin - 10, yPos);
    yPos += 4;
    doc.setFont('helvetica', 'normal');

    sale.items.forEach(item => {
        const itemName = item.productName.length > 18 ? item.productName.substring(0, 18) + '..' : item.productName;
        doc.text(itemName, leftMargin, yPos);
        
        const unitLabel = item.unitType === 'pack' ? 'pk' : 'pc';
        doc.text(`${item.quantity}${unitLabel}`, leftMargin + 35, yPos);
        
        const lineTotal = formatMoney(item.priceAtSale * item.quantity);
        doc.text(lineTotal, pageWidth - rightMargin - doc.getTextWidth(lineTotal), yPos);
        yPos += 4;
        if (item.unitImeis && item.unitImeis.length > 0) {
            doc.setFontSize(6);
            doc.text(`IMEI: ${item.unitImeis.join(', ')}`, leftMargin, yPos);
            doc.setFontSize(8);
            yPos += 3.5;
        }
    });

    yPos += 2;
    doc.line(leftMargin, yPos, pageWidth - rightMargin, yPos);
    yPos += 5;

    // Totals
    addRow('Total Amount:', formatMoney(sale.totalAmount), true);
    if (sale.status !== 'FAILED') {
        addRow('Amount Paid:', formatMoney(sale.amountPaid));
        if (sale.balance > 0) addRow('Balance Due:', formatMoney(sale.balance));
        if (sale.change && sale.change > 0) addRow('Change:', formatMoney(sale.change));
        addRow('Payment Method:', sale.paymentMethod);
        if (sale.receivingBank) addRow('Received in:', sale.receivingBank);
    }
    
    yPos += 5;
    centerText(`Status: ${sale.status}`, yPos, 10, true);
    yPos += 8;
    
    if (sale.notes) {
        doc.setFontSize(7);
        const splitNotes = doc.splitTextToSize(`Note: ${sale.notes}`, contentWidth);
        doc.text(splitNotes, leftMargin, yPos);
        yPos += (splitNotes.length * 3) + 5;
    }

    centerText('Thank you for choosing ABR Technologies Limited.', yPos, 8, true);

    doc.save(`Receipt-${sale.id}.pdf`);
    setShowSuccess(true);
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      
      {/* Success Dialog Overlay */}
      {showSuccess && (
        <div className="absolute inset-0 z-[110] flex items-center justify-center bg-black/30 backdrop-blur-md animate-fade-in">
           <div className="bg-brand-surface rounded-2xl p-6 shadow-2xl flex flex-col items-center animate-scale-in max-w-xs text-center">
              <div className="w-16 h-16 bg-green-100 dark:bg-green-900/30 text-green-600 dark:text-green-400 rounded-full flex items-center justify-center mb-4">
                 <CheckCircle size={32} />
              </div>
              <h3 className="text-xl font-bold text-brand-text mb-2">Action Successful</h3>
              <p className="text-brand-muted text-sm mb-6">The receipt has been processed successfully.</p>
              <button 
                onClick={() => setShowSuccess(false)}
                className="w-full py-2.5 bg-brand-gold text-brand-navy rounded-xl font-medium hover:bg-brand-gold-dark transition-colors"
              >
                Dismiss
              </button>
           </div>
        </div>
      )}

      <div 
        className={`bg-brand-surface rounded-2xl shadow-2xl w-full transition-all duration-300 flex flex-col overflow-hidden my-auto ${isExpanded ? 'max-w-2xl h-[90vh]' : 'max-w-sm'}`}
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-gray-800 flex justify-between items-center bg-gray-50 dark:bg-gray-700/50">
           <h3 className="text-lg font-bold text-brand-text flex items-center gap-2">
             Receipt
             <span className="text-xs font-normal text-gray-500 bg-white dark:bg-gray-600 px-2 py-0.5 rounded border border-gray-200 dark:border-gray-500">#{sale.id}</span>
           </h3>
           <div className="flex items-center gap-2">
              <button onClick={() => setIsExpanded(!isExpanded)} className="p-2 text-gray-400 hover:text-brand-gold hover:text-brand-gold transition-colors rounded-lg hover:bg-brand-gold/5 hover:bg-brand-gold-dark/20 hidden sm:block" title={isExpanded ? "Collapse" : "Expand"}>
                 {isExpanded ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
              </button>
              <button onClick={onClose} className="p-2 text-gray-400 hover:text-red-600 dark:hover:text-red-400 transition-colors rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20">
                 <X size={20} />
              </button>
           </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto custom-scrollbar p-6 bg-gray-100 bg-brand-bg/50 flex justify-center">
           
           {/* Actual Receipt Paper Visual */}
           <div ref={receiptRef} className="bg-white text-black p-8 shadow-lg w-full max-w-[760px] self-start text-center relative receipt-paper" style={{ fontFamily: 'Courier New, monospace' }}>
              
              {/* Receipt Content - Simplified HTML structure for printing */}
              <div className="header mb-4">
                 <img src={settings.logoUrl || '/abrlogo.png'} alt="ABR" className="logo h-12 mx-auto mb-2 object-contain" onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/abrlogo.png'; }} />
                 <div className="receipt-accent"></div>
                 <h1 className="text-2xl font-bold uppercase">{RECEIPT_HEADER_NAME}</h1>
                 <p className="text-sm text-gray-600">{RECEIPT_HEADER_ADDRESS}</p>
                 <p className="text-sm text-gray-600">{settings.phone}</p>
                 {settings.email && <p className="text-sm text-gray-600">{settings.email}</p>}
                 <div className="tagline">Official Sales Receipt</div>
              </div>

              <div className="divider border-t border-dashed border-gray-400 my-3"></div>

              <div className="details text-left text-sm space-y-2 mb-4">
                 <div className="details-row flex justify-between"><span>Receipt No:</span> <span>{sale.id}</span></div>
                 <div className="details-row flex justify-between"><span>Date:</span> <span>{new Date(sale.date).toLocaleString()}</span></div>
                 <div className="details-row flex justify-between"><span>Customer:</span> <span>{sale.customerName || 'Walk-in Customer'}</span></div>
                 {sale.customerPhone && <div className="details-row flex justify-between"><span>Phone:</span> <span>{sale.customerPhone}</span></div>}
                 {sale.customerAddress && <div className="details-row flex justify-between"><span>Address:</span> <span>{sale.customerAddress}</span></div>}
                 <div className="details-row flex justify-between"><span>Staff:</span> <span>{sale.staffName}</span></div>
                 <div className="details-row flex justify-between"><span>Status:</span> <span className="font-bold uppercase">{sale.status}</span></div>
              </div>

              <div className="divider border-t border-dashed border-gray-400 my-3"></div>

              <table className="items-table w-full text-sm text-left mb-4">
                 <thead>
                    <tr className="border-b border-gray-300">
                        <th className="pb-1">Item</th>
                        <th className="pb-1 text-center">Qty</th>
                        <th className="pb-1 text-right">Price</th>
                    </tr>
                 </thead>
                 <tbody>
                    {sale.items.map((item, i) => (
                        <tr key={i}>
                            <td className="py-1 pr-1">
                                {item.productName}
                                <div className="item-meta text-xs text-gray-500">{item.unitType}</div>
                                {item.unitImeis && item.unitImeis.length > 0 && (
                                    <div className="item-meta text-xs text-gray-500">IMEI: {item.unitImeis.join(', ')}</div>
                                )}
                            </td>
                            <td className="py-1 text-center">{item.quantity}</td>
                            <td className="py-1 text-right">{formatMoney(item.priceAtSale * item.quantity)}</td>
                        </tr>
                    ))}
                 </tbody>
              </table>

              <div className="divider border-t border-dashed border-gray-400 my-3"></div>

              <div className="totals text-right text-sm space-y-2">
                 <div className="total-row flex justify-between font-bold text-lg">
                    <span>TOTAL</span>
                    <span>{formatMoney(sale.totalAmount)}</span>
                 </div>
                 {sale.status !== 'FAILED' && (
                     <>
                        <div className="total-row flex justify-between text-gray-600">
                            <span>Paid</span>
                            <span>{formatMoney(sale.amountPaid)}</span>
                        </div>
                        {sale.balance > 0 && (
                            <div className="total-row flex justify-between text-red-600 font-bold">
                                <span>Balance</span>
                                <span>{formatMoney(sale.balance)}</span>
                            </div>
                        )}
                        {sale.change && sale.change > 0 ? (
                            <div className="total-row flex justify-between text-gray-600">
                                <span>Change</span>
                                <span>{formatMoney(sale.change)}</span>
                            </div>
                        ) : null}
                     </>
                 )}
              </div>

              <div className="divider border-t border-dashed border-gray-400 my-3"></div>

              {sale.status !== 'FAILED' && (
                <div className="payment-pill">{sale.paymentMethod}</div>
              )}
              {sale.status !== 'FAILED' && sale.receivingBank && (
                <div className="receipt-bank text-xs text-gray-600 mt-1">Received in: {sale.receivingBank}</div>
              )}

              <div className="footer text-sm text-gray-500 mt-6">
                 <p>Thank you for choosing ABR Technologies Limited.</p>
                 <p className="mt-1">Goods sold in good condition.</p>
                 {sale.notes && <p className="mt-3 italic border-t pt-3 text-xs">{sale.notes}</p>}
              </div>
              
              {/* Watermark for status */}
              {sale.status !== 'PAID' && (
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-10 transform -rotate-45">
                      <span className="text-4xl font-black uppercase border-4 border-black p-4">{sale.status}</span>
                  </div>
              )}
           </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 bg-brand-surface border-t border-gray-800 flex flex-col sm:flex-row gap-3">
           <button 
             onClick={handlePrint}
             className="flex-1 flex items-center justify-center gap-2 py-3 bg-gray-900 dark:bg-white text-white dark:text-gray-900 rounded-xl font-bold shadow-lg hover:shadow-xl transition-all active:scale-[0.98]"
           >
             <Printer size={18} /> Print Receipt
           </button>
           <button 
             onClick={handleExportPDF}
             className="flex-1 flex items-center justify-center gap-2 py-3 bg-brand-gold/5 bg-brand-gold-dark/20 text-brand-gold text-brand-gold border border-white/15 dark:border-white/15 rounded-xl font-bold hover:bg-brand-gold/10 dark:hover:bg-white/10 transition-all active:scale-[0.98]"
           >
             <Download size={18} /> Export PDF
           </button>
        </div>
      </div>
    </div>
  );
};
