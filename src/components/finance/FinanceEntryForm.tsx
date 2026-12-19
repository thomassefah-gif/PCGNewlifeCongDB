import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import Button from '../ui/Button';
import { getAllMembers } from '../../lib/queries/members';
import { calculateDenominationTotal, calculateSundayCash, calculateWelfare, contributionLinesTotal, formatCents, parseAmountToCents, sumCents } from '../../lib/financeCalculations';
import { PAYMENT_METHODS, type PaymentMethod } from '../../types/contributions';
import type { Member } from '../../types/member';
import { DAY_BORN_DAYS, type DayBornDay } from '../../types/finance';
import type {
  ContributionLine,
  DenominationCount,
  FinanceRecord,
  FinanceRecordType,
  MoneyLine,
  NewFinanceRecord,
  WelfareTransactionType,
} from '../../types/finance';
import { financeRecordTypeLabel } from '../../lib/financeCalculations';

interface FinanceEntryFormProps {
  type: FinanceRecordType;
  initialRecord?: FinanceRecord | null;
  existingRecords: FinanceRecord[];
  saving: boolean;
  onCancel: () => void;
  onSave: (record: NewFinanceRecord) => Promise<void>;
}

interface MoneyLineDraft {
  label: string;
  amount: string;
  paymentMethod: PaymentMethod;
}

interface DenominationDraft {
  label: string;
  value: string;
  count: string;
}

interface WelfareTransactionDraft {
  description: string;
  type: WelfareTransactionType;
  amount: string;
}

interface ContributionLineDraft {
  contributor: string;
  memberId: string;
  dayBorn: DayBornDay | '';
  reference: string;
  amount: string;
  paymentMethod: PaymentMethod;
}

const fieldClass = 'mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';
const labelClass = 'block text-sm font-medium text-slate-700';
const paymentOptions = PAYMENT_METHODS.map((method) => <option key={method} value={method}>{method}</option>);
const today = () => new Date().toISOString().slice(0, 10);
const paymentMethod = (value: string): PaymentMethod => PAYMENT_METHODS.includes(value as PaymentMethod) ? value as PaymentMethod : 'Cash';

function defaultDenominations(): DenominationDraft[] {
  return [
    ...[200, 100, 50, 20, 10, 5, 2, 1].map((value) => ({ label: `GH₵ ${value} note`, value: String(value), count: '0' })),
    ...[0.5, 0.2, 0.1, 0.05, 0.02, 0.01].map((value) => ({ label: `GH₵ ${value.toFixed(2)} coin`, value: value.toFixed(2), count: '0' })),
  ];
}

function moneyDrafts(lines: MoneyLine[]): MoneyLineDraft[] {
  return lines.map((line) => ({ label: line.label, amount: (line.amountCents / 100).toFixed(2), paymentMethod: line.paymentMethod }));
}

function contributionDrafts(lines: ContributionLine[], type: FinanceRecordType): ContributionLineDraft[] {
  return lines.map((line) => ({
    contributor: line.contributor,
    memberId: line.memberId ?? (type === 'tithe' && line.contributor ? 'other' : ''),
    dayBorn: line.dayBorn ?? '',
    reference: line.reference,
    amount: (line.amountCents / 100).toFixed(2),
    paymentMethod: line.paymentMethod,
  }));
}

function centsOrError(value: string, label: string): number {
  const cents = parseAmountToCents(value);
  if (cents === null) throw new Error(`${label} must be a valid amount with no more than two decimal places.`);
  return cents;
}

function balanceCentsOrError(value: string, label: string): number {
  const trimmed = value.trim();
  const negative = trimmed.startsWith('-');
  const cents = parseAmountToCents(negative ? trimmed.slice(1) : trimmed);
  if (cents === null) throw new Error(`${label} must be a valid amount with no more than two decimal places.`);
  return negative ? -cents : cents;
}

function moneyLinesFromDrafts(rows: MoneyLineDraft[], section: string): MoneyLine[] {
  return rows.flatMap((row, index) => {
    if (!row.label.trim() && !row.amount.trim()) return [];
    if (!row.label.trim()) throw new Error(`${section} row ${index + 1} needs a description.`);
    const amountCents = centsOrError(row.amount, `${section} row ${index + 1}`);
    if (amountCents <= 0) throw new Error(`${section} row ${index + 1} must be greater than zero.`);
    return [{ label: row.label.trim(), amountCents, paymentMethod: row.paymentMethod }];
  });
}

