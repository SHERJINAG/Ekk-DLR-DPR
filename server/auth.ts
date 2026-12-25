import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { ALLOWED_BUILDINGS, type AllowedBuilding } from '../src/constants/buildings.ts';
import type { UserRole } from '../src/types/attendance.ts';
import { getDb, recordSecurityEvent } from './db.ts';

const VALID_ROLES = new Set<UserRole>([
  'Employee',
  'Subcontractor',
  'Foreman',
  'Site Engineer',
  'Billing Engineer',
  'QC Engineer',
  'HR',
  'IT Employee',
  'Planning',
  'QS',
  'Project Manager',
  'Management',
  'System Administrator',
]);

export const HR_MANAGEABLE_ROLES = new Set<UserRole>([
  'Employee',
  'Subcontractor',
  'Foreman',
  'Site Engineer',
  'Planning',
  'Billing Engineer',
  'QC Engineer',
  'QS',
  'HR',
  'IT Employee',
  'Project Manager',
  'Management',
]);

export interface StoredUserAccount {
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
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
}

export interface PublicUserAccount {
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
  updatedAt: string;
}

interface TokenPayload {
  sub: string;
  loginId: string;
  isSuperAdmin: boolean;
  role: UserRole;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  authUser?: PublicUserAccount;
}

// Legacy migration path (if existing auth-users.json exists, migrate seamlessly into SQLite once)
const DATA_DIR = path.resolve(process.cwd(), '.data');
const LEGACY_STORE_PATH = path.resolve(DATA_DIR, 'auth-users.json');
let legacyMigrated = false;

