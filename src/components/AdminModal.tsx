import { useState, useEffect, FC, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Download, Users, Mail, MessageSquare, Trash2, Gift, KeyRound, Plus, Copy, Check, LogOut, Filter, Heart, Clock, Edit2, RotateCcw, XCircle, Image as ImageIcon, UploadCloud, Eye, EyeOff, Share2, Sparkles, Save, Smartphone, Search, ShieldCheck, UserPlus, AlertCircle, CheckCircle2, X, Lock } from 'lucide-react';
import { 
  getStoredRsvps, deleteRsvp, bulkSaveManualRsvps,
  getStoredGiftPledgesAdmin, exportGiftPledgesCsv, deleteGiftPledge,
  getInviteCodes, generateInviteCode, bulkGenerateInviteCodes, deleteInviteCodes, markInviteCodeAsShared, unmarkInviteCodeAsShared, reallocateInviteCode, assignInviteCode, InviteCode,
  getStoredWishlistItems, saveWishlistItem, deleteWishlistItem, updateWishlistItem,
  getStoredReminders, deleteReservation,
  getStoredInvitationPosters, getLocalInvitationPosters, saveStoredInvitationPosters, uploadInvitationPoster, InvitationPostersConfig, DEFAULT_POSTERS, DEFAULT_INVITATION_MESSAGES, formatInviteMessage,
  toggleRsvpCheckIn, getMergedAdminRoles, saveAdminPin, addCustomAdminRole, removeCustomAdminRole, updateAdminRoleCodeLimit,
  setRsvpCategory, bulkSetRsvpCategory, getCustomGuestCategories, addCustomGuestCategory
} from '../utils/storage';
import { sendReservationReminderEmail } from '../utils/email';
import { RsvpSubmission, GiftPledge, WishlistItem, GiftReminder, AdminRoleConfig } from '../types';
import { INITIAL_WISHLIST_ITEMS } from '../data/wishlistData';
import type { AdminRole } from '../pages/AdminPage';
import { INITIAL_ADMIN_ROLES, getStoredPin, saveCustomPin, hashPin } from '../config/adminConfig';

