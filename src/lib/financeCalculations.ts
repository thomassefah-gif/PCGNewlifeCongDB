import { DAY_BORN_DAYS } from '../types/finance';
import type { ContributionCategory } from '../types/contributions';
import type {
  ContributionLine,
  DenominationCount,
  FinanceEntryPayload,
  FinanceRecord,
  FinanceRecordType,
  MoneyLine,
  SundayCashPayload,
  TithePayload,
  HarvestPayload,
  DayBornPayload,
  WelfarePayload,
  WelfareTransaction,
} from '../types/finance';

export type FinanceReportPeriod = 'day' | 'week' | 'month';

export function financeReportDateRange(date: string, period: FinanceReportPeriod): { start: string; end: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const selected = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(selected.getTime()) || selected.toISOString().slice(0, 10) !== date) return null;
  const start = new Date(selected);
  const end = new Date(selected);
  if (period === 'week') {
    start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
    end.setTime(start.getTime());
    end.setUTCDate(end.getUTCDate() + 6);
  } else if (period === 'month') {
    start.setUTCDate(1);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
  }
  const startDate = start.toISOString().slice(0, 10);
  const endDate = end.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return null;
  return { start: startDate, end: endDate };
}

export function financeRecordsInDateRange(records: FinanceRecord[], range: { start: string; end: string }): FinanceRecord[] {
  return records.filter((record) => record.event_date >= range.start && record.event_date <= range.end);
}

export function parseAmountToCents(value: string): number | null {
  const trimmed = value.trim();
  if (!/^(?:\d+|\d*\.\d{1,2})$/.test(trimmed) || trimmed === '.') return null;
  const [whole = '0', fraction = ''] = trimmed.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}

export function formatCents(cents: number): string {
  const negative = cents < 0;
  const absolute = Math.abs(cents);
  const whole = Math.floor(absolute / 100);
  const fraction = String(absolute % 100).padStart(2, '0');
  return `GH₵ ${negative ? '-' : ''}${whole.toLocaleString('en-GH')}.${fraction}`;
}

export function sumCents(values: number[]): number {
  return values.reduce((total, value) => {
    const sum = total + value;
    if (!Number.isSafeInteger(sum)) throw new RangeError('Calculated total exceeds the safe money limit.');
    return sum;
  }, 0);
}

function subtractCents(left: number, right: number): number {
  const difference = left - right;
  if (!Number.isSafeInteger(difference)) throw new RangeError('Calculated balance exceeds the safe money limit.');
  return difference;
}

export function isValidCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isValidSignedCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

export function calculateDenominationTotal(rows: DenominationCount[]): number {
  return sumCents(rows.map((row) => {
    const subtotal = row.valueCents * row.count;
    if (!Number.isSafeInteger(subtotal)) throw new RangeError('Cash denomination subtotal exceeds the safe money limit.');
    return subtotal;
  }));
}

export function calculateSundayCash(payload: SundayCashPayload) {
  const totalIncomeCents = sumCents(payload.income.map((line) => line.amountCents));
  const totalExpensesCents = sumCents(payload.expenses.map((line) => line.amountCents));
  const cashIncomeCents = sumCents(payload.income.filter((line) => line.paymentMethod === 'Cash').map((line) => line.amountCents));
  const cashExpensesCents = sumCents(payload.expenses.filter((line) => line.paymentMethod === 'Cash').map((line) => line.amountCents));
  const expectedCashCents = subtractCents(sumCents([payload.openingCashCents, cashIncomeCents]), cashExpensesCents);
  const countedCashCents = calculateDenominationTotal(payload.denominations);
  const allocationBaseCents = payload.allocationBaseCents;
  const allocated48Cents = allocationBaseCents === null
    ? null
    : Math.floor(allocationBaseCents / 100) * 48 + Math.round((allocationBaseCents % 100) * 48 / 100);

  return {
    totalIncomeCents,
    totalExpensesCents,
    netBalanceCents: subtractCents(totalIncomeCents, totalExpensesCents),
    cashIncomeCents,
    cashExpensesCents,
    expectedCashCents,
    countedCashCents,
    cashVarianceCents: subtractCents(countedCashCents, expectedCashCents),
    allocated48Cents,
    allocated52Cents: allocationBaseCents === null ? null : subtractCents(allocationBaseCents, allocated48Cents ?? 0),
  };
}

