import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Download } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import Button from './ui/Button';
import { analyzeContributions, contributionsForGroup } from '../lib/contributionAnalytics';
import { exportToCSV } from '../lib/csv';
import { formatCedi } from '../lib/currency';
import { sumCents } from '../lib/financeCalculations';
import { fetchContributions } from '../lib/queries/contributions';
import { fetchFinanceRecords } from '../lib/queries/finance';
import { CONTRIBUTION_CATEGORIES, PAYMENT_METHODS, contributionCategoryLabel } from '../types/contributions';

interface ContributionDashboardProps {
  onClose: () => void;
  restrictedGroup: string | null;
}

export default function ContributionDashboard({ onClose, restrictedGroup }: ContributionDashboardProps) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [yearInput, setYearInput] = useState(String(year));
  const [report, setReport] = useState<ReturnType<typeof analyzeContributions> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setReport(null);
    setError('');
    void Promise.all([
      fetchContributions({ startDate: `${year}-01-01`, endDate: `${year}-12-31` }),
      restrictedGroup ? Promise.resolve([]) : fetchFinanceRecords(),
    ])
      .then(([data, finance]) => {
        if (!active) return;
        const analysis = analyzeContributions(contributionsForGroup(data, restrictedGroup), year, finance);
        setReport(analysis);
      })
      .catch((err: unknown) => {
        if (active) {
          console.error('Failed to load contribution dashboard', err);
          setError(err instanceof Error ? err.message : 'Unable to load contributions.');
        }
      });
    return () => { active = false; };
  }, [year, restrictedGroup]);

  const changeYear = (event: FormEvent) => {
    event.preventDefault();
    const nextYear = Number(yearInput);
    if (Number.isInteger(nextYear) && nextYear >= 1900 && nextYear <= 9999 && nextYear !== year) {
      setReport(null);
      setError('');
      setYear(nextYear);
    }
  };

  const total = report ? sumCents(report.months.map((month) => Math.round(month.total * 100))) / 100 : 0;
  const cards = report ? [
    ['Total recorded income', total],
    ['Sunday cash / legacy offerings', report.categories['Sunday Offering']],
    ['Welfare', report.categories['Welfare Dues']],
    ['Tithe', report.categories.Tithe],
  ] as const : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Contributions Dashboard</h1>
          <p className="text-sm text-slate-500">Monthly and yearly analysis of recorded contributions{restrictedGroup ? ` for ${restrictedGroup}` : ''}.</p>
        </div>
        <Button variant="outline" icon={<ArrowLeft aria-hidden="true" size={16} />} onClick={onClose}>Back to contributions</Button>
      </div>
      <form onSubmit={changeYear} className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium text-slate-700">Year
          <input type="number" min="1900" max="9999" step="1" required value={yearInput} onChange={(event) => setYearInput(event.target.value)} className="ml-2 w-28 rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm" />
        </label>
        <Button type="submit" variant="outline">View year</Button>
        {report && <Button type="button" variant="outline" icon={<Download aria-hidden="true" size={16} />} onClick={() => exportToCSV(report.months.map((month) => ({
          Year: year, Month: month.name, 'Sunday cash / legacy offerings': month.offering.toFixed(2), Welfare: month.welfare.toFixed(2),
          Tithe: month.tithe.toFixed(2), 'Other Categories': month.other.toFixed(2), Total: month.total.toFixed(2), Transactions: month.count,
        })), { filename: `monthly-contributions-${year}` })}>Export monthly CSV</Button>}
      </form>

      {error ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-danger">Could not load dashboard: {error}</p> : !report ? (
        <p className="py-12 text-center text-sm text-slate-500">Loading contribution dashboard...</p>
      ) : <>
        <p className="text-sm text-slate-500">Showing {year}. Totals include Sunday cash income and individual finance entries, so the same money may be counted twice. Welfare payments without a recorded method are excluded from payment-method totals.</p>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {cards.map(([label, amount]) => <div key={label} className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
            <p className="mt-2 text-2xl font-bold text-primaryDark">{formatCedi(amount)}</p>
          </div>)}
        </div>
        <p className="text-sm text-slate-600">{report.count} transactions · Average per calendar month: {formatCedi(total / 12)}</p>
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="font-semibold text-slate-900">Monthly trends</h2>
          <p className="mt-1 text-xs text-slate-500">Sunday cash income, welfare and tithe by entry month. Other categories are included in the table total.</p>
          {report.count === 0 ? <p className="py-12 text-center text-sm text-slate-500">No contributions recorded for {year}.</p> : <div className="mt-4 h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={report.months} margin={{ top: 8, right: 8, bottom: 8, left: 0 }}>
                <CartesianGrid stroke="#e7e5e4" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(value) => formatCedi(Number(value))} />
                <Legend />
                <Bar dataKey="offering" name="Sunday cash / legacy offerings" fill="#1d4ed8" />
                <Bar dataKey="welfare" name="Welfare" fill="#059669" />
                <Bar dataKey="tithe" name="Tithe" fill="#d97706" />
              </BarChart>
            </ResponsiveContainer>
          </div>}
        </section>
        <section className="overflow-x-auto rounded-2xl border border-stone-200 bg-white shadow-sm">
          <h2 className="px-5 py-4 font-semibold text-slate-900">Monthly totals — {year}</h2>
          <table className="min-w-full text-sm">
            <thead className="bg-accent text-left text-xs uppercase text-slate-600"><tr>
              <th className="px-4 py-3">Month</th><th className="px-4 py-3 text-right">Sunday cash / legacy offerings</th><th className="px-4 py-3 text-right">Welfare</th><th className="px-4 py-3 text-right">Tithe</th><th className="px-4 py-3 text-right">Other categories</th><th className="px-4 py-3 text-right">Total</th><th className="px-4 py-3 text-right">Transactions</th>
            </tr></thead>
            <tbody className="divide-y divide-stone-100">{report.months.map((month) => <tr key={month.name}>
              <th scope="row" className="px-4 py-2 text-left font-medium">{month.name}</th>
              {[month.offering, month.welfare, month.tithe, month.other, month.total].map((value, index) => <td key={index} className="whitespace-nowrap px-4 py-2 text-right">{formatCedi(value)}</td>)}
              <td className="px-4 py-2 text-right">{month.count}</td>
            </tr>)}</tbody>
          </table>
        </section>
        <div className="grid gap-4 md:grid-cols-2">
          <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <h2 className="font-semibold text-slate-900">Categories — {year}</h2>
            <dl className="mt-3 divide-y divide-stone-100">{CONTRIBUTION_CATEGORIES.map((category) => <div key={category} className="flex justify-between gap-3 py-2 text-sm"><dt>{contributionCategoryLabel(category)}</dt><dd className="font-medium">{formatCedi(report.categories[category])}</dd></div>)}</dl>
            <div className="flex justify-between gap-3 py-2 text-sm"><span>Day-born</span><span className="font-medium">{formatCedi(report.dayBorn)}</span></div>
          </section>
          <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <h2 className="font-semibold text-slate-900">Payment methods — {year}</h2>
            <dl className="mt-3 divide-y divide-stone-100">{PAYMENT_METHODS.map((method) => <div key={method} className="flex justify-between gap-3 py-2 text-sm"><dt>{method}</dt><dd className="font-medium">{formatCedi(report.methods[method])}</dd></div>)}</dl>
          </section>
        </div>
      </>}
    </div>
  );
}