interface AdminDashboardProps {
  isOpen: boolean; 
  onClose: () => void;
  onNotify: (title: string, message?: string) => void;
  role?: AdminRole;
  adminRoles?: AdminRoleConfig[];
  onAdminRolesChange?: (roles: AdminRoleConfig[]) => void;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64Data] = dataUrl.split(',');
  const mimeMatch = header.match(/data:([^;]+);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binary = atob(base64Data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

async function fetchPosterBlob(url: string): Promise<Blob> {
  if (url.startsWith('data:')) {
    return dataUrlToBlob(url);
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}

const DEFAULT_GUEST_CATEGORIES: string[] = [
  'Groomsmen',
  "Groom's VIP",
  'CCI (General)',
  'CCI (Social Media)',
  'Covenant University (General)',
  'Covenant University (Chemical Engineering)',
];

interface ParsedBulkGuest {
  tempId: string;
  firstName: string;
  lastName: string;
  isDuplicate: boolean;
  duplicateReason?: 'existing' | 'batch';
  overrideApproved: boolean;
}

function toSmartTitleCase(str: string): string {
  const isAllUpper = str === str.toUpperCase() && /[A-Z]/.test(str);
  const isAllLower = str === str.toLowerCase() && /[a-z]/.test(str);
  if (!isAllUpper && !isAllLower) return str;
  return str
    .toLowerCase()
    .replace(/(^|[\s\-'/&])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
}

function parseBulkGuestInput(rawText: string, existingRsvps: RsvpSubmission[]): ParsedBulkGuest[] {
  const existingSet = new Set(
    existingRsvps.map((r) => `${(r.firstName || '').trim()} ${(r.lastName || '').trim()}`.trim().toLowerCase().replace(/\s+/g, ' '))
  );

  // Split by newlines or semicolons; also split comma-separated lists on a line
  const rawChunks: string[] = [];
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // If line has commas or semicolons, split them into individual entries
    const subParts = trimmed.split(/[;,]+/);
    for (const part of subParts) {
      const cleaned = part
        // Strip leading bullets, numbering like "1.", "12)", "3 -", "#4", "•", "-", "*"
        .replace(/^\s*(?:#?\d+\s*[.):\-–—]\s*|[•●▪▫◦\-–—*]+\s*)+/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned.length >= 2) {
        rawChunks.push(cleaned);
      }
    }
  }

  const seenInBatch = new Set<string>();
  const parsed: ParsedBulkGuest[] = [];

  rawChunks.forEach((chunk, idx) => {
    const normalized = toSmartTitleCase(chunk);
    const words = normalized.split(' ').filter(Boolean);
    let firstName = normalized;
    let lastName = '';

    if (words.length >= 2) {
      lastName = words[words.length - 1];
      firstName = words.slice(0, -1).join(' ');
    }

    const fullKey = `${firstName} ${lastName}`.trim().toLowerCase().replace(/\s+/g, ' ');
    const inExisting = existingSet.has(fullKey);
    const inBatch = seenInBatch.has(fullKey);
    seenInBatch.add(fullKey);

    parsed.push({
      tempId: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      firstName,
      lastName,
      isDuplicate: inExisting || inBatch,
      duplicateReason: inExisting ? 'existing' : inBatch ? 'batch' : undefined,
      overrideApproved: false,
    });
  });

  return parsed;
}

async function convertBlobToPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve(blob);
          return;
        }
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((pngBlob) => {
          URL.revokeObjectURL(url);
          resolve(pngBlob || blob);
        }, 'image/png');
      } catch {
        URL.revokeObjectURL(url);
        resolve(blob);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(blob);
    };
    img.src = url;
  });
}

export const AdminModal: FC<AdminDashboardProps> = ({ isOpen, onClose, onNotify, role = 'ore', adminRoles: initialRolesProp, onAdminRolesChange }) => {
  const [rolesList, setRolesList] = useState<AdminRoleConfig[]>(initialRolesProp && initialRolesProp.length > 0 ? initialRolesProp : INITIAL_ADMIN_ROLES);
  const currentRoleConfig = useMemo(
    () => rolesList.find(r => r.role.toLowerCase() === (role || '').toLowerCase()),
    [rolesList, role]
  );
  const accessPoint: 'super' | 'family' | 'coordinator' =
    currentRoleConfig?.accessPoint || (['ore', 'dara'].includes((role || '').toLowerCase()) ? 'super' : 'family');
  const isSuperAdmin = accessPoint === 'super' || Boolean(currentRoleConfig?.isMaster) || ['ore', 'dara'].includes((role || '').toLowerCase());
  const isCoordinator = accessPoint === 'coordinator';
  const isFamilyAdmin = accessPoint === 'family' && !isSuperAdmin;

  const [activeTab, setActiveTab] = useState<'rsvps' | 'codes' | 'gifts' | 'wishlist' | 'reservations' | 'invitations' | 'admins'>('rsvps');
  const [invitationPosters, setInvitationPosters] = useState<InvitationPostersConfig>(getLocalInvitationPosters);
  const [isUploadingPoster, setIsUploadingPoster] = useState<'general' | 'familyVip' | null>(null);
  const [previewPosterUrl, setPreviewPosterUrl] = useState<string | null>(null);
  const [sharingCode, setSharingCode] = useState<string | null>(null);
  const [sharingRecipientName, setSharingRecipientName] = useState<string>('');
  const [shareIncludePicture, setShareIncludePicture] = useState<boolean>(true);
  const [editingRecipientCodeId, setEditingRecipientCodeId] = useState<string | null>(null);
  const [editingRecipientValue, setEditingRecipientValue] = useState<string>('');
  const [codeSearchQuery, setCodeSearchQuery] = useState<string>('');
  const [guestSearchQuery, setGuestSearchQuery] = useState<string>('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [generalMsgDraft, setGeneralMsgDraft] = useState(invitationPosters.generalMessage || DEFAULT_INVITATION_MESSAGES.general);
  const [familyVipMsgDraft, setFamilyVipMsgDraft] = useState(invitationPosters.familyVipMessage || DEFAULT_INVITATION_MESSAGES.familyVip);
  const [isSavingMessage, setIsSavingMessage] = useState<'general' | 'familyVip' | null>(null);
  const [previewTab, setPreviewTab] = useState<{ general: 'editor' | 'preview'; familyVip: 'editor' | 'preview' }>({
    general: 'editor',
    familyVip: 'editor'
  });

  // Pre-cached poster media for zero-latency Android user-gesture sharing & PNG clipboard copy
  const preparedPostersRef = useRef<Record<'general' | 'familyVip', { url: string; file: File; pngBlob: Blob } | null>>({
    general: null,
    familyVip: null,
  });

  // Admin Roster Management State
  const [adminFormOpen, setAdminFormOpen] = useState(false);
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminAccessPoint, setNewAdminAccessPoint] = useState<'super' | 'family' | 'coordinator'>('family');
  const [newAdminCodeLimit, setNewAdminCodeLimit] = useState<string>('50');
  const [newAdminPin, setNewAdminPin] = useState('');
  const [showNewAdminPin, setShowNewAdminPin] = useState(false);
  const [adminFormError, setAdminFormError] = useState('');
  const [revealedPins, setRevealedPins] = useState<Set<string>>(new Set());

  // Super Admin Change PIN State
  const [pinModalAdmin, setPinModalAdmin] = useState<AdminRoleConfig | null>(null);
  const [newPinValue, setNewPinValue] = useState('');
  const [confirmPinValue, setConfirmPinValue] = useState('');
  const [showNewPin, setShowNewPin] = useState(false);
  const [showConfirmPin, setShowConfirmPin] = useState(false);
  const [pinModalError, setPinModalError] = useState('');
  const [pinModalSuccess, setPinModalSuccess] = useState('');
  const [isSavingPin, setIsSavingPin] = useState(false);
  const [, setPinVersion] = useState(0);

  // Editable Invite Cap State
  const [editingCapRole, setEditingCapRole] = useState<string | null>(null);
  const [editingCapValue, setEditingCapValue] = useState<string>('50');

  // Bulk Manual Guest Add State (Super Admins & Event Coordinators)
  const [bulkAddOpen, setBulkAddOpen] = useState(false);
  const [bulkRawText, setBulkRawText] = useState('');
  const [bulkParsedGuests, setBulkParsedGuests] = useState<ParsedBulkGuest[]>([]);
  const [bulkSortAZ, setBulkSortAZ] = useState(true);
  const [bulkGroup, setBulkGroup] = useState('Planner / General');
  const [bulkCategory, setBulkCategory] = useState('');
  const [bulkNote, setBulkNote] = useState('');
  const [isSavingBulkGuests, setIsSavingBulkGuests] = useState(false);

  // Guest Category State
  const [customCategories, setCustomCategories] = useState<string[]>([]);
  const [rsvpCategoryFilter, setRsvpCategoryFilter] = useState<string>('all');
  const [isAddingCategory, setIsAddingCategory] = useState(false);
  const [newCategoryDraft, setNewCategoryDraft] = useState('');

  const allGuestCategories = useMemo(() => {
    const merged = [...DEFAULT_GUEST_CATEGORIES];
    for (const c of customCategories) {
      if (!merged.some(m => m.toLowerCase() === c.toLowerCase())) {
        merged.push(c);
      }
    }
    return merged;
  }, [customCategories]);

  const handleSetGuestCategory = async (rsvp: RsvpSubmission, category: string) => {
    const trimmed = category.trim();
    setRsvps(prev => prev.map(r => r.id === rsvp.id ? { ...r, category: trimmed || undefined } : r));
    try {
      await setRsvpCategory(rsvp.id, trimmed);
    } catch {
      onNotify('Error', 'Failed to save guest category.');
    }
  };

  const handleAddCustomCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCategoryDraft.trim();
    if (!trimmed) return;
    try {
      const updated = await addCustomGuestCategory(trimmed);
      setCustomCategories(updated);
      setNewCategoryDraft('');
      setIsAddingCategory(false);
      onNotify('Category Added', `"${trimmed}" is now available for all guests.`);
    } catch {
      onNotify('Error', 'Failed to add category.');
    }
  };

  const handleBulkRawTextChange = (text: string) => {
    setBulkRawText(text);
    const parsed = parseBulkGuestInput(text, rsvps);
    if (bulkSortAZ) {
      parsed.sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`));
    }
    setBulkParsedGuests(parsed);
  };

  const handleToggleBulkSortAZ = () => {
    const nextSort = !bulkSortAZ;
    setBulkSortAZ(nextSort);
    if (nextSort) {
      setBulkParsedGuests((prev) =>
        [...prev].sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`))
      );
    } else {
      setBulkParsedGuests(parseBulkGuestInput(bulkRawText, rsvps));
    }
  };

  const handleRequestDuplicateOverride = (guest: ParsedBulkGuest) => {
    const fullName = `${guest.firstName} ${guest.lastName}`.trim();
    if (guest.overrideApproved) {
      setBulkParsedGuests((prev) =>
        prev.map((g) => (g.tempId === guest.tempId ? { ...g, overrideApproved: false } : g))
      );
      return;
    }

    setConfirmDialog({
      isOpen: true,
      title: 'Duplicate Guest Permission Required',
      message: `"${fullName}" is already on the ${guest.duplicateReason === 'existing' ? 'existing guest list' : 'pasted list'}. Please confirm you have permission to override this duplicate and add "${fullName}" as a separate guest entry.`,
      onConfirm: () => {
        setBulkParsedGuests((prev) =>
          prev.map((g) => (g.tempId === guest.tempId ? { ...g, overrideApproved: true } : g))
        );
      },
    });
  };

  const handleBulkUpdateGuestField = (tempId: string, field: 'firstName' | 'lastName', value: string) => {
    setBulkParsedGuests((prev) => {
      const existingSet = new Set(
        rsvps.map((r) => `${(r.firstName || '').trim()} ${(r.lastName || '').trim()}`.trim().toLowerCase().replace(/\s+/g, ' '))
      );
      return prev.map((g) => {
        if (g.tempId !== tempId) return g;
        const updated = { ...g, [field]: value };
        const key = `${updated.firstName.trim()} ${updated.lastName.trim()}`.trim().toLowerCase().replace(/\s+/g, ' ');
        const inExisting = existingSet.has(key);
        return {
          ...updated,
          isDuplicate: inExisting,
          duplicateReason: inExisting ? 'existing' : undefined,
          overrideApproved: inExisting ? updated.overrideApproved : false,
        };
      });
    });
  };

  const handleBulkRemoveGuest = (tempId: string) => {
    setBulkParsedGuests((prev) => prev.filter((g) => g.tempId !== tempId));
  };

  const handleSaveBulkGuests = async () => {
    const toInsert = bulkParsedGuests.filter(
      (g) => g.firstName.trim() && (!g.isDuplicate || g.overrideApproved)
    );
    if (toInsert.length === 0) {
      onNotify('No Guests to Add', 'Paste at least one new guest name (duplicates are skipped unless explicitly overridden).');
      return;
    }

    setIsSavingBulkGuests(true);
    try {
      const addedByLabel = currentRoleConfig?.label?.replace(/\s*\(Super Admin\)/i, '') || role || 'Planner';
      const relationTag = `Manual (${bulkGroup})`;
      const noteText = bulkNote.trim()
        ? `${bulkNote.trim()} • Added manually by ${addedByLabel}`
        : `Added manually by ${addedByLabel}`;

      const inserted = await bulkSaveManualRsvps(
        toInsert.map((g) => ({
          firstName: g.firstName.trim(),
          lastName: g.lastName.trim(),
          relation: relationTag,
          message: noteText,
        }))
      );

      if (bulkCategory.trim() && inserted.length > 0) {
        await bulkSetRsvpCategory(inserted.map(i => i.id), bulkCategory.trim());
        inserted.forEach(i => { i.category = bulkCategory.trim(); });
      }

      setRsvps((prev) => [...inserted, ...prev]);
      setBulkAddOpen(false);
      setBulkRawText('');
      setBulkParsedGuests([]);
      setBulkCategory('');
      setBulkNote('');
      onNotify(
        'Guests Added Successfully',
        `${inserted.length} guest${inserted.length === 1 ? '' : 's'} added to the Guest List and ready for Check-In.`
      );
    } catch (err) {
      console.error('Failed to bulk add guests:', err);
      onNotify('Error', 'Could not save manual guests. Please try again.');
    } finally {
      setIsSavingBulkGuests(false);
    }
  };

  // Enforce access point tab restrictions
  useEffect(() => {
    if (isCoordinator && activeTab !== 'rsvps') {
      setActiveTab('rsvps');
    } else if (isFamilyAdmin && activeTab !== 'rsvps' && activeTab !== 'codes') {
      setActiveTab('rsvps');
    }
  }, [isCoordinator, isFamilyAdmin, activeTab]);

  // Pre-fetch & normalize both invitation posters in background (deferred on mount so dashboard loads fast, immediate when share modal opens)
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const preloadTier = async (tier: 'general' | 'familyVip', url: string) => {
      if (!url) return;
      if (preparedPostersRef.current[tier]?.url === url) return;
      try {
        const rawBlob = await fetchPosterBlob(url);
        const mimeType = rawBlob.type && rawBlob.type.startsWith('image/') ? rawBlob.type : 'image/png';
        const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : 'png';
        const fileName = tier === 'familyVip' ? `Ore_and_Dara_VIP_Invitation.${ext}` : `Ore_and_Dara_Invitation.${ext}`;
        const file = new File([rawBlob], fileName, { type: mimeType });
        if (!cancelled) {
          preparedPostersRef.current[tier] = { url, file, pngBlob: rawBlob };
        }
        const pngBlob = await convertBlobToPng(rawBlob);
        if (!cancelled) {
          preparedPostersRef.current[tier] = { url, file, pngBlob };
        }
      } catch (err) {
        console.warn(`Could not pre-fetch ${tier} poster:`, err);
      }
    };

    const runPreload = () => {
      preloadTier('general', invitationPosters.generalUrl);
      preloadTier('familyVip', invitationPosters.familyVipUrl);
    };

    if (sharingCode) {
      runPreload();
      return () => { cancelled = true; };
    }

    const timer = setTimeout(runPreload, 1500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, sharingCode, invitationPosters.generalUrl, invitationPosters.familyVipUrl]);

  useEffect(() => {
    setGeneralMsgDraft(invitationPosters.generalMessage || DEFAULT_INVITATION_MESSAGES.general);
    setFamilyVipMsgDraft(invitationPosters.familyVipMessage || DEFAULT_INVITATION_MESSAGES.familyVip);
  }, [invitationPosters.generalMessage, invitationPosters.familyVipMessage]);

  // Completely pause Lenis smooth scroll while Admin Dashboard is open
  useEffect(() => {
    const lenis = (window as any).lenis;
    if (lenis) {
      lenis.stop();
    }
    return () => {
      if (lenis) lenis.start();
    };
  }, []);

  const [rsvps, setRsvps] = useState<RsvpSubmission[]>([]);
  const [pledges, setPledges] = useState<GiftPledge[]>([]);
  const [codes, setCodes] = useState<InviteCode[]>([]);
  const [wishlistItems, setWishlistItems] = useState<WishlistItem[]>([]);
  const [reservations, setReservations] = useState<GiftReminder[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const getRoleCodeLimit = () => {
    if (isSuperAdmin) return Infinity;
    if (currentRoleConfig?.codeLimit) return currentRoleConfig.codeLimit;
    if (role === 'custom1964') return 20;
    return 100;
  };
  const roleCodeLimit = getRoleCodeLimit();

  const [selectedCodes, setSelectedCodes] = useState<Set<string>>(new Set());
  const [bulkGenAmount, setBulkGenAmount] = useState<string>('1');

  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);

  // New Wishlist Form State
  const [isAddingItem, setIsAddingItem] = useState(false);
  const [newItemName, setNewItemName] = useState('');
  const [newItemCategory, setNewItemCategory] = useState<'Living & Comfort' | 'Kitchen & Dining' | 'Home & Bedding' | 'Milestone Gift'>('Living & Comfort');
  const [newItemPrice, setNewItemPrice] = useState('');
  const [newItemQuantity, setNewItemQuantity] = useState('1');
  const [newItemImage, setNewItemImage] = useState('');
  const [newItemDesc, setNewItemDesc] = useState('');
  const [isSubmittingItem, setIsSubmittingItem] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (isOpen) {
      setIsLoading(true);
      const load = async () => {
        try {
          // Use already-loaded roles immediately so we don't block data fetching on an extra sequential round-trip
          const matchedRole = rolesList.find(r => r.role.toLowerCase() === (role || '').toLowerCase());
          const effectiveAccess = matchedRole?.accessPoint || (['ore', 'dara'].includes((role || '').toLowerCase()) ? 'super' : 'family');
          const effectiveSuper = effectiveAccess === 'super' || Boolean(matchedRole?.isMaster) || ['ore', 'dara'].includes((role || '').toLowerCase());
          const effectiveCoordinator = effectiveAccess === 'coordinator';

          // Refresh cloud roles & custom categories in parallel in background
          getMergedAdminRoles().then(mergedRoles => {
            setRolesList(mergedRoles);
            onAdminRolesChange?.(mergedRoles);
          }).catch(() => {});
          getCustomGuestCategories().then(cats => setCustomCategories(cats)).catch(() => {});

          if (effectiveSuper) {
            const [loadedRsvps, loadedPledges, loadedCodes, loadedItems, loadedReservations, loadedPosters] = await Promise.all([
              getStoredRsvps(),
              getStoredGiftPledgesAdmin(),
              getInviteCodes(),
              getStoredWishlistItems(),
              getStoredReminders(),
              getStoredInvitationPosters()
            ]);
            setRsvps(loadedRsvps);
            setPledges(loadedPledges);
            setCodes(loadedCodes);
            setWishlistItems(loadedItems.length > 0 ? loadedItems : INITIAL_WISHLIST_ITEMS);
            setReservations(loadedReservations);
            setInvitationPosters(loadedPosters);
          } else if (effectiveCoordinator) {
            const [loadedRsvps, loadedCodes] = await Promise.all([
              getStoredRsvps(),
              getInviteCodes()
            ]);
            setRsvps(loadedRsvps);
            setCodes(loadedCodes);
          } else {
            // Family admins see RSVPs for guests who used codes generated by them + their own codes
            const [loadedRsvps, loadedCodes, loadedPosters] = await Promise.all([
              getStoredRsvps(),
              getInviteCodes(role),
              getStoredInvitationPosters()
            ]);
            setCodes(loadedCodes);
            setInvitationPosters(loadedPosters);

            const usedNames = loadedCodes
              .filter(c => c.is_used && c.used_by)
              .map(c => c.used_by!.trim().toLowerCase());

            const theirRsvps = loadedRsvps.filter(r =>
              usedNames.includes(`${r.firstName.trim()} ${r.lastName.trim()}`.toLowerCase())
            );
            setRsvps(theirRsvps);
          }
        } catch (err) {
          console.error('Failed to load dashboard data:', err);
        } finally {
          setIsLoading(false);
        }
      };
      load();
    }
  }, [isOpen, role]);

  if (!isOpen) return null;



  const totalGiftValue = pledges.reduce((acc, p) => acc + p.amount, 0);

  const [creatorFilter, setCreatorFilter] = useState<string>('all');
  const [rsvpAttendanceFilter, setRsvpAttendanceFilter] = useState<'all' | 'attending' | 'checked_in' | 'declined'>('all');
  const isCheckInOpen = Date.now() >= new Date('2026-12-12T00:00:00+01:00').getTime();

  const rsvpCounts = useMemo(() => {
    let base = rsvps;
    if (isSuperAdmin && creatorFilter !== 'all') {
      const creatorCodes = codes.filter(c => c.created_by === creatorFilter && c.is_used && c.used_by);
      const usedNames = creatorCodes.map(c => c.used_by!.trim().toLowerCase());
      base = base.filter(r => usedNames.includes(`${r.firstName.trim()} ${r.lastName.trim()}`.toLowerCase()));
    }
    const attending = base.filter(r => r.attendance === 'yes').length;
    const declined = base.filter(r => r.attendance === 'no').length;
    const checkedIn = base.filter(r => r.isCheckedIn).length;
    const total = base.length;
    return { attending, declined, checkedIn, total };
  }, [rsvps, creatorFilter, isSuperAdmin, codes]);

  const filteredRsvps = useMemo(() => {
    let result = rsvps;
    if (isSuperAdmin && creatorFilter !== 'all') {
      const creatorCodes = codes.filter(c => c.created_by === creatorFilter && c.is_used && c.used_by);
      const usedNames = creatorCodes.map(c => c.used_by!.trim().toLowerCase());
      result = result.filter(r => usedNames.includes(`${r.firstName.trim()} ${r.lastName.trim()}`.toLowerCase()));
    }
    if (rsvpAttendanceFilter === 'attending') {
      result = result.filter(r => r.attendance === 'yes');
    } else if (rsvpAttendanceFilter === 'checked_in') {
      result = result.filter(r => r.isCheckedIn);
    } else if (rsvpAttendanceFilter === 'declined') {
      result = result.filter(r => r.attendance === 'no');
    }
    if (rsvpCategoryFilter === 'uncategorized') {
      result = result.filter(r => !r.category);
    } else if (rsvpCategoryFilter !== 'all') {
      result = result.filter(r => r.category === rsvpCategoryFilter);
    }
    if (guestSearchQuery.trim()) {
      const q = guestSearchQuery.trim().toLowerCase();
      result = result.filter(r =>
        `${r.firstName} ${r.lastName}`.toLowerCase().includes(q) ||
        (r.email && r.email.toLowerCase().includes(q)) ||
        (r.category && r.category.toLowerCase().includes(q)) ||
        (r.message && r.message.toLowerCase().includes(q))
      );
    }
    return result;
  }, [rsvps, creatorFilter, isSuperAdmin, codes, rsvpAttendanceFilter, rsvpCategoryFilter, guestSearchQuery]);

  const [codeStatusFilter, setCodeStatusFilter] = useState<'all' | 'available' | 'shared' | 'used'>('all');

  const codeStats = useMemo(() => {
    const base = isSuperAdmin && creatorFilter !== 'all'
      ? codes.filter(c => c.created_by === creatorFilter)
      : codes;

    const total = base.length;
    const used = base.filter(c => c.is_used).length;
    const unused = base.filter(c => !c.is_used).length;
    const shared = base.filter(c => !c.is_used && c.is_shared).length;
    const available = base.filter(c => !c.is_used && !c.is_shared).length;

    return { total, used, unused, shared, available };
  }, [codes, creatorFilter, isSuperAdmin]);

  const sortCodesAvailableFirst = (list: InviteCode[]) => {
    return [...list].sort((a, b) => {
      const getStatusPriority = (c: InviteCode) => {
        if (!c.is_used && !c.is_shared) return 0; // Available first
        if (!c.is_used && c.is_shared) return 1;  // Shared second
        return 2;                                  // Used last
      };
      const priorityDiff = getStatusPriority(a) - getStatusPriority(b);
      if (priorityDiff !== 0) return priorityDiff;
      const timeDiff = new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
      if (timeDiff !== 0) return timeDiff;
      return (a.code || '').localeCompare(b.code || '');
    });
  };

  const filteredCodes = useMemo(() => {
    let result = codes;
    if (isSuperAdmin && creatorFilter !== 'all') {
      result = result.filter(c => c.created_by === creatorFilter);
    }
    if (codeStatusFilter === 'available') {
      result = result.filter(c => !c.is_used && !c.is_shared);
    } else if (codeStatusFilter === 'shared') {
      result = result.filter(c => !c.is_used && c.is_shared);
    } else if (codeStatusFilter === 'used') {
      result = result.filter(c => c.is_used);
    }
    if (codeSearchQuery.trim()) {
      const q = codeSearchQuery.trim().toLowerCase();
      result = result.filter(c =>
        c.code.toLowerCase().includes(q) ||
        (c.assigned_to && c.assigned_to.toLowerCase().includes(q)) ||
        (c.used_by && c.used_by.toLowerCase().includes(q))
      );
    }
    return sortCodesAvailableFirst(result);
  }, [codes, creatorFilter, isSuperAdmin, codeStatusFilter, codeSearchQuery]);

  const [reservationFilter, setReservationFilter] = useState<'all' | 'active' | 'paid' | 'expired'>('all');

  const enrichedReservations = useMemo(() => {
    return reservations.map((r) => {
      const pledgeMatch = pledges.find(
        (p) =>
          p.itemId === r.itemId ||
          (p.itemName && r.itemName && p.itemName.toLowerCase().trim() === r.itemName.toLowerCase().trim())
      );

      const isPaid = !!pledgeMatch;
      const isExpired = !isPaid && r.expiresAt ? new Date(r.expiresAt).getTime() <= Date.now() : false;
      const isActive = !isPaid && !isExpired;

      return {
        ...r,
        isPaid,
        paidBy: pledgeMatch?.giverName,
        paidAt: pledgeMatch?.pledgedAt,
        paidAmount: pledgeMatch?.amount,
        isExpired,
        isActive,
      };
    });
  }, [reservations, pledges]);

  const reservationStats = useMemo(() => {
    const active = enrichedReservations.filter((r) => r.isActive).length;
    const paid = enrichedReservations.filter((r) => r.isPaid).length;
    const expired = enrichedReservations.filter((r) => r.isExpired).length;
    return { active, paid, expired, total: enrichedReservations.length };
  }, [enrichedReservations]);

  const filteredReservations = useMemo(() => {
    if (reservationFilter === 'active') return enrichedReservations.filter((r) => r.isActive);
    if (reservationFilter === 'paid') return enrichedReservations.filter((r) => r.isPaid);
    if (reservationFilter === 'expired') return enrichedReservations.filter((r) => r.isExpired);
    return enrichedReservations;
  }, [enrichedReservations, reservationFilter]);

  const handleGenerateCode = async () => {
    let amount = parseInt(bulkGenAmount, 10);
    if (isNaN(amount) || amount < 1) amount = 1;
    if (amount > 100) amount = 100;

    if (!isSuperAdmin && codes.length + amount > roleCodeLimit) {
      alert(`You can only create up to ${roleCodeLimit} codes. You have ${codes.length} already.`);
      return;
    }

    setIsGenerating(true);
    try {
      if (amount === 1) {
        const newCode = await generateInviteCode(role);
        onNotify('Code Generated', `New invite code: ${newCode}`);
      } else {
        await bulkGenerateInviteCodes(amount, role);
        onNotify('Codes Generated', `Successfully generated ${amount} new invite codes.`);
      }
      
      const updatedCodes = await getInviteCodes(isSuperAdmin ? undefined : role);
      setCodes(updatedCodes);
    } catch (e) {
      console.error(e);
      alert('Failed to generate codes.');
    }
    setIsGenerating(false);
  };

  const handleDeleteSelectedCodes = () => {
    if (selectedCodes.size === 0) return;
    
    setConfirmDialog({
      isOpen: true,
      title: 'Delete Invite Codes',
      message: `Are you sure you want to permanently delete ${selectedCodes.size} selected invite code(s)?`,
      onConfirm: async () => {
        try {
          const idsToDelete = Array.from(selectedCodes);
          await deleteInviteCodes(idsToDelete);
          
          const updatedCodes = await getInviteCodes(isSuperAdmin ? undefined : role);
          setCodes(updatedCodes);
          setSelectedCodes(new Set()); // clear selection
          onNotify('Codes Deleted', `Successfully deleted ${idsToDelete.length} codes.`);
        } catch (err) {
          console.error(err);
          onNotify('Error', 'Failed to delete selected codes.');
        }
      }
    });
  };

  const toggleCodeSelection = (id: string) => {
    const next = new Set(selectedCodes);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedCodes(next);
  };

  const toggleSelectAllCodes = () => {
    const selectableCodes = filteredCodes.filter(c => !c.is_used);
    const selectableIds = selectableCodes.map(c => c.id);
    const allSelected = selectableIds.length > 0 && selectableIds.every(id => selectedCodes.has(id));
    
    if (allSelected) {
      // Deselect all selectable codes in current view
      setSelectedCodes(prev => {
        const next = new Set(prev);
        selectableIds.forEach(id => next.delete(id));
        return next;
      });
    } else {
      // Select all selectable codes in current view
      setSelectedCodes(prev => {
        const next = new Set(prev);
        selectableIds.forEach(id => next.add(id));
        return next;
      });
    }
  };

    const getInviteMessage = (code: string, creatorRole: string, tier: 'general' | 'familyVip' = 'general') => {
      const websiteUrl = window.location.origin;
      const template = tier === 'familyVip' ? invitationPosters.familyVipMessage : invitationPosters.generalMessage;
      return formatInviteMessage(template, code, websiteUrl, creatorRole, tier);
    };

  const openShareModal = (code: string) => {
    const target = codes.find(c => c.code === code);
    setSharingRecipientName(target?.assigned_to || '');
    setSharingCode(code);
  };

  const handleSaveRecipientOnly = async (codeId: string, recipientName: string) => {
    try {
      await assignInviteCode(codeId, recipientName);
      setCodes(prev => prev.map(c => c.id === codeId ? { ...c, assigned_to: recipientName.trim() || undefined } : c));
      setEditingRecipientCodeId(null);
      onNotify('Recipient Updated', recipientName.trim() ? `Assigned code to ${recipientName.trim()}.` : 'Recipient cleared.');
      if (sharingCode) setSharingCode(null);
    } catch {
      onNotify('Error', 'Failed to update recipient name.');
    }
  };

  const handleUnmarkShared = async (codeId: string) => {
    try {
      await unmarkInviteCodeAsShared(codeId);
      setCodes(prev => prev.map(c => c.id === codeId ? { ...c, is_shared: false } : c));
      onNotify('Status Updated', 'Code returned to Available.');
    } catch {
      onNotify('Error', 'Failed to update code status.');
    }
  };

  const handleToggleCheckIn = async (rsvp: RsvpSubmission) => {
    if (!isCheckInOpen) {
      onNotify('Check-In Locked', 'Guest check-in opens on Wedding Day (Saturday, December 12th, 2026).');
      return;
    }
    const newStatus = !rsvp.isCheckedIn;
    const now = new Date().toISOString();
    try {
      await toggleRsvpCheckIn(rsvp.id, newStatus);
      setRsvps(prev => prev.map(r => r.id === rsvp.id ? { ...r, isCheckedIn: newStatus, checkedInAt: newStatus ? now : undefined } : r));
      onNotify(
        newStatus ? 'Guest Checked In' : 'Check-In Reverted',
        `${rsvp.firstName} ${rsvp.lastName} marked as ${newStatus ? 'Arrived / Checked In' : 'Not Checked In'}.`
      );
    } catch {
      onNotify('Error', 'Failed to update check-in status.');
    }
  };

  // --- Admin Roster & PIN Management Handlers ---
  const handleStartEditCap = (adminRole: AdminRoleConfig) => {
    setEditingCapRole(adminRole.role);
    setEditingCapValue(String(adminRole.codeLimit || 50));
  };

  const handleSaveCap = async (roleId: string, roleLabel: string) => {
    const num = parseInt(editingCapValue, 10);
    if (isNaN(num) || num < 1) {
      onNotify('Invalid Cap', 'Please enter a valid positive number for the invite cap.');
      return;
    }
    try {
      const updated = await updateAdminRoleCodeLimit(roleId, num);
      setRolesList(updated);
      onAdminRolesChange?.(updated);
      setEditingCapRole(null);
      onNotify('Cap Updated', `Invite cap for ${roleLabel} updated to ${num} codes.`);
    } catch {
      onNotify('Error', 'Failed to update invite cap.');
    }
  };

  const handleOpenChangePinModal = (adminRole: AdminRoleConfig) => {
    setPinModalAdmin(adminRole);
    setNewPinValue('');
    setConfirmPinValue('');
    setShowNewPin(false);
    setShowConfirmPin(false);
    setPinModalError('');
    setPinModalSuccess('');
  };

  const handleSavePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinModalAdmin) return;
    setPinModalError('');
    setPinModalSuccess('');

    const targetPin = newPinValue.trim();
    if (!/^\d{4}$/.test(targetPin)) {
      setPinModalError('PIN must be exactly 4 numeric digits.');
      return;
    }
    if (targetPin !== confirmPinValue.trim()) {
      setPinModalError('PIN confirmation does not match.');
      return;
    }

    setIsSavingPin(true);
    try {
      await saveAdminPin(pinModalAdmin.role, targetPin);
      saveCustomPin(pinModalAdmin.role, targetPin);

      if (role === pinModalAdmin.role) {
        const newHash = await hashPin(targetPin);
        localStorage.setItem('admin_pin_hash', newHash);
      }

      const updated = await getMergedAdminRoles();
      setRolesList(updated);
      onAdminRolesChange?.(updated);
      setPinVersion(v => v + 1);
      setPinModalSuccess(`PIN for ${pinModalAdmin.label} updated successfully!`);
      onNotify('PIN Updated', `Successfully updated PIN for ${pinModalAdmin.label}.`);

      setTimeout(() => {
        setPinModalAdmin(null);
        setIsSavingPin(false);
      }, 1100);
    } catch {
      setPinModalError('Failed to save new PIN. Please try again.');
      setIsSavingPin(false);
    }
  };

  const toggleRevealPin = (roleKey: string) => {
    setRevealedPins(prev => {
      const next = new Set(prev);
      if (next.has(roleKey)) next.delete(roleKey);
      else next.add(roleKey);
      return next;
    });
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminFormError('');

    if (!newAdminName.trim()) {
      setAdminFormError('Please enter an admin name or title.');
      return;
    }
    if (!/^\d{4}$/.test(newAdminPin.trim())) {
      setAdminFormError('PIN must be exactly 4 numeric digits.');
      return;
    }

    const baseSlug = newAdminName.trim().toLowerCase().replace(/[^a-z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'admin';
    let roleSlug = baseSlug;
    if (rolesList.some(r => r.role.toLowerCase() === roleSlug.toLowerCase())) {
      roleSlug = `${baseSlug}_${Date.now().toString(36).slice(-4)}`;
    }

    let codeLimitNum: number | undefined = undefined;
    if (newAdminAccessPoint === 'family') {
      codeLimitNum = parseInt(newAdminCodeLimit, 10);
      if (isNaN(codeLimitNum) || codeLimitNum < 1) {
        setAdminFormError('Please enter a valid positive number for the invite cap (e.g. 20, 50).');
        return;
      }
    }

    const roleConfig: AdminRoleConfig = {
      role: roleSlug,
      label: newAdminName.trim(),
      defaultPin: newAdminPin.trim(),
      isMaster: newAdminAccessPoint === 'super',
      accessPoint: newAdminAccessPoint,
      codeLimit: codeLimitNum,
      createdAt: new Date().toISOString(),
    };

    try {
      const updated = await addCustomAdminRole(roleConfig);
      setRolesList(updated);
      onAdminRolesChange?.(updated);
      setNewAdminName('');
      setNewAdminPin('');
      setShowNewAdminPin(false);
      setNewAdminAccessPoint('family');
      setNewAdminCodeLimit('50');
      setAdminFormOpen(false);
      onNotify('Admin Created', `${roleConfig.label} added with ${roleConfig.accessPoint.toUpperCase()} access.`);
    } catch {
      setAdminFormError('Failed to save new admin.');
    }
  };

  const handleDeleteAdminRole = (roleConfig: AdminRoleConfig) => {
    const isPermanent = roleConfig.isPermanent || roleConfig.role === 'ore' || roleConfig.role === 'dara';
    if (isPermanent) {
      onNotify('Protected', 'Ore and Dara are permanent creators and cannot be removed.');
      return;
    }

    setConfirmDialog({
      isOpen: true,
      title: 'Remove Admin Access',
      message: `Are you sure you want to remove ${roleConfig.label} (${roleConfig.role})? Their login PIN and dashboard access will be revoked.`,
      onConfirm: async () => {
        try {
          const updated = await removeCustomAdminRole(roleConfig.role);
          setRolesList(updated);
          onAdminRolesChange?.(updated);
          onNotify('Admin Removed', `${roleConfig.label} was removed.`);
        } catch {
          onNotify('Error', 'Failed to remove admin role.');
        }
      },
    });
  };

  const fallbackCopyTextLegacy = (text: string): boolean => {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  };

  const executeShare = async (code: string, tier: 'general' | 'familyVip', mode: 'share' | 'copy' = 'share') => {
    const target = codes.find(c => c.code === code);
    const creator = target?.created_by || role || '';
    const text = getInviteMessage(code, creator, tier);
    const shouldAttachPoster = shareIncludePicture;
    const posterUrl = shouldAttachPoster
      ? (tier === 'familyVip' ? invitationPosters.familyVipUrl : invitationPosters.generalUrl)
      : '';

    const markShared = async () => {
      setCopiedCode(code);
      const recipient = sharingRecipientName.trim();
      if (target) {
        try {
          await markInviteCodeAsShared(target.id, recipient || undefined);
          setCodes(prev => prev.map(c => c.id === target.id ? {
            ...c,
            is_shared: true,
            assigned_to: recipient || c.assigned_to,
          } : c));
        } catch (e) {
          console.error('Failed to save shared status to DB', e);
        }
      }
      setTimeout(() => setCopiedCode(null), 2500);
      setSharingCode(null);
    };

    // Grab pre-cached poster media synchronously first so Android Chrome never expires user gesture!
    let cached = shouldAttachPoster ? preparedPostersRef.current[tier] : null;
    if (shouldAttachPoster && posterUrl && (!cached || cached.url !== posterUrl)) {
      if (posterUrl.startsWith('data:')) {
        // 100% synchronous decode — zero await before navigator.share!
        try {
          const rawBlob = dataUrlToBlob(posterUrl);
          const mimeType = rawBlob.type && rawBlob.type.startsWith('image/') ? rawBlob.type : 'image/png';
          const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : 'png';
          const fileName = tier === 'familyVip' ? `Ore_and_Dara_VIP_Invitation.${ext}` : `Ore_and_Dara_Invitation.${ext}`;
          const file = new File([rawBlob], fileName, { type: mimeType });
          cached = { url: posterUrl, file, pngBlob: rawBlob };
          preparedPostersRef.current[tier] = cached;
        } catch (decodeErr) {
          console.warn('Could not decode data URL poster:', decodeErr);
        }
      } else {
        try {
          const rawBlob = await fetchPosterBlob(posterUrl);
          const mimeType = rawBlob.type && rawBlob.type.startsWith('image/') ? rawBlob.type : 'image/png';
          const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : 'png';
          const fileName = tier === 'familyVip' ? `Ore_and_Dara_VIP_Invitation.${ext}` : `Ore_and_Dara_Invitation.${ext}`;
          const file = new File([rawBlob], fileName, { type: mimeType });
          cached = { url: posterUrl, file, pngBlob: rawBlob };
          preparedPostersRef.current[tier] = cached;
        } catch (fetchErr) {
          console.warn('Could not load invitation poster image for sharing', fetchErr);
        }
      }
    }

    const filesArray: File[] = shouldAttachPoster && cached?.file ? [cached.file] : [];
    const pngBlob: Blob | null = shouldAttachPoster && cached?.pngBlob ? cached.pngBlob : null;

    // Helper: write BOTH invitation card PNG + invitation message text to clipboard (works on Android Chrome & Desktop!)
    const tryCopyCardAndMessage = async (): Promise<'both' | 'text' | 'none'> => {
      if (pngBlob && navigator.clipboard && navigator.clipboard.write && typeof ClipboardItem !== 'undefined') {
        try {
          const ensuredPng = pngBlob.type === 'image/png' ? pngBlob : await convertBlobToPng(pngBlob);
          const clipboardItem = new ClipboardItem({
            'text/plain': new Blob([text], { type: 'text/plain' }),
            'image/png': ensuredPng,
          });
          await navigator.clipboard.write([clipboardItem]);
          return 'both';
        } catch (writeError) {
          console.warn('Multi-MIME ClipboardItem failed, trying text fallback:', writeError);
        }
      }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          return 'text';
        }
      } catch {}
      return fallbackCopyTextLegacy(text) ? 'text' : 'none';
    };

    // Explicit "Copy" mode
    if (mode === 'copy') {
      const copyResult = await tryCopyCardAndMessage();
      if (copyResult === 'both') {
        await markShared();
        onNotify('Copied Card & Message', `${tier === 'familyVip' ? 'VIP' : 'General'} invitation card & message copied to clipboard!`);
        return;
      }
      // On Android browsers that block image clipboard writes, fall back to native Android share sheet with card + text attached
      if (shouldAttachPoster && filesArray.length > 0 && navigator.share) {
        try {
          const shareData: ShareData = { text };
          if (!navigator.canShare || navigator.canShare({ files: filesArray, text }) || navigator.canShare({ files: filesArray })) {
            shareData.files = filesArray;
          }
          await navigator.share(shareData);
          await markShared();
          onNotify('Invitation Shared', `${tier === 'familyVip' ? 'VIP' : 'General'} card & message shared!`);
          return;
        } catch (e: any) {
          if (e.name === 'AbortError') return;
        }
      }
      if (copyResult === 'text') {
        await markShared();
        onNotify('Message Copied', `Invitation message with code ${code} copied to clipboard!`);
        return;
      }
      onNotify('Error', 'Could not copy to clipboard on this browser.');
      return;
    }

    // Primary "Share" mode: Native Share Sheet (Android/iOS) with card + message attached AND clipboard backup
    if (navigator.share) {
      try {
        const canAttachFiles =
          shouldAttachPoster &&
          filesArray.length > 0 &&
          (!navigator.canShare ||
            navigator.canShare({ files: filesArray, text }) ||
            navigator.canShare({ files: filesArray }));

        // Omit `title` when attaching files so Android Chrome + WhatsApp cleanly map image + caption text
        const shareData: ShareData = canAttachFiles
          ? { files: filesArray, text }
          : { title: tier === 'familyVip' ? 'Ore & Dara VIP Wedding Invitation' : 'Ore & Dara Wedding Invitation', text };

        await navigator.share(shareData);
        // Silent clipboard backup so if a target app on Android stripped the caption, the text is ready to paste
        tryCopyCardAndMessage().catch(() => {});
        await markShared();
        onNotify(
          'Invitation Shared',
          canAttachFiles
            ? `${tier === 'familyVip' ? 'VIP' : 'General'} card & message with code ${code} shared!`
            : `Invitation message with code ${code} shared!`
        );
        return;
      } catch (e: any) {
        if (e.name === 'AbortError') {
          return;
        }
        console.warn('Native share API error, falling back to clipboard:', e);
      }
    }

    // Desktop or Android fallback: Copy BOTH PNG card image + message text to clipboard
    const copyResult = await tryCopyCardAndMessage();
    if (copyResult === 'both') {
      await markShared();
      onNotify('Copied to Clipboard', `${tier === 'familyVip' ? 'VIP' : 'General'} card image & invite message copied!`);
      return;
    }
    if (copyResult === 'text') {
      await markShared();
      onNotify('Copied to Clipboard', `Invitation message with code ${code} copied!`);
      return;
    }
    onNotify('Error', 'Failed to copy to clipboard.');
    setSharingCode(null);
  };

  const handleUploadPoster = async (e: React.ChangeEvent<HTMLInputElement>, tier: 'general' | 'familyVip') => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploadingPoster(tier);
    try {
      const url = await uploadInvitationPoster(file, tier);
      const updated: InvitationPostersConfig = {
        ...invitationPosters,
        [tier === 'general' ? 'generalUrl' : 'familyVipUrl']: url,
        [tier === 'general' ? 'generalUpdatedAt' : 'familyVipUpdatedAt']: new Date().toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        })
      };
      setInvitationPosters(updated);
      await saveStoredInvitationPosters(updated);
      onNotify('Poster Updated', `${tier === 'familyVip' ? 'Family & VIP' : 'General'} invitation poster updated.`);
    } catch (err) {
      console.error(err);
      onNotify('Upload Failed', 'Failed to upload new poster.');
    } finally {
      setIsUploadingPoster(null);
      e.target.value = '';
    }
  };

  const handleResetPoster = (tier: 'general' | 'familyVip') => {
    setConfirmDialog({
      isOpen: true,
      title: 'Reset Poster',
      message: `Are you sure you want to restore the default ${tier === 'familyVip' ? 'Family & VIP' : 'General'} invitation poster?`,
      onConfirm: () => {
        const updated: InvitationPostersConfig = {
          ...invitationPosters,
          [tier === 'general' ? 'generalUrl' : 'familyVipUrl']: tier === 'general' ? DEFAULT_POSTERS.generalUrl : DEFAULT_POSTERS.familyVipUrl,
          [tier === 'general' ? 'generalUpdatedAt' : 'familyVipUpdatedAt']: 'Default Asset'
        };
        setInvitationPosters(updated);
        saveStoredInvitationPosters(updated);
        onNotify('Poster Reset', `${tier === 'familyVip' ? 'Family & VIP' : 'General'} poster restored to default.`);
      }
    });
  };

  const handleSaveMessage = async (tier: 'general' | 'familyVip') => {
    setIsSavingMessage(tier);
    try {
      const draft = tier === 'general' ? generalMsgDraft : familyVipMsgDraft;
      const nowStr = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      const updated: InvitationPostersConfig = {
        ...invitationPosters,
        [tier === 'general' ? 'generalMessage' : 'familyVipMessage']: draft,
        [tier === 'general' ? 'generalMessageUpdatedAt' : 'familyVipMessageUpdatedAt']: `Edited ${nowStr}`
      };
      setInvitationPosters(updated);
      await saveStoredInvitationPosters(updated);
      onNotify('Message Saved', `${tier === 'familyVip' ? 'Family & VIP' : 'General'} invitation message saved and synced across all devices.`);
    } catch (err) {
      console.error('Failed to save invitation message:', err);
      onNotify('Error', 'Failed to save invitation message.');
    } finally {
      setIsSavingMessage(null);
    }
  };

  const handleResetMessage = (tier: 'general' | 'familyVip') => {
    setConfirmDialog({
      isOpen: true,
      title: 'Reset Message to Default',
      message: `Are you sure you want to restore the default ${tier === 'familyVip' ? 'Family & VIP' : 'General'} invitation message? Any unsaved edits will be discarded.`,
      onConfirm: async () => {
        const defaultText = tier === 'general' ? DEFAULT_INVITATION_MESSAGES.general : DEFAULT_INVITATION_MESSAGES.familyVip;
        if (tier === 'general') setGeneralMsgDraft(defaultText);
        else setFamilyVipMsgDraft(defaultText);

        const updated: InvitationPostersConfig = {
          ...invitationPosters,
          [tier === 'general' ? 'generalMessage' : 'familyVipMessage']: defaultText,
          [tier === 'general' ? 'generalMessageUpdatedAt' : 'familyVipMessageUpdatedAt']: 'Default Template'
        };
        setInvitationPosters(updated);
        await saveStoredInvitationPosters(updated);
        onNotify('Message Reset', `${tier === 'familyVip' ? 'Family & VIP' : 'General'} invitation message restored to default template.`);
      }
    });
  };

  const handleInsertPlaceholder = (tier: 'general' | 'familyVip', tag: '{code}' | '{link}') => {
    if (tier === 'general') {
      setGeneralMsgDraft(prev => prev ? `${prev} ${tag}` : tag);
    } else {
      setFamilyVipMsgDraft(prev => prev ? `${prev} ${tag}` : tag);
    }
    onNotify('Placeholder Added', `Added ${tag} to ${tier === 'familyVip' ? 'Family & VIP' : 'General'} message draft.`);
  };

  const handleReallocateRsvpCode = (rsvp: RsvpSubmission, matchingCode?: InviteCode) => {
    const guestName = `${rsvp.firstName} ${rsvp.lastName}`.trim();
    const creator = matchingCode?.created_by || (creatorFilter !== 'all' ? creatorFilter : (role || 'ore'));
    const oldCodeStr = matchingCode ? `code ${matchingCode.code}` : `the invite code for ${guestName}`;

    setConfirmDialog({
      isOpen: true,
      title: 'Re-allocate Invite Code',
      message: `Are you sure you want to re-allocate ${oldCodeStr} (guest: ${guestName})? This will permanently invalidate ${oldCodeStr} so they cannot reuse it, and generate a brand new code in your Available pool for a new guest.`,
      onConfirm: async () => {
        try {
          let newCodeStr = '';
          if (matchingCode) {
            const res = await reallocateInviteCode(matchingCode.id, creator);
            newCodeStr = typeof res === 'object' && (res as any)?.code ? (res as any).code : String(res);
          } else {
            newCodeStr = await generateInviteCode(creator);
          }
          const updatedCodes = await getInviteCodes(isSuperAdmin ? undefined : role);
          setCodes(updatedCodes);
          onNotify(
            'Code Re-allocated',
            `Seat freed for ${guestName}! Fresh code ${newCodeStr} has been generated and added to Available codes.`
          );
        } catch (err: any) {
          console.error(err);
          onNotify('Error', `Failed to re-allocate invite code: ${err?.message || 'Unknown error'}`);
        }
      }
    });
  };

  const handleReallocateCode = (id: string, oldCode: string, creator: string) => {
    setConfirmDialog({
      isOpen: true,
      title: 'Re-allocate Invite Code',
      message: `Are you sure you want to replace code ${oldCode} with a freshly generated code? The old code ${oldCode} will be permanently removed so previous recipients cannot use it.`,
      onConfirm: async () => {
        try {
          const newCode = await reallocateInviteCode(id, creator);
          const updatedCodes = await getInviteCodes(isSuperAdmin ? undefined : role);
          setCodes(updatedCodes);
          const newCodeStr = typeof newCode === 'object' && (newCode as any).code ? (newCode as any).code : String(newCode);
          onNotify('Code Re-allocated', `Old code ${oldCode} replaced. Fresh code generated: ${newCodeStr}`);
        } catch (err: any) {
          console.error(err);
          onNotify('Error', `Failed to re-allocate invite code: ${err?.message || 'Unknown error'}`);
        }
      }
    });
  };

  const handleDeleteRsvp = (id: string) => {
    setConfirmDialog({
      isOpen: true,
      title: 'Delete RSVP',
      message: 'Are you sure you want to permanently delete this RSVP from the database?',
      onConfirm: async () => {
        try {
          await deleteRsvp(id);
          setRsvps((prev) => prev.filter((r) => r.id !== id));
          onNotify('RSVP Deleted', 'The guest entry was deleted from the database.');
        } catch (err) {
          console.error(err);
          onNotify('Error', 'Failed to delete RSVP from database.');
        }
      }
    });
  };

  const handleDeletePledge = (id: string) => {
    setConfirmDialog({
      isOpen: true,
      title: 'Delete Pledge',
      message: 'Are you sure you want to permanently delete this gift payment entry from the database?',
      onConfirm: async () => {
        try {
          await deleteGiftPledge(id);
          setPledges((prev) => prev.filter((p) => p.id !== id));
          onNotify('Pledge Deleted', 'The gift payment entry was deleted from the database.');
        } catch (err) {
          console.error(err);
          onNotify('Error', 'Failed to delete pledge from database.');
        }
      }
    });
  };

  const handleDeleteReservation = (id: string, itemId: string, guestName?: string, isPaid?: boolean) => {
    setConfirmDialog({
      isOpen: true,
      title: isPaid ? 'Delete Reservation Record' : 'Release Reservation',
      message: isPaid
        ? `Are you sure you want to delete this fulfilled reservation record for ${guestName || 'this guest'}? The gift payment record will remain safe in Gift Payments.`
        : `Are you sure you want to release the reservation held by ${guestName || 'this guest'}? The item will immediately become available again.`,
      onConfirm: async () => {
        try {
          await deleteReservation(id, itemId);
          setReservations((prev) => prev.filter((r) => r.id !== id));
          onNotify(
            isPaid ? 'Record Deleted' : 'Reservation Released',
            isPaid ? 'The reservation record was removed.' : 'The item reservation was cancelled and released.'
          );
        } catch (err) {
          console.error(err);
          onNotify('Error', 'Failed to release reservation.');
        }
      }
    });
  };

  const handleSendReminder = async (r: GiftReminder) => {
    if (r.isPaid) {
      onNotify('Already Paid', 'This gift has already been paid for. No reminder email needed.');
      return;
    }
    if (!r.email) {
      onNotify('Error', 'This reservation has no email address.');
      return;
    }
    
    setConfirmDialog({
      isOpen: true,
      title: 'Send Reminder Email',
      message: `Are you sure you want to send a reminder email to ${r.reservedByName || 'this guest'} at ${r.email}?`,
      onConfirm: async () => {
        try {
          const res = await sendReservationReminderEmail({
            guestName: r.reservedByName || 'Guest',
            guestEmail: r.email as string,
            itemName: r.itemName,
            itemPrice: r.itemPrice || '',
            expiresAt: r.expiresAt || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
          });
          
          if (res.success) {
            onNotify('Reminder Sent', `A reminder email was sent to ${r.email}.`);
          } else {
            throw new Error('Email failed to send');
          }
        } catch (err) {
          console.error(err);
          onNotify('Error', 'Failed to send reminder email.');
        }
      }
    });
  };

  const handleAddWishlistItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemName || !newItemPrice || !newItemImage) return;

    const priceNum = parseInt(newItemPrice.replace(/\D/g, ''), 10) || 0;
    if (priceNum <= 0) {
      alert('Please enter a valid price greater than 0.');
      return;
    }

    setIsSubmittingItem(true);
    try {
      const formatted = priceNum.toLocaleString('en-NG', { style: 'currency', currency: 'NGN', minimumFractionDigits: 0 });
      const qty = parseInt(newItemQuantity, 10) || 1;

      if (editingItemId) {
        // Update existing item
        const updatedItem = await updateWishlistItem({
          id: editingItemId,
          name: newItemName,
          quantity: qty,
          price: priceNum,
          formattedPrice: formatted,
          category: newItemCategory,
          image: newItemImage,
          description: newItemDesc
        });

        setWishlistItems(wishlistItems.map(i => i.id === editingItemId ? updatedItem : i));
        onNotify('Item Updated', `${newItemName} was updated successfully.`);
      } else {
        // Add new item
        const newItem = await saveWishlistItem({
          name: newItemName,
          quantity: qty,
          price: priceNum,
          formattedPrice: formatted,
          category: newItemCategory,
          image: newItemImage,
          description: newItemDesc
        });

        setWishlistItems([...wishlistItems, newItem]);
        onNotify('Item Added', `${newItemName} was added to the wishlist.`);
      }
      
      // Reset form
      setNewItemName('');
      setNewItemPrice('');
      setNewItemImage('');
      setNewItemDesc('');
      setNewItemQuantity('1');
      setIsAddingItem(false);
      setEditingItemId(null);
    } catch (err) {
      console.error(err);
      alert(editingItemId ? 'Failed to update wishlist item.' : 'Failed to add wishlist item. Please verify your Supabase wishlist_items table.');
    }
    setIsSubmittingItem(false);
  };

  const handleEditWishlistItem = (item: WishlistItem) => {
    setEditingItemId(item.id);
    setNewItemName(item.name);
    setNewItemCategory(item.category);
    setNewItemPrice(String(item.price));
    setNewItemQuantity(String(item.quantity));
    setNewItemImage(item.image);
    setNewItemDesc(item.description);
    setIsAddingItem(true);
    setTimeout(() => {
      document.getElementById('wishlist-form-container')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const handleDeleteWishlistItem = async (id: string) => {
    setConfirmDialog({
      isOpen: true,
      title: 'Delete Wishlist Item',
      message: 'Are you sure you want to completely remove this item from the wishlist?',
      onConfirm: async () => {
        try {
          await deleteWishlistItem(id);
          setWishlistItems(wishlistItems.filter(i => i.id !== id));
          onNotify('Item Deleted', 'The wishlist item was removed.');
        } catch (err) {
          console.error(err);
          onNotify('Error', 'Failed to delete item.');
        }
      }
    });
  };


  return (
    <div 
      className="fixed inset-0 z-50 h-[100dvh] w-full bg-brand-ivory flex flex-col font-sans overflow-y-auto sm:overflow-hidden"
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      data-lenis-prevent="true"
      style={{ WebkitOverflowScrolling: 'touch' }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      {/* Header */}
      <div className="bg-brand-espresso px-4 sm:px-12 py-3.5 sm:py-6 flex flex-row items-center justify-between gap-3 shrink-0 shadow-md z-20">
        <div className="min-w-0">
          <h2 className="text-lg sm:text-2xl font-serif text-brand-goldLight truncate">Oluwadara & Oreoluwa</h2>
          <p className="text-brand-cream/70 text-[10px] sm:text-xs font-sans tracking-widest uppercase mt-0.5 sm:mt-1.5 flex items-center gap-2">
            <span>{currentRoleConfig?.label || 'Admin Dashboard'}</span>
            {isCoordinator && (
              <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-200 text-[9px] font-bold">Coordinator</span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isSuperAdmin && currentRoleConfig && (
            <button
              onClick={() => handleOpenChangePinModal(currentRoleConfig)}
              className="hidden sm:flex items-center gap-1.5 px-3.5 py-2 bg-brand-gold/15 hover:bg-brand-gold/25 border border-brand-gold/30 rounded-xl text-brand-goldLight transition-colors text-xs font-semibold tracking-wider uppercase cursor-pointer"
              title="Change your 4-digit PIN"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Change PIN</span>
            </button>
          )}
          <button
            onClick={onClose}
            className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 sm:py-2 bg-brand-cream/10 rounded-xl text-brand-cream hover:bg-brand-gold hover:text-brand-espresso transition-colors text-xs sm:text-sm font-semibold tracking-wider uppercase shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span>Log Out</span>
          </button>
        </div>
      </div>

      {/* Navigation Tabs — 2-Column Grid on Mobile, Horizontal Bar on Desktop */}
      <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 px-3.5 sm:px-12 py-3 sm:pt-6 sm:pb-0 shrink-0 sm:overflow-x-auto no-scrollbar bg-brand-ivory z-10 border-b border-brand-sand/50" data-lenis-prevent="true">
        <button
          onClick={() => setActiveTab('rsvps')}
          className={`px-3 sm:px-6 py-2.5 sm:py-3 rounded-xl sm:rounded-t-2xl sm:rounded-b-none text-[11px] sm:text-xs font-sans font-bold tracking-wider sm:tracking-widest uppercase transition-all flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap border sm:border-0 ${
            activeTab === 'rsvps'
              ? 'bg-brand-espresso text-brand-goldLight border-brand-espresso shadow-sm'
              : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/50'
          }`}
        >
          <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span className="truncate">{isFamilyAdmin ? 'My Guests' : 'Guest RSVPs'}</span>
        </button>

        {!isCoordinator && (
          <button
            onClick={() => setActiveTab('codes')}
            className={`px-3 sm:px-6 py-2.5 sm:py-3 rounded-xl sm:rounded-t-2xl sm:rounded-b-none text-[11px] sm:text-xs font-sans font-bold tracking-wider sm:tracking-widest uppercase transition-all flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap border sm:border-0 ${
              activeTab === 'codes'
                ? 'bg-brand-espresso text-brand-goldLight border-brand-espresso shadow-sm'
                : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/50'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">{isFamilyAdmin ? 'My Codes' : 'Invite Codes'}</span>
          </button>
        )}

        {isSuperAdmin && (
          <>
            <button
              onClick={() => setActiveTab('gifts')}
              className={`px-3 sm:px-6 py-2.5 sm:py-3 rounded-xl sm:rounded-t-2xl sm:rounded-b-none text-[11px] sm:text-xs font-sans font-bold tracking-wider sm:tracking-widest uppercase transition-all flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap border sm:border-0 ${
                activeTab === 'gifts'
                  ? 'bg-brand-espresso text-brand-goldLight border-brand-espresso shadow-sm'
                  : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/50'
              }`}
            >
              <Gift className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="truncate">Gift Payments</span>
            </button>

            <button
              onClick={() => setActiveTab('wishlist')}
              className={`px-3 sm:px-6 py-2.5 sm:py-3 rounded-xl sm:rounded-t-2xl sm:rounded-b-none text-[11px] sm:text-xs font-sans font-bold tracking-wider sm:tracking-widest uppercase transition-all flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap border sm:border-0 ${
                activeTab === 'wishlist'
                  ? 'bg-brand-espresso text-brand-goldLight border-brand-espresso shadow-sm'
                  : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/50'
              }`}
            >
              <Heart className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="truncate">Wishlist</span>
            </button>

            <button
              onClick={() => setActiveTab('reservations')}
              className={`px-3 sm:px-6 py-2.5 sm:py-3 rounded-xl sm:rounded-t-2xl sm:rounded-b-none text-[11px] sm:text-xs font-sans font-bold tracking-wider sm:tracking-widest uppercase transition-all flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap border sm:border-0 ${
                activeTab === 'reservations'
                  ? 'bg-brand-espresso text-brand-goldLight border-brand-espresso shadow-sm'
                  : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/50'
              }`}
            >
              <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="truncate">Reservations</span>
              {reservationStats.active > 0 ? (
                <span className="bg-brand-gold text-brand-espresso font-bold px-1.5 sm:px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] shrink-0">
                  {reservationStats.active}
                </span>
              ) : reservations.length > 0 ? (
                <span className="bg-brand-sand/70 text-brand-muted font-medium px-1.5 sm:px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] shrink-0">
                  {reservations.length}
                </span>
              ) : null}
            </button>

            <button
              onClick={() => setActiveTab('invitations')}
              className={`px-3 sm:px-6 py-2.5 sm:py-3 rounded-xl sm:rounded-t-2xl sm:rounded-b-none text-[11px] sm:text-xs font-sans font-bold tracking-wider sm:tracking-widest uppercase transition-all flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap border sm:border-0 ${
                activeTab === 'invitations'
                  ? 'bg-brand-espresso text-brand-goldLight border-brand-espresso shadow-sm'
                  : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/50'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="truncate">Invitations</span>
            </button>

            <button
              onClick={() => setActiveTab('admins')}
              className={`col-span-2 sm:col-span-1 px-3 sm:px-6 py-2.5 sm:py-3 rounded-xl sm:rounded-t-2xl sm:rounded-b-none text-[11px] sm:text-xs font-sans font-bold tracking-wider sm:tracking-widest uppercase transition-all flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap border sm:border-0 ${
                activeTab === 'admins'
                  ? 'bg-brand-espresso text-brand-goldLight border-brand-espresso shadow-sm'
                  : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/50'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="truncate">Admins & Roles</span>
            </button>
          </>
        )}
      </div>

      {/* Content Area */}
      <div className="sm:flex-1 sm:min-h-0 sm:overflow-y-auto bg-brand-ivory p-3.5 sm:p-8 lg:p-12 pb-20 sm:pb-12" style={{ WebkitOverflowScrolling: 'touch' }} data-lenis-prevent="true">
        <div className="max-w-7xl mx-auto">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-24 gap-4">
              <div className="w-10 h-10 border-4 border-brand-gold/30 border-t-brand-gold rounded-full animate-spin" />
              <p className="text-sm text-brand-muted font-sans tracking-wider uppercase">Loading dashboard…</p>
            </div>
          ) : (
          <div>
            {activeTab === 'rsvps' && (
              <div className="space-y-8">
                {/* RSVP Stats */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-5">
                  <button
                    onClick={() => setRsvpAttendanceFilter(rsvpAttendanceFilter === 'attending' ? 'all' : 'attending')}
                    className={`text-left p-4 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm transition-all border-2 ${
                      rsvpAttendanceFilter === 'attending'
                        ? 'bg-emerald-50/70 border-emerald-600 ring-2 ring-emerald-500/30'
                        : 'bg-white border-transparent hover:border-emerald-200'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1 sm:mb-2">
                      <p className="text-[10px] sm:text-xs uppercase tracking-widest text-brand-muted font-bold">Attending</p>
                      {rsvpAttendanceFilter === 'attending' && (
                        <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-emerald-200 text-emerald-800">Filtered</span>
                      )}
                    </div>
                    <p className="text-3xl sm:text-4xl font-sans font-semibold text-emerald-700">{rsvpCounts.attending}</p>
                  </button>

                  <button
                    onClick={() => setRsvpAttendanceFilter(rsvpAttendanceFilter === 'declined' ? 'all' : 'declined')}
                    className={`text-left p-4 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm transition-all border-2 ${
                      rsvpAttendanceFilter === 'declined'
                        ? 'bg-rose-50/70 border-rose-600 ring-2 ring-rose-500/30'
                        : 'bg-white border-transparent hover:border-rose-200'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1 sm:mb-2">
                      <p className="text-[10px] sm:text-xs uppercase tracking-widest text-brand-muted font-bold">Declined</p>
                      {rsvpAttendanceFilter === 'declined' && (
                        <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-rose-200 text-rose-800">Filtered</span>
                      )}
                    </div>
                    <p className="text-3xl sm:text-4xl font-sans font-semibold text-rose-700">{rsvpCounts.declined}</p>
                  </button>

                  <button
                    onClick={() => setRsvpAttendanceFilter(rsvpAttendanceFilter === 'checked_in' ? 'all' : 'checked_in')}
                    className={`text-left p-4 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm transition-all border-2 cursor-pointer ${
                      rsvpAttendanceFilter === 'checked_in'
                        ? 'bg-indigo-50/70 border-indigo-600 ring-2 ring-indigo-500/30'
                        : 'bg-white border-transparent hover:border-indigo-200'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1 sm:mb-2">
                      <p className="text-[10px] sm:text-xs uppercase tracking-widest text-brand-muted font-bold">Checked In</p>
                      <span className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded-full ${
                        rsvpAttendanceFilter === 'checked_in' ? 'bg-indigo-200 text-indigo-900' : 'bg-indigo-100 text-indigo-800'
                      }`}>
                        {rsvpAttendanceFilter === 'checked_in' ? 'Filtered' : (isCheckInOpen ? 'Live' : 'Dec 12')}
                      </span>
                    </div>
                    <p className="text-3xl sm:text-4xl font-sans font-semibold text-indigo-700">{rsvpCounts.checkedIn}</p>
                  </button>

                  <button
                    onClick={() => setRsvpAttendanceFilter('all')}
                    className={`text-left p-4 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm transition-all border-2 ${
                      rsvpAttendanceFilter === 'all'
                        ? 'bg-brand-cream/40 border-brand-espresso ring-2 ring-brand-gold/30'
                        : 'bg-white border-transparent hover:border-brand-sand'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1 sm:mb-2">
                      <p className="text-[10px] sm:text-xs uppercase tracking-widest text-brand-muted font-bold">Total Responses</p>
                      {rsvpAttendanceFilter === 'all' && (
                        <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-brand-gold/20 text-brand-goldDark">All</span>
                      )}
                    </div>
                    <p className="text-3xl sm:text-4xl font-sans font-semibold text-brand-espresso">{rsvpCounts.total}</p>
                  </button>
                </div>

                {/* RSVP Actions & Table */}
                <div className="bg-white rounded-3xl shadow-sm overflow-hidden flex flex-col">
                  {/* Table Header & Actions */}
                  <div className="p-6 border-b border-brand-sand/30 flex flex-col xl:flex-row justify-between items-start xl:items-center gap-6 bg-white">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-6 w-full">
                      <h3 className="font-serif text-2xl text-brand-espresso shrink-0">Guest List</h3>
                      
                      <div className="flex flex-col gap-2.5 w-full sm:w-auto">
                        {/* Guest Search Bar */}
                        <div className="relative w-full sm:w-72">
                          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-brand-muted pointer-events-none" />
                          <input
                            type="text"
                            placeholder="Search guest name or email..."
                            value={guestSearchQuery}
                            onChange={(e) => setGuestSearchQuery(e.target.value)}
                            className="w-full pl-9 pr-8 py-2 bg-brand-cream/30 border border-brand-sand/50 rounded-xl text-xs font-sans text-brand-espresso placeholder:text-brand-muted/70 focus:outline-none focus:ring-1 focus:ring-brand-gold/60"
                          />
                          {guestSearchQuery && (
                            <button
                              onClick={() => setGuestSearchQuery('')}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-brand-muted hover:text-brand-espresso"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        {/* Attendance Status Filter */}
                        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 shrink-0 -mx-1 px-1">
                          <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-brand-sand/30 rounded-xl text-brand-muted text-[11px] font-bold uppercase tracking-wider shrink-0">
                            <Filter className="w-3 h-3" /> Status
                          </div>
                          {[
                            { id: 'all', label: `All (${rsvpCounts.total})` },
                            { id: 'attending', label: `Attending (${rsvpCounts.attending})` },
                            { id: 'checked_in', label: `Checked In (${rsvpCounts.checkedIn})` },
                            { id: 'declined', label: `Declined (${rsvpCounts.declined})` }
                          ].map((s) => (
                            <button
                              key={s.id}
                              onClick={() => setRsvpAttendanceFilter(s.id as any)}
                              className={`px-3.5 py-1.5 rounded-xl text-xs font-sans font-bold uppercase tracking-wider transition-all border shrink-0 whitespace-nowrap cursor-pointer ${
                                rsvpAttendanceFilter === s.id
                                  ? s.id === 'attending'
                                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                                    : s.id === 'checked_in'
                                    ? 'bg-indigo-700 text-white border-indigo-700 shadow-sm'
                                    : s.id === 'declined'
                                    ? 'bg-rose-700 text-white border-rose-700 shadow-sm'
                                    : 'bg-brand-espresso text-brand-goldLight border-brand-espresso shadow-sm'
                                  : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/30'
                              }`}
                            >
                              {s.label}
                            </button>
                          ))}
                        </div>

                        {/* Guest Category Filter Pills */}
                        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 shrink-0 -mx-1 px-1">
                          <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-brand-sand/30 rounded-xl text-brand-muted text-[11px] font-bold uppercase tracking-wider shrink-0">
                            <Filter className="w-3 h-3" /> Category
                          </div>
                          <button
                            onClick={() => setRsvpCategoryFilter('all')}
                            className={`px-3 py-1.5 rounded-xl text-xs font-sans font-bold transition-all border shrink-0 whitespace-nowrap cursor-pointer ${
                              rsvpCategoryFilter === 'all'
                                ? 'bg-brand-espresso text-brand-goldLight border-brand-espresso shadow-sm'
                                : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/30'
                            }`}
                          >
                            All
                          </button>
                          <button
                            onClick={() => setRsvpCategoryFilter('uncategorized')}
                            className={`px-3 py-1.5 rounded-xl text-xs font-sans font-bold transition-all border shrink-0 whitespace-nowrap cursor-pointer ${
                              rsvpCategoryFilter === 'uncategorized'
                                ? 'bg-slate-700 text-white border-slate-700 shadow-sm'
                                : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/30'
                            }`}
                          >
                            Uncategorized ({rsvps.filter(r => !r.category).length})
                          </button>
                          {allGuestCategories.map((cat) => {
                            const count = rsvps.filter(r => r.category === cat).length;
                            return (
                              <button
                                key={cat}
                                onClick={() => setRsvpCategoryFilter(rsvpCategoryFilter === cat ? 'all' : cat)}
                                className={`px-3 py-1.5 rounded-xl text-xs font-sans font-bold transition-all border shrink-0 whitespace-nowrap cursor-pointer ${
                                  rsvpCategoryFilter === cat
                                    ? 'bg-brand-goldDark text-white border-brand-goldDark shadow-sm'
                                    : 'bg-white text-brand-espresso border-brand-sand/60 hover:bg-brand-cream/60'
                                }`}
                              >
                                {cat} ({count})
                              </button>
                            );
                          })}
                          {isAddingCategory ? (
                            <form onSubmit={handleAddCustomCategory} className="flex items-center gap-1 shrink-0">
                              <input
                                type="text"
                                autoFocus
                                value={newCategoryDraft}
                                onChange={(e) => setNewCategoryDraft(e.target.value)}
                                placeholder="New category..."
                                className="px-2.5 py-1 text-xs rounded-lg border border-brand-goldDark bg-white text-brand-espresso w-32 focus:outline-none"
                              />
                              <button
                                type="submit"
                                className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                                title="Save category"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => { setIsAddingCategory(false); setNewCategoryDraft(''); }}
                                className="p-1.5 rounded-lg bg-brand-sand/40 text-brand-muted hover:text-brand-espresso cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setIsAddingCategory(true)}
                              className="px-2.5 py-1.5 rounded-xl text-xs font-sans font-bold text-brand-goldDark border border-dashed border-brand-gold/70 hover:bg-brand-gold/10 shrink-0 whitespace-nowrap flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" /> New Category
                            </button>
                          )}
                        </div>

                        {/* Creator Filter for Super Admin */}
                        {isSuperAdmin && (
                          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                            <div className="flex items-center gap-1.5 px-3 py-2 bg-brand-sand/30 rounded-xl text-brand-muted text-xs font-bold uppercase tracking-wider mr-2">
                              <Filter className="w-3.5 h-3.5" /> Creator
                            </div>
                          {(() => {
                            const getCreatorRsvpCount = (creatorId: string): number => {
                              if (creatorId === 'all') return rsvps.length;
                              const creatorCodes = codes.filter(c => c.created_by === creatorId && c.is_used && c.used_by);
                              const usedNames = creatorCodes.map(c => c.used_by!.trim().toLowerCase());
                              return rsvps.filter(r => usedNames.includes(`${r.firstName.trim()} ${r.lastName.trim()}`.toLowerCase())).length;
                            };

                            const creatorFilters = [
                              { id: 'all', label: 'All' },
                              ...rolesList
                                .filter(r => r.accessPoint !== 'coordinator')
                                .map(r => ({
                                  id: r.role,
                                  label: r.label.replace(/\s*\(Super Admin\)/i, ''),
                                })),
                            ];

                            return creatorFilters.map((f) => {
                              const count = getCreatorRsvpCount(f.id);
                              return (
                                <button
                                  key={f.id}
                                  onClick={() => setCreatorFilter(f.id)}
                                  className={`px-3.5 py-1.5 rounded-xl text-xs font-sans font-bold uppercase tracking-wider transition-all border shrink-0 whitespace-nowrap ${
                                    creatorFilter === f.id 
                                      ? 'bg-brand-espresso text-brand-goldLight border-brand-espresso shadow-md' 
                                      : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/30 hover:border-brand-sand'
                                  }`}
                                >
                                  {f.label} ({count})
                                </button>
                              );
                            });
                          })()}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0 w-full xl:w-auto mt-4 xl:mt-0">
                      {(isSuperAdmin || isCoordinator) && (
                        <button
                          type="button"
                          onClick={() => setBulkAddOpen(true)}
                          className="flex items-center justify-center gap-2 px-5 py-3 bg-brand-goldDark text-white text-xs font-sans uppercase tracking-wider rounded-xl hover:bg-brand-espresso transition-colors font-bold shadow-sm cursor-pointer"
                        >
                          <UserPlus className="w-4 h-4" /> + Add Guests
                        </button>
                      )}
                      <button
                        onClick={async () => {
                          if (rsvps.length === 0) {
                            onNotify('Export Failed', 'No RSVPs to export');
                            return;
                          }
                          
                          try {
                            const XLSX = await import('xlsx');
                            const wb = XLSX.utils.book_new();
                            
                            const formatData = (data: typeof rsvps) => data.map(r => ({
                              'First Name': r.firstName,
                              'Last Name': r.lastName,
                              'Category': r.category || 'Uncategorized',
                              'Source': r.relation?.startsWith('Manual') ? 'Added Manually' : 'Online RSVP',
                              'Group / Relation': r.relation || '',
                              'Email': r.email || '',
                              'Attendance': r.attendance === 'yes' ? 'Attending' : 'Declined',
                              'Check-In Status': r.isCheckedIn ? 'Checked In' : 'Not Checked In',
                              'Check-In Time': r.checkedInAt ? new Date(r.checkedInAt).toLocaleTimeString() : '',
                              'Message': r.message || '',
                              'Submitted At': new Date(r.submittedAt).toLocaleString()
                            }));

                            if (isSuperAdmin) {
                              rolesList
                                .filter(r => r.accessPoint !== 'coordinator')
                                .forEach(creatorRole => {
                                  const creatorCodes = codes.filter(c => c.created_by === creatorRole.role && c.is_used && c.used_by);
                                  const usedNames = creatorCodes.map(c => c.used_by!.trim().toLowerCase());
                                  const roleRsvps = rsvps.filter(r => usedNames.includes(`${r.firstName.trim()} ${r.lastName.trim()}`.toLowerCase()));
                                  
                                  if (roleRsvps.length > 0) {
                                    const ws = XLSX.utils.json_to_sheet(formatData(roleRsvps));
                                    const sheetName = creatorRole.label.replace(/\s*\(Super Admin\)/i, '').replace(/[:\\/?*\[\]]/g, '').slice(0, 31);
                                    XLSX.utils.book_append_sheet(wb, ws, sheetName);
                                  }
                                });
                              
                              const wsAll = XLSX.utils.json_to_sheet(formatData(rsvps));
                              XLSX.utils.book_append_sheet(wb, wsAll, 'All RSVPs');
                            } else {
                              const ws = XLSX.utils.json_to_sheet(formatData(filteredRsvps));
                              XLSX.utils.book_append_sheet(wb, ws, 'My Guest List');
                            }
                            
                            XLSX.writeFile(wb, `Ore_Dara_Wedding_Guestlist_${new Date().toISOString().split('T')[0]}.xlsx`);
                          } catch (e) {
                            console.error('Export error:', e);
                            onNotify('Export Failed', 'There was an error generating the Excel file.');
                          }
                        }}
                        className="flex items-center justify-center gap-2 px-5 py-3 bg-brand-espresso text-brand-goldLight text-xs font-sans uppercase tracking-wider rounded-xl hover:bg-brand-charcoal transition-colors font-bold shrink-0 cursor-pointer"
                      >
                        <Download className="w-4 h-4" /> Export Excel
                      </button>
                    </div>
                  </div>

                  {/* Mobile-First Guest Cards (Zero Horizontal Scroll to Check In!) */}
                  <div className="md:hidden divide-y divide-brand-sand/40">
                    {filteredRsvps.length === 0 ? (
                      <div className="p-10 text-center text-brand-muted text-sm font-sans">
                        {rsvps.length > 0 ? 'No guests found for this filter.' : 'No RSVPs received yet.'}
                      </div>
                    ) : (
                      filteredRsvps.map((rsvp, index) => {
                        const fn = (rsvp.firstName || '').trim().toLowerCase().replace(/\s+/g, ' ');
                        const ln = (rsvp.lastName || '').trim().toLowerCase().replace(/\s+/g, ' ');
                        const guestFullName = `${fn} ${ln}`.trim();
                        const matchingCode = codes.find(c => {
                          if (!c.is_used || !c.used_by) return false;
                          const ub = c.used_by.trim().toLowerCase().replace(/\s+/g, ' ');
                          if (ub === guestFullName) return true;
                          if (fn && ln && ub.includes(fn) && ub.includes(ln)) return true;
                          return false;
                        });

                        return (
                          <div key={rsvp.id} className="p-4 space-y-3 bg-white">
                            {/* Top Row: Name + Status + Check-In */}
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-[11px] font-mono text-brand-muted/70">#{index + 1}</span>
                                  <h4 className="font-sans font-bold text-base text-brand-espresso leading-tight">
                                    {rsvp.firstName} {rsvp.lastName}
                                  </h4>
                                </div>
                                <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                    rsvp.attendance === 'yes' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                                  }`}>
                                    {rsvp.attendance === 'yes' ? 'Attending' : 'Declined'}
                                  </span>
                                  {rsvp.relation?.startsWith('Manual') && (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200">
                                      Added Manually
                                    </span>
                                  )}
                                  {rsvp.isCheckedIn && rsvp.checkedInAt && (
                                    <span className="text-[10px] font-mono text-emerald-700 font-semibold">
                                      Arrived {new Date(rsvp.checkedInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* Direct Check-In Button right beside name (Zero Scroll!) */}
                              <button
                                onClick={() => handleToggleCheckIn(rsvp)}
                                disabled={!isCheckInOpen}
                                className={`px-3 py-2 rounded-xl text-[11px] font-sans font-bold flex items-center gap-1.5 transition-all shadow-sm shrink-0 ${
                                  !isCheckInOpen
                                    ? 'bg-brand-sand/30 text-brand-muted border border-brand-sand/60 cursor-not-allowed opacity-80'
                                    : rsvp.isCheckedIn
                                      ? 'bg-emerald-600 text-white hover:bg-emerald-700 border border-emerald-600 cursor-pointer'
                                      : 'bg-white hover:bg-emerald-50 text-brand-espresso border-2 border-brand-sand hover:border-emerald-400 cursor-pointer'
                                }`}
                                title={!isCheckInOpen ? 'Check-in opens on Wedding Day (Dec 12)' : (rsvp.isCheckedIn ? 'Tap to undo check-in' : 'Tap to check in guest')}
                              >
                                {!isCheckInOpen ? (
                                  <>
                                    <Lock className="w-3 h-3 shrink-0" />
                                    <span>Opens Dec 12</span>
                                  </>
                                ) : rsvp.isCheckedIn ? (
                                  <>
                                    <Check className="w-3.5 h-3.5 text-white shrink-0" />
                                    <span>Checked In</span>
                                  </>
                                ) : (
                                  <>
                                    <span className="w-3 h-3 rounded-full border-2 border-brand-muted/50 shrink-0" />
                                    <span>Tap to Check In</span>
                                  </>
                                )}
                              </button>
                            </div>

                            {/* 1-Tap Category Picker (Mobile) */}
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-brand-muted shrink-0">
                                Category:
                              </span>
                              <select
                                value={rsvp.category || ''}
                                onChange={(e) => handleSetGuestCategory(rsvp, e.target.value)}
                                className={`flex-1 px-2.5 py-1.5 rounded-xl text-xs font-sans font-semibold border focus:outline-none focus:border-brand-gold cursor-pointer ${
                                  rsvp.category
                                    ? 'bg-brand-gold/15 border-brand-gold/40 text-brand-espresso'
                                    : 'bg-brand-ivory/60 border-brand-sand/60 text-brand-muted'
                                }`}
                              >
                                <option value="">Uncategorized</option>
                                {allGuestCategories.map((cat) => (
                                  <option key={cat} value={cat}>{cat}</option>
                                ))}
                              </select>
                            </div>

                            {/* Contact / Note */}
                            {(rsvp.email || rsvp.message) && (
                              <div className="space-y-1.5 text-xs text-brand-muted">
                                {rsvp.email && (
                                  <div className="flex items-center gap-1.5 truncate">
                                    <Mail className="w-3.5 h-3.5 shrink-0" />
                                    <span className="truncate">{rsvp.email}</span>
                                  </div>
                                )}
                                {rsvp.message && (
                                  <div className="flex items-start gap-1.5 italic bg-brand-ivory p-2.5 rounded-xl text-brand-espresso/80">
                                    <MessageSquare className="w-3.5 h-3.5 shrink-0 mt-0.5 text-brand-goldDark" />
                                    <span className="break-words">{rsvp.message}</span>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Footer Meta & Actions */}
                            <div className="flex items-center justify-between pt-2 border-t border-brand-sand/30 text-[11px] text-brand-muted">
                              <span>{new Date(rsvp.submittedAt).toLocaleDateString()}</span>
                              {isCoordinator ? (
                                <span className="font-mono text-brand-muted">
                                  {matchingCode ? `Code: ${matchingCode.code}` : 'Guest Verified'}
                                </span>
                              ) : (
                                <div className="flex items-center gap-2">
                                  {matchingCode ? (
                                    <button
                                      onClick={() => handleReallocateRsvpCode(rsvp, matchingCode)}
                                      className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-900 border border-amber-200 text-[11px] font-bold flex items-center gap-1"
                                    >
                                      <RotateCcw className="w-3 h-3 text-amber-700" />
                                      <span>Re-allocate</span>
                                    </button>
                                  ) : !rsvp.relation?.startsWith('Manual') ? (
                                    <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-500 text-[10px] font-medium">
                                      Re-allocated
                                    </span>
                                  ) : null}
                                  <button
                                    onClick={() => handleDeleteRsvp(rsvp.id)}
                                    className="p-1.5 text-rose-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                                    title="Delete RSVP record"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Desktop Table View */}
                  <div className="hidden md:block overflow-x-auto touch-pan-x touch-pan-y min-h-[300px]" data-lenis-prevent="true">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-brand-cream/30 text-xs uppercase tracking-widest font-sans text-brand-muted border-b border-brand-sand/30">
                          <th className="p-4 sm:p-6 font-semibold w-14 text-center text-brand-muted">#</th>
                          <th className="p-4 sm:p-6 font-semibold">Guest Name</th>
                          <th className="p-4 sm:p-6 font-semibold">Category</th>
                          <th className="p-4 sm:p-6 font-semibold">Status</th>
                          <th className="p-4 sm:p-6 font-semibold">Day-Of Check-In</th>
                          <th className="p-4 sm:p-6 font-semibold">Contact / Message</th>
                          <th className="p-4 sm:p-6 font-semibold">Date</th>
                          <th className="p-4 sm:p-6 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="text-sm font-sans text-brand-espresso">
                        {filteredRsvps.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="p-12 text-center text-brand-muted text-base">
                              {rsvps.length > 0 ? 'No guests found for this filter.' : 'No RSVPs received yet.'}
                            </td>
                          </tr>
                        ) : (
                          filteredRsvps.map((rsvp, index) => (
                            <tr key={rsvp.id} className="border-b border-brand-sand/30 hover:bg-brand-cream/20 transition-colors">
                              <td className="p-4 sm:p-6 text-center text-brand-muted/70 font-mono text-xs">
                                {index + 1}
                              </td>
                              <td className="p-4 sm:p-6 font-semibold whitespace-nowrap text-sm sm:text-base">
                                <div className="flex flex-col items-start gap-1">
                                  <span>{rsvp.firstName} {rsvp.lastName}</span>
                                  {rsvp.relation?.startsWith('Manual') && (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-sans font-bold uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200">
                                      Added Manually{rsvp.relation.includes('(') ? ` • ${rsvp.relation.slice(rsvp.relation.indexOf('(') + 1, -1)}` : ''}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="p-4 sm:p-6">
                                <select
                                  value={rsvp.category || ''}
                                  onChange={(e) => handleSetGuestCategory(rsvp, e.target.value)}
                                  className={`px-3 py-1.5 rounded-xl text-xs font-sans font-semibold border focus:outline-none focus:border-brand-gold cursor-pointer max-w-[200px] ${
                                    rsvp.category
                                      ? 'bg-brand-gold/15 border-brand-gold/40 text-brand-espresso'
                                      : 'bg-white border-brand-sand/60 text-brand-muted'
                                  }`}
                                >
                                  <option value="">Uncategorized</option>
                                  {allGuestCategories.map((cat) => (
                                    <option key={cat} value={cat}>{cat}</option>
                                  ))}
                                </select>
                              </td>
                              <td className="p-4 sm:p-6">
                                <span className={`px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider ${
                                  rsvp.attendance === 'yes' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                                }`}>
                                  {rsvp.attendance === 'yes' ? 'Attending' : 'Declined'}
                                </span>
                              </td>
                              <td className="p-4 sm:p-6">
                                <div className="flex flex-col items-start gap-1">
                                  <button
                                    onClick={() => handleToggleCheckIn(rsvp)}
                                    disabled={!isCheckInOpen}
                                    className={`px-3.5 py-1.5 rounded-xl text-xs font-sans font-bold flex items-center gap-1.5 transition-all shadow-sm whitespace-nowrap ${
                                      !isCheckInOpen
                                        ? 'bg-brand-sand/30 text-brand-muted border border-brand-sand/60 cursor-not-allowed opacity-80'
                                        : rsvp.isCheckedIn
                                          ? 'bg-emerald-600 text-white hover:bg-emerald-700 border border-emerald-600 cursor-pointer'
                                          : 'bg-white hover:bg-emerald-50 text-brand-espresso hover:text-emerald-900 border-2 border-brand-sand hover:border-emerald-400 cursor-pointer'
                                    }`}
                                    title={!isCheckInOpen ? 'Check-in opens on Wedding Day (Saturday, Dec 12th, 2026)' : (rsvp.isCheckedIn ? 'Tap to undo check-in' : 'Tap to check in guest')}
                                  >
                                    {!isCheckInOpen ? (
                                      <>
                                        <Lock className="w-3.5 h-3.5 shrink-0" />
                                        <span>Opens Dec 12</span>
                                      </>
                                    ) : rsvp.isCheckedIn ? (
                                      <>
                                        <Check className="w-3.5 h-3.5 text-white shrink-0" />
                                        <span>Checked In</span>
                                      </>
                                    ) : (
                                      <>
                                        <span className="w-3.5 h-3.5 rounded-full border-2 border-brand-muted/50 shrink-0" />
                                        <span>Tap to Check In</span>
                                      </>
                                    )}
                                  </button>
                                  {rsvp.isCheckedIn && rsvp.checkedInAt && (
                                    <span className="text-[10px] text-brand-muted font-mono">
                                      {new Date(rsvp.checkedInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="p-4 sm:p-6 min-w-[220px]">
                                {rsvp.email && (
                                  <div className="flex items-center gap-2 text-sm text-brand-muted mb-2 font-medium">
                                    <Mail className="w-4 h-4" /> {rsvp.email}
                                  </div>
                                )}
                                {rsvp.message && (
                                  <div className="flex items-start gap-2 text-sm italic bg-brand-ivory p-3 rounded-xl">
                                    <MessageSquare className="w-4 h-4 shrink-0 mt-0.5 text-brand-goldDark" />
                                    <span className="break-words whitespace-pre-wrap">{rsvp.message}</span>
                                  </div>
                                )}
                              </td>
                              <td className="p-4 sm:p-6 text-sm text-brand-muted whitespace-nowrap font-medium">
                                {new Date(rsvp.submittedAt).toLocaleDateString()}
                              </td>
                              <td className="p-4 sm:p-6 text-right whitespace-nowrap">
                                {(() => {
                                  const fn = (rsvp.firstName || '').trim().toLowerCase().replace(/\s+/g, ' ');
                                  const ln = (rsvp.lastName || '').trim().toLowerCase().replace(/\s+/g, ' ');
                                  const guestFullName = `${fn} ${ln}`.trim();
                                  const matchingCode = codes.find(c => {
                                    if (!c.is_used || !c.used_by) return false;
                                    const ub = c.used_by.trim().toLowerCase().replace(/\s+/g, ' ');
                                    if (ub === guestFullName) return true;
                                    if (fn && ln && ub.includes(fn) && ub.includes(ln)) return true;
                                    return false;
                                  });
                                  if (isCoordinator) {
                                    return (
                                      <div className="text-right text-xs text-brand-muted font-mono">
                                        {matchingCode ? `Code: ${matchingCode.code}` : 'Guest Verified'}
                                      </div>
                                    );
                                  }
                                  return (
                                    <div className="flex items-center justify-end gap-2">
                                      {matchingCode ? (
                                        <button
                                          onClick={() => handleReallocateRsvpCode(rsvp, matchingCode)}
                                          className="px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-sans font-bold flex items-center gap-1.5 transition-all shadow-sm shrink-0"
                                          title={matchingCode ? `Re-allocate code ${matchingCode.code} (Guest: ${rsvp.firstName})` : `Generate replacement code for ${rsvp.firstName}`}
                                        >
                                          <RotateCcw className="w-3.5 h-3.5 text-amber-700" />
                                          <span>Re-allocate Code</span>
                                        </button>
                                      ) : (
                                        <span
                                          className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-500 border border-slate-200 text-xs font-sans font-medium flex items-center gap-1 shrink-0"
                                          title="This guest's invite code has been reallocated to a new guest in your Available pool."
                                        >
                                          <Check className="w-3 h-3 text-emerald-600" />
                                          <span>Re-allocated</span>
                                        </span>
                                      )}
                                      <button
                                        onClick={() => handleDeleteRsvp(rsvp.id)}
                                        className="p-2 text-rose-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors shrink-0"
                                        title="Delete RSVP record"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </div>
                                  );
                                })()}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'gifts' && (
              <div className="space-y-8">
                {/* Gift Stats */}
                <div className="grid grid-cols-2 gap-3 sm:gap-6">
                  <div className="bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-5">
                    <div className="w-10 h-10 sm:w-14 sm:h-14 rounded-full bg-brand-gold/20 flex items-center justify-center text-brand-goldDark shrink-0">
                      <Gift className="w-5 h-5 sm:w-7 sm:h-7" />
                    </div>
                    <div>
                      <p className="text-[10px] sm:text-xs uppercase tracking-widest text-brand-muted font-bold mb-0.5 sm:mb-1 line-clamp-1">Gifts Paid</p>
                      <p className="text-2xl sm:text-4xl font-sans font-semibold text-brand-espresso">{pledges.length}</p>
                    </div>
                  </div>
                  <div className="bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-5">
                    <div className="w-10 h-10 sm:w-14 sm:h-14 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-700 shrink-0">
                      <span className="font-mono text-xl sm:text-2xl font-bold">₦</span>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] sm:text-xs uppercase tracking-widest text-brand-muted font-bold mb-0.5 sm:mb-1 line-clamp-1">Total Value</p>
                      <p className="text-xl sm:text-4xl font-sans font-semibold text-brand-espresso truncate">
                        {totalGiftValue.toLocaleString('en-NG', { style: 'currency', currency: 'NGN', minimumFractionDigits: 0 })}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Gifts Table */}
                <div className="bg-white rounded-3xl shadow-sm overflow-hidden">
                  <div className="p-6 border-b border-brand-sand/30 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white">
                    <h3 className="font-serif text-2xl text-brand-espresso">Gift Payments</h3>
                    <button
                      onClick={exportGiftPledgesCsv}
                      className="flex items-center gap-2 px-5 py-2.5 bg-brand-espresso text-brand-goldLight text-xs font-sans uppercase tracking-wider rounded-xl hover:bg-brand-charcoal transition-colors font-bold"
                    >
                      <Download className="w-4 h-4" /> Export CSV
                    </button>
                  </div>
                  <div className="overflow-x-auto touch-pan-x touch-pan-y min-h-[300px]" data-lenis-prevent="true">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-brand-cream/30 text-xs uppercase tracking-widest font-sans text-brand-muted border-b border-brand-sand/30">
                          <th className="p-6 font-semibold">Item & Amount</th>
                          <th className="p-6 font-semibold">Giver Details</th>
                          <th className="p-6 font-semibold">Note</th>
                          <th className="p-6 font-semibold">Date</th>
                          <th className="p-6 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="text-sm font-sans text-brand-espresso">
                        {pledges.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="p-12 text-center text-brand-muted text-base">
                              No gift payments recorded yet.
                            </td>
                          </tr>
                        ) : (
                          pledges.map((p) => (
                            <tr key={p.id} className="border-b border-brand-sand/30 hover:bg-brand-cream/20 transition-colors">
                              <td className="p-6">
                                <p className="font-sans font-semibold text-base mb-1">{p.itemName}</p>
                                <p className="font-sans font-bold text-emerald-700">
                                  {(p.amount).toLocaleString('en-NG', { style: 'currency', currency: 'NGN', minimumFractionDigits: 0 })}
                                </p>
                              </td>
                              <td className="p-6">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <p className="font-semibold whitespace-nowrap text-base">{p.giverName}</p>
                                  {p.giverRelation && (
                                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-brand-gold/15 text-brand-goldDark">
                                      {p.giverRelation}
                                    </span>
                                  )}
                                </div>
                                {p.giverEmail && <p className="text-sm text-brand-muted mt-1 font-medium">{p.giverEmail}</p>}
                              </td>
                              <td className="p-6 min-w-[250px]">
                                {p.giverNote ? (
                                  <div className="text-sm italic bg-brand-ivory p-3 rounded-xl">
                                    {p.giverNote}
                                  </div>
                                ) : <span className="text-brand-muted/50">-</span>}
                              </td>
                              <td className="p-6 text-sm text-brand-muted whitespace-nowrap font-medium">
                                {new Date(p.pledgedAt).toLocaleDateString()}
                              </td>
                              <td className="p-6 text-right">
                                <button
                                  onClick={() => handleDeletePledge(p.id)}
                                  className="p-2.5 text-rose-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors"
                                  title="Delete"
                                >
                                  <Trash2 className="w-5 h-5" />
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'codes' && (
              <div className="space-y-8">
                {/* Codes Action */}
                <div className="bg-white p-8 rounded-3xl shadow-sm flex flex-col sm:flex-row items-center justify-between gap-6">
                  <div>
                    <h3 className="font-serif text-2xl text-brand-espresso mb-2">Generate Invite Codes</h3>
                    <p className="text-base font-sans text-brand-muted">
                      Create unique 5-digit passcodes for your guests to access the RSVP form.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 w-full sm:w-auto">
                    <input
                      type="number"
                      min="1"
                      max={!isSuperAdmin ? Math.max(0, roleCodeLimit - codes.length) : 100}
                      disabled={!isSuperAdmin && codes.length >= roleCodeLimit}
                      value={bulkGenAmount}
                      onChange={(e) => setBulkGenAmount(e.target.value)}
                      className="w-20 px-4 py-4 bg-brand-cream/50 border border-brand-sand/50 rounded-xl text-center font-sans font-bold text-brand-espresso focus:outline-none focus:border-brand-gold disabled:opacity-50"
                      placeholder="Qty"
                    />
                    <button
                      onClick={handleGenerateCode}
                      disabled={isGenerating || (!isSuperAdmin && codes.length >= roleCodeLimit)}
                      className="flex items-center gap-2 px-8 py-4 bg-brand-goldDark text-white text-sm font-sans font-bold uppercase tracking-wider rounded-2xl hover:bg-brand-espresso transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                    >
                      <Plus className="w-5 h-5" /> {isGenerating ? 'Wait...' : 'Generate'}
                    </button>
                  </div>
                </div>

                {/* Codes Table */}
                <div className="bg-white rounded-3xl shadow-sm overflow-hidden">
                  <div className="p-4 sm:p-6 border-b border-brand-sand/30 flex flex-col gap-5 bg-white">
                    <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-6">
                      <div>
                        <div className="flex items-center gap-3">
                          <h3 className="font-serif text-2xl text-brand-espresso shrink-0">Invite Codes</h3>
                          {!isSuperAdmin && (
                            <span className={`px-3 py-1 rounded-full text-[10px] font-bold font-mono tracking-widest uppercase ${codes.length >= roleCodeLimit ? 'bg-rose-100 text-rose-700' : 'bg-brand-gold/20 text-brand-goldDark'}`}>
                              {codes.length} / {roleCodeLimit} Cap
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-brand-muted font-sans mt-1">
                          {codeStats.available} Available • {codeStats.shared} Shared (Awaiting RSVP) • {codeStats.used} Used ({codeStats.total} Total)
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 shrink-0 w-full xl:w-auto">
                        {/* Code Search Bar */}
                        <div className="relative flex-1 sm:flex-none sm:w-64">
                          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-brand-muted pointer-events-none" />
                          <input
                            type="text"
                            placeholder="Search code or guest name..."
                            value={codeSearchQuery}
                            onChange={(e) => setCodeSearchQuery(e.target.value)}
                            className="w-full pl-9 pr-8 py-2.5 bg-brand-cream/30 border border-brand-sand/50 rounded-xl text-xs font-sans text-brand-espresso placeholder:text-brand-muted/70 focus:outline-none focus:ring-1 focus:ring-brand-gold/60"
                          />
                          {codeSearchQuery && (
                            <button
                              onClick={() => setCodeSearchQuery('')}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-brand-muted hover:text-brand-espresso"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        {selectedCodes.size > 0 && (
                          <button
                            onClick={handleDeleteSelectedCodes}
                            className="flex items-center gap-2 px-5 py-2.5 bg-rose-50 text-rose-600 hover:bg-rose-100 text-xs font-sans uppercase tracking-wider rounded-xl transition-colors font-bold"
                          >
                            <Trash2 className="w-4 h-4" /> Delete ({selectedCodes.size})
                          </button>
                        )}
                      <button
                        onClick={async () => {
                          if (codes.length === 0) {
                            onNotify('Export Failed', 'No invite codes to export');
                            return;
                          }
                          
                          try {
                            const XLSX = await import('xlsx');
                            const wb = XLSX.utils.book_new();
                            
                            const formatData = (data: typeof codes) => sortCodesAvailableFirst(data).map(c => ({
                              'Code': c.code,
                              'Status': c.is_used ? 'Used' : c.is_shared ? 'Shared' : 'Available',
                              'Sent To (Assigned)': c.assigned_to || '',
                              'Used By': c.used_by || '',
                              'Created At': new Date(c.created_at).toLocaleString()
                            }));

                            if (isSuperAdmin) {
                              rolesList
                                .filter(r => r.accessPoint !== 'coordinator')
                                .forEach(creatorRole => {
                                  const creatorCodes = codes.filter(c => c.created_by === creatorRole.role);
                                  if (creatorCodes.length > 0) {
                                    const ws = XLSX.utils.json_to_sheet(formatData(creatorCodes));
                                    const sheetName = creatorRole.label.replace(/\s*\(Super Admin\)/i, '').replace(/[:\\/?*\[\]]/g, '').slice(0, 31);
                                    XLSX.utils.book_append_sheet(wb, ws, sheetName);
                                  }
                                });
                              
                              const wsAll = XLSX.utils.json_to_sheet(formatData(codes));
                              XLSX.utils.book_append_sheet(wb, wsAll, 'All Codes');
                            } else {
                              const ws = XLSX.utils.json_to_sheet(formatData(filteredCodes));
                              XLSX.utils.book_append_sheet(wb, ws, 'My Invite Codes');
                            }
                            
                            XLSX.writeFile(wb, `Ore_Dara_Wedding_Codes_${new Date().toISOString().split('T')[0]}.xlsx`);
                          } catch (e) {
                            console.error('Export error:', e);
                            onNotify('Export Failed', 'There was an error generating the Excel file.');
                          }
                        }}
                        className="flex items-center gap-2 px-5 py-2.5 bg-brand-espresso text-brand-goldLight text-xs font-sans uppercase tracking-wider rounded-xl hover:bg-brand-charcoal transition-colors font-bold"
                      >
                        <Download className="w-4 h-4" /> Export Excel
                      </button>
                    </div>
                  </div>

                    {/* Status Filter Tabs */}
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 shrink-0 -mx-1 px-1 pt-2 border-t border-brand-sand/20">
                      <div className="flex items-center gap-1.5 px-3 py-1.5 bg-brand-sand/30 rounded-xl text-brand-muted text-xs font-bold uppercase tracking-wider mr-1">
                        <Filter className="w-3.5 h-3.5" /> Status
                      </div>
                      {[
                        { id: 'all', label: `All (${codeStats.total})` },
                        { id: 'available', label: `Available (${codeStats.available})` },
                        { id: 'shared', label: `Shared / Awaiting RSVP (${codeStats.shared})` },
                        { id: 'used', label: `Used (${codeStats.used})` }
                      ].map((s) => (
                        <button
                          key={s.id}
                          onClick={() => {
                            setCodeStatusFilter(s.id as any);
                            setSelectedCodes(new Set());
                          }}
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-sans font-bold uppercase tracking-wider transition-all border shrink-0 whitespace-nowrap ${
                            codeStatusFilter === s.id
                              ? 'bg-brand-espresso text-brand-goldLight border-brand-espresso shadow-sm'
                              : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/30'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>

                    {/* Creator Filters for Super Admin */}
                    {isSuperAdmin && (
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 shrink-0 -mx-1 px-1 border-t border-brand-sand/20 pt-2">
                        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-brand-sand/30 rounded-xl text-brand-muted text-xs font-bold uppercase tracking-wider mr-1">
                          <Users className="w-3.5 h-3.5" /> Creator
                        </div>
                        {[
                          { id: 'all', label: 'All Creators' },
                          ...rolesList
                            .filter(r => r.accessPoint !== 'coordinator')
                            .map(r => ({
                              id: r.role,
                              label: r.label.replace(/\s*\(Super Admin\)/i, ''),
                            })),
                        ].map((f) => (
                          <button
                            key={f.id}
                            onClick={() => {
                              setCreatorFilter(f.id);
                              setSelectedCodes(new Set());
                            }}
                            className={`px-3.5 py-1.5 rounded-xl text-xs font-sans font-bold uppercase tracking-wider transition-all border shrink-0 whitespace-nowrap ${
                              creatorFilter === f.id 
                                ? 'bg-brand-goldDark text-white border-brand-goldDark shadow-sm' 
                                : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/30 hover:border-brand-sand'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="overflow-x-auto touch-pan-x touch-pan-y min-h-[300px]" data-lenis-prevent="true">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-brand-cream/30 text-xs uppercase tracking-widest font-sans text-brand-muted border-b border-brand-sand/30">
                          <th className="p-4 sm:p-6 w-12 text-center">
                            <input
                              type="checkbox"
                              checked={filteredCodes.filter(c => !c.is_used).length > 0 && filteredCodes.filter(c => !c.is_used).every(c => selectedCodes.has(c.id))}
                              onChange={toggleSelectAllCodes}
                              className="w-4 h-4 rounded text-brand-gold cursor-pointer"
                            />
                          </th>
                          <th className="p-4 sm:p-6 font-semibold w-14 text-center text-brand-muted">#</th>
                          <th className="p-4 sm:p-6 font-semibold">Code</th>
                          <th className="p-4 sm:p-6 font-semibold">Status</th>
                          <th className="p-4 sm:p-6 font-semibold">Sent To (Recipient)</th>
                          <th className="p-4 sm:p-6 font-semibold">Used By</th>
                          <th className="p-4 sm:p-6 font-semibold">Created</th>
                          <th className="p-4 sm:p-6 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="text-sm font-sans text-brand-espresso">
                        {filteredCodes.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="p-12 text-center text-brand-muted text-base">
                              No invite codes found for this filter.
                            </td>
                          </tr>
                        ) : (
                          filteredCodes.map((c, index) => (
                            <tr key={c.id} className="border-b border-brand-sand/30 hover:bg-brand-cream/20 transition-colors">
                              <td className="p-4 sm:p-6 text-center">
                                <input
                                  type="checkbox"
                                  disabled={c.is_used}
                                  checked={selectedCodes.has(c.id)}
                                  onChange={() => toggleCodeSelection(c.id)}
                                  className="w-4 h-4 rounded text-brand-gold cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                                  title={c.is_used ? "Used codes cannot be deleted" : "Select code"}
                                />
                              </td>
                              <td className="p-4 sm:p-6 text-center text-brand-muted/70 font-mono text-xs">
                                {index + 1}
                              </td>
                              <td className="p-4 sm:p-6 whitespace-nowrap">
                                <div className="flex items-center gap-2 sm:gap-3">
                                  <span className={`font-mono font-bold text-xl sm:text-2xl tracking-[0.15em] sm:tracking-[0.2em] ${c.is_used ? 'text-brand-muted/50' : 'text-brand-espresso'}`}>
                                    {c.code}
                                  </span>
                                  <button
                                    onClick={() => openShareModal(c.code)}
                                    className="p-2 text-brand-muted hover:text-brand-espresso hover:bg-brand-sand/50 rounded-xl transition-colors"
                                    title="Copy & Share invitation with code"
                                  >
                                    {copiedCode === c.code ? <Check className="w-5 h-5 text-emerald-600" /> : <Share2 className="w-5 h-5" />}
                                  </button>
                                </div>
                              </td>
                              <td className="p-4 sm:p-6">
                                {c.is_used ? (
                                  <span className="px-3 py-1.5 rounded-full text-[10px] sm:text-xs font-bold uppercase tracking-wider bg-brand-sand text-brand-muted whitespace-nowrap">
                                    Used
                                  </span>
                                ) : c.is_shared ? (
                                  <span className="px-3 py-1.5 rounded-full text-[10px] sm:text-xs font-bold uppercase tracking-wider bg-amber-100 text-amber-800 whitespace-nowrap flex items-center gap-1.5 w-max">
                                    <Clock className="w-3.5 h-3.5 text-amber-600" />
                                    Shared • Awaiting RSVP
                                  </span>
                                ) : (
                                  <span className="px-3 py-1.5 rounded-full text-[10px] sm:text-xs font-bold uppercase tracking-wider bg-emerald-100 text-emerald-800 whitespace-nowrap flex items-center gap-1.5 w-max">
                                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    Available
                                  </span>
                                )}
                              </td>
                              <td className="p-4 sm:p-6">
                                {editingRecipientCodeId === c.id ? (
                                  <div className="flex items-center gap-1.5 min-w-[170px]">
                                    <input
                                      type="text"
                                      autoFocus
                                      value={editingRecipientValue}
                                      onChange={(e) => setEditingRecipientValue(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') handleSaveRecipientOnly(c.id, editingRecipientValue);
                                        else if (e.key === 'Escape') setEditingRecipientCodeId(null);
                                      }}
                                      placeholder="Recipient name..."
                                      className="px-2.5 py-1 text-xs rounded-lg border border-brand-goldDark focus:outline-none bg-white text-brand-espresso w-full font-sans shadow-sm"
                                    />
                                    <button
                                      onClick={() => handleSaveRecipientOnly(c.id, editingRecipientValue)}
                                      className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors shrink-0"
                                      title="Save recipient"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      onClick={() => setEditingRecipientCodeId(null)}
                                      className="p-1.5 rounded-lg bg-brand-sand/40 hover:bg-brand-sand text-brand-muted transition-colors shrink-0"
                                      title="Cancel"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ) : c.assigned_to ? (
                                  <div className="flex items-center gap-1.5 group max-w-[200px]">
                                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-brand-sand/30 text-brand-espresso border border-brand-sand/60 truncate" title={c.assigned_to}>
                                      <Users className="w-3 h-3 text-brand-goldDark shrink-0" />
                                      <span className="truncate">{c.assigned_to}</span>
                                    </span>
                                    <button
                                      onClick={() => {
                                        setEditingRecipientCodeId(c.id);
                                        setEditingRecipientValue(c.assigned_to || '');
                                      }}
                                      className="p-1 hover:bg-brand-sand/40 rounded-lg text-brand-muted hover:text-brand-espresso transition-all shrink-0"
                                      title="Edit recipient name"
                                    >
                                      <Edit2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    onClick={() => {
                                      setEditingRecipientCodeId(c.id);
                                      setEditingRecipientValue('');
                                    }}
                                    className="text-xs text-brand-muted/70 hover:text-brand-goldDark flex items-center gap-1 border border-dashed border-brand-sand/80 hover:border-brand-goldDark px-2.5 py-1 rounded-lg transition-colors whitespace-nowrap"
                                    title="Track who this code was sent to"
                                  >
                                    <Plus className="w-3 h-3" /> Add Guest
                                  </button>
                                )}
                              </td>
                              <td className="p-4 sm:p-6 font-semibold text-sm sm:text-base text-brand-espresso">
                                {c.used_by || '-'}
                              </td>
                              <td className="p-4 sm:p-6 text-sm text-brand-muted font-medium whitespace-nowrap">
                                {new Date(c.created_at).toLocaleDateString()}
                              </td>
                              <td className="p-4 sm:p-6 text-right whitespace-nowrap">
                                <div className="flex items-center justify-end gap-2">
                                  {(c.is_shared || c.is_used) ? (
                                    <>
                                      <button
                                        onClick={() => handleReallocateCode(c.id, c.code, c.created_by || role || 'ore')}
                                        className="px-3 py-1.5 rounded-xl bg-brand-sand/40 hover:bg-amber-100 text-brand-espresso hover:text-amber-900 border border-brand-sand/60 text-xs font-sans font-bold flex items-center gap-1.5 transition-all shrink-0 shadow-sm"
                                        title="Re-allocate (Replace with a fresh code in Available pool)"
                                      >
                                        <RotateCcw className="w-3.5 h-3.5 text-amber-700" />
                                        <span>Re-allocate</span>
                                      </button>
                                      {c.is_shared && !c.is_used && (
                                        <button
                                          onClick={() => handleUnmarkShared(c.id)}
                                          className="p-1.5 rounded-xl hover:bg-brand-sand/50 text-brand-muted hover:text-brand-espresso transition-colors"
                                          title="Undo shared status"
                                        >
                                          <XCircle className="w-4 h-4" />
                                        </button>
                                      )}
                                    </>
                                  ) : (
                                    <span className="text-xs text-brand-muted/40 font-mono">-</span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
            {activeTab === 'wishlist' && (
              <div className="space-y-8">
                {/* Wishlist Action */}
                <div className="bg-white p-8 rounded-3xl shadow-sm flex flex-col sm:flex-row items-center justify-between gap-6">
                  <div>
                    <h3 className="font-serif text-2xl text-brand-espresso mb-2">Manage Wishlist</h3>
                    <p className="text-base font-sans text-brand-muted">
                      Add, view, or remove items from the wedding registry.
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      if (isAddingItem) {
                        setIsAddingItem(false);
                        setEditingItemId(null);
                        setNewItemName('');
                        setNewItemPrice('');
                        setNewItemImage('');
                        setNewItemDesc('');
                        setNewItemQuantity('1');
                      } else {
                        setIsAddingItem(true);
                        setTimeout(() => {
                          document.getElementById('wishlist-form-container')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }, 50);
                      }
                    }}
                    className="flex items-center gap-2 px-8 py-4 bg-brand-goldDark text-white text-sm font-sans font-bold uppercase tracking-wider rounded-2xl hover:bg-brand-espresso transition-colors shrink-0"
                  >
                    <Plus className="w-5 h-5" /> {isAddingItem ? 'Cancel' : 'Add Item'}
                  </button>
                </div>

                {isAddingItem && (
                  <div id="wishlist-form-container" className="bg-white p-8 rounded-3xl shadow-sm scroll-mt-24">
                    <h3 className="font-serif text-xl text-brand-espresso mb-6">{editingItemId ? 'Edit Wishlist Item' : 'Add New Wishlist Item'}</h3>
                    <form onSubmit={handleAddWishlistItem} className="space-y-6">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div>
                          <label className="block text-xs font-bold uppercase tracking-wider text-brand-espresso mb-2">Item Name</label>
                          <input required value={newItemName} onChange={(e) => setNewItemName(e.target.value)} className="w-full p-3 rounded-xl border border-brand-sand bg-white" placeholder="e.g. Microwave Oven" />
                        </div>
                        <div>
                          <label className="block text-xs font-bold uppercase tracking-wider text-brand-espresso mb-2">Category</label>
                          <select value={newItemCategory} onChange={(e) => setNewItemCategory(e.target.value as any)} className="w-full p-3 rounded-xl border border-brand-sand bg-white">
                            <option value="Living & Comfort">Living & Comfort</option>
                            <option value="Kitchen & Dining">Kitchen & Dining</option>
                            <option value="Home & Bedding">Home & Bedding</option>
                            <option value="Milestone Gift">Milestone Gift</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-bold uppercase tracking-wider text-brand-espresso mb-2">Price (NGN)</label>
                          <input required value={newItemPrice} onChange={(e) => setNewItemPrice(e.target.value)} className="w-full p-3 rounded-xl border border-brand-sand bg-white" placeholder="e.g. 50000" />
                        </div>
                        <div>
                          <label className="block text-xs font-bold uppercase tracking-wider text-brand-espresso mb-2">Quantity Needed</label>
                          <input type="number" min="1" required value={newItemQuantity} onChange={(e) => setNewItemQuantity(e.target.value)} className="w-full p-3 rounded-xl border border-brand-sand bg-white" />
                        </div>
                        <div className="md:col-span-2">
                          <label className="block text-xs font-bold uppercase tracking-wider text-brand-espresso mb-2">Image URL</label>
                          <input required value={newItemImage} onChange={(e) => setNewItemImage(e.target.value)} className="w-full p-3 rounded-xl border border-brand-sand bg-white" placeholder="https://example.com/image.jpg" />
                        </div>
                        <div className="md:col-span-2">
                          <label className="block text-xs font-bold uppercase tracking-wider text-brand-espresso mb-2">Description</label>
                          <textarea required value={newItemDesc} onChange={(e) => setNewItemDesc(e.target.value)} className="w-full p-3 rounded-xl border border-brand-sand bg-white" rows={3} placeholder="A short description..." />
                        </div>
                      </div>
                      <button type="submit" disabled={isSubmittingItem} className="px-8 py-3 bg-brand-espresso text-white rounded-xl text-sm font-bold uppercase tracking-wider hover:bg-brand-goldDark transition-colors">
                        {isSubmittingItem ? 'Saving...' : editingItemId ? 'Save Changes' : 'Add to Wishlist'}
                      </button>
                    </form>
                  </div>
                )}

                {/* Wishlist Table */}
                <div className="bg-white rounded-3xl shadow-sm overflow-hidden">
                  <div className="overflow-x-auto touch-pan-x touch-pan-y min-h-[300px]" data-lenis-prevent="true">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-brand-cream/30 text-xs uppercase tracking-widest font-sans text-brand-muted border-b border-brand-sand/30">
                          <th className="p-6 font-semibold">Image</th>
                          <th className="p-6 font-semibold">Details</th>
                          <th className="p-6 font-semibold">Category</th>
                          <th className="p-6 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="text-sm font-sans text-brand-espresso">
                        {wishlistItems.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="p-12 text-center text-brand-muted text-base">
                              No items in the wishlist. (Did you run the SQL script?)
                            </td>
                          </tr>
                        ) : (
                          wishlistItems.map((item) => (
                            <tr key={item.id} className="border-b border-brand-sand/30 hover:bg-brand-cream/20 transition-colors">
                              <td className="p-6">
                                <img loading="lazy" decoding="async" src={item.image} alt={item.name} className="w-16 h-16 object-cover rounded-xl" />
                              </td>
                              <td className="p-6">
                                <p className="font-semibold text-base mb-1">{item.name}</p>
                                <p className="text-emerald-700 font-bold">{item.formattedPrice} {item.quantity > 1 ? `(Qty: ${item.quantity})` : ''}</p>
                              </td>
                              <td className="p-6">
                                <span className="px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider bg-brand-sand text-brand-muted">
                                  {item.category}
                                </span>
                              </td>
                              <td className="p-6 text-right">
                                <div className="flex items-center justify-end gap-1">
                                  <button
                                    onClick={() => handleEditWishlistItem(item)}
                                    className="p-2.5 text-brand-muted hover:text-brand-espresso hover:bg-brand-sand/50 rounded-xl transition-colors"
                                    title="Edit Item"
                                  >
                                    <Edit2 className="w-5 h-5" />
                                  </button>
                                  <button
                                    onClick={() => handleDeleteWishlistItem(item.id)}
                                    className="p-2.5 text-rose-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors"
                                    title="Delete Item"
                                  >
                                    <Trash2 className="w-5 h-5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'reservations' && (
              <div className="space-y-8">
                {/* Reservations Header */}
                <div className="bg-white p-8 rounded-3xl shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
                  <div>
                    <h3 className="font-serif text-2xl text-brand-espresso mb-1">Item Reservations</h3>
                    <p className="text-sm font-sans text-brand-muted">
                      Items saved/held by guests. Paid items are automatically marked as fulfilled.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={() => setReservationFilter('all')}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold uppercase tracking-wider font-sans transition-all ${
                        reservationFilter === 'all'
                          ? 'bg-brand-espresso text-brand-goldLight shadow-sm'
                          : 'bg-brand-sand/40 text-brand-espresso hover:bg-brand-sand/70'
                      }`}
                    >
                      All ({reservationStats.total})
                    </button>
                    <button
                      onClick={() => setReservationFilter('active')}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold uppercase tracking-wider font-sans transition-all flex items-center gap-1.5 ${
                        reservationFilter === 'active'
                          ? 'bg-emerald-700 text-white shadow-sm'
                          : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      {reservationStats.active} Active Hold{reservationStats.active !== 1 ? 's' : ''}
                    </button>
                    <button
                      onClick={() => setReservationFilter('paid')}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold uppercase tracking-wider font-sans transition-all flex items-center gap-1.5 ${
                        reservationFilter === 'paid'
                          ? 'bg-brand-goldDark text-white shadow-sm'
                          : 'bg-brand-gold/15 text-brand-goldDark hover:bg-brand-gold/25'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                      {reservationStats.paid} Paid For
                    </button>
                    <button
                      onClick={() => setReservationFilter('expired')}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold uppercase tracking-wider font-sans transition-all ${
                        reservationFilter === 'expired'
                          ? 'bg-rose-700 text-white shadow-sm'
                          : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                      }`}
                    >
                      {reservationStats.expired} Expired
                    </button>
                  </div>
                </div>

                {/* Reservations Table */}
                <div className="bg-white rounded-3xl shadow-sm overflow-hidden">
                  <div className="overflow-x-auto touch-pan-x touch-pan-y min-h-[300px]" data-lenis-prevent="true">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-brand-cream/30 text-xs uppercase tracking-widest font-sans text-brand-muted border-b border-brand-sand/30">
                          <th className="p-6 font-semibold">Item Held</th>
                          <th className="p-6 font-semibold">Reserved By</th>
                          <th className="p-6 font-semibold">Status</th>
                          <th className="p-6 font-semibold">Key Dates</th>
                          <th className="p-6 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="text-sm font-sans text-brand-espresso">
                        {filteredReservations.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="p-12 text-center text-brand-muted text-base">
                              {reservationFilter === 'all'
                                ? 'No item reservations at this time.'
                                : `No ${reservationFilter} reservations found.`}
                            </td>
                          </tr>
                        ) : (
                          filteredReservations.map((r) => {
                            return (
                              <tr key={r.id} className="border-b border-brand-sand/30 hover:bg-brand-cream/20 transition-colors">
                                <td className="p-6">
                                  <p className="font-semibold text-base text-brand-espresso">{r.itemName}</p>
                                  <p className="text-xs text-brand-muted font-mono mt-0.5">ID: {r.itemId}</p>
                                </td>
                                <td className="p-6">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <p className="font-semibold text-base text-brand-espresso">{r.reservedByName || 'Guest'}</p>
                                    {r.relation && (
                                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-brand-gold/15 text-brand-goldDark">
                                        {r.relation}
                                      </span>
                                    )}
                                    {r.isAnonymous && (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-brand-sand text-brand-muted">
                                        Anonymous on Site
                                      </span>
                                    )}
                                  </div>
                                  {r.email && (
                                    <div className="flex items-center gap-1.5 text-xs text-brand-muted mt-1 font-sans">
                                      <Mail className="w-3.5 h-3.5" />
                                      <span>{r.email}</span>
                                    </div>
                                  )}
                                </td>
                                <td className="p-6">
                                  {r.isPaid ? (
                                    <span className="px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider bg-brand-gold/20 text-brand-goldDark border border-brand-gold/40 flex items-center gap-1.5 w-max">
                                      <Check className="w-3.5 h-3.5 text-brand-goldDark" />
                                      Paid For
                                    </span>
                                  ) : r.isExpired ? (
                                    <span className="px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider bg-rose-50 text-rose-700 flex items-center gap-1.5 w-max">
                                      Expired
                                    </span>
                                  ) : (
                                    <span className="px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider bg-emerald-50 text-emerald-700 flex items-center gap-1.5 w-max">
                                      <Clock className="w-3.5 h-3.5 text-emerald-600" />
                                      Active Hold
                                    </span>
                                  )}
                                </td>
                                <td className="p-6 text-xs text-brand-muted font-sans space-y-1">
                                  <p><strong className="text-brand-espresso">Reserved:</strong> {new Date(r.createdAt).toLocaleDateString()}</p>
                                  {r.isPaid ? (
                                    <>
                                      {r.paidAt && (
                                        <p><strong className="text-brand-goldDark">Paid On:</strong> {new Date(r.paidAt).toLocaleDateString()}</p>
                                      )}
                                      {r.paidBy && (
                                        <p><strong className="text-brand-espresso">Paid By:</strong> {r.paidBy}</p>
                                      )}
                                    </>
                                  ) : (
                                    <>
                                      <p><strong className="text-brand-goldDark">Reminder Due:</strong> {new Date(r.remindDate).toLocaleDateString()}</p>
                                      {r.expiresAt && <p><strong className="text-brand-espresso">Expires:</strong> {new Date(r.expiresAt).toLocaleDateString()}</p>}
                                    </>
                                  )}
                                </td>
                                <td className="p-6 text-right">
                                  <div className="flex justify-end items-center gap-2">
                                    {r.isPaid ? (
                                      <span className="px-2.5 py-1 rounded-lg bg-brand-gold/10 text-brand-goldDark text-xs font-medium flex items-center gap-1">
                                        <Check className="w-3.5 h-3.5" /> Fulfilled
                                      </span>
                                    ) : (
                                      <button
                                        onClick={() => handleSendReminder(r)}
                                        className="p-2.5 text-brand-gold hover:text-brand-goldDark hover:bg-brand-gold/10 rounded-xl transition-colors"
                                        title="Send Reminder Email"
                                      >
                                        <Mail className="w-5 h-5" />
                                      </button>
                                    )}
                                    <button
                                      onClick={() => handleDeleteReservation(r.id, r.itemId, r.reservedByName, r.isPaid)}
                                      className="p-2.5 text-rose-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors"
                                      title={r.isPaid ? "Delete reservation record" : "Release reservation (Make item available again)"}
                                    >
                                      <Trash2 className="w-5 h-5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          
            {activeTab === 'invitations' && (
              <div className="space-y-6 sm:space-y-8">
                {/* Header / Intro */}
                <div className="bg-white p-5 sm:p-8 rounded-2xl sm:rounded-3xl shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 text-brand-goldDark text-xs font-bold uppercase tracking-widest mb-1.5">
                      <ImageIcon className="w-4 h-4" /> Master Admin Poster Control
                    </div>
                    <h3 className="font-serif text-2xl sm:text-3xl text-brand-espresso">Invitation Posters</h3>
                    <p className="text-xs sm:text-sm font-sans text-brand-muted mt-1 max-w-2xl leading-relaxed">
                      Upload and manage the official invitation posters for your guests. Whenever you share an invite code, guests will receive the updated artwork corresponding to their tier.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 px-4 py-2 bg-brand-sand/20 rounded-2xl border border-brand-sand/40 text-xs font-medium text-brand-muted shrink-0">
                    <Sparkles className="w-4 h-4 text-brand-goldDark" />
                    <span>Auto-optimized image quality</span>
                  </div>
                </div>

                {/* Poster Cards Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* 1. General Invitation Card */}
                  <div className="bg-white rounded-3xl shadow-sm border border-brand-sand/40 overflow-hidden flex flex-col">
                    <div className="p-5 sm:p-6 border-b border-brand-sand/30 flex items-center justify-between bg-brand-cream/30">
                      <div>
                        <span className="text-[10px] font-mono uppercase tracking-widest text-emerald-700 bg-emerald-100 font-bold px-2.5 py-0.5 rounded-full">
                          General Guests
                        </span>
                        <h4 className="font-serif text-xl sm:text-2xl text-brand-espresso mt-1">General Invitation Card</h4>
                        <p className="text-xs text-brand-muted mt-0.5">Solemnization & Main Reception</p>
                      </div>
                      <span className="text-[11px] font-sans text-brand-muted/70 bg-white px-3 py-1 rounded-xl border border-brand-sand/40">
                        {invitationPosters.generalUpdatedAt || 'Default'}
                      </span>
                    </div>

                    <div className="p-5 sm:p-6 flex flex-col items-center flex-1 bg-brand-ivory/30">
                      <div className="w-full max-w-sm aspect-[4/5] rounded-2xl overflow-hidden bg-brand-sand/20 border-2 border-brand-sand/50 shadow-md relative group">
                        <img
                          src={invitationPosters.generalUrl}
                          alt="General Invitation Poster"
                          className="w-full h-full object-contain bg-white"
                        />
                        <div className="absolute inset-0 bg-brand-espresso/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3 backdrop-blur-[2px]">
                          <button
                            onClick={() => setPreviewPosterUrl(invitationPosters.generalUrl)}
                            className="px-4 py-2 bg-white text-brand-espresso rounded-xl text-xs font-bold uppercase tracking-wider shadow-lg flex items-center gap-2 hover:bg-brand-gold hover:text-white transition-all"
                          >
                            <Eye className="w-4 h-4" /> Full View
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="p-5 sm:p-6 border-t border-brand-sand/30 bg-white flex flex-wrap items-center justify-between gap-3">
                      <label className="flex items-center gap-2 px-5 py-2.5 bg-brand-espresso text-brand-goldLight rounded-xl text-xs font-bold uppercase tracking-wider hover:bg-brand-goldDark transition-colors cursor-pointer shadow-sm">
                        <UploadCloud className="w-4 h-4" />
                        <span>{isUploadingPoster === 'general' ? 'Uploading...' : 'Upload New Poster'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          disabled={isUploadingPoster === 'general'}
                          onChange={(e) => handleUploadPoster(e, 'general')}
                          className="hidden"
                        />
                      </label>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setPreviewPosterUrl(invitationPosters.generalUrl)}
                          className="p-2.5 rounded-xl border border-brand-sand/60 hover:bg-brand-sand/30 text-brand-muted hover:text-brand-espresso transition-colors text-xs font-semibold flex items-center gap-1.5"
                          title="Preview full image"
                        >
                          <Eye className="w-4 h-4" />
                          <span className="hidden sm:inline">Preview</span>
                        </button>
                        <button
                          onClick={() => handleResetPoster('general')}
                          className="p-2.5 rounded-xl border border-brand-sand/60 hover:bg-rose-50 text-brand-muted hover:text-rose-600 transition-colors text-xs font-semibold flex items-center gap-1.5"
                          title="Reset to default artwork"
                        >
                          <RotateCcw className="w-4 h-4" />
                          <span className="hidden sm:inline">Reset</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* 2. Close Family & VIP Invitation Card */}
                  <div className="bg-white rounded-3xl shadow-sm border-2 border-brand-gold/40 overflow-hidden flex flex-col">
                    <div className="p-5 sm:p-6 border-b border-brand-sand/30 flex items-center justify-between bg-gradient-to-r from-brand-gold/10 via-brand-cream/40 to-transparent">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-mono uppercase tracking-widest text-brand-espresso bg-brand-gold/30 font-bold px-2.5 py-0.5 rounded-full flex items-center gap-1">
                            <Sparkles className="w-3 h-3 text-brand-goldDark" /> VIP & Family
                          </span>
                        </div>
                        <h4 className="font-serif text-xl sm:text-2xl text-brand-espresso mt-1">Close Family & VIP Card</h4>
                        <p className="text-xs text-brand-muted mt-0.5">Includes Engagement & Exclusive Afterparty</p>
                      </div>
                      <span className="text-[11px] font-sans text-brand-muted/70 bg-white px-3 py-1 rounded-xl border border-brand-sand/40">
                        {invitationPosters.familyVipUpdatedAt || 'Default'}
                      </span>
                    </div>

                    <div className="p-5 sm:p-6 flex flex-col items-center flex-1 bg-brand-ivory/30">
                      <div className="w-full max-w-sm aspect-[4/5] rounded-2xl overflow-hidden bg-brand-sand/20 border-2 border-brand-gold/40 shadow-md relative group">
                        <img
                          src={invitationPosters.familyVipUrl}
                          alt="Close Family & VIP Invitation Poster"
                          className="w-full h-full object-contain bg-white"
                        />
                        <div className="absolute inset-0 bg-brand-espresso/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3 backdrop-blur-[2px]">
                          <button
                            onClick={() => setPreviewPosterUrl(invitationPosters.familyVipUrl)}
                            className="px-4 py-2 bg-white text-brand-espresso rounded-xl text-xs font-bold uppercase tracking-wider shadow-lg flex items-center gap-2 hover:bg-brand-gold hover:text-white transition-all"
                          >
                            <Eye className="w-4 h-4" /> Full View
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="p-5 sm:p-6 border-t border-brand-sand/30 bg-white flex flex-wrap items-center justify-between gap-3">
                      <label className="flex items-center gap-2 px-5 py-2.5 bg-brand-goldDark text-white rounded-xl text-xs font-bold uppercase tracking-wider hover:bg-brand-espresso transition-colors cursor-pointer shadow-sm">
                        <UploadCloud className="w-4 h-4" />
                        <span>{isUploadingPoster === 'familyVip' ? 'Uploading...' : 'Upload New Poster'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          disabled={isUploadingPoster === 'familyVip'}
                          onChange={(e) => handleUploadPoster(e, 'familyVip')}
                          className="hidden"
                        />
                      </label>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setPreviewPosterUrl(invitationPosters.familyVipUrl)}
                          className="p-2.5 rounded-xl border border-brand-sand/60 hover:bg-brand-sand/30 text-brand-muted hover:text-brand-espresso transition-colors text-xs font-semibold flex items-center gap-1.5"
                          title="Preview full image"
                        >
                          <Eye className="w-4 h-4" />
                          <span className="hidden sm:inline">Preview</span>
                        </button>
                        <button
                          onClick={() => handleResetPoster('familyVip')}
                          className="p-2.5 rounded-xl border border-brand-sand/60 hover:bg-rose-50 text-brand-muted hover:text-rose-600 transition-colors text-xs font-semibold flex items-center gap-1.5"
                          title="Reset to default artwork"
                        >
                          <RotateCcw className="w-4 h-4" />
                          <span className="hidden sm:inline">Reset</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Section 2: Accompanying Invitation Messages */}
                <div className="bg-white p-5 sm:p-8 rounded-2xl sm:rounded-3xl shadow-sm border border-brand-sand/40 flex flex-col gap-6">
                  {/* Section Title & Description */}
                  <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 pb-6 border-b border-brand-sand/30">
                    <div>
                      <div className="flex items-center gap-2 text-brand-goldDark text-xs font-bold uppercase tracking-widest mb-1.5">
                        <MessageSquare className="w-4 h-4" /> Accompanying Message Editor
                      </div>
                      <h3 className="font-serif text-2xl sm:text-3xl text-brand-espresso">Invitation Messages</h3>
                      <p className="text-xs sm:text-sm font-sans text-brand-muted mt-1 max-w-2xl leading-relaxed">
                        Customize the WhatsApp, SMS, and email messages sent to guests alongside each invitation card. The unique 5-digit RSVP code and website URL will automatically fill in for each recipient.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 px-3.5 py-2 bg-brand-sand/20 rounded-2xl border border-brand-sand/40 text-xs text-brand-muted shrink-0">
                      <Sparkles className="w-4 h-4 text-brand-goldDark" />
                      <span>Use <strong className="text-brand-espresso font-mono">{`{code}`}</strong> & <strong className="text-brand-espresso font-mono">{`{link}`}</strong> tags</span>
                    </div>
                  </div>

                  {/* Message Cards Grid */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* General Message Card */}
                    <div className="bg-brand-cream/20 rounded-3xl border border-brand-sand/40 overflow-hidden flex flex-col">
                      <div className="p-5 sm:p-6 border-b border-brand-sand/30 flex items-center justify-between bg-white">
                        <div>
                          <span className="text-[10px] font-mono uppercase tracking-widest text-emerald-700 bg-emerald-100 font-bold px-2.5 py-0.5 rounded-full">
                            General Guests
                          </span>
                          <h4 className="font-serif text-xl sm:text-2xl text-brand-espresso mt-1">General Message</h4>
                          <p className="text-xs text-brand-muted mt-0.5">Sent with General Invitation Card</p>
                        </div>
                        <span className="text-[11px] font-sans text-brand-muted/70 bg-brand-ivory px-3 py-1 rounded-xl border border-brand-sand/40">
                          {invitationPosters.generalMessageUpdatedAt || 'Default Template'}
                        </span>
                      </div>

                      {/* Toolbar */}
                      <div className="px-5 py-3 bg-brand-ivory/60 border-b border-brand-sand/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-brand-muted font-semibold uppercase tracking-wider mr-1">Insert:</span>
                          <button
                            type="button"
                            onClick={() => handleInsertPlaceholder('general', '{code}')}
                            className="px-2.5 py-1 rounded-lg bg-white border border-brand-sand/60 hover:bg-brand-gold/10 hover:border-brand-gold text-brand-espresso text-xs font-mono font-medium transition-colors shadow-2xs"
                            title="Insert unique guest RSVP code tag"
                          >
                            + {`{code}`}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleInsertPlaceholder('general', '{link}')}
                            className="px-2.5 py-1 rounded-lg bg-white border border-brand-sand/60 hover:bg-brand-gold/10 hover:border-brand-gold text-brand-espresso text-xs font-mono font-medium transition-colors shadow-2xs"
                            title="Insert website RSVP link tag"
                          >
                            + {`{link}`}
                          </button>
                        </div>

                        {/* Toggle Editor vs Live Phone Preview */}
                        <div className="flex items-center gap-1 bg-brand-sand/30 p-0.5 rounded-xl">
                          <button
                            type="button"
                            onClick={() => setPreviewTab(prev => ({ ...prev, general: 'editor' }))}
                            className={`px-3 py-1 rounded-lg text-xs font-sans font-bold transition-all ${
                              previewTab.general === 'editor'
                                ? 'bg-white text-brand-espresso shadow-xs'
                                : 'text-brand-muted hover:text-brand-espresso'
                            }`}
                          >
                            <Edit2 className="w-3 h-3 inline mr-1" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreviewTab(prev => ({ ...prev, general: 'preview' }))}
                            className={`px-3 py-1 rounded-lg text-xs font-sans font-bold transition-all ${
                              previewTab.general === 'preview'
                                ? 'bg-white text-brand-espresso shadow-xs'
                                : 'text-brand-muted hover:text-brand-espresso'
                            }`}
                          >
                            <Smartphone className="w-3 h-3 inline mr-1" /> Preview
                          </button>
                        </div>
                      </div>

                      {/* Content Area */}
                      <div className="p-5 flex-1 flex flex-col bg-white">
                        {previewTab.general === 'editor' ? (
                          <div className="flex-1 flex flex-col">
                            <textarea
                              value={generalMsgDraft}
                              onChange={(e) => setGeneralMsgDraft(e.target.value)}
                              rows={11}
                              className="w-full flex-1 p-4 rounded-2xl border border-brand-sand/60 focus:border-brand-gold focus:ring-2 focus:ring-brand-gold/20 font-sans text-xs sm:text-sm text-brand-espresso leading-relaxed resize-y min-h-[220px]"
                              placeholder="Write the accompanying general invitation message..."
                            />
                            <div className="flex items-center justify-between mt-2 text-[11px] text-brand-muted">
                              <span>Formatting: *bold*, _italic_</span>
                              <span>{generalMsgDraft.length} characters</span>
                            </div>
                          </div>
                        ) : (
                          <div className="flex-1 flex flex-col justify-center">
                            <div className="bg-[#EFEAE2] p-4 sm:p-5 rounded-2xl border border-brand-sand/40 shadow-inner">
                              <div className="text-[11px] font-mono text-emerald-800 font-bold mb-2 flex items-center gap-1">
                                <Smartphone className="w-3.5 h-3.5" /> Sample WhatsApp Message Preview
                              </div>
                              <div className="bg-white p-4 rounded-xl rounded-tl-none shadow-sm text-xs sm:text-sm text-brand-espresso whitespace-pre-wrap leading-relaxed font-sans border border-brand-sand/30">
                                {formatInviteMessage(generalMsgDraft, '84722', window.location.origin, role, 'general')}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Footer Actions */}
                      <div className="p-5 border-t border-brand-sand/30 bg-brand-cream/30 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => handleSaveMessage('general')}
                          disabled={isSavingMessage === 'general'}
                          className="flex items-center gap-2 px-5 py-2.5 bg-brand-espresso text-brand-goldLight rounded-xl text-xs font-bold uppercase tracking-wider hover:bg-brand-charcoal transition-colors shadow-sm disabled:opacity-50"
                        >
                          <Save className="w-4 h-4" />
                          <span>{isSavingMessage === 'general' ? 'Saving...' : 'Save Message'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleResetMessage('general')}
                          className="p-2.5 rounded-xl border border-brand-sand/60 hover:bg-rose-50 text-brand-muted hover:text-rose-600 transition-colors text-xs font-semibold flex items-center gap-1.5"
                          title="Restore default message template"
                        >
                          <RotateCcw className="w-4 h-4" />
                          <span className="hidden sm:inline">Reset Default</span>
                        </button>
                      </div>
                    </div>

                    {/* Close Family & VIP Message Card */}
                    <div className="bg-brand-cream/20 rounded-3xl border-2 border-brand-gold/40 overflow-hidden flex flex-col">
                      <div className="p-5 sm:p-6 border-b border-brand-sand/30 flex items-center justify-between bg-gradient-to-r from-brand-gold/10 via-brand-cream/40 to-transparent">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-mono uppercase tracking-widest text-brand-espresso bg-brand-gold/30 font-bold px-2.5 py-0.5 rounded-full flex items-center gap-1">
                              <Sparkles className="w-3 h-3 text-brand-goldDark" /> VIP & Family
                            </span>
                          </div>
                          <h4 className="font-serif text-xl sm:text-2xl text-brand-espresso mt-1">VIP & Family Message</h4>
                          <p className="text-xs text-brand-muted mt-0.5">Includes Engagement & Exclusive Afterparty</p>
                        </div>
                        <span className="text-[11px] font-sans text-brand-muted/70 bg-white px-3 py-1 rounded-xl border border-brand-sand/40">
                          {invitationPosters.familyVipMessageUpdatedAt || 'Default Template'}
                        </span>
                      </div>

                      {/* Toolbar */}
                      <div className="px-5 py-3 bg-brand-ivory/60 border-b border-brand-sand/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-brand-muted font-semibold uppercase tracking-wider mr-1">Insert:</span>
                          <button
                            type="button"
                            onClick={() => handleInsertPlaceholder('familyVip', '{code}')}
                            className="px-2.5 py-1 rounded-lg bg-white border border-brand-sand/60 hover:bg-brand-gold/10 hover:border-brand-gold text-brand-espresso text-xs font-mono font-medium transition-colors shadow-2xs"
                            title="Insert unique guest RSVP code tag"
                          >
                            + {`{code}`}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleInsertPlaceholder('familyVip', '{link}')}
                            className="px-2.5 py-1 rounded-lg bg-white border border-brand-sand/60 hover:bg-brand-gold/10 hover:border-brand-gold text-brand-espresso text-xs font-mono font-medium transition-colors shadow-2xs"
                            title="Insert website RSVP link tag"
                          >
                            + {`{link}`}
                          </button>
                        </div>

                        {/* Toggle Editor vs Live Phone Preview */}
                        <div className="flex items-center gap-1 bg-brand-sand/30 p-0.5 rounded-xl">
                          <button
                            type="button"
                            onClick={() => setPreviewTab(prev => ({ ...prev, familyVip: 'editor' }))}
                            className={`px-3 py-1 rounded-lg text-xs font-sans font-bold transition-all ${
                              previewTab.familyVip === 'editor'
                                ? 'bg-white text-brand-espresso shadow-xs'
                                : 'text-brand-muted hover:text-brand-espresso'
                            }`}
                          >
                            <Edit2 className="w-3 h-3 inline mr-1" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreviewTab(prev => ({ ...prev, familyVip: 'preview' }))}
                            className={`px-3 py-1 rounded-lg text-xs font-sans font-bold transition-all ${
                              previewTab.familyVip === 'preview'
                                ? 'bg-white text-brand-espresso shadow-xs'
                                : 'text-brand-muted hover:text-brand-espresso'
                            }`}
                          >
                            <Smartphone className="w-3 h-3 inline mr-1" /> Preview
                          </button>
                        </div>
                      </div>

                      {/* Content Area */}
                      <div className="p-5 flex-1 flex flex-col bg-white">
                        {previewTab.familyVip === 'editor' ? (
                          <div className="flex-1 flex flex-col">
                            <textarea
                              value={familyVipMsgDraft}
                              onChange={(e) => setFamilyVipMsgDraft(e.target.value)}
                              rows={11}
                              className="w-full flex-1 p-4 rounded-2xl border border-brand-sand/60 focus:border-brand-gold focus:ring-2 focus:ring-brand-gold/20 font-sans text-xs sm:text-sm text-brand-espresso leading-relaxed resize-y min-h-[220px]"
                              placeholder="Write the accompanying VIP & family invitation message..."
                            />
                            <div className="flex items-center justify-between mt-2 text-[11px] text-brand-muted">
                              <span>Formatting: *bold*, _italic_</span>
                              <span>{familyVipMsgDraft.length} characters</span>
                            </div>
                          </div>
                        ) : (
                          <div className="flex-1 flex flex-col justify-center">
                            <div className="bg-[#EFEAE2] p-4 sm:p-5 rounded-2xl border border-brand-sand/40 shadow-inner">
                              <div className="text-[11px] font-mono text-emerald-800 font-bold mb-2 flex items-center gap-1">
                                <Smartphone className="w-3.5 h-3.5" /> Sample WhatsApp Message Preview
                              </div>
                              <div className="bg-white p-4 rounded-xl rounded-tl-none shadow-sm text-xs sm:text-sm text-brand-espresso whitespace-pre-wrap leading-relaxed font-sans border border-brand-sand/30">
                                {formatInviteMessage(familyVipMsgDraft, '84722', window.location.origin, role, 'familyVip')}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Footer Actions */}
                      <div className="p-5 border-t border-brand-sand/30 bg-brand-cream/30 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => handleSaveMessage('familyVip')}
                          disabled={isSavingMessage === 'familyVip'}
                          className="flex items-center gap-2 px-5 py-2.5 bg-brand-goldDark text-white rounded-xl text-xs font-bold uppercase tracking-wider hover:bg-brand-espresso transition-colors shadow-sm disabled:opacity-50"
                        >
                          <Save className="w-4 h-4" />
                          <span>{isSavingMessage === 'familyVip' ? 'Saving...' : 'Save Message'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleResetMessage('familyVip')}
                          className="p-2.5 rounded-xl border border-brand-sand/60 hover:bg-rose-50 text-brand-muted hover:text-rose-600 transition-colors text-xs font-semibold flex items-center gap-1.5"
                          title="Restore default message template"
                        >
                          <RotateCcw className="w-4 h-4" />
                          <span className="hidden sm:inline">Reset Default</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'admins' && isSuperAdmin && (
              <div className="space-y-8">
                {/* Header Stats */}
                <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
                  <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm border border-brand-sand/30 flex flex-col sm:flex-row items-center text-center sm:text-left gap-2 sm:gap-4">
                    <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl bg-amber-500/10 text-amber-700 flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-5 h-5 sm:w-6 sm:h-6" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[9px] sm:text-xs uppercase tracking-wider sm:tracking-widest text-brand-muted font-bold leading-tight">Super Admins</p>
                      <p className="text-xl sm:text-2xl font-sans font-semibold text-brand-espresso mt-0.5">
                        {rolesList.filter(r => r.accessPoint === 'super' || r.isMaster).length}
                      </p>
                    </div>
                  </div>

                  <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm border border-brand-sand/30 flex flex-col sm:flex-row items-center text-center sm:text-left gap-2 sm:gap-4">
                    <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl bg-emerald-500/10 text-emerald-700 flex items-center justify-center shrink-0">
                      <Users className="w-5 h-5 sm:w-6 sm:h-6" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[9px] sm:text-xs uppercase tracking-wider sm:tracking-widest text-brand-muted font-bold leading-tight">Family Admins</p>
                      <p className="text-xl sm:text-2xl font-sans font-semibold text-brand-espresso mt-0.5">
                        {rolesList.filter(r => r.accessPoint === 'family' && !r.isMaster).length}
                      </p>
                    </div>
                  </div>

                  <div className="bg-white p-3 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm border border-brand-sand/30 flex flex-col sm:flex-row items-center text-center sm:text-left gap-2 sm:gap-4">
                    <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl bg-indigo-500/10 text-indigo-700 flex items-center justify-center shrink-0">
                      <Clock className="w-5 h-5 sm:w-6 sm:h-6" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[9px] sm:text-xs uppercase tracking-wider sm:tracking-widest text-brand-muted font-bold leading-tight">Coordinators</p>
                      <p className="text-xl sm:text-2xl font-sans font-semibold text-brand-espresso mt-0.5">
                        {rolesList.filter(r => r.accessPoint === 'coordinator').length}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Admin Management Container */}
                <div className="bg-white rounded-3xl shadow-sm overflow-hidden flex flex-col border border-brand-sand/30">
                  <div className="p-6 border-b border-brand-sand/30 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-brand-cream/10">
                    <div>
                      <h3 className="font-serif text-2xl text-brand-espresso">Admin Roster & Access Control</h3>
                      <p className="text-xs text-brand-muted mt-1 font-sans">
                        Manage dashboard access, assign 4-digit PINs, edit invite caps, and add Event Coordinators.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAdminFormOpen(true);
                        setAdminFormError('');
                      }}
                      className="flex items-center gap-2 px-5 py-2.5 bg-brand-espresso text-brand-goldLight rounded-xl text-xs font-sans font-bold tracking-wider uppercase hover:bg-brand-charcoal transition-colors shadow-md cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>+ Add New Admin</span>
                    </button>
                  </div>

                  <div className="overflow-x-auto" data-lenis-prevent="true">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-brand-cream/30 text-[11px] sm:text-xs uppercase tracking-wider sm:tracking-widest font-sans text-brand-muted border-b border-brand-sand/30">
                          <th className="p-3 sm:p-5 font-semibold w-12 text-center">#</th>
                          <th className="p-3 sm:p-5 font-semibold">Admin / Creator</th>
                          <th className="p-3 sm:p-5 font-semibold">Access Point</th>
                          <th className="p-3 sm:p-5 font-semibold">Invite Cap</th>
                          <th className="p-3 sm:p-5 font-semibold">4-Digit PIN</th>
                          <th className="p-3 sm:p-5 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="text-xs sm:text-sm font-sans text-brand-espresso">
                        {rolesList.map((adminRole, idx) => {
                          const isPermanent = adminRole.isPermanent || adminRole.role === 'ore' || adminRole.role === 'dara';
                          const roleAccess: 'super' | 'family' | 'coordinator' = adminRole.accessPoint || (adminRole.isMaster ? 'super' : 'family');
                          const activePin = getStoredPin(adminRole.role, adminRole.defaultPin);
                          const isRevealed = revealedPins.has(adminRole.role);

                          return (
                            <tr key={adminRole.role} className="border-b border-brand-sand/30 hover:bg-brand-cream/20 transition-colors">
                              <td className="p-3 sm:p-5 text-center text-brand-muted font-mono text-xs">{idx + 1}</td>
                              <td className="p-3 sm:p-5">
                                <div className="flex flex-col">
                                  <span className="font-semibold text-sm sm:text-base text-brand-espresso flex items-center gap-1.5 sm:gap-2">
                                    {adminRole.label}
                                    {isPermanent && (
                                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[9px] sm:text-[10px] font-bold tracking-wider uppercase border border-amber-300">
                                        Creator
                                      </span>
                                    )}
                                  </span>
                                  <span className="text-[11px] text-brand-muted font-mono mt-0.5">Role ID: {adminRole.role}</span>
                                </div>
                              </td>
                              <td className="p-3 sm:p-5">
                                {roleAccess === 'super' && (
                                  <span className="px-2.5 sm:px-3 py-1 rounded-full text-[10px] sm:text-xs font-bold uppercase tracking-wider bg-amber-100 text-amber-900 border border-amber-300/60 inline-flex items-center gap-1.5">
                                    <ShieldCheck className="w-3.5 h-3.5 text-amber-700" /> Super Admin
                                  </span>
                                )}
                                {roleAccess === 'family' && (
                                  <span className="px-2.5 sm:px-3 py-1 rounded-full text-[10px] sm:text-xs font-bold uppercase tracking-wider bg-emerald-100 text-emerald-900 border border-emerald-300/60 inline-flex items-center gap-1.5">
                                    <Users className="w-3.5 h-3.5 text-emerald-700" /> Family Admin
                                  </span>
                                )}
                                {roleAccess === 'coordinator' && (
                                  <span className="px-2.5 sm:px-3 py-1 rounded-full text-[10px] sm:text-xs font-bold uppercase tracking-wider bg-indigo-100 text-indigo-900 border border-indigo-300/60 inline-flex items-center gap-1.5">
                                    <Clock className="w-3.5 h-3.5 text-indigo-700" /> Coordinator
                                  </span>
                                )}
                              </td>
                              <td className="p-3 sm:p-5">
                                {roleAccess === 'super' && (
                                  <span className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200 inline-flex items-center gap-1.5">
                                    ∞ Unlimited
                                  </span>
                                )}
                                {roleAccess === 'coordinator' && (
                                  <span className="px-3 py-1 rounded-full text-xs font-semibold text-brand-muted bg-brand-sand/30 border border-brand-sand/50">
                                    N/A (Check-In)
                                  </span>
                                )}
                                {roleAccess === 'family' && (
                                  editingCapRole === adminRole.role ? (
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="number"
                                        min="1"
                                        max="1000"
                                        value={editingCapValue}
                                        onChange={(e) => setEditingCapValue(e.target.value)}
                                        className="w-20 px-2.5 py-1 bg-white border-2 border-brand-gold rounded-lg text-xs font-mono font-bold text-brand-espresso focus:outline-none shadow-inner"
                                        autoFocus
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') handleSaveCap(adminRole.role, adminRole.label);
                                          if (e.key === 'Escape') setEditingCapRole(null);
                                        }}
                                      />
                                      <button
                                        onClick={() => handleSaveCap(adminRole.role, adminRole.label)}
                                        className="p-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition-colors cursor-pointer"
                                        title="Save cap"
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        onClick={() => setEditingCapRole(null)}
                                        className="p-1.5 bg-brand-sand/40 hover:bg-brand-sand text-brand-muted hover:text-brand-espresso rounded-lg transition-colors cursor-pointer"
                                        title="Cancel"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-2">
                                      <span className="px-3 py-1 rounded-xl text-xs font-mono font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 inline-flex items-center gap-1.5">
                                        {adminRole.codeLimit || 100} codes
                                      </span>
                                      <button
                                        onClick={() => handleStartEditCap(adminRole)}
                                        className="p-1.5 rounded-lg text-brand-muted hover:text-brand-espresso hover:bg-brand-sand/30 transition-colors cursor-pointer"
                                        title={`Edit invite cap for ${adminRole.label}`}
                                      >
                                        <Edit2 className="w-3.5 h-3.5 text-brand-goldDark" />
                                      </button>
                                    </div>
                                  )
                                )}
                              </td>
                              <td className="p-3 sm:p-5">
                                <div className="flex items-center gap-1.5 sm:gap-2">
                                  <span className="font-mono text-xs sm:text-sm tracking-widest bg-brand-cream/60 px-2.5 py-1 rounded-lg border border-brand-sand/40">
                                    {isRevealed ? activePin : '••••'}
                                  </span>
                                  <button
                                    onClick={() => toggleRevealPin(adminRole.role)}
                                    className="p-1.5 text-brand-muted hover:text-brand-espresso hover:bg-brand-sand/30 rounded-lg transition-colors cursor-pointer"
                                    title={isRevealed ? 'Hide PIN' : 'Reveal PIN'}
                                  >
                                    {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5 text-brand-goldDark" />}
                                  </button>
                                </div>
                              </td>
                              <td className="p-3 sm:p-5 text-right whitespace-nowrap">
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    onClick={() => handleOpenChangePinModal(adminRole)}
                                    className="px-3 py-1.5 rounded-xl bg-brand-gold/15 hover:bg-brand-gold/30 text-brand-goldDark font-bold text-xs flex items-center gap-1.5 transition-all border border-brand-gold/30 cursor-pointer"
                                    title={`Change PIN for ${adminRole.label}`}
                                  >
                                    <KeyRound className="w-3.5 h-3.5" />
                                    <span>Change PIN</span>
                                  </button>
                                  {!isPermanent && (
                                    <button
                                      onClick={() => handleDeleteAdminRole(adminRole)}
                                      className="p-2 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                                      title={`Delete admin ${adminRole.label}`}
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
          )}
        </div>
      </div>

      {/* Bulk Add Guests Modal (Super Admins & Event Coordinators) */}
      <AnimatePresence>
        {bulkAddOpen && (
          <div
            className="fixed inset-0 z-[135] flex items-center justify-center p-3 sm:p-4 bg-brand-espresso/70 backdrop-blur-sm"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isSavingBulkGuests) setBulkAddOpen(false);
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="bg-brand-cream rounded-2xl sm:rounded-3xl max-w-2xl w-full shadow-2xl border border-brand-gold/30 text-left relative max-h-[90dvh] flex flex-col overflow-hidden"
            >
              {/* Header */}
              <div className="px-6 py-5 bg-brand-espresso text-brand-cream flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-brand-gold/20 text-brand-goldLight flex items-center justify-center shrink-0">
                    <UserPlus className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-serif text-xl sm:text-2xl text-brand-goldLight leading-tight">
                      Add Guests Manually
                    </h3>
                    <p className="text-[11px] text-brand-cream/70 font-sans mt-0.5">
                      Paste 1 or 30+ names from WhatsApp or Notes — auto-cleaned &amp; arranged!
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { if (!isSavingBulkGuests) setBulkAddOpen(false); }}
                  className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-brand-cream transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1">
                {/* Paste Box */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-sans font-bold uppercase tracking-wider text-brand-espresso">
                      Paste Guest Names (One per line or comma-separated)
                    </label>
                    {bulkRawText && (
                      <button
                        type="button"
                        onClick={() => {
                          setBulkRawText('');
                          setBulkParsedGuests([]);
                        }}
                        className="text-[11px] font-sans font-semibold text-rose-600 hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={5}
                    value={bulkRawText}
                    onChange={(e) => handleBulkRawTextChange(e.target.value)}
                    placeholder={`1. Chief Tunde Bakare\n2. Mr & Mrs Adeyemi\n- Dr. Chiamaka Obi\n• Funke Lawson`}
                    className="w-full p-3.5 rounded-2xl border border-brand-sand bg-white text-sm font-sans text-brand-espresso placeholder:text-brand-muted/50 focus:outline-none focus:border-brand-gold focus:ring-2 focus:ring-brand-gold/20 resize-y"
                    autoFocus
                  />
                  <p className="text-[11px] text-brand-muted font-sans mt-1.5">
                    Numbers (<span className="font-mono">1.</span>, <span className="font-mono">2)</span>), bullets (<span className="font-mono">•</span>, <span className="font-mono">-</span>), and extra spaces are stripped automatically.
                  </p>
                </div>

                {/* Batch Group, Category & Note */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-sans font-bold uppercase tracking-wider text-brand-espresso mb-1">
                      Added For / Group
                    </label>
                    <select
                      value={bulkGroup}
                      onChange={(e) => setBulkGroup(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-brand-sand bg-white text-xs font-sans font-semibold text-brand-espresso focus:outline-none focus:border-brand-gold"
                    >
                      <option value="Planner / General">Planner / General</option>
                      <option value="Ore">Ore</option>
                      <option value="Dara">Dara</option>
                      <option value="Ore's Mum">Ore&apos;s Mum</option>
                      <option value="Dara's Mum">Dara&apos;s Mum</option>
                      <option value="Ore's Dad">Ore&apos;s Dad</option>
                      <option value="VIP / Walk-In">VIP / Walk-In</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-sans font-bold uppercase tracking-wider text-brand-espresso mb-1">
                      Guest Category
                    </label>
                    <select
                      value={bulkCategory}
                      onChange={(e) => setBulkCategory(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-brand-sand bg-white text-xs font-sans font-semibold text-brand-espresso focus:outline-none focus:border-brand-gold"
                    >
                      <option value="">Uncategorized</option>
                      {allGuestCategories.map((cat) => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-sans font-bold uppercase tracking-wider text-brand-espresso mb-1">
                      Optional Note / Table Tag
                    </label>
                    <input
                      type="text"
                      value={bulkNote}
                      onChange={(e) => setBulkNote(e.target.value)}
                      placeholder="e.g. VIP Table 3"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-brand-sand bg-white text-xs font-sans text-brand-espresso placeholder:text-brand-muted/50 focus:outline-none focus:border-brand-gold"
                    />
                  </div>
                </div>

                {/* Live Arranged Preview */}
                {bulkParsedGuests.length > 0 && (() => {
                  const readyCount = bulkParsedGuests.filter((g) => g.firstName.trim() && (!g.isDuplicate || g.overrideApproved)).length;
                  const skippedDupes = bulkParsedGuests.filter((g) => g.isDuplicate && !g.overrideApproved).length;

                  return (
                    <div className="bg-white rounded-2xl border border-brand-sand/60 overflow-hidden">
                      <div className="px-4 py-3 bg-brand-ivory/80 border-b border-brand-sand/40 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-sans font-bold text-brand-espresso">
                            Preview ({bulkParsedGuests.length} detected)
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                            {readyCount} ready
                          </span>
                          {skippedDupes > 0 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                              {skippedDupes} duplicate{skippedDupes > 1 ? 's' : ''} auto-skipped
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={handleToggleBulkSortAZ}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-sans font-bold border transition-colors cursor-pointer ${
                            bulkSortAZ
                              ? 'bg-brand-espresso text-brand-goldLight border-brand-espresso'
                              : 'bg-white text-brand-muted border-brand-sand hover:text-brand-espresso'
                          }`}
                        >
                          {bulkSortAZ ? 'Sorted A–Z ✓' : 'Sort A–Z'}
                        </button>
                      </div>

                      <div className="max-h-60 overflow-y-auto divide-y divide-brand-sand/30">
                        {bulkParsedGuests.map((g, i) => {
                          const isSkipped = g.isDuplicate && !g.overrideApproved;
                          return (
                            <div
                              key={g.tempId}
                              className={`px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 ${
                                isSkipped ? 'bg-amber-50/70' : 'bg-white'
                              }`}
                            >
                              <span className="text-[11px] font-mono text-brand-muted w-6 shrink-0 hidden sm:inline">
                                {i + 1}.
                              </span>
                              <div className="flex-1 grid grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={g.firstName}
                                  onChange={(e) => handleBulkUpdateGuestField(g.tempId, 'firstName', e.target.value)}
                                  placeholder="First Name"
                                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-sans font-semibold focus:outline-none focus:border-brand-gold ${
                                    isSkipped ? 'border-amber-300 bg-white/70 text-brand-muted line-through' : 'border-brand-sand/60 bg-brand-ivory/40 text-brand-espresso'
                                  }`}
                                />
                                <input
                                  type="text"
                                  value={g.lastName}
                                  onChange={(e) => handleBulkUpdateGuestField(g.tempId, 'lastName', e.target.value)}
                                  placeholder="Last Name"
                                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-sans font-semibold focus:outline-none focus:border-brand-gold ${
                                    isSkipped ? 'border-amber-300 bg-white/70 text-brand-muted line-through' : 'border-brand-sand/60 bg-brand-ivory/40 text-brand-espresso'
                                  }`}
                                />
                              </div>
                              <div className="flex items-center justify-between sm:justify-end gap-1.5 shrink-0">
                                {g.isDuplicate && (
                                  <button
                                    type="button"
                                    onClick={() => handleRequestDuplicateOverride(g)}
                                    className={`px-2 py-1 rounded-lg text-[10px] font-sans font-bold border transition-colors cursor-pointer ${
                                      g.overrideApproved
                                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                        : 'bg-amber-100 hover:bg-amber-200 text-amber-900 border-amber-300'
                                    }`}
                                    title={g.overrideApproved ? 'Override approved — click to skip again' : 'Duplicate detected — click to request override permission'}
                                  >
                                    {g.overrideApproved ? 'Override Approved ✓' : 'Duplicate • Override?'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleBulkRemoveGuest(g.tempId)}
                                  className="p-1.5 text-brand-muted hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                  title="Remove from batch"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Footer */}
              <div className="px-5 sm:px-6 py-4 bg-white border-t border-brand-sand/40 flex items-center justify-end gap-3 shrink-0">
                <button
                  type="button"
                  disabled={isSavingBulkGuests}
                  onClick={() => setBulkAddOpen(false)}
                  className="px-5 py-2.5 rounded-xl border border-brand-sand text-brand-muted hover:text-brand-espresso text-xs font-sans font-bold uppercase tracking-wider transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    isSavingBulkGuests ||
                    bulkParsedGuests.filter((g) => g.firstName.trim() && (!g.isDuplicate || g.overrideApproved)).length === 0
                  }
                  onClick={handleSaveBulkGuests}
                  className="px-6 py-2.5 rounded-xl bg-brand-espresso hover:bg-brand-charcoal text-brand-goldLight text-xs font-sans font-bold uppercase tracking-wider transition-all shadow-md disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>
                    {isSavingBulkGuests
                      ? 'Adding Guests...'
                      : `Add ${bulkParsedGuests.filter((g) => g.firstName.trim() && (!g.isDuplicate || g.overrideApproved)).length} Guest(s) to List`}
                  </span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Confirmation Dialog Overlay */}
      <AnimatePresence>
        {confirmDialog?.isOpen && (
          <div className="fixed inset-0 z-[160] flex items-center justify-center p-4 bg-brand-espresso/50 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="bg-brand-cream w-full max-w-sm rounded-3xl shadow-2xl border border-brand-gold/20 overflow-hidden relative"
            >
              <div className="p-8">
                <h3 className="font-serif text-2xl text-brand-espresso mb-3">
                  {confirmDialog.title}
                </h3>
                <p className="font-sans text-brand-muted text-sm leading-relaxed mb-8">
                  {confirmDialog.message}
                </p>
                <div className="flex items-center justify-end gap-3">
                  <button
                    onClick={() => setConfirmDialog(null)}
                    className="px-5 py-2.5 rounded-full text-brand-muted hover:text-brand-espresso hover:bg-brand-sand/30 font-sans text-xs font-bold tracking-wider uppercase transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => {
                      confirmDialog.onConfirm();
                      setConfirmDialog(null);
                    }}
                    className="px-5 py-2.5 rounded-full bg-rose-600 text-white hover:bg-rose-700 font-sans text-xs font-bold tracking-wider uppercase transition-colors shadow-md"
                  >
                    Confirm
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

    
      {/* Add New Admin Modal */}
      <AnimatePresence>
        {adminFormOpen && (
          <div
            className="fixed inset-0 z-[140] flex items-center justify-center p-4 bg-brand-espresso/70 backdrop-blur-sm"
            onClick={(e) => {
              if (e.target === e.currentTarget) setAdminFormOpen(false);
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="bg-brand-cream rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl border border-brand-gold/30 text-left relative max-h-[88dvh] overflow-y-auto"
            >
              <button
                onClick={() => setAdminFormOpen(false)}
                className="absolute top-5 right-5 p-2 rounded-full hover:bg-black/5 text-brand-muted hover:text-brand-espresso transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3 mb-5">
                <div className="w-12 h-12 rounded-2xl bg-brand-espresso text-brand-goldLight flex items-center justify-center shadow-sm shrink-0">
                  <UserPlus className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-serif text-xl sm:text-2xl font-bold text-brand-espresso">Add New Admin</h3>
                  <p className="text-xs text-brand-muted font-sans mt-0.5">Grant dashboard access with a 4-digit PIN.</p>
                </div>
              </div>

              {adminFormError && (
                <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-sans flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <p>{adminFormError}</p>
                </div>
              )}

              <form onSubmit={handleCreateAdmin} className="space-y-4">
                <div>
                  <label className="block text-xs font-sans font-semibold text-brand-espresso uppercase tracking-wider mb-1.5">
                    Admin Name / Title *
                  </label>
                  <input
                    type="text"
                    required
                    value={newAdminName}
                    onChange={(e) => setNewAdminName(e.target.value)}
                    placeholder="e.g. Uncle Tunde, Wedding Planner"
                    className="w-full px-4 py-3 bg-white border border-brand-sand/60 rounded-xl text-sm text-brand-espresso focus:outline-none focus:border-brand-gold"
                    autoFocus
                  />
                </div>

                <div>
                  <label className="block text-xs font-sans font-semibold text-brand-espresso uppercase tracking-wider mb-1.5">
                    Access Point *
                  </label>
                  <select
                    value={newAdminAccessPoint}
                    onChange={(e) => setNewAdminAccessPoint(e.target.value as any)}
                    className="w-full px-4 py-3 bg-white border border-brand-sand/60 rounded-xl text-sm text-brand-espresso focus:outline-none focus:border-brand-gold"
                  >
                    <option value="family">Family Admin (Own Codes & Guests)</option>
                    <option value="coordinator">Event Coordinator (Day-Of Guest Check-In Only)</option>
                    <option value="super">Super Admin (Full Dashboard Access)</option>
                  </select>
                </div>

                {newAdminAccessPoint === 'family' && (
                  <div>
                    <label className="block text-xs font-sans font-semibold text-brand-espresso uppercase tracking-wider mb-1.5">
                      Invite Code Cap *
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="1000"
                      required
                      value={newAdminCodeLimit}
                      onChange={(e) => setNewAdminCodeLimit(e.target.value)}
                      className="w-full px-4 py-3 bg-white border border-brand-sand/60 rounded-xl text-sm font-mono font-bold text-brand-espresso focus:outline-none focus:border-brand-gold"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-sans font-semibold text-brand-espresso uppercase tracking-wider mb-1.5">
                    4-Digit Login PIN *
                  </label>
                  <div className="relative">
                    <input
                      type={showNewAdminPin ? 'text' : 'password'}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={4}
                      required
                      value={newAdminPin}
                      onChange={(e) => setNewAdminPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="e.g. 4821"
                      className="w-full px-4 pr-12 py-3 bg-white border border-brand-sand/60 rounded-xl font-mono text-center tracking-[0.5em] text-lg text-brand-espresso placeholder:tracking-normal placeholder:font-sans placeholder:text-sm focus:outline-none focus:border-brand-gold"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewAdminPin(prev => !prev)}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1.5 text-brand-muted hover:text-brand-espresso rounded-lg"
                    >
                      {showNewAdminPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4 text-brand-goldDark" />}
                    </button>
                  </div>
                </div>

                <div className="pt-2 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setAdminFormOpen(false)}
                    className="flex-1 py-3 px-4 rounded-xl border border-brand-sand/60 text-brand-muted hover:text-brand-espresso hover:bg-white text-xs font-sans font-bold uppercase tracking-wider transition-all cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="flex-1 py-3 px-4 rounded-xl bg-brand-espresso hover:bg-brand-charcoal text-brand-goldLight text-xs font-sans font-bold uppercase tracking-wider transition-all shadow-md cursor-pointer"
                  >
                    Create Admin
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Super Admin Change PIN Modal */}
      <AnimatePresence>
        {pinModalAdmin && (
          <div
            className="fixed inset-0 z-[140] flex items-center justify-center p-4 bg-brand-espresso/70 backdrop-blur-sm"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isSavingPin) setPinModalAdmin(null);
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="bg-brand-cream rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl border border-brand-gold/30 text-left relative max-h-[88dvh] overflow-y-auto"
            >
              <button
                onClick={() => { if (!isSavingPin) setPinModalAdmin(null); }}
                className="absolute top-5 right-5 p-2 rounded-full hover:bg-black/5 text-brand-muted hover:text-brand-espresso transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3 mb-5">
                <div className="w-12 h-12 rounded-2xl bg-amber-100 border border-amber-300/60 flex items-center justify-center text-amber-800 shadow-sm shrink-0">
                  <KeyRound className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-serif text-xl sm:text-2xl font-bold text-brand-espresso">Change Admin PIN</h3>
                  <p className="text-xs text-brand-muted font-sans mt-0.5">
                    {role === pinModalAdmin.role ? 'Update your personal 4-digit PIN' : `Set a new 4-digit PIN for ${pinModalAdmin.label}`}
                  </p>
                </div>
              </div>

              {pinModalError && (
                <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-sans flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <p>{pinModalError}</p>
                </div>
              )}

              {pinModalSuccess && (
                <div className="mb-4 p-3 rounded-xl bg-green-50 border border-green-200 text-green-700 text-xs font-sans flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <p>{pinModalSuccess}</p>
                </div>
              )}

              <form onSubmit={handleSavePinSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-sans font-semibold text-brand-espresso uppercase tracking-wider mb-1.5">
                    New 4-Digit PIN *
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPin ? 'text' : 'password'}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={4}
                      required
                      disabled={isSavingPin}
                      value={newPinValue}
                      onChange={(e) => setNewPinValue(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="e.g. 5678"
                      className="w-full px-4 pr-12 py-3 bg-white border border-brand-sand/60 rounded-xl font-mono text-center tracking-[0.5em] text-lg text-brand-espresso placeholder:tracking-normal placeholder:font-sans placeholder:text-sm focus:outline-none focus:border-brand-gold"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPin(prev => !prev)}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1.5 text-brand-muted hover:text-brand-espresso rounded-lg"
                    >
                      {showNewPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4 text-brand-goldDark" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-sans font-semibold text-brand-espresso uppercase tracking-wider mb-1.5">
                    Confirm New 4-Digit PIN *
                  </label>
                  <div className="relative">
                    <input
                      type={showConfirmPin ? 'text' : 'password'}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={4}
                      required
                      disabled={isSavingPin}
                      value={confirmPinValue}
                      onChange={(e) => setConfirmPinValue(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="Re-enter 4-digit PIN"
                      className="w-full px-4 pr-12 py-3 bg-white border border-brand-sand/60 rounded-xl font-mono text-center tracking-[0.5em] text-lg text-brand-espresso placeholder:tracking-normal placeholder:font-sans placeholder:text-sm focus:outline-none focus:border-brand-gold"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPin(prev => !prev)}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1.5 text-brand-muted hover:text-brand-espresso rounded-lg"
                    >
                      {showConfirmPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4 text-brand-goldDark" />}
                    </button>
                  </div>
                </div>

                <div className="pt-2 flex items-center gap-3">
                  <button
                    type="button"
                    disabled={isSavingPin}
                    onClick={() => setPinModalAdmin(null)}
                    className="flex-1 py-3 px-4 rounded-xl border border-brand-sand/60 text-brand-muted hover:text-brand-espresso hover:bg-white text-xs font-sans font-bold uppercase tracking-wider transition-all cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingPin || newPinValue.length !== 4 || confirmPinValue.length !== 4}
                    className="flex-1 py-3 px-4 rounded-xl bg-brand-espresso hover:bg-brand-charcoal text-brand-goldLight text-xs font-sans font-bold uppercase tracking-wider transition-all shadow-md disabled:opacity-50 cursor-pointer"
                  >
                    {isSavingPin ? 'Saving...' : 'Update PIN'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* On-The-Fly Share Modal (Hoisted for Mobile + Android Card & Message Support) */}
      <AnimatePresence>
        {sharingCode && (
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-brand-espresso/60 backdrop-blur-sm animate-fade-in"
            onClick={() => setSharingCode(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="bg-brand-cream w-full max-w-md rounded-2xl sm:rounded-3xl shadow-2xl border border-brand-gold/30 overflow-y-auto max-h-[88dvh] relative"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6 sm:p-7">
                <div className="flex items-center justify-between pb-4 border-b border-brand-sand/50">
                  <div>
                    <span className="text-[10px] font-mono uppercase tracking-widest text-brand-goldDark font-bold">
                      Share Invite Code
                    </span>
                    <h3 className="text-xl font-serif text-brand-espresso font-semibold flex items-center gap-2">
                      Code <span className="font-mono text-brand-goldDark tracking-widest">{sharingCode}</span>
                    </h3>
                  </div>
                  <button
                    onClick={() => setSharingCode(null)}
                    className="w-8 h-8 rounded-full bg-brand-sand/40 hover:bg-brand-sand flex items-center justify-center text-brand-muted hover:text-brand-espresso transition-colors cursor-pointer"
                  >
                    <XCircle className="w-5 h-5" />
                  </button>
                </div>

                {/* Recipient Tracking Input */}
                <div className="mt-4 mb-4 bg-white/80 p-3.5 rounded-2xl border border-brand-sand/60">
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-[11px] font-sans font-bold uppercase tracking-wider text-brand-espresso flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-brand-goldDark" />
                      Recipient / Guest Name
                    </label>
                    {sharingRecipientName.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = codes.find(c => c.code === sharingCode);
                          if (target) handleSaveRecipientOnly(target.id, sharingRecipientName);
                        }}
                        className="text-[10px] text-brand-goldDark hover:underline font-bold cursor-pointer"
                      >
                        Save Only
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    placeholder="e.g. Uncle Tunde, Auntie Funke (Optional)"
                    value={sharingRecipientName}
                    onChange={(e) => setSharingRecipientName(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-brand-sand bg-white text-brand-espresso placeholder:text-brand-muted/60 focus:outline-none focus:border-brand-goldDark font-sans shadow-inner"
                  />
                </div>

                {/* Include Invitation Picture Toggle */}
                <div className="mb-4 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl bg-brand-ivory border border-brand-sand/60">
                  <div>
                    <p className="text-xs font-sans font-bold text-brand-espresso">Include Invitation Picture</p>
                    <p className="text-[10px] font-sans text-brand-muted">
                      {shareIncludePicture ? 'Attaches card image with message' : 'Text & RSVP link only (no image)'}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={shareIncludePicture}
                    onClick={() => setShareIncludePicture(prev => !prev)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none ${
                      shareIncludePicture ? 'bg-emerald-600' : 'bg-brand-sand'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ${
                        shareIncludePicture ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <p className="text-xs text-brand-muted mb-3 font-sans leading-relaxed">
                  Choose which invitation card to share or copy:
                </p>

                <div className="space-y-3">
                  {/* Option 1: General Invitation */}
                  <div className="p-4 rounded-2xl border-2 border-brand-sand/60 hover:border-brand-gold bg-white transition-all shadow-sm">
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => executeShare(sharingCode, 'general', 'share')}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') executeShare(sharingCode, 'general', 'share'); }}
                      className="flex items-start gap-4 cursor-pointer group"
                    >
                      <div className="w-16 h-20 rounded-xl bg-brand-sand/30 overflow-hidden shrink-0 border border-brand-sand/50 shadow-inner">
                        <img
                          src={invitationPosters.generalUrl}
                          alt="General Invitation"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="font-serif text-base font-semibold text-brand-espresso group-hover:text-brand-goldDark transition-colors">
                            General Invitation Card
                          </h4>
                          <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 shrink-0">
                            Standard
                          </span>
                        </div>
                        <p className="text-xs text-brand-muted mt-1 leading-snug">
                          Church Solemnization & Main Reception. Perfect for general guests.
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 pt-2.5 border-t border-brand-sand/40 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => executeShare(sharingCode, 'general', 'share')}
                        className="flex-1 py-2 px-3 rounded-xl bg-brand-espresso text-brand-goldLight hover:bg-brand-charcoal text-xs font-sans font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" /> {shareIncludePicture ? 'Share Card + Text' : 'Share Text'}
                      </button>
                      <button
                        type="button"
                        onClick={() => executeShare(sharingCode, 'general', 'copy')}
                        className="py-2 px-3 rounded-xl bg-brand-sand/40 hover:bg-brand-sand text-brand-espresso text-xs font-sans font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        title={shareIncludePicture ? 'Copy both invitation card image & message to clipboard' : 'Copy invitation text to clipboard'}
                      >
                        <Copy className="w-3.5 h-3.5" /> Copy
                      </button>
                    </div>
                  </div>

                  {/* Option 2: Close Family & VIP */}
                  <div className="p-4 rounded-2xl border-2 border-brand-gold/40 hover:border-brand-gold bg-gradient-to-br from-white to-brand-gold/5 transition-all shadow-sm">
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => executeShare(sharingCode, 'familyVip', 'share')}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') executeShare(sharingCode, 'familyVip', 'share'); }}
                      className="flex items-start gap-4 cursor-pointer group"
                    >
                      <div className="w-16 h-20 rounded-xl bg-brand-sand/30 overflow-hidden shrink-0 border border-brand-gold/40 shadow-inner">
                        <img
                          src={invitationPosters.familyVipUrl}
                          alt="Close Family & VIP"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="font-serif text-base font-semibold text-brand-espresso group-hover:text-brand-goldDark transition-colors flex items-center gap-1.5">
                            Family & VIP Card
                            <Sparkles className="w-3.5 h-3.5 text-brand-goldDark" />
                          </h4>
                          <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-brand-gold/20 text-brand-goldDark font-semibold shrink-0">
                            VIP
                          </span>
                        </div>
                        <p className="text-xs text-brand-muted mt-1 leading-snug">
                          Includes Engagement / Traditional ceremony & exclusive Afterparty details.
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 pt-2.5 border-t border-brand-gold/20 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => executeShare(sharingCode, 'familyVip', 'share')}
                        className="flex-1 py-2 px-3 rounded-xl bg-brand-goldDark text-white hover:bg-brand-espresso text-xs font-sans font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" /> {shareIncludePicture ? 'Share VIP + Text' : 'Share Text'}
                      </button>
                      <button
                        type="button"
                        onClick={() => executeShare(sharingCode, 'familyVip', 'copy')}
                        className="py-2 px-3 rounded-xl bg-brand-gold/20 hover:bg-brand-gold/30 text-brand-espresso text-xs font-sans font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        title={shareIncludePicture ? 'Copy both VIP card image & message to clipboard' : 'Copy VIP invitation text to clipboard'}
                      >
                        <Copy className="w-3.5 h-3.5" /> Copy
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Full Screen Poster Preview Lightbox */}
      <AnimatePresence>
        {previewPosterUrl && (
          <div 
            className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-brand-espresso/80 backdrop-blur-md"
            onClick={() => setPreviewPosterUrl(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="relative max-w-3xl max-h-[90vh] bg-transparent rounded-2xl overflow-hidden shadow-2xl flex flex-col items-center"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                onClick={() => setPreviewPosterUrl(null)}
                className="absolute top-4 right-4 z-10 w-10 h-10 rounded-full bg-brand-espresso/80 text-white flex items-center justify-center hover:bg-brand-espresso transition-colors"
              >
                <XCircle className="w-6 h-6" />
              </button>
              <img
                src={previewPosterUrl}
                alt="Full Invitation Poster Preview"
                className="max-h-[85vh] w-auto object-contain rounded-xl shadow-2xl"
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>
</div>
  );
};
