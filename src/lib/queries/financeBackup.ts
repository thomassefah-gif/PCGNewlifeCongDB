import { supabase } from '../supabaseClient';

export interface FinanceBackup {
  json: string;
  financeCount: number;
  contributionCount: number;
}

export async function fetchFinanceBackup(): Promise<FinanceBackup> {
  const { data, error } = await supabase.rpc('export_finance_backup');
  if (error) throw new Error(error.message || error.details || String(error));
  if (typeof data !== 'string') throw new Error('The database returned an invalid finance backup.');

  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    throw new Error('The database returned malformed backup JSON.');
  }
  if (!value || typeof value !== 'object') throw new Error('The finance backup is incomplete.');
  const backup = value as Record<string, unknown>;
  if (backup.format !== 'pcg-finance-backup' || backup.version !== 1
    || typeof backup.exported_at !== 'string'
    || !backup.tables || typeof backup.tables !== 'object') {
    throw new Error('The finance backup has an unsupported format.');
  }
  const tables = backup.tables as Record<string, unknown>;
  if (!Array.isArray(tables.finance_entries) || !Array.isArray(tables.contributions)) {
    throw new Error('The finance backup is missing a table.');
  }
  return { json: data, financeCount: tables.finance_entries.length, contributionCount: tables.contributions.length };
}

export function downloadFinanceBackup(backup: FinanceBackup): void {
  const blob = new Blob([backup.json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `finance-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
