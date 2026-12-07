import { supabase } from './supabaseClient';

type SyncMember = Record<string, unknown> & { id: string };

/** Syncs a saved member through the server relay and requires a confirmed response. */
export async function syncToGoogleSheet(
  action: 'create' | 'update' | 'delete',
  memberData: SyncMember,
  originalMember?: SyncMember | null,
): Promise<void> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!data.session?.access_token) throw new Error('Your session has expired.');

  const original = originalMember ?? memberData;
  const response = await fetch('/api/sheet-sync', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${data.session.access_token}`,
    },
    body: JSON.stringify({
      operation: action,
      matchEmail: original.email || memberData.email || '',
      matchPhone: original.mobile_phone || original.phone_number || memberData.mobile_phone || memberData.phone_number || '',
      matchFirst: original.first_name || memberData.first_name || '',
      matchLast: original.surname || original.last_name || memberData.surname || memberData.last_name || '',
      payload: action === 'delete' ? { id: memberData.id } : memberData,
    }),
  });
  if (!response.ok) {
    throw new Error(`Google Sheets sync failed (HTTP ${response.status}).`);
  }
  const result: unknown = await response.json();
  if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) {
    throw new Error('Google Sheets did not confirm the sync.');
  }
}
