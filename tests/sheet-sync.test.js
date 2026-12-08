import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { ModuleKind, transpileModule } from 'typescript';
import handler from '../api/sheet-sync.js';

test('sheet group names follow the selected family and interest groups', async () => {
  const source = readFileSync(new URL('../src/lib/memberFields.ts', import.meta.url), 'utf8');
  const js = transpileModule(source, { compilerOptions: { module: ModuleKind.ESNext } }).outputText;
  const { getSheetGroupNames } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
  const groups = [
    { id: 'family', name: 'Faith Family', group_type: 'family' },
    { id: 'choir', name: 'Choir', group_type: 'interest' },
    { id: 'music', name: 'Music', group_type: 'interest' },
  ];
  assert.deepEqual(getSheetGroupNames(groups, { family_group_id: 'family', interest_group_ids: ['choir', 'music'] }),
    { family_group_name: 'Faith Family', interest_group_names: 'Choir, Music' });
  assert.deepEqual(getSheetGroupNames(groups, { family_group_id: '', interest_group_ids: [] }),
    { family_group_name: '', interest_group_names: '' });
  assert.throws(() => getSheetGroupNames(groups, { family_group_id: 'missing', interest_group_ids: [] }), /could not be found/);
});

function appsScript() {
  const rows = [];
  let maxRows = 2;
  let maxColumns = 3;
  const sheet = {
    getLastRow: () => rows.length,
    getLastColumn: () => Math.max(0, ...rows.map((row) => row.length)),
    getMaxRows: () => maxRows,
    getMaxColumns: () => maxColumns,
    insertRowsAfter: (_, count) => { maxRows += count; },
    insertColumnsAfter: (_, count) => { maxColumns += count; },
    setFrozenRows: () => {},
    deleteRow: (index) => rows.splice(index - 1, 1),
    moveColumns(range, destination) {
      for (const row of rows) {
        while (row.length < maxColumns) row.push('');
        const [cell] = row.splice(range.column - 1, 1);
        const index = destination - 1 - (range.column < destination ? 1 : 0);
        row.splice(index, 0, cell);
      }
    },
    getRange(row, column, height, width) {
      assert.ok(row + height - 1 <= maxRows && column + width - 1 <= maxColumns);
      return {
        column,
        getValues: () => Array.from({ length: height }, (_, r) =>
          Array.from({ length: width }, (_, c) => rows[row - 1 + r]?.[column - 1 + c] ?? '')),
        setValues(values) {
          values.forEach((valueRow, r) => {
            rows[row - 1 + r] ??= [];
            valueRow.forEach((value, c) => { rows[row - 1 + r][column - 1 + c] = value; });
          });
          return this;
        },
        setFontWeight() { return this; },
        setNumberFormat() { return this; },
      };
    },
  };
  const spreadsheet = { getSheetByName: () => sheet, insertSheet: () => sheet };
  const context = {
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => 'secret' }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (text) => ({ setMimeType: () => JSON.parse(text) }),
    },
  };
  runInNewContext(readFileSync(new URL('../google-apps-script/AppSync.gs', import.meta.url), 'utf8'), context);
  runInNewContext(readFileSync(new URL('../google-apps-script/FormSync.gs', import.meta.url), 'utf8'), context);
  const send = (body) => context.doPost({ postData: { contents: JSON.stringify(body) } });
  return { rows, send };
}

