import { z } from 'zod';
import { calculateDenominationTotal, formatCents, sumCents } from './financeCalculations';
import { DAY_BORN_DAYS, type DenominationCount, type FinanceRecord, type FinanceSheet, type NewFinanceRecord } from '../types/finance';

const cents = z.number().int().nonnegative().safe();
const signedCents = z.number().int().safe();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Invalid date');
const denomination = z.object({ label: z.string().min(1), valueCents: cents.positive(), count: z.number().int().nonnegative().safe() });
const receipt = z.object({ label: z.string().trim().min(1), amountCents: cents });
const sheetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('sunday_cash'),
    receipts: z.array(z.object({ label: z.string().trim().min(1), firstCents: cents, secondCents: cents })).min(1),
    payments: z.array(receipt),
    denominations: z.array(denomination),
    chequeCents: cents, mobileMoneyCents: cents, bankCents: cents, otherCurrencyCents: cents,
    otherCurrencyDescription: z.string(),
    harvestReturns: z.array(z.object({ title: z.string().trim().min(1), receipts: z.array(receipt).min(1), expensesCents: cents.optional() })),
  }),
  z.object({
    kind: z.literal('welfare'),
    openingBalanceCents: signedCents,
    transactions: z.array(z.object({ date, remarks: z.string().trim().min(1), creditCents: cents, debitCents: cents })).min(1),
    denominations: z.array(denomination),
  }),
  z.object({
    kind: z.literal('harvest'),
    dates: z.array(date).min(1).refine((values) => new Set(values).size === values.length, 'Harvest dates must be unique'),
    days: z.array(z.object({ day: z.enum(DAY_BORN_DAYS), amountsCents: z.array(cents), appealCents: cents })).length(7),
    revivalCents: cents, thanksgivingCents: cents, denominations: z.array(denomination),
    mobileMoneyCents: cents, countDate: z.union([date, z.literal('')]),
  }).superRefine((value, context) => {
    if (new Set(value.days.map((row) => row.day)).size !== 7
      || value.days.some((row) => row.amountsCents.length !== value.dates.length)
      || (value.countDate && !value.dates.includes(value.countDate))) {
      context.addIssue({ code: 'custom', message: 'Harvest days, dates or cash-count date are invalid.' });
    }
  }),
]);

export function validateFinanceSheet(value: unknown): FinanceSheet {
  const sheet = sheetSchema.parse(value);
  financeSheetReport(sheet);
  return sheet;
}

export function getFinanceSheet(record: FinanceRecord): FinanceSheet | undefined {
  if (record.record_type === 'sunday_cash' || record.record_type === 'welfare' || record.record_type === 'harvest') {
    return record.payload.sheet;
  }
  return undefined;
}

export function harvestDayTotals(records: FinanceRecord[]): Record<(typeof DAY_BORN_DAYS)[number], number> {
  const totals: Record<(typeof DAY_BORN_DAYS)[number], number> = {
    Sunday: 0, Monday: 0, Tuesday: 0, Wednesday: 0, Thursday: 0, Friday: 0, Saturday: 0,
  };
  for (const record of records) {
    if (record.record_type !== 'harvest' || !record.payload.sheet) continue;
    for (const row of record.payload.sheet.days) totals[row.day] = sumCents([totals[row.day], ...row.amountsCents, row.appealCents]);
  }
  return totals;
}

function percentage(amount: number, rate: number): number {
  return Math.floor(amount / 100) * rate + Math.round((amount % 100) * rate / 100);
}

