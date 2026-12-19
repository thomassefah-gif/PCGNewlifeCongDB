import { useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ZodError } from 'zod';
import Button from '../ui/Button';
import { calculateDenominationTotal, formatCents, parseAmountToCents } from '../../lib/financeCalculations';
import { createSheetFinanceRecord, financeSheetReport, validateFinanceSheet } from '../../lib/financeSheets';
import { DAY_BORN_DAYS, type DenominationCount, type FinanceRecord, type FinanceSheet, type NewFinanceRecord, type SheetFinanceRecordType } from '../../types/finance';

type DenominationDraft = { label: string; valueCents: number; count: string };
type SundayDraft = {
  receipts: { label: string; first: string; second: string }[];
  payments: { label: string; amount: string }[];
  denominations: DenominationDraft[];
  cheque: string; mobileMoney: string; bank: string; otherCurrency: string; otherCurrencyDescription: string;
  harvestReturns: { title: string; receipts: { label: string; amount: string }[]; expenses: string }[];
};
type WelfareDraft = {
  openingBalance: string;
  transactions: { date: string; remarks: string; credit: string; debit: string }[];
  denominations: DenominationDraft[];
};
type HarvestDraft = {
  dates: string[];
  days: { day: typeof DAY_BORN_DAYS[number]; amounts: string[]; appeal: string }[];
  revival: string; thanksgiving: string; denominations: DenominationDraft[]; mobileMoney: string; countDate: string;
};

interface Props {
  type: SheetFinanceRecordType;
  initialRecord?: FinanceRecord | null;
  saving: boolean;
  onCancel: () => void;
  onSave: (record: NewFinanceRecord) => Promise<void>;
}

const field = 'mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';
const label = 'block text-sm font-medium text-slate-700';
const section = 'space-y-3 rounded-2xl border border-stone-200 p-4';
const money = (value: number) => value === 0 ? '' : (value / 100).toFixed(2);
const today = () => new Date().toISOString().slice(0, 10);
const denominations = (): DenominationDraft[] => [
  ...[200, 100, 50, 20, 10, 5, 2, 1].map((value) => ({ label: `GH₵ ${value} note`, valueCents: value * 100, count: '' })),
  ...[200, 100, 50, 20, 10].map((value) => ({ label: `GH₵ ${(value / 100).toFixed(2)} coin`, valueCents: value, count: '' })),
];
const draftDenominations = (rows: DenominationCount[]) => rows.map((row) => ({ ...row, count: row.count ? String(row.count) : '' }));
const errorText = (error: unknown) => error instanceof ZodError
  ? error.issues.map((issue) => `${issue.path.join('.') || 'Entry'}: ${issue.message}`).join(' ')
  : error instanceof Error ? error.message : 'Check the entry and try again.';

function amount(value: string, name: string, signed = false): number {
  if (!value.trim()) return 0;
  const negative = signed && value.trim().startsWith('-');
  const result = parseAmountToCents(negative ? value.trim().slice(1) : value);
  if (result === null) throw new Error(`${name} must be a valid amount with at most two decimal places.`);
  return negative ? -result : result;
}

function counts(rows: DenominationDraft[]): DenominationCount[] {
  return rows.map((row) => {
    if (row.count && !/^\d+$/.test(row.count)) throw new Error(`${row.label} count must be a whole number.`);
    const count = Number(row.count || '0');
    if (!Number.isSafeInteger(count)) throw new Error(`${row.label} count is too large.`);
    return { label: row.label, valueCents: row.valueCents, count };
  });
}

function CountFields({ rows, onChange }: { rows: DenominationDraft[]; onChange: (rows: DenominationDraft[]) => void }) {
  let total = '';
  try { total = formatCents(calculateDenominationTotal(counts(rows))); }
  catch (error) { total = error instanceof Error ? error.message : 'Invalid cash count'; }
  return <section className={section}>
    <h3 className="font-semibold">Notes and coins</h3>
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((row, i) => <label key={row.label} className={label}>{row.label} count
        <input className={field} type="number" min="0" step="1" value={row.count}
          onChange={(event) => onChange(rows.map((item, index) => index === i ? { ...item, count: event.target.value } : item))} />
      </label>)}
    </div>
    <p className="text-sm font-semibold">Cash counted: {total}</p>
  </section>;
}

