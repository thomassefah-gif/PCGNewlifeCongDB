import { format, parseISO, isValid } from 'date-fns';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { calculateDenominationTotal, calculateSundayCash, calculateWelfare, contributionLinesTotal, financeRecordTypeLabel, formatCents } from './financeCalculations';
import type { FinanceRecord } from '../types/finance';
import { financeSheetReport, getFinanceSheet } from './financeSheets';

export function safeFilename(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'finance_entry';
}

function displayDate(value: string): string {
  const parsed = parseISO(value);
  return isValid(parsed) ? format(parsed, 'dd MMM yyyy') : value;
}

function pdfText(value: string): string {
  return value.replace(/GH₵/g, 'GHS');
}

function getSummaryRows(record: FinanceRecord): [string, string][] {
  const sheet = getFinanceSheet(record);
  if (sheet) return financeSheetReport(sheet).summary;
  switch (record.record_type) {
    case 'sunday_cash': {
      const totals = calculateSundayCash(record.payload);
      return [
        ['Total income', formatCents(totals.totalIncomeCents)],
        ['Total expenses', formatCents(totals.totalExpensesCents)],
        ['Net balance', formatCents(totals.netBalanceCents)],
        ['Opening cash carried forward', formatCents(record.payload.openingCashCents)],
        ['Cash expected after cash expenses', formatCents(totals.expectedCashCents)],
        ['Cash counted by denominations', formatCents(totals.countedCashCents)],
        ['Cash variance (counted less expected)', formatCents(totals.cashVarianceCents)],
        ...(totals.allocated48Cents === null ? [] : [
          [`48% — ${record.payload.share48Label}`, formatCents(totals.allocated48Cents)] as [string, string],
          [`52% — ${record.payload.share52Label}`, formatCents(totals.allocated52Cents ?? 0)] as [string, string],
        ]),
      ];
    }
    case 'welfare': {
      const totals = calculateWelfare(record.payload);
      const historical = record.payload.openingLoanBalanceCents !== 0 || record.payload.transactions.some((transaction) => transaction.type !== 'dues');
      return [
        ['Opening balance', formatCents(record.payload.openingBalanceCents)],
        [historical ? 'Credits' : 'Welfare payments', formatCents(totals.creditsCents)],
        ...(historical ? [['Debits', formatCents(totals.debitsCents)] as [string, string]] : []),
        ['Closing balance', formatCents(totals.closingBalanceCents)],
        ...(historical ? [
          ['Opening loan balance', formatCents(record.payload.openingLoanBalanceCents)] as [string, string],
          ['Loans issued', formatCents(totals.loansIssuedCents)] as [string, string],
          ['Loan repayments', formatCents(totals.loanRepaymentsCents)] as [string, string],
          ['Outstanding loan balance', formatCents(totals.outstandingLoanCents)] as [string, string],
        ] : []),
      ];
    }
    case 'harvest':
      return [['Total contributions', formatCents(contributionLinesTotal(record.payload.entries))]];
    case 'day_born':
      return [['Total contributions', formatCents(contributionLinesTotal(record.payload.entries))]];
    case 'tithe':
      return [['Total tithe received', formatCents(contributionLinesTotal(record.payload.receipts))]];
  }
}

function getDetailSheets(record: FinanceRecord): { name: string; title?: string; rows: unknown[][] }[] {
  const sheet = getFinanceSheet(record);
  if (sheet) return financeSheetReport(sheet).details.map((detail, index) => ({
    name: `Details ${index + 1}`,
    title: detail.title,
    rows: [detail.headers, ...detail.rows],
  }));
  switch (record.record_type) {
    case 'sunday_cash':
      return [
        {
          name: 'Income and expenses',
          rows: [
            ['Type', 'Description', 'Amount (GH₵)', 'Payment method'],
            ...record.payload.income.map((line) => ['Income', line.label, line.amountCents / 100, line.paymentMethod]),
            ...record.payload.expenses.map((line) => ['Expense', line.label, line.amountCents / 100, line.paymentMethod]),
          ],
        },
        {
          name: 'Cash count',
          rows: [
            ['Denomination', 'Value (GH₵)', 'Count', 'Subtotal (GH₵)'],
            ...record.payload.denominations.map((row) => [row.label, row.valueCents / 100, row.count, row.valueCents * row.count / 100]),
            ['Total counted', '', '', calculateDenominationTotal(record.payload.denominations) / 100],
          ],
        },
      ];
    case 'welfare':
      return [{
        name: 'Transactions',
        rows: [
          ['Member', record.payload.memberName],
          ['Transaction', 'Type', 'Amount (GH₵)'],
          ...record.payload.transactions.map((transaction) => [transaction.description, transaction.type === 'dues' ? 'Welfare' : transaction.type.replace(/_/g, ' '), transaction.amountCents / 100]),
        ],
      }];
    case 'harvest':
    case 'day_born':
      return [{
        name: 'Contributions',
        rows: [
          ['Contributor', 'Reference', 'Amount (GH₵)', 'Payment method'],
          ...record.payload.entries.map((line) => [line.contributor, line.reference, line.amountCents / 100, line.paymentMethod]),
        ],
      }];
    case 'tithe':
      return [{
        name: 'Tithe receipts',
        rows: [
          ['Contributor', 'Receipt number', 'Amount (GH₵)', 'Payment method'],
          ...record.payload.receipts.map((line) => [line.contributor, line.reference, line.amountCents / 100, line.paymentMethod]),
        ],
      }];
  }
}

