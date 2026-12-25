import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { ALLOWED_BUILDINGS, normalizeBuildingCode } from './src/constants/buildings.ts';
import {
  authenticateUser,
  createManagedUser,
  deleteManagedUser,
  exportUserAccountsForBackup,
  getAuthStatus,
  getStoredUserForBackup,
  listUsersForActor,
  requireAdminOrHr,
  requireAuth,
  requireSuperAdmin,
  restoreUserAccountsFromBackup,
  setupInitialSuperAdmin,
  updateManagedUser,
  type AuthenticatedRequest,
} from './server/auth.ts';
import { getSyncLedgerCounts, processSyncBatch } from './server/syncStore.ts';
import {
  deleteDrawingById,
  deletePhotoById,
  deleteRabBillById,
  deleteReportById,
  deleteSnagById,
  ensureContractorForSubcontractorUser,
  getDatabaseSecuritySummary,
  getDb,
  getDlrById,
  getDlrPhotoByKey,
  getLabourerContractorIds,
  getRabBillById,
  getRoleTabMatrix,
  getScopedWorkspaceBootstrap,
  getShiftDefinitions,
  insertAuditLog,
  listDlrByContractorBuilding,
  listDlrPhotosBySubmission,
  listWorkEntriesForActor,
  recordSecurityEvent,
  saveDlrPhoto,
  saveGeofenceConfig,
  saveRoleTabMatrix,
  toggleLabourerActive,
  updateDlrWorkDetails,
  upsertContractor,
  upsertDesignation,
  upsertDlrSubmission,
  upsertDrawing,
  upsertEarlyExit,
  upsertEmployee,
  upsertEmployeeEvent,
  upsertEngineer,
  upsertLabourer,
  upsertNmrRate,
  upsertPhotoMeta,
  upsertRabBill,
  upsertReport,
  upsertSnag,
} from './server/db.ts';
import {
  MAX_SHIFT_HOURS,
  PHOTO_TIME_TOLERANCE_MINUTES,
  checkMaxShiftDuration,
  checkTimeAgainstPhoto,
  findPairedCheckInSubmission,
  findPairedCheckOutSubmission,
  getSubmissionPhotoHhMm,
  resolveDlrPhotoPhase,
} from './src/utils/shiftPhotoTime.ts';
import {
  MAX_DLR_GROUP_PHOTOS,
  isMaskedAadhaar,
  isTabAllowedWithMatrix,
  isValidAadhaarDigits,
} from './src/utils/attendance.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function normalizeReportDate(rawDate: unknown, fallbackDate: string): string {
  const s = String(rawDate ?? '').trim();
  if (!s) return fallbackDate;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const ymdSlash = s.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/);
  if (ymdSlash) {
    const [, y, m, d] = ymdSlash;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // Common site sheet format: DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY or DD/MM/YY
  const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return fallbackDate;
}

function cleanSubcontractorName(raw: unknown): string {
  return String(raw ?? '')
    .replace(
      /^(name of (the )?prw|prw\s*name|prw|sub[\s-]?contractor|contractor|m\/s\.?|agency)\s*[:\-–.]?\s*/i,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced) return fenced[1].trim();
  return trimmed;
}

function toSafePositiveNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function toSafeConfidence(val: unknown): 'high' | 'medium' | 'low' {
  const s = String(val ?? '').toLowerCase().trim();
  if (s === 'low' || s === 'medium' || s === 'high') return s;
  return 'high';
}

function normalizeTimeField(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const m = s.match(/(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/i);
  if (!m) return s.slice(0, 16);
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? '0');
  const meridiem = (m[3] || '').toLowerCase().replace(/\./g, '');
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute < 0 || minute > 59) {
    return s.slice(0, 16);
  }
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  if (hour < 0 || hour > 23) return s.slice(0, 16);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