function MoneyInput({ value, onChange, name, signed = false }: { value: string; onChange: (value: string) => void; name: string; signed?: boolean }) {
  return <input aria-label={name} className={field} type="number" min={signed ? undefined : '0'} step="0.01"
    placeholder="0.00" value={value} onChange={(event) => onChange(event.target.value)} />;
}

export default function SheetFinanceForm({ type, initialRecord, saving, onCancel, onSave }: Props) {
  const previous = initialRecord?.record_type === 'sunday_cash' || initialRecord?.record_type === 'welfare' || initialRecord?.record_type === 'harvest'
    ? initialRecord.payload.sheet : undefined;
  const [eventDate, setEventDate] = useState(initialRecord?.event_date ?? today());
  const [title, setTitle] = useState(initialRecord?.title ?? '');
  const [notes, setNotes] = useState(initialRecord?.payload.notes ?? '');
  const [error, setError] = useState('');
  const [sunday, setSunday] = useState<SundayDraft>(() => previous?.kind === 'sunday_cash' ? {
    receipts: previous.receipts.map((row) => ({ label: row.label, first: money(row.firstCents), second: money(row.secondCents) })),
    payments: previous.payments.map((row) => ({ label: row.label, amount: money(row.amountCents) })),
    denominations: draftDenominations(previous.denominations),
    cheque: money(previous.chequeCents), mobileMoney: money(previous.mobileMoneyCents), bank: money(previous.bankCents),
    otherCurrency: money(previous.otherCurrencyCents), otherCurrencyDescription: previous.otherCurrencyDescription,
    harvestReturns: previous.harvestReturns.map((harvest) => ({ title: harvest.title, expenses: money(harvest.expensesCents ?? 0), receipts: harvest.receipts.map((row) => ({ label: row.label, amount: money(row.amountCents) })) })),
  } : {
    receipts: ['Tithe', 'Offertory', 'VTO', 'Welfare', "Children's Service", 'JY'].map((name) => ({ label: name, first: '', second: '' })),
    payments: [], denominations: denominations(), cheque: '', mobileMoney: '', bank: '', otherCurrency: '', otherCurrencyDescription: '', harvestReturns: [],
  });
  const [welfare, setWelfare] = useState<WelfareDraft>(() => previous?.kind === 'welfare' ? {
    openingBalance: money(previous.openingBalanceCents),
    transactions: previous.transactions.map((row) => ({ date: row.date, remarks: row.remarks, credit: money(row.creditCents), debit: money(row.debitCents) })),
    denominations: draftDenominations(previous.denominations),
  } : { openingBalance: '', transactions: [{ date: initialRecord?.event_date ?? today(), remarks: '', credit: '', debit: '' }], denominations: denominations() });
  const [harvest, setHarvest] = useState<HarvestDraft>(() => previous?.kind === 'harvest' ? {
    dates: previous.dates, days: previous.days.map((row) => ({ day: row.day, amounts: row.amountsCents.map(money), appeal: money(row.appealCents) })),
    revival: money(previous.revivalCents), thanksgiving: money(previous.thanksgivingCents),
    denominations: draftDenominations(previous.denominations), mobileMoney: money(previous.mobileMoneyCents), countDate: previous.countDate,
  } : {
    dates: [initialRecord?.event_date ?? today()],
    days: (['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const).map((day) => ({ day, amounts: [''], appeal: '' })),
    revival: '', thanksgiving: '', denominations: denominations(), mobileMoney: '', countDate: '',
  });

  const makeSheet = (): FinanceSheet => {
    if (type === 'sunday_cash') return {
      kind: 'sunday_cash',
      receipts: sunday.receipts.map((row) => ({ label: row.label.trim(), firstCents: amount(row.first, row.label), secondCents: amount(row.second, row.label) })),
      payments: sunday.payments.map((row) => ({ label: row.label.trim(), amountCents: amount(row.amount, row.label) })),
      denominations: counts(sunday.denominations), chequeCents: amount(sunday.cheque, 'Cheque'),
      mobileMoneyCents: amount(sunday.mobileMoney, 'Mobile money'), bankCents: amount(sunday.bank, 'Bank'),
      otherCurrencyCents: amount(sunday.otherCurrency, 'Other currency'), otherCurrencyDescription: sunday.otherCurrencyDescription.trim(),
      harvestReturns: sunday.harvestReturns.map((item) => ({
        title: item.title.trim(), expensesCents: amount(item.expenses, 'Harvest returns expenses'), receipts: item.receipts.map((row) => ({ label: row.label.trim(), amountCents: amount(row.amount, row.label) })),
      })),
    };
    if (type === 'welfare') return {
      kind: 'welfare', openingBalanceCents: amount(welfare.openingBalance, 'Opening balance', true),
      transactions: welfare.transactions.map((row) => ({ date: row.date, remarks: row.remarks.trim(),
        creditCents: amount(row.credit, 'Credit'), debitCents: amount(row.debit, 'Debit') })),
      denominations: counts(welfare.denominations),
    };
    return {
      kind: 'harvest', dates: harvest.dates, days: harvest.days.map((row) => ({
        day: row.day, amountsCents: row.amounts.map((value) => amount(value, `${row.day} contribution`)), appealCents: amount(row.appeal, `${row.day} appeal`),
      })), revivalCents: amount(harvest.revival, 'Revival proceeds'), thanksgivingCents: amount(harvest.thanksgiving, 'Thanksgiving offering'),
      denominations: counts(harvest.denominations), mobileMoneyCents: amount(harvest.mobileMoney, 'Mobile money'), countDate: harvest.countDate,
    };
  };
  let preview: ReturnType<typeof financeSheetReport> | null = null;
  let previewError = '';
  try { preview = financeSheetReport(validateFinanceSheet(makeSheet())); }
  catch (calculationError) { previewError = errorText(calculationError); }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    try {
      if (!title.trim() || !eventDate) throw new Error('Enter a title and date.');
      await onSave(createSheetFinanceRecord(makeSheet(), eventDate, title.trim(), notes.trim()));
    } catch (validationError) {
      setError(errorText(validationError));
    }
  };

  return <form className="space-y-5" onSubmit={(event) => void submit(event)}>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className={label}>Date<input className={field} type="date" required value={eventDate} onChange={(event) => setEventDate(event.target.value)} /></label>
      <label className={label}>Title<input className={field} required value={title} onChange={(event) => setTitle(event.target.value)} /></label>
    </div>

    {type === 'sunday_cash' && <>
      <section className={section}>
        <div className="flex items-center justify-between"><h3 className="font-semibold">Service receipts</h3>
          <Button type="button" size="sm" variant="outline" icon={<Plus size={14} />} onClick={() => setSunday({ ...sunday, receipts: [...sunday.receipts, { label: '', first: '', second: '' }] })}>Add receipt</Button></div>
        <p className="text-xs text-slate-500">Enter each amount in its service. All receipts are included in the 48/52 split.</p>
        {sunday.receipts.map((row, i) => <div key={i} className="grid grid-cols-[minmax(0,1fr)_6rem_6rem_auto] items-end gap-2">
          <label className={label}>Receipt<input className={field} value={row.label} onChange={(event) => setSunday({ ...sunday, receipts: sunday.receipts.map((item, j) => i === j ? { ...item, label: event.target.value } : item) })} /></label>
          <label className={label}>1st<MoneyInput name={`${row.label} first service`} value={row.first} onChange={(value) => setSunday({ ...sunday, receipts: sunday.receipts.map((item, j) => i === j ? { ...item, first: value } : item) })} /></label>
          <label className={label}>2nd<MoneyInput name={`${row.label} second service`} value={row.second} onChange={(value) => setSunday({ ...sunday, receipts: sunday.receipts.map((item, j) => i === j ? { ...item, second: value } : item) })} /></label>
          <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${row.label}`} onClick={() => setSunday({ ...sunday, receipts: sunday.receipts.filter((_, j) => i !== j) })}><Trash2 size={15} /></Button>
        </div>)}
      </section>
      <section className={section}>
        <div className="flex items-center justify-between"><h3 className="font-semibold">Cash out / payments</h3>
          <Button type="button" size="sm" variant="outline" icon={<Plus size={14} />} onClick={() => setSunday({ ...sunday, payments: [...sunday.payments, { label: '', amount: '' }] })}>Add payment</Button></div>
        {sunday.payments.map((row, i) => <div key={i} className="grid grid-cols-[minmax(0,1fr)_8rem_auto] items-end gap-2">
          <label className={label}>Description<input className={field} value={row.label} onChange={(event) => setSunday({ ...sunday, payments: sunday.payments.map((item, j) => i === j ? { ...item, label: event.target.value } : item) })} /></label>
          <label className={label}>GHS<MoneyInput name={`Payment ${i + 1}`} value={row.amount} onChange={(value) => setSunday({ ...sunday, payments: sunday.payments.map((item, j) => i === j ? { ...item, amount: value } : item) })} /></label>
          <Button type="button" size="sm" variant="ghost" aria-label={`Remove payment ${i + 1}`} onClick={() => setSunday({ ...sunday, payments: sunday.payments.filter((_, j) => i !== j) })}><Trash2 size={15} /></Button>
        </div>)}
      </section>
      <CountFields rows={sunday.denominations} onChange={(rows) => setSunday({ ...sunday, denominations: rows })} />
      <section className={section}>
        <h3 className="font-semibold">Other amounts counted</h3>
        <p className="text-xs text-slate-500">For foreign currency, enter its GHS equivalent and describe the exchange rate.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {([['cheque', 'Cheque'], ['mobileMoney', 'Mobile money'], ['bank', 'Bank'], ['otherCurrency', 'Foreign currency (GHS equivalent)']] as const).map(([key, text]) =>
            <label key={key} className={label}>{text}<MoneyInput name={text} value={sunday[key]} onChange={(value) => setSunday({ ...sunday, [key]: value })} /></label>)}
          <label className={label}>Foreign currency / exchange rate<input className={field} value={sunday.otherCurrencyDescription} onChange={(event) => setSunday({ ...sunday, otherCurrencyDescription: event.target.value })} /></label>
        </div>
      </section>
      <section className={section}>
        <div className="flex items-center justify-between"><h3 className="font-semibold">Harvest returns</h3>
          <Button type="button" size="sm" variant="outline" onClick={() => setSunday({ ...sunday, harvestReturns: [...sunday.harvestReturns, { title: '', receipts: [{ label: '', amount: '' }], expenses: '' }] })}>Add harvest</Button></div>
        <p className="text-xs text-slate-500">These are separate harvest summaries, not extra Sunday receipts. The national return is 10% of each harvest total.</p>
        {sunday.harvestReturns.map((item, i) => <div key={i} className="space-y-2 rounded-xl bg-accent p-3">
          <label className={label}>Harvest title<input className={field} value={item.title} onChange={(event) => setSunday({ ...sunday, harvestReturns: sunday.harvestReturns.map((value, j) => i === j ? { ...value, title: event.target.value } : value) })} /></label>
          {item.receipts.map((row, k) => <div key={k} className="grid grid-cols-[minmax(0,1fr)_8rem_auto] items-end gap-2">
            <label className={label}>Date / service<input className={field} value={row.label} onChange={(event) => setSunday({ ...sunday, harvestReturns: sunday.harvestReturns.map((value, j) => i === j ? { ...value, receipts: value.receipts.map((line, n) => n === k ? { ...line, label: event.target.value } : line) } : value) })} /></label>
            <label className={label}>GHS<MoneyInput name={`Harvest ${i + 1} receipt ${k + 1}`} value={row.amount} onChange={(value) => setSunday({ ...sunday, harvestReturns: sunday.harvestReturns.map((entry, j) => i === j ? { ...entry, receipts: entry.receipts.map((line, n) => n === k ? { ...line, amount: value } : line) } : entry) })} /></label>
            <Button type="button" size="sm" variant="ghost" aria-label={`Remove harvest receipt ${k + 1}`} onClick={() => setSunday({ ...sunday, harvestReturns: sunday.harvestReturns.map((value, j) => i === j ? { ...value, receipts: value.receipts.filter((_, n) => n !== k) } : value) })}><Trash2 size={15} /></Button>
          </div>)}
          <label className={label}>Harvest returns expenses<MoneyInput name={`Harvest ${i + 1} expenses`} value={item.expenses} onChange={(value) => setSunday({ ...sunday, harvestReturns: sunday.harvestReturns.map((entry, j) => i === j ? { ...entry, expenses: value } : entry) })} /></label>
          <div className="flex gap-2"><Button type="button" variant="outline" size="sm" onClick={() => setSunday({ ...sunday, harvestReturns: sunday.harvestReturns.map((value, j) => i === j ? { ...value, receipts: [...value.receipts, { label: '', amount: '' }] } : value) })}>Add receipt</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setSunday({ ...sunday, harvestReturns: sunday.harvestReturns.filter((_, j) => i !== j) })}>Remove harvest</Button></div>
        </div>)}
      </section>
    </>}

    {type === 'welfare' && <>
      <section className={section}>
        <h3 className="font-semibold">Welfare analysis</h3>
        <label className={label}>Opening balance<MoneyInput name="Opening welfare balance" signed value={welfare.openingBalance} onChange={(value) => setWelfare({ ...welfare, openingBalance: value })} /></label>
        {welfare.transactions.map((row, i) => <div key={i} className="grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)_7rem_7rem_auto] items-end">
          <label className={label}>Date<input className={field} type="date" value={row.date} onChange={(event) => setWelfare({ ...welfare, transactions: welfare.transactions.map((item, j) => i === j ? { ...item, date: event.target.value } : item) })} /></label>
          <label className={label}>Remarks<input className={field} value={row.remarks} onChange={(event) => setWelfare({ ...welfare, transactions: welfare.transactions.map((item, j) => i === j ? { ...item, remarks: event.target.value } : item) })} /></label>
          {(['credit', 'debit'] as const).map((key) => <label key={key} className={label}>{key === 'credit' ? 'Credit' : 'Debit'}<MoneyInput name={`${key} ${i + 1}`} value={row[key]} onChange={(value) => setWelfare({ ...welfare, transactions: welfare.transactions.map((item, j) => i === j ? { ...item, [key]: value } : item) })} /></label>)}
          <Button type="button" size="sm" variant="ghost" aria-label={`Remove welfare transaction ${i + 1}`} onClick={() => setWelfare({ ...welfare, transactions: welfare.transactions.filter((_, j) => i !== j) })}><Trash2 size={15} /></Button>
        </div>)}
        <Button type="button" size="sm" variant="outline" icon={<Plus size={14} />} onClick={() => setWelfare({ ...welfare, transactions: [...welfare.transactions, { date: eventDate, remarks: '', credit: '', debit: '' }] })}>Add transaction</Button>
      </section>
      <CountFields rows={welfare.denominations} onChange={(rows) => setWelfare({ ...welfare, denominations: rows })} />
    </>}

    {type === 'harvest' && <>
      <section className={section}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Day-born contributions</h3>
          <Button type="button" size="sm" variant="outline" icon={<Plus size={14} />} onClick={() => setHarvest({ ...harvest, dates: [...harvest.dates, ''], days: harvest.days.map((day) => ({ ...day, amounts: [...day.amounts, ''] })) })}>Add date</Button></div>
        <div className="overflow-x-auto"><table className="min-w-full text-sm"><thead><tr><th>Day born</th>{harvest.dates.map((date, i) => <th key={i} className="min-w-36 p-1">
          <label className="sr-only" htmlFor={`harvest-date-${i}`}>Contribution date {i + 1}</label>
          <input id={`harvest-date-${i}`} className={field} type="date" value={date} onChange={(event) => setHarvest({ ...harvest, dates: harvest.dates.map((item, j) => i === j ? event.target.value : item), countDate: harvest.countDate === date ? '' : harvest.countDate })} />
          {harvest.dates.length > 1 && <Button type="button" variant="ghost" size="sm" onClick={() => setHarvest({ ...harvest, dates: harvest.dates.filter((_, j) => i !== j), days: harvest.days.map((day) => ({ ...day, amounts: day.amounts.filter((_, j) => i !== j) })), countDate: harvest.countDate === date ? '' : harvest.countDate })}>Remove date</Button>}
        </th>)}<th className="min-w-28">Appeal / envelopes</th><th className="min-w-28">Day total</th></tr></thead><tbody>
          {harvest.days.map((day, i) => <tr key={day.day}><th className="p-1 text-left">{day.day}</th>
            {day.amounts.map((value, j) => <td key={j} className="p-1"><MoneyInput name={`${day.day} ${harvest.dates[j]}`} value={value} onChange={(next) => setHarvest({ ...harvest, days: harvest.days.map((item, k) => i === k ? { ...item, amounts: item.amounts.map((entry, n) => n === j ? next : entry) } : item) })} /></td>)}
            <td className="p-1"><MoneyInput name={`${day.day} appeal`} value={day.appeal} onChange={(value) => setHarvest({ ...harvest, days: harvest.days.map((item, j) => i === j ? { ...item, appeal: value } : item) })} /></td>
            <td className="p-1 text-right font-semibold">{preview?.details[0].rows[i]?.[harvest.dates.length + 3] ?? '—'}</td>
          </tr>)}
        </tbody></table></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>Revival proceeds<MoneyInput name="Revival proceeds" value={harvest.revival} onChange={(value) => setHarvest({ ...harvest, revival: value })} /></label>
          <label className={label}>Thanksgiving offering<MoneyInput name="Thanksgiving offering" value={harvest.thanksgiving} onChange={(value) => setHarvest({ ...harvest, thanksgiving: value })} /></label>
        </div>
      </section>
      <CountFields rows={harvest.denominations} onChange={(rows) => setHarvest({ ...harvest, denominations: rows })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Mobile money<MoneyInput name="Harvest mobile money" value={harvest.mobileMoney} onChange={(value) => setHarvest({ ...harvest, mobileMoney: value })} /></label>
        <label className={label}>Cash-count cross-check date<select className={field} value={harvest.countDate} onChange={(event) => setHarvest({ ...harvest, countDate: event.target.value })}>
          <option value="">Do not compare to a date</option>{harvest.dates.filter(Boolean).map((value, i) => <option key={`${value}-${i}`} value={value}>{value}</option>)}
        </select></label>
      </div>
    </>}
    {preview && <section className="rounded-2xl bg-primary/5 p-4"><h3 className="mb-2 font-semibold">Calculated summary</h3>
      <dl className="grid gap-2 sm:grid-cols-2">{preview.summary.map(([name, value]) => <div key={name}><dt className="text-xs text-slate-600">{name}</dt><dd className="font-semibold">{value}</dd></div>)}</dl></section>}
    {previewError && <p className="text-sm text-slate-600">Complete the entry to see calculated totals: {previewError}</p>}
    <label className={label}>Notes<textarea className={field} rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
    {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-danger">{error}</p>}
    <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={saving} onClick={onCancel}>Cancel</Button>
      <Button type="submit" loading={saving}>{initialRecord ? 'Save changes' : 'Save entry'}</Button></div>
  </form>;
}
