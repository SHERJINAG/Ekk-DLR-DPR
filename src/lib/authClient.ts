import type { AllowedBuilding } from '../constants/buildings';
import type { RoleTabMatrix, UserRole } from '../types/attendance';

export interface AuthAccount {
  id: string;
  loginId: string;
  displayName: string;
  role: UserRole;
  isSuperAdmin: boolean;
  active: boolean;
  contractorId?: string;
  employeeId?: string;
  assignedBuildings: AllowedBuilding[];
  delegatedBuildings: AllowedBuilding[];
  createdAt: string;
  createdBy: string;
  updatedAt?: string;
}

export interface UserBackupRecord extends AuthAccount {
  passwordSalt: string;
  passwordHash: string;
  updatedAt: string;
}

// Keep Bearer session token strictly in memory (never in localStorage or sessionStorage).
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

function authHeaders(): HeadersInit {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (memoryToken) {
    headers.Authorization = `Bearer ${memoryToken}`;
  }
  return headers;
}

export async function fetchAuthStatus(): Promise<{ initialized: boolean; envManaged: boolean }> {
  const res = await fetch('/api/auth/status');
  if (!res.ok) throw new Error('Unable to reach authentication server.');
  return (await res.json()) as { initialized: boolean; envManaged: boolean };
}

export async function claimSuperAdmin(payload: {
  loginId: string;
  password: string;
  displayName: string;
}): Promise<{ token: string; user: AuthAccount }> {
  const res = await fetch('/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { token?: string; user?: AuthAccount; error?: string };
  if (!res.ok || !data.token || !data.user) {
    throw new Error(data.error || 'Could not initialize Super Admin account.');
  }
  setAuthToken(data.token);
  return { token: data.token, user: data.user };
}

export async function loginWithCredentials(
  loginId: string,
  password: string
): Promise<{ token: string; user: AuthAccount }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ loginId, password }),
  });
  const data = (await res.json()) as { token?: string; user?: AuthAccount; error?: string };
  if (!res.ok || !data.token || !data.user) {
    throw new Error(data.error || 'Invalid Login ID or Password.');
  }
  setAuthToken(data.token);
  return { token: data.token, user: data.user };
}

export async function logoutSession(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST', headers: authHeaders() });
  } finally {
    setAuthToken(null);
  }
}

export async function listManagedUsers(): Promise<AuthAccount[]> {
  const res = await fetch('/api/admin/users', { headers: authHeaders() });
  const data = (await res.json()) as { users?: AuthAccount[]; error?: string };
  if (!res.ok || !Array.isArray(data.users)) {
    throw new Error(data.error || 'Unable to load user directory.');
  }
  return data.users;
}

export async function createUserAccount(payload: {
  loginId: string;
  password: string;
  displayName: string;
  role: UserRole;
  contractorId?: string;
  employeeId?: string;
  assignedBuildings?: AllowedBuilding[];
}): Promise<AuthAccount> {
  const result = await createUserAccountWithLinks(payload);
  return result.user;
}

export async function createUserAccountWithLinks(payload: {
  loginId: string;
  password: string;
  displayName: string;
  role: UserRole;
  contractorId?: string;
  employeeId?: string;
  assignedBuildings?: AllowedBuilding[];
}): Promise<{ user: AuthAccount; contractor?: { id: string; contractorCode: string; name: string; contactPerson: string; phone: string; contractRef: string; active: boolean; portalEnabled: boolean; linkedLoginId?: string } }> {
  const res = await fetch('/api/admin/users', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as {
    user?: AuthAccount;
    contractor?: {
      id: string;
      contractorCode: string;
      name: string;
      contactPerson: string;
      phone: string;
      contractRef: string;
      active: boolean;
      portalEnabled: boolean;
      linkedLoginId?: string;
    };
    error?: string;
  };
  if (!res.ok || !data.user) {
    throw new Error(data.error || 'Failed to create user account.');
  }
  return { user: data.user, contractor: data.contractor };
}

export async function updateUserAccount(
  id: string,
  payload: {
    active?: boolean;
    role?: UserRole;
    displayName?: string;
    contractorId?: string;
    employeeId?: string;
    assignedBuildings?: AllowedBuilding[];
    delegatedBuildings?: AllowedBuilding[];
    newPassword?: string;
  }
): Promise<AuthAccount> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { user?: AuthAccount; error?: string };
  if (!res.ok || !data.user) {
    throw new Error(data.error || 'Failed to update user account.');
  }
  return data.user;
}