function contributionLinesFromDrafts(rows: ContributionLineDraft[], section: string, type: FinanceRecordType): ContributionLine[] {
  return rows.flatMap((row, index) => {
    if (!row.contributor.trim() && !row.reference.trim() && !row.amount.trim()) return [];
    if (!row.contributor.trim()) throw new Error(`${section} row ${index + 1} needs a contributor name.`);
    if (type === 'tithe' && !row.reference.trim()) throw new Error(`${section} row ${index + 1} needs a receipt number.`);
    if (type === 'day_born' && !row.dayBorn && !row.contributor.trim()) throw new Error(`${section} row ${index + 1} needs a day of the week.`);
    const amountCents = centsOrError(row.amount, `${section} row ${index + 1}`);
    if (amountCents <= 0) throw new Error(`${section} row ${index + 1} must be greater than zero.`);
    return [{
      contributor: row.contributor.trim(),
      memberId: row.memberId && row.memberId !== 'other' ? row.memberId : null,
      ...(type === 'day_born' && row.dayBorn ? { dayBorn: row.dayBorn } : {}),
      reference: row.reference.trim(),
      amountCents,
      paymentMethod: row.paymentMethod,
    }];
  });
}

function append<T>(rows: T[], row: T, setRows: (rows: T[]) => void) {
  setRows([...rows, row]);
}