export function calculateWelfare(payload: WelfarePayload) {
  const creditsCents = sumCents(payload.transactions
    .filter((transaction) => transaction.type === 'dues' || transaction.type === 'loan_repayment' || transaction.type === 'other_credit')
    .map((transaction) => transaction.amountCents));
  const debitsCents = sumCents(payload.transactions
    .filter((transaction) => transaction.type === 'loan_issued' || transaction.type === 'other_debit')
    .map((transaction) => transaction.amountCents));
  const loansIssuedCents = sumCents(payload.transactions
    .filter((transaction) => transaction.type === 'loan_issued')
    .map((transaction) => transaction.amountCents));
  const loanRepaymentsCents = sumCents(payload.transactions
    .filter((transaction) => transaction.type === 'loan_repayment')
    .map((transaction) => transaction.amountCents));

  const closingBalanceCents = subtractCents(sumCents([payload.openingBalanceCents, creditsCents]), debitsCents);
  const outstandingLoanCents = subtractCents(sumCents([payload.openingLoanBalanceCents, loansIssuedCents]), loanRepaymentsCents);

  return {
    creditsCents,
    debitsCents,
    closingBalanceCents,
    loansIssuedCents,
    loanRepaymentsCents,
    outstandingLoanCents,
  };
}

export function contributionLinesTotal(lines: ContributionLine[]): number {
  return sumCents(lines.map((line) => line.amountCents));
}

export function dayBornTotals(records: FinanceRecord[]): Record<(typeof DAY_BORN_DAYS)[number], number> {
  const amounts: Record<(typeof DAY_BORN_DAYS)[number], number[]> = {
    Sunday: [], Monday: [], Tuesday: [], Wednesday: [], Thursday: [], Friday: [], Saturday: [],
  };
  for (const record of records) {
    if (record.record_type !== 'day_born') continue;
    for (const line of record.payload.entries) {
      if (line.dayBorn) amounts[line.dayBorn].push(line.amountCents);
    }
  }
  return Object.fromEntries(DAY_BORN_DAYS.map((day) => [day, sumCents(amounts[day])])) as Record<(typeof DAY_BORN_DAYS)[number], number>;
}

export function financeGivingTotal(record: FinanceRecord): number {
  switch (record.record_type) {
    case 'sunday_cash': return calculateSundayCash(record.payload).totalIncomeCents;
    case 'welfare': return sumCents(record.payload.transactions.filter((transaction) => transaction.type === 'dues').map((transaction) => transaction.amountCents));
    case 'harvest':
    case 'day_born': return contributionLinesTotal(record.payload.entries);
    case 'tithe': return contributionLinesTotal(record.payload.receipts);
  }
}

export function sundayReceiptCategory(label: string): ContributionCategory {
  const name = label.trim().toLowerCase();
  return name === 'tithe' ? 'Tithe' : name === 'welfare' ? 'Welfare Dues' : name === 'offertory' ? 'Sunday Offering' : 'Other';
}

export function financeGivingByDate(record: FinanceRecord): { date: string; cents: number }[] {
  if (record.record_type === 'welfare' && record.payload.sheet) {
    return record.payload.sheet.transactions.map((row) => ({ date: row.date, cents: row.creditCents }));
  }
  if (record.record_type === 'harvest' && record.payload.sheet) {
    const sheet = record.payload.sheet;
    return [
      ...sheet.dates.map((date, index) => ({ date, cents: sumCents(sheet.days.map((row) => row.amountsCents[index])) })),
      { date: record.event_date, cents: sumCents([...sheet.days.map((row) => row.appealCents), sheet.revivalCents, sheet.thanksgivingCents]) },
    ];
  }
  return [{ date: record.event_date, cents: financeGivingTotal(record) }];
}

export function financeDayBornTotal(record: FinanceRecord): number {
  if (record.record_type === 'harvest' && record.payload.sheet) {
    return sumCents(record.payload.sheet.days.flatMap((row) => [...row.amountsCents, row.appealCents]));
  }
  return record.record_type === 'day_born' ? contributionLinesTotal(record.payload.entries) : 0;
}

export function financeDayBornByDate(record: FinanceRecord): { date: string; cents: number }[] {
  if (record.record_type === 'harvest' && record.payload.sheet) {
    const sheet = record.payload.sheet;
    return [
      ...sheet.dates.map((date, index) => ({ date, cents: sumCents(sheet.days.map((row) => row.amountsCents[index])) })),
      { date: record.event_date, cents: sumCents(sheet.days.map((row) => row.appealCents)) },
    ];
  }
  return record.record_type === 'day_born' ? [{ date: record.event_date, cents: financeDayBornTotal(record) }] : [];
}

export function financeRecordTotal(record: FinanceRecord): number {
  switch (record.record_type) {
    case 'sunday_cash':
      return calculateSundayCash(record.payload).totalIncomeCents;
    case 'welfare':
      return calculateWelfare(record.payload).closingBalanceCents;
    case 'harvest':
    case 'day_born':
      return contributionLinesTotal(record.payload.entries);
    case 'tithe':
      return contributionLinesTotal(record.payload.receipts);
  }
}