export async function deleteUserAccount(id: string): Promise<void> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'Failed to delete user account.');
  }
}

export interface SyncBatchOutcome {
  idempotencyKey: string;
  status: 'synced' | 'duplicate' | 'conflict' | 'rejected';
  serverReceivedAt: string;
  error?: string;
}

export async function syncOfflineBatch(
  items: Array<{
    idempotencyKey: string;
    type: 'DLR_SUBMISSION' | 'RAB_GRID_MARK';
    building: string;
    queuedAt: string;
    payload: Record<string, unknown>;
  }>
): Promise<{ outcomes: SyncBatchOutcome[]; totalDlr: number; totalGrids: number }> {
  const res = await fetch('/api/sync/batch', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ items }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    outcomes?: SyncBatchOutcome[];
    totalDlr?: number;
    totalGrids?: number;
    error?: string;
  };
  if (!res.ok || !Array.isArray(data.outcomes)) {
    throw new Error(data.error || `Sync failed (HTTP ${res.status}).`);
  }
  return {
    outcomes: data.outcomes,
    totalDlr: data.totalDlr ?? 0,
    totalGrids: data.totalGrids ?? 0,
  };
}

export async function fetchRolePermissions(): Promise<RoleTabMatrix> {
  const res = await fetch('/api/auth/permissions', { headers: authHeaders() });
  const data = (await res.json().catch(() => ({}))) as {
    rolePermissions?: RoleTabMatrix;
    error?: string;
  };
  if (!res.ok || !data.rolePermissions) {
    throw new Error(data.error || 'Unable to load role permissions.');
  }
  return data.rolePermissions;
}

export async function saveRolePermissions(rolePermissions: RoleTabMatrix): Promise<RoleTabMatrix> {
  const res = await fetch('/api/admin/permissions', {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify({ rolePermissions }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    rolePermissions?: RoleTabMatrix;
    error?: string;
  };
  if (!res.ok || !data.rolePermissions) {
    throw new Error(data.error || 'Unable to update role authorization matrix.');
  }
  return data.rolePermissions;
}

export async function fetchUsersBackup(): Promise<UserBackupRecord[]> {
  const res = await fetch('/api/admin/users/backup', { headers: authHeaders() });
  const data = (await res.json().catch(() => ({}))) as {
    users?: UserBackupRecord[];
    error?: string;
  };
  if (!res.ok || !Array.isArray(data.users)) {
    throw new Error(data.error || 'Unable to export user accounts for cloud backup.');
  }
  return data.users;
}

export async function fetchSingleUserBackup(id: string): Promise<UserBackupRecord> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}/backup`, {
    headers: authHeaders(),
  });
  const data = (await res.json().catch(() => ({}))) as {
    user?: UserBackupRecord;
    error?: string;
  };
  if (!res.ok || !data.user) {
    throw new Error(data.error || 'Unable to read user backup record.');
  }
  return data.user;
}

export async function restoreUsersBackup(
  users: Array<
    Omit<UserBackupRecord, 'isSuperAdmin' | 'role' | 'assignedBuildings' | 'delegatedBuildings'> & {
      role: string;
      assignedBuildings: string[];
      delegatedBuildings: string[];
      isSuperAdmin?: boolean;
    }
  >
): Promise<{
  restoredCount: number;
  updatedCount: number;
  skippedCount: number;
  users: AuthAccount[];
}> {
  const res = await fetch('/api/admin/users/restore', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ users }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    restoredCount?: number;
    updatedCount?: number;
    skippedCount?: number;
    users?: AuthAccount[];
    error?: string;
  };
  if (!res.ok || !Array.isArray(data.users)) {
    throw new Error(data.error || 'Failed to restore user accounts from cloud backup.');
  }
  return {
    restoredCount: data.restoredCount ?? 0,
    updatedCount: data.updatedCount ?? 0,
    skippedCount: data.skippedCount ?? 0,
    users: data.users,
  };
}