export function allocateSundayShares(amounts: number[]): { share48: number; share52: number }[] {
  const total = sumCents(amounts);
  const base = amounts.map((amount) => Math.floor(amount / 100) * 48 + Math.floor((amount % 100) * 48 / 100));
  const extra = percentage(total, 48) - sumCents(base);
  const order = amounts.map((amount, index) => ({ index, remainder: (amount % 100) * 48 % 100 }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let i = 0; i < extra; i += 1) base[order[i].index] += 1;
  return amounts.map((amount, index) => ({ share48: base[index], share52: amount - base[index] }));
}

type Detail = { title: string; headers: string[]; rows: string[][] };
export interface SheetReport { summary: [string, string][]; details: Detail[] }

function denominationDetail(rows: DenominationCount[]): Detail {
  return {
    title: 'Notes and coins',
    headers: ['Denomination', 'Count', 'GHS'],
    rows: rows.map((row) => [row.label, String(row.count), formatCents(row.valueCents * row.count)]),
  };
}

export function financeSheetReport(sheet: FinanceSheet): SheetReport {
  const counted = calculateDenominationTotal(sheet.denominations);
  if (sheet.kind === 'sunday_cash') {
    const amounts = sheet.receipts.map((row) => sumCents([row.firstCents, row.secondCents]));
    const first = sumCents(sheet.receipts.map((row) => row.firstCents));
    const second = sumCents(sheet.receipts.map((row) => row.secondCents));
    const proceeds = sumCents(amounts);
    const payments = sumCents(sheet.payments.map((row) => row.amountCents));
    const net = sumCents([proceeds, -payments]);
    const tenders = sumCents([counted, sheet.chequeCents, sheet.mobileMoneyCents, sheet.bankCents, sheet.otherCurrencyCents]);
    const shares = allocateSundayShares(amounts);
    const share48 = sumCents(shares.map((row) => row.share48));
    const share52 = sumCents(shares.map((row) => row.share52));
    const details: Detail[] = [{
      title: 'Service receipts and 48/52',
      headers: ['Receipt', '1st service', '2nd service', 'Total', '48%', '52%'],
      rows: sheet.receipts.map((row, i) => [row.label, formatCents(row.firstCents), formatCents(row.secondCents), formatCents(amounts[i]), formatCents(shares[i].share48), formatCents(shares[i].share52)]),
    }, {
      title: 'Cash out',
      headers: ['Description', 'GHS'],
      rows: sheet.payments.map((row) => [row.label, formatCents(row.amountCents)]),
    }, denominationDetail(sheet.denominations), {
      title: 'Other amounts counted',
      headers: ['Method', 'GHS'],
      rows: [['Cheque', formatCents(sheet.chequeCents)], ['Mobile money', formatCents(sheet.mobileMoneyCents)],
        ['Bank', formatCents(sheet.bankCents)], [sheet.otherCurrencyDescription || 'Other currency (GHS equivalent)', formatCents(sheet.otherCurrencyCents)]],
    }];
    for (const harvest of sheet.harvestReturns) {
      const total = sumCents(harvest.receipts.map((row) => row.amountCents));
      const deduction = percentage(total, 10);
      const expenses = harvest.expensesCents ?? 0;
      details.push({
        title: harvest.title,
        headers: ['Harvest returns', 'GHS'],
        rows: [...harvest.receipts.map((row) => [row.label, formatCents(row.amountCents)]),
          ['Total proceeds', formatCents(total)], ['Harvest returns expenses', formatCents(expenses)],
          ['National return (10%)', formatCents(deduction)], ['Net harvest', formatCents(sumCents([total, -expenses, -deduction]))]],
      });
    }
    return {
      summary: [['1st service', formatCents(first)], ['2nd service', formatCents(second)], ['Total proceeds', formatCents(proceeds)],
        ['Total cash out', formatCents(payments)], ['Net proceeds', formatCents(net)], ['Counted cash and other amounts', formatCents(tenders)],
        ['Difference (counted less net proceeds)', formatCents(sumCents([tenders, -net]))],
        ['48% of receipts', formatCents(share48)], ['52% of receipts', formatCents(share52)]],
      details,
    };
  }
  if (sheet.kind === 'welfare') {
    let balance = sheet.openingBalanceCents;
    const rows = sheet.transactions.map((row) => {
      balance = sumCents([balance, row.creditCents, -row.debitCents]);
      return [row.date, row.remarks, formatCents(row.creditCents), formatCents(row.debitCents), formatCents(balance)];
    });
    return {
      summary: [['Opening balance', formatCents(sheet.openingBalanceCents)],
        ['Total credit', formatCents(sumCents(sheet.transactions.map((row) => row.creditCents)))],
        ['Total debit', formatCents(sumCents(sheet.transactions.map((row) => row.debitCents)))],
        ['Welfare balance', formatCents(balance)], ['Cash counted', formatCents(counted)],
        ['Difference (counted less balance)', formatCents(sumCents([counted, -balance]))]],
      details: [{ title: 'Welfare analysis', headers: ['Date', 'Remarks', 'Credit', 'Debit', 'Balance'], rows }, denominationDetail(sheet.denominations)],
    };
  }
  const dayTotals = sheet.days.map((row) => sumCents([...row.amountsCents, row.appealCents]));
  const dateTotals = sheet.dates.map((_, index) => sumCents(sheet.days.map((row) => row.amountsCents[index])));
  const total = sumCents([...dayTotals, sheet.revivalCents, sheet.thanksgivingCents]);
  const deduction = percentage(total, 10);
  const countTotal = sumCents([counted, sheet.mobileMoneyCents]);
  const dateIndex = sheet.dates.indexOf(sheet.countDate);
  return {
    summary: [['Day-born contributions and appeals', formatCents(sumCents(dayTotals))], ['Revival proceeds', formatCents(sheet.revivalCents)],
      ['Thanksgiving offering', formatCents(sheet.thanksgivingCents)], ['Total proceeds', formatCents(total)],
      ['National return (10%)', formatCents(deduction)], ['Net harvest', formatCents(sumCents([total, -deduction]))],
      ['Cash and mobile money counted', formatCents(countTotal)],
      ...(dateIndex < 0 ? [] : [['Difference for cash-count date', formatCents(sumCents([countTotal, -dateTotals[dateIndex]]))] as [string, string]])],
    details: [{
      title: 'Day-born contributions',
      headers: ['Day born', ...sheet.dates, 'Contributions', 'Appeal / envelopes', 'Grand total', 'Rank'],
      rows: [...sheet.days.map((row, i) => [row.day, ...row.amountsCents.map(formatCents), formatCents(sumCents(row.amountsCents)), formatCents(row.appealCents), formatCents(dayTotals[i]),
        dayTotals[i] === 0 ? '—' : String(1 + dayTotals.filter((total) => total > dayTotals[i]).length)]),
        ['Total', ...dateTotals.map(formatCents), formatCents(sumCents(dateTotals)),
          formatCents(sumCents(sheet.days.map((row) => row.appealCents))), formatCents(sumCents(dayTotals)), '']],
    }, denominationDetail(sheet.denominations), { title: 'Cash count', headers: ['Item', 'Value'], rows: [
      ['Mobile money', formatCents(sheet.mobileMoneyCents)], ['Cross-check date', sheet.countDate || 'Not selected'],
    ] }],
  };
}

export function createSheetFinanceRecord(sheet: FinanceSheet, eventDate: string, title: string, notes: string): NewFinanceRecord {
  const validated = validateFinanceSheet(sheet);
  if (validated.kind === 'sunday_cash') {
    const income = validated.receipts.flatMap((row) => [
      { label: `1st service - ${row.label}`, amountCents: row.firstCents, paymentMethod: 'Cash' as const },
      { label: `2nd service - ${row.label}`, amountCents: row.secondCents, paymentMethod: 'Cash' as const },
    ]);
    return { record_type: 'sunday_cash', event_date: eventDate, title, payload: {
      serviceName: title, openingCashCents: 0, income,
      expenses: validated.payments.map((row) => ({ ...row, paymentMethod: 'Cash' })),
      denominations: validated.denominations, allocationBaseCents: sumCents(income.map((row) => row.amountCents)),
      share48Label: '48%', share52Label: '52%', notes, sheet: validated,
    } };
  }
  if (validated.kind === 'welfare') {
    return { record_type: 'welfare', event_date: eventDate, title, payload: {
      memberName: 'Welfare', openingBalanceCents: validated.openingBalanceCents, openingLoanBalanceCents: 0,
      transactions: validated.transactions.flatMap((row) => [
        { description: row.remarks, type: 'dues' as const, amountCents: row.creditCents },
        { description: row.remarks, type: 'other_debit' as const, amountCents: row.debitCents },
      ]),
      notes, sheet: validated,
    } };
  }
  return { record_type: 'harvest', event_date: eventDate, title, payload: {
    entries: [
      ...validated.days.map((row) => ({ contributor: row.day, dayBorn: row.day, reference: '', amountCents: sumCents([...row.amountsCents, row.appealCents]), paymentMethod: 'Cash' as const })),
      { contributor: 'Revival proceeds', reference: '', amountCents: validated.revivalCents, paymentMethod: 'Cash' as const },
      { contributor: 'Thanksgiving offering', reference: '', amountCents: validated.thanksgivingCents, paymentMethod: 'Cash' as const },
    ],
    notes, sheet: validated,
  } };
}
