import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, BarChart3, Download, Pencil, Plus, Receipt, Trash2 } from 'lucide-react';
import { format, isValid, parseISO } from 'date-fns';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import EmptyState from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import ContributionModal from '../components/ContributionModal';
import ReceiptModal from '../components/ReceiptModal';
import FinanceRecordPreview from '../components/finance/FinanceRecordPreview';
import { useAuth } from '../features/auth/AuthContext';
import { exportToCSV } from '../lib/csv';
import { contributionsForGroup } from '../lib/contributionAnalytics';
import { formatCedi } from '../lib/currency';
import { financeDayBornByDate, financeDayBornTotal, financeGivingByDate, financeGivingTotal, financeRecordTypeLabel, formatCents, sumCents, sundayReceiptCategory } from '../lib/financeCalculations';
import { fetchFinanceRecords } from '../lib/queries/finance';
import type { FinanceRecord } from '../types/finance';
import { canDelete, canEdit, restrictedGroup } from '../lib/permissions';
import {
  contributorName,
  createContribution,
  deleteContribution,
  fetchContributions,
  fetchContributionSummary,
  isCollectiveContribution,
  summarizeContributions,
  updateContribution,
} from '../lib/queries/contributions';
import {
  CONTRIBUTION_CATEGORIES,
  contributionCategoryLabel,
  type Contribution,
  type ContributionCategory,
  type ContributionFormData,
  type ContributionSummary,
} from '../types/contributions';

const ContributionDashboard = lazy(() => import('../components/ContributionDashboard'));

const emptySummary: ContributionSummary = {
  totalRevenue: 0,
  monthRevenue: 0,
  yearRevenue: 0,
  totalTransactions: 0,
  categoryTotals: Object.fromEntries(CONTRIBUTION_CATEGORIES.map((c) => [c, 0])) as ContributionSummary['categoryTotals'],
};

const fieldClass = 'rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';

const errorMessage = (err: any): string =>
  err?.message || (typeof err === 'object' ? JSON.stringify(err) : String(err));

function displayDate(value: string): string {
  const d = parseISO(value);
  return isValid(d) ? format(d, 'dd MMM yyyy') : value;
}