test('Apps Script authenticates and mirrors create, update and delete without touching another ID', () => {
  const { rows, send } = appsScript();
  const request = { source: 'app', action: 'app_sync', secret: 'secret', operation: 'create',
    payload: { id: 'one', first_name: 'Ada', surname: 'Same', mobile_phone: '0240000000', custom_field_note: '=1+1', family_group_id: 'family-id', interest_group_ids: ['group'], family_group_name: 'Faith Family', interest_group_names: 'Choir' } };
  assert.equal(send({ ...request, secret: 'wrong' }).ok, false);
  assert.equal(rows.length, 0);
  assert.equal(send(request).ok, true);
  const record = () => Object.fromEntries(rows[0].map((key, index) => [key, rows[1][index]]));
  assert.equal(record().mobile_phone, '0240000000');
  assert.equal(record().custom_field_note, "'=1+1");
  assert.equal(record().interest_group_ids, '["group"]');
  assert.equal(record().family_group_id, 'family-id');
  assert.equal(record().family_group_name, 'Faith Family');
  assert.equal(record().interest_group_names, 'Choir');
  assert.equal(rows[0].indexOf('family_group_name') + 1, rows[0].indexOf('family_group_id'));
  assert.equal(rows[0].indexOf('interest_group_names') + 1, rows[0].indexOf('interest_group_ids'));
  const nameColumn = rows[0].indexOf('family_group_name');
  for (const row of rows) row.unshift(row.splice(nameColumn, 1)[0]);
  assert.equal(send({ ...request, operation: 'update', payload: { id: 'one', first_name: 'Bea', custom_field_note: '', family_group_name: '', interest_group_names: 'Music, Choir' } }).ok, true);
  assert.equal(rows[0].indexOf('family_group_name') + 1, rows[0].indexOf('family_group_id'));
  assert.equal(record().first_name, 'Bea');
  assert.equal(record().custom_field_note, '');
  assert.equal(record().family_group_name, '');
  assert.equal(record().interest_group_names, 'Music, Choir');
  assert.equal(record().mobile_phone, '0240000000');
  assert.equal(record().family_group_id, 'family-id');
  assert.equal(send({ ...request, payload: { id: 'two', first_name: 'Bea', surname: 'Same' }, matchFirst: 'Bea', matchLast: 'Same' }).ok, true);
  assert.equal(rows.length, 3);
  assert.equal(record().family_group_id, 'family-id');
  assert.equal(record().interest_group_names, 'Music, Choir');
  assert.equal(send({ ...request, operation: 'delete', payload: { id: 'one' } }).ok, true);
  assert.equal(rows.length, 2);
  assert.equal(send({ ...request, operation: 'delete', payload: { id: 'one' } }).ok, false);
});

function response() {
  return {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('relay requires authorization and a matching Apps Script confirmation', async () => {
  const previousFetch = globalThis.fetch;
  const names = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'GOOGLE_SHEET_WEBHOOK_URL', 'GOOGLE_SHEET_SYNC_SECRET'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  Object.assign(process.env, {
    VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_ANON_KEY: 'test-key',
    GOOGLE_SHEET_WEBHOOK_URL: 'https://example.test/exec', GOOGLE_SHEET_SYNC_SECRET: 'secret',
  });
  let upstreamBody;
  let validConfirmation = true;
  globalThis.fetch = async (input, options) => {
    const url = String(input);
    if (url.includes('/auth/v1/user')) return Response.json({ id: 'user-id' });
    if (url.includes('/rest/v1/profiles')) return Response.json({ role: 'user', is_active: true });
    if (url === 'https://example.test/exec') {
      upstreamBody = JSON.parse(options.body);
      return Response.json(validConfirmation ? { ok: true, protocol: 'app-sync-v1', action: 'create' } : { status: 'success' });
    }
    throw new Error('Unexpected request');
  };
  try {
    const req = { method: 'POST', headers: { authorization: 'Bearer test-token' },
      body: { operation: 'create', payload: { id: 'one', first_name: 'Ada' } } };
    let res = response();
    await handler({ ...req, headers: {} }, res);
    assert.equal(res.code, 401);
    res = response();
    await handler(req, res);
    assert.equal(res.code, 200);
    assert.equal(upstreamBody.action, 'app_sync');
    assert.equal(upstreamBody.secret, 'secret');
    validConfirmation = false;
    res = response();
    await handler(req, res);
    assert.equal(res.code, 502);
    res = response();
    await handler({ ...req, body: { ...req.body, operation: 'delete' } }, res);
    assert.equal(res.code, 403);
  } finally {
    globalThis.fetch = previousFetch;
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});
