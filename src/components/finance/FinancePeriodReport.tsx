import { createPortal } from 'react-dom';
import { Printer } from 'lucide-react';
import Button from '../ui/Button';
import { FinanceRecordContents } from './FinanceRecordPreview';
import type { FinanceRecord } from '../../types/finance';

interface FinancePeriodReportProps {
  records: FinanceRecord[];
  start: string;
  end: string;
  onClose: () => void;
}

export default function FinancePeriodReport({ records, start, end, onClose }: FinancePeriodReportProps) {
  return createPortal(
    <div className="finance-period-report fixed inset-0 z-[100] overflow-y-auto bg-white p-5 sm:p-8" role="dialog" aria-modal="true" aria-labelledby="finance-period-title">
      <style>{`@media print {
        body > :not(.finance-period-report) { display: none !important; }
        .finance-period-report { position: static !important; overflow: visible !important; padding: 0 !important; }
        .finance-period-report .report-controls { display: none !important; }
        .finance-period-report .overflow-x-auto { overflow: visible !important; }
        .finance-period-report table { width: 100%; table-layout: fixed; border-collapse: collapse; }
        .finance-period-report th, .finance-period-report td { border: 1px solid #d6d3d1; padding: 5px; overflow-wrap: anywhere; }
        .finance-period-report tr { break-inside: avoid; }
        .finance-period-report .report-entry + .report-entry { break-before: page; }
      }`}</style>
      <div className="mx-auto max-w-4xl">
        <div className="report-controls mb-6 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Combined finance report preview</h2>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Close</Button>
            <Button type="button" icon={<Printer size={16} />} onClick={() => window.print()}>Print report</Button>
          </div>
        </div>
        <header className="mb-6 border-b border-stone-200 pb-4 text-center">
          <h1 id="finance-period-title" className="text-xl font-bold text-primaryDark">PCG Newlife Congregation</h1>
          <p className="text-sm text-slate-500">Abeka District</p>
          <h2 className="mt-3 text-lg font-semibold">Finance records report</h2>
          <p className="text-sm">{start === end ? start : `${start} to ${end}`} · {records.length} {records.length === 1 ? 'entry' : 'entries'}</p>
        </header>
        {records.map((record) => <article key={record.id} className="report-entry mb-10">
          <FinanceRecordContents record={record} />
        </article>)}
      </div>
    </div>,
    document.body,
  );
}
