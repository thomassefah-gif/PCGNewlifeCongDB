import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

function loadBackup(result, browser = {}) {
  const source = readFileSync(new URL('../src/lib/queries/financeBackup.ts', import.meta.url), 'utf8');
  const js = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(js, {
    exports,
    Blob,
    URL: browser.URL,
    document: browser.document,
    window: browser.window,
    require(name) {
      if (name === '../supabaseClient') return { supabase: { rpc: async (method) => {
        assert.equal(method, 'export_finance_backup');
        return result;
      } } };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return exports;
}

test('finance backup preserves raw JSON and includes both tables in the download', async () => {
  const json = '{"format":"pcg-finance-backup","version":1,"exported_at":"2026-12-19T00:00:00Z","tables":{"finance_entries":[{"id":"f1","large_value":12345678901234567890}],"contributions":[{"id":"c1"}]}}';
  let blob;
  let filename;
  let clicked = false;
  let revoked = false;
  const browser = {
    URL: { createObjectURL(value) { blob = value; return 'blob:backup'; }, revokeObjectURL() { revoked = true; } },
    document: {
      body: { appendChild() {} },
      createElement() { return { click() { clicked = true; }, remove() {}, set download(value) { filename = value; } }; },
    },
    window: { setTimeout(callback) { callback(); } },
  };
  const api = loadBackup({ data: json, error: null }, browser);
  const backup = await api.fetchFinanceBackup();
  assert.equal(backup.financeCount, 1);
  assert.equal(backup.contributionCount, 1);
  api.downloadFinanceBackup(backup);
  assert.equal(await blob.text(), json);
  assert.match(filename, /^finance-backup-.*\.json$/);
  assert.equal(clicked, true);
  assert.equal(revoked, true);
});

test('finance backup reports database errors and rejects incomplete or malformed responses', async () => {
  await assert.rejects(loadBackup({ data: null, error: { message: 'Not authorized' } }).fetchFinanceBackup(), /Not authorized/);
  await assert.rejects(loadBackup({ data: '{', error: null }).fetchFinanceBackup(), /malformed/);
  const incomplete = JSON.stringify({ format: 'pcg-finance-backup', version: 1, exported_at: '2026-12-19', tables: { finance_entries: [] } });
  await assert.rejects(loadBackup({ data: incomplete, error: null }).fetchFinanceBackup(), /missing a table/);
});
