import { CONTRIBUTION_CATEGORIES, PAYMENT_METHODS, type Contribution, type ContributionCategory, type PaymentMethod } from '../types/contributions';
import type { FinanceRecord } from '../types/finance';
import { sumCents } from './financeCalculations';

const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function contributionsForGroup(rows: Contribution[], group: string | null): Contribution[] {
  return group ? rows.filter((row) => row.members?.groups?.includes(group)) : rows;
}

export function analyzeContributions(rows: Contribution[], year: number, financeRecords: FinanceRecord[] = []) {
  const months = monthNames.map((name) => ({ name, offering: 0, welfare: 0, tithe: 0, other: 0, total: 0, count: 0 }));
  const categories = Object.fromEntries(CONTRIBUTION_CATEGORIES.map((category) => [category, 0])) as Record<ContributionCategory, number>;
  const methods = Object.fromEntries(PAYMENT_METHODS.map((method) => [method, 0])) as Record<PaymentMethod, number>;
  let count = 0;
  let dayBornCents = 0;
  const add = (paymentDate: string, category: ContributionCategory | 'DAY_BORN', cents: number, method: PaymentMethod | null) => {
    const date = /^(\d{4})-(\d{2})-\d{2}$/.exec(paymentDate);
    if (!date) throw new Error('A contribution has an invalid payment date.');
    if (Number(date[1]) !== year) return;
    const month = months[Number(date[2]) - 1];
    if (!month || !Number.isSafeInteger(cents)) throw new Error('A contribution has an invalid date or amount.');
    if ((category !== 'DAY_BORN' && !CONTRIBUTION_CATEGORIES.includes(category)) || (method !== null && !PAYMENT_METHODS.includes(method))) {
      throw new Error('A contribution has an unrecognized category or payment method.');
    }
    month.total = sumCents([month.total, cents]);
    month.count += 1;
    if (category === 'Sunday Offering') month.offering = sumCents([month.offering, cents]);
    else if (category === 'Welfare Dues') month.welfare = sumCents([month.welfare, cents]);
    else if (category === 'Tithe') month.tithe = sumCents([month.tithe, cents]);
    else month.other = sumCents([month.other, cents]);
    if (category === 'DAY_BORN') dayBornCents = sumCents([dayBornCents, cents]);
    else categories[category] = sumCents([categories[category], cents]);
    if (method) methods[method] = sumCents([methods[method], cents]);
    count += 1;
  };
  for (const row of rows) add(row.payment_date, row.category, Math.round(row.amount * 100), row.payment_method);
  for (const record of financeRecords) {
    switch (record.record_type) {
      case 'sunday_cash':
        for (const line of record.payload.income) add(record.event_date, 'Sunday Offering', line.amountCents, line.paymentMethod);
        break;
      case 'welfare':
        for (const transaction of record.payload.transactions) {
          if (transaction.type === 'dues') add(record.event_date, 'Welfare Dues', transaction.amountCents, null);
        }
        break;
      case 'harvest':
      case 'day_born':
        for (const line of record.payload.entries) add(record.event_date, record.record_type === 'harvest' ? 'Harvest Seed' : 'DAY_BORN', line.amountCents, line.paymentMethod);
        break;
      case 'tithe':
        for (const line of record.payload.receipts) add(record.event_date, 'Tithe', line.amountCents, line.paymentMethod);
        break;
    }
  }
  return {
    months: months.map((month) => ({
      ...month,
      offering: month.offering / 100,
      welfare: month.welfare / 100,
      tithe: month.tithe / 100,
      other: month.other / 100,
      total: month.total / 100,
    })),
    categories: Object.fromEntries(CONTRIBUTION_CATEGORIES.map((category) => [category, categories[category] / 100])) as Record<ContributionCategory, number>,
    methods: Object.fromEntries(PAYMENT_METHODS.map((method) => [method, methods[method] / 100])) as Record<PaymentMethod, number>,
    dayBorn: dayBornCents / 100,
    count,
  };
}
