import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

const PIN_SALT = 'OreDara_Wedding_2026_Salt_';
const ADMIN_CONFIG_ROW_ID = '00000000-0000-0000-0000-000000000002';

function sha256Pin(pin: string): string {
  return crypto.createHash('sha256').update(PIN_SALT + pin.trim()).digest('hex');
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method=== 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { pinHash, action, payload } = req.body;

  const ip = req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || '127.0.0.1';
  const rateLimitKey = `ratelimit:admin:${ip}`;

  const kvUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const kvToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

  // Check rate limit if KV/Upstash is configured
  if (kvUrl && kvToken) {
    try {
      const { createClient } = require('@vercel/kv');
      const kv = createClient({ url: kvUrl, token: kvToken });
      const attempts = (await kv.get(rateLimitKey)) || 0;
      if (attempts >= 10) {
        return res.status(429).json({ error: 'Too many attempts. Security lockout active for 5 minutes.' });
      }
    } catch (e) {
      console.warn('KV rate limiting failed, bypassing:', e);
    }
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || 'https://rmgrhxvbxwdpctvegppb.supabase.co';
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || 'sb_publishable_J6uMcF72NX9RctyJvc-L_A_C9KBhVa3';

  // Prefer valid service role key, but if missing or invalid JWT, fallback to working anon key
  let serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey || serviceRoleKey.startsWith('eyJ')) {
    serviceRoleKey = anonKey;
  }

  // Verify the PIN hash securely on the server (built-in + cloud-synced custom admins & PIN overrides)
  const defaultRolePins: Record<string, string> = {
    ore: '1999',
    dara: '2003',
    groomsfamily: '1972',
    bridesfamily: '1975',
    custom1964: '1964',
  };

  const validHashes: Record<string, string> = {};
  for (const [r, p] of Object.entries(defaultRolePins)) {
    validHashes[sha256Pin(p)] = r;
  }

  let role = validHashes[pinHash];

  // Only query cloud-stored admin config if PIN is not a built-in default (or if action is verifyPin)
  if (!role || action === 'verifyPin') {
    try {
      const authClient = createClient(supabaseUrl, serviceRoleKey);
      const { data: cfgRow } = await authClient
        .from('wishlist_items')
        .select('description')
        .eq('id', ADMIN_CONFIG_ROW_ID)
        .maybeSingle();

      if (cfgRow?.description) {
        const parsed = JSON.parse(cfgRow.description);
        const pinsMap: Record<string, string> = parsed.pins || {};
        const customRoles: Array<{ role: string; defaultPin?: string }> = parsed.customRoles || [];
        const removedRoles: string[] = parsed.removedRoles || [];

        const dynamicHashes: Record<string, string> = {};
        for (const [r, defaultPin] of Object.entries(defaultRolePins)) {
          if (removedRoles.includes(r)) continue;
          const activePin = pinsMap[r] || defaultPin;
          dynamicHashes[sha256Pin(activePin)] = r;
        }
        for (const cr of customRoles) {
          if (!cr?.role || removedRoles.includes(cr.role)) continue;
          const activePin = pinsMap[cr.role] || cr.defaultPin || '';
          if (/^\d{4}$/.test(activePin)) {
            dynamicHashes[sha256Pin(activePin)] = cr.role;
          }
        }
        role = dynamicHashes[pinHash];
      }
    } catch (e) {
      console.warn('Cloud admin config auth lookup fallback to defaults:', e);
    }
  }

  if (!role) {
    // Record failed attempt
    if (kvUrl && kvToken) {
      try {
        const { createClient } = require('@vercel/kv');
        const kv = createClient({ url: kvUrl, token: kvToken });
        const attempts = await kv.incr(rateLimitKey);
        if (attempts === 1) await kv.expire(rateLimitKey, 300); // 5 mins
      } catch (e) {}
    }
    return res.status(401).json({ error: 'Unauthorized' });
  }

  // Reset rate limit on success
  if (kvUrl && kvToken) {
    try {
      const { createClient } = require('@vercel/kv');
      const kv = createClient({ url: kvUrl, token: kvToken });
      await kv.del(rateLimitKey);
    } catch (e) {}
  }

  if (action === 'verifyPin') {
    return res.status(200).json({ success: true, data: { role } });
  }

  const executeQuery = async (client: any) => {
    switch (action) {
      case 'getStoredRsvps':
        return client.from('rsvps').select('*').order('created_at', { ascending: false });
      case 'bulkInsertRsvps':
        return client.from('rsvps').insert(payload.rows).select();
      case 'deleteRsvp':
        return client.from('rsvps').delete().eq('id', payload.id);
      case 'getStoredGiftPledgesAdmin':
        return client.from('gift_pledges').select('*').order('created_at', { ascending: false });
      case 'deleteGiftPledge':
        return client.from('gift_pledges').delete().eq('id', payload.id);
      case 'getInviteCodes':
        return client.from('invite_codes').select('*').order('created_at', { ascending: false });
      case 'generateInviteCode':
        return client.from('invite_codes').upsert([payload.code], { onConflict: 'code', ignoreDuplicates: true }).select().single();
      case 'bulkGenerateInviteCodes':
        return client.from('invite_codes').upsert(payload.codes, { onConflict: 'code', ignoreDuplicates: true }).select();
      case 'deleteInviteCodes':
        return client.from('invite_codes').delete().in('id', payload.ids);
      case 'markInviteCodeAsShared':
        return client.from('invite_codes').update({ is_shared: true }).eq('id', payload.id);
      case 'unmarkInviteCodeAsShared':
        return client.from('invite_codes').update({ is_shared: false }).eq('id', payload.id);
      case 'resetInviteCode':
        return client.from('invite_codes').update({ is_used: false, used_by: null, is_shared: false }).eq('id', payload.id);
      case 'reallocateInviteCode': {
        const { data: existing } = await client.from('invite_codes').select('code');
        const set = new Set((existing || []).map((c: any) => c.code));
        let newCode = '';
        while (true) {
          newCode = Math.floor(10000 + Math.random() * 90000).toString();
          if (!set.has(newCode)) break;
        }

        if (payload.id) {
          const updateRes = await client
            .from('invite_codes')
            .update({
              code: newCode,
              created_by: payload.createdBy || 'ore',
              is_used: false,
              used_by: null,
              is_shared: false
            })
            .eq('id', payload.id)
            .select()
            .maybeSingle();

          if (updateRes.data) return updateRes;
        }

        return client
          .from('invite_codes')
          .insert([{ code: newCode, created_by: payload.createdBy || 'ore', is_used: false, is_shared: false }])
          .select()
          .single();
      }
      case 'bulkMakeCodesAvailable':
        return client.from('invite_codes').update({ is_shared: false }).in('id', payload.ids);
      case 'saveWishlistItem':
        return client.from('wishlist_items').upsert([payload.item]).select().single();
      case 'deleteWishlistItem':
        return client.from('wishlist_items').delete().eq('id', payload.id);
      default:
        throw new Error('Unknown action');
    }
  };

  try {
    let supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
    let { data, error } = await executeQuery(supabaseAdmin);

    // If initial query fails with invalid API key, retry with anon key fallback
    if (error && (error.message?.includes('Invalid API key') || error.code === 'PGRST301')) {
      console.warn('Admin DB: Retrying query with anon key fallback');
      const fallbackClient = createClient(supabaseUrl, anonKey);
      ({ data, error } = await executeQuery(fallbackClient));
    }

    if (error) {
      console.error('Supabase admin error:', error);
      return res.status(500).json({ error: error.message });
    }
    
    return res.status(200).json({ success: true, data });
  } catch (err: any) {
    console.error('Admin DB error:', err);
    return res.status(500).json({ error: err.message });
  }
}