export default function ContributionsPage() {
  const { role, user, profile, userGroup } = useAuth();
  const restricted = restrictedGroup(role, userGroup);
  const { showToast } = useToast();
  const [rows, setRows] = useState<Contribution[]>([]);
  const [financeRecords, setFinanceRecords] = useState<FinanceRecord[]>([]);
  const [financePreview, setFinancePreview] = useState<FinanceRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [summary, setSummary] = useState<ContributionSummary>(emptySummary);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<ContributionCategory | 'ALL' | 'DAY_BORN' | 'SUNDAY_CASH'>('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [historyMember, setHistoryMember] = useState<{ id: string; name: string } | null>(null);
  const [dashboardOpen, setDashboardOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Contribution | null>(null);
  const [collectiveModal, setCollectiveModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<Contribution | null>(null);
  const [toDelete, setToDelete] = useState<Contribution | null>(null);
  const [deleting, setDeleting] = useState(false);
  const loadId = useRef(0);

  const mayEdit = canEdit(role);
  const mayDelete = canDelete(role);

  const load = useCallback(async () => {
    const requestId = ++loadId.current;
    setLoading(true);
    setLoadError('');
    try {
      const [list, overall, finance] = await Promise.all([
        (category === 'DAY_BORN' || category === 'SUNDAY_CASH') && !historyMember ? Promise.resolve([]) : fetchContributions(historyMember ? { memberId: historyMember.id } : { search, category: category === 'DAY_BORN' || category === 'SUNDAY_CASH' ? 'ALL' : category, startDate, endDate }),
        historyMember ? Promise.resolve(null) : restricted
          ? fetchContributions().then((all) => summarizeContributions(contributionsForGroup(all, restricted)))
          : fetchContributionSummary(),
        historyMember || restricted ? Promise.resolve([]) : fetchFinanceRecords(),
      ]);
      sumCents([...finance.map(financeGivingTotal), Math.round((overall?.totalRevenue ?? 0) * 100)]);
      if (requestId === loadId.current) {
        setRows(contributionsForGroup(list, restricted));
        setFinanceRecords(finance);
        if (overall) setSummary(overall);
      }
    } catch (err) {
      if (requestId === loadId.current) {
        console.error('Failed to load contributions', err);
        setRows([]);
        setFinanceRecords([]);
        setSummary(emptySummary);
        const message = errorMessage(err);
        setLoadError(message);
        showToast(`Could not load contributions: ${message}`, 'error');
      }
    } finally {
      if (requestId === loadId.current) setLoading(false);
    }
  }, [search, category, startDate, endDate, historyMember, showToast, restricted]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => {
      window.clearTimeout(timer);
      loadId.current += 1;
    };
  }, [load]);



  const handleSave = async (data: ContributionFormData) => {
    setSaving(true);
    try {
      const who = [user?.id ?? null, user?.email ?? null, profile?.full_name ?? null] as const;
      let savedReceipt: Contribution | null = null;
      if (editing) {
        await updateContribution(editing.id, data, ...who);
        savedReceipt = {
          ...editing,
          ...data,
          guest_name: data.contributor_name ?? data.guest_name,
          members: data.member_id === editing.member_id ? editing.members : null,
        };
      } else {
        savedReceipt = await createContribution(data, ...who);
      }
      showToast(editing ? 'Contribution updated.' : 'Contribution recorded.', 'success');
      setModalOpen(false);
      setEditing(null);
      setReceipt(savedReceipt);
      await load();
    } catch (err) {
      console.error('Failed to save contribution', err);
      showToast(`Could not save contribution: ${errorMessage(err)}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await deleteContribution(toDelete.id, user?.id ?? null, user?.email ?? null, profile?.full_name ?? null);
      showToast('Contribution deleted.', 'success');
      setToDelete(null);
      await load();
    } catch (err) {
      console.error('Failed to delete contribution', err);
      showToast(`Could not delete contribution: ${errorMessage(err)}`, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleExport = () => {
    exportToCSV(
      [...rows.map((r) => ({
        Date: r.payment_date,
        Contributor: contributorName(r),
        Category: contributionCategoryLabel(r.category),
        Amount: r.amount.toFixed(2),
        Method: r.payment_method,
        Reference: r.reference_number ?? '',
        Notes: r.notes ?? '',
        RecordedBy: r.profiles?.full_name ?? '',
      })), ...visibleFinance.flatMap((record) => financePartsInRange(record).filter((part) => part.cents !== 0).map((part) => ({
        Date: part.date, Contributor: record.title, Category: financeRecordTypeLabel(record.record_type),
        Amount: (part.cents / 100).toFixed(2), Method: '', Reference: '', Notes: record.payload.notes, RecordedBy: '',
      })))],
      { filename: 'contributions' },
    );
  };

  const today = new Date().toISOString().slice(0, 10);
  const financeAmounts = financeRecords.map((record) => ({ record, cents: financeGivingTotal(record), dates: financeGivingByDate(record) }));
  const addSummary = (amount: number, values: number[]) => formatCents(sumCents([Math.round(amount * 100), ...values]));
  const cards = [
    ['Total recorded income', addSummary(summary.totalRevenue, financeAmounts.map((item) => item.cents))],
    ['This Month', addSummary(summary.monthRevenue, financeAmounts.flatMap((item) => item.dates.filter((part) => part.date.startsWith(today.slice(0, 7))).map((part) => part.cents)))],
    ['This Year', addSummary(summary.yearRevenue, financeAmounts.flatMap((item) => item.dates.filter((part) => part.date.startsWith(today.slice(0, 4))).map((part) => part.cents)))],
    ['Records', String(summary.totalTransactions + financeRecords.length)],
  ];
  const categoryForFinance = (record: FinanceRecord): ContributionCategory | 'DAY_BORN' | 'SUNDAY_CASH' => {
    switch (record.record_type) {
      case 'sunday_cash': return 'SUNDAY_CASH';
      case 'welfare': return 'Welfare Dues';
      case 'harvest': return 'Harvest Seed';
      case 'day_born': return 'DAY_BORN';
      case 'tithe': return 'Tithe';
    }
  };
  const financePartsInRange = (record: FinanceRecord) => {
    let parts = category === 'DAY_BORN' ? financeDayBornByDate(record) : financeGivingByDate(record);
    if (record.record_type === 'sunday_cash' && record.payload.sheet && category !== 'ALL' && category !== 'SUNDAY_CASH' && category !== 'DAY_BORN') {
      parts = [{ date: record.event_date, cents: sumCents(record.payload.sheet.receipts
        .filter((receipt) => sundayReceiptCategory(receipt.label) === category)
        .flatMap((receipt) => [receipt.firstCents, receipt.secondCents])) }];
    }
    return parts.filter((part) => (!startDate || part.date >= startDate) && (!endDate || part.date <= endDate));
  };
  const filteredFinanceAmount = (record: FinanceRecord) => sumCents(financePartsInRange(record).map((part) => part.cents));
  const visibleFinance = financeRecords.filter((record) => {
    if (historyMember || (category !== 'ALL' && categoryForFinance(record) !== category
      && !(category === 'DAY_BORN' && record.record_type === 'harvest' && record.payload.sheet)
      && !(record.record_type === 'sunday_cash' && record.payload.sheet && category !== 'DAY_BORN' && category !== 'SUNDAY_CASH'
        && record.payload.sheet.receipts.some((receipt) => sundayReceiptCategory(receipt.label) === category && (receipt.firstCents || receipt.secondCents))))) return false;
    if ((startDate || endDate) && financePartsInRange(record).length === 0) return false;
    return !search.trim() || JSON.stringify(record.payload).toLowerCase().includes(search.trim().toLowerCase())
      || record.title.toLowerCase().includes(search.trim().toLowerCase());
  });

  const showHistory = (member: { id: string; name: string } | null) => {
    loadId.current += 1;
    setLoading(true);
    setHistoryMember(member);
  };

  const showMemberHistory = (row: Contribution) => {
    if (row.member_id) showHistory({ id: row.member_id, name: contributorName(row) });
  };

  const sections = historyMember
    ? [{ title: 'Contribution history', rows }]
    : [
      { title: 'Individual contributions', rows: rows.filter((row) => !isCollectiveContribution(row)) },
      ...(!restricted ? [{ title: 'Collective Sunday offerings and welfare', rows: rows.filter(isCollectiveContribution) }] : []),
    ];

  if (dashboardOpen) return <Suspense fallback={<p className="py-12 text-center text-sm text-slate-500">Loading contribution dashboard...</p>}><ContributionDashboard restrictedGroup={restricted} onClose={() => setDashboardOpen(false)} /></Suspense>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{historyMember ? `${historyMember.name}'s Contributions` : 'Dues, Tithes & Contributions'}</h1>
          <p className="text-sm text-slate-500">{historyMember ? 'All recorded contributions for this member.' : 'Record and track congregation giving.'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {historyMember && <Button variant="outline" icon={<ArrowLeft aria-hidden="true" size={16} />} onClick={() => showHistory(null)}>Back to contributions</Button>}
          {!historyMember && <Button variant="outline" icon={<BarChart3 aria-hidden="true" size={16} />} onClick={() => setDashboardOpen(true)}>Contributions dashboard</Button>}
          <Button variant="outline" icon={<Download aria-hidden="true" size={16} />} onClick={handleExport} disabled={loading || (rows.length === 0 && visibleFinance.length === 0)}>Export CSV</Button>
          {mayEdit && (
            <Button icon={<Plus aria-hidden="true" size={16} />} onClick={() => { setEditing(null); setCollectiveModal(false); setModalOpen(true); }}>Record Contribution</Button>
          )}
        </div>
      </div>

      {historyMember ? (
        !loading && <p className="text-sm font-medium text-slate-700">{rows.length} contributions · Total: {formatCedi(rows.reduce((total, row) => total + row.amount, 0))}</p>
      ) : <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
            <p className="mt-2 text-2xl font-bold text-primaryDark">{loadError ? 'Unavailable' : value}</p>
          </div>
        ))}
      </div>
      {loadError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-danger">Could not load complete contribution totals: {loadError}</p>}
      <p className="text-xs text-slate-500">Totals include Sunday receipts and separately entered contributions, which can count the same money twice. Welfare credits count as giving; debits do not.</p>
      <p className="text-xs text-slate-500">Date filters use the dates of welfare transactions and harvest contributions. Undated harvest appeals, revival and thanksgiving use the record date.</p>

      <div className="flex flex-wrap gap-2">
        {CONTRIBUTION_CATEGORIES.map((c) => (
          <Badge key={c} variant="primary">{contributionCategoryLabel(c)}: {addSummary(summary.categoryTotals[c], financeAmounts.flatMap((item) => {
            if (item.record.record_type === 'sunday_cash' && item.record.payload.sheet) {
              return item.record.payload.sheet.receipts.filter((receipt) => sundayReceiptCategory(receipt.label) === c)
                .flatMap((receipt) => [receipt.firstCents, receipt.secondCents]);
            }
            return categoryForFinance(item.record) === c ? [item.cents] : [];
          }))}</Badge>
        ))}
        <Badge variant="primary">Day-born: {formatCents(sumCents(financeRecords.map(financeDayBornTotal)))}</Badge>
        <Badge variant="primary">Sunday cash income: {formatCents(sumCents(financeAmounts.filter((item) => item.record.record_type === 'sunday_cash').map((item) => item.cents)))}</Badge>
      </div>

      <div className="flex flex-wrap gap-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <input className={`${fieldClass} min-w-[14rem] flex-1`} placeholder="Search contributor or reference" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className={fieldClass} value={category} onChange={(e) => setCategory(e.target.value as ContributionCategory | 'ALL' | 'DAY_BORN' | 'SUNDAY_CASH')}>
          <option value="ALL">All categories</option>
          {CONTRIBUTION_CATEGORIES.map((c) => <option key={c} value={c}>{contributionCategoryLabel(c)}</option>)}
          <option value="DAY_BORN">Day-born</option>
          <option value="SUNDAY_CASH">Sunday cash income</option>
        </select>
        <input className={fieldClass} type="date" aria-label="Start date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        <input className={fieldClass} type="date" aria-label="End date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
      </div>
      {!loading && !loadError && <p className="text-sm font-semibold">Filtered total: {formatCents(sumCents([
        ...rows.map((row) => Math.round(row.amount * 100)),
        ...visibleFinance.map(filteredFinanceAmount),
      ]))}</p>}
      </>}

      {sections.map((section) => <section key={section.title} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-slate-900">{section.title}</h2>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-stone-200 bg-white shadow-sm">
        {loading ? (
          <div className="px-6 py-16 text-center text-sm text-slate-500">Loading contributions...</div>
        ) : section.rows.length === 0 ? (
          <EmptyState title="No contributions found" description="Recorded contributions will appear here." />
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-accent text-left text-xs uppercase tracking-wide text-slate-600">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Contributor</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Method</th>
                <th className="px-4 py-3">Ref #</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {section.rows.map((r) => (
                <tr key={r.id} className="hover:bg-primary/5">
                  <td className="whitespace-nowrap px-4 py-2.5">{displayDate(r.payment_date)}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">
                    {r.member_id && !historyMember ? (
                      <button type="button" className="text-primary underline-offset-2 hover:underline focus-visible:underline" onClick={() => showMemberHistory(r)} aria-label={`View contributions for ${contributorName(r)}`}>{contributorName(r)}</button>
                    ) : contributorName(r)}
                  </td>
                  <td className="px-4 py-2.5"><Badge variant="primary">{contributionCategoryLabel(r.category)}</Badge></td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold">{formatCedi(r.amount)}</td>
                  <td className="px-4 py-2.5">{r.payment_method}</td>
                  <td className="px-4 py-2.5 text-slate-500">{r.reference_number ?? '-'}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" aria-label="Receipt" onClick={() => setReceipt(r)}><Receipt aria-hidden="true" size={15} /></Button>
                      {mayEdit && (
                        <Button size="sm" variant="ghost" aria-label="Edit" onClick={() => { setEditing(r); setCollectiveModal(isCollectiveContribution(r)); setModalOpen(true); }}><Pencil aria-hidden="true" size={15} /></Button>
                      )}
                      {mayDelete && (
                        <Button size="sm" variant="ghost" aria-label="Delete" onClick={() => setToDelete(r)}><Trash2 aria-hidden="true" size={15} className="text-danger" /></Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      </section>)}

      {!historyMember && !restricted && <section className="space-y-3">
        <h2 className="text-lg font-semibold">Finance records</h2>
        <div className="overflow-x-auto rounded-2xl border border-stone-200 bg-white shadow-sm">
          {loading ? <p className="p-4 text-sm">Loading finance records...</p> : visibleFinance.length === 0 ? <p className="p-4 text-sm text-slate-500">No matching finance records.</p> :
            <table className="min-w-full text-sm"><thead className="bg-accent text-left"><tr><th className="p-3">Date</th><th className="p-3">Type</th><th className="p-3">Title</th><th className="p-3 text-right">Contribution amount</th><th className="p-3">Details</th></tr></thead>
              <tbody>{visibleFinance.map((record) => <tr key={record.id} className="border-t border-stone-100">
                <td className="p-3">{displayDate(record.event_date)}</td><td className="p-3">{financeRecordTypeLabel(record.record_type)}</td><td className="p-3">{record.title}</td>
                <td className="p-3 text-right">{formatCents(filteredFinanceAmount(record))}</td><td className="p-3"><Button size="sm" variant="outline" onClick={() => setFinancePreview(record)}>View</Button></td>
              </tr>)}</tbody></table>}
        </div>
      </section>}
      <FinanceRecordPreview record={financePreview} onClose={() => setFinancePreview(null)} />
      <ContributionModal
        isOpen={modalOpen}
        onClose={() => { setModalOpen(false); setEditing(null); }}
        onSave={handleSave}
        contribution={editing}
        saving={saving}
        collective={collectiveModal}
      />
      <ReceiptModal contribution={receipt} onClose={() => setReceipt(null)} />
      <ConfirmDialog
        isOpen={toDelete !== null}
        onClose={() => setToDelete(null)}
        onConfirm={handleDelete}
        title="Delete contribution"
        message="This permanently removes the contribution record. Continue?"
        confirmLabel="Delete"
        loading={deleting}
      />
    </div>
  );
}
