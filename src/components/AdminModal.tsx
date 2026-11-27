import { useState, useEffect, FC, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Download, Users, Mail, MessageSquare, Trash2, Gift, KeyRound, Plus, Copy, Check, LogOut, Filter, Heart, Clock, Edit2, RotateCcw, XCircle, Image as ImageIcon, UploadCloud, Eye, Share2, Sparkles, Save, Smartphone } from 'lucide-react';
import { 
  getStoredRsvps, deleteRsvp,
  getStoredGiftPledgesAdmin, exportGiftPledgesCsv, deleteGiftPledge,
  getInviteCodes, generateInviteCode, bulkGenerateInviteCodes, deleteInviteCodes, markInviteCodeAsShared, reallocateInviteCode, InviteCode,
  getStoredWishlistItems, saveWishlistItem, deleteWishlistItem, updateWishlistItem,
  getStoredReminders, deleteReservation,
  getStoredInvitationPosters, getLocalInvitationPosters, saveStoredInvitationPosters, uploadInvitationPoster, InvitationPostersConfig, DEFAULT_POSTERS, DEFAULT_INVITATION_MESSAGES, formatInviteMessage
} from '../utils/storage';
import { sendReservationReminderEmail } from '../utils/email';
import { RsvpSubmission, GiftPledge, WishlistItem, GiftReminder } from '../types';
import { INITIAL_WISHLIST_ITEMS } from '../data/wishlistData';
import type { AdminRole } from '../pages/AdminPage';

interface AdminDashboardProps {
  isOpen: boolean; 
  onClose: () => void;
  onNotify: (title: string, message?: string) => void;
  role?: AdminRole;
}

