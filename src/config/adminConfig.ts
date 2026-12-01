import { AdminRoleConfig } from '../types';

export type { AdminRoleConfig };
export type AdminRole = string;

// Cryptographic salt matching Ore & Dara's existing server & client hashes
export const PIN_SALT = 'OreDara_Wedding_2026_Salt_';

export const INITIAL_ADMIN_ROLES: AdminRoleConfig[] = [
  {
    role: 'ore',
    label: 'Ore (Super Admin)',
    defaultPin: '1999',
    isMaster: true,
    accessPoint: 'super',
    isPermanent: true,
  },
  {
    role: 'dara',
    label: 'Dara (Super Admin)',
    defaultPin: '2003',
    isMaster: true,
    accessPoint: 'super',
    isPermanent: true,
  },
  {
    role: 'groomsfamily',
    label: "Ore's Mum",
    defaultPin: '1972',
    isMaster: false,
    accessPoint: 'family',
    codeLimit: 100,
  },
  {
    role: 'bridesfamily',
    label: "Dara's Mum",
    defaultPin: '1975',
    isMaster: false,
    accessPoint: 'family',
    codeLimit: 100,
  },
  {
    role: 'custom1964',
    label: "Ore's Dad",
    defaultPin: '1964',
    isMaster: false,
    accessPoint: 'family',
    codeLimit: 20,
  },
];

export async function hashPin(pin: string, salt: string = PIN_SALT): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(salt + pin.trim());
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

// Get the current active PIN for a role (custom stored PIN or default)
export function getStoredPin(role: AdminRole, defaultPin?: string): string {
  const roleKey = String(role || '').trim();
  const lowerKey = roleKey.toLowerCase();
  try {
    const stored =
      localStorage.getItem(`ore_dara_custom_pin_${roleKey}`) ||
      localStorage.getItem(`ore_dara_custom_pin_${lowerKey}`);
    if (stored && /^\d{4}$/.test(stored)) return stored;
  } catch {}
  if (defaultPin) return defaultPin;
  const found = INITIAL_ADMIN_ROLES.find(r => r.role.toLowerCase() === lowerKey);
  return found ? found.defaultPin : '1999';
}

export function saveCustomPin(role: AdminRole, newPin: string): boolean {
  if (!/^\d{4}$/.test(newPin)) return false;
  const roleKey = String(role || '').trim();
  const lowerKey = roleKey.toLowerCase();
  try {
    localStorage.setItem(`ore_dara_custom_pin_${roleKey}`, newPin);
    localStorage.setItem(`ore_dara_custom_pin_${lowerKey}`, newPin);
  } catch {}
  return true;
}

export function resetRolePinToDefault(role: AdminRole): void {
  const roleKey = String(role || '').trim();
  const lowerKey = roleKey.toLowerCase();
  try {
    localStorage.removeItem(`ore_dara_custom_pin_${roleKey}`);
    localStorage.removeItem(`ore_dara_custom_pin_${lowerKey}`);
  } catch {}
}

export function verifyEnteredPin(
  enteredPin: string,
  roles: AdminRoleConfig[] = INITIAL_ADMIN_ROLES
): { success: boolean; role?: AdminRole; label?: string } {
  const pin = enteredPin.trim();
  for (const roleConfig of roles) {
    const activePin = getStoredPin(roleConfig.role, roleConfig.defaultPin);
    if (pin === activePin) {
      return { success: true, role: roleConfig.role, label: roleConfig.label };
    }
  }
  return { success: false };
}
