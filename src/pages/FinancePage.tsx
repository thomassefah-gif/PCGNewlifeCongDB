import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Eye, FileSpreadsheet, FileText, Pencil, Plus, Printer, Trash2 } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import Button from '../components/ui/Button';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import EmptyState from '../components/ui/EmptyState';
import SheetFinanceForm from '../components/finance/SheetFinanceForm';
import FinancePeriodReport from '../components/finance/FinancePeriodReport';
import FinanceRecordPreview from '../components/finance/FinanceRecordPreview';
import { useAuth } from '../features/auth/AuthContext';
import { useToast } from '../components/ui/Toast';
import { canDelete, canEdit } from '../lib/permissions';
import { financeReportDateRange, financeRecordsInDateRange, formatCents, financeRecordTotal, financeRecordTypeLabel, type FinanceReportPeriod } from '../lib/financeCalculations';
import { exportFinanceRecordToExcel, exportFinanceRecordToPDF } from '../lib/financeExports';
import { getFinanceSheet, harvestDayTotals } from '../lib/financeSheets';
import { createFinanceRecord, deleteFinanceRecord, fetchFinanceRecords, updateFinanceRecord } from '../lib/queries/finance';
import { downloadFinanceBackup, fetchFinanceBackup } from '../lib/queries/financeBackup';
import { DAY_BORN_DAYS, SHEET_FINANCE_RECORD_TYPES, type FinanceRecord, type SheetFinanceRecordType, type NewFinanceRecord } from '../types/finance';

const fieldClass = 'rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';

function recordSummaryLabel(record: FinanceRecord): string {
  switch (record.record_type) {
    case 'sunday_cash': return 'Income';
    case 'welfare': return 'Closing balance';
    case 'harvest': return 'Contributions';
    case 'day_born': return 'Contributions';
    case 'tithe': return 'Tithe received';
  }
}

function titleForType(type: SheetFinanceRecordType): string {
  return type === 'sunday_cash' ? 'Sunday financial record'
    : type === 'welfare' ? 'Welfare entry'
      : 'Harvest contribution entry';
}

