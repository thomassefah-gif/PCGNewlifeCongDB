import type { PaymentMethod } from './contributions';

export const FINANCE_RECORD_TYPES = [
  'sunday_cash',
  'welfare',
  'harvest',
  'day_born',
  'tithe',
] as const;

export type FinanceRecordType = (typeof FINANCE_RECORD_TYPES)[number];
export const SHEET_FINANCE_RECORD_TYPES = ['sunday_cash', 'welfare', 'harvest'] as const;
export type SheetFinanceRecordType = (typeof SHEET_FINANCE_RECORD_TYPES)[number];
export type WelfareTransactionType = 'dues' | 'loan_issued' | 'loan_repayment' | 'other_credit' | 'other_debit';

export const DAY_BORN_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export type DayBornDay = (typeof DAY_BORN_DAYS)[number];

export interface MoneyLine {
  label: string;
  amountCents: number;
  paymentMethod: PaymentMethod;
}

export interface DenominationCount {
  label: string;
  valueCents: number;
  count: number;
}

export interface SundayCashPayload {
  serviceName: string;
  openingCashCents: number;
  income: MoneyLine[];
  expenses: MoneyLine[];
  denominations: DenominationCount[];
  allocationBaseCents: number | null;
  share48Label: string;
  share52Label: string;
  notes: string;
  sheet?: SundaySheet;
}

export interface WelfareTransaction {
  description: string;
  type: WelfareTransactionType;
  amountCents: number;
}

export interface WelfarePayload {
  memberName: string;
  openingBalanceCents: number;
  openingLoanBalanceCents: number;
  transactions: WelfareTransaction[];
  notes: string;
  sheet?: WelfareSheet;
}

export interface ContributionLine {
  contributor: string;
  memberId?: string | null;
  dayBorn?: DayBornDay;
  reference: string;
  amountCents: number;
  paymentMethod: PaymentMethod;
}

export interface HarvestPayload {
  entries: ContributionLine[];
  notes: string;
  sheet?: HarvestSheet;
}

export interface SundaySheet {
  kind: 'sunday_cash';
  receipts: { label: string; firstCents: number; secondCents: number }[];
  payments: { label: string; amountCents: number }[];
  denominations: DenominationCount[];
  chequeCents: number;
  mobileMoneyCents: number;
  bankCents: number;
  otherCurrencyCents: number;
  otherCurrencyDescription: string;
  harvestReturns: { title: string; receipts: { label: string; amountCents: number }[]; expensesCents?: number }[];
}

export interface WelfareSheet {
  kind: 'welfare';
  openingBalanceCents: number;
  transactions: { date: string; remarks: string; creditCents: number; debitCents: number }[];
  denominations: DenominationCount[];
}

export interface HarvestSheet {
  kind: 'harvest';
  dates: string[];
  days: { day: DayBornDay; amountsCents: number[]; appealCents: number }[];
  revivalCents: number;
  thanksgivingCents: number;
  denominations: DenominationCount[];
  mobileMoneyCents: number;
  countDate: string;
}

export type FinanceSheet = SundaySheet | WelfareSheet | HarvestSheet;

export interface DayBornPayload {
  entries: ContributionLine[];
  notes: string;
}

export interface TithePayload {
  receipts: ContributionLine[];
  notes: string;
}

export interface FinancePayloadMap {
  sunday_cash: SundayCashPayload;
  welfare: WelfarePayload;
  harvest: HarvestPayload;
  day_born: DayBornPayload;
  tithe: TithePayload;
}

export type FinanceEntryPayload = FinancePayloadMap[FinanceRecordType];

export type FinanceRecord = {
  [Type in FinanceRecordType]: {
    id: string;
    record_type: Type;
    event_date: string;
    title: string;
    payload: FinancePayloadMap[Type];
    created_by: string | null;
    created_at: string;
    updated_at: string;
  };
}[FinanceRecordType];

export type NewFinanceRecord = {
  [Type in FinanceRecordType]: {
    record_type: Type;
    event_date: string;
    title: string;
    payload: FinancePayloadMap[Type];
  };
}[FinanceRecordType];
