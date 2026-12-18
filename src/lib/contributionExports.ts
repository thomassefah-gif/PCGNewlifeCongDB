import { format, parseISO, isValid } from 'date-fns';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { contributorName } from './queries/contributions';
import { downloadExcelWorkbook, safeFilename } from './financeExports';
import { contributionCategoryLabel, type Contribution } from '../types/contributions';

function displayDate(value: string): string {
  const parsed = parseISO(value);
  return isValid(parsed) ? format(parsed, 'dd MMM yyyy') : value;
}

function receiptRows(contribution: Contribution): [string, string][] {
  return [
    ['Receipt number', contribution.id.slice(0, 8).toUpperCase()],
    ['Date', displayDate(contribution.payment_date)],
    ['Received from', contributorName(contribution)],
    ['Category', contributionCategoryLabel(contribution.category)],
    ['Payment method', contribution.payment_method],
    ['Reference', contribution.reference_number ?? '—'],
    ['Recorded by', contribution.profiles?.full_name ?? '—'],
  ];
}

export function exportContributionToPDF(contribution: Contribution): void {
  const document = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = document.internal.pageSize.getWidth();
  document.setFillColor(29, 78, 216);
  document.rect(0, 0, pageWidth, 11, 'F');
  document.setFont('helvetica', 'bold');
  document.setFontSize(16);
  document.setTextColor(29, 78, 216);
  document.text('New Life Congregation', 15, 23);
  document.setFont('helvetica', 'normal');
  document.setFontSize(9);
  document.setTextColor(75, 85, 99);
  document.text('Presbyterian Church of Ghana — Ga West Presbytery', 15, 30);
  document.setFont('helvetica', 'bold');
  document.setFontSize(14);
  document.setTextColor(31, 41, 55);
  document.text('Contribution receipt', 15, 43);
  autoTable(document, {
    startY: 51,
    body: receiptRows(contribution),
    styles: { font: 'helvetica', fontSize: 10, cellPadding: 3 },
    columnStyles: { 0: { fontStyle: 'bold', textColor: [100, 116, 139] }, 1: { halign: 'right' } },
    margin: { left: 15, right: 15 },
  });
  const finalY = (document as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 100;
  document.setFillColor(239, 246, 255);
  document.roundedRect(15, finalY + 8, pageWidth - 30, 26, 3, 3, 'F');
  document.setTextColor(100, 116, 139);
  document.setFont('helvetica', 'normal');
  document.setFontSize(9);
  document.text('AMOUNT RECEIVED', pageWidth / 2, finalY + 17, { align: 'center' });
  document.setTextColor(29, 78, 216);
  document.setFont('helvetica', 'bold');
  document.setFontSize(16);
  document.text(`GHS ${contribution.amount.toFixed(2)}`, pageWidth / 2, finalY + 27, { align: 'center' });
  if (contribution.notes) {
    document.setTextColor(75, 85, 99);
    document.setFont('helvetica', 'normal');
    document.setFontSize(9);
    document.text(document.splitTextToSize(`Notes: ${contribution.notes}`, pageWidth - 30), 15, finalY + 42);
  }
  document.save(`${safeFilename(`receipt_${contribution.id.slice(0, 8)}`)}_${contribution.payment_date}.pdf`);
}

export function exportContributionToExcel(contribution: Contribution): void {
  const rows: unknown[][] = [
    ['New Life Congregation — Contribution receipt'],
    ...receiptRows(contribution),
    ['Amount (GH₵)', contribution.amount],
    ['Notes', contribution.notes ?? ''],
  ];
  downloadExcelWorkbook(
    `${safeFilename(`receipt_${contribution.id.slice(0, 8)}`)}_${contribution.payment_date}.xls`,
    [{ name: 'Receipt', rows }],
  );
}