async function runInteractionWithRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const retryable = /429|503|502|500|timeout|overloaded|unavailable/i.test(msg);
      if (!retryable || attempt === maxRetries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function startServer() {
  // Ensure SQLite schema is initialized cleanly at startup
  getDb();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Iframe-safe strict HTTP security headers (do not emit X-Frame-Options)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (IS_PROD) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  // General API rate limiter (protects against automated abuse & scraping)
  const apiBuckets = new Map<string, { count: number; resetAt: number }>();
  app.use('/api', (req, res, next) => {
    if (req.path === '/health') return next();
    const ip = req.ip || 'local';
    const now = Date.now();
    const bucket = apiBuckets.get(ip);
    if (!bucket || bucket.resetAt <= now) {
      apiBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > 240) {
      recordSecurityEvent({
        eventType: 'API_RATE_LIMITED',
        severity: 'warning',
        ip,
        detail: `Exceeded 240 req/min on ${req.path}`,
      });
      return res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
    }
    next();
  });

  // Default strict JSON payload limit (large OCR/drawing routes override locally)
  const largeJsonParser = express.json({ limit: '80mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/ocr/extract' || req.path === '/api/drawings/analyze') {
      return next();
    }
    return express.json({ limit: '2mb' })(req, res, next);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Cached reverse-geocoding proxy (Nominatim) for Village, Post, District, State photo watermarks
  const geocodeCache = new Map<
    string,
    { village: string; postOffice: string; district: string; state: string; postcode: string; formatted: string }
  >();
  app.get('/api/geocode', requireAuth, async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
    }
    const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = geocodeCache.get(cacheKey);
    if (cached) {
      return res.json({ location: cached });
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
        lat.toFixed(6)
      )}&lon=${encodeURIComponent(lng.toFixed(6))}&zoom=16&addressdetails=1`;
      const upstream = await fetch(url, {
        headers: { 'User-Agent': 'EKK-Site-Ops/1.0 (attendance-watermark)' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!upstream.ok) {
        return res.json({ location: null });
      }
      const data = (await upstream.json()) as {
        address?: Record<string, string>;
        display_name?: string;
      };
      const addr = data.address ?? {};
      const village =
        addr.village || addr.hamlet || addr.suburb || addr.neighbourhood || addr.town || addr.city || '';
      const postOffice = addr.post_office || addr.suburb || addr.neighbourhood || village || '';
      const district = addr.state_district || addr.county || addr.district || addr.city || '';
      const state = addr.state || '';
      const postcode = addr.postcode || '';
      const parts = [
        village || '',
        postOffice && postOffice !== village ? `Post: ${postOffice}` : '',
        district ? `Dist: ${district}` : '',
        state || '',
        postcode || '',
      ].filter(Boolean);
      const location = {
        village,
        postOffice,
        district,
        state,
        postcode,
        formatted: parts.join(', ') || data.display_name || '',
      };
      if (geocodeCache.size > 500) geocodeCache.clear();
      geocodeCache.set(cacheKey, location);
      return res.json({ location });
    } catch {
      return res.json({ location: null });
    }
  });

  // Authentication & Single Super Admin Management Routes
  app.get('/api/auth/status', (_req, res) => {
    res.json(getAuthStatus());
  });

  app.post('/api/auth/setup', (req, res) => {
    const result = setupInitialSuperAdmin(req.body ?? {}, req.ip);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.status(201).json({ token: result.token, user: result.user });
  });

  app.post('/api/auth/login', (req, res) => {
    const result = authenticateUser(req.body ?? {}, req.ip);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({ token: result.token, user: result.user });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.authUser });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/auth/permissions', requireAuth, (_req, res) => {
    return res.json({ rolePermissions: getRoleTabMatrix() });
  });

  app.put('/api/admin/permissions', requireSuperAdmin, (req, res) => {
    const raw = (req.body as { rolePermissions?: unknown })?.rolePermissions ?? req.body;
    return res.json({ rolePermissions: saveRoleTabMatrix(raw) });
  });

  // Super Admin (all roles) & HR (strictly Employee, Subcontractor, Foreman) user account management
  app.get('/api/admin/users', requireAdminOrHr, (req: AuthenticatedRequest, res) => {
    res.json({ users: listUsersForActor(req.authUser!) });
  });

  app.post('/api/admin/users', requireAdminOrHr, (req: AuthenticatedRequest, res) => {
    const result = createManagedUser(req.authUser!, req.body ?? {});
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    if (result.user.role === 'Subcontractor') {
      const contractor = ensureContractorForSubcontractorUser(result.user);
      return res.status(201).json({
        user: { ...result.user, contractorId: contractor.id },
        contractor,
      });
    }
    return res.status(201).json({ user: result.user });
  });

  // Super Admin-only encrypted/hashed user account backup & cloud restore routes
  // (Password hashes are NEVER returned on standard /api/admin/users routes.)
  app.get('/api/admin/users/backup', requireSuperAdmin, (_req, res) => {
    return res.json({ users: exportUserAccountsForBackup() });
  });

  app.post('/api/admin/users/restore', requireSuperAdmin, (req: AuthenticatedRequest, res) => {
    const incoming = (req.body as { users?: unknown })?.users;
    if (!Array.isArray(incoming)) {
      return res.status(400).json({ error: 'Expected users array in restore request.' });
    }
    const result = restoreUserAccountsFromBackup(incoming);
    if (result.restoredCount > 0 || result.updatedCount > 0) {
      recordSecurityEvent({
        eventType: 'USERS_RESTORED_FROM_CLOUD',
        severity: 'info',
        actorId: req.authUser?.loginId,
        ip: req.ip,
        detail: `Restored ${result.restoredCount} new, updated ${result.updatedCount}, skipped ${result.skippedCount} managed user account(s) from cloud backup.`,
      });
    }
    return res.json(result);
  });

  app.get('/api/admin/users/:id/backup', requireSuperAdmin, (req, res) => {
    const stored = getStoredUserForBackup(String(req.params.id));
    if (!stored) {
      return res.status(404).json({ error: 'Backup record not found for user.' });
    }
    return res.json({ user: stored });
  });

  app.patch('/api/admin/users/:id', requireAdminOrHr, (req: AuthenticatedRequest, res) => {
    const result = updateManagedUser(req.authUser!, String(req.params.id), req.body ?? {});
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({ user: result.user });
  });

  app.delete('/api/admin/users/:id', requireAdminOrHr, (req: AuthenticatedRequest, res) => {
    const result = deleteManagedUser(req.authUser!, String(req.params.id));
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({ ok: true });
  });

  // Authenticated Offline Queue Sync endpoints (idempotent + server-side grid overlap check)
  app.get('/api/sync/status', requireAuth, (_req, res) => {
    res.json({ ok: true, ...getSyncLedgerCounts() });
  });

  app.post('/api/sync/batch', requireAuth, (req: AuthenticatedRequest, res) => {
    const items = (req.body as { items?: unknown })?.items;
    if (!Array.isArray(items)) {
      return res.status(400).json({ error: 'Expected items array in sync batch.' });
    }
    const result = processSyncBatch(req.authUser!, items);
    return res.json(result);
  });

  // Authenticated & Role-Scoped SQLite Database API (zero cross-role data leakage)
  const isAdminOrHr = (u: AuthenticatedRequest['authUser']) =>
    Boolean(u && (u.isSuperAdmin || u.role === 'System Administrator' || u.role === 'HR'));

  const denyRole = (req: AuthenticatedRequest, res: express.Response, reason: string) => {
    recordSecurityEvent({
      eventType: 'FORBIDDEN_DB_ACTION',
      severity: 'warning',
      actorId: req.authUser?.loginId,
      ip: req.ip,
      detail: `${req.method} ${req.path}: ${reason}`,
    });
    return res.status(403).json({ error: reason });
  };

  app.get('/api/db/bootstrap', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const data = getScopedWorkspaceBootstrap(req.authUser!);
      return res.json(data);
    } catch (err) {
      console.error('Database bootstrap failed:', err);
      return res.status(500).json({ error: 'Unable to load workspace records from database.' });
    }
  });

  app.get('/api/db/security-status', requireSuperAdmin, (_req, res) => {
    return res.json(getDatabaseSecuritySummary());
  });

  app.post('/api/db/restore-cloud', requireSuperAdmin, (req: AuthenticatedRequest, res) => {
    const rawRecords = (req.body as { records?: unknown })?.records;
    if (!Array.isArray(rawRecords)) {
      return res.status(400).json({ error: 'Expected records array in cloud restore request.' });
    }

    const order: Record<string, number> = {
      geofence: 1,
      designation: 2,
      contractor: 3,
      engineer: 4,
      labour: 5,
      nmrRate: 6,
      dlr: 7,
      earlyExit: 8,
      rabBill: 9,
    };

    const normalized = rawRecords
      .slice(0, 600)
      .filter(
        (r): r is { recordType: string; payload: Record<string, unknown> } =>
          Boolean(
            r &&
              typeof r === 'object' &&
              typeof (r as { recordType?: unknown }).recordType === 'string' &&
              (r as { payload?: unknown }).payload &&
              typeof (r as { payload?: unknown }).payload === 'object'
          )
      )
      .sort((a, b) => (order[a.recordType] ?? 99) - (order[b.recordType] ?? 99));

    let restoredCount = 0;
    let skippedCount = rawRecords.length - normalized.length;

    for (const item of normalized) {
      try {
        const p = item.payload;
        switch (item.recordType) {
          case 'geofence':
            saveGeofenceConfig(p);
            restoredCount++;
            break;
          case 'designation':
            if (p.name) {
              upsertDesignation(p);
              restoredCount++;
            } else {
              skippedCount++;
            }
            break;
          case 'contractor':
            if (p.name) {
              upsertContractor(p);
              restoredCount++;
            } else {
              skippedCount++;
            }
            break;
          case 'engineer':
            if (p.id || p.name) {
              upsertEngineer(p);
              restoredCount++;
            } else {
              skippedCount++;
            }
            break;
          case 'labour':
            if (p.name && p.labourCode && p.contractorId) {
              upsertLabourer(p);
              restoredCount++;
            } else {
              skippedCount++;
            }
            break;
          case 'nmrRate':
            upsertNmrRate(p);
            restoredCount++;
            break;
          case 'dlr':
            if (upsertDlrSubmission(p)) restoredCount++;
            else skippedCount++;
            break;
          case 'earlyExit':
            if (upsertEarlyExit(p)) restoredCount++;
            else skippedCount++;
            break;
          case 'rabBill':
            if (upsertRabBill(p)) restoredCount++;
            else skippedCount++;
            break;
          default:
            skippedCount++;
        }
      } catch {
        skippedCount++;
      }
    }

    if (restoredCount > 0) {
      recordSecurityEvent({
        eventType: 'CLOUD_DATA_RESTORED',
        severity: 'info',
        actorId: req.authUser?.loginId,
        ip: req.ip,
        detail: `Restored ${restoredCount} site record(s) from Firestore cloud storage (${skippedCount} skipped).`,
      });
    }

    return res.json({ restoredCount, skippedCount });
  });

  app.post('/api/db/audit', requireAuth, (req: AuthenticatedRequest, res) => {
    const b = req.body ?? {};
    const actor = req.authUser!;
    insertAuditLog({
      id: String(b.id || `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
      action: String(b.action || 'Action'),
      entityType: String(b.entityType || 'Policy') as Parameters<typeof insertAuditLog>[0]['entityType'],
      entityId: String(b.entityId || ''),
      // Always stamp authoritative actor identity from verified session token
      actorName: actor.displayName,
      actorRole: actor.role,
      reason: String(b.reason || ''),
      beforeSummary: b.beforeSummary ? String(b.beforeSummary) : undefined,
      afterSummary: b.afterSummary ? String(b.afterSummary) : undefined,
      timestamp: new Date().toISOString(),
    });
    return res.status(201).json({ ok: true });
  });

  app.put('/api/db/geofence', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (!actor.isSuperAdmin && actor.role !== 'System Administrator') {
      return denyRole(req, res, 'Only the Super Admin can configure site geofence boundaries and GPS coordinates.');
    }
    return res.json({ geofence: saveGeofenceConfig(req.body ?? {}) });
  });

  app.post('/api/db/contractors', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!isAdminOrHr(req.authUser)) {
      return denyRole(req, res, 'Only HR or System Administrator can manage contractors.');
    }
    const b = req.body ?? {};
    if (!b.name) return res.status(400).json({ error: 'Contractor name is required.' });
    const loginId = typeof b.loginId === 'string' ? b.loginId.trim() : '';
    const tempPassword = typeof b.tempPassword === 'string' ? b.tempPassword : '';
    if ((loginId && !tempPassword) || (!loginId && tempPassword)) {
      return res.status(400).json({ error: 'Provide both Login ID and temporary password to create a linked subcontractor login.' });
    }
    const contractor = upsertContractor(b);
    let createdUser: ReturnType<typeof createManagedUser> | null = null;
    if (loginId && tempPassword) {
      createdUser = createManagedUser(req.authUser!, {
        loginId,
        password: tempPassword,
        displayName: contractor.name,
        role: 'Subcontractor',
        contractorId: contractor.id,
        assignedBuildings: [],
      });
      if (!createdUser.ok) {
        return res.status(createdUser.status).json({ error: createdUser.error, contractor });
      }
      contractor.linkedLoginId = createdUser.user.loginId;
    }
    return res.status(201).json({
      contractor,
      createdUser: createdUser && createdUser.ok ? createdUser.user : undefined,
    });
  });

  app.post('/api/db/designations', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!isAdminOrHr(req.authUser)) {
      return denyRole(req, res, 'Only HR or System Administrator can add trade designations.');
    }
    if (!req.body?.name) return res.status(400).json({ error: 'Trade name is required.' });
    return res.status(201).json({ designation: upsertDesignation(req.body) });
  });

  app.post('/api/db/employees', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!isAdminOrHr(req.authUser)) {
      return denyRole(req, res, 'Only HR or System Administrator can manage employee records.');
    }
    if (!req.body?.name || !req.body?.employeeCode) {
      return res.status(400).json({ error: 'Employee code and name are required.' });
    }
    return res.status(201).json({ employee: upsertEmployee(req.body) });
  });

  app.post('/api/db/employee-events', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'Subcontractor') {
      return denyRole(req, res, 'Subcontractors cannot access employee GPS attendance.');
    }
    const payload = { ...(req.body ?? {}) };
    if (actor.role === 'Employee' && actor.employeeId && payload.employeeId !== actor.employeeId) {
      return denyRole(req, res, 'Employees can only record their own attendance.');
    }
    if (payload.checkInTime && payload.checkOutTime) {
      const startMs = new Date(String(payload.checkInTime)).getTime();
      const endMs = new Date(String(payload.checkOutTime)).getTime();
      if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
        if (endMs < startMs) {
          return res.status(400).json({ error: 'Employee Out-Time cannot be earlier than In-Time.' });
        }
        const elapsedHours = Math.round(((endMs - startMs) / 3600000) * 100) / 100;
        if (elapsedHours > MAX_SHIFT_HOURS) {
          return res.status(400).json({
            error: `Employee In-Time to Out-Time cannot exceed ${MAX_SHIFT_HOURS} hours (currently ${elapsedHours}h).`,
          });
        }
        payload.workingHours = elapsedHours;
      }
    }
    return res.status(201).json({ event: upsertEmployeeEvent(payload) });
  });

  app.post('/api/db/labourers', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (!isAdminOrHr(actor)) {
      return denyRole(req, res, 'Only HR or System Administrator can register labourers.');
    }
    const body = { ...(req.body ?? {}) };
    if (!body.name || !body.labourCode || !body.contractorId) {
      return res.status(400).json({ error: 'Labour code, name, and contractor are required.' });
    }
    const rawAadhaar = typeof body.aadharNumber === 'string' ? body.aadharNumber.trim() : '';
    if (rawAadhaar && !isMaskedAadhaar(rawAadhaar) && !isValidAadhaarDigits(rawAadhaar)) {
      return res.status(400).json({ error: 'Aadhaar card number must be a valid 12-digit number.' });
    }
    return res.status(201).json({ labourer: upsertLabourer(body) });
  });

  app.patch('/api/db/labourers/:id/toggle', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (!isAdminOrHr(actor)) {
      return denyRole(req, res, 'Only HR or System Administrator can change labourer status.');
    }
    const updated = toggleLabourerActive(String(req.params.id));
    if (!updated) return res.status(404).json({ error: 'Labourer not found.' });
    return res.json({ labourer: updated });
  });

  app.post('/api/db/engineers', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!isAdminOrHr(req.authUser)) {
      return denyRole(req, res, 'Only HR or System Administrator can manage engineer delegations.');
    }
    return res.json({ engineer: upsertEngineer(req.body ?? {}) });
  });

  app.post('/api/db/dlr', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (
      actor.role === 'Employee' ||
      actor.role === 'Planning' ||
      actor.role === 'Management' ||
      actor.role === 'QS' ||
      actor.role === 'Billing Engineer'
    ) {
      return denyRole(req, res, 'Your role has read-only access to DLR submissions.');
    }
    const body = { ...(req.body ?? {}) };
    if (Array.isArray(body.photoKeys) && body.photoKeys.length > MAX_DLR_GROUP_PHOTOS) {
      return res.status(400).json({ error: `Maximum ${MAX_DLR_GROUP_PHOTOS} group photos allowed per DLR submission (max 10 workers per photo).` });
    }
    if (actor.role === 'Subcontractor') {
      if (!actor.contractorId) return denyRole(req, res, 'Account not linked to a contractor.');
      if (body.id) {
        const existingDlr = getDlrById(String(body.id));
        if (existingDlr && existingDlr.contractorId !== actor.contractorId) {
          return denyRole(req, res, 'Subcontractors cannot modify another contractor’s DLR submission.');
        }
      }
      if (Array.isArray(body.labourIds) && body.labourIds.length > 0) {
        const requestedIds = body.labourIds.map((x: unknown) => String(x || '').trim()).filter(Boolean);
        const ownerMap = getLabourerContractorIds(requestedIds);
        const unauthorized = requestedIds.some(
          (id: string) => ownerMap.get(id) !== actor.contractorId
        );
        if (unauthorized) {
          return denyRole(
            req,
            res,
            'Subcontractors can only submit attendance for their own assigned labourers.'
          );
        }
      }
      body.contractorId = actor.contractorId;
      if (body.geofenceStatus === 'Outside') {
        return denyRole(
          req,
          res,
          'Subcontractor GPS is outside the Super Admin site geofence range. Move inside the site boundary to submit DLR attendance.'
        );
      }
    }
    if ((actor.role === 'Site Engineer' || actor.role === 'Foreman') && body.id) {
      const existing = getDlrById(String(body.id));
      const allowed = new Set([...actor.assignedBuildings, ...actor.delegatedBuildings]);
      if (existing && allowed.size > 0 && !allowed.has(existing.building)) {
        return denyRole(req, res, 'Engineers and Foremen cannot modify DLRs outside assigned buildings.');
      }
    }
    if (body.status === 'Verified') {
      const shifts = getShiftDefinitions();
      const targetContractorId = String(body.contractorId ?? '').trim();
      const targetBuilding = normalizeBuildingCode(String(body.building ?? ''));
      const targetSession = body.session === 'Evening' ? 'Evening' : 'Morning';
      const targetShiftId = String(body.shiftId ?? 'shift_day_gen').trim();
      const targetDate = String(body.attendanceDate ?? new Date().toISOString().slice(0, 10)).slice(0, 10);
      const targetId = String(body.id ?? '');
      const peerSubs =
        targetContractorId && targetBuilding
          ? listDlrByContractorBuilding(targetContractorId, targetBuilding)
          : [];
      const tempTarget = {
        id: targetId,
        attendanceDate: targetDate,
        contractorId: targetContractorId,
        building: (targetBuilding || 'A01') as typeof ALLOWED_BUILDINGS[number],
        shiftId: targetShiftId,
        session: targetSession as 'Morning' | 'Evening',
        attendancePhase: body.attendancePhase,
      };
      const phase = resolveDlrPhotoPhase(tempTarget, shifts);
      const checkInSub =
        phase === 'Check-In'
          ? (body as any)
          : findPairedCheckInSubmission(peerSubs, tempTarget, shifts);
      const checkOutSub =
        phase === 'Check-Out'
          ? (body as any)
          : findPairedCheckOutSubmission(peerSubs, tempTarget, shifts);
      const checkInPhotoHhMm = getSubmissionPhotoHhMm(checkInSub);
      const checkOutPhotoHhMm = getSubmissionPhotoHhMm(checkOutSub);

      const rawMarks = (body.marks && typeof body.marks === 'object' ? body.marks : {}) as Record<
        string,
        { verificationStatus?: string; inTime?: string; outTime?: string }
      >;
      for (const lid of Object.keys(rawMarks)) {
        const m = rawMarks[lid];
        if (!m || m.verificationStatus !== 'Present') continue;
        if (checkInPhotoHhMm) {
          const inCheck = checkTimeAgainstPhoto(
            m.inTime,
            checkInPhotoHhMm,
            'In-Time',
            PHOTO_TIME_TOLERANCE_MINUTES
          );
          if (!inCheck.valid) {
            return res.status(400).json({ error: inCheck.message });
          }
        }
        if (checkOutPhotoHhMm) {
          const outCheck = checkTimeAgainstPhoto(
            m.outTime,
            checkOutPhotoHhMm,
            'Out-Time',
            PHOTO_TIME_TOLERANCE_MINUTES
          );
          if (!outCheck.valid) {
            return res.status(400).json({ error: outCheck.message });
          }
        }
        const durCheck = checkMaxShiftDuration(m.inTime, m.outTime, MAX_SHIFT_HOURS);
        if (!durCheck.valid) {
          return res.status(400).json({ error: durCheck.message });
        }
      }
    }
    const saved = upsertDlrSubmission(body);
    if (!saved) {
      return res.status(400).json({ error: 'Invalid DLR payload or building outside A01–C09.' });
    }
    return res.status(201).json({ submission: saved });
  });

  // Dedicated engineer/foreman/admin work log update (links to dlr_submissions work column & dlr_work_entries)
  app.patch('/api/db/dlr/:dlrId/work', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (
      !isAdminOrHr(actor) &&
      actor.role !== 'Site Engineer' &&
      actor.role !== 'Foreman'
    ) {
      return denyRole(
        req,
        res,
        'Only Site Engineers, Foremen, HR, or System Administrator can log or update labour work details.'
      );
    }
    const dlrId = String(req.params.dlrId);
    const existing = getDlrById(dlrId);
    if (!existing) {
      return res.status(404).json({ error: 'DLR submission not found.' });
    }
    if (actor.role === 'Site Engineer' || actor.role === 'Foreman') {
      const allowed = new Set([...actor.assignedBuildings, ...actor.delegatedBuildings]);
      if (allowed.size > 0 && !allowed.has(existing.building)) {
        return denyRole(req, res, 'Cannot update work details outside your assigned buildings.');
      }
    }
    const result = updateDlrWorkDetails(dlrId, req.body ?? {}, actor.displayName);
    if (!result) return res.status(400).json({ error: 'Failed to update work details.' });
    return res.json(result);
  });

  app.get('/api/db/work-entries', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const dateParam = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : undefined;
    const entries = listWorkEntriesForActor(actor, dateParam);
    return res.json({ workEntries: entries });
  });

  // Shared watermarked DLR group photos (In-Time & Out-Time) stored in database
  app.post('/api/db/dlr-photos', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (
      actor.role === 'Employee' ||
      actor.role === 'Planning' ||
      actor.role === 'Management' ||
      actor.role === 'QS' ||
      actor.role === 'Billing Engineer'
    ) {
      return denyRole(req, res, 'Your role cannot upload DLR group photos.');
    }
    const b = { ...(req.body ?? {}) };
    if (actor.role === 'Subcontractor') {
      if (!actor.contractorId) return denyRole(req, res, 'Account not linked to a contractor.');
      b.contractorId = actor.contractorId;
    }
    const result = saveDlrPhoto({
      photoKey: b.photoKey,
      dlrId: b.dlrId,
      building: b.building,
      contractorId: b.contractorId,
      session: b.session,
      dataUrl: b.dataUrl,
      capturedAt: b.capturedAt,
      lat: b.lat,
      lng: b.lng,
      geofenceStatus: b.geofenceStatus,
      uploadedBy: actor.displayName,
    });
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(201).json({ photo: result.photo });
  });

  app.get('/api/db/dlr/:dlrId/photos', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'Employee') {
      return denyRole(req, res, 'Employees cannot view contractor DLR group photos.');
    }
    const dlrId = String(req.params.dlrId);
    const sub = getDlrById(dlrId);
    if (sub) {
      if (actor.role === 'Subcontractor' && sub.contractorId !== actor.contractorId) {
        return denyRole(req, res, 'Subcontractors can only view their own group photos.');
      }
      if (actor.role === 'Site Engineer' || actor.role === 'Foreman') {
        const allowed = new Set([...actor.assignedBuildings, ...actor.delegatedBuildings]);
        if (allowed.size > 0 && !allowed.has(sub.building)) {
          return denyRole(req, res, 'Cannot view group photos outside your assigned buildings.');
        }
      }
    }
    const photos = listDlrPhotosBySubmission(dlrId).filter(
      (p) => actor.role !== 'Subcontractor' || p.contractorId === actor.contractorId
    );
    return res.json({ photos });
  });

  app.get('/api/db/dlr-photos/:photoKey', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'Employee') {
      return denyRole(req, res, 'Employees cannot view contractor DLR group photos.');
    }
    const photo = getDlrPhotoByKey(String(req.params.photoKey));
    if (!photo) return res.status(404).json({ error: 'Photo not found.' });
    if (actor.role === 'Subcontractor' && photo.contractorId !== actor.contractorId) {
      return denyRole(req, res, 'Subcontractors can only view their own group photos.');
    }
    if (actor.role === 'Site Engineer' || actor.role === 'Foreman') {
      const allowed = new Set([...actor.assignedBuildings, ...actor.delegatedBuildings]);
      if (allowed.size > 0 && !allowed.has(photo.building)) {
        return denyRole(req, res, 'Cannot view group photos outside your assigned buildings.');
      }
    }
    return res.json({ photo });
  });

  app.post('/api/db/early-exits', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (!isAdminOrHr(actor) && actor.role !== 'Site Engineer' && actor.role !== 'Foreman') {
      return denyRole(req, res, 'Only Site Engineer, Foreman, HR, or System Administrator can record early exits.');
    }
    const saved = upsertEarlyExit(req.body ?? {});
    if (!saved) return res.status(400).json({ error: 'Invalid early exit payload.' });
    return res.status(201).json({ earlyExit: saved });
  });

  app.post('/api/db/nmr-rates', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (!isAdminOrHr(actor) && actor.role !== 'QS') {
      return denyRole(req, res, 'Only QS, HR, or System Administrator can manage NMR rates.');
    }
    return res.status(201).json({ rate: upsertNmrRate(req.body ?? {}) });
  });

  app.post('/api/db/reports', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'Employee') return denyRole(req, res, 'Employees cannot save DPR/DLR reports.');
    const entries = Array.isArray(req.body?.entries) ? req.body.entries : req.body?.entry ? [req.body.entry] : [];
    const saved = [];
    for (const entry of entries.slice(0, 200)) {
      const s = upsertReport(actor.id, entry);
      if (s) saved.push(s);
    }
    return res.status(201).json({ reports: saved });
  });

  app.delete('/api/db/reports/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (!isAdminOrHr(actor) && actor.role !== 'Site Engineer' && actor.role !== 'Project Manager') {
      return denyRole(req, res, 'Not permitted to delete report entries.');
    }
    deleteReportById(String(req.params.id));
    return res.json({ ok: true });
  });

  app.post('/api/db/drawings', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const matrix = getRoleTabMatrix();
    if (!isTabAllowedWithMatrix('drawings', actor, matrix)) {
      return denyRole(req, res, 'Your role is not authorized to view or upload engineering drawings.');
    }
    const saved = upsertDrawing(actor.id, req.body ?? {});
    if (!saved) return res.status(400).json({ error: 'Invalid drawing metadata.' });
    return res.status(201).json({ drawing: saved });
  });

  app.delete('/api/db/drawings/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (!actor.isSuperAdmin && actor.role !== 'System Administrator' && actor.role !== 'Site Engineer' && actor.role !== 'Project Manager') {
      return denyRole(req, res, 'Not permitted to delete drawings.');
    }
    deleteDrawingById(String(req.params.id));
    return res.json({ ok: true });
  });

  app.post('/api/db/photos', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const matrix = getRoleTabMatrix();
    if (!isTabAllowedWithMatrix('photos', actor, matrix)) {
      return denyRole(req, res, 'Your role is not authorized to manage progress photos.');
    }
    const saved = upsertPhotoMeta(actor.id, req.body ?? {});
    if (!saved) return res.status(400).json({ error: 'Invalid photo metadata.' });
    return res.status(201).json({ photo: saved });
  });

  app.delete('/api/db/photos/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (!actor.isSuperAdmin && actor.role !== 'System Administrator' && actor.role !== 'Site Engineer' && actor.role !== 'Project Manager') {
      return denyRole(req, res, 'Not permitted to delete photo records.');
    }
    deletePhotoById(String(req.params.id));
    return res.json({ ok: true });
  });

  app.post('/api/db/snags', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'Employee') return denyRole(req, res, 'Not permitted to update snag list.');
    const saved = upsertSnag(actor.id, req.body ?? {});
    if (!saved) return res.status(400).json({ error: 'Invalid snag payload.' });
    return res.status(201).json({ snag: saved });
  });

  app.delete('/api/db/snags/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (!actor.isSuperAdmin && actor.role !== 'System Administrator' && actor.role !== 'Site Engineer' && actor.role !== 'Project Manager') {
      return denyRole(req, res, 'Not permitted to delete snag items.');
    }
    deleteSnagById(String(req.params.id));
    return res.json({ ok: true });
  });

  app.post('/api/db/rab', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'Employee' || actor.role === 'Planning' || actor.role === 'Management') {
      return denyRole(req, res, 'Your role has read-only access to Subcontractors Bills.');
    }
    const body = { ...(req.body ?? {}) };
    if (actor.role === 'Subcontractor') {
      if (!actor.contractorId) return denyRole(req, res, 'Account not linked to a contractor.');
      if (body.id) {
        const existingBill = getRabBillById(String(body.id));
        if (existingBill && existingBill.contractorId !== actor.contractorId) {
          return denyRole(req, res, 'Subcontractors can only view and update their own bills.');
        }
      }
      body.contractorId = actor.contractorId;
    }
    const isAdmin = actor.isSuperAdmin || actor.role === 'System Administrator';
    const canPackSign =
      isAdmin || actor.role === 'Site Engineer' || actor.role === 'Foreman' || actor.role === 'Project Manager';
    const canCertify =
      isAdmin || actor.role === 'Billing Engineer' || actor.role === 'QS' || actor.role === 'Project Manager';

    if (body.status === 'Engineer Signed' && !canPackSign) {
      return denyRole(req, res, 'Only Site Engineer, Foreman, Project Manager, or Super Admin can seal & digitally sign a Subcontractor Bill.');
    }
    if (body.status === 'Certified' && !canCertify) {
      return denyRole(req, res, 'Only Billing Engineer, QS, Project Manager, or Super Admin can certify a Subcontractor Bill.');
    }

    const saved = upsertRabBill(body);
    if (!saved) return res.status(400).json({ error: 'Invalid Subcontractor Bill payload.' });
    return res.status(201).json({ bill: saved });
  });

  app.delete('/api/db/rab/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    if (!isAdminOrHr(actor) && actor.role !== 'QS' && actor.role !== 'Billing Engineer') {
      return denyRole(req, res, 'Only Billing Engineer, QS, HR, or System Administrator can delete Subcontractor Bills.');
    }
    deleteRabBillById(String(req.params.id));
    return res.json({ ok: true });
  });

  // Enhanced DPR/DLR multi-page PDF & multi-image OCR endpoint (protected by requireAuth)
  // - High Accuracy Mode (default): gemini-helium with medium thinking for handwritten tables, PRW layout & dates
  // - Fast Batch Mode: gemini-3.5-flash-lite with minimal thinking for rapid 10-12 page scans
  app.post('/api/ocr/extract', requireAuth, largeJsonParser, async (req, res) => {
    try {
      const {
        files,
        fileBase64,
        imageBase64,
        mimeType,
        rawText,
        defaultDate,
        fastMode,
        accuracyMode,
      } = req.body as {
        files?: Array<{ fileBase64?: string; mimeType?: string; fileName?: string }>;
        fileBase64?: string;
        imageBase64?: string;
        mimeType?: string;
        rawText?: string;
        defaultDate?: string;
        fastMode?: boolean;
        accuracyMode?: 'accurate' | 'fast';
      };

      const normalizedFiles: Array<{ fileBase64: string; mimeType: string; fileName?: string }> = [];
      if (Array.isArray(files) && files.length > 0) {
        for (const f of files.slice(0, 20)) {
          if (f?.fileBase64) {
            normalizedFiles.push({
              fileBase64: f.fileBase64,
              mimeType: f.mimeType || 'image/jpeg',
              fileName: f.fileName,
            });
          }
        }
      } else {
        const encodedData = fileBase64 || imageBase64;
        if (encodedData) {
          normalizedFiles.push({
            fileBase64: encodedData,
            mimeType: mimeType || 'image/jpeg',
          });
        }
      }

      if (normalizedFiles.length === 0 && (!rawText || !rawText.trim())) {
        return res.status(400).json({
          error:
            'Please upload one or more scanned DPR/DLR photos or PDFs, or paste report text before extracting.',
        });
      }

      const ai = getGeminiClient();
      if (!ai) {
        return res.status(503).json({
          error:
            'GEMINI_API_KEY is not configured in environment secrets. Add it in Settings > Secrets to enable OCR extraction.',
        });
      }

      const targetDate =
        defaultDate && /^\d{4}-\d{2}-\d{2}$/.test(defaultDate)
          ? defaultDate
          : new Date().toISOString().slice(0, 10);

      const useFastMode = accuracyMode === 'fast' || (accuracyMode !== 'accurate' && fastMode === true);
      const selectedModel = useFastMode ? 'gemini-3.5-flash-lite' : 'gemini-helium';
      const hasPdf = normalizedFiles.some((f) => f.mimeType === 'application/pdf');
      const fileCount = normalizedFiles.length;

      const sourceDescription =
        fileCount > 1
          ? `Attached are ${fileCount} scanned DPR/DLR photos and/or PDF documents. Inspect EVERY attached photo and page in order and extract EVERY distinct building/corridor, work package, PRW contractor, trade/Grano, and labour/output row across ALL files.`
          : hasPdf
          ? `This is a multi-page scanned PDF document (typically 10-12 pages). Inspect EVERY page from page 1 to the last page and extract EVERY building, corridor, floor/zone, work package, PRW contractor, trade/Grano, and labour/output row across ALL pages.`
          : `Inspect the attached scanned DPR/DLR photo and/or raw field text carefully and extract EVERY distinct row without merging separate buildings or contractors.`;

      const systemInstruction = [
        `You are an expert construction site document OCR verifier specializing in handwritten and printed DPR (Daily Progress Report) and DLR (Daily Labor Report) sheets.`,
        `Accuracy rules:`,
        `1. ALLOWED BUILDINGS & CORRIDORS ONLY: ${ALLOWED_BUILDINGS.join(', ')}. Normalize OCR confusions like "AO2"->"A02", "A1l"->"A11", "C-O4"->"C04", "Bldg A-1"->"A01", "Corridor 3"->"C03". Skip rows strictly belonging to buildings outside this list.`,
        `2. CONTRACTOR BELOW "PRW": Directly underneath the label "Name of the PRW", "PRW", or "PRW Name" on a DPR/DLR sheet (or adjacent cell in a table) is the subcontractor/contractor name. Always extract that exact contractor name into "subcontractor". Strip prefixes like "M/s.", "PRW:", or "Contractor:". Never output "PRW", a building code, or a trade name as the subcontractor.`,
        `3. EXACT SHEET DATE: Always read the date printed/handwritten in each sheet's header or footer (convert DD/MM/YYYY, DD-MM-YY, or "19 Dec 2026" to YYYY-MM-DD). Propagate a page's header date to all rows on that page. Only use the fallback date when no date appears anywhere on that sheet.`,
        `4. GRANO & EXACT LABOURS COUNT: Always classify granolithic flooring, screed, topping, skirting, or dado rows with trade "Grano". When labour columns split Masons, Helpers, Fitters, Carpenters, etc., carefully SUM them into "plannedWorkers" and "actualWorkers" and record the breakdown inside "notes" (e.g. "6 Masons + 6 Helpers").`,
        `5. NO FABRICATED BASELINES: Set "yesterdayOutput": 0 unless an explicit "Yesterday Output" / "Previous Day" output column is printed on the sheet. Never guess numbers; if a digit is smudged or ambiguous, give your best reading, lower "confidence" to "medium" or "low", and write a concise note in "reviewFlag".`,
        `6. IN TIME & OUT TIME: Always extract shift/site "In Time" (reporting, start, arrival, or check-in time) into "inTime" and "Out Time" (closing, end, departure, or check-out time) into "outTime" in 24-hour HH:MM format (e.g., "08:00 AM" -> "08:00", "5:30 PM" -> "17:30"). Propagate header/footer sheet shift times to rows on that sheet unless a row prints its own. Return "" if not present—never guess times.`,
        `7. ZERO OMISSIONS / ZERO MERGING: Never collapse two buildings or two contractors into one row. Output every legible row cleanly as JSON matching the schema.`,
      ].join('\n');

      const promptText = [
        sourceDescription,
        `Fallback date (use ONLY if no date is visible on the sheet/text): "${targetDate}".`,
        useFastMode
          ? `For "rawOcrText": keep a concise page/photo-by-page line summary (Date, Building, PRW Contractor, Trade/Grano, Labours, Output; max 3500 chars) so extraction is rapid.`
          : `For "rawOcrText": transcribe all key readable words, headings, PRW contractor lines, dates, tables, labour counts, and remarks faithfully across every photo/page (max 7500 chars).`,
        rawText && rawText.trim() ? `\nSupplemental field text:\n${rawText.trim()}` : '',
      ].join('\n');

      const inputBlocks: Array<
        | { type: 'image'; mime_type: string; data: string }
        | { type: 'document'; mime_type: string; data: string }
        | { type: 'text'; text: string }
      > = [];

      for (const file of normalizedFiles) {
        const cleanBase64 = file.fileBase64.includes(',')
          ? file.fileBase64.split(',')[1]
          : file.fileBase64;
        if (file.mimeType === 'application/pdf') {
          inputBlocks.push({
            type: 'document',
            mime_type: 'application/pdf',
            data: cleanBase64,
          });
        } else {
          inputBlocks.push({
            type: 'image',
            mime_type: file.mimeType,
            data: cleanBase64,
          });
        }
      }
      inputBlocks.push({ type: 'text', text: promptText });

      const interaction = await runInteractionWithRetry(() =>
        ai.interactions.create({
          model: selectedModel,
          system_instruction: systemInstruction,
          input: inputBlocks,
          generation_config: {
            thinking_level: useFastMode ? 'minimal' : 'medium',
          },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                rawOcrText: {
                  type: 'string',
                  description: 'Extracted words summary or faithful transcription from scanned pages.',
                },
                items: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      reportType: { type: 'string', enum: ['DPR', 'DLR'] },
                      reportDate: { type: 'string' },
                      inTime: { type: 'string' },
                      outTime: { type: 'string' },
                      building: { type: 'string', enum: [...ALLOWED_BUILDINGS] },
                      workPackage: { type: 'string' },
                      subcontractor: { type: 'string' },
                      trade: { type: 'string' },
                      plannedWorkers: { type: 'integer' },
                      actualWorkers: { type: 'integer' },
                      plannedOutput: { type: 'number' },
                      actualOutput: { type: 'number' },
                      yesterdayOutput: { type: 'number' },
                      unit: { type: 'string' },
                      delayDays: { type: 'integer' },
                      delayReason: { type: 'string' },
                      notes: { type: 'string' },
                      confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
                      reviewFlag: { type: 'string' },
                    },
                    required: [
                      'reportType',
                      'reportDate',
                      'inTime',
                      'outTime',
                      'building',
                      'workPackage',
                      'subcontractor',
                      'trade',
                      'plannedWorkers',
                      'actualWorkers',
                      'plannedOutput',
                      'actualOutput',
                      'yesterdayOutput',
                      'unit',
                      'delayDays',
                      'delayReason',
                      'notes',
                      'confidence',
                      'reviewFlag',
                    ],
                  },
                },
              },
              required: ['rawOcrText', 'items'],
            },
          },
        })
      );

      const rawOutput = interaction.output_text?.trim();
      if (!rawOutput) {
        return res.status(502).json({ error: 'OCR returned an empty response.' });
      }

      const parsed = JSON.parse(extractJsonText(rawOutput)) as {
        rawOcrText?: string;
        items?: Array<Record<string, unknown>>;
      };

      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      const validItems: Array<Record<string, unknown>> = [];
      let skippedCount = 0;

      for (const item of rawItems) {
        const normalized = normalizeBuildingCode(String(item.building ?? ''));
        if (!normalized) {
          skippedCount++;
          continue;
        }
        const cleanedSub = cleanSubcontractorName(item.subcontractor);
        const rawTrade = String(item.trade ?? '').trim() || 'Civil';
        const workPkg = String(item.workPackage ?? '').trim();
        const inferredTrade =
          /grano/i.test(workPkg) && !/grano/i.test(rawTrade) ? 'Grano' : rawTrade;

        const plannedWorkers = Math.round(toSafePositiveNum(item.plannedWorkers, 0));
        const actualWorkers = Math.round(toSafePositiveNum(item.actualWorkers, 0));
        const plannedOutput = toSafePositiveNum(item.plannedOutput, 0);
        const actualOutput = toSafePositiveNum(item.actualOutput, 0);
        const yesterdayOutput = toSafePositiveNum(item.yesterdayOutput, 0);
        const delayDays = Math.round(toSafePositiveNum(item.delayDays, 0));

        let confidence = toSafeConfidence(item.confidence);
        let reviewFlag = String(item.reviewFlag ?? '').trim();

        // Surface automatic verification warning if key contractor/output fields look incomplete
        if (!cleanedSub) {
          confidence = 'low';
          reviewFlag = reviewFlag || 'Verify PRW contractor name';
        } else if (actualWorkers === 0 && actualOutput === 0 && !reviewFlag) {
          confidence = confidence === 'high' ? 'medium' : confidence;
          reviewFlag = 'Both labour & output are 0 — confirm on scan';
        }

        validItems.push({
          reportType: item.reportType === 'DPR' ? 'DPR' : 'DLR',
          reportDate: normalizeReportDate(item.reportDate, targetDate),
          inTime: normalizeTimeField(item.inTime),
          outTime: normalizeTimeField(item.outTime),
          building: normalized,
          workPackage: workPkg || 'Site Activity',
          subcontractor: cleanedSub || 'Verify PRW Contractor',
          trade: inferredTrade,
          plannedWorkers,
          actualWorkers,
          plannedOutput,
          actualOutput,
          yesterdayOutput,
          unit: String(item.unit ?? '').trim() || 'units',
          delayDays,
          delayReason: String(item.delayReason ?? '').trim(),
          notes: String(item.notes ?? '').trim(),
          confidence,
          reviewFlag,
        });
      }

      return res.json({
        modelUsed: useFastMode ? 'fast' : 'accurate',
        rawOcrText: String(parsed.rawOcrText ?? ''),
        items: validItems,
        skippedOtherBuildingsCount: skippedCount,
      });
    } catch (err) {
      console.error('OCR extraction failed:', err);
      return res.status(500).json({ error: 'OCR extraction failed. Please verify the uploaded files and try again.' });
    }
  });

  // Auto-classify CAD / PDF / Image engineering drawings by reading title block & annotations (protected by requireAuth)
  app.post('/api/drawings/analyze', requireAuth, largeJsonParser, async (req: AuthenticatedRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isTabAllowedWithMatrix('drawings', actor, getRoleTabMatrix())) {
        return denyRole(req, res, 'Your role is not authorized to inspect engineering drawings.');
      }
      const { fileBase64, mimeType, fileName, dxfTextSummary } = req.body as {
        fileBase64?: string;
        mimeType?: string;
        fileName?: string;
        dxfTextSummary?: string;
      };

      if (!fileBase64 && !dxfTextSummary) {
        return res.status(400).json({
          error: 'Provide a PDF/image drawing or extracted DXF text summary to analyze.',
        });
      }

      const ai = getGeminiClient();
      if (!ai) {
        return res.status(503).json({
          error:
            'GEMINI_API_KEY is not configured in environment secrets. Add it in Settings > Secrets to enable title-block reading.',
        });
      }

      const inputBlocks: Array<
        | { type: 'image'; mime_type: string; data: string }
        | { type: 'document'; mime_type: string; data: string }
        | { type: 'text'; text: string }
      > = [];

      if (fileBase64 && (mimeType === 'application/pdf' || mimeType?.startsWith('image/'))) {
        const cleanBase64 = fileBase64.includes(',') ? fileBase64.split(',')[1] : fileBase64;
        if (mimeType === 'application/pdf') {
          inputBlocks.push({
            type: 'document',
            mime_type: 'application/pdf',
            data: cleanBase64,
          });
        } else {
          inputBlocks.push({
            type: 'image',
            mime_type: mimeType,
            data: cleanBase64,
          });
        }
      }

      inputBlocks.push({
        type: 'text',
        text: [
          `Read the engineering drawing title block, sheet metadata, layers, and key callouts.`,
          fileName ? `Filename: ${fileName}` : '',
          dxfTextSummary ? `DXF Layers & Annotations:\n${dxfTextSummary.slice(0, 6000)}` : '',
          `Allowed buildings/corridors ONLY: ${ALLOWED_BUILDINGS.join(', ')}.`,
          `Extract JSON with:`,
          `- drawingNumber: e.g. "S-A11-101" or "A-C02-104"`,
          `- title: concise sheet title (e.g. "Level 4 Column & Beam Framing Plan")`,
          `- discipline: MUST be "Structural" (foundations, rebar, columns, beams, slabs, shear walls, steel) or "Architectural" (floor plans, elevations, sections, finishes, grano, doors, partitions, ceilings)`,
          `- building: MUST be one of [${ALLOWED_BUILDINGS.join(', ')}] (best match from title block or filename; default "A11" if unspecified)`,
          `- revision: e.g. "R0", "Rev 2", "IFC"`,
          `- sheetScale: e.g. "1:100", "1:50", "NTS"`,
          `- extractedNotes: concise summary of key structural/architectural notes, levels, gridlines, or materials (max 800 chars).`,
        ]
          .filter(Boolean)
          .join('\n'),
      });

      const interaction = await runInteractionWithRetry(() =>
        ai.interactions.create({
          model: 'gemini-helium',
          input: inputBlocks,
          generation_config: { thinking_level: 'low' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                drawingNumber: { type: 'string' },
                title: { type: 'string' },
                discipline: { type: 'string', enum: ['Structural', 'Architectural'] },
                building: { type: 'string', enum: [...ALLOWED_BUILDINGS] },
                revision: { type: 'string' },
                sheetScale: { type: 'string' },
                extractedNotes: { type: 'string' },
              },
              required: [
                'drawingNumber',
                'title',
                'discipline',
                'building',
                'revision',
                'sheetScale',
                'extractedNotes',
              ],
            },
          },
        })
      );

      const rawOutput = interaction.output_text?.trim();
      if (!rawOutput) {
        return res.status(502).json({ error: 'Title-block analysis returned an empty response.' });
      }

      const parsed = JSON.parse(extractJsonText(rawOutput)) as Record<string, unknown>;
      const validBuilding = normalizeBuildingCode(String(parsed.building ?? '')) ?? 'A11';

      return res.json({
        drawingNumber: String(parsed.drawingNumber ?? '').trim() || 'DWG-001',
        title: String(parsed.title ?? '').trim() || 'Site Drawing',
        discipline: parsed.discipline === 'Architectural' ? 'Architectural' : 'Structural',
        building: validBuilding,
        revision: String(parsed.revision ?? '').trim() || 'R0',
        sheetScale: String(parsed.sheetScale ?? '').trim() || 'NTS',
        extractedNotes: String(parsed.extractedNotes ?? '').trim().slice(0, 1200),
      });
    } catch (err) {
      console.error('Drawing analysis failed:', err);
      return res.status(500).json({ error: 'Drawing title-block analysis failed. Please try again.' });
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SiteLedger server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