export default function FinanceEntryForm({ type, initialRecord, existingRecords, saving, onCancel, onSave }: FinanceEntryFormProps) {
  const initialPayload = initialRecord?.payload;
  const [members, setMembers] = useState<Member[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState('');
  const [eventDate, setEventDate] = useState(initialRecord?.event_date ?? today());
  const [title, setTitle] = useState(initialRecord?.title ?? `${financeRecordTypeLabel(type)} — ${today()}`);
  const [notes, setNotes] = useState(initialPayload?.notes ?? '');
  const [error, setError] = useState('');
  const [openingCash, setOpeningCash] = useState(initialRecord?.record_type === 'sunday_cash' ? (initialRecord.payload.openingCashCents / 100).toFixed(2) : '0.00');
  const [income, setIncome] = useState<MoneyLineDraft[]>(initialRecord?.record_type === 'sunday_cash' ? moneyDrafts(initialRecord.payload.income) : [{ label: '', amount: '', paymentMethod: 'Cash' }]);
  const [expenses, setExpenses] = useState<MoneyLineDraft[]>(initialRecord?.record_type === 'sunday_cash' ? moneyDrafts(initialRecord.payload.expenses) : [{ label: '', amount: '', paymentMethod: 'Cash' }]);
  const [denominations, setDenominations] = useState<DenominationDraft[]>(initialRecord?.record_type === 'sunday_cash'
    ? initialRecord.payload.denominations.map((row) => ({ label: row.label, value: (row.valueCents / 100).toFixed(2), count: String(row.count) }))
    : defaultDenominations());
  const [allocationBase, setAllocationBase] = useState(initialRecord?.record_type === 'sunday_cash' && initialRecord.payload.allocationBaseCents !== null
    ? (initialRecord.payload.allocationBaseCents / 100).toFixed(2) : '');
  const [share48Label, setShare48Label] = useState(initialRecord?.record_type === 'sunday_cash' ? initialRecord.payload.share48Label : 'Allocation A');
  const [share52Label, setShare52Label] = useState(initialRecord?.record_type === 'sunday_cash' ? initialRecord.payload.share52Label : 'Allocation B');
  const [memberName, setMemberName] = useState(initialRecord?.record_type === 'welfare' ? initialRecord.payload.memberName : '');
  const [openingBalance, setOpeningBalance] = useState(initialRecord?.record_type === 'welfare' ? (initialRecord.payload.openingBalanceCents / 100).toFixed(2) : '0.00');
  const [openingLoanBalance, setOpeningLoanBalance] = useState(initialRecord?.record_type === 'welfare' ? (initialRecord.payload.openingLoanBalanceCents / 100).toFixed(2) : '0.00');
  const [transactions, setTransactions] = useState<WelfareTransactionDraft[]>(initialRecord?.record_type === 'welfare'
    ? initialRecord.payload.transactions.map((row) => ({ description: row.description, type: row.type, amount: (row.amountCents / 100).toFixed(2) }))
    : [{ description: '', type: 'dues', amount: '' }]);
  useEffect(() => {
    if (type !== 'tithe') return;
    let active = true;
    setMembersLoading(true);
    setMembersError('');
    getAllMembers()
      .then((rows) => { if (active) setMembers(rows); })
      .catch((loadError: unknown) => {
        if (!active) return;
        console.error('Failed to load members for tithe entry', loadError);
        setMembersError(loadError instanceof Error ? loadError.message : String(loadError));
      })
      .finally(() => { if (active) setMembersLoading(false); });
    return () => { active = false; };
  }, [type]);
  const previousWelfareRecord = useMemo(() => {
    if (type !== 'welfare' || !memberName.trim()) return null;
    return existingRecords
      .filter((record) => record.record_type === 'welfare'
        && record.id !== initialRecord?.id
        && record.event_date <= eventDate
        && record.payload.memberName.trim().toLowerCase() === memberName.trim().toLowerCase())
      .sort((left, right) => right.event_date.localeCompare(left.event_date) || right.created_at.localeCompare(left.created_at))[0] ?? null;
  }, [eventDate, existingRecords, initialRecord?.id, memberName, type]);
  const previousWelfareTotals = previousWelfareRecord?.record_type === 'welfare'
    ? calculateWelfare(previousWelfareRecord.payload)
    : null;
  const existingLines = initialRecord?.record_type === 'harvest' || initialRecord?.record_type === 'day_born'
    ? initialRecord.payload.entries
    : initialRecord?.record_type === 'tithe' ? initialRecord.payload.receipts : [];
  const initialContributionDrafts = contributionDrafts(existingLines, type);
  const [contributionLines, setContributionLines] = useState<ContributionLineDraft[]>(initialContributionDrafts.length
    ? initialContributionDrafts
    : [{ contributor: '', memberId: '', dayBorn: '', reference: '', amount: '', paymentMethod: 'Cash' }]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    try {
      if (!eventDate) throw new Error('Entry date is required.');
      if (!title.trim()) throw new Error('Entry title is required.');
      let payload: NewFinanceRecord['payload'];

      if (type === 'sunday_cash') {
        const incomeLines = moneyLinesFromDrafts(income, 'Income');
        const expenseLines = moneyLinesFromDrafts(expenses, 'Expense');
        const openingCashCents = centsOrError(openingCash, 'Opening cash balance');
        const denominationRows: DenominationCount[] = denominations.map((row, index) => {
          const valueCents = centsOrError(row.value, `Denomination row ${index + 1}`);
          const count = row.count.trim() === '' ? 0 : Number(row.count);
          if (!row.label.trim() || valueCents <= 0) throw new Error(`Denomination row ${index + 1} needs a label and a value greater than zero.`);
          if (!Number.isSafeInteger(count) || count < 0) throw new Error(`Denomination row ${index + 1} count must be a whole number zero or greater.`);
          return { label: row.label.trim(), valueCents, count };
        });
        if (incomeLines.length === 0 && expenseLines.length === 0
          && denominationRows.every((row) => row.count === 0)) throw new Error('Enter at least one income, expense or cash count.');
        const sundayPayload = {
          serviceName: title.trim(),
          openingCashCents,
          income: incomeLines,
          expenses: expenseLines,
          denominations: denominationRows,
          allocationBaseCents: allocationBase.trim() ? centsOrError(allocationBase, 'Amount to split') : null,
          share48Label: share48Label.trim() || 'Allocation A',
          share52Label: share52Label.trim() || 'Allocation B',
          notes: notes.trim(),
        };
        calculateSundayCash(sundayPayload);
        payload = sundayPayload;
      } else if (type === 'welfare') {
        if (!memberName.trim()) throw new Error('Enter the member or account name.');
        const openingBalanceCents = balanceCentsOrError(openingBalance, 'Opening balance');
        const openingLoanBalanceCents = centsOrError(openingLoanBalance, 'Opening loan balance');
        const transactionRows = transactions.flatMap((row, index) => {
          if (!row.description.trim() && !row.amount.trim()) return [];
          if (!row.description.trim()) throw new Error(`Welfare transaction ${index + 1} needs a description.`);
          const amountCents = centsOrError(row.amount, `Welfare transaction ${index + 1}`);
          if (amountCents <= 0) throw new Error(`Welfare transaction ${index + 1} must be greater than zero.`);
          return [{ description: row.description.trim(), type: row.type, amountCents }];
        });
        if (transactionRows.length === 0) throw new Error('Add at least one welfare or loan transaction.');
        const welfarePayload = { memberName: memberName.trim(), openingBalanceCents, openingLoanBalanceCents, transactions: transactionRows, notes: notes.trim() };
        if (calculateWelfare(welfarePayload).outstandingLoanCents < 0) {
          throw new Error('Loan repayments cannot exceed the opening loan balance plus loans issued.');
        }
        payload = welfarePayload;
      } else {
        const lines = contributionLinesFromDrafts(contributionLines, financeRecordTypeLabel(type), type);
        if (lines.length === 0) throw new Error('Add at least one contribution.');
        contributionLinesTotal(lines);
        payload = type === 'tithe'
          ? { receipts: lines, notes: notes.trim() }
          : { entries: lines, notes: notes.trim() };
      }

      await onSave({ record_type: type, event_date: eventDate, title: title.trim(), payload } as NewFinanceRecord);
    } catch (validationError) {
      setError(validationError instanceof Error ? validationError.message : 'Please check the entry and try again.');
    }
  };

  const updateMoneyLine = (rows: MoneyLineDraft[], setRows: (rows: MoneyLineDraft[]) => void, index: number, patch: Partial<MoneyLineDraft>) => {
    setRows(rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
  };

  const updateContributionLine = (index: number, patch: Partial<ContributionLineDraft>) => {
    setContributionLines((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
  };

  const selectTitheMember = (index: number, memberId: string) => {
    const row = contributionLines[index];
    const selectedMember = members.find((member) => member.id === memberId);
    const previousMember = members.find((member) => member.id === row.memberId);
    updateContributionLine(index, {
      memberId,
      contributor: selectedMember
        ? `${selectedMember.first_name ?? ''} ${selectedMember.surname ?? ''}`.trim() || 'Unnamed member'
        : memberId === 'other' && !previousMember ? row.contributor : '',
    });
  };

  const denominationRowsForPreview: DenominationCount[] = denominations.flatMap((row) => {
    const valueCents = parseAmountToCents(row.value);
    const count = Number(row.count);
    return valueCents !== null && valueCents > 0 && Number.isSafeInteger(count) && count >= 0
      ? [{ label: row.label, valueCents, count }]
      : [];
  });
  let denominationTotal: number | null;
  try {
    denominationTotal = calculateDenominationTotal(denominationRowsForPreview);
  } catch (calculationError) {
    if (!(calculationError instanceof RangeError)) throw calculationError;
    denominationTotal = null;
  }
  const contributionAmounts = contributionLines.flatMap((row) => {
    const cents = parseAmountToCents(row.amount);
    return cents === null ? [] : [cents];
  });
  let contributionTotal: number | null;
  try {
    contributionTotal = sumCents(contributionAmounts);
  } catch (calculationError) {
    if (!(calculationError instanceof RangeError)) throw calculationError;
    contributionTotal = null;
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={labelClass}>Entry date
          <input className={fieldClass} type="date" required value={eventDate} onChange={(event) => setEventDate(event.target.value)} />
        </label>
        <label className={labelClass}>Entry title
          <input className={fieldClass} required value={title} onChange={(event) => setTitle(event.target.value)} />
        </label>
      </div>

      {type === 'sunday_cash' && <>
        <section className="space-y-3 rounded-2xl border border-stone-200 p-4">
          <div className="flex items-center justify-between gap-3"><div><h3 className="font-semibold">Income</h3><p className="text-xs text-slate-500">Record each amount once and select how it was received.</p></div>
            <Button type="button" size="sm" variant="outline" icon={<Plus size={15} />} onClick={() => append(income, { label: '', amount: '', paymentMethod: 'Cash' }, setIncome)}>Add income</Button></div>
          {income.map((row, index) => <div key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_10rem_auto]">
            <input aria-label={`Income ${index + 1} description`} className={fieldClass} placeholder="Income description" value={row.label} onChange={(event) => updateMoneyLine(income, setIncome, index, { label: event.target.value })} />
            <input aria-label={`Income ${index + 1} amount`} className={fieldClass} type="number" min="0.01" step="0.01" placeholder="Amount" value={row.amount} onChange={(event) => updateMoneyLine(income, setIncome, index, { amount: event.target.value })} />
            <select aria-label={`Income ${index + 1} payment method`} className={fieldClass} value={row.paymentMethod} onChange={(event) => updateMoneyLine(income, setIncome, index, { paymentMethod: paymentMethod(event.target.value) })}>{paymentOptions}</select>
            <Button type="button" size="sm" variant="ghost" aria-label={`Remove income ${index + 1}`} onClick={() => setIncome(income.filter((_, rowIndex) => rowIndex !== index))}><Trash2 size={16} /></Button>
          </div>)}
        </section>

        <section className="space-y-3 rounded-2xl border border-stone-200 p-4">
          <div className="flex items-center justify-between gap-3"><div><h3 className="font-semibold">Expenses</h3><p className="text-xs text-slate-500">Cash expenses are deducted when reconciling the counted cash.</p></div>
            <Button type="button" size="sm" variant="outline" icon={<Plus size={15} />} onClick={() => append(expenses, { label: '', amount: '', paymentMethod: 'Cash' }, setExpenses)}>Add expense</Button></div>
          {expenses.map((row, index) => <div key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_10rem_auto]">
            <input aria-label={`Expense ${index + 1} description`} className={fieldClass} placeholder="Expense description" value={row.label} onChange={(event) => updateMoneyLine(expenses, setExpenses, index, { label: event.target.value })} />
            <input aria-label={`Expense ${index + 1} amount`} className={fieldClass} type="number" min="0.01" step="0.01" placeholder="Amount" value={row.amount} onChange={(event) => updateMoneyLine(expenses, setExpenses, index, { amount: event.target.value })} />
            <select aria-label={`Expense ${index + 1} payment method`} className={fieldClass} value={row.paymentMethod} onChange={(event) => updateMoneyLine(expenses, setExpenses, index, { paymentMethod: paymentMethod(event.target.value) })}>{paymentOptions}</select>
            <Button type="button" size="sm" variant="ghost" aria-label={`Remove expense ${index + 1}`} onClick={() => setExpenses(expenses.filter((_, rowIndex) => rowIndex !== index))}><Trash2 size={16} /></Button>
          </div>)}
        </section>

        <section className="space-y-3 rounded-2xl border border-stone-200 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">Cash denomination count</h3><p className="text-xs text-slate-500">Count each note/coin. Add or remove denominations as needed.</p></div>
            <Button type="button" size="sm" variant="outline" icon={<Plus size={15} />} onClick={() => append(denominations, { label: '', value: '', count: '0' }, setDenominations)}>Add denomination</Button></div>
          <label className={labelClass}>Opening cash carried forward (GH₵)
            <input className={fieldClass} type="number" min="0" step="0.01" value={openingCash} onChange={(event) => setOpeningCash(event.target.value)} />
          </label>
          <div className="space-y-2">
            {denominations.map((row, index) => <div key={index} className="grid grid-cols-[minmax(0,1fr)_7rem_6rem_auto] items-center gap-2">
              <input aria-label={`Denomination ${index + 1} label`} className={fieldClass} placeholder="Note or coin" value={row.label} onChange={(event) => setDenominations(denominations.map((item, rowIndex) => rowIndex === index ? { ...item, label: event.target.value } : item))} />
              <input aria-label={`Denomination ${index + 1} value`} className={fieldClass} type="number" min="0.01" step="0.01" placeholder="Value" value={row.value} onChange={(event) => setDenominations(denominations.map((item, rowIndex) => rowIndex === index ? { ...item, value: event.target.value } : item))} />
              <input aria-label={`Denomination ${index + 1} count`} className={fieldClass} type="number" min="0" step="1" placeholder="Count" value={row.count} onChange={(event) => setDenominations(denominations.map((item, rowIndex) => rowIndex === index ? { ...item, count: event.target.value } : item))} />
              <Button type="button" size="sm" variant="ghost" aria-label={`Remove denomination ${index + 1}`} onClick={() => setDenominations(denominations.filter((_, rowIndex) => rowIndex !== index))}><Trash2 size={16} /></Button>
            </div>)}
          </div>
          <p className="text-right text-sm font-semibold">Counted cash: {denominationTotal === null ? 'Amount exceeds calculation limit' : formatCents(denominationTotal)}</p>
        </section>

        <section className="space-y-3 rounded-2xl border border-primary/20 bg-primary/5 p-4">
          <div><h3 className="font-semibold">Optional 48/52 allocation</h3><p className="text-xs text-slate-600">Enter the exact amount to split. The two shares always add back to that amount.</p></div>
          <label className={labelClass}>Amount to split (GH₵)
            <input className={fieldClass} type="number" min="0" step="0.01" value={allocationBase} onChange={(event) => setAllocationBase(event.target.value)} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>48% share label<input className={fieldClass} value={share48Label} onChange={(event) => setShare48Label(event.target.value)} /></label>
            <label className={labelClass}>52% share label<input className={fieldClass} value={share52Label} onChange={(event) => setShare52Label(event.target.value)} /></label>
          </div>
        </section>
      </>}

      {type === 'welfare' && <>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className={labelClass}>Member / account name<input className={fieldClass} value={memberName} onChange={(event) => setMemberName(event.target.value)} /></label>
          <label className={labelClass}>Opening welfare balance (GH₵)<input className={fieldClass} type="number" step="0.01" value={openingBalance} onChange={(event) => setOpeningBalance(event.target.value)} /></label>
          {initialRecord?.record_type === 'welfare' && <label className={labelClass}>Opening loan balance (GH₵)<input className={fieldClass} type="number" min="0" step="0.01" value={openingLoanBalance} onChange={(event) => setOpeningLoanBalance(event.target.value)} /></label>}
        </div>
        {previousWelfareRecord?.record_type === 'welfare' && previousWelfareTotals && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-primary/5 p-3 text-sm">
          <span>Last saved welfare balance ({previousWelfareRecord.event_date}): {formatCents(previousWelfareTotals.closingBalanceCents)}</span>
          <span className="flex flex-wrap gap-3">
            <button type="button" className="font-semibold text-primary underline" onClick={() => setOpeningBalance((previousWelfareTotals.closingBalanceCents / 100).toFixed(2))}>Use welfare balance</button>
            {initialRecord?.record_type === 'welfare' && <button type="button" className="font-semibold text-primary underline" onClick={() => setOpeningLoanBalance((previousWelfareTotals.outstandingLoanCents / 100).toFixed(2))}>Use loan balance</button>}
          </span>
        </div>}
        <section className="space-y-3 rounded-2xl border border-stone-200 p-4">
          <div className="flex items-center justify-between gap-3"><div><h3 className="font-semibold">Welfare payments</h3><p className="text-xs text-slate-500">Existing loan transactions remain available in older entries.</p></div>
            <Button type="button" size="sm" variant="outline" icon={<Plus size={15} />} onClick={() => append(transactions, { description: '', type: 'dues', amount: '' }, setTransactions)}>Add transaction</Button></div>
          {transactions.map((row, index) => <div key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_12rem_8rem_auto]">
            <input aria-label={`Welfare transaction ${index + 1} description`} className={fieldClass} placeholder="Description" value={row.description} onChange={(event) => setTransactions(transactions.map((item, rowIndex) => rowIndex === index ? { ...item, description: event.target.value } : item))} />
            <select aria-label={`Welfare transaction ${index + 1} type`} className={fieldClass} value={row.type} onChange={(event) => setTransactions(transactions.map((item, rowIndex) => rowIndex === index ? { ...item, type: event.target.value as WelfareTransactionType } : item))}>
              <option value="dues">Welfare</option>
              {row.type !== 'dues' && <option value={row.type}>{row.type.replace(/_/g, ' ')} (existing)</option>}
            </select>
            <input aria-label={`Welfare transaction ${index + 1} amount`} className={fieldClass} type="number" min="0.01" step="0.01" placeholder="Amount" value={row.amount} onChange={(event) => setTransactions(transactions.map((item, rowIndex) => rowIndex === index ? { ...item, amount: event.target.value } : item))} />
            <Button type="button" size="sm" variant="ghost" aria-label={`Remove welfare transaction ${index + 1}`} onClick={() => setTransactions(transactions.filter((_, rowIndex) => rowIndex !== index))}><Trash2 size={16} /></Button>
          </div>)}
        </section>
      </>}

      {(type === 'harvest' || type === 'day_born' || type === 'tithe') && <section className="space-y-3 rounded-2xl border border-stone-200 p-4">
        <div className="flex items-center justify-between gap-3"><div><h3 className="font-semibold">{type === 'tithe' ? 'Tithe receipts' : 'Contributions'}</h3><p className="text-xs text-slate-500">Enter each contribution once; totals update automatically.</p></div>
          <Button type="button" size="sm" variant="outline" icon={<Plus size={15} />} onClick={() => append(contributionLines, { contributor: '', memberId: '', dayBorn: '', reference: '', amount: '', paymentMethod: 'Cash' }, setContributionLines)}>Add row</Button></div>
        {type === 'tithe' && membersError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-danger">Could not load the member list: {membersError}. You can still enter a name manually.</p>}
        {type === 'tithe' && membersLoading && <p className="text-sm text-slate-500">Loading members...</p>}
        {contributionLines.map((row, index) => <div key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_7rem_10rem_auto]">
          {type === 'tithe' ? <div>
            <select aria-label={`Tithe member ${index + 1}`} className={fieldClass} value={row.memberId} onChange={(event) => selectTitheMember(index, event.target.value)}>
              <option value="">Select a member</option>
              {row.memberId && row.memberId !== 'other' && !members.some((member) => member.id === row.memberId)
                && <option value={row.memberId}>{row.contributor} (not in member list)</option>}
              {members.map((member) => <option key={member.id} value={member.id}>
                {`${member.first_name ?? ''} ${member.surname ?? ''}`.trim() || 'Unnamed member'}
              </option>)}
              <option value="other">Other / visitor</option>
            </select>
            {row.memberId === 'other' && <input aria-label={`Tithe contributor ${index + 1}`} className={fieldClass} placeholder="Contributor name" value={row.contributor} onChange={(event) => updateContributionLine(index, { contributor: event.target.value })} />}
          </div> : type === 'day_born' ? <select aria-label={`Day-born day ${index + 1}`} className={fieldClass} value={row.dayBorn} onChange={(event) => {
            const day = DAY_BORN_DAYS.find((item) => item === event.target.value);
            updateContributionLine(index, { dayBorn: day ?? '', contributor: day ?? '' });
          }}>
            <option value="">{!row.dayBorn && row.contributor ? `Unassigned: ${row.contributor}` : 'Select day born'}</option>
            {DAY_BORN_DAYS.map((day) => <option key={day} value={day}>{day}</option>)}
          </select> : <input aria-label={`${type} contributor ${index + 1}`} className={fieldClass} placeholder="Contributor name" value={row.contributor} onChange={(event) => updateContributionLine(index, { contributor: event.target.value })} />}
          <input aria-label={`${type} reference ${index + 1}`} className={fieldClass} placeholder={type === 'tithe' ? 'Receipt number (required)' : 'Reference / notes'} value={row.reference} onChange={(event) => updateContributionLine(index, { reference: event.target.value })} />
          <input aria-label={`${type} amount ${index + 1}`} className={fieldClass} type="number" min="0.01" step="0.01" placeholder="Amount" value={row.amount} onChange={(event) => updateContributionLine(index, { amount: event.target.value })} />
          <select aria-label={`${type} payment method ${index + 1}`} className={fieldClass} value={row.paymentMethod} onChange={(event) => updateContributionLine(index, { paymentMethod: paymentMethod(event.target.value) })}>{paymentOptions}</select>
          <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${type} row ${index + 1}`} onClick={() => setContributionLines(contributionLines.filter((_, rowIndex) => rowIndex !== index))}><Trash2 size={16} /></Button>
        </div>)}
        <p className="text-right text-sm font-semibold">Total: {contributionTotal === null ? 'Amount exceeds calculation limit' : formatCents(contributionTotal)}</p>
      </section>}

      <label className={labelClass}>Notes
        <textarea className={fieldClass} rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} />
      </label>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-medium text-danger">{error}</p>}
      <div className="flex justify-end gap-3">
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" loading={saving}>{initialRecord ? 'Save changes' : 'Save entry'}</Button>
      </div>
    </form>
  );
}
