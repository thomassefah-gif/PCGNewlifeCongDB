import { FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { createPortal } from 'react-dom';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import { calculateSundayCash, calculateWelfare, contributionLinesTotal, financeRecordTypeLabel, formatCents } from '../../lib/financeCalculations';
import { exportFinanceRecordToExcel, exportFinanceRecordToPDF } from '../../lib/financeExports';
import { financeSheetReport, getFinanceSheet } from '../../lib/financeSheets';
import type { FinanceRecord } from '../../types/finance';

interface FinanceRecordPreviewProps {
  record: FinanceRecord | null;
  onClose: () => void;
}

function SummaryLine({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-4 border-b border-stone-100 py-2 text-sm"><span className="text-slate-600">{label}</span><strong className="text-right text-slate-900">{value}</strong></div>;
}

function DetailTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return <div className="overflow-x-auto">
    <table className="min-w-full text-left text-sm">
      <thead className="bg-accent text-xs uppercase text-slate-600"><tr>{headers.map((header) => <th key={header} className="px-3 py-2">{header}</th>)}</tr></thead>
      <tbody className="divide-y divide-stone-100">{rows.length === 0
        ? <tr><td className="px-3 py-4 text-slate-500" colSpan={headers.length}>No rows entered.</td></tr>
        : rows.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex} className="px-3 py-2">{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

export function FinanceRecordContents({ record }: { record: FinanceRecord }) {
  let summary: [string, string][];
  let details: { title: string; headers: string[]; rows: string[][] }[];
  const sheet = getFinanceSheet(record);
  if (sheet) {
    ({ summary, details } = financeSheetReport(sheet));
  } else switch (record.record_type) {
    case 'sunday_cash': {
      const totals = calculateSundayCash(record.payload);
      summary = [
        ['Total income', formatCents(totals.totalIncomeCents)],
        ['Total expenses', formatCents(totals.totalExpensesCents)],
        ['Net balance', formatCents(totals.netBalanceCents)],
        ['Opening cash carried forward', formatCents(record.payload.openingCashCents)],
        ['Cash expected after cash expenses', formatCents(totals.expectedCashCents)],
        ['Cash counted', formatCents(totals.countedCashCents)],
        ['Cash variance', formatCents(totals.cashVarianceCents)],
        ...(totals.allocated48Cents === null ? [] : [
          [`48% — ${record.payload.share48Label}`, formatCents(totals.allocated48Cents)] as [string, string],
          [`52% — ${record.payload.share52Label}`, formatCents(totals.allocated52Cents ?? 0)] as [string, string],
        ]),
      ];
      details = [
        {
          title: 'Income',
          headers: ['Description', 'Amount', 'Method'],
          rows: record.payload.income.map((line) => [line.label, formatCents(line.amountCents), line.paymentMethod]),
        },
        {
          title: 'Expenses',
          headers: ['Description', 'Amount', 'Method'],
          rows: record.payload.expenses.map((line) => [line.label, formatCents(line.amountCents), line.paymentMethod]),
        },
        {
          title: 'Cash count',
          headers: ['Denomination', 'Value', 'Count', 'Subtotal'],
          rows: record.payload.denominations.map((line) => [
            line.label, formatCents(line.valueCents), String(line.count), formatCents(line.valueCents * line.count),
          ]),
        },
      ];
      break;
    }
    case 'welfare': {
      const totals = calculateWelfare(record.payload);
      const historical = record.payload.openingLoanBalanceCents !== 0 || record.payload.transactions.some((transaction) => transaction.type !== 'dues');
      summary = [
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
      details = [{
        title: `${historical ? 'Welfare and loan transactions' : 'Welfare payments'} — ${record.payload.memberName}`,
        headers: ['Description', 'Type', 'Amount'],
        rows: record.payload.transactions.map((transaction) => [
          transaction.description, transaction.type === 'dues' ? 'Welfare' : transaction.type.replace(/_/g, ' '), formatCents(transaction.amountCents),
        ]),
      }];
      break;
    }
    case 'harvest':
    case 'day_born': {
      const lines = record.payload.entries;
      summary = [['Total contributions', formatCents(contributionLinesTotal(lines))]];
      details = [{
        title: 'Contributions',
        headers: ['Contributor', 'Reference', 'Amount', 'Method'],
        rows: lines.map((line) => [line.contributor, line.reference || '—', formatCents(line.amountCents), line.paymentMethod]),
      }];
      break;
    }
    case 'tithe': {
      const lines = record.payload.receipts;
      summary = [['Total tithe received', formatCents(contributionLinesTotal(lines))]];
      details = [{
        title: 'Tithe receipts',
        headers: ['Contributor', 'Receipt number', 'Amount', 'Method'],
        rows: lines.map((line) => [line.contributor, line.reference, formatCents(line.amountCents), line.paymentMethod]),
      }];
      break;
    }
  }

  return (
      <div className="space-y-5">
        <header className="border-b border-stone-200 pb-4 text-center">
          <h2 className="text-xl font-bold text-primaryDark">PCG Newlife Congregation</h2>
          <p className="text-xs text-slate-500">Abeka District</p>
          <h3 className="mt-4 text-lg font-semibold text-slate-900">{record.title}</h3>
          <p className="text-sm text-slate-500">{financeRecordTypeLabel(record.record_type)} · {record.event_date}</p>
        </header>
        <section>
          <h4 className="mb-2 font-semibold">Summary</h4>
          <div className="rounded-xl border border-stone-200 px-3">{summary.map(([label, value]) => <SummaryLine key={label} label={label} value={value} />)}</div>
        </section>
        {details.map((section) => <section key={section.title} className="space-y-2">
          <h4 className="font-semibold">{section.title}</h4>
          <DetailTable headers={section.headers} rows={section.rows} />
        </section>)}
        {record.payload.notes && <section><h4 className="font-semibold">Notes</h4><p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{record.payload.notes}</p></section>}
      </div>
  );
}

export default function FinanceRecordPreview({ record, onClose }: FinanceRecordPreviewProps) {
  if (!record) return null;

  return (
    <>
    <Modal isOpen onClose={onClose} title="Finance entry" maxWidth="xl">
      <div>
        <FinanceRecordContents record={record} />
      </div>
      <div className="mt-5 flex flex-wrap justify-end gap-2 print:hidden">
        <Button type="button" variant="outline" icon={<FileText size={16} />} onClick={() => exportFinanceRecordToPDF(record)}>Download PDF</Button>
        <Button type="button" variant="outline" icon={<FileSpreadsheet size={16} />} onClick={() => exportFinanceRecordToExcel(record)}>Download Excel</Button>
        <Button type="button" icon={<Printer size={16} />} onClick={() => window.print()}>Print</Button>
      </div>
    </Modal>
    {createPortal(<div className="finance-single-print">
      <style>{`.finance-single-print { display: none; }
        @media print {
          body { overflow: visible !important; }
          body > :not(.finance-single-print) { display: none !important; }
          .finance-single-print { display: block; }
          .finance-single-print .overflow-x-auto { overflow: visible !important; }
          .finance-single-print table { width: 100%; table-layout: fixed; border-collapse: collapse; }
          .finance-single-print th, .finance-single-print td { border: 1px solid #d6d3d1; padding: 5px; overflow-wrap: anywhere; }
          .finance-single-print tr { break-inside: avoid; }
        }`}</style>
      <FinanceRecordContents record={record} />
    </div>, document.body)}
    </>
  );
}
