import { RsvpSubmission, GiftPledge, WishlistItem, AdminRoleConfig } from '../types';
import { supabase } from './supabase';
import { INITIAL_ADMIN_ROLES, saveCustomPin } from '../config/adminConfig';

const SYSTEM_CONFIG_IDS = new Set([
  '00000000-0000-0000-0000-000000000001', // __APP_INVITATION_POSTERS__
  '00000000-0000-0000-0000-000000000002', // __APP_ADMIN_CONFIG__
  '00000000-0000-0000-0000-000000000003', // __APP_ADMIN_META__
]);
const ADMIN_CONFIG_ROW_ID = '00000000-0000-0000-0000-000000000002';
const ADMIN_META_ROW_ID = '00000000-0000-0000-0000-000000000003';
const LOCAL_ADMIN_CONFIG_KEY = 'ore_dara_admin_config_v1';
const LOCAL_ADMIN_META_KEY = 'ore_dara_admin_meta_v1';

const USER_RSVP_KEY = 'ore_dara_user_active_rsvp';
const REMINDERS_STORAGE_KEY = 'ore_dara_wedding_gift_reminders'; // We can keep reminders local for bell icon state, or fetch from DB. Let's fetch from DB.

// --- CSV Security ---
// Prevents spreadsheet formula injection (e.g. =CMD|' /C calc'!A0) by prefixing
// dangerous leading characters with a single quote, which Excel/Sheets treat as text.
function sanitizeCsvCell(val: string): string {
  if (/^[=+\-@]/.test(val)) return `'${val}`;
  return val;
}

// --- Helper for Backend Admin Proxy ---
async function adminDb(action: string, payload: any = {}) {
  const pinHash = localStorage.getItem('admin_pin_hash');
  if (!pinHash) throw new Error('Not authenticated');

  const res = await fetch('/api/admin-db', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pinHash, action, payload })
  });

  const json = await res.json();
  if (!res.ok) throw new Error(json.error || 'Admin request failed');
  return json.data;
}

// --- RSVPs ---

export async function getStoredRsvps(): Promise<RsvpSubmission[]> {
  const meta = await getAdminMetaFromCloud();
  const mapRow = (row: any): RsvpSubmission => {
    const checkIn = meta.checkIns[row.id];
    return {
      id: row.id,
      firstName: row.first_name || (row.full_name ? row.full_name.split(' ')[0] : ''),
      lastName: row.last_name || (row.full_name ? row.full_name.substring(row.full_name.indexOf(' ') + 1) : ''),
      email: row.email,
      attendance: row.attendance as 'yes' | 'no',
      relation: row.relation,
      message: row.message,
      submittedAt: row.created_at,
      isCheckedIn: Boolean(checkIn?.isCheckedIn),
      checkedInAt: checkIn?.checkedInAt,
      category: meta.guestCategories?.[row.id] || undefined,
    };
  };

  try {
    const data = await adminDb('getStoredRsvps');
    return (data || []).map(mapRow);
  } catch (error) {
    console.warn('adminDb getStoredRsvps failed, trying direct Supabase fallback:', error);
    try {
      const { data, error: sbError } = await supabase.from('rsvps').select('*').order('created_at', { ascending: false });
      if (sbError) throw sbError;
      return (data || []).map(mapRow);
    } catch (fallbackErr) {
      console.error('Error fetching RSVPs:', fallbackErr);
      return [];
    }
  }
}

export async function saveRsvp(submission: Omit<RsvpSubmission, 'id' | 'submittedAt'>): Promise<RsvpSubmission> {
  const payload: any = {
    first_name: submission.firstName,
    last_name: submission.lastName,
    full_name: `${submission.firstName} ${submission.lastName}`.trim(),
    email: submission.email,
    attendance: submission.attendance,
    relation: submission.relation,
    message: submission.message
  };

  const { data, error } = await supabase
    .from('rsvps')
    .insert([payload])
    .select()
    .single();

  if (error) {
    console.error('Error saving RSVP:', error);
    throw error;
  }

  const savedRsvp: RsvpSubmission = {
    id: data.id,
    firstName: data.first_name || submission.firstName,
    lastName: data.last_name || submission.lastName,
    email: data.email,
    attendance: data.attendance as 'yes' | 'no',
    relation: data.relation,
    message: data.message,
    submittedAt: data.created_at
  };

  // Keep local session active
  localStorage.setItem(USER_RSVP_KEY, JSON.stringify(savedRsvp));
  
  return savedRsvp;
}

export async function deleteRsvp(id: string): Promise<void> {
  try {
    await adminDb('deleteRsvp', { id });
  } catch (e) {
    await supabase.from('rsvps').delete().eq('id', id);
  }
}

export async function bulkSaveManualRsvps(
  entries: Array<{ firstName: string; lastName: string; relation: string; message?: string }>
): Promise<RsvpSubmission[]> {
  if (!entries.length) return [];

  const rows = entries.map((e) => {
    const fn = e.firstName.trim();
    const ln = e.lastName.trim();
    return {
      first_name: fn,
      last_name: ln,
      full_name: `${fn} ${ln}`.trim(),
      email: '',
      attendance: 'yes',
      relation: e.relation,
      message: e.message?.trim() || '',
    };
  });

  const mapInserted = (data: any[]): RsvpSubmission[] =>
    (data || []).map((row: any) => ({
      id: row.id,
      firstName: row.first_name || '',
      lastName: row.last_name || '',
      email: row.email || undefined,
      attendance: (row.attendance as 'yes' | 'no') || 'yes',
      relation: row.relation,
      message: row.message,
      submittedAt: row.created_at || new Date().toISOString(),
      isCheckedIn: false,
    }));

  try {
    const data = await adminDb('bulkInsertRsvps', { rows });
    return mapInserted(data || []);
  } catch (err) {
    console.warn('adminDb bulkInsertRsvps failed, using direct Supabase fallback:', err);
    const { data, error } = await supabase.from('rsvps').insert(rows).select();
    if (error) throw error;
    return mapInserted(data || []);
  }
}

