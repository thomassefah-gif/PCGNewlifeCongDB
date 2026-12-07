import { createClient } from '@supabase/supabase-js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, message: 'Method not allowed' });

  const url = process.env.VITE_SUPABASE_URL?.trim().replace(/\/rest\/v1\/?$/, '');
  const key = process.env.VITE_SUPABASE_ANON_KEY?.trim();
  const sheetUrl = process.env.GOOGLE_SHEET_WEBHOOK_URL?.trim();
  const secret = process.env.GOOGLE_SHEET_SYNC_SECRET;
  if (!url || !key || !sheetUrl || !secret) {
    console.error('Google Sheets sync server configuration is incomplete.');
    return res.status(503).json({ ok: false, message: 'Sync is not configured' });
  }

  const token = /^Bearer (.+)$/i.exec(req.headers.authorization || '')?.[1];
  if (!token) return res.status(401).json({ ok: false, message: 'Authentication required' });
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  try {
    const { data: auth, error: authError } = await client.auth.getUser(token);
    if (authError || !auth.user) return res.status(401).json({ ok: false, message: 'Invalid session' });
    const { data: profile, error: profileError } = await client.from('profiles')
      .select('role,is_active').eq('id', auth.user.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile?.is_active || !['admin', 'user'].includes(profile.role)) {
      return res.status(403).json({ ok: false, message: 'Insufficient permissions' });
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || !['create', 'update', 'delete'].includes(body.operation) ||
        !body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload) ||
        typeof body.payload.id !== 'string' || !body.payload.id.trim() ||
        Object.keys(body.payload).some((key) => !/^[a-z][a-z0-9_]*$/.test(key))) {
      return res.status(400).json({ ok: false, message: 'Invalid sync request' });
    }
    if (body.operation === 'delete' && profile.role !== 'admin') {
      return res.status(403).json({ ok: false, message: 'Insufficient permissions' });
    }

    const upstream = await fetch(sheetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'app',
        action: 'app_sync',
        secret,
        operation: body.operation,
        matchEmail: body.matchEmail,
        matchPhone: body.matchPhone,
        matchFirst: body.matchFirst,
        matchLast: body.matchLast,
        payload: body.payload,
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (!upstream.ok) throw new Error(`Apps Script returned HTTP ${upstream.status}`);
    const result = await upstream.json();
    if (result?.ok !== true || result.protocol !== 'app-sync-v1' || result.action !== body.operation) {
      console.error('Apps Script did not confirm the requested sync.');
      return res.status(502).json({ ok: false, message: 'Google Sheets did not confirm the sync' });
    }
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Google Sheets relay failed:', error instanceof Error ? error.message : String(error));
    return res.status(502).json({ ok: false, message: 'Google Sheets sync failed' });
  }
}