export const AdminModal: FC<AdminDashboardProps> = ({ isOpen, onClose, onNotify, role = 'ore' }) => {
  const [activeTab, setActiveTab] = useState<'rsvps' | 'codes' | 'gifts' | 'wishlist' | 'reservations' | 'invitations'>('rsvps');
  const [invitationPosters, setInvitationPosters] = useState<InvitationPostersConfig>(getLocalInvitationPosters);
  const [isUploadingPoster, setIsUploadingPoster] = useState<'general' | 'familyVip' | null>(null);
  const [previewPosterUrl, setPreviewPosterUrl] = useState<string | null>(null);
  const [sharingCode, setSharingCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [generalMsgDraft, setGeneralMsgDraft] = useState(invitationPosters.generalMessage || DEFAULT_INVITATION_MESSAGES.general);
  const [familyVipMsgDraft, setFamilyVipMsgDraft] = useState(invitationPosters.familyVipMessage || DEFAULT_INVITATION_MESSAGES.familyVip);
  const [isSavingMessage, setIsSavingMessage] = useState<'general' | 'familyVip' | null>(null);
  const [previewTab, setPreviewTab] = useState<{ general: 'editor' | 'preview'; familyVip: 'editor' | 'preview' }>({
    general: 'editor',
    familyVip: 'editor'
  });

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
    if (['ore', 'dara'].includes(role || '')) return Infinity;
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
          if (['ore', 'dara'].includes(role || '')) {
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
          } else if (['custom1964', 'groomsfamily', 'bridesfamily'].includes(role)) {
            // These roles get to see RSVPs for guests who used codes generated by them
            const [loadedRsvps, loadedCodes] = await Promise.all([
              getStoredRsvps(),
              getInviteCodes(role)
            ]);
            setCodes(loadedCodes);
            
            // Filter RSVPs to only those whose names match the 'used_by' on their invite codes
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
  const [rsvpAttendanceFilter, setRsvpAttendanceFilter] = useState<'all' | 'attending' | 'declined'>('all');

  const rsvpCounts = useMemo(() => {
    let base = rsvps;
    if (['ore', 'dara'].includes(role || '') && creatorFilter !== 'all') {
      const creatorCodes = codes.filter(c => c.created_by === creatorFilter && c.is_used && c.used_by);
      const usedNames = creatorCodes.map(c => c.used_by!.trim().toLowerCase());
      base = base.filter(r => usedNames.includes(`${r.firstName.trim()} ${r.lastName.trim()}`.toLowerCase()));
    }
    const attending = base.filter(r => r.attendance === 'yes').length;
    const declined = base.filter(r => r.attendance === 'no').length;
    const total = base.length;
    return { attending, declined, total };
  }, [rsvps, creatorFilter, role, codes]);

  const filteredRsvps = useMemo(() => {
    let result = rsvps;
    if (['ore', 'dara'].includes(role || '') && creatorFilter !== 'all') {
      const creatorCodes = codes.filter(c => c.created_by === creatorFilter && c.is_used && c.used_by);
      const usedNames = creatorCodes.map(c => c.used_by!.trim().toLowerCase());
      result = result.filter(r => usedNames.includes(`${r.firstName.trim()} ${r.lastName.trim()}`.toLowerCase()));
    }
    if (rsvpAttendanceFilter === 'attending') {
      result = result.filter(r => r.attendance === 'yes');
    } else if (rsvpAttendanceFilter === 'declined') {
      result = result.filter(r => r.attendance === 'no');
    }
    return result;
  }, [rsvps, creatorFilter, role, codes, rsvpAttendanceFilter]);

  const [codeStatusFilter, setCodeStatusFilter] = useState<'all' | 'available' | 'shared' | 'used'>('all');

  const codeStats = useMemo(() => {
    const base = ['ore', 'dara'].includes(role || '') && creatorFilter !== 'all'
      ? codes.filter(c => c.created_by === creatorFilter)
      : codes;

    const total = base.length;
    const used = base.filter(c => c.is_used).length;
    const unused = base.filter(c => !c.is_used).length;
    const shared = base.filter(c => !c.is_used && c.is_shared).length;
    const available = base.filter(c => !c.is_used && !c.is_shared).length;

    return { total, used, unused, shared, available };
  }, [codes, creatorFilter, role]);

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
    if (['ore', 'dara'].includes(role || '') && creatorFilter !== 'all') {
      result = result.filter(c => c.created_by === creatorFilter);
    }
    if (codeStatusFilter === 'available') {
      result = result.filter(c => !c.is_used && !c.is_shared);
    } else if (codeStatusFilter === 'shared') {
      result = result.filter(c => !c.is_used && c.is_shared);
    } else if (codeStatusFilter === 'used') {
      result = result.filter(c => c.is_used);
    }
    return sortCodesAvailableFirst(result);
  }, [codes, creatorFilter, role, codeStatusFilter]);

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

    if (!['ore', 'dara'].includes(role || '') && codes.length + amount > roleCodeLimit) {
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
      
      const updatedCodes = await getInviteCodes(role);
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
          
          const updatedCodes = await getInviteCodes(role);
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

  const executeShare = async (code: string, tier: 'general' | 'familyVip') => {
    setSharingCode(null);
    const target = codes.find(c => c.code === code);
    const creator = target?.created_by || role || '';
    const text = getInviteMessage(code, creator, tier);
    const posterUrl = tier === 'familyVip' ? invitationPosters.familyVipUrl : invitationPosters.generalUrl;

    const markShared = async () => {
      setCopiedCode(code);
      if (target && !target.is_shared) {
        try {
          await markInviteCodeAsShared(target.id);
          setCodes(prev => prev.map(c => c.id === target.id ? { ...c, is_shared: true } : c));
        } catch (e) {
          console.error('Failed to save shared status to DB', e);
        }
      }
      setTimeout(() => setCopiedCode(null), 2500);
    };

    let filesArray: File[] = [];
    try {
      const response = await fetch(posterUrl);
      const blob = await response.blob();
      const ext = blob.type?.includes('jpeg') || blob.type?.includes('jpg') ? 'jpg' : 'png';
      const fileName = tier === 'familyVip' ? `Ore_and_Dara_VIP_Invitation.${ext}` : `Ore_and_Dara_Invitation.${ext}`;
      const file = new File([blob], fileName, { type: blob.type || 'image/png' });
      filesArray = [file];
    } catch (fetchErr) {
      console.warn('Could not load invitation poster image for sharing', fetchErr);
    }

    if (navigator.share) {
      try {
        const shareData: ShareData = {
          title: tier === 'familyVip' ? 'Ore & Dara VIP Wedding Invitation' : 'Ore & Dara Wedding Invitation',
          text: text,
        };
        if (filesArray.length > 0 && navigator.canShare && navigator.canShare({ files: filesArray })) {
          shareData.files = filesArray;
        }
        await navigator.share(shareData);
        await markShared();
        onNotify('Invitation Shared', `${tier === 'familyVip' ? 'VIP' : 'General'} invite with code ${code} shared.`);
        return;
      } catch (e: any) {
        if (e.name !== 'AbortError') {
          console.log('Share API error or cancelled', e);
        } else {
          return;
        }
      }
    }

    try {
      let imageBlob: Blob | null = filesArray[0] || null;
      if (!imageBlob) {
        try {
          const response = await fetch(posterUrl);
          imageBlob = await response.blob();
        } catch (e) {
          console.warn('Could not fetch poster image for clipboard', e);
        }
      }

      if (imageBlob && navigator.clipboard && navigator.clipboard.write && typeof ClipboardItem !== 'undefined') {
        try {
          const clipboardItem = new ClipboardItem({
            'text/plain': new Blob([text], { type: 'text/plain' }),
            [imageBlob.type]: imageBlob
          });
          await navigator.clipboard.write([clipboardItem]);
          await markShared();
          onNotify('Copied to Clipboard', `${tier === 'familyVip' ? 'VIP' : 'General'} card image & invite text copied!`);
          return;
        } catch (writeError) {
          console.warn('ClipboardItem failed, copying text only', writeError);
        }
      }

      await navigator.clipboard.writeText(text);
      await markShared();
      onNotify('Copied to Clipboard', `Invitation text with code ${code} copied!`);
    } catch (e) {
      onNotify('Error', 'Failed to copy to clipboard.');
    }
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
          const updatedCodes = await getInviteCodes(role);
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
          const updatedCodes = await getInviteCodes(role);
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
      className="fixed inset-0 z-50 h-[100dvh] w-full bg-brand-ivory flex flex-col font-sans overflow-hidden"
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      data-lenis-prevent="true"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      {/* Header */}
      <div className="bg-brand-espresso px-4 sm:px-12 py-3.5 sm:py-6 flex flex-row items-center justify-between gap-3 shrink-0 shadow-md z-20">
        <div>
          <h2 className="text-lg sm:text-2xl font-serif text-brand-goldLight">Oluwadara & Oreoluwa</h2>
          <p className="text-brand-cream/70 text-[10px] sm:text-xs font-sans tracking-widest uppercase mt-0.5 sm:mt-1.5">
            Admin Dashboard
          </p>
        </div>
        <button
          onClick={onClose}
          className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 sm:py-2 bg-brand-cream/10 rounded-xl text-brand-cream hover:bg-brand-gold hover:text-brand-espresso transition-colors text-xs sm:text-sm font-semibold tracking-wider uppercase shrink-0"
        >
          <LogOut className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          <span>Log Out</span>
        </button>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-12 pt-3 sm:pt-6 pb-0 shrink-0 overflow-x-auto no-scrollbar bg-brand-ivory z-10 border-b border-brand-sand/50" data-lenis-prevent="true">
        {(['ore', 'dara'].includes(role || '') || ['custom1964', 'groomsfamily', 'bridesfamily'].includes(role)) && (
          <button
            onClick={() => setActiveTab('rsvps')}
            className={`px-3.5 sm:px-6 py-2.5 sm:py-3 rounded-t-xl sm:rounded-t-2xl text-[11px] sm:text-xs font-sans font-bold tracking-wider sm:tracking-widest uppercase transition-colors flex items-center gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap ${
              activeTab === 'rsvps'
                ? 'bg-brand-espresso text-brand-goldLight'
                : 'bg-white text-brand-muted hover:bg-brand-sand/50'
            }`}
          >
            <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> {!['ore', 'dara'].includes(role || '') ? 'My Guests RSVPs' : 'Guest RSVPs'}
          </button>
        )}
        {['ore', 'dara'].includes(role || '') && (
          <button
            onClick={() => setActiveTab('gifts')}
            className={`px-3.5 sm:px-6 py-2.5 sm:py-3 rounded-t-xl sm:rounded-t-2xl text-[11px] sm:text-xs font-sans font-bold tracking-wider sm:tracking-widest uppercase transition-colors flex items-center gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap ${
              activeTab === 'gifts'
                ? 'bg-brand-espresso text-brand-goldLight'
                : 'bg-white text-brand-muted hover:bg-brand-sand/50'
            }`}
          >
            <Gift className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> Gift Payments
          </button>
        )}

        <button
          onClick={() => setActiveTab('codes')}
          className={`px-3.5 sm:px-6 py-2.5 sm:py-3 rounded-t-xl sm:rounded-t-2xl text-[11px] sm:text-xs font-sans font-bold tracking-wider sm:tracking-widest uppercase transition-colors flex items-center gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap ${
            activeTab === 'codes'
              ? 'bg-brand-espresso text-brand-goldLight'
              : 'bg-white text-brand-muted hover:bg-brand-sand/50'
          }`}
        >
          <KeyRound className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> Invite Codes
        </button>

        {['ore', 'dara'].includes(role || '') && (
          <>
            <button
              onClick={() => setActiveTab('wishlist')}
              className={`px-3.5 sm:px-6 py-2.5 sm:py-3 rounded-t-xl sm:rounded-t-2xl text-[11px] sm:text-xs font-sans font-bold tracking-wider sm:tracking-widest uppercase transition-colors flex items-center gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap ${
                activeTab === 'wishlist'
                  ? 'bg-brand-espresso text-brand-goldLight'
                  : 'bg-white text-brand-muted hover:bg-brand-sand/50'
              }`}
            >
              <Heart className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> Wishlist
            </button>
            <button
              onClick={() => setActiveTab('reservations')}
              className={`px-3.5 sm:px-6 py-2.5 sm:py-3 rounded-t-xl sm:rounded-t-2xl text-[11px] sm:text-xs font-sans font-bold tracking-wider sm:tracking-widest uppercase transition-colors flex items-center gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap ${
                activeTab === 'reservations'
                  ? 'bg-brand-espresso text-brand-goldLight'
                  : 'bg-white text-brand-muted hover:bg-brand-sand/50'
              }`}
            >
              <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> Reservations
              {reservationStats.active > 0 ? (
                <span className="bg-brand-gold text-brand-espresso font-bold px-1.5 sm:px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] ml-1">
                  {reservationStats.active}
                </span>
              ) : reservations.length > 0 ? (
                <span className="bg-brand-sand/70 text-brand-muted font-medium px-1.5 sm:px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] ml-1">
                  {reservations.length}
                </span>
              ) : null}
            </button>
            <button
              onClick={() => setActiveTab('invitations')}
              className={`px-3.5 sm:px-6 py-2.5 sm:py-3 rounded-t-xl sm:rounded-t-2xl text-[11px] sm:text-xs font-sans font-bold tracking-wider sm:tracking-widest uppercase transition-colors flex items-center gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap ${
                activeTab === 'invitations'
                  ? 'bg-brand-espresso text-brand-goldLight'
                  : 'bg-white text-brand-muted hover:bg-brand-sand/50'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> Invitations
            </button>
          </>
        )}
      </div>

      {/* Content Area */}
      <div className="flex-1 min-h-0 overflow-y-auto bg-brand-ivory p-3 sm:p-8 lg:p-12" style={{ WebkitOverflowScrolling: 'touch' }} data-lenis-prevent="true">
        <div className="max-w-7xl mx-auto">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-24 gap-4">
              <div className="w-10 h-10 border-4 border-brand-gold/30 border-t-brand-gold rounded-full animate-spin" />
              <p className="text-sm text-brand-muted font-sans tracking-wider uppercase">Loading dashboard…</p>
            </div>
          ) : (
          <AnimatePresence mode="wait">
            {activeTab === 'rsvps' && (
              <motion.div
                key="rsvps"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-8"
              >
                {/* RSVP Stats */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-6">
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
                    onClick={() => setRsvpAttendanceFilter('all')}
                    className={`text-left p-4 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm col-span-2 sm:col-span-1 transition-all border-2 ${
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
                        {/* Attendance Status Filter */}
                        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 shrink-0 -mx-1 px-1">
                          <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-brand-sand/30 rounded-xl text-brand-muted text-[11px] font-bold uppercase tracking-wider shrink-0">
                            <Filter className="w-3 h-3" /> Status
                          </div>
                          {[
                            { id: 'all', label: `All (${rsvpCounts.total})` },
                            { id: 'attending', label: `Attending (${rsvpCounts.attending})` },
                            { id: 'declined', label: `Declined (${rsvpCounts.declined})` }
                          ].map((s) => (
                            <button
                              key={s.id}
                              onClick={() => setRsvpAttendanceFilter(s.id as any)}
                              className={`px-3.5 py-1.5 rounded-xl text-xs font-sans font-bold uppercase tracking-wider transition-all border shrink-0 whitespace-nowrap ${
                                rsvpAttendanceFilter === s.id
                                  ? s.id === 'attending'
                                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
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

                        {/* Creator Filter for Master */}
                        {['ore', 'dara'].includes(role || '') && (
                          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                            <div className="flex items-center gap-1.5 px-3 py-2 bg-brand-sand/30 rounded-xl text-brand-muted text-xs font-bold uppercase tracking-wider mr-2">
                              <Filter className="w-3.5 h-3.5" /> Creator
                            </div>
                          {(() => {
                            // Compute RSVP count per creator
                            const getCreatorRsvpCount = (creatorId: string): number => {
                              if (creatorId === 'all') return rsvps.length;
                              const creatorCodes = codes.filter(c => c.created_by === creatorId && c.is_used && c.used_by);
                              const usedNames = creatorCodes.map(c => c.used_by!.trim().toLowerCase());
                              return rsvps.filter(r => usedNames.includes(`${r.firstName.trim()} ${r.lastName.trim()}`.toLowerCase())).length;
                            };

                            return [
                              { id: 'all', label: 'All' },
                              { id: 'ore', label: 'Ore' },
                              { id: 'dara', label: 'Dara' },
                              { id: 'custom1964', label: "Ore's Dad" },
                              { id: 'groomsfamily', label: "Ore's Mum" },
                              { id: 'bridesfamily', label: "Dara's Mum" }
                            ].map((f) => {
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
                            'Email': r.email || '',
                            'Attendance': r.attendance === 'yes' ? 'Attending' : 'Declined',
                            'Message': r.message || '',
                            'Submitted At': new Date(r.submittedAt).toLocaleString()
                          }));

                          if (['ore', 'dara'].includes(role || '')) {
                            const roles = ['ore', 'dara', 'custom1964', 'groomsfamily', 'bridesfamily'];
                            const roleLabels: Record<string, string> = {
                              'ore': 'Ore',
                                'dara': 'Dara',
                              'custom1964': "Ore's Dad",
                              'groomsfamily': "Ore's Mum",
                              'bridesfamily': "Dara's Mum"
                            };
                            
                            // Add a sheet for each creator
                            roles.forEach(creatorRole => {
                              const creatorCodes = codes.filter(c => c.created_by === creatorRole && c.is_used && c.used_by);
                              const usedNames = creatorCodes.map(c => c.used_by!.trim().toLowerCase());
                              const roleRsvps = rsvps.filter(r => usedNames.includes(`${r.firstName.trim()} ${r.lastName.trim()}`.toLowerCase()));
                              
                              if (roleRsvps.length > 0) {
                                const ws = XLSX.utils.json_to_sheet(formatData(roleRsvps));
                                XLSX.utils.book_append_sheet(wb, ws, roleLabels[creatorRole]);
                              }
                            });
                            
                            // Add an "All RSVPs" sheet for complete visibility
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
                      className="flex items-center justify-center gap-2 px-5 py-3 bg-brand-espresso text-brand-goldLight text-xs font-sans uppercase tracking-wider rounded-xl hover:bg-brand-charcoal transition-colors font-bold shrink-0 w-full xl:w-auto mt-4 xl:mt-0"
                    >
                      <Download className="w-4 h-4" /> Export Excel
                    </button>
                  </div>

                  <div className="overflow-x-auto min-h-[400px]" data-lenis-prevent="true">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-brand-cream/30 text-xs uppercase tracking-widest font-sans text-brand-muted border-b border-brand-sand/30">
                          <th className="p-6 font-semibold w-16 text-center text-brand-muted">#</th>
                          <th className="p-6 font-semibold">Guest Name</th>
                          <th className="p-6 font-semibold">Status</th>
                          <th className="p-6 font-semibold">Contact / Message</th>
                          <th className="p-6 font-semibold">Date</th>
                          <th className="p-6 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="text-sm font-sans text-brand-espresso">
                        {filteredRsvps.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="p-12 text-center text-brand-muted text-base">
                              {rsvps.length > 0 ? 'No guests found for this filter.' : 'No RSVPs received yet.'}
                            </td>
                          </tr>
                        ) : (
                          filteredRsvps.map((rsvp, index) => (
                            <tr key={rsvp.id} className="border-b border-brand-sand/30 hover:bg-brand-cream/20 transition-colors">
                              <td className="p-6 text-center text-brand-muted/70 font-mono text-xs">
                                {index + 1}
                              </td>
                              <td className="p-6 font-semibold whitespace-nowrap text-base">
                                {rsvp.firstName} {rsvp.lastName}
                              </td>
                              <td className="p-6">
                                <span className={`px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider ${
                                  rsvp.attendance === 'yes' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                                }`}>
                                  {rsvp.attendance === 'yes' ? 'Attending' : 'Declined'}
                                </span>
                              </td>
                              <td className="p-6 min-w-[250px]">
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
                              <td className="p-6 text-sm text-brand-muted whitespace-nowrap font-medium">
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
              </motion.div>
            )}

            {activeTab === 'gifts' && (
              <motion.div
                key="gifts"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-8"
              >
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
                  <div className="overflow-x-auto min-h-[400px]" data-lenis-prevent="true">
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
              </motion.div>
            )}

            {activeTab === 'codes' && (
              <motion.div
                key="codes"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-8"
              >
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
                      max={!['ore', 'dara'].includes(role || '') ? Math.max(0, roleCodeLimit - codes.length) : 100}
                      disabled={!['ore', 'dara'].includes(role || '') && codes.length >= roleCodeLimit}
                      value={bulkGenAmount}
                      onChange={(e) => setBulkGenAmount(e.target.value)}
                      className="w-20 px-4 py-4 bg-brand-cream/50 border border-brand-sand/50 rounded-xl text-center font-sans font-bold text-brand-espresso focus:outline-none focus:border-brand-gold disabled:opacity-50"
                      placeholder="Qty"
                    />
                    <button
                      onClick={handleGenerateCode}
                      disabled={isGenerating || (!['ore', 'dara'].includes(role || '') && codes.length >= roleCodeLimit)}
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
                          {!['ore', 'dara'].includes(role || '') && (
                            <span className={`px-3 py-1 rounded-full text-[10px] font-bold font-mono tracking-widest uppercase ${codes.length >= roleCodeLimit ? 'bg-rose-100 text-rose-700' : 'bg-brand-gold/20 text-brand-goldDark'}`}>
                              {codes.length} / {roleCodeLimit} Cap
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-brand-muted font-sans mt-1">
                          {codeStats.available} Available • {codeStats.shared} Shared (Awaiting RSVP) • {codeStats.used} Used ({codeStats.total} Total)
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 shrink-0">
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
                              'Used By': c.used_by || '',
                              'Created At': new Date(c.created_at).toLocaleString()
                            }));

                            if (['ore', 'dara'].includes(role || '')) {
                              const roles = ['ore', 'dara', 'custom1964', 'groomsfamily', 'bridesfamily'];
                              const roleLabels: Record<string, string> = {
                                'ore': 'Ore',
                                'dara': 'Dara',
                                'custom1964': "Ore's Dad",
                                'groomsfamily': "Ore's Mum",
                                'bridesfamily': "Dara's Mum"
                              };
                              
                              roles.forEach(creatorRole => {
                                const creatorCodes = codes.filter(c => c.created_by === creatorRole);
                                if (creatorCodes.length > 0) {
                                  const ws = XLSX.utils.json_to_sheet(formatData(creatorCodes));
                                  XLSX.utils.book_append_sheet(wb, ws, roleLabels[creatorRole]);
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
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-sans font-bold uppercase tracking-wider transition-all border ${
                            codeStatusFilter === s.id
                              ? 'bg-brand-espresso text-brand-goldLight border-brand-espresso shadow-sm'
                              : 'bg-white text-brand-muted border-brand-sand/50 hover:bg-brand-sand/30'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>

                    {/* Creator Filters for Ore / Dara */}
                    {['ore', 'dara'].includes(role || '') && (
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 shrink-0 -mx-1 px-1 border-t border-brand-sand/20 pt-2">
                        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-brand-sand/30 rounded-xl text-brand-muted text-xs font-bold uppercase tracking-wider mr-1">
                          <Users className="w-3.5 h-3.5" /> Creator
                        </div>
                        {[
                          { id: 'all', label: 'All Creators' },
                          { id: 'ore', label: 'Ore (1999)' },
                          { id: 'dara', label: 'Dara (2003)' },
                          { id: 'custom1964', label: "Ore's Dad (1964)" },
                          { id: 'groomsfamily', label: "Ore's Mum (1972)" },
                          { id: 'bridesfamily', label: "Dara's Mum (1975)" }
                        ].map((f) => (
                          <button
                            key={f.id}
                            onClick={() => {
                              setCreatorFilter(f.id);
                              setSelectedCodes(new Set());
                            }}
                            className={`px-3.5 py-1.5 rounded-xl text-xs font-sans font-bold uppercase tracking-wider transition-all border ${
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
                  <div className="overflow-x-auto min-h-[400px]" data-lenis-prevent="true">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-brand-cream/30 text-xs uppercase tracking-widest font-sans text-brand-muted border-b border-brand-sand/30">
                          <th className="p-6 w-12 text-center">
                            <input
                              type="checkbox"
                              checked={filteredCodes.filter(c => !c.is_used).length > 0 && filteredCodes.filter(c => !c.is_used).every(c => selectedCodes.has(c.id))}
                              onChange={toggleSelectAllCodes}
                              className="w-4 h-4 rounded text-brand-gold cursor-pointer"
                            />
                          </th>
                          <th className="p-6 font-semibold w-16 text-center text-brand-muted">#</th>
                          <th className="p-6 font-semibold">Code</th>
                          <th className="p-6 font-semibold">Status</th>
                          <th className="p-6 font-semibold">Used By</th>
                          <th className="p-6 font-semibold">Created</th>
                          <th className="p-6 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="text-sm font-sans text-brand-espresso">
                        {filteredCodes.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="p-12 text-center text-brand-muted text-base">
                              No invite codes found for this filter.
                            </td>
                          </tr>
                        ) : (
                          filteredCodes.map((c, index) => (
                            <tr key={c.id} className="border-b border-brand-sand/30 hover:bg-brand-cream/20 transition-colors">
                              <td className="p-6 text-center">
                                <input
                                  type="checkbox"
                                  disabled={c.is_used}
                                  checked={selectedCodes.has(c.id)}
                                  onChange={() => toggleCodeSelection(c.id)}
                                  className="w-4 h-4 rounded text-brand-gold cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                                  title={c.is_used ? "Used codes cannot be deleted" : "Select code"}
                                />
                              </td>
                              <td className="p-6 text-center text-brand-muted/70 font-mono text-xs">
                                {index + 1}
                              </td>
                              <td className="p-4 sm:p-6 whitespace-nowrap">
                                <div className="flex items-center gap-2 sm:gap-3">
                                  <span className={`font-mono font-bold text-xl sm:text-2xl tracking-[0.15em] sm:tracking-[0.2em] ${c.is_used ? 'text-brand-muted/50' : 'text-brand-espresso'}`}>
                                    {c.code}
                                  </span>
                                  <button
                                    onClick={() => setSharingCode(c.code)}
                                    className="p-2 text-brand-muted hover:text-brand-espresso hover:bg-brand-sand/50 rounded-xl transition-colors"
                                    title="Copy & Share invitation with code"
                                  >
                                    {copiedCode === c.code ? <Check className="w-5 h-5 text-emerald-600" /> : <Copy className="w-5 h-5" />}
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
                              <td className="p-6 font-semibold text-base text-brand-espresso">
                                {c.used_by || '-'}
                              </td>
                              <td className="p-6 text-sm text-brand-muted font-medium">
                                {new Date(c.created_at).toLocaleDateString()}
                              </td>
                              <td className="p-4 sm:p-6 text-right whitespace-nowrap">
                                <div className="flex items-center justify-end gap-2">
                                  {(c.is_shared || c.is_used) ? (
                                    <button
                                      onClick={() => handleReallocateCode(c.id, c.code, c.created_by || role || 'ore')}
                                      className="px-3 py-1.5 rounded-xl bg-brand-sand/40 hover:bg-amber-100 text-brand-espresso hover:text-amber-900 border border-brand-sand/60 text-xs font-sans font-bold flex items-center gap-1.5 transition-all shrink-0 shadow-sm"
                                      title="Re-allocate (Delete old code and generate a fresh replacement)"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5 text-amber-700" />
                                      <span>Re-allocate</span>
                                    </button>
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
              </motion.div>
            )}
            {activeTab === 'wishlist' && (
              <motion.div
                key="wishlist"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-8"
              >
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
                  <div className="overflow-x-auto min-h-[400px]" data-lenis-prevent="true">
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
              </motion.div>
            )}

            {activeTab === 'reservations' && (
              <motion.div
                key="reservations"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-8"
              >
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
                  <div className="overflow-x-auto min-h-[400px]" data-lenis-prevent="true">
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
              </motion.div>
            )}
          
            {activeTab === 'invitations' && (
              <motion.div
                key="invitations"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-6 sm:space-y-8"
              >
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
              </motion.div>
            )}
</AnimatePresence>
          )}
        </div>
      </div>

      {/* Confirmation Dialog Overlay */}
      <AnimatePresence>
        {confirmDialog?.isOpen && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-brand-espresso/40 backdrop-blur-sm">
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

    
      {/* On-The-Fly Share Modal */}
      <AnimatePresence>
        {sharingCode && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-brand-espresso/60 backdrop-blur-sm animate-fade-in">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="bg-brand-cream w-full max-w-md rounded-3xl shadow-2xl border border-brand-gold/30 overflow-hidden relative"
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
                    className="w-8 h-8 rounded-full bg-brand-sand/40 hover:bg-brand-sand flex items-center justify-center text-brand-muted hover:text-brand-espresso transition-colors"
                  >
                    <XCircle className="w-5 h-5" />
                  </button>
                </div>

                <p className="text-xs text-brand-muted mt-3 mb-5 font-sans leading-relaxed">
                  Which invitation card would you like to attach for this guest?
                </p>

                <div className="space-y-3">
                  {/* Option 1: General Invitation */}
                  <button
                    onClick={() => executeShare(sharingCode, 'general')}
                    className="w-full text-left p-4 rounded-2xl border-2 border-brand-sand/60 hover:border-brand-gold bg-white hover:bg-brand-ivory/60 transition-all group flex items-start gap-4 shadow-sm"
                  >
                    <div className="w-16 h-20 rounded-xl bg-brand-sand/30 overflow-hidden shrink-0 border border-brand-sand/50 shadow-inner">
                      <img
                        src={invitationPosters.generalUrl}
                        alt="General Invitation"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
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
                      <div className="mt-2 text-xs font-semibold text-brand-goldDark flex items-center gap-1 group-hover:translate-x-1 transition-transform">
                        <Share2 className="w-3.5 h-3.5" /> Share this card
                      </div>
                    </div>
                  </button>

                  {/* Option 2: Close Family & VIP */}
                  <button
                    onClick={() => executeShare(sharingCode, 'familyVip')}
                    className="w-full text-left p-4 rounded-2xl border-2 border-brand-gold/40 hover:border-brand-gold bg-gradient-to-br from-white to-brand-gold/5 hover:to-brand-gold/15 transition-all group flex items-start gap-4 shadow-sm"
                  >
                    <div className="w-16 h-20 rounded-xl bg-brand-sand/30 overflow-hidden shrink-0 border border-brand-gold/40 shadow-inner">
                      <img
                        src={invitationPosters.familyVipUrl}
                        alt="Close Family & VIP"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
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
                      <div className="mt-2 text-xs font-semibold text-brand-goldDark flex items-center gap-1 group-hover:translate-x-1 transition-transform">
                        <Share2 className="w-3.5 h-3.5" /> Share this card
                      </div>
                    </div>
                  </button>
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