export default function FinancePage() {
  const { user, role } = useAuth();
  const { showToast } = useToast();
  const [records, setRecords] = useState<FinanceRecord[]>([]);
  const [searchParams] = useSearchParams();
  const [filter, setFilter] = useState<SheetFinanceRecordType | 'all'>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [entryType, setEntryType] = useState<SheetFinanceRecordType>('sunday_cash');
  const [editing, setEditing] = useState<FinanceRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<FinanceRecord | null>(null);
  const [reportPeriod, setReportPeriod] = useState<FinanceReportPeriod>('day');
  const [reportDate, setReportDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reportLoading, setReportLoading] = useState(false);
  const [backupLoading, setBackupLoading] = useState(false);
  const [reportError, setReportError] = useState('');
  const [report, setReport] = useState<{ records: FinanceRecord[]; start: string; end: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FinanceRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const loadId = useRef(0);

  const mayEdit = canEdit(role);
  const mayDelete = canDelete(role);

  useEffect(() => {
    const type = SHEET_FINANCE_RECORD_TYPES.find((item) => item === searchParams.get('type'));
    setFilter(type ?? 'all');
    setEntryType(type ?? 'sunday_cash');
    setFormOpen(false);
    setEditing(null);
  }, [searchParams]);

  const loadRecords = useCallback(async () => {
    const requestId = ++loadId.current;
    setLoading(true);
    setLoadError('');
    try {
      const rows = await fetchFinanceRecords();
      if (requestId === loadId.current) setRecords(rows);
    } catch (error) {
      if (requestId === loadId.current) {
        console.error('Failed to load finance records', error);
        setRecords([]);
        setLoadError(error instanceof Error ? error.message : 'Unable to load finance records.');
      }
    } finally {
      if (requestId === loadId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRecords();
    return () => { loadId.current += 1; };
  }, [loadRecords, refreshVersion]);

  const beginCreate = (type: SheetFinanceRecordType = 'sunday_cash') => {
    setEntryType(type);
    setEditing(null);
    setFormOpen(true);
  };

  const beginEdit = (record: FinanceRecord) => {
    if (record.record_type === 'day_born' || record.record_type === 'tithe' || !getFinanceSheet(record)) return;
    setEntryType(record.record_type);
    setEditing(record);
    setFormOpen(true);
  };

  const handleSave = async (input: NewFinanceRecord) => {
    setSaving(true);
    try {
      const saved = editing
        ? await updateFinanceRecord(editing.id, input)
        : await createFinanceRecord(input, user?.id ?? null);
      showToast(editing ? 'Finance entry updated.' : 'Finance entry saved.', 'success');
      setFormOpen(false);
      setEditing(null);
      setPreview(saved);
      setRefreshVersion((version) => version + 1);
    } catch (error) {
      console.error('Failed to save finance record', error);
      showToast(`Could not save finance entry: ${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteFinanceRecord(deleteTarget.id);
      showToast('Finance entry deleted.', 'success');
      setDeleteTarget(null);
      if (preview?.id === deleteTarget.id) setPreview(null);
      setRefreshVersion((version) => version + 1);
    } catch (error) {
      console.error('Failed to delete finance record', error);
      showToast(`Could not delete finance entry: ${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const previewReport = async () => {
    setReportError('');
    const range = financeReportDateRange(reportDate, reportPeriod);
    if (!range) {
      setReportError('Choose a valid date for the report.');
      return;
    }
    setReportLoading(true);
    try {
      const allRecords = await fetchFinanceRecords();
      const matchingRecords = financeRecordsInDateRange(allRecords.filter((record) => getFinanceSheet(record)), range);
      if (matchingRecords.length === 0) {
        setReportError('No finance entries were found for this period.');
        return;
      }
      setReport({ records: matchingRecords, ...range });
    } catch (error) {
      console.error('Failed to load finance report', error);
      setReportError(`Could not load finance entries: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setReportLoading(false);
    }
  };

  const downloadBackup = async () => {
    setBackupLoading(true);
    try {
      const backup = await fetchFinanceBackup();
      downloadFinanceBackup(backup);
      showToast(`Backup download started: ${backup.financeCount} finance entries and ${backup.contributionCount} contributions. Confirm the file saved securely.`, 'success');
    } catch (error) {
      console.error('Failed to download finance backup', error);
      showToast(`Could not download finance backup: ${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      setBackupLoading(false);
    }
  };

  const sheetRecords = records.filter((record) => getFinanceSheet(record));
  const legacyCount = records.length - sheetRecords.length;
  let dayTotals: ReturnType<typeof harvestDayTotals> | null = null;
  let dayTotalError = '';
  try { dayTotals = harvestDayTotals(sheetRecords); }
  catch (error) {
    if (!(error instanceof RangeError)) throw error;
    dayTotalError = error.message;
  }
  const allCounts = SHEET_FINANCE_RECORD_TYPES.map((type) => ({
    type,
    count: sheetRecords.filter((record) => record.record_type === type).length,
  }));
  const month = new Date().toISOString().slice(0, 7);
  const thisMonthCount = sheetRecords.filter((record) => record.event_date.startsWith(month)).length;
  const normalizedSearch = search.trim().toLowerCase();
  const visibleRecords = sheetRecords.filter((record) => {
    if (filter !== 'all' && record.record_type !== filter) return false;
    if (!normalizedSearch) return true;
    const terms = [record.title, financeRecordTypeLabel(record.record_type)];
    switch (record.record_type) {
      case 'sunday_cash':
        terms.push(record.payload.serviceName, ...record.payload.income.map((line) => line.label), ...record.payload.expenses.map((line) => line.label));
        break;
      case 'welfare':
        terms.push(record.payload.memberName, ...record.payload.transactions.map((transaction) => transaction.description));
        break;
      case 'harvest':
      case 'day_born':
        terms.push(...record.payload.entries.flatMap((line) => [line.contributor, line.reference]));
        break;
      case 'tithe':
        terms.push(...record.payload.receipts.flatMap((line) => [line.contributor, line.reference]));
        break;
    }
    return terms.some((term) => term.toLowerCase().includes(normalizedSearch));
  });

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Finance records</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">Record Sunday financial records, welfare and harvest contributions. Example spreadsheet figures are not preloaded.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {role === 'admin' && <Button variant="outline" icon={<Download size={16} />} loading={backupLoading} onClick={() => void downloadBackup()}>Download finance backup</Button>}
          {mayEdit && <Button icon={<Plus size={16} />} onClick={() => beginCreate(filter === 'all' ? 'sunday_cash' : filter)}>New finance entry</Button>}
        </div>
      </header>
      {role === 'admin' && <p className="text-xs text-slate-500">The backup contains finance entries and contributions only. Store it securely and make separate full-database backups; restoration requires a database administrator.</p>}
      {legacyCount > 0 && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
        {legacyCount} old finance {legacyCount === 1 ? 'entry is' : 'entries are'} hidden here but still stored and included in Contributions until the administrator runs the separately supplied cleanup SQL.
      </p>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Saved entries</p>
          <p className="mt-1 text-2xl font-bold text-primaryDark">{sheetRecords.length}</p>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Entries this month</p>
          <p className="mt-1 text-2xl font-bold text-primaryDark">{thisMonthCount}</p>
        </div>
        {allCounts.map(({ type, count }) => <div key={type} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{financeRecordTypeLabel(type)}</p>
          <p className="mt-1 text-xl font-bold text-primaryDark">{count}</p>
        </div>)}
      </div>

      {filter === 'harvest' && <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <h2 className="font-semibold">Day-born totals</h2>
        <p className="text-xs text-slate-500">All saved harvest contributions and appeals, grouped by day born.</p>
        {dayTotals ? <dl className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {DAY_BORN_DAYS.map((day) => <div key={day} className="rounded-xl bg-accent p-3"><dt className="text-sm">{day}</dt><dd className="font-semibold">{formatCents(dayTotals[day])}</dd></div>)}
        </dl> : <p role="alert" className="text-sm text-danger">Unable to calculate day-born totals: {dayTotalError}</p>}
      </section>}

      {formOpen && <section className="space-y-4 rounded-2xl border border-primary/20 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-lg font-semibold text-slate-900">{editing ? 'Edit finance entry' : titleForType(entryType)}</h2>
            <p className="text-sm text-slate-500">Money is calculated in cents and rounded to two decimal places.</p></div>
          {!editing && <label className="text-sm font-medium text-slate-700">Entry type
            <select className={`mt-1 block ${fieldClass}`} value={entryType} onChange={(event) => setEntryType(event.target.value as SheetFinanceRecordType)}>
              {SHEET_FINANCE_RECORD_TYPES.map((type) => <option key={type} value={type}>{financeRecordTypeLabel(type)}</option>)}
            </select>
          </label>}
        </div>
        <SheetFinanceForm
          key={`${entryType}-${editing?.id ?? 'new'}`}
          type={entryType}
          initialRecord={editing}
          saving={saving}
          onCancel={() => { setFormOpen(false); setEditing(null); }}
          onSave={handleSave}
        />
      </section>}

      <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Print finance records by period</h2>
          <p className="text-sm text-slate-500">Includes all entries on this page by entry date, regardless of search or type filters. Weeks run Monday to Sunday. Contributions recorded separately on the Contributions page are not included.</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium text-slate-700">Period
            <select className={`mt-1 block ${fieldClass}`} value={reportPeriod} disabled={reportLoading} onChange={(event) => { setReportPeriod(event.target.value as FinanceReportPeriod); setReportError(''); }}>
              <option value="day">Day</option>
              <option value="week">Week</option>
              <option value="month">Month</option>
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{reportPeriod === 'day' ? 'Date' : `Any date in the ${reportPeriod}`}
            <input className={`mt-1 block ${fieldClass}`} type="date" value={reportDate} disabled={reportLoading} onChange={(event) => { setReportDate(event.target.value); setReportError(''); }} />
          </label>
          <Button type="button" variant="outline" icon={<Printer size={16} />} loading={reportLoading} onClick={() => void previewReport()}>Preview report</Button>
        </div>
        {reportError && <p role="alert" className="text-sm font-medium text-danger">{reportError}</p>}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-slate-900">Saved finance entries</h2>
          <div className="flex flex-wrap gap-2">
            <label className="sr-only" htmlFor="finance-search">Search finance entries</label>
            <input id="finance-search" className={fieldClass} placeholder="Search title, person or receipt" value={search} onChange={(event) => setSearch(event.target.value)} />
            <label className="sr-only" htmlFor="finance-type-filter">Filter by entry type</label>
            <select id="finance-type-filter" className={fieldClass} value={filter} onChange={(event) => setFilter(event.target.value as SheetFinanceRecordType | 'all')}>
              <option value="all">All entry types</option>
              {SHEET_FINANCE_RECORD_TYPES.map((type) => <option key={type} value={type}>{financeRecordTypeLabel(type)}</option>)}
            </select>
          </div>
        </div>
        {loadError && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-danger">Could not load finance records: {loadError}. Confirm that the finance_entries Supabase migration has been applied.</p>}
        <div className="overflow-x-auto rounded-2xl border border-stone-200 bg-white shadow-sm">
          {loading ? <p className="px-6 py-16 text-center text-sm text-slate-500">Loading finance entries...</p>
            : visibleRecords.length === 0 ? <EmptyState title={sheetRecords.length === 0 ? 'No finance entries yet' : 'No matching finance entries'} description={sheetRecords.length === 0 ? 'Create an entry to see its calculated summary, print view and downloads here.' : 'Try a different search or entry type.'} />
              : <table className="min-w-full text-sm">
                <thead className="bg-accent text-left text-xs uppercase tracking-wide text-slate-600"><tr>
                  <th className="px-4 py-3">Date</th><th className="px-4 py-3">Entry type</th><th className="px-4 py-3">Title</th><th className="px-4 py-3 text-right">Calculated total</th><th className="px-4 py-3 text-right">Actions</th>
                </tr></thead>
                <tbody className="divide-y divide-stone-100">{visibleRecords.map((record) => <tr key={record.id} className="hover:bg-primary/5">
                  <td className="whitespace-nowrap px-4 py-3">{record.event_date}</td>
                  <td className="px-4 py-3">{financeRecordTypeLabel(record.record_type)}</td>
                  <td className="min-w-48 px-4 py-3 font-medium text-slate-900">{record.title}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right"><span className="text-xs text-slate-500">{recordSummaryLabel(record)}: </span>{formatCents(financeRecordTotal(record))}</td>
                  <td className="px-4 py-2"><div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" aria-label={`View ${record.title}`} onClick={() => setPreview(record)}><Eye size={15} /></Button>
                    <Button size="sm" variant="ghost" aria-label={`Download ${record.title} as PDF`} onClick={() => exportFinanceRecordToPDF(record)}><FileText size={15} /></Button>
                    <Button size="sm" variant="ghost" aria-label={`Download ${record.title} as Excel`} onClick={() => exportFinanceRecordToExcel(record)}><FileSpreadsheet size={15} /></Button>
                    <Button size="sm" variant="ghost" aria-label={`Print ${record.title}`} onClick={() => setPreview(record)}><Printer size={15} /></Button>
                    {mayEdit && <Button size="sm" variant="ghost" aria-label={`Edit ${record.title}`} onClick={() => beginEdit(record)}><Pencil size={15} /></Button>}
                    {mayDelete && <Button size="sm" variant="ghost" aria-label={`Delete ${record.title}`} onClick={() => setDeleteTarget(record)}><Trash2 size={15} className="text-danger" /></Button>}
                  </div></td>
                </tr>)}</tbody>
              </table>}
        </div>
      </section>

      <FinanceRecordPreview record={preview} onClose={() => setPreview(null)} />
      {report && <FinancePeriodReport {...report} onClose={() => setReport(null)} />}
      <ConfirmDialog
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
        title="Delete finance entry"
        message="This permanently removes the saved entry. Continue?"
        confirmLabel="Delete"
        loading={deleting}
      />
    </div>
  );
}
