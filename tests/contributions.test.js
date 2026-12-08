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
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return exports;
}

test('new contribution categories exclude offerings while retaining legacy categories', () => {
  const types = loadModule('../src/types/contributions.ts');
  for (const category of ['Welfare Dues', 'Sunday Offering']) {
    assert.ok(types.CONTRIBUTION_CATEGORIES.includes(category));
    assert.ok(!types.AVAILABLE_CONTRIBUTION_CATEGORIES.includes(category));
  }
  assert.ok(types.AVAILABLE_CONTRIBUTION_CATEGORIES.includes('Tithe'));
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
