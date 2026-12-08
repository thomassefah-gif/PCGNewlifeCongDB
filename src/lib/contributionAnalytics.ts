import { CONTRIBUTION_CATEGORIES, PAYMENT_METHODS, type Contribution, type ContributionCategory, type PaymentMethod } from '../types/contributions';

const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function contributionsForGroup(rows: Contribution[], group: string | null): Contribution[] {
  return group ? rows.filter((row) => row.members?.groups?.includes(group)) : rows;
}

export function analyzeContributions(rows: Contribution[], year: number) {
  const months = monthNames.map((name) => ({ name, offering: 0, welfare: 0, tithe: 0, other: 0, total: 0, count: 0 }));
  const categories = Object.fromEntries(CONTRIBUTION_CATEGORIES.map((category) => [category, 0])) as Record<ContributionCategory, number>;
  const methods = Object.fromEntries(PAYMENT_METHODS.map((method) => [method, 0])) as Record<PaymentMethod, number>;
  let count = 0;
  for (const row of rows) {
    const date = /^(\d{4})-(\d{2})-\d{2}$/.exec(row.payment_date);
    if (!date) throw new Error('A contribution has an invalid payment date.');
    if (Number(date[1]) !== year) continue;
    const month = months[Number(date[2]) - 1];
    if (!month || !Number.isFinite(row.amount)) throw new Error('A contribution has an invalid date or amount.');
    if (!CONTRIBUTION_CATEGORIES.includes(row.category) || !PAYMENT_METHODS.includes(row.payment_method)) {
      throw new Error('A contribution has an unrecognized category or payment method.');
    }
    const cents = Math.round(row.amount * 100);
    month.total += cents;
    month.count += 1;
    if (row.category === 'Sunday Offering') month.offering += cents;
    else if (row.category === 'Welfare Dues') month.welfare += cents;
    else if (row.category === 'Tithe') month.tithe += cents;
    else month.other += cents;
    categories[row.category] += cents;
    methods[row.payment_method] += cents;
    count += 1;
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
    count,
  };
}