export function financeRecordTypeLabel(type: FinanceRecordType): string {
  switch (type) {
    case 'sunday_cash': return 'Sunday financial record';
    case 'welfare': return 'Welfare';
    case 'harvest': return 'Harvest contributions';
    case 'day_born': return 'Day-born contributions';
    case 'tithe': return 'Tithe register';
  }
}

export function isMoneyLine(value: unknown): value is MoneyLine {
  if (!value || typeof value !== 'object') return false;
  const line = value as MoneyLine;
  return typeof line.label === 'string' && isValidCents(line.amountCents)
    && ['Cash', 'Mobile Money', 'Bank Transfer', 'Cheque'].includes(line.paymentMethod);
}

export function isDenominationCount(value: unknown): value is DenominationCount {
  if (!value || typeof value !== 'object') return false;
  const row = value as DenominationCount;
  return typeof row.label === 'string' && isValidCents(row.valueCents)
    && row.valueCents > 0 && Number.isSafeInteger(row.count) && row.count >= 0;
}

function isContributionLine(value: unknown): value is ContributionLine {
  if (!value || typeof value !== 'object') return false;
  const line = value as ContributionLine;
  return typeof line.contributor === 'string'
    && (line.memberId === undefined || line.memberId === null
      || (typeof line.memberId === 'string' && line.memberId.length > 0))
    && (line.dayBorn === undefined || DAY_BORN_DAYS.includes(line.dayBorn))
    && typeof line.reference === 'string'
    && isValidCents(line.amountCents)
    && ['Cash', 'Mobile Money', 'Bank Transfer', 'Cheque'].includes(line.paymentMethod);
}

function isWelfareTransaction(value: unknown): value is WelfareTransaction {
  if (!value || typeof value !== 'object') return false;
  const row = value as WelfareTransaction;
  return typeof row.description === 'string'
    && ['dues', 'loan_issued', 'loan_repayment', 'other_credit', 'other_debit'].includes(row.type)
    && isValidCents(row.amountCents);
}

export function decodeFinancePayload(type: FinanceRecordType, value: unknown): FinanceEntryPayload | null {
  if (!value || typeof value !== 'object') return null;
  const payload = value as Record<string, unknown>;
  if (typeof payload.notes !== 'string') return null;

  switch (type) {
    case 'sunday_cash': {
      if (typeof payload.serviceName !== 'string'
        || !isValidCents(payload.openingCashCents)
        || !Array.isArray(payload.income) || !payload.income.every(isMoneyLine)
        || !Array.isArray(payload.expenses) || !payload.expenses.every(isMoneyLine)
        || !Array.isArray(payload.denominations) || !payload.denominations.every(isDenominationCount)
        || (payload.allocationBaseCents !== null && !isValidCents(payload.allocationBaseCents))
        || typeof payload.share48Label !== 'string' || typeof payload.share52Label !== 'string') return null;
      const decoded = payload as unknown as SundayCashPayload;
      try {
        calculateSundayCash(decoded);
      } catch (error) {
        if (error instanceof RangeError) return null;
        throw error;
      }
      return decoded;
    }
    case 'welfare': {
      if (typeof payload.memberName !== 'string' || !isValidSignedCents(payload.openingBalanceCents)
        || !isValidCents(payload.openingLoanBalanceCents)
        || !Array.isArray(payload.transactions) || !payload.transactions.every(isWelfareTransaction)) return null;
      const decoded = payload as unknown as WelfarePayload;
      try {
        calculateWelfare(decoded);
      } catch (error) {
        if (error instanceof RangeError) return null;
        throw error;
      }
      return decoded;
    }
    case 'harvest': {
      if (!Array.isArray(payload.entries) || !payload.entries.every(isContributionLine)) return null;
      const decoded = payload as unknown as HarvestPayload;
      try {
        contributionLinesTotal(decoded.entries);
      } catch (error) {
        if (error instanceof RangeError) return null;
        throw error;
      }
      return decoded;
    }
    case 'day_born': {
      if (!Array.isArray(payload.entries) || !payload.entries.every(isContributionLine)) return null;
      const decoded = payload as unknown as DayBornPayload;
      try {
        contributionLinesTotal(decoded.entries);
      } catch (error) {
        if (error instanceof RangeError) return null;
        throw error;
      }
      return decoded;
    }
    case 'tithe': {
      if (!Array.isArray(payload.receipts) || !payload.receipts.every(isContributionLine)) return null;
      const decoded = payload as unknown as TithePayload;
      try {
        contributionLinesTotal(decoded.receipts);
      } catch (error) {
        if (error instanceof RangeError) return null;
        throw error;
      }
      return decoded;
    }
  }
}
