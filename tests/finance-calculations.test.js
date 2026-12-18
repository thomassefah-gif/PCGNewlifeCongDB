import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

function loadCalculations() {
  const source = readFileSync(new URL('../src/lib/financeCalculations.ts', import.meta.url), 'utf8');
  const js = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(js, {
    exports,
    require(name) {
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