export function exportFinanceRecordToPDF(record: FinanceRecord): void {
  const document = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = document.internal.pageSize.getWidth();
  document.setFillColor(29, 78, 216);
  document.rect(0, 0, pageWidth, 11, 'F');
  document.setFont('helvetica', 'bold');
  document.setFontSize(16);
  document.setTextColor(29, 78, 216);
  document.text('PCG Newlife Congregation', 15, 23);
  document.setFont('helvetica', 'normal');
  document.setFontSize(9);
  document.setTextColor(75, 85, 99);
  document.text('Abeka District', 15, 30);
  document.setFont('helvetica', 'bold');
  document.setFontSize(13);
  document.setTextColor(31, 41, 55);
  document.text(record.title, 15, 42);
  document.setFont('helvetica', 'normal');
  document.setFontSize(10);
  document.text(`${financeRecordTypeLabel(record.record_type)} · ${displayDate(record.event_date)}`, 15, 49);

  autoTable(document, {
    startY: 56,
    head: [['Summary', 'Amount / value']],
    body: getSummaryRows(record).map(([label, value]) => [label, pdfText(value)]),
    styles: { font: 'helvetica', fontSize: 9, cellPadding: 2.5 },
    headStyles: { fillColor: [29, 78, 216], textColor: 255 },
    margin: { left: 15, right: 15 },
  });

  let finalY = (document as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 56;
  for (const sheet of getDetailSheets(record)) {
    const body = sheet.rows.slice(1).map((row) => row.map((cell) => pdfText(String(cell ?? ''))));
    if (sheet.title) {
      if (finalY + 15 > document.internal.pageSize.getHeight()) {
        document.addPage();
        finalY = 10;
      }
      document.setFontSize(10);
      document.text(pdfText(sheet.title), 15, finalY + 6);
    }
    autoTable(document, {
      startY: finalY + (sheet.title ? 9 : 8),
      head: [sheet.rows[0].map((cell) => pdfText(String(cell ?? '')))],
      body,
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [29, 78, 216], textColor: 255 },
      alternateRowStyles: { fillColor: [245, 247, 252] },
      margin: { left: 15, right: 15 },
      horizontalPageBreak: true,
    });
    finalY = (document as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? finalY;
  }

  if (record.payload.notes) {
    autoTable(document, {
      startY: finalY + 8,
      head: [['Notes']],
      body: [[pdfText(record.payload.notes)]],
      styles: { font: 'helvetica', fontSize: 9, cellPadding: 3, overflow: 'linebreak' },
      headStyles: { fillColor: [29, 78, 216], textColor: 255 },
      margin: { left: 15, right: 15 },
    });
  }

  document.save(`${safeFilename(record.title)}_${record.event_date}.pdf`);
}

export function exportFinanceRecordToExcel(record: FinanceRecord): void {
  const excelValue = (cell: unknown): unknown => {
    if (typeof cell !== 'string' || !/^GH₵ -?[\d,]+\.\d{2}$/.test(cell)) return cell;
    return Number(cell.slice(4).replace(/,/g, ''));
  };
  const summaryRows: unknown[][] = [
    ['PCG Newlife Congregation — Finance record'],
    ['Record type', financeRecordTypeLabel(record.record_type)],
    ['Title', record.title],
    ['Date', displayDate(record.event_date)],
    [''],
    ['Summary', 'Amount / value'],
    ...getSummaryRows(record),
  ];
  if (record.payload.notes) summaryRows.push(['Notes', record.payload.notes]);

  const sheets = [{ name: 'Summary', rows: summaryRows }, ...getDetailSheets(record).map((sheet) => ({
    name: sheet.name, rows: sheet.title ? [[sheet.title], ...sheet.rows] : sheet.rows,
  }))].map((sheet) => ({ ...sheet, rows: sheet.rows.map((row) => row.map(excelValue)) }));
  downloadExcelWorkbook(`${safeFilename(record.title)}_${record.event_date}.xls`, sheets);
}

export function downloadExcelWorkbook(filename: string, sheets: { name: string; rows: unknown[][] }[]): void {
  const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:x="urn:schemas-microsoft-com:office:excel"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:html="http://www.w3.org/TR/REC-html40">
${sheets.map((sheet) => `<Worksheet ss:Name="${escapeXml(sheet.name)}"><Table>
${sheet.rows.map((row) => `<Row>${row.map((cell) => {
    const type = typeof cell === 'number' && Number.isFinite(cell) ? 'Number' : 'String';
    const value = type === 'Number' ? String(cell) : String(cell ?? '');
    return `<Cell><Data ss:Type="${type}">${escapeXml(value)}</Data></Cell>`;
  }).join('')}</Row>`).join('\n')}
</Table></Worksheet>`).join('\n')}
</Workbook>`;
  const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function escapeXml(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
