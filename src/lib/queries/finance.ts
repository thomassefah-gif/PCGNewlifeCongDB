import { logAuditEvent } from './auditlogs';
import { supabase } from '../supabaseClient';
import { decodeFinancePayload } from '../financeCalculations';
import { createSheetFinanceRecord, validateFinanceSheet } from '../financeSheets';
import type { FinanceRecord, FinanceRecordType, NewFinanceRecord } from '../../types/finance';

function toError(error: { message?: string; details?: string }): Error {
  return new Error(error.message || error.details || String(error));
}

function normalizeFinanceRecord(value: unknown): FinanceRecord {
  if (!value || typeof value !== 'object') throw new Error('Finance record returned from the database is invalid.');
  const row = value as Record<string, unknown>;
  const types: FinanceRecordType[] = ['sunday_cash', 'welfare', 'harvest', 'day_born', 'tithe'];
  if (typeof row.record_type !== 'string' || !types.includes(row.record_type as FinanceRecordType)) {
    throw new Error('Finance record has an unsupported record type.');
  }
  const type = row.record_type as FinanceRecordType;
  const payload = decodeFinancePayload(type, row.payload);
  if (!payload || typeof row.id !== 'string' || typeof row.event_date !== 'string'
    || typeof row.title !== 'string' || typeof row.created_at !== 'string'
    || typeof row.updated_at !== 'string'
    || (row.created_by !== null && typeof row.created_by !== 'string')) {
    throw new Error('Finance record returned from the database is incomplete or malformed.');
  }
  if ('sheet' in payload && payload.sheet !== undefined) {
    const sheet = validateFinanceSheet(payload.sheet);
    if (sheet.kind !== type) throw new Error('Finance sheet type does not match the record type.');
    const expected = createSheetFinanceRecord(sheet, row.event_date, row.title, payload.notes).payload;
    const stable = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(stable);
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stable(item)]));
      }
      return value;
    };
    if (JSON.stringify(stable(payload)) !== JSON.stringify(stable(expected))) {
      throw new Error('Finance sheet data does not match its saved totals. Contact an administrator.');
    }
  }
  return {
    id: row.id,
    record_type: type,
    event_date: row.event_date,
    title: row.title,
    payload,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  } as FinanceRecord;
}

export async function fetchFinanceRecords(type?: FinanceRecordType): Promise<FinanceRecord[]> {
  const pageSize = 1000;
  const rows: FinanceRecord[] = [];
  for (let start = 0; ; start += pageSize) {
    let query = supabase.from('finance_entries').select('*')
      .order('event_date', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(start, start + pageSize - 1);
    if (type) query = query.eq('record_type', type);
    const { data, error } = await query;
    if (error) throw toError(error);
    const page = data ?? [];
    rows.push(...page.map(normalizeFinanceRecord));
    if (page.length < pageSize) break;
  }
  return rows;
}

export async function createFinanceRecord(input: NewFinanceRecord, userId: string | null): Promise<FinanceRecord> {
  const { data, error } = await supabase.from('finance_entries')
    .insert({ ...input, created_by: userId })
    .select('*')
    .single();
  if (error) throw toError(error);
  const created = normalizeFinanceRecord(data);
  await logAuditEvent({
    action: 'create',
    entity_type: 'finance_entry',
    entity_id: created.id,
    entity_label: created.title,
    changes: { record_type: created.record_type, event_date: created.event_date },
  });
  return created;
}

export async function updateFinanceRecord(id: string, input: NewFinanceRecord): Promise<FinanceRecord> {
  const { data, error } = await supabase.from('finance_entries')
    .update({ ...input, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw toError(error);
  const updated = normalizeFinanceRecord(data);
  await logAuditEvent({
    action: 'update',
    entity_type: 'finance_entry',
    entity_id: updated.id,
    entity_label: updated.title,
    changes: { record_type: updated.record_type, event_date: updated.event_date },
  });
  return updated;
}

export async function deleteFinanceRecord(id: string): Promise<void> {
  const { error } = await supabase.from('finance_entries').delete().eq('id', id);
  if (error) throw toError(error);
  await logAuditEvent({ action: 'delete', entity_type: 'finance_entry', entity_id: id });
}