export function getUserActiveRsvp(): RsvpSubmission | null {
  try {
    const raw = localStorage.getItem(USER_RSVP_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

export function clearUserActiveRsvp(): void {
  localStorage.removeItem(USER_RSVP_KEY);
}

export async function exportRsvpsCsv(): Promise<void> {
  const rsvps = await getStoredRsvps();
  if (rsvps.length === 0) {
    console.warn('No RSVPs recorded yet.');
    return;
  }

  const headers = ['ID', 'First Name', 'Last Name', 'Email', 'Attendance', 'Connection', 'Message', 'Submitted At'];
  const rows = rsvps.map(r => [
    `"${r.id}"`,
    `"${sanitizeCsvCell(r.firstName).replace(/"/g, '""')}"`,
    `"${sanitizeCsvCell(r.lastName).replace(/"/g, '""')}"`,
    `"${sanitizeCsvCell(r.email || '').replace(/"/g, '""')}"`,
    `"${r.attendance === 'yes' ? 'Attending' : 'Declined'}"`,
    `"${sanitizeCsvCell(r.relation || '').replace(/"/g, '""')}"`,
    `"${sanitizeCsvCell(r.message || '').replace(/"/g, '""')}"`,
    `"${new Date(r.submittedAt).toLocaleString()}"`,
  ]);

  const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement('a');
  link.setAttribute('href', encodedUri);
  link.setAttribute('download', `Ore_Dara_Wedding_Guestlist_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// --- Gift Pledges ---

// Public-safe version — used by the public /wishlist page.
// Deliberately omits giver_email and giver_note so private contact details
// never reach a visitor's browser via DevTools / network inspection.
export async function getStoredGiftPledges(): Promise<GiftPledge[]> {
  const { data, error } = await supabase
    .from('gift_pledges')
    .select('id, item_id, item_name, amount, giver_name, created_at')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching pledges:', error);
    return [];
  }

  return (data || []).map(row => ({
    id: row.id,
    itemId: row.item_id,
    itemName: row.item_name,
    amount: row.amount,
    giverName: row.giver_name,
    giverEmail: '',    // intentionally blank for public callers
    giverNote: '',     // intentionally blank for public callers
    pledgedAt: row.created_at
  }));
}

// Admin-only version — full data including email and private notes.
// Only called from AdminModal.tsx (behind the admin PIN gate).
export async function getStoredGiftPledgesAdmin(): Promise<GiftPledge[]> {
  try {
    const data = await adminDb('getStoredGiftPledgesAdmin');
    return (data || []).map((row: any) => {
      let relation = row.relation;
      let note = row.giver_note || '';
      if (!relation && note.startsWith('[Relation:')) {
        const match = note.match(/^\[Relation:\s*([^\]]+)\]\s*(.*)$/);
        if (match) {
          relation = match[1];
          note = match[2];
        }
      }

      return {
        id: row.id,
        itemId: row.item_id,
        itemName: row.item_name,
        amount: row.amount,
        giverName: row.giver_name,
        giverEmail: row.giver_email,
        giverNote: note,
        giverRelation: relation,
        pledgedAt: row.created_at
      };
    });
  } catch (error) {
    console.warn('adminDb getStoredGiftPledgesAdmin failed, trying direct Supabase fallback:', error);
    try {
      const { data, error: sbError } = await supabase.from('gift_pledges').select('*').order('created_at', { ascending: false });
      if (sbError) throw sbError;
      return (data || []).map((row: any) => {
        let relation = row.relation;
        let note = row.giver_note || '';
        if (!relation && note.startsWith('[Relation:')) {
          const match = note.match(/^\[Relation:\s*([^\]]+)\]\s*(.*)$/);
          if (match) {
            relation = match[1];
            note = match[2];
          }
        }

        return {
          id: row.id,
          itemId: row.item_id,
          itemName: row.item_name,
          amount: row.amount,
          giverName: row.giver_name,
          giverEmail: row.giver_email,
          giverNote: note,
          giverRelation: relation,
          pledgedAt: row.created_at
        };
      });
    } catch (fallbackErr) {
      console.error('Error fetching pledges (admin):', fallbackErr);
      return [];
    }
  }
}

export async function saveGiftPledge(pledge: Omit<GiftPledge, 'id' | 'pledgedAt'>): Promise<GiftPledge> {
  const insertPayload: any = {
    item_id: pledge.itemId,
    item_name: pledge.itemName,
    amount: pledge.amount,
    giver_name: pledge.giverName,
    giver_email: pledge.giverEmail,
    giver_note: pledge.giverNote
  };
  if (pledge.giverRelation) {
    insertPayload.relation = pledge.giverRelation;
  }

  let data: any = null;
  const res = await supabase
    .from('gift_pledges')
    .insert([insertPayload])
    .select()
    .single();

  if (res.error) {
    console.warn('Attempting fallback save for gift pledge without relation column...', res.error);
    const noteWithRelation = pledge.giverRelation 
      ? `[Relation: ${pledge.giverRelation}] ${pledge.giverNote || ''}`.trim()
      : pledge.giverNote;

    const retry = await supabase
      .from('gift_pledges')
      .insert([
        {
          item_id: pledge.itemId,
          item_name: pledge.itemName,
          amount: pledge.amount,
          giver_name: pledge.giverName,
          giver_email: pledge.giverEmail,
          giver_note: noteWithRelation
        }
      ])
      .select()
      .single();

    if (retry.error) {
      console.error('Error saving pledge:', retry.error);
      throw retry.error;
    }
    data = retry.data;
  } else {
    data = res.data;
  }

  const result = {
    id: data.id,
    itemId: data.item_id,
    itemName: data.item_name,
    amount: data.amount,
    giverName: data.giver_name,
    giverEmail: data.giver_email,
    giverNote: pledge.giverNote,
    giverRelation: pledge.giverRelation,
    pledgedAt: data.created_at
  };

  // Notify Master Admins
  try {
    fetch('/api/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: ['oreokunade@gmail.com', 'saoluwadara@gmail.com'],
        subject: `New Gift Received: ${result.itemName}`,
        html: `
          <h2>New Gift Pledge!</h2>
          <p><strong>Item:</strong> ${result.itemName}</p>
          <p><strong>Amount:</strong> ₦${result.amount.toLocaleString()}</p>
          <p><strong>From:</strong> ${result.giverName} (${result.giverEmail})</p>
          <p><strong>Note:</strong> ${result.giverNote || 'None'}</p>
        `
      })
    }).catch(console.error);
  } catch (err) {
    console.error('Failed to queue admin notification:', err);
  }

  // Clear matching items from local reminder storage
  try {
    const raw = localStorage.getItem(REMINDERS_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      const filtered = arr.filter((r: any) => r.itemId !== pledge.itemId);
      localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(filtered));
    }
  } catch(e) {}

  return result;
}

export async function deleteGiftPledge(id: string): Promise<void> {
  try {
    await adminDb('deleteGiftPledge', { id });
  } catch (e) {
    await supabase.from('gift_pledges').delete().eq('id', id);
  }
}

export async function exportGiftPledgesCsv(): Promise<void> {
  // Use admin version so the export includes emails and notes (admin-only action)
  const pledges = await getStoredGiftPledgesAdmin();
  if (pledges.length === 0) {
    console.warn('No item gift payments recorded yet.');
    return;
  }

  const headers = ['Pledge ID', 'Item ID', 'Item Name', 'Amount (NGN)', 'Giver Name', 'Giver Email', 'Relationship', 'Message', 'Date'];
  const rows = pledges.map(p => [
    `"${p.id}"`,
    `"${sanitizeCsvCell(p.itemId).replace(/"/g, '""')}"`,
    `"${sanitizeCsvCell(p.itemName).replace(/"/g, '""')}"`,
    `"${p.amount}"`,
    `"${sanitizeCsvCell(p.giverName).replace(/"/g, '""')}"`,
    `"${sanitizeCsvCell(p.giverEmail || '').replace(/"/g, '""')}"`,
    `"${sanitizeCsvCell(p.giverRelation || '').replace(/"/g, '""')}"`,
    `"${sanitizeCsvCell(p.giverNote || '').replace(/"/g, '""')}"`,
    `"${new Date(p.pledgedAt).toLocaleString()}"`,
  ]);

  const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement('a');
  link.setAttribute('href', encodedUri);
  link.setAttribute('download', `Ore_Dara_Wedding_GiftPledges_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// --- Gift Reminders / Reservations ---

export interface GiftReminder {
  id: string;
  itemId: string;
  itemName: string;
  itemPrice: string;
  email: string;
  reservedByName?: string;
  relation?: string;
  isAnonymous?: boolean;
  remindDate: string; // ISO date string (5 days after reservation)
  expiresAt: string; // ISO date string (7 days after reservation)
  createdAt: string;
}

export async function getStoredReminders(): Promise<GiftReminder[]> {
  const { data, error } = await supabase
    .from('gift_reminders')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching reminders:', error);
    return [];
  }

  const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

  // Sync with localStorage for any fallback names
  let localFallback: any[] = [];
  try {
    const raw = localStorage.getItem(REMINDERS_STORAGE_KEY);
    if (raw) localFallback = JSON.parse(raw);
  } catch(e) {}

  return (data || []).map(row => {
    const createdTime = new Date(row.created_at).getTime();
    const expiresAt = new Date(createdTime + ONE_WEEK_MS).toISOString();
    
    // Look for fallback name/anonymity in local storage just in case DB doesn't have it
    const localMatch = localFallback.find((l: any) => l.itemId === row.item_id);

    return {
      id: row.id,
      itemId: row.item_id,
      itemName: row.item_name,
      itemPrice: '',
      email: row.email,
      reservedByName: row.reserved_by_name || (localMatch ? localMatch.reservedByName : undefined),
      relation: row.relation || (localMatch ? localMatch.relation : undefined),
      isAnonymous: row.is_anonymous !== undefined ? row.is_anonymous : (localMatch ? localMatch.isAnonymous : false),
      remindDate: row.remind_date,
      expiresAt: expiresAt,
      createdAt: row.created_at
    };
  });
}

export async function getActiveReservations(): Promise<GiftReminder[]> {
  // Query ONLY non-sensitive columns from Supabase so emails are never transferred over the wire to public visitors
  const [{ data, error }, { data: pledgesData }] = await Promise.all([
    supabase
      .from('gift_reminders')
      .select('id, item_id, item_name, is_anonymous, reserved_by_name, remind_date, created_at')
      .order('created_at', { ascending: false }),
    supabase
      .from('gift_pledges')
      .select('item_id, item_name')
  ]);

  if (error) {
    console.error('Error fetching public reservations:', error);
    return [];
  }

  const paidIds = new Set((pledgesData || []).map((p: any) => p.item_id));
  const paidNames = new Set((pledgesData || []).map((p: any) => (p.item_name || '').toLowerCase().trim()));

  const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  const now = Date.now();

  return (data || [])
    .filter(row => {
      // Exclude if already paid/pledged
      if (paidIds.has(row.item_id) || paidNames.has((row.item_name || '').toLowerCase().trim())) {
        return false;
      }
      const createdTime = new Date(row.created_at).getTime();
      return (createdTime + ONE_WEEK_MS) > now;
    })
    .map(row => {
      const createdTime = new Date(row.created_at).getTime();
      const expiresAt = new Date(createdTime + ONE_WEEK_MS).toISOString();
      return {
        id: row.id,
        itemId: row.item_id,
        itemName: row.item_name,
        itemPrice: '',
        email: '', // Never queried or exposed to the public page
        reservedByName: row.is_anonymous ? undefined : (row.reserved_by_name || undefined),
        isAnonymous: !!row.is_anonymous,
        remindDate: row.remind_date,
        expiresAt: expiresAt,
        createdAt: row.created_at
      };
    });
}

export async function saveReminder(reminder: {
  itemId: string;
  itemName: string;
  itemPrice?: string;
  email: string;
  guestName: string;
  relation?: string;
  isAnonymous?: boolean;
}): Promise<GiftReminder> {
  const now = new Date();
  // Reminder is scheduled 5 days from now (2 days before the 7-day expiration)
  const remindDate = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  // Reservation expires 7 days (1 week) from now
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

  let insertedData: any = null;

  // Try to insert with reserved_by_name, relation, and is_anonymous column
  const initialPayload: any = {
    item_id: reminder.itemId,
    item_name: reminder.itemName,
    email: reminder.email,
    remind_date: remindDate,
    reserved_by_name: reminder.guestName,
    is_anonymous: !!reminder.isAnonymous
  };
  if (reminder.relation) {
    initialPayload.relation = reminder.relation;
  }

  const { data, error } = await supabase
    .from('gift_reminders')
    .insert([initialPayload])
    .select()
    .single();

  if (error) {
    // If it's a column missing error, retry with fallbacks
    console.warn('Supabase missing relation, is_anonymous or reserved_by_name column. Using fallback...', error);
    const retryPayload: any = {
      item_id: reminder.itemId,
      item_name: reminder.itemName,
      email: reminder.email,
      remind_date: remindDate
    };
    if (!error.message?.includes('reserved_by_name')) {
      retryPayload.reserved_by_name = reminder.guestName;
    }
    if (!error.message?.includes('is_anonymous')) {
      retryPayload.is_anonymous = !!reminder.isAnonymous;
    }

    const retry = await supabase
      .from('gift_reminders')
      .insert([retryPayload])
      .select()
      .single();
    
    if (retry.error) {
      throw retry.error;
    }
    insertedData = retry.data;
  } else {
    insertedData = data;
  }

  // Also keep it locally so the reserved status updates instantly on this device
  try {
    const raw = localStorage.getItem(REMINDERS_STORAGE_KEY);
    const local = raw ? JSON.parse(raw) : [];
    local.push({
      itemId: reminder.itemId,
      expiresAt: expiresAt,
      reservedByName: reminder.guestName,
      relation: reminder.relation,
      isAnonymous: !!reminder.isAnonymous
    });
    localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(local));
  } catch(e) {}

  const result = {
    id: insertedData.id,
    itemId: insertedData.item_id,
    itemName: insertedData.item_name,
    itemPrice: reminder.itemPrice || '',
    email: insertedData.email,
    reservedByName: insertedData.reserved_by_name || reminder.guestName,
    relation: insertedData.relation || reminder.relation,
    isAnonymous: insertedData.is_anonymous !== undefined ? insertedData.is_anonymous : !!reminder.isAnonymous,
    remindDate: insertedData.remind_date,
    expiresAt: expiresAt,
    createdAt: insertedData.created_at
  };

  // Notify Master Admins
  try {
    fetch('/api/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: ['oreokunade@gmail.com', 'saoluwadara@gmail.com'],
        subject: `New Gift Reservation: ${result.itemName}`,
        html: `
          <h2>New Gift Reservation!</h2>
          <p><strong>Item:</strong> ${result.itemName}</p>
          <p><strong>Reserved By:</strong> ${result.isAnonymous ? 'Anonymous' : result.reservedByName} (${result.email})</p>
          <p><strong>Expires At:</strong> ${new Date(result.expiresAt).toLocaleString()}</p>
        `
      })
    }).catch(console.error);
  } catch (err) {
    console.error('Failed to queue admin notification:', err);
  }

  return result;
}

export function getLocalReminders(): string[] {
  // Returns list of itemIds reminded locally to update UI sync
  try {
    const raw = localStorage.getItem(REMINDERS_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return arr.map((r: any) => r.itemId);
  } catch (e) {
    return [];
  }
}

export async function deleteReservation(id: string, itemId?: string): Promise<void> {
  const { error } = await supabase
    .from('gift_reminders')
    .delete()
    .eq('id', id);

  if (error) {
    console.error('Error deleting/releasing reservation:', error);
    throw error;
  }

  // Verify the row is actually gone (Supabase RLS can silently block deletes)
  const { data: checkData } = await supabase
    .from('gift_reminders')
    .select('id')
    .eq('id', id)
    .maybeSingle();

  if (checkData) {
    console.error('Reservation still exists after delete — RLS may be blocking. Row id:', id);
    throw new Error('Delete was blocked by database permissions. Please check your Supabase RLS policies.');
  }

  // Clear matching items from localStorage
  try {
    const raw = localStorage.getItem(REMINDERS_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      const filtered = itemId ? arr.filter((r: any) => r.itemId !== itemId) : arr;
      localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(filtered));
    }
  } catch(e) {}
}

// --- Wishlist Items ---

export async function getStoredWishlistItems(): Promise<WishlistItem[]> {
  const { data, error } = await supabase
    .from('wishlist_items')
    .select('*')
    .order('created_at', { ascending: true });

  if (error) {
    console.error('Error fetching wishlist items:', error);
    return [];
  }

  return (data || [])
    .filter((row: any) => !row.name?.startsWith('__APP_') && !SYSTEM_CONFIG_IDS.has(row.id))
    .map((row: any) => ({
    id: row.id,
    name: row.name,
    quantity: row.quantity,
    price: row.price,
    formattedPrice: row.formatted_price,
    category: row.category,
    image: row.image,
    description: row.description
  }));
}

export async function saveWishlistItem(item: Omit<WishlistItem, 'id' | 'isFunded' | 'fundedBy' | 'isReserved' | 'reservedUntil' | 'reservedByEmail' | 'reservedByName'>): Promise<WishlistItem> {
  const payload = {
    name: item.name,
    quantity: item.quantity,
    price: item.price,
    formatted_price: item.formattedPrice,
    category: item.category,
    image: item.image,
    description: item.description
  };
  try {
    const data = await adminDb('saveWishlistItem', { item: payload });
    return {
      id: data.id,
      name: data.name,
      quantity: data.quantity,
      price: data.price,
      formattedPrice: data.formatted_price,
      category: data.category,
      image: data.image,
      description: data.description
    };
  } catch {
    const { data, error } = await supabase.from('wishlist_items').upsert([payload]).select().single();
    if (error) throw error;
    return {
      id: data.id,
      name: data.name,
      quantity: data.quantity,
      price: data.price,
      formattedPrice: data.formatted_price,
      category: data.category,
      image: data.image,
      description: data.description
    };
  }
}

export async function deleteWishlistItem(id: string): Promise<void> {
  try {
    await adminDb('deleteWishlistItem', { id });
  } catch {
    await supabase.from('wishlist_items').delete().eq('id', id);
  }
}

export async function updateWishlistItem(item: Omit<WishlistItem, 'isFunded' | 'fundedBy' | 'isReserved' | 'reservedUntil' | 'reservedByEmail' | 'reservedByName'>): Promise<WishlistItem> {
  const payload = {
    id: item.id,
    name: item.name,
    quantity: item.quantity,
    price: item.price,
    formatted_price: item.formattedPrice,
    category: item.category,
    image: item.image,
    description: item.description
  };
  try {
    const data = await adminDb('saveWishlistItem', { item: payload });
    return {
      id: data.id,
      name: data.name,
      quantity: data.quantity,
      price: data.price,
      formattedPrice: data.formatted_price,
      category: data.category,
      image: data.image,
      description: data.description
    };
  } catch {
    const { data, error } = await supabase.from('wishlist_items').upsert([payload]).select().single();
    if (error) throw error;
    return {
      id: data.id,
      name: data.name,
      quantity: data.quantity,
      price: data.price,
      formattedPrice: data.formatted_price,
      category: data.category,
      image: data.image,
      description: data.description
    };
  }
}

// --- Invite Codes ---

export interface InviteCode {
  id: string;
  code: string;
  is_used: boolean;
  is_shared?: boolean;
  used_by?: string;
  assigned_to?: string;
  created_by?: string;
  created_at: string;
}

export async function generateInviteCode(createdBy: string = 'ore'): Promise<string> {
  try {
    const existingCodes: InviteCode[] = await adminDb('getInviteCodes');
    const existingSet = new Set(existingCodes.map(c => c.code));
    
    let code = '';
    while (true) {
      code = Math.floor(10000 + Math.random() * 90000).toString();
      if (!existingSet.has(code)) break;
    }
    
    await adminDb('generateInviteCode', { code: { code, created_by: createdBy } });
    return code;
  } catch {
    const { data: existingCodes } = await supabase.from('invite_codes').select('code');
    const existingSet = new Set((existingCodes || []).map((c: any) => c.code));
    let code = '';
    while (true) {
      code = Math.floor(10000 + Math.random() * 90000).toString();
      if (!existingSet.has(code)) break;
    }
    await supabase.from('invite_codes').upsert([{ code, created_by: createdBy }], { onConflict: 'code', ignoreDuplicates: true });
    return code;
  }
}

export async function bulkGenerateInviteCodes(count: number, createdBy: string = 'ore'): Promise<string[]> {
  try {
    const existingCodes: InviteCode[] = await adminDb('getInviteCodes');
    const existingSet = new Set(existingCodes.map(c => c.code));
    
    const codes = [];
    const payload = [];
    
    for (let i = 0; i < count; i++) {
      let code = '';
      while (true) {
        code = Math.floor(10000 + Math.random() * 90000).toString();
        if (!existingSet.has(code)) {
          existingSet.add(code);
          break;
        }
      }
      codes.push(code);
      payload.push({ code, created_by: createdBy });
    }
    
    await adminDb('bulkGenerateInviteCodes', { codes: payload });
    return codes;
  } catch {
    const { data: existingCodes } = await supabase.from('invite_codes').select('code');
    const existingSet = new Set((existingCodes || []).map((c: any) => c.code));
    
    const codes = [];
    const payload = [];
    
    for (let i = 0; i < count; i++) {
      let code = '';
      while (true) {
        code = Math.floor(10000 + Math.random() * 90000).toString();
        if (!existingSet.has(code)) {
          existingSet.add(code);
          break;
        }
      }
      codes.push(code);
      payload.push({ code, created_by: createdBy });
    }
    
    await supabase.from('invite_codes').upsert(payload, { onConflict: 'code', ignoreDuplicates: true });
    return codes;
  }
}

export async function deleteInviteCodes(ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    await adminDb('deleteInviteCodes', { ids });
  } catch {
    await supabase.from('invite_codes').delete().in('id', ids);
  }
}

export async function markInviteCodeAsShared(id: string, assignedTo?: string): Promise<void> {
  try {
    await adminDb('markInviteCodeAsShared', { id });
  } catch (e) {
    await supabase.from('invite_codes').update({ is_shared: true }).eq('id', id);
  }
  if (assignedTo !== undefined && assignedTo.trim()) {
    await assignInviteCode(id, assignedTo.trim());
  }
}

export async function unmarkInviteCodeAsShared(id: string): Promise<void> {
  try {
    await adminDb('unmarkInviteCodeAsShared', { id });
  } catch (e) {
    await supabase.from('invite_codes').update({ is_shared: false }).eq('id', id);
  }
}

export async function resetInviteCode(id: string): Promise<void> {
  try {
    await adminDb('resetInviteCode', { id });
  } catch (e) {
    await supabase.from('invite_codes').update({ is_used: false, used_by: null, is_shared: false }).eq('id', id);
  }
}

export async function reallocateInviteCode(id: string, createdBy: string = 'ore'): Promise<InviteCode> {
  if (id) {
    // Clear previous recipient tracking for the reallocated slot
    try { await assignInviteCode(id, ''); } catch {}
  }
  try {
    const data = await adminDb('reallocateInviteCode', { id, createdBy });
    return data;
  } catch (err) {
    console.warn('adminDb reallocateInviteCode fallback to Supabase update:', err);
    // 1. Generate unique new 5-digit code
    const { data: existingCodes } = await supabase.from('invite_codes').select('code');
    const existingSet = new Set((existingCodes || []).map((c: any) => c.code));
    let code = '';
    while (true) {
      code = Math.floor(10000 + Math.random() * 90000).toString();
      if (!existingSet.has(code)) break;
    }

    // 2. In-place update replacing old code with new code and resetting to available
    if (id) {
      const { data: updated, error } = await supabase
        .from('invite_codes')
        .update({
          code,
          created_by: createdBy,
          is_used: false,
          used_by: null,
          is_shared: false
        })
        .eq('id', id)
        .select()
        .maybeSingle();

      if (!error && updated) {
        return updated as InviteCode;
      }
    }

    // 3. Fallback insert if row not found
    const { data: inserted, error } = await supabase
      .from('invite_codes')
      .insert([{ code, created_by: createdBy, is_used: false, is_shared: false }])
      .select()
      .single();
    if (error) throw error;
    return inserted as InviteCode;
  }
}

export async function bulkMakeCodesAvailable(ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    await adminDb('bulkMakeCodesAvailable', { ids });
  } catch (e) {
    await supabase.from('invite_codes').update({ is_shared: false }).in('id', ids);
  }
}

export async function getInviteCodes(filterByRole?: string): Promise<InviteCode[]> {
  const meta = await getAdminMetaFromCloud();
  const attachRecipients = (list: InviteCode[]): InviteCode[] =>
    list.map(c => ({
      ...c,
      assigned_to: meta.recipients[c.id] || c.assigned_to || undefined,
    }));

  try {
    let data = await adminDb('getInviteCodes');
    if (filterByRole) {
      data = data.filter((c: any) => c.created_by === filterByRole);
    }
    return attachRecipients(data as InviteCode[]);
  } catch (err) {
    console.warn('adminDb getInviteCodes failed, trying direct Supabase fallback:', err);
    try {
      let { data, error: sbError } = await supabase.from('invite_codes').select('*').order('created_at', { ascending: false });
      if (sbError) throw sbError;
      if (filterByRole) {
        data = (data || []).filter((c: any) => c.created_by === filterByRole);
      }
      return attachRecipients((data || []) as InviteCode[]);
    } catch (fallbackErr) {
      console.error('Error fetching invite codes:', fallbackErr);
      return [];
    }
  }
}

export async function verifyInviteCode(code: string): Promise<InviteCode | null> {
  const { data, error } = await supabase.rpc('verify_invite_code', { p_code: code });
  if (error || !data || data.length === 0) {
    return null;
  }
  return data[0] as InviteCode;
}

export async function markCodeAsUsed(code: string, usedBy: string): Promise<void> {
  const { error } = await supabase
    .from('invite_codes')
    .update({ is_used: true, used_by: usedBy })
    .eq('code', code);
    
  if (error) console.error('Error marking code used:', error);
}

export async function exportInviteCodesCsv(filterByRole?: string): Promise<void> {
  const codes = await getInviteCodes(filterByRole);
  if (codes.length === 0) {
    alert('No invite codes to export.');
    return;
  }

  const sortedCodes = [...codes].sort((a, b) => {
    const getStatusPriority = (c: InviteCode) => {
      if (!c.is_used && !c.is_shared) return 0;
      if (!c.is_used && c.is_shared) return 1;
      return 2;
    };
    const priorityDiff = getStatusPriority(a) - getStatusPriority(b);
    if (priorityDiff !== 0) return priorityDiff;
    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
  });

  const headers = ['Code', 'Status', 'Sent To (Assigned)', 'Used By', 'Created At'];
  const rows = sortedCodes.map(c => [
    c.code,
    c.is_used ? 'Used' : c.is_shared ? 'Shared' : 'Available',
    sanitizeCsvCell(c.assigned_to || ''),
    sanitizeCsvCell(c.used_by || ''),
    new Date(c.created_at).toLocaleString()
  ]);

  const csvContent = [
    headers.join(','),
    ...rows.map(e => e.map(cell => `"${cell}"`).join(','))
  ].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `invite_codes_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// --- Invitation Posters & Messages Management ---

export const DEFAULT_INVITATION_MESSAGES = {
  general: `*WEDDING INVITATION 💍*
We are absolutely overjoyed to invite you to celebrate with us as we tie the knot on *Saturday, December 12th, 2026*!

📌 *YOUR EXCLUSIVE RSVP CODE* 📌
To help us finalize our guest list, please use your unique code 👉 *{code}* 👈 to RSVP online here: 
🔗 {link}
*(Kindly note that this code can only be used once)*

✨ *A Gentle Reminder:* As much as we love little ones, this will be an adult-only celebration. Thank you so much for understanding!`,

  familyVip: `*HONOURED WEDDING & CELEBRATION INVITATION 💍✨*
We are overjoyed to invite you as our valued family & VIP guest to celebrate our special day with us!

✨ *Events Include:* Traditional Engagement, Church Solemnization, Reception & Exclusive Afterparty.

📌 *YOUR EXCLUSIVE RSVP CODE* 📌
To help us finalize our guest list, please use your unique code 👉 *{code}* 👈 to RSVP online here: 
🔗 {link}
*(Kindly note that this code can only be used once)*

✨ *A Gentle Reminder:* As much as we love little ones, this will be an adult-only celebration. Thank you so much for understanding!`
};

export interface InvitationPostersConfig {
  generalUrl: string;
  familyVipUrl: string;
  generalUpdatedAt?: string;
  familyVipUpdatedAt?: string;
  generalMessage?: string;
  familyVipMessage?: string;
  generalMessageUpdatedAt?: string;
  familyVipMessageUpdatedAt?: string;
}

const INVITATION_POSTERS_KEY = 'ore_dara_invitation_posters';

export const DEFAULT_POSTERS: InvitationPostersConfig = {
  generalUrl: '/invitation.png?v=2',
  familyVipUrl: '/Main IV.png?v=2',
  generalUpdatedAt: 'Default Asset',
  familyVipUpdatedAt: 'Default Asset',
  generalMessage: DEFAULT_INVITATION_MESSAGES.general,
  familyVipMessage: DEFAULT_INVITATION_MESSAGES.familyVip,
  generalMessageUpdatedAt: 'Default Template',
  familyVipMessageUpdatedAt: 'Default Template'
};

export function formatInviteMessage(
  template: string | undefined,
  code: string,
  websiteUrl: string,
  creatorRole?: string,
  tier: 'general' | 'familyVip' = 'general'
): string {
  if (template && template.trim()) {
    let msg = template;
    if (msg.includes('{code}')) {
      msg = msg.replace(/\{code\}/g, code);
    } else if (msg.includes('[CODE]')) {
      msg = msg.replace(/\[CODE\]/g, code);
    } else {
      msg = `${msg.trim()}\n\n📌 *YOUR EXCLUSIVE RSVP CODE: 👉 ${code} 👈*\n🔗 RSVP here: ${websiteUrl}\n*(Kindly note that this code can only be used once)*`;
    }

    msg = msg.replace(/\{link\}|\{website\}|\{url\}/gi, websiteUrl);
    return msg;
  }

  // Fallback to role-specific default if no custom template
  const codeSection = `📌 *YOUR EXCLUSIVE RSVP CODE* 📌
To help us finalize our guest list, please use your unique code 👉 *${code}* 👈 to RSVP online here: 
🔗 ${websiteUrl}
*(Kindly note that this code can only be used once)*
✨ *A Gentle Reminder:* As much as we love little ones, this will be an adult-only celebration. Thank you so much for understanding!`;

  if (tier === 'familyVip') {
    if (creatorRole === 'bridesfamily') {
      return `*HONOURED WEDDING & CELEBRATION INVITATION 💍✨*\nIt gives us immense joy to invite you as our special guest and family to the wedding celebrations of our daughter, *Oluwadara* and *Oreoluwa*!\n\n✨ *Events Include:* Traditional Engagement, Church Solemnization, Reception & Exclusive Afterparty.\n\n${codeSection}`;
    } else if (creatorRole === 'groomsfamily') {
      return `*HONOURED WEDDING & CELEBRATION INVITATION 💍✨*\nIt gives us immense joy to invite you as our special guest and family to the wedding celebrations of our son, *Oreoluwa* and *Oluwadara*!\n\n✨ *Events Include:* Traditional Engagement, Church Solemnization, Reception & Exclusive Afterparty.\n\n${codeSection}`;
    } else {
      return `*HONOURED WEDDING & CELEBRATION INVITATION 💍✨*\nWe are overjoyed to invite you as our valued family & VIP guest to celebrate our special day with us!\n\n✨ *Events Include:* Traditional Engagement, Church Solemnization, Reception & Exclusive Afterparty.\n\n${codeSection}`;
    }
  }

  if (creatorRole === 'bridesfamily') {
    return `*WEDDING INVITATION 💍*\nIt gives us immense joy to announce the forthcoming wedding of our daughter, *Oluwadara* and *Oreoluwa*, taking place on *Saturday, December 12th, 2026*!\n${codeSection}`;
  } else if (creatorRole === 'groomsfamily') {
    return `*WEDDING INVITATION 💍*\nIt gives us immense joy to announce the forthcoming wedding of our son, *Oreoluwa* and *Oluwadara*, taking place on *Saturday, December 12th, 2026*!\n${codeSection}`;
  } else if (['ore', 'dara'].includes(creatorRole || '')) {
    return `*WEDDING INVITATION 💍*\nWe are absolutely overjoyed to invite you to celebrate with us as we tie the knot on *Saturday, December 12th, 2026*!\n${codeSection}`;
  }

  return `*WEDDING INVITATION 💍*\nIt gives us immense joy to announce the forthcoming wedding of *Oreoluwa* and *Oluwadara*, taking place on *Saturday, December 12th, 2026*!\n${codeSection}`;
}

export function getLocalInvitationPosters(): InvitationPostersConfig {
  try {
    const raw = localStorage.getItem(INVITATION_POSTERS_KEY);
    if (!raw) return DEFAULT_POSTERS;
    const parsed = JSON.parse(raw);
    return {
      generalUrl: parsed.generalUrl || DEFAULT_POSTERS.generalUrl,
      familyVipUrl: parsed.familyVipUrl || DEFAULT_POSTERS.familyVipUrl,
      generalUpdatedAt: parsed.generalUpdatedAt || DEFAULT_POSTERS.generalUpdatedAt,
      familyVipUpdatedAt: parsed.familyVipUpdatedAt || DEFAULT_POSTERS.familyVipUpdatedAt,
      generalMessage: parsed.generalMessage || DEFAULT_POSTERS.generalMessage,
      familyVipMessage: parsed.familyVipMessage || DEFAULT_POSTERS.familyVipMessage,
      generalMessageUpdatedAt: parsed.generalMessageUpdatedAt || DEFAULT_POSTERS.generalMessageUpdatedAt,
      familyVipMessageUpdatedAt: parsed.familyVipMessageUpdatedAt || DEFAULT_POSTERS.familyVipMessageUpdatedAt
    };
  } catch {
    return DEFAULT_POSTERS;
  }
}

export async function getStoredInvitationPosters(): Promise<InvitationPostersConfig> {
  try {
    const { data, error } = await supabase
      .from('wishlist_items')
      .select('description')
      .eq('id', '00000000-0000-0000-0000-000000000001')
      .single();

    if (!error && data?.description) {
      const parsed = JSON.parse(data.description);
      const config: InvitationPostersConfig = {
        generalUrl: parsed.generalUrl || DEFAULT_POSTERS.generalUrl,
        familyVipUrl: parsed.familyVipUrl || DEFAULT_POSTERS.familyVipUrl,
        generalUpdatedAt: parsed.generalUpdatedAt || DEFAULT_POSTERS.generalUpdatedAt,
        familyVipUpdatedAt: parsed.familyVipUpdatedAt || DEFAULT_POSTERS.familyVipUpdatedAt,
        generalMessage: parsed.generalMessage || DEFAULT_POSTERS.generalMessage,
        familyVipMessage: parsed.familyVipMessage || DEFAULT_POSTERS.familyVipMessage,
        generalMessageUpdatedAt: parsed.generalMessageUpdatedAt || DEFAULT_POSTERS.generalMessageUpdatedAt,
        familyVipMessageUpdatedAt: parsed.familyVipMessageUpdatedAt || DEFAULT_POSTERS.familyVipMessageUpdatedAt
      };
      try {
        localStorage.setItem(INVITATION_POSTERS_KEY, JSON.stringify(config));
      } catch {}
      return config;
    }
  } catch (err) {
    console.warn('Could not fetch cloud invitation posters, using local fallback:', err);
  }

  return getLocalInvitationPosters();
}

export async function saveStoredInvitationPosters(config: InvitationPostersConfig): Promise<void> {
  try {
    localStorage.setItem(INVITATION_POSTERS_KEY, JSON.stringify(config));
  } catch (e) {
    console.warn('Could not save invitation posters to localStorage', e);
  }

  try {
    await supabase.from('wishlist_items').upsert([
      {
        id: '00000000-0000-0000-0000-000000000001',
        name: '__APP_INVITATION_POSTERS__',
        quantity: 1,
        price: 1,
        formatted_price: '₦1',
        category: 'Milestone Gift',
        image: (config.generalUrl && !config.generalUrl.startsWith('data:')) ? config.generalUrl : '/invitation.png',
        description: JSON.stringify(config)
      }
    ]);
  } catch (err) {
    console.warn('Could not persist invitation posters to Supabase:', err);
  }
}

export async function uploadInvitationPoster(
  file: File,
  tier: 'general' | 'familyVip'
): Promise<string> {
  const fileExt = file.name.split('.').pop() || 'png';
  const fileName = `${tier}_poster_${Date.now()}.${fileExt}`;
  
  // 1. Attempt upload to Supabase Storage
  try {
    const { data, error } = await supabase.storage.from('invitations').upload(fileName, file, {
      upsert: true,
      contentType: file.type
    });
    if (!error && data?.path) {
      const { data: pub } = supabase.storage.from('invitations').getPublicUrl(data.path);
      if (pub?.publicUrl) return pub.publicUrl;
    }
  } catch (e) {
    console.warn('Supabase storage upload failed, using optimized local storage:', e);
  }

  // 2. Client-side optimized image compression (WebP / JPEG)
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 1600;
        let width = img.width;
        let height = img.height;
        if (width > MAX_WIDTH) {
          height = Math.round((height * MAX_WIDTH) / width);
          width = MAX_WIDTH;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(e.target?.result as string);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        // Compress as image/jpeg 0.88 quality
        const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.88);
        resolve(compressedDataUrl);
      };
      img.onerror = () => resolve(e.target?.result as string);
      img.src = e.target?.result as string;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}


// --- Cloud-Synced Admin Roles, PINs, Check-Ins & Recipient Tracking ---

export interface CloudAdminConfig {
  customRoles: AdminRoleConfig[];
  pins: Record<string, string>;
  codeLimits: Record<string, number>;
  removedRoles: string[];
}

export interface CloudAdminMeta {
  checkIns: Record<string, { isCheckedIn: boolean; checkedInAt?: string }>;
  recipients: Record<string, string>;
  guestCategories?: Record<string, string>;
  customCategories?: string[];
}

const DEFAULT_ADMIN_CONFIG: CloudAdminConfig = {
  customRoles: [],
  pins: {},
  codeLimits: {},
  removedRoles: [],
};

const DEFAULT_ADMIN_META: CloudAdminMeta = {
  checkIns: {},
  recipients: {},
  guestCategories: {},
  customCategories: [],
};

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

export async function getAdminConfigFromCloud(): Promise<CloudAdminConfig> {
  try {
    const { data, error } = await supabase
      .from('wishlist_items')
      .select('description')
      .eq('id', ADMIN_CONFIG_ROW_ID)
      .maybeSingle();

    if (!error && data?.description) {
      const parsed = JSON.parse(data.description);
      const cfg: CloudAdminConfig = {
        customRoles: Array.isArray(parsed.customRoles) ? parsed.customRoles : [],
        pins: parsed.pins || {},
        codeLimits: parsed.codeLimits || {},
        removedRoles: Array.isArray(parsed.removedRoles) ? parsed.removedRoles : [],
      };
      try { localStorage.setItem(LOCAL_ADMIN_CONFIG_KEY, JSON.stringify(cfg)); } catch {}
      return cfg;
    }
  } catch (err) {
    console.warn('Could not fetch cloud admin config, using local fallback:', err);
  }
  return readLocalJson(LOCAL_ADMIN_CONFIG_KEY, DEFAULT_ADMIN_CONFIG);
}

export async function saveAdminConfigToCloud(cfg: CloudAdminConfig): Promise<void> {
  try { localStorage.setItem(LOCAL_ADMIN_CONFIG_KEY, JSON.stringify(cfg)); } catch {}
  const { error } = await supabase.from('wishlist_items').upsert([
    {
      id: ADMIN_CONFIG_ROW_ID,
      name: '__APP_ADMIN_CONFIG__',
      quantity: 1,
      price: 1,
      formatted_price: '₦1',
      category: 'Milestone Gift',
      image: '/invitation.png',
      description: JSON.stringify(cfg),
    },
  ]);
  if (error) {
    console.error('Failed to persist admin config to Supabase:', error);
    throw error;
  }
}

export async function syncAdminPinsFromCloud(): Promise<CloudAdminConfig> {
  const cfg = await getAdminConfigFromCloud();
  Object.entries(cfg.pins || {}).forEach(([roleId, pin]) => {
    if (/^\d{4}$/.test(pin)) {
      saveCustomPin(roleId, pin);
    }
  });
  return cfg;
}

export async function getMergedAdminRoles(): Promise<AdminRoleConfig[]> {
  const cfg = await syncAdminPinsFromCloud();
  const removedSet = new Set((cfg.removedRoles || []).map(r => r.toLowerCase()));

  const baseRoles: AdminRoleConfig[] = INITIAL_ADMIN_ROLES
    .filter(r => !removedSet.has(r.role.toLowerCase()))
    .map(r => ({
      ...r,
      codeLimit: cfg.codeLimits[r.role] ?? r.codeLimit,
      defaultPin: cfg.pins[r.role] || r.defaultPin,
    }));

  const existingRoleKeys = new Set(baseRoles.map(r => r.role.toLowerCase()));
  for (const cr of cfg.customRoles || []) {
    if (!cr?.role || removedSet.has(cr.role.toLowerCase())) continue;
    if (existingRoleKeys.has(cr.role.toLowerCase())) continue;
    baseRoles.push({
      ...cr,
      codeLimit: cfg.codeLimits[cr.role] ?? cr.codeLimit,
      defaultPin: cfg.pins[cr.role] || cr.defaultPin,
    });
    existingRoleKeys.add(cr.role.toLowerCase());
  }

  return baseRoles;
}

export async function saveAdminPin(roleId: string, newPin: string): Promise<void> {
  if (!/^\d{4}$/.test(newPin)) throw new Error('PIN must be 4 numeric digits');
  saveCustomPin(roleId, newPin);
  const cfg = await getAdminConfigFromCloud();
  cfg.pins = { ...(cfg.pins || {}), [roleId]: newPin };
  await saveAdminConfigToCloud(cfg);
}

export async function addCustomAdminRole(roleConfig: AdminRoleConfig): Promise<AdminRoleConfig[]> {
  const cfg = await getAdminConfigFromCloud();
  cfg.removedRoles = (cfg.removedRoles || []).filter(r => r.toLowerCase() !== roleConfig.role.toLowerCase());
  cfg.customRoles = [
    ...(cfg.customRoles || []).filter(r => r.role.toLowerCase() !== roleConfig.role.toLowerCase()),
    roleConfig,
  ];
  cfg.pins = { ...(cfg.pins || {}), [roleConfig.role]: roleConfig.defaultPin };
  if (roleConfig.codeLimit) {
    cfg.codeLimits = { ...(cfg.codeLimits || {}), [roleConfig.role]: roleConfig.codeLimit };
  }
  saveCustomPin(roleConfig.role, roleConfig.defaultPin);
  await saveAdminConfigToCloud(cfg);
  return getMergedAdminRoles();
}

export async function removeCustomAdminRole(roleId: string): Promise<AdminRoleConfig[]> {
  const cfg = await getAdminConfigFromCloud();
  cfg.customRoles = (cfg.customRoles || []).filter(r => r.role.toLowerCase() !== roleId.toLowerCase());
  if (!cfg.removedRoles.some(r => r.toLowerCase() === roleId.toLowerCase())) {
    cfg.removedRoles = [...(cfg.removedRoles || []), roleId];
  }
  await saveAdminConfigToCloud(cfg);
  return getMergedAdminRoles();
}

export async function updateAdminRoleCodeLimit(roleId: string, limit: number): Promise<AdminRoleConfig[]> {
  const cfg = await getAdminConfigFromCloud();
  cfg.codeLimits = { ...(cfg.codeLimits || {}), [roleId]: limit };
  cfg.customRoles = (cfg.customRoles || []).map(r =>
    r.role.toLowerCase() === roleId.toLowerCase() ? { ...r, codeLimit: limit } : r
  );
  await saveAdminConfigToCloud(cfg);
  return getMergedAdminRoles();
}

let cachedAdminMeta: { data: CloudAdminMeta; fetchedAt: number } | null = null;
let inflightAdminMeta: Promise<CloudAdminMeta> | null = null;

export async function getAdminMetaFromCloud(forceRefresh = false): Promise<CloudAdminMeta> {
  if (!forceRefresh && cachedAdminMeta && Date.now() - cachedAdminMeta.fetchedAt < 15000) {
    return cachedAdminMeta.data;
  }
  if (!forceRefresh && inflightAdminMeta) {
    return inflightAdminMeta;
  }

  inflightAdminMeta = (async () => {
    try {
      const { data, error } = await supabase
        .from('wishlist_items')
        .select('description')
        .eq('id', ADMIN_META_ROW_ID)
        .maybeSingle();

      if (!error && data?.description) {
        const parsed = JSON.parse(data.description);
        const meta: CloudAdminMeta = {
          checkIns: parsed.checkIns || {},
          recipients: parsed.recipients || {},
          guestCategories: parsed.guestCategories || {},
          customCategories: Array.isArray(parsed.customCategories) ? parsed.customCategories : [],
        };
        cachedAdminMeta = { data: meta, fetchedAt: Date.now() };
        try { localStorage.setItem(LOCAL_ADMIN_META_KEY, JSON.stringify(meta)); } catch {}
        return meta;
      }
    } catch (err) {
      console.warn('Could not fetch cloud admin meta, using local fallback:', err);
    }
    const fallback = readLocalJson(LOCAL_ADMIN_META_KEY, DEFAULT_ADMIN_META);
    cachedAdminMeta = { data: fallback, fetchedAt: Date.now() };
    return fallback;
  })();

  try {
    return await inflightAdminMeta;
  } finally {
    inflightAdminMeta = null;
  }
}

export async function saveAdminMetaToCloud(meta: CloudAdminMeta): Promise<void> {
  cachedAdminMeta = { data: meta, fetchedAt: Date.now() };
  try { localStorage.setItem(LOCAL_ADMIN_META_KEY, JSON.stringify(meta)); } catch {}
  const { error } = await supabase.from('wishlist_items').upsert([
    {
      id: ADMIN_META_ROW_ID,
      name: '__APP_ADMIN_META__',
      quantity: 1,
      price: 1,
      formatted_price: '₦1',
      category: 'Milestone Gift',
      image: '/invitation.png',
      description: JSON.stringify(meta),
    },
  ]);
  if (error) {
    console.error('Failed to persist admin meta to Supabase:', error);
    throw error;
  }
}

export async function toggleRsvpCheckIn(rsvpId: string, isCheckedIn: boolean): Promise<void> {
  const meta = await getAdminMetaFromCloud();
  if (isCheckedIn) {
    meta.checkIns[rsvpId] = { isCheckedIn: true, checkedInAt: new Date().toISOString() };
  } else {
    delete meta.checkIns[rsvpId];
  }
  await saveAdminMetaToCloud(meta);
}

export async function assignInviteCode(codeId: string, assignedTo?: string): Promise<void> {
  const meta = await getAdminMetaFromCloud();
  const trimmed = (assignedTo || '').trim();
  if (trimmed) {
    meta.recipients[codeId] = trimmed;
  } else {
    delete meta.recipients[codeId];
  }
  await saveAdminMetaToCloud(meta);
}

export async function setRsvpCategory(rsvpId: string, category: string): Promise<void> {
  const meta = await getAdminMetaFromCloud();
  const nextCategories = { ...(meta.guestCategories || {}) };
  const trimmed = category.trim();
  if (trimmed) {
    nextCategories[rsvpId] = trimmed;
  } else {
    delete nextCategories[rsvpId];
  }
  await saveAdminMetaToCloud({ ...meta, guestCategories: nextCategories });
}

export async function bulkSetRsvpCategory(rsvpIds: string[], category: string): Promise<void> {
  if (!rsvpIds.length || !category.trim()) return;
  const meta = await getAdminMetaFromCloud();
  const nextCategories = { ...(meta.guestCategories || {}) };
  const trimmed = category.trim();
  for (const id of rsvpIds) {
    nextCategories[id] = trimmed;
  }
  await saveAdminMetaToCloud({ ...meta, guestCategories: nextCategories });
}

export async function getCustomGuestCategories(): Promise<string[]> {
  const meta = await getAdminMetaFromCloud();
  return meta.customCategories || [];
}

export async function addCustomGuestCategory(categoryName: string): Promise<string[]> {
  const trimmed = categoryName.trim();
  if (!trimmed) return getCustomGuestCategories();
  const meta = await getAdminMetaFromCloud();
  const existing = meta.customCategories || [];
  if (!existing.some(c => c.toLowerCase() === trimmed.toLowerCase())) {
    const updated = [...existing, trimmed];
    await saveAdminMetaToCloud({ ...meta, customCategories: updated });
    return updated;
  }
  return existing;
}