function migrateLegacyUsersIfNeeded(): void {
  if (legacyMigrated) return;
  legacyMigrated = true;
  if (!LEGACY_STORE_PATH.startsWith(DATA_DIR + path.sep)) return;
  if (!fs.existsSync(LEGACY_STORE_PATH)) return;
  try {
    const raw = fs.readFileSync(LEGACY_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const db = getDb();
    const ins = db.prepare(
      `INSERT OR IGNORE INTO users
        (id, login_id, display_name, role, is_super_admin, active, contractor_id, employee_id, assigned_buildings_json, delegated_buildings_json, password_salt, password_hash, created_at, created_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const u of parsed as StoredUserAccount[]) {
      if (!u?.id || !u?.loginId || !u?.passwordSalt || !u?.passwordHash) continue;
      const createdTs = u.createdAt || new Date().toISOString();
      ins.run(
        u.id,
        normalizeLoginId(u.loginId),
        String(u.displayName ?? u.loginId).slice(0, 80),
        VALID_ROLES.has(u.role) ? u.role : 'Site Engineer',
        u.isSuperAdmin ? 1 : 0,
        u.active ? 1 : 0,
        u.contractorId ?? null,
        u.employeeId ?? null,
        JSON.stringify(sanitizeBuildings(u.assignedBuildings)),
        JSON.stringify(sanitizeBuildings(u.delegatedBuildings)),
        u.passwordSalt,
        u.passwordHash,
        createdTs,
        u.createdBy || 'Legacy Migration',
        u.updatedAt || createdTs
      );
    }
    fs.unlinkSync(LEGACY_STORE_PATH);
  } catch {
    /* ignore legacy migration failure */
  }
}

// Ephemeral in-memory fallback secret if SESSION_SECRET is not provided in env
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

// Brute-force login protection: max 6 failed attempts per 15-minute window per key
const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 6;

interface AttemptRecord {
  count: number;
  firstAt: number;
  lockedUntil: number;
}
const loginAttempts = new Map<string, AttemptRecord>();

function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const rec = loginAttempts.get(key);
  if (!rec) return { allowed: true, retryAfterSec: 0 };
  if (rec.lockedUntil > now) {
    return { allowed: false, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
  }
  if (now - rec.firstAt > LOGIN_ATTEMPT_WINDOW_MS) {
    loginAttempts.delete(key);
    return { allowed: true, retryAfterSec: 0 };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordLoginFailure(key: string): void {
  const now = Date.now();
  const rec = loginAttempts.get(key);
  if (!rec || now - rec.firstAt > LOGIN_ATTEMPT_WINDOW_MS) {
    loginAttempts.set(key, { count: 1, firstAt: now, lockedUntil: 0 });
    return;
  }
  const nextCount = rec.count + 1;
  loginAttempts.set(key, {
    count: nextCount,
    firstAt: rec.firstAt,
    lockedUntil: nextCount >= MAX_FAILED_ATTEMPTS ? now + LOGIN_LOCKOUT_MS : 0,
  });
}

function clearLoginFailures(key: string): void {
  loginAttempts.delete(key);
}

function rowToStoredUser(r: Record<string, unknown>): StoredUserAccount {
  let assigned: AllowedBuilding[] = [];
  let delegated: AllowedBuilding[] = [];
  try {
    assigned = sanitizeBuildings(JSON.parse(String(r.assigned_buildings_json ?? '[]')));
  } catch { /* ignore */ }
  try {
    delegated = sanitizeBuildings(JSON.parse(String(r.delegated_buildings_json ?? '[]')));
  } catch { /* ignore */ }
  return {
    id: String(r.id),
    loginId: String(r.login_id),
    displayName: String(r.display_name),
    role: String(r.role) as UserRole,
    isSuperAdmin: Boolean(r.is_super_admin),
    active: Boolean(r.active),
    contractorId: r.contractor_id ? String(r.contractor_id) : undefined,
    employeeId: r.employee_id ? String(r.employee_id) : undefined,
    assignedBuildings: assigned,
    delegatedBuildings: delegated,
    passwordSalt: String(r.password_salt),
    passwordHash: String(r.password_hash),
    createdAt: String(r.created_at),
    createdBy: String(r.created_by),
    updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
  };
}

function readUsers(): StoredUserAccount[] {
  migrateLegacyUsersIfNeeded();
  const db = getDb();
  const rows = db.prepare('SELECT * FROM users ORDER BY created_at ASC').all() as Array<Record<string, unknown>>;
  return rows.map(rowToStoredUser);
}

function readUserByLoginId(loginId: string): StoredUserAccount | null {
  migrateLegacyUsersIfNeeded();
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE login_id = ?').get(loginId) as Record<string, unknown> | undefined;
  return row ? rowToStoredUser(row) : null;
}

function readUserById(id: string): StoredUserAccount | null {
  migrateLegacyUsersIfNeeded();
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? rowToStoredUser(row) : null;
}

function upsertUserRow(u: StoredUserAccount): void {
  const db = getDb();
  db.prepare(
    `INSERT OR REPLACE INTO users
      (id, login_id, display_name, role, is_super_admin, active, contractor_id, employee_id, assigned_buildings_json, delegated_buildings_json, password_salt, password_hash, created_at, created_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    u.id,
    u.loginId,
    u.displayName,
    u.role,
    u.isSuperAdmin ? 1 : 0,
    u.active ? 1 : 0,
    u.contractorId ?? null,
    u.employeeId ?? null,
    JSON.stringify(u.assignedBuildings),
    JSON.stringify(u.delegatedBuildings),
    u.passwordSalt,
    u.passwordHash,
    u.createdAt,
    u.createdBy,
    u.updatedAt || u.createdAt
  );
}

export function normalizeLoginId(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._@-]/g, '')
    .slice(0, 64);
}

function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(password: string, salt: string, expectedHashHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function safeTimingEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function sanitizeBuildings(raw: unknown): AllowedBuilding[] {
  if (!Array.isArray(raw)) return [];
  const allow = new Set<string>(ALLOWED_BUILDINGS);
  return Array.from(
    new Set(raw.map((b) => String(b).trim().toUpperCase()).filter((b) => allow.has(b)))
  ) as AllowedBuilding[];
}

export function toPublicUser(u: StoredUserAccount): PublicUserAccount {
  return {
    id: u.id,
    loginId: u.loginId,
    displayName: u.displayName,
    role: u.role,
    isSuperAdmin: u.isSuperAdmin,
    active: u.active,
    contractorId: u.contractorId,
    employeeId: u.employeeId,
    assignedBuildings: u.assignedBuildings,
    delegatedBuildings: u.delegatedBuildings,
    createdAt: u.createdAt,
    createdBy: u.createdBy,
    updatedAt: u.updatedAt || u.createdAt,
  };
}

function getEnvSuperAdmin(): { id: string; password: string } | null {
  const id = normalizeLoginId(process.env.SUPER_ADMIN_ID);
  const password = String(process.env.SUPER_ADMIN_PASSWORD ?? '');
  if (!id || !password) return null;
  return { id, password };
}

function getEnvSuperAdminPublic(): PublicUserAccount | null {
  const envAdmin = getEnvSuperAdmin();
  if (!envAdmin) return null;
  return {
    id: 'env_super_admin',
    loginId: envAdmin.id,
    displayName: 'EKK Super Administrator',
    role: 'System Administrator',
    isSuperAdmin: true,
    active: true,
    assignedBuildings: [...ALLOWED_BUILDINGS],
    delegatedBuildings: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'Environment Configuration',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

export function signSessionToken(user: PublicUserAccount): string {
  const payload: TokenPayload = {
    sub: user.id,
    loginId: user.loginId,
    isSuperAdmin: user.isSuperAdmin,
    role: user.role,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(body)
    .digest('base64url');
  if (!safeTimingEqualStrings(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!payload?.sub || !payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function resolveUserById(id: string): PublicUserAccount | null {
  if (id === 'env_super_admin') {
    return getEnvSuperAdminPublic();
  }
  const found = readUserById(id);
  if (!found || !found.active) return null;
  return toPublicUser(found);
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  const user = resolveUserById(payload.sub);
  if (!user) {
    res.status(401).json({ error: 'Account inactive or no longer exists.' });
    return;
  }
  req.authUser = user;
  next();
}

export function requireSuperAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  requireAuth(req, res, () => {
    if (!req.authUser?.isSuperAdmin) {
      recordSecurityEvent({
        eventType: 'FORBIDDEN_ADMIN_ACCESS',
        severity: 'warning',
        actorId: req.authUser?.loginId,
        ip: req.ip,
        detail: `Non-admin attempted ${req.method} ${req.path}`,
      });
      res.status(403).json({ error: 'Only the Super Admin can manage system permissions and admin accounts.' });
      return;
    }
    next();
  });
}

export function requireAdminOrHr(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  requireAuth(req, res, () => {
    if (!req.authUser?.isSuperAdmin && req.authUser?.role !== 'HR') {
      recordSecurityEvent({
        eventType: 'FORBIDDEN_ADMIN_ACCESS',
        severity: 'warning',
        actorId: req.authUser?.loginId,
        ip: req.ip,
        detail: `Unauthorized role attempted ${req.method} ${req.path}`,
      });
      res.status(403).json({ error: 'Only the Super Admin or HR can manage authorized user accounts.' });
      return;
    }
    next();
  });
}

export function getAuthStatus(): { initialized: boolean; envManaged: boolean } {
  const envAdmin = getEnvSuperAdmin();
  if (envAdmin) {
    return { initialized: true, envManaged: true };
  }
  const users = readUsers();
  const hasSuper = users.some((u) => u.isSuperAdmin);
  return { initialized: hasSuper, envManaged: false };
}

export function setupInitialSuperAdmin(
  input: {
    loginId: unknown;
    password: unknown;
    displayName: unknown;
  },
  ip?: string
): { ok: true; token: string; user: PublicUserAccount } | { ok: false; status: number; error: string } {
  const status = getAuthStatus();
  if (status.envManaged) {
    return {
      ok: false,
      status: 403,
      error: 'Super Admin credentials are managed via server environment secrets.',
    };
  }
  if (status.initialized) {
    return {
      ok: false,
      status: 403,
      error: 'Super Admin account has already been claimed. Please sign in.',
    };
  }

  const loginId = normalizeLoginId(input.loginId);
  const password = String(input.password ?? '');
  const displayName = String(input.displayName ?? '').trim().slice(0, 80) || 'EKK Super Administrator';

  if (loginId.length < 3) {
    return { ok: false, status: 400, error: 'Login ID must be at least 3 characters (letters, numbers, ., _, @, -).' };
  }
  if (password.length < 8) {
    return { ok: false, status: 400, error: 'Password must be at least 8 characters.' };
  }

  const { salt, hash } = hashPassword(password);
  const nowIso = new Date().toISOString();
  const superAdmin: StoredUserAccount = {
    id: `usr_super_${crypto.randomBytes(6).toString('hex')}`,
    loginId,
    displayName,
    role: 'System Administrator',
    isSuperAdmin: true,
    active: true,
    assignedBuildings: [...ALLOWED_BUILDINGS],
    delegatedBuildings: [],
    passwordSalt: salt,
    passwordHash: hash,
    createdAt: nowIso,
    createdBy: 'First-Run Setup',
    updatedAt: nowIso,
  };

  upsertUserRow(superAdmin);
  recordSecurityEvent({
    eventType: 'SUPER_ADMIN_CLAIMED',
    severity: 'info',
    actorId: loginId,
    ip,
    detail: 'Initial Super Admin account claimed and stored securely.',
  });
  const pub = toPublicUser(superAdmin);
  return { ok: true, token: signSessionToken(pub), user: pub };
}

export function authenticateUser(
  input: {
    loginId: unknown;
    password: unknown;
  },
  ip?: string
): { ok: true; token: string; user: PublicUserAccount } | { ok: false; status: number; error: string } {
  const loginId = normalizeLoginId(input.loginId);
  const password = String(input.password ?? '');
  if (!loginId || !password) {
    return { ok: false, status: 400, error: 'Enter both Login ID and Password.' };
  }

  const limitKey = `${ip || 'local'}::${loginId}`;
  const check = checkLoginRateLimit(limitKey);
  if (!check.allowed) {
    recordSecurityEvent({
      eventType: 'LOGIN_RATE_LIMITED',
      severity: 'warning',
      actorId: loginId,
      ip,
      detail: `Blocked login attempt during lockout (${check.retryAfterSec}s remaining).`,
    });
    return {
      ok: false,
      status: 429,
      error: `Too many failed attempts. Please wait ${Math.ceil(check.retryAfterSec / 60)} minute(s) before trying again.`,
    };
  }

  // Env-configured Super Admin always takes precedence
  const envAdmin = getEnvSuperAdmin();
  if (envAdmin && safeTimingEqualStrings(loginId, envAdmin.id)) {
    if (safeTimingEqualStrings(password, envAdmin.password)) {
      clearLoginFailures(limitKey);
      const pub = getEnvSuperAdminPublic()!;
      return { ok: true, token: signSessionToken(pub), user: pub };
    }
    recordLoginFailure(limitKey);
    recordSecurityEvent({
      eventType: 'LOGIN_FAILED',
      severity: 'warning',
      actorId: loginId,
      ip,
      detail: 'Invalid credentials for privileged account.',
    });
    return { ok: false, status: 401, error: 'Invalid Login ID or Password.' };
  }

  const user = readUserByLoginId(loginId);
  if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
    recordLoginFailure(limitKey);
    recordSecurityEvent({
      eventType: 'LOGIN_FAILED',
      severity: 'info',
      actorId: loginId,
      ip,
      detail: 'Invalid Login ID or Password attempt.',
    });
    return { ok: false, status: 401, error: 'Invalid Login ID or Password.' };
  }
  if (!user.active) {
    return { ok: false, status: 403, error: 'This account has been deactivated by the Super Admin.' };
  }

  clearLoginFailures(limitKey);
  const pub = toPublicUser(user);
  return { ok: true, token: signSessionToken(pub), user: pub };
}

export function listAllUsers(): PublicUserAccount[] {
  const envPub = getEnvSuperAdminPublic();
  const stored = readUsers().map(toPublicUser);
  return envPub ? [envPub, ...stored] : stored;
}

export function listUsersForActor(actor: PublicUserAccount): PublicUserAccount[] {
  if (actor.isSuperAdmin) return listAllUsers();
  if (actor.role === 'HR') {
    return readUsers()
      .filter((u) => !u.isSuperAdmin && HR_MANAGEABLE_ROLES.has(u.role))
      .map(toPublicUser);
  }
  return [];
}

export function createManagedUser(
  actor: PublicUserAccount,
  input: {
    loginId: unknown;
    password: unknown;
    displayName: unknown;
    role: unknown;
    contractorId?: unknown;
    employeeId?: unknown;
    assignedBuildings?: unknown;
    delegatedBuildings?: unknown;
  }
): { ok: true; user: PublicUserAccount } | { ok: false; status: number; error: string } {
  const loginId = normalizeLoginId(input.loginId);
  const password = String(input.password ?? '');
  const displayName = String(input.displayName ?? '').trim().slice(0, 80);
  const roleRaw = String(input.role ?? 'Site Engineer') as UserRole;

  if (loginId.length < 3) {
    return { ok: false, status: 400, error: 'Login ID must be at least 3 characters.' };
  }
  if (password.length < 8) {
    return { ok: false, status: 400, error: 'Temporary password must be at least 8 characters.' };
  }
  if (!displayName) {
    return { ok: false, status: 400, error: 'Full display name is required.' };
  }
  if (!VALID_ROLES.has(roleRaw)) {
    return { ok: false, status: 400, error: 'Invalid operational role specified.' };
  }
  if (!actor.isSuperAdmin) {
    if (actor.role !== 'HR' || !HR_MANAGEABLE_ROLES.has(roleRaw)) {
      recordSecurityEvent({
        eventType: 'FORBIDDEN_USER_CREATE',
        severity: 'warning',
        actorId: actor.loginId,
        detail: `${actor.role} attempted to create role ${roleRaw}`,
      });
      return {
        ok: false,
        status: 403,
        error: 'HR can only create Employee, Subcontractor, and Foreman credentials.',
      };
    }
  }

  const envAdmin = getEnvSuperAdmin();
  if (envAdmin && loginId === envAdmin.id) {
    return { ok: false, status: 409, error: 'That Login ID is reserved for the Super Admin.' };
  }

  if (readUserByLoginId(loginId)) {
    return { ok: false, status: 409, error: `Login ID "${loginId}" already exists.` };
  }

  const { salt, hash } = hashPassword(password);
  const nowIso = new Date().toISOString();
  const created: StoredUserAccount = {
    id: `usr_${crypto.randomBytes(6).toString('hex')}`,
    loginId,
    displayName,
    role: roleRaw,
    isSuperAdmin: false, // Strictly only ONE Super Admin
    active: true,
    contractorId: String(input.contractorId ?? '').trim().slice(0, 64) || undefined,
    employeeId: String(input.employeeId ?? '').trim().slice(0, 64) || undefined,
    assignedBuildings: sanitizeBuildings(input.assignedBuildings),
    delegatedBuildings: sanitizeBuildings(input.delegatedBuildings),
    passwordSalt: salt,
    passwordHash: hash,
    createdAt: nowIso,
    createdBy: actor.loginId,
    updatedAt: nowIso,
  };

  upsertUserRow(created);
  return { ok: true, user: toPublicUser(created) };
}

export function updateManagedUser(
  actor: PublicUserAccount,
  userId: string,
  input: {
    active?: unknown;
    role?: unknown;
    displayName?: unknown;
    contractorId?: unknown;
    employeeId?: unknown;
    assignedBuildings?: unknown;
    delegatedBuildings?: unknown;
    newPassword?: unknown;
  }
): { ok: true; user: PublicUserAccount } | { ok: false; status: number; error: string } {
  if (userId === 'env_super_admin') {
    return { ok: false, status: 403, error: 'Environment-managed Super Admin cannot be modified here.' };
  }
  const target = readUserById(userId);
  if (!target) {
    return { ok: false, status: 404, error: 'User account not found.' };
  }

  if (!actor.isSuperAdmin) {
    if (actor.role !== 'HR' || target.isSuperAdmin || !HR_MANAGEABLE_ROLES.has(target.role)) {
      return {
        ok: false,
        status: 403,
        error: 'HR can only modify Employee, Subcontractor, and Foreman accounts.',
      };
    }
    if (typeof input.role === 'string' && !HR_MANAGEABLE_ROLES.has(input.role as UserRole)) {
      return {
        ok: false,
        status: 403,
        error: 'HR cannot promote accounts outside Employee, Subcontractor, or Foreman.',
      };
    }
  }

  if (target.isSuperAdmin && input.active === false) {
    return { ok: false, status: 400, error: 'Cannot deactivate the single Super Admin account.' };
  }

  const next: StoredUserAccount = { ...target };
  if (typeof input.active === 'boolean' && !target.isSuperAdmin) {
    next.active = input.active;
  }
  if (typeof input.displayName === 'string' && input.displayName.trim()) {
    next.displayName = input.displayName.trim().slice(0, 80);
  }
  if (!target.isSuperAdmin && typeof input.role === 'string' && VALID_ROLES.has(input.role as UserRole)) {
    next.role = input.role as UserRole;
  }
  if (input.contractorId !== undefined) {
    next.contractorId = String(input.contractorId || '').trim().slice(0, 64) || undefined;
  }
  if (input.employeeId !== undefined) {
    next.employeeId = String(input.employeeId || '').trim().slice(0, 64) || undefined;
  }
  if (Array.isArray(input.assignedBuildings)) {
    next.assignedBuildings = sanitizeBuildings(input.assignedBuildings);
  }
  if (Array.isArray(input.delegatedBuildings)) {
    next.delegatedBuildings = sanitizeBuildings(input.delegatedBuildings);
  }
  if (typeof input.newPassword === 'string' && input.newPassword.length > 0) {
    if (input.newPassword.length < 8) {
      return { ok: false, status: 400, error: 'New password must be at least 8 characters.' };
    }
    const { salt, hash } = hashPassword(input.newPassword);
    next.passwordSalt = salt;
    next.passwordHash = hash;
  }

  next.updatedAt = new Date().toISOString();
  upsertUserRow(next);
  return { ok: true, user: toPublicUser(next) };
}

export function deleteManagedUser(
  actor: PublicUserAccount,
  userId: string
): { ok: true } | { ok: false; status: number; error: string } {
  const target = readUserById(userId);
  if (!target) return { ok: false, status: 404, error: 'User account not found.' };
  if (target.isSuperAdmin) {
    return { ok: false, status: 403, error: 'The single Super Admin account cannot be deleted.' };
  }
  if (!actor.isSuperAdmin && (actor.role !== 'HR' || !HR_MANAGEABLE_ROLES.has(target.role))) {
    return {
      ok: false,
      status: 403,
      error: 'HR can only remove Employee, Subcontractor, and Foreman accounts.',
    };
  }
  const db = getDb();
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  return { ok: true };
}

const VALID_BACKUP_ID_RE = /^[a-zA-Z0-9._-]{3,128}$/;
const VALID_SALT_HEX_RE = /^[0-9a-fA-F]{16,128}$/;
const VALID_HASH_HEX_RE = /^[0-9a-fA-F]{64,256}$/;

function safeIsoTimestamp(raw: unknown, fallback: string): string {
  const s = String(raw ?? '').trim().slice(0, 40);
  if (!s) return fallback;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback;
}

/**
 * Super Admin-only export of stored user accounts (with salted scrypt hashes,
 * never plaintext passwords) for persistent cloud backup across container restarts.
 */
export function exportUserAccountsForBackup(): StoredUserAccount[] {
  return readUsers().filter((u) => u.id !== 'env_super_admin' && !u.isSuperAdmin);
}

/**
 * Super Admin-only single account lookup for immediate cloud mirror after create/update.
 */
export function getStoredUserForBackup(userId: string): StoredUserAccount | null {
  if (!userId || userId === 'env_super_admin') return null;
  const found = readUserById(userId);
  if (!found || found.isSuperAdmin) return null;
  return found;
}

/**
 * Super Admin-only restore/reconcile from cloud backup into local SQLite.
 * Strictly validates every field, rejects privilege escalation (isSuperAdmin forced false),
 * never overwrites env_super_admin or newer local rows, and uses parameterized SQL.
 */
export function restoreUserAccountsFromBackup(rawRecords: unknown): {
  restoredCount: number;
  updatedCount: number;
  skippedCount: number;
  users: PublicUserAccount[];
} {
  if (!Array.isArray(rawRecords)) {
    return { restoredCount: 0, updatedCount: 0, skippedCount: 0, users: listAllUsers() };
  }

  const envAdmin = getEnvSuperAdmin();
  let restoredCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;

  for (const item of rawRecords.slice(0, 500)) {
    if (!item || typeof item !== 'object') {
      skippedCount++;
      continue;
    }
    const rec = item as Record<string, unknown>;
    const id = String(rec.id ?? '').trim();
    const loginId = normalizeLoginId(rec.loginId);
    const displayName = String(rec.displayName ?? '').trim().slice(0, 80);
    const roleRaw = String(rec.role ?? '') as UserRole;
    const passwordSalt = String(rec.passwordSalt ?? '').trim();
    const passwordHash = String(rec.passwordHash ?? '').trim();

    if (
      !VALID_BACKUP_ID_RE.test(id) ||
      id === 'env_super_admin' ||
      loginId.length < 3 ||
      !displayName ||
      !VALID_ROLES.has(roleRaw) ||
      roleRaw === 'System Administrator' ||
      !VALID_SALT_HEX_RE.test(passwordSalt) ||
      !VALID_HASH_HEX_RE.test(passwordHash)
    ) {
      skippedCount++;
      continue;
    }
    if (envAdmin && loginId === envAdmin.id) {
      skippedCount++;
      continue;
    }

    const nowIso = new Date().toISOString();
    const createdAt = safeIsoTimestamp(rec.createdAt, nowIso);
    const updatedAt = safeIsoTimestamp(rec.updatedAt, createdAt);
    const existingByLogin = readUserByLoginId(loginId);
    const existingById = readUserById(id);

    if (existingByLogin?.isSuperAdmin || existingById?.isSuperAdmin) {
      skippedCount++;
      continue;
    }

    const targetExisting = existingByLogin || existingById;
    if (targetExisting) {
      const existingMs = Date.parse(targetExisting.updatedAt || targetExisting.createdAt) || 0;
      const incomingMs = Date.parse(updatedAt) || 0;
      if (incomingMs <= existingMs) {
        skippedCount++;
        continue;
      }
      // Keep stable primary key when login matches
      if (existingByLogin && existingById && existingByLogin.id !== existingById.id) {
        skippedCount++;
        continue;
      }
    }

    const account: StoredUserAccount = {
      id: targetExisting ? targetExisting.id : id,
      loginId,
      displayName,
      role: roleRaw,
      isSuperAdmin: false,
      active: typeof rec.active === 'boolean' ? rec.active : true,
      contractorId: String(rec.contractorId ?? '').trim().slice(0, 64) || undefined,
      employeeId: String(rec.employeeId ?? '').trim().slice(0, 64) || undefined,
      assignedBuildings: sanitizeBuildings(rec.assignedBuildings),
      delegatedBuildings: sanitizeBuildings(rec.delegatedBuildings),
      passwordSalt: passwordSalt.toLowerCase(),
      passwordHash: passwordHash.toLowerCase(),
      createdAt: targetExisting ? targetExisting.createdAt : createdAt,
      createdBy: String(rec.createdBy ?? 'Cloud Restore').trim().slice(0, 80) || 'Cloud Restore',
      updatedAt,
    };

    upsertUserRow(account);
    if (targetExisting) {
      updatedCount++;
    } else {
      restoredCount++;
    }
  }

  return { restoredCount, updatedCount, skippedCount, users: listAllUsers() };
}

