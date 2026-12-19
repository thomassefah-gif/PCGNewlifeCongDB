import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsxRuntime from 'react/jsx-runtime';
import { JsxEmit, ModuleKind, ScriptTarget, transpileModule } from 'typescript';

function loadCalculations() {
  const source = readFileSync(new URL('../src/lib/financeCalculations.ts', import.meta.url), 'utf8');
  const js = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(js, {
    exports,
    require(name) {
      if (name === '../types/finance') return { DAY_BORN_DAYS: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return exports;
}

function loadExports(browser) {
  const source = readFileSync(new URL('../src/lib/financeExports.ts', import.meta.url), 'utf8');
  const js = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  const calculations = loadCalculations();
  runInNewContext(js, {
    exports,
    Blob,
    URL: browser.URL,
    document: browser.document,
    window: browser.window,
    require(name) {
      if (name === 'date-fns') {
        return { format: () => '01 Jan 2026', parseISO: () => new Date(), isValid: () => true };
      }
      if (name === 'jspdf') return { jsPDF: class JsPDF {} };
      if (name === 'jspdf-autotable') return { __esModule: true, default: () => {} };
      if (name === './financeCalculations') return calculations;
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return exports;
}

test('money input converts to exact cents and rejects unsupported precision', () => {
  const finance = loadCalculations();
  assert.equal(finance.parseAmountToCents('0.01'), 1);
  assert.equal(finance.parseAmountToCents('120.5'), 12050);
  assert.equal(finance.parseAmountToCents('.25'), 25);
  assert.equal(finance.parseAmountToCents('1.234'), null);
  assert.equal(finance.parseAmountToCents('-1'), null);
  assert.equal(finance.formatCents(-123), 'GH₵ -1.23');
  assert.throws(() => finance.sumCents([Number.MAX_SAFE_INTEGER, 1]), /safe money limit/);
});

test('finance report dates use inclusive days, Monday-to-Sunday weeks and calendar months', () => {
  const finance = loadCalculations();
  const range = (date, period) => {
    const result = finance.financeReportDateRange(date, period);
    return result && [result.start, result.end];
  };
  assert.deepEqual(range('2026-12-31', 'day'), ['2026-12-31', '2026-12-31']);
  assert.deepEqual(range('2027-01-03', 'week'), ['2026-12-28', '2027-01-03']);
  assert.deepEqual(range('2027-01-04', 'week'), ['2027-01-04', '2027-01-10']);
  assert.deepEqual(range('2024-02-15', 'month'), ['2024-02-01', '2024-02-29']);
  assert.equal(range('2026-02-29', 'month'), null);
  assert.equal(range('', 'day'), null);
});

test('day-born totals group selected days and preserve unassigned older entries', () => {
  const finance = loadCalculations();
  const line = (contributor, amountCents, dayBorn) => ({ contributor, amountCents, reference: '', paymentMethod: 'Cash', ...(dayBorn ? { dayBorn } : {}) });
  const records = [
    { record_type: 'day_born', payload: { entries: [line('Sunday', 100, 'Sunday'), line('Monday', 250, 'Monday'), line('Legacy', 999)] } },
    { record_type: 'day_born', payload: { entries: [line('Sunday', 125, 'Sunday')] } },
    { record_type: 'tithe', payload: { receipts: [line('Sunday', 500, 'Sunday')] } },
  ];
  const totals = finance.dayBornTotals(records);
  assert.equal(totals.Sunday, 225);
  assert.equal(totals.Monday, 250);
  assert.equal(totals.Saturday, 0);
  assert.ok(finance.decodeFinancePayload('day_born', { entries: [line('Legacy', 100)], notes: '' }));
  assert.equal(finance.decodeFinancePayload('day_born', { entries: [line('Bad', 100, 'Notaday')], notes: '' }), null);
});

test('finance report includes every entry type on both date boundaries only', () => {
  const finance = loadCalculations();
  const records = [
    { id: 'before', event_date: '2026-12-27', record_type: 'tithe' },
    { id: 'first', event_date: '2026-12-28', record_type: 'welfare' },
    { id: 'middle', event_date: '2027-01-01', record_type: 'sunday_cash' },
    { id: 'last', event_date: '2027-01-03', record_type: 'tithe' },
    { id: 'after', event_date: '2027-01-04', record_type: 'harvest' },
  ];
  const matching = finance.financeRecordsInDateRange(records, { start: '2026-12-28', end: '2027-01-03' });
  assert.deepEqual(Array.from(matching, (record) => record.id), ['first', 'middle', 'last']);
  assert.equal(finance.financeRecordsInDateRange(records, { start: '2026-01-01', end: '2026-01-31' }).length, 0);
});

test('finance records fetch includes all pages with a stable tie-breaking order', async () => {
  const source = readFileSync(new URL('../src/lib/queries/finance.ts', import.meta.url), 'utf8');
  const js = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 } }).outputText;
  const records = Array.from({ length: 1001 }, (_, index) => ({
    id: `entry-${index}`, record_type: 'tithe', event_date: '2026-12-01', title: `Entry ${index}`,
    payload: { receipts: [], notes: '' }, created_by: null, created_at: '2026-12-01', updated_at: '2026-12-01',
  }));
  const orders = [];
  const ranges = [];
  const supabase = { from: () => ({
    select() { return this; },
    order(column) { orders.push(column); return this; },
    range(start, end) {
      ranges.push([start, end]);
      return Promise.resolve({ data: records.slice(start, end + 1), error: null });
    },
  }) };
  const exports = {};
  runInNewContext(js, {
    exports,
    require(name) {
      if (name === '../supabaseClient') return { supabase };
      if (name === './auditlogs') return {};
      if (name === '../financeCalculations') return loadCalculations();
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  const rows = await exports.fetchFinanceRecords();
  assert.equal(rows.length, 1001);
  assert.equal(rows[1000].id, 'entry-1000');
  assert.deepEqual(ranges, [[0, 999], [1000, 1999]]);
  assert.deepEqual(orders, ['event_date', 'created_at', 'id', 'event_date', 'created_at', 'id']);
});

test('combined finance report renders the details and notes of every matching entry', () => {
  const loadComponent = (path, dependencies) => {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const js = transpileModule(source, {
      compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022, jsx: JsxEmit.ReactJSX },
    }).outputText;
    const exports = {};
    runInNewContext(js, {
      exports,
      document: { body: {} },
      require(name) {
        if (name === 'react/jsx-runtime') return jsxRuntime;
        if (name in dependencies) return dependencies[name];
        throw new Error(`Unexpected dependency: ${name}`);
      },
    });
    return exports;
  };
  const button = { __esModule: true, default: ({ children }) => createElement('button', null, children) };
  const icons = { Printer: () => null, FileText: () => null, FileSpreadsheet: () => null };
  const preview = loadComponent('../src/components/finance/FinanceRecordPreview.tsx', {
    'lucide-react': icons,
    '../ui/Button': button,
    '../ui/Modal': { __esModule: true, default: () => null },
    '../../lib/financeCalculations': loadCalculations(),
    '../../lib/financeExports': {},
  });
  const report = loadComponent('../src/components/finance/FinancePeriodReport.tsx', {
    'react-dom': { createPortal: (element) => element },
    'lucide-react': icons,
    '../ui/Button': button,
    './FinanceRecordPreview': preview,
  });
  const records = [
    { id: '1', record_type: 'tithe', event_date: '2026-12-01', title: 'Tithes', payload: {
      receipts: [{ contributor: 'Member A', reference: 'T-1', amountCents: 125, paymentMethod: 'Cash' }], notes: 'Tithe note',
    } },
    { id: '2', record_type: 'harvest', event_date: '2026-12-02', title: 'Harvest', payload: {
      entries: [{ contributor: 'Member B', reference: 'H-1', amountCents: 250, paymentMethod: 'Mobile Money' }], notes: 'Harvest note',
    } },
  ];
  const html = renderToStaticMarkup(createElement(report.default, {
    records, start: '2026-12-01', end: '2026-12-31', onClose() {},
  }));
  for (const text of ['2026-12-01 to 2026-12-31', '2 entries', 'Tithes', 'Member A', 'T-1', '1.25', 'Tithe note', 'Harvest', 'Member B', 'H-1', '2.50', 'Harvest note']) {
    assert.ok(html.includes(text), `Missing report content: ${text}`);
  }
});

test('Sunday cash totals separate cash from non-cash and reconcile denominations', () => {
  const finance = loadCalculations();
  const totals = finance.calculateSundayCash({
    serviceName: 'Service',
    openingCashCents: 200,
    income: [
      { label: 'Offering', amountCents: 10000, paymentMethod: 'Cash' },
      { label: 'Tithe', amountCents: 2000, paymentMethod: 'Mobile Money' },
    ],
    expenses: [
      { label: 'Transport', amountCents: 5000, paymentMethod: 'Cash' },
      { label: 'Transfer fee', amountCents: 1000, paymentMethod: 'Bank Transfer' },
    ],
    denominations: [
      { label: 'GH₵ 10 note', valueCents: 1000, count: 5 },
      { label: 'GH₵ 0.01 coin', valueCents: 1, count: 3 },
    ],
    allocationBaseCents: 101,
    share48Label: 'A',
    share52Label: 'B',
    notes: '',
  });

  assert.equal(totals.totalIncomeCents, 12000);
  assert.equal(totals.totalExpensesCents, 6000);
  assert.equal(totals.netBalanceCents, 6000);
  assert.equal(totals.expectedCashCents, 5200);
  assert.equal(totals.countedCashCents, 5003);
  assert.equal(totals.cashVarianceCents, -197);
  assert.equal(totals.allocated48Cents, 48);
  assert.equal(totals.allocated52Cents, 53);
  assert.equal(totals.allocated48Cents + totals.allocated52Cents, 101);
});

test('welfare balance includes dues and repayments as credits and issued loans as debits', () => {
  const finance = loadCalculations();
  const totals = finance.calculateWelfare({
    memberName: 'Member',
    openingBalanceCents: 1000,
    openingLoanBalanceCents: 250,
    transactions: [
      { description: 'Dues', type: 'dues', amountCents: 500 },
      { description: 'Repayment', type: 'loan_repayment', amountCents: 100 },
      { description: 'Loan', type: 'loan_issued', amountCents: 1000 },
      { description: 'Other', type: 'other_debit', amountCents: 100 },
    ],
    notes: '',
  });

  assert.equal(totals.creditsCents, 600);
  assert.equal(totals.debitsCents, 1100);
  assert.equal(totals.closingBalanceCents, 500);
  assert.equal(totals.loansIssuedCents, 1000);
  assert.equal(totals.loanRepaymentsCents, 100);
  assert.equal(totals.outstandingLoanCents, 1150);
});

test('stored contribution payload rejects negative amounts', () => {
  const finance = loadCalculations();
  assert.equal(finance.decodeFinancePayload('harvest', {
    entries: [{ contributor: 'Member', reference: '', amountCents: -1, paymentMethod: 'Cash' }],
    notes: '',
  }), null);
});

test('tithe payload preserves a selected member id and remains compatible with older entries', () => {
  const finance = loadCalculations();
  const payload = finance.decodeFinancePayload('tithe', {
    receipts: [
      { contributor: 'Selected Member', memberId: 'member-1', reference: 'T-1', amountCents: 500, paymentMethod: 'Cash' },
      { contributor: 'Legacy Name', reference: 'T-2', amountCents: 250, paymentMethod: 'Cash' },
    ],
    notes: '',
  });
  assert.equal(payload.receipts[0].memberId, 'member-1');
  assert.equal(payload.receipts[1].memberId, undefined);
  assert.equal(finance.decodeFinancePayload('tithe', {
    receipts: [{ contributor: 'Member', memberId: 7, reference: '', amountCents: 100, paymentMethod: 'Cash' }],
    notes: '',
  }), null);
});

test('welfare payload accepts a signed opening fund balance and loan balance separately', () => {
  const finance = loadCalculations();
  const payload = finance.decodeFinancePayload('welfare', {
    memberName: 'Member',
    openingBalanceCents: -250,
    openingLoanBalanceCents: 0,
    transactions: [],
    notes: '',
  });
  assert.equal(payload.openingBalanceCents, -250);
});

test('Excel export creates an escaped multi-sheet Excel workbook download', async () => {
  let downloadedBlob;
  let downloadedName = '';
  let clicked = false;
  const browser = {
    URL: {
      createObjectURL(blob) { downloadedBlob = blob; return 'blob:finance'; },
      revokeObjectURL() {},
    },
    document: {
      body: { appendChild() {} },
      createElement() {
        return {
          click() { clicked = true; },
          remove() {},
          style: {},
          set download(value) { downloadedName = value; },
        };
      },
    },
    window: { setTimeout(callback) { callback(); } },
  };
  const exports = loadExports(browser);
  exports.exportFinanceRecordToExcel({
    id: 'record-1',
    record_type: 'harvest',
    event_date: '2026-01-01',
    title: 'Harvest & Thanks',
    payload: {
      entries: [{ contributor: 'A&B <Family>', reference: 'R-1', amountCents: 123, paymentMethod: 'Cash' }],
      notes: 'Notes <included>',
    },
    created_by: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  });

  const xml = await downloadedBlob.text();
  assert.equal(clicked, true);
  assert.match(downloadedName, /\.xls$/);
  assert.match(xml, /<Workbook/);
  assert.match(xml, /ss:Name="Summary"/);
  assert.match(xml, /ss:Name="Contributions"/);
  assert.match(xml, /Harvest &amp; Thanks/);
  assert.match(xml, /A&amp;B &lt;Family&gt;/);
  assert.match(xml, /<Data ss:Type="Number">1\.23<\/Data>/);
});
