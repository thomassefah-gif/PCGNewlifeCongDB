import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { JsxEmit, ModuleKind, ScriptTarget, transpileModule } from 'typescript';

function loadModule(path, dependencies = {}) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const js = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022, jsx: JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  runInNewContext(js, {
    exports,
    require(name) {
      if (name in dependencies) return dependencies[name];
      if (name === '../financeCalculations') return loadModule('../src/lib/financeCalculations.ts', { '../types/finance': loadModule('../src/types/finance.ts') });
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return exports;
}

test('new contributions allow tithe but exclude other finance categories', () => {
  const types = loadModule('../src/types/contributions.ts');
  for (const category of ['Welfare Dues', 'Sunday Offering', 'Harvest Seed']) {
    assert.ok(types.CONTRIBUTION_CATEGORIES.includes(category));
    assert.ok(!types.AVAILABLE_CONTRIBUTION_CATEGORIES.includes(category));
  }
  assert.ok(types.AVAILABLE_CONTRIBUTION_CATEGORIES.includes('Building Fund'));
  assert.ok(types.AVAILABLE_CONTRIBUTION_CATEGORIES.includes('Tithe'));
});

test('annual contribution analysis includes finance receipts and excludes welfare loan activity', () => {
  const types = loadModule('../src/types/contributions.ts');
  const calculations = loadModule('../src/lib/financeCalculations.ts', { '../types/finance': loadModule('../src/types/finance.ts') });
  const analytics = loadModule('../src/lib/contributionAnalytics.ts', { '../types/contributions': types, './financeCalculations': calculations });
  const finance = [
    { record_type: 'sunday_cash', event_date: '2026-01-01', payload: { income: [{ amountCents: 10000, paymentMethod: 'Cash' }] } },
    { record_type: 'welfare', event_date: '2026-01-01', payload: { transactions: [{ type: 'dues', amountCents: 250 }, { type: 'loan_repayment', amountCents: 900 }] } },
    { record_type: 'day_born', event_date: '2026-01-02', payload: { entries: [{ amountCents: 125, paymentMethod: 'Mobile Money' }] } },
    { record_type: 'tithe', event_date: '2026-01-02', payload: { receipts: [{ amountCents: 300, paymentMethod: 'Cash' }] } },
  ];
  const report = analytics.analyzeContributions([], 2026, finance);
  assert.equal(report.months[0].total, 106.75);
  assert.equal(report.categories['Welfare Dues'], 2.5);
  assert.equal(report.categories.Tithe, 3);
  assert.equal(report.dayBorn, 1.25);
  assert.equal(report.methods.Cash, 103);
  assert.equal(report.methods['Mobile Money'], 1.25);
});

test('sheet contributions use transaction dates and do not invent payment methods', () => {
  const types = loadModule('../src/types/contributions.ts');
  const calculations = loadModule('../src/lib/financeCalculations.ts', { '../types/finance': loadModule('../src/types/finance.ts') });
  const analytics = loadModule('../src/lib/contributionAnalytics.ts', { '../types/contributions': types, './financeCalculations': calculations });
  const finance = [
    { record_type: 'welfare', event_date: '2026-03-01', payload: {
      sheet: { transactions: [{ date: '2026-01-02', creditCents: 500, debitCents: 0 }, { date: '2026-02-02', creditCents: 200, debitCents: 300 }] },
      transactions: [{ type: 'dues', amountCents: 500 }, { type: 'dues', amountCents: 200 }],
    } },
    { record_type: 'harvest', event_date: '2026-03-01', payload: {
      sheet: { dates: ['2026-01-01', '2026-02-01'], days: [
        { day: 'Sunday', amountsCents: [100, 200], appealCents: 50 },
        { day: 'Monday', amountsCents: [0, 0], appealCents: 0 },
      ], revivalCents: 25, thanksgivingCents: 25 },
      entries: [{ amountCents: 400 }],
    } },
  ];
  const report = analytics.analyzeContributions([], 2026, finance);
  assert.equal(report.months[0].total, 6);
  assert.equal(report.months[1].total, 4);
  assert.equal(report.months[2].total, 1);
  assert.equal(report.dayBorn, 3.5);
  assert.equal(report.methods.Cash, 0);
  assert.equal(report.count, 7);
  assert.deepEqual(Array.from(calculations.financeGivingByDate(finance[0]), (row) => row.cents), [500, 200]);
  assert.deepEqual(Array.from(calculations.financeGivingByDate(finance[1]), (row) => row.cents), [100, 200, 100]);
  assert.deepEqual(Array.from(calculations.financeDayBornByDate(finance[1]), (row) => row.cents), [100, 200, 50]);
});

test('contributor search includes matches beyond the first page and honors filters', async () => {
  const types = loadModule('../src/types/contributions.ts');
  const ranges = [];
  const filters = [];
  const makeRow = (id, name, category = 'Tithe') => ({
    id, category, amount: 10, payment_date: '2026-01-01', reference_number: null,
    members: { first_name: name, surname: 'Mensah' }, profiles: null,
  });

  const records = [
    makeRow('first', 'Ama'),
    ...Array.from({ length: 999 }, (_, i) => makeRow(`other-${i}`, 'Other')),
    makeRow('older', 'Ama', 'Welfare Dues'),
    makeRow('guest', 'Different'),
  ];
  const supabase = {
    from() {
      return {
        select() { return this; },
        eq(...args) { filters.push(args); return this; },
        gte(...args) { filters.push(args); return this; },
        lte(...args) { filters.push(args); return this; },
        order() { return this; },
        range(start, end) {
          ranges.push([start, end]);
          return Promise.resolve({ data: records.slice(start, end + 1), error: null });
        },
      };
    },
  };
  const queries = loadModule('../src/lib/queries/contributions.ts', {
    '../supabaseClient': { supabase },
    './auditlogs': {},
    '../../types/contributions': types,
  });
  const rows = await queries.fetchContributions({ search: 'ama mensah', startDate: '2020-01-01' });
  assert.deepEqual(Array.from(rows, (row) => row.id), ['first', 'older']);
  assert.deepEqual(ranges, [[0, 999], [1000, 1999]]);
  assert.deepEqual(filters, [['payment_date', '2020-01-01'], ['payment_date', '2020-01-01']]);
});

test('member history selects by member ID across pages, including legacy categories', async () => {
  const types = loadModule('../src/types/contributions.ts');
  const makeRow = (id, memberId, category = 'Tithe') => ({
    id, member_id: memberId, category, amount: 10, payment_date: '2026-01-01',
    members: { first_name: 'George', surname: 'Mensah' }, profiles: null,
  });
  const records = [
    ...Array.from({ length: 1000 }, (_, i) => makeRow(`george-${i}`, 'george-id')),
    makeRow('older', 'george-id', 'Welfare Dues'),
    makeRow('same-name', 'other-id'),
  ];
  const ranges = [];
  const supabase = {
    from() {
      let memberId;
      return {
        select() { return this; },
        eq(column, value) { if (column === 'member_id') memberId = value; return this; },
        order() { return this; },
        range(start, end) {
          ranges.push([start, end]);
          const matches = records.filter((row) => row.member_id === memberId);
          return Promise.resolve({ data: matches.slice(start, end + 1), error: null });
        },
      };
    },
  };
  const queries = loadModule('../src/lib/queries/contributions.ts', {
    '../supabaseClient': { supabase },
    './auditlogs': {},
    '../../types/contributions': types,
  });
  const rows = await queries.fetchContributions({ memberId: 'george-id' });
  assert.equal(rows.length, 1001);
  assert.equal(rows[1000].id, 'older');
  assert.ok(!rows.some((row) => row.id === 'same-name'));
  assert.deepEqual(ranges, [[0, 999], [1000, 1999]]);
});

test('collective records stay separate from member and guest contributions', async () => {
  const types = loadModule('../src/types/contributions.ts');
  const writes = [];
  const supabase = {
    from() {
      return {
        insert(payload) { writes.push(payload); return this; },
        update(payload) { writes.push(payload); return this; },
        select() { return this; },
        single() { return Promise.resolve({ data: { id: 'collection', category: 'Sunday Offering', amount: 50 }, error: null }); },
        eq() { return Promise.resolve({ error: null }); },
      };
    },
  };
  const queries = loadModule('../src/lib/queries/contributions.ts', {
    '../supabaseClient': { supabase },
    './auditlogs': { logAuditEvent: async () => {} },
    '../../types/contributions': types,
  });
  const input = {
    member_id: null, guest_name: types.COLLECTIVE_CONTRIBUTOR, contributor_name: types.COLLECTIVE_CONTRIBUTOR,
    category: 'Sunday Offering', amount: 50, payment_method: 'Cash', payment_date: '2026-01-01',
  };
  await queries.createContribution(input, null, null, null);
  await queries.updateContribution('collection', { ...input, category: 'Welfare Dues' }, null, null, null);
  assert.deepEqual(writes.map((row) => row.category), ['Sunday Offering', 'Welfare Dues']);
  for (const row of writes) {
    assert.equal(row.member_id, null);
    assert.equal(row.guest_name, types.COLLECTIVE_CONTRIBUTOR);
    assert.equal(row.contributor_name, types.COLLECTIVE_CONTRIBUTOR);
    assert.equal(queries.isCollectiveContribution(row), true);
  }
  assert.equal(queries.isCollectiveContribution({ ...input, member_id: 'member' }), false);
  assert.equal(queries.isCollectiveContribution({ ...input, guest_name: 'Guest Name' }), false);
  assert.equal(queries.isCollectiveContribution({ ...input, category: 'Tithe' }), false);
});

test('collective form submits the selected category without a member', () => {
  const types = loadModule('../src/types/contributions.ts');
  const calculations = loadModule('../src/lib/financeCalculations.ts', { '../types/finance': loadModule('../src/types/finance.ts') });
  for (const category of ['Sunday Offering', 'Welfare Dues']) {
    let stateIndex = 0;
    let saved;
    const jsx = (type, props) => ({ type, props });
    const modal = loadModule('../src/components/ContributionModal.tsx', {
      react: {
        useState(initial) {
          const index = stateIndex++;
          return [index === 6 ? category : index === 7 ? '120.50' : initial, () => {}];
        },
        useEffect() {},
      },
      'react/jsx-runtime': { jsx, jsxs: jsx },
      './ui/Button': { default: 'button-component' },
      './ui/Modal': { default: 'modal-component' },
      '../lib/queries/members': {},
      '../lib/financeCalculations': calculations,
      '../types/contributions': types,
    });
    const tree = modal.default({ isOpen: true, collective: true, onClose() {}, onSave(data) { saved = data; } });
    const form = tree.props.children;
    form.props.onSubmit({ preventDefault() {} });
    assert.equal(saved.member_id, null);
    assert.equal(saved.guest_name, types.COLLECTIVE_CONTRIBUTOR);
    assert.equal(saved.category, category);
    assert.equal(saved.amount, 120.5);
  }
});

test('annual analysis separates months and categories while including all giving', () => {
  const types = loadModule('../src/types/contributions.ts');
  const calculations = loadModule('../src/lib/financeCalculations.ts', { '../types/finance': loadModule('../src/types/finance.ts') });
  const analytics = loadModule('../src/lib/contributionAnalytics.ts', { '../types/contributions': types, './financeCalculations': calculations });
  const row = (date, category, amount, payment_method = 'Cash') => ({ payment_date: date, category, amount, payment_method });
  const report = analytics.analyzeContributions([
    row('2026-01-03', 'Sunday Offering', 100),
    row('2026-01-04', 'Welfare Dues', 12.35),
    row('2026-01-05', 'Tithe', 20.10, 'Mobile Money'),
    row('2026-01-06', 'Building Fund', 5.25),
    row('2026-02-01', 'Tithe', 7),
    row('2025-01-01', 'Tithe', 999),
  ], 2026);
  assert.equal(report.months.length, 12);
  assert.equal(report.months[0].offering, 100);
  assert.equal(report.months[0].welfare, 12.35);
  assert.equal(report.months[0].tithe, 20.1);
  assert.equal(report.months[0].other, 5.25);
  assert.equal(report.months[0].total, 137.7);
  assert.equal(report.months[0].count, 4);
  assert.equal(report.months[1].total, 7);
  assert.equal(report.months[2].total, 0);
  assert.equal(report.categories.Tithe, 27.1);
  assert.equal(report.methods['Mobile Money'], 20.1);
  assert.equal(report.count, 5);
  assert.equal(types.contributionCategoryLabel('Welfare Dues'), 'Welfare');
  assert.throws(() => analytics.analyzeContributions([row('2026-01-02', 'Tithe', NaN)], 2026), /invalid/);
});

test('group-restricted analytics exclude other members and collective records', () => {
  const types = loadModule('../src/types/contributions.ts');
  const calculations = loadModule('../src/lib/financeCalculations.ts', { '../types/finance': loadModule('../src/types/finance.ts') });
  const analytics = loadModule('../src/lib/contributionAnalytics.ts', { '../types/contributions': types, './financeCalculations': calculations });
  const rows = [
    { members: { groups: ['Choir'] } },
    { members: { groups: ['Youth'] } },
    { members: null },
  ];
  assert.equal(analytics.contributionsForGroup(rows, 'Choir').length, 1);
  assert.equal(analytics.contributionsForGroup(rows, null).length, 3);
});
