import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import {
  ALLOWED_BUILDINGS,
  normalizeBuildingCode,
  type AllowedBuilding,
} from '../src/constants/buildings.ts';
import { INITIAL_ATTENDANCE_STATE } from '../src/data/cleanConfig.ts';
import {
  ALL_USER_ROLES,
  type AttendanceWorkspaceState,
  type AuditLogEntry,
  type ContractorMaster,
  type DesignationMasterItem,
  type DlrSubmission,
  type DlrWorkEntry,
  type DlrWorkItem,
  type EarlyExitEvent,
  type EmployeeAttendanceEvent,
  type EmployeeMaster,
  type EngineerAssignment,
  type GeofenceConfig,
  type LabourCategory,
  type LabourMark,
  type LabourMaster,
  type MaterialShiftDetails,
  type MaterialShiftMethod,
  type NmrRateEntry,
  type RoleTabMatrix,
  type ShiftDefinition,
  type SubmissionStatus,
  type UserRole,
} from '../src/types/attendance.ts';
import { formatMultiWorkSummary, formatWorkSummary } from '../src/utils/workEntryHelpers.ts';
import type {
  BillingEngineerReview,
  EngineerSignaturePack,
  MarkedGridRegion,
  RabBill,
  RabBillStatus,
  RabLineItem,
  RabMeasurementRow,
  WorkCategory,
} from '../src/types/rab.ts';
import type {
  DrawingDiscipline,
  DrawingEntry,
  DrawingFormat,
  NavTab,
  ProgressPhotoEntry,
  ReportEntry,
  ReportStatus,
  SnagCategory,
  SnagItem,
  SnagSeverity,
  SnagStatus,
} from '../src/types/reports.ts';
import {
  ALL_CONFIGURABLE_TABS,
  DEFAULT_ROLE_TAB_MATRIX,
  isMaskedAadhaar,
  isTabAllowedWithMatrix,
  isValidAadhaarDigits,
  maskAadhaar,
  normalizeAadhaarDigits,
  round2,
} from '../src/utils/attendance.ts';
import type { PublicUserAccount } from './auth.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_PATH = path.resolve(DATA_DIR, 'ekk_site.db');

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function stripDangerousKeys<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeys(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      out[k] = stripDangerousKeys(v);
    }
    return out as T;
  }
  return value;
}

function getEncryptionKey(): Buffer | null {
  const raw = (process.env.DB_ENCRYPTION_KEY || '').trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function isFieldEncryptionActive(): boolean {
  return getEncryptionKey() !== null;
}

function encryptField(plaintext: string): string {
  if (!plaintext) return '';
  const key = getEncryptionKey();
  if (!key) return plaintext;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptField(stored: string | null | undefined): string {
  const raw = String(stored ?? '');
  if (!raw) return '';
  if (!raw.startsWith('enc:v1:')) return raw;
  const key = getEncryptionKey();
  if (!key) return '';
  const parts = raw.split(':');
  if (parts.length !== 5) return '';
  try {
    const iv = Buffer.from(parts[2], 'hex');
    const tag = Buffer.from(parts[3], 'hex');
    const data = Buffer.from(parts[4], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function hashIp(ip?: string): string {
  if (!ip) return '';
  return crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16);
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  try {
    if (typeof raw !== 'string' || !raw) return fallback;
    return stripDangerousKeys(JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function sanitizeId(raw: unknown, prefix: string): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 128);
  if (cleaned) return cleaned;
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function safeDateStr(raw: unknown): string {
  const s = String(raw ?? '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : new Date().toISOString().slice(0, 10);
}

function safeNum(raw: unknown, fallback = 0, min = 0, max = 10_000_000): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

let dbInstance: DatabaseSync | null = null;

function initSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      login_id TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL,
      is_super_admin INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      contractor_id TEXT,
      employee_id TEXT,
      assigned_buildings_json TEXT NOT NULL DEFAULT '[]',
      delegated_buildings_json TEXT NOT NULL DEFAULT '[]',
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by TEXT NOT NULL,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS security_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      actor_id TEXT,
      ip_hash TEXT,
      detail TEXT NOT NULL,
      timestamp TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      reason TEXT NOT NULL,
      before_summary TEXT,
      after_summary TEXT,
      timestamp TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS geofence_config (
      id TEXT PRIMARY KEY,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shifts (
      id TEXT PRIMARY KEY,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS designations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS contractors (
      id TEXT PRIMARY KEY,
      contractor_code TEXT NOT NULL,
      name TEXT NOT NULL,
      contact_person TEXT NOT NULL,
      phone_enc TEXT NOT NULL,
      contract_ref TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      portal_enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY,
      employee_code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      mobile_enc TEXT NOT NULL,
      department TEXT NOT NULL,
      designation TEXT NOT NULL,
      project TEXT NOT NULL,
      shift_id TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      has_registered_photo INTEGER NOT NULL DEFAULT 0,
      salary_enc TEXT
    );

    CREATE TABLE IF NOT EXISTS employee_events (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      shift_date TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS labourers (
      id TEXT PRIMARY KEY,
      labour_code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      contractor_id TEXT NOT NULL,
      category TEXT NOT NULL,
      designation TEXT NOT NULL,
      mobile_enc TEXT,
      aadhar_enc TEXT,
      joining_date TEXT NOT NULL,
      has_reference_photo INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role TEXT PRIMARY KEY,
      tabs_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS engineers (
      id TEXT PRIMARY KEY,
      engineer_name TEXT NOT NULL,
      engineer_email TEXT NOT NULL,
      buildings_json TEXT NOT NULL DEFAULT '[]',
      delegated_buildings_json TEXT NOT NULL DEFAULT '[]',
      delegated_until TEXT
    );

    CREATE TABLE IF NOT EXISTS dlr_submissions (
      id TEXT PRIMARY KEY,
      attendance_date TEXT NOT NULL,
      session TEXT NOT NULL,
      contractor_id TEXT NOT NULL,
      building TEXT NOT NULL,
      status TEXT NOT NULL,
      work_type TEXT,
      work_summary TEXT,
      work_json TEXT,
      payload_json TEXT NOT NULL,
      submitted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dlr_work_entries (
      id TEXT PRIMARY KEY,
      dlr_id TEXT NOT NULL,
      attendance_date TEXT NOT NULL,
      session TEXT NOT NULL,
      contractor_id TEXT NOT NULL,
      building TEXT NOT NULL,
      floor_level TEXT,
      grid_ref TEXT,
      work_billing_mode TEXT,
      work_activity TEXT NOT NULL,
      qty REAL,
      unit TEXT,
      material_name TEXT,
      from_location TEXT,
      to_location TEXT,
      shift_method TEXT,
      work_summary TEXT NOT NULL,
      work_remarks TEXT,
      photo_keys_json TEXT NOT NULL DEFAULT '[]',
      recorded_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS early_exits (
      id TEXT PRIMARY KEY,
      attendance_date TEXT NOT NULL,
      labour_id TEXT NOT NULL,
      contractor_id TEXT NOT NULL,
      building TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS nmr_rates (
      id TEXT PRIMARY KEY,
      contractor_id TEXT NOT NULL,
      designation TEXT NOT NULL,
      category TEXT NOT NULL,
      hourly_rate REAL NOT NULL,
      effective_from TEXT NOT NULL,
      created_by TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      report_date TEXT NOT NULL,
      building TEXT NOT NULL,
      subcontractor TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS drawings (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      building TEXT NOT NULL,
      discipline TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      uploaded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS photos (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      building TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS snags (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      building TEXT NOT NULL,
      status TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rab_bills (
      id TEXT PRIMARY KEY,
      bill_number TEXT NOT NULL,
      contractor_id TEXT NOT NULL,
      building TEXT NOT NULL,
      work_type TEXT NOT NULL,
      status TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_ledger_dlr (
      idempotency_key TEXT PRIMARY KEY,
      submission_id TEXT NOT NULL,
      attendance_date TEXT NOT NULL,
      session TEXT NOT NULL,
      building TEXT NOT NULL,
      contractor_id TEXT NOT NULL,
      labour_count INTEGER NOT NULL,
      geofence_status TEXT,
      queued_at TEXT NOT NULL,
      received_at TEXT NOT NULL,
      synced_by TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_ledger_grids (
      idempotency_key TEXT PRIMARY KEY,
      grid_id TEXT NOT NULL,
      rab_bill_id TEXT NOT NULL,
      rab_bill_number TEXT NOT NULL,
      building TEXT NOT NULL,
      floor_level TEXT,
      work_type TEXT NOT NULL,
      grid_code TEXT NOT NULL,
      col_start INTEGER NOT NULL,
      col_end INTEGER NOT NULL,
      row_start INTEGER NOT NULL,
      row_end INTEGER NOT NULL,
      queued_at TEXT NOT NULL,
      received_at TEXT NOT NULL,
      synced_by TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dlr_photos (
      photo_key TEXT PRIMARY KEY,
      dlr_id TEXT NOT NULL,
      building TEXT NOT NULL,
      contractor_id TEXT NOT NULL,
      session TEXT NOT NULL,
      data_url TEXT NOT NULL,
      captured_at TEXT NOT NULL,
      lat REAL,
      lng REAL,
      geofence_status TEXT,
      uploaded_by TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_dlr_date_building ON dlr_submissions (attendance_date, building);
    CREATE INDEX IF NOT EXISTS idx_dlr_photos_dlr_id ON dlr_photos (dlr_id);
    CREATE INDEX IF NOT EXISTS idx_work_entries_date_bldg ON dlr_work_entries (attendance_date, building);
    CREATE INDEX IF NOT EXISTS idx_work_entries_dlr_id ON dlr_work_entries (dlr_id);
    CREATE INDEX IF NOT EXISTS idx_early_exits_date ON early_exits (attendance_date, labour_id);
    CREATE INDEX IF NOT EXISTS idx_reports_date_bldg ON reports (report_date, building);
    CREATE INDEX IF NOT EXISTS idx_sync_grids_scope ON sync_ledger_grids (building, work_type, rab_bill_id);
  `);

  // Non-destructive column migrations for existing databases
  try {
    db.exec('ALTER TABLE labourers ADD COLUMN aadhar_enc TEXT');
  } catch {
    /* column already exists */
  }
  try {
    db.exec("ALTER TABLE labourers ADD COLUMN billing_type TEXT NOT NULL DEFAULT 'NMR'");
  } catch {
    /* column already exists */
  }
  try {
    db.exec('ALTER TABLE sync_ledger_grids ADD COLUMN floor_level TEXT');
  } catch {
    /* column already exists */
  }
  try {
    db.exec('ALTER TABLE dlr_submissions ADD COLUMN work_type TEXT');
  } catch {
    /* column already exists */
  }
  try {
    db.exec('ALTER TABLE dlr_submissions ADD COLUMN work_summary TEXT');
  } catch {
    /* column already exists */
  }
  try {
    db.exec('ALTER TABLE dlr_submissions ADD COLUMN work_json TEXT');
  } catch {
    /* column already exists */
  }
  try {
    db.exec('ALTER TABLE users ADD COLUMN updated_at TEXT');
  } catch {
    /* column already exists */
  }

  // Ensure default structural baselines exist (zero fake operational records)
  const geoExists = db.prepare('SELECT 1 FROM geofence_config WHERE id = ?').get('default');
  if (!geoExists) {
    db.prepare('INSERT INTO geofence_config (id, data_json, updated_at) VALUES (?, ?, ?)').run(
      'default',
      JSON.stringify(INITIAL_ATTENDANCE_STATE.geofence),
      new Date().toISOString()
    );
  }

  const shiftCount = (db.prepare('SELECT COUNT(*) as c FROM shifts').get() as { c: number }).c;
  if (shiftCount === 0) {
    const insShift = db.prepare('INSERT OR IGNORE INTO shifts (id, data_json) VALUES (?, ?)');
    for (const s of INITIAL_ATTENDANCE_STATE.shifts) {
      insShift.run(s.id, JSON.stringify(s));
    }
  } else {
    // Ensure Night Shift runs without break deduction (0m) on already-initialized databases
    const nightRow = db.prepare('SELECT data_json FROM shifts WHERE id = ?').get('shift_night_12') as
      | { data_json: string }
      | undefined;
    if (nightRow) {
      try {
        const parsed = JSON.parse(nightRow.data_json) as { breakMinutes?: number };
        if (parsed.breakMinutes !== 0) {
          parsed.breakMinutes = 0;
          db.prepare('UPDATE shifts SET data_json = ? WHERE id = ?').run(JSON.stringify(parsed), 'shift_night_12');
        }
      } catch {
        /* ignore malformed JSON */
      }
    }
  }

  // Always ensure all configured trades (including Shuttering, Chipping, Aerocon Fitter) are seeded idempotently
  const insDes = db.prepare(
    'INSERT OR IGNORE INTO designations (id, name, category, active) VALUES (?, ?, ?, ?)'
  );
  for (const d of INITIAL_ATTENDANCE_STATE.designations) {
    insDes.run(d.id, d.name, d.category, d.active ? 1 : 0);
  }

  const permCount = (db.prepare('SELECT COUNT(*) as c FROM role_permissions').get() as { c: number }).c;
  if (permCount === 0) {
    const insPerm = db.prepare(
      'INSERT OR IGNORE INTO role_permissions (role, tabs_json, updated_at) VALUES (?, ?, ?)'
    );
    const now = new Date().toISOString();
    for (const role of ALL_USER_ROLES) {
      insPerm.run(role, JSON.stringify(DEFAULT_ROLE_TAB_MATRIX[role] ?? []), now);
    }
  }

  // Idempotently link any existing Subcontractor user logins to a Contractor Master record
  try {
    const subUsers = db
      .prepare("SELECT id, login_id, display_name, contractor_id FROM users WHERE role = 'Subcontractor'")
      .all() as Array<{ id: string; login_id: string; display_name: string; contractor_id: string | null }>;
    for (const u of subUsers) {
      if (u.contractor_id) {
        const exists = db.prepare('SELECT 1 FROM contractors WHERE id = ?').get(u.contractor_id);
        if (exists) continue;
      }
      const normName = String(u.display_name || u.login_id).trim().toLowerCase();
      const matched = (
        db.prepare('SELECT id, name FROM contractors').all() as Array<{ id: string; name: string }>
      ).find((c) => c.name.trim().toLowerCase() === normName);
      if (matched) {
        db.prepare('UPDATE users SET contractor_id = ? WHERE id = ?').run(matched.id, u.id);
      } else {
        const created = upsertContractor({
          name: u.display_name || u.login_id,
          contactPerson: u.display_name || u.login_id,
          contractRef: `LOGIN:${u.login_id}`,
          active: true,
          portalEnabled: true,
        });
        db.prepare('UPDATE users SET contractor_id = ? WHERE id = ?').run(created.id, u.id);
      }
    }
  } catch {
    /* non-fatal startup backfill */
  }
}

export function ensureContractorForSubcontractorUser(user: {
  id: string;
  loginId: string;
  displayName: string;
  contractorId?: string;
}): ContractorMaster {
  const db = getDb();
  if (user.contractorId) {
    const existing = db.prepare('SELECT * FROM contractors WHERE id = ?').get(user.contractorId) as
      | Record<string, unknown>
      | undefined;
    if (existing) {
      return {
        id: String(existing.id),
        contractorCode: String(existing.contractor_code),
        name: String(existing.name),
        contactPerson: String(existing.contact_person),
        phone: decryptField(String(existing.phone_enc || '')),
        contractRef: String(existing.contract_ref),
        active: Boolean(existing.active),
        portalEnabled: Boolean(existing.portal_enabled),
        linkedLoginId: user.loginId,
      };
    }
  }

  const normName = String(user.displayName || user.loginId).trim().toLowerCase();
  const rows = db.prepare('SELECT * FROM contractors').all() as Array<Record<string, unknown>>;
  const match = rows.find((r) => String(r.name).trim().toLowerCase() === normName);
  let contractor: ContractorMaster;
  if (match) {
    contractor = {
      id: String(match.id),
      contractorCode: String(match.contractor_code),
      name: String(match.name),
      contactPerson: String(match.contact_person),
      phone: decryptField(String(match.phone_enc || '')),
      contractRef: String(match.contract_ref),
      active: Boolean(match.active),
      portalEnabled: true,
      linkedLoginId: user.loginId,
    };
  } else {
    const countRow = db.prepare('SELECT COUNT(*) AS c FROM contractors').get() as { c: number };
    const nextNum = String(Number(countRow.c || 0) + 1).padStart(3, '0');
    contractor = upsertContractor({
      contractorCode: `CNT-${nextNum}`,
      name: String(user.displayName || user.loginId).trim(),
      contactPerson: String(user.displayName || user.loginId).trim(),
      phone: '',
      contractRef: `LOGIN:${user.loginId}`,
      active: true,
      portalEnabled: true,
    });
    contractor.linkedLoginId = user.loginId;
  }
  db.prepare('UPDATE users SET contractor_id = ?, updated_at = ? WHERE id = ?').run(
    contractor.id,
    new Date().toISOString(),
    user.id
  );
  return contractor;
}

export interface StoredDlrPhoto {
  photoKey: string;
  dlrId: string;
  building: AllowedBuilding;
  contractorId: string;
  session: 'Morning' | 'Evening';
  dataUrl: string;
  capturedAt: string;
  lat?: number;
  lng?: number;
  geofenceStatus?: string;
  uploadedBy: string;
}

const VALID_IMAGE_DATA_URL = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_DLR_PHOTO_DATA_URL_LEN = 1_200_000; // ~900KB binary JPEG limit

export function saveDlrPhoto(input: {
  photoKey: unknown;
  dlrId: unknown;
  building: unknown;
  contractorId: unknown;
  session: unknown;
  dataUrl: unknown;
  capturedAt?: unknown;
  lat?: unknown;
  lng?: unknown;
  geofenceStatus?: unknown;
  uploadedBy: string;
}): { ok: true; photo: StoredDlrPhoto } | { ok: false; status: number; error: string } {
  const photoKey = String(input.photoKey ?? '').trim().replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 128);
  const dlrId = String(input.dlrId ?? '').trim().replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 128);
  const buildingRaw = String(input.building ?? '').trim().toUpperCase();
  const validBuildings = new Set<string>(ALLOWED_BUILDINGS);
  const contractorId = String(input.contractorId ?? '').trim().slice(0, 128);
  const session: 'Morning' | 'Evening' = input.session === 'Evening' ? 'Evening' : 'Morning';
  const dataUrl = String(input.dataUrl ?? '').trim();

  if (!photoKey || !dlrId || !validBuildings.has(buildingRaw) || !contractorId) {
    return { ok: false, status: 400, error: 'Missing required DLR photo metadata.' };
  }
  if (!VALID_IMAGE_DATA_URL.test(dataUrl)) {
    return { ok: false, status: 400, error: 'Invalid photo format. Expected JPEG, PNG, or WebP image.' };
  }
  if (dataUrl.length > MAX_DLR_PHOTO_DATA_URL_LEN) {
    return { ok: false, status: 413, error: 'Compressed photo exceeds 900KB limit.' };
  }

  const lat = Number.isFinite(Number(input.lat)) ? Number(input.lat) : null;
  const lng = Number.isFinite(Number(input.lng)) ? Number(input.lng) : null;
  const geofenceStatus = input.geofenceStatus ? String(input.geofenceStatus).trim().slice(0, 32) : null;
  const capturedAt = String(input.capturedAt || new Date().toISOString()).slice(0, 40);

  const db = getDb();
  db.prepare(
    `INSERT OR REPLACE INTO dlr_photos
      (photo_key, dlr_id, building, contractor_id, session, data_url, captured_at, lat, lng, geofence_status, uploaded_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    photoKey,
    dlrId,
    buildingRaw,
    contractorId,
    session,
    dataUrl,
    capturedAt,
    lat,
    lng,
    geofenceStatus,
    String(input.uploadedBy || 'Site User').slice(0, 80)
  );

  return {
    ok: true,
    photo: {
      photoKey,
      dlrId,
      building: buildingRaw as AllowedBuilding,
      contractorId,
      session,
      dataUrl,
      capturedAt,
      lat: lat ?? undefined,
      lng: lng ?? undefined,
      geofenceStatus: geofenceStatus ?? undefined,
      uploadedBy: String(input.uploadedBy || 'Site User').slice(0, 80),
    },
  };
}

function rowToDlrPhoto(r: Record<string, unknown>): StoredDlrPhoto {
  return {
    photoKey: String(r.photo_key),
    dlrId: String(r.dlr_id),
    building: String(r.building) as AllowedBuilding,
    contractorId: String(r.contractor_id),
    session: String(r.session) === 'Evening' ? 'Evening' : 'Morning',
    dataUrl: String(r.data_url),
    capturedAt: String(r.captured_at),
    lat: r.lat !== null && r.lat !== undefined ? Number(r.lat) : undefined,
    lng: r.lng !== null && r.lng !== undefined ? Number(r.lng) : undefined,
    geofenceStatus: r.geofence_status ? String(r.geofence_status) : undefined,
    uploadedBy: String(r.uploaded_by),
  };
}

export function getDlrPhotoByKey(photoKey: string): StoredDlrPhoto | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM dlr_photos WHERE photo_key = ?').get(photoKey) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToDlrPhoto(row) : null;
}

export function listDlrPhotosBySubmission(dlrId: string): StoredDlrPhoto[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM dlr_photos WHERE dlr_id = ? ORDER BY photo_key ASC')
    .all(dlrId) as Array<Record<string, unknown>>;
  return rows.map(rowToDlrPhoto);
}

const VALID_TAB_IDS = new Set<string>(ALL_CONFIGURABLE_TABS.map((t) => t.id));

function sanitizeRoleTabs(role: string, rawTabs: unknown): string[] {
  if (role === 'System Administrator') {
    return ALL_CONFIGURABLE_TABS.map((t) => t.id);
  }
  const arr = Array.isArray(rawTabs) ? rawTabs : [];
  const filtered = Array.from(
    new Set(arr.map((t) => String(t).trim()).filter((t) => VALID_TAB_IDS.has(t)))
  );
  // Only System Administrator and HR may ever access User Management
  if (role !== 'HR') {
    return filtered.filter((t) => t !== 'users');
  }
  return filtered;
}

export function getRoleTabMatrix(): RoleTabMatrix {
  const db = getDb();
  const matrix: RoleTabMatrix = {};
  for (const role of ALL_USER_ROLES) {
    matrix[role] = [...(DEFAULT_ROLE_TAB_MATRIX[role] ?? [])];
  }
  const rows = db.prepare('SELECT role, tabs_json FROM role_permissions').all() as Array<{
    role: string;
    tabs_json: string;
  }>;
  for (const row of rows) {
    if (!row.role) continue;
    const parsed = safeJsonParse<string[]>(row.tabs_json, matrix[row.role] ?? []);
    matrix[row.role] = sanitizeRoleTabs(row.role, parsed);
  }
  matrix['System Administrator'] = ALL_CONFIGURABLE_TABS.map((t) => t.id);
  return matrix;
}

export function saveRoleTabMatrix(raw: unknown): RoleTabMatrix {
  const db = getDb();
  const input = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const stmt = db.prepare(
    'INSERT OR REPLACE INTO role_permissions (role, tabs_json, updated_at) VALUES (?, ?, ?)'
  );
  const now = new Date().toISOString();
  for (const role of ALL_USER_ROLES) {
    if (role in input) {
      const sanitized = sanitizeRoleTabs(role, input[role]);
      stmt.run(role, JSON.stringify(sanitized), now);
    }
  }
  return getRoleTabMatrix();
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(DB_PATH);
  initSchema(db);
  dbInstance = db;
  return db;
}

export function recordSecurityEvent(input: {
  eventType: string;
  severity: 'info' | 'warning' | 'critical';
  actorId?: string;
  ip?: string;
  detail: string;
}): void {
  try {
    const db = getDb();
    db.prepare(
      `INSERT INTO security_events (id, event_type, severity, actor_id, ip_hash, detail, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `sec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      String(input.eventType || 'SECURITY_EVENT').slice(0, 64),
      input.severity,
      input.actorId ? String(input.actorId).slice(0, 64) : null,
      hashIp(input.ip),
      String(input.detail || '').slice(0, 400),
      new Date().toISOString()
    );
  } catch {
    /* never crash auth/request flow due to event log write */
  }
}

export function insertAuditLog(entry: AuditLogEntry): AuditLogEntry {
  const db = getDb();
  const clean: AuditLogEntry = {
    id: sanitizeId(entry.id, 'aud'),
    action: String(entry.action || 'Action').slice(0, 100),
    entityType: entry.entityType || 'Policy',
    entityId: String(entry.entityId || '').slice(0, 128),
    actorName: String(entry.actorName || 'System').slice(0, 100),
    actorRole: entry.actorRole || 'System Administrator',
    reason: String(entry.reason || '').slice(0, 500),
    beforeSummary: entry.beforeSummary ? String(entry.beforeSummary).slice(0, 400) : undefined,
    afterSummary: entry.afterSummary ? String(entry.afterSummary).slice(0, 400) : undefined,
    timestamp: entry.timestamp || new Date().toISOString(),
  };

  db.prepare(
    `INSERT OR REPLACE INTO audit_logs
      (id, action, entity_type, entity_id, actor_name, actor_role, reason, before_summary, after_summary, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    clean.id,
    clean.action,
    clean.entityType,
    clean.entityId,
    clean.actorName,
    clean.actorRole,
    clean.reason,
    clean.beforeSummary ?? null,
    clean.afterSummary ?? null,
    clean.timestamp
  );
  return clean;
}

export function saveGeofenceConfig(raw: unknown): GeofenceConfig {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const row = db.prepare('SELECT data_json FROM geofence_config WHERE id = ?').get('default') as
    | { data_json: string }
    | undefined;
  const current = row
    ? safeJsonParse<GeofenceConfig>(row.data_json, INITIAL_ATTENDANCE_STATE.geofence)
    : INITIAL_ATTENDANCE_STATE.geofence;

  const updated: GeofenceConfig = {
    projectName: String(b.projectName ?? current.projectName).trim().slice(0, 120) || current.projectName,
    centerLat: safeNum(b.centerLat, current.centerLat, -90, 90),
    centerLng: safeNum(b.centerLng, current.centerLng, -180, 180),
    radiusMeters: Math.round(safeNum(b.radiusMeters, current.radiusMeters, 25, 25_000)),
    accuracyToleranceMeters: Math.round(
      safeNum(b.accuracyToleranceMeters, current.accuracyToleranceMeters, 5, 1000)
    ),
    morningDeadline: String(b.morningDeadline ?? current.morningDeadline).slice(0, 8),
    finalRegistrationDeadline: String(b.finalRegistrationDeadline ?? current.finalRegistrationDeadline).slice(0, 8),
    eveningDeadline: String(b.eveningDeadline ?? current.eveningDeadline).slice(0, 8),
    policyNotes: String(b.policyNotes ?? current.policyNotes).slice(0, 1000),
  };

  db.prepare('INSERT OR REPLACE INTO geofence_config (id, data_json, updated_at) VALUES (?, ?, ?)').run(
    'default',
    JSON.stringify(updated),
    new Date().toISOString()
  );
  return updated;
}

export function upsertContractor(raw: unknown): ContractorMaster {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const item: ContractorMaster = {
    id: sanitizeId(b.id, 'cnt'),
    contractorCode: String(b.contractorCode ?? '').trim().slice(0, 32) || `CNT-${Date.now().toString().slice(-4)}`,
    name: String(b.name ?? '').trim().slice(0, 120) || 'Subcontractor',
    contactPerson: String(b.contactPerson ?? '').trim().slice(0, 100),
    phone: String(b.phone ?? '').trim().slice(0, 32),
    contractRef: String(b.contractRef ?? '').trim().slice(0, 80),
    active: b.active !== false,
    portalEnabled: b.portalEnabled !== false,
  };

  db.prepare(
    `INSERT OR REPLACE INTO contractors
      (id, contractor_code, name, contact_person, phone_enc, contract_ref, active, portal_enabled)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    item.id,
    item.contractorCode,
    item.name,
    item.contactPerson,
    encryptField(item.phone),
    item.contractRef,
    item.active ? 1 : 0,
    item.portalEnabled ? 1 : 0
  );
  return item;
}

export function upsertDesignation(raw: unknown): DesignationMasterItem {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const catRaw = String(b.category ?? 'Skilled');
  const category: LabourCategory =
    catRaw === 'Semi-skilled' || catRaw === 'Unskilled' ? catRaw : 'Skilled';
  const item: DesignationMasterItem = {
    id: sanitizeId(b.id, 'des'),
    name: String(b.name ?? '').trim().slice(0, 80) || 'Trade',
    category,
    active: b.active !== false,
  };
  db.prepare('INSERT OR REPLACE INTO designations (id, name, category, active) VALUES (?, ?, ?, ?)').run(
    item.id,
    item.name,
    item.category,
    item.active ? 1 : 0
  );
  return item;
}

export function upsertEmployee(raw: unknown): EmployeeMaster {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const salaryVal =
    b.monthlySalaryConfidential !== undefined && b.monthlySalaryConfidential !== null
      ? safeNum(b.monthlySalaryConfidential, 0, 0, 10_000_000)
      : undefined;

  const item: EmployeeMaster = {
    id: sanitizeId(b.id, 'emp'),
    employeeCode: String(b.employeeCode ?? '').trim().slice(0, 32),
    name: String(b.name ?? '').trim().slice(0, 120),
    mobile: String(b.mobile ?? '').trim().slice(0, 32),
    department: String(b.department ?? 'Site Operations').trim().slice(0, 80),
    designation: String(b.designation ?? 'Engineer').trim().slice(0, 80),
    project: String(b.project ?? 'EKK Foxconn Project').trim().slice(0, 100),
    shiftId: String(b.shiftId ?? 'shift_day_gen').trim().slice(0, 64),
    active: b.active !== false,
    hasRegisteredPhoto: Boolean(b.hasRegisteredPhoto),
    monthlySalaryConfidential: salaryVal,
  };

  db.prepare(
    `INSERT OR REPLACE INTO employees
      (id, employee_code, name, mobile_enc, department, designation, project, shift_id, active, has_registered_photo, salary_enc)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    item.id,
    item.employeeCode,
    item.name,
    encryptField(item.mobile),
    item.department,
    item.designation,
    item.project,
    item.shiftId,
    item.active ? 1 : 0,
    item.hasRegisteredPhoto ? 1 : 0,
    salaryVal !== undefined ? encryptField(String(salaryVal)) : null
  );
  return item;
}

export function upsertEmployeeEvent(raw: unknown): EmployeeAttendanceEvent {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const id = sanitizeId(b.id, 'eev');
  const shiftDate = safeDateStr(b.shiftDate);
  const event: EmployeeAttendanceEvent = {
    id,
    employeeId: String(b.employeeId ?? '').trim().slice(0, 128),
    employeeCode: String(b.employeeCode ?? '').trim().slice(0, 32),
    employeeName: String(b.employeeName ?? '').trim().slice(0, 120),
    shiftId: String(b.shiftId ?? 'shift_day_gen').trim().slice(0, 64),
    shiftDate,
    checkInTime: String(b.checkInTime ?? '').slice(0, 40),
    checkOutTime: String(b.checkOutTime ?? '').slice(0, 40),
    checkInLat: safeNum(b.checkInLat, 0, -90, 90),
    checkInLng: safeNum(b.checkInLng, 0, -180, 180),
    checkInAccuracyMeters: safeNum(b.checkInAccuracyMeters, 0, 0, 50_000),
    checkOutLat: safeNum(b.checkOutLat, 0, -90, 90),
    checkOutLng: safeNum(b.checkOutLng, 0, -180, 180),
    checkOutAccuracyMeters: safeNum(b.checkOutAccuracyMeters, 0, 0, 50_000),
    distanceMeters: safeNum(b.distanceMeters, 0, 0, 500_000),
    geofenceStatus:
      b.geofenceStatus === 'Outside' || b.geofenceStatus === 'Poor GPS' ? b.geofenceStatus : 'Inside',
    spoofingFlag: Boolean(b.spoofingFlag),
    exceptionFlag: Boolean(b.exceptionFlag),
    exceptionReason: String(b.exceptionReason ?? '').slice(0, 400),
    livePhotoKey: b.livePhotoKey ? String(b.livePhotoKey).slice(0, 160) : undefined,
    hasLivePhoto: Boolean(b.hasLivePhoto),
    status: (['Open Shift', 'Completed', 'Leave', 'Pending HR', 'HR Approved', 'Rejected'].includes(
      String(b.status)
    )
      ? b.status
      : 'Open Shift') as EmployeeAttendanceEvent['status'],
    workingHours: safeNum(b.workingHours, 0, 0, 15),
    hrRemarks: String(b.hrRemarks ?? '').slice(0, 400),
    approvedBy: String(b.approvedBy ?? '').slice(0, 100),
    createdAt: String(b.createdAt ?? new Date().toISOString()).slice(0, 40),
  };

  db.prepare(
    `INSERT OR REPLACE INTO employee_events
      (id, employee_id, shift_date, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?)`
  ).run(event.id, event.employeeId, event.shiftDate, JSON.stringify(event), event.createdAt);
  return event;
}

export function upsertLabourer(raw: unknown): LabourMaster {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const id = sanitizeId(b.id, 'lb');
  const existing = db.prepare('SELECT aadhar_enc FROM labourers WHERE id = ?').get(id) as
    | { aadhar_enc?: string | null }
    | undefined;

  const catRaw = String(b.category ?? 'Skilled');
  const category: LabourCategory =
    catRaw === 'Semi-skilled' || catRaw === 'Unskilled' ? catRaw : 'Skilled';

  const incomingAadhaar = typeof b.aadharNumber === 'string' ? b.aadharNumber.trim() : '';
  let aadharEnc: string | null = existing?.aadhar_enc ?? null;
  let maskedAadhaar: string | undefined = aadharEnc ? maskAadhaar(decryptField(aadharEnc)) || undefined : undefined;

  if (incomingAadhaar && !isMaskedAadhaar(incomingAadhaar)) {
    const digits = normalizeAadhaarDigits(incomingAadhaar);
    if (isValidAadhaarDigits(digits)) {
      aadharEnc = encryptField(digits);
      maskedAadhaar = maskAadhaar(digits);
    }
  }

  const billingType: 'NMR' | 'RATE' = b.billingType === 'RATE' ? 'RATE' : 'NMR';

  const item: LabourMaster = {
    id,
    labourCode: String(b.labourCode ?? '').trim().slice(0, 32),
    name: String(b.name ?? '').trim().slice(0, 120),
    contractorId: String(b.contractorId ?? '').trim().slice(0, 128),
    category,
    designation: String(b.designation ?? 'Mason').trim().slice(0, 80),
    billingType,
    mobile: b.mobile ? String(b.mobile).trim().slice(0, 32) : undefined,
    aadharNumber: maskedAadhaar,
    joiningDate: safeDateStr(b.joiningDate),
    hasReferencePhoto: Boolean(b.hasReferencePhoto),
    active: b.active !== false,
  };

  db.prepare(
    `INSERT OR REPLACE INTO labourers
      (id, labour_code, name, contractor_id, category, designation, billing_type, mobile_enc, aadhar_enc, joining_date, has_reference_photo, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    item.id,
    item.labourCode,
    item.name,
    item.contractorId,
    item.category,
    item.designation,
    billingType,
    item.mobile ? encryptField(item.mobile) : null,
    aadharEnc,
    item.joiningDate,
    item.hasReferencePhoto ? 1 : 0,
    item.active ? 1 : 0
  );
  return item;
}

export function toggleLabourerActive(id: string): LabourMaster | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM labourers WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  const nextActive = !Boolean(row.active);
  db.prepare('UPDATE labourers SET active = ? WHERE id = ?').run(nextActive ? 1 : 0, id);
  return {
    id: String(row.id),
    labourCode: String(row.labour_code),
    name: String(row.name),
    contractorId: String(row.contractor_id),
    category: String(row.category) as LabourCategory,
    designation: String(row.designation),
    billingType: String(row.billing_type) === 'RATE' ? 'RATE' : 'NMR',
    mobile: row.mobile_enc ? decryptField(String(row.mobile_enc)) || undefined : undefined,
    aadharNumber: row.aadhar_enc ? maskAadhaar(decryptField(String(row.aadhar_enc))) || undefined : undefined,
    joiningDate: String(row.joining_date),
    hasReferencePhoto: Boolean(row.has_reference_photo),
    active: nextActive,
  };
}

function sanitizeAllowedBuildingsList(raw: unknown): AllowedBuilding[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<string>(ALLOWED_BUILDINGS);
  return Array.from(
    new Set(raw.map((x) => String(x).trim().toUpperCase()).filter((x) => valid.has(x)))
  ) as AllowedBuilding[];
}

export function upsertEngineer(raw: unknown): EngineerAssignment {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const item: EngineerAssignment = {
    id: sanitizeId(b.id, 'eng'),
    engineerName: String(b.engineerName ?? '').trim().slice(0, 100) || 'Site Engineer',
    engineerEmail: String(b.engineerEmail ?? '').trim().slice(0, 120),
    buildings: sanitizeAllowedBuildingsList(b.buildings),
    delegatedBuildings: sanitizeAllowedBuildingsList(b.delegatedBuildings),
    delegatedUntil: b.delegatedUntil ? String(b.delegatedUntil).slice(0, 32) : undefined,
  };

  db.prepare(
    `INSERT OR REPLACE INTO engineers
      (id, engineer_name, engineer_email, buildings_json, delegated_buildings_json, delegated_until)
      VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    item.id,
    item.engineerName,
    item.engineerEmail,
    JSON.stringify(item.buildings),
    JSON.stringify(item.delegatedBuildings),
    item.delegatedUntil ?? null
  );
  return item;
}

export function getDlrById(id: string): DlrSubmission | null {
  const db = getDb();
  const row = db.prepare('SELECT payload_json FROM dlr_submissions WHERE id = ?').get(id) as
    | { payload_json: string }
    | undefined;
  if (!row) return null;
  return safeJsonParse<DlrSubmission | null>(row.payload_json, null);
}

export function listDlrByContractorBuilding(contractorId: string, building: string): DlrSubmission[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT payload_json FROM dlr_submissions WHERE contractor_id = ? AND building = ?')
    .all(contractorId, building) as Array<{ payload_json: string }>;
  return rows
    .map((r) => safeJsonParse<DlrSubmission | null>(r.payload_json, null))
    .filter((x): x is DlrSubmission => Boolean(x));
}

export function getShiftDefinitions(): Array<{
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
}> {
  const db = getDb();
  const rows = db.prepare('SELECT data_json FROM shifts').all() as Array<{ data_json: string }>;
  const list = rows
    .map((r) => safeJsonParse<{ id: string; name: string; startTime: string; endTime: string; crossesMidnight: boolean } | null>(r.data_json, null))
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
  return list.length > 0 ? list : INITIAL_ATTENDANCE_STATE.shifts;
}

const VALID_SUB_STATUSES = new Set<SubmissionStatus>([
  'Draft',
  'Submitted',
  'Verified',
  'Returned',
  'HR Approved',
  'Rejected',
]);

export function upsertDlrSubmission(raw: unknown): DlrSubmission | null {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const building = normalizeBuildingCode(String(b.building ?? ''));
  if (!building) return null;

  const labourIds = Array.isArray(b.labourIds)
    ? Array.from(new Set(b.labourIds.map((x) => String(x).trim()).filter(Boolean)))
    : [];
  if (labourIds.length === 0) return null;

  const rawMarks = (b.marks && typeof b.marks === 'object' ? b.marks : {}) as Record<string, unknown>;
  const marks: Record<string, LabourMark> = {};
  for (const lid of labourIds) {
    const m = (rawMarks[lid] && typeof rawMarks[lid] === 'object' ? rawMarks[lid] : {}) as Record<
      string,
      unknown
    >;
    const vStatus =
      m.verificationStatus === 'Absent' || m.verificationStatus === 'Needs Correction'
        ? m.verificationStatus
        : 'Present';
    marks[lid] = {
      labourId: lid,
      verificationStatus: vStatus,
      actualDesignation: m.actualDesignation ? String(m.actualDesignation).slice(0, 80) : undefined,
      remarks: String(m.remarks ?? '').slice(0, 300),
      inTime: m.inTime !== undefined && m.inTime !== null ? String(m.inTime).trim().slice(0, 8) : '',
      outTime: m.outTime !== undefined && m.outTime !== null ? String(m.outTime).trim().slice(0, 8) : '',
      approvedHours: safeNum(m.approvedHours, 0, 0, 15),
    };
  }

  const statusRaw = String(b.status ?? 'Submitted') as SubmissionStatus;
  const status: SubmissionStatus = VALID_SUB_STATUSES.has(statusRaw) ? statusRaw : 'Submitted';

  const rawPhotoKeys = Array.isArray(b.photoKeys)
    ? b.photoKeys.map((k) => String(k || '').trim().slice(0, 160)).filter(Boolean).slice(0, 200)
    : [];
  const primaryPhotoKey = b.photoKey
    ? String(b.photoKey).trim().slice(0, 160)
    : rawPhotoKeys[0] || undefined;
  const photoKeys = rawPhotoKeys.length > 0 ? rawPhotoKeys : primaryPhotoKey ? [primaryPhotoKey] : undefined;

  const sub: DlrSubmission = {
    id: sanitizeId(b.id, 'dlr'),
    attendanceDate: safeDateStr(b.attendanceDate),
    session: b.session === 'Evening' ? 'Evening' : 'Morning',
    contractorId: String(b.contractorId ?? '').trim().slice(0, 128),
    building,
    shiftId: String(b.shiftId ?? 'shift_day_gen').trim().slice(0, 64),
    labourIds,
    marks,
    photoKey: primaryPhotoKey,
    photoKeys,
    hasGroupPhoto: Boolean(b.hasGroupPhoto || (photoKeys && photoKeys.length > 0)),
    submittedBy: String(b.submittedBy ?? '').slice(0, 100),
    submittedByRole: (b.submittedByRole || 'Subcontractor') as UserRole,
    submittedAt: String(b.submittedAt ?? new Date().toISOString()).slice(0, 40),
    isLate: Boolean(b.isLate),
    status,
    verifiedBy: String(b.verifiedBy ?? '').slice(0, 100),
    verifiedAt: String(b.verifiedAt ?? '').slice(0, 40),
    engineerRemarks: String(b.engineerRemarks ?? '').slice(0, 500),
    hrApprovedBy: String(b.hrApprovedBy ?? '').slice(0, 100),
    hrApprovedAt: String(b.hrApprovedAt ?? '').slice(0, 40),
    hrRemarks: String(b.hrRemarks ?? '').slice(0, 500),
    correctionReason: String(b.correctionReason ?? '').slice(0, 500),
    geofenceStatus:
      b.geofenceStatus === 'Inside' || b.geofenceStatus === 'Outside' || b.geofenceStatus === 'Poor GPS'
        ? b.geofenceStatus
        : undefined,
    geofenceDistanceMeters:
      b.geofenceDistanceMeters !== undefined ? safeNum(b.geofenceDistanceMeters, 0, 0, 500_000) : undefined,
    geofenceAccuracyMeters:
      b.geofenceAccuracyMeters !== undefined ? safeNum(b.geofenceAccuracyMeters, 0, 0, 50_000) : undefined,
    geofenceLat: b.geofenceLat !== undefined ? safeNum(b.geofenceLat, 0, -90, 90) : undefined,
    geofenceLng: b.geofenceLng !== undefined ? safeNum(b.geofenceLng, 0, -180, 180) : undefined,
    geofenceCheckedAt: b.geofenceCheckedAt ? String(b.geofenceCheckedAt).slice(0, 40) : undefined,
    offlineSyncStatus:
      b.offlineSyncStatus === 'queued' ||
      b.offlineSyncStatus === 'synced' ||
      b.offlineSyncStatus === 'conflict'
        ? b.offlineSyncStatus
        : undefined,
    floorLevel: b.floorLevel ? String(b.floorLevel).trim().slice(0, 48) : undefined,
    gridRef: b.gridRef ? String(b.gridRef).trim().toUpperCase().slice(0, 32) : undefined,
    workBillingMode:
      b.workBillingMode === 'NMR' || b.workBillingMode === 'RATE' ? b.workBillingMode : undefined,
    workActivity: b.workActivity ? String(b.workActivity).trim().slice(0, 120) : undefined,
    workOutputQty: b.workOutputQty !== undefined ? safeNum(b.workOutputQty, 0, 0, 1_000_000) : undefined,
    workOutputUnit: b.workOutputUnit ? String(b.workOutputUnit).trim().slice(0, 24) : undefined,
    workRemarks: b.workRemarks ? String(b.workRemarks).trim().slice(0, 400) : undefined,
    materialShift: sanitizeMaterialShift(b.materialShift),
    workItems: sanitizeWorkItems(b.workItems),
    eveningPhotoKeys: Array.isArray(b.eveningPhotoKeys)
      ? b.eveningPhotoKeys.map((k) => String(k || '').trim().slice(0, 160)).filter(Boolean).slice(0, 200)
      : b.session === 'Evening' && photoKeys
        ? photoKeys
        : undefined,
    attendancePhase:
      b.attendancePhase === 'Check-In' || b.attendancePhase === 'Check-Out'
        ? b.attendancePhase
        : undefined,
    photoCapturedHhMm:
      typeof b.photoCapturedHhMm === 'string' && /^\d{1,2}:\d{2}$/.test(b.photoCapturedHhMm.trim())
        ? b.photoCapturedHhMm.trim().slice(0, 5)
        : undefined,
    locationMeta:
      b.locationMeta && typeof b.locationMeta === 'object'
        ? {
            village: (b.locationMeta as Record<string, unknown>).village
              ? String((b.locationMeta as Record<string, unknown>).village).trim().slice(0, 80)
              : undefined,
            postOffice: (b.locationMeta as Record<string, unknown>).postOffice
              ? String((b.locationMeta as Record<string, unknown>).postOffice).trim().slice(0, 80)
              : undefined,
            district: (b.locationMeta as Record<string, unknown>).district
              ? String((b.locationMeta as Record<string, unknown>).district).trim().slice(0, 80)
              : undefined,
            state: (b.locationMeta as Record<string, unknown>).state
              ? String((b.locationMeta as Record<string, unknown>).state).trim().slice(0, 80)
              : undefined,
            postcode: (b.locationMeta as Record<string, unknown>).postcode
              ? String((b.locationMeta as Record<string, unknown>).postcode).trim().slice(0, 16)
              : undefined,
            formatted: (b.locationMeta as Record<string, unknown>).formatted
              ? String((b.locationMeta as Record<string, unknown>).formatted).trim().slice(0, 240)
              : undefined,
          }
        : undefined,
  };

  const multiSummary = sub.workItems && sub.workItems.length > 0
    ? formatMultiWorkSummary(sub.workItems, sub.building)
    : '';
  const workSummary =
    multiSummary ||
    formatWorkSummary({
      workActivity: sub.workActivity,
      workOutputQty: sub.workOutputQty,
      workOutputUnit: sub.workOutputUnit,
      building: sub.building,
      floorLevel: sub.floorLevel,
      gridRef: sub.gridRef,
      materialShift: sub.materialShift,
    });
  sub.workSummary = workSummary || (b.workSummary ? String(b.workSummary).trim().slice(0, 1200) : undefined);

  const workJsonPayload = JSON.stringify({
    floorLevel: sub.floorLevel,
    gridRef: sub.gridRef,
    workBillingMode: sub.workBillingMode,
    workActivity: sub.workActivity,
    workOutputQty: sub.workOutputQty,
    workOutputUnit: sub.workOutputUnit,
    workRemarks: sub.workRemarks,
    materialShift: sub.materialShift,
    workItems: sub.workItems,
    workSummary: sub.workSummary,
  });

  db.prepare(
    `INSERT OR REPLACE INTO dlr_submissions
      (id, attendance_date, session, contractor_id, building, status, work_type, work_summary, work_json, payload_json, submitted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    sub.id,
    sub.attendanceDate,
    sub.session,
    sub.contractorId,
    sub.building,
    sub.status,
    sub.workItems?.length
      ? sub.workItems.map((w) => w.workActivity).filter(Boolean).join(', ').slice(0, 240)
      : sub.workActivity || (sub.materialShift ? 'Material Shifting' : null),
    sub.workSummary || null,
    sub.workActivity || sub.materialShift || sub.gridRef || (sub.workItems && sub.workItems.length > 0) ? workJsonPayload : null,
    JSON.stringify(sub),
    sub.submittedAt
  );

  syncDlrWorkEntryRow(sub, sub.verifiedBy || sub.submittedBy);
  return sub;
}

const VALID_SHIFT_METHODS = new Set<MaterialShiftMethod>(['Headload', 'Trolley', 'Lift', 'Crane']);

function sanitizeMaterialShift(raw: unknown): MaterialShiftDetails | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = stripDangerousKeys(raw as Record<string, unknown>);
  const fromLocation = String(o.fromLocation ?? '').trim().slice(0, 64);
  const toLocation = String(o.toLocation ?? '').trim().slice(0, 64);
  const materialName = String(o.materialName ?? '').trim().slice(0, 80);
  if (!fromLocation && !toLocation && !materialName) return undefined;
  const methodRaw = String(o.method ?? 'Headload') as MaterialShiftMethod;
  return {
    fromLocation,
    toLocation,
    materialName,
    qty: safeNum(o.qty, 0, 0, 1_000_000),
    unit: String(o.unit ?? 'bags').trim().slice(0, 24) || 'bags',
    method: VALID_SHIFT_METHODS.has(methodRaw) ? methodRaw : 'Headload',
  };
}

function sanitizeWorkItems(raw: unknown): DlrWorkItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: DlrWorkItem[] = [];
  for (let i = 0; i < Math.min(raw.length, 30); i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const o = stripDangerousKeys(item as Record<string, unknown>);
    const materialShift = sanitizeMaterialShift(o.materialShift);
    const workActivity = String(o.workActivity ?? '').trim().slice(0, 120);
    const gridRef = o.gridRef ? String(o.gridRef).trim().toUpperCase().slice(0, 32) : undefined;
    if (!workActivity && !materialShift && !gridRef) continue;
    const qty = o.workOutputQty !== undefined ? safeNum(o.workOutputQty, 0, 0, 1_000_000) : undefined;
    out.push({
      id: String(o.id ?? `wi_${i + 1}`).trim().slice(0, 64) || `wi_${i + 1}`,
      floorLevel: o.floorLevel ? String(o.floorLevel).trim().slice(0, 48) : undefined,
      gridRef,
      workBillingMode: o.workBillingMode === 'NMR' || o.workBillingMode === 'RATE' ? o.workBillingMode : undefined,
      workActivity: workActivity || (materialShift ? 'Material Shifting' : 'General Work'),
      workOutputQty: qty && qty > 0 ? qty : undefined,
      workOutputUnit: o.workOutputUnit ? String(o.workOutputUnit).trim().slice(0, 24) : undefined,
      workRemarks: o.workRemarks ? String(o.workRemarks).trim().slice(0, 400) : undefined,
      materialShift,
    });
  }
  return out.length > 0 ? out : undefined;
}

function syncDlrWorkEntryRow(sub: DlrSubmission, recordedBy: string): DlrWorkEntry | null {
  const db = getDb();
  const hasWork = Boolean(
    sub.workActivity?.trim() ||
      sub.materialShift ||
      sub.gridRef?.trim() ||
      (sub.workItems && sub.workItems.length > 0)
  );
  const entryId = `wrk_${sub.id}`;

  if (!hasWork) {
    db.prepare('DELETE FROM dlr_work_entries WHERE id = ?').run(entryId);
    return null;
  }

  const nowIso = new Date().toISOString();
  const workActivity = sub.workActivity?.trim() || (sub.materialShift ? 'Material Shifting' : 'General Work');
  const workSummary =
    sub.workSummary ||
    formatWorkSummary({
      workActivity,
      workOutputQty: sub.workOutputQty,
      workOutputUnit: sub.workOutputUnit,
      building: sub.building,
      floorLevel: sub.floorLevel,
      gridRef: sub.gridRef,
      materialShift: sub.materialShift,
    }) ||
    workActivity;

  const photoKeys = Array.from(
    new Set([
      ...(sub.eveningPhotoKeys ?? []),
      ...(sub.photoKeys ?? []),
      ...(sub.photoKey ? [sub.photoKey] : []),
    ])
  ).slice(0, 200);

  const entry: DlrWorkEntry = {
    id: entryId,
    dlrId: sub.id,
    attendanceDate: sub.attendanceDate,
    session: sub.session,
    contractorId: sub.contractorId,
    building: sub.building,
    floorLevel: sub.floorLevel,
    gridRef: sub.gridRef,
    workBillingMode: sub.workBillingMode,
    workActivity,
    qty: sub.materialShift?.qty ?? sub.workOutputQty,
    unit: sub.materialShift?.unit ?? sub.workOutputUnit,
    materialShift: sub.materialShift,
    workSummary,
    workRemarks: sub.workRemarks,
    photoKeys,
    recordedBy: String(recordedBy || 'Site Engineer').slice(0, 100),
    updatedAt: nowIso,
  };

  db.prepare(
    `INSERT OR REPLACE INTO dlr_work_entries
      (id, dlr_id, attendance_date, session, contractor_id, building, floor_level, grid_ref, work_billing_mode,
       work_activity, qty, unit, material_name, from_location, to_location, shift_method, work_summary,
       work_remarks, photo_keys_json, recorded_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id,
    entry.dlrId,
    entry.attendanceDate,
    entry.session,
    entry.contractorId,
    entry.building,
    entry.floorLevel ?? null,
    entry.gridRef ?? null,
    entry.workBillingMode ?? null,
    entry.workActivity,
    entry.qty ?? null,
    entry.unit ?? null,
    entry.materialShift?.materialName ?? null,
    entry.materialShift?.fromLocation ?? null,
    entry.materialShift?.toLocation ?? null,
    entry.materialShift?.method ?? null,
    entry.workSummary,
    entry.workRemarks ?? null,
    JSON.stringify(entry.photoKeys),
    entry.recordedBy,
    entry.updatedAt
  );
  return entry;
}

export function updateDlrWorkDetails(
  dlrId: string,
  rawWork: unknown,
  actorName: string
): { submission: DlrSubmission; workEntry: DlrWorkEntry | null } | null {
  const existing = getDlrById(dlrId);
  if (!existing) return null;
  const b = stripDangerousKeys((rawWork && typeof rawWork === 'object' ? rawWork : {}) as Record<string, unknown>);
  const materialShift = sanitizeMaterialShift(b.materialShift);
  const workActivity = b.workActivity !== undefined ? String(b.workActivity).trim().slice(0, 120) : existing.workActivity;
  const workOutputQty =
    b.workOutputQty !== undefined ? safeNum(b.workOutputQty, 0, 0, 1_000_000) : existing.workOutputQty;
  const workOutputUnit =
    b.workOutputUnit !== undefined ? String(b.workOutputUnit).trim().slice(0, 24) : existing.workOutputUnit;
  const floorLevel = b.floorLevel !== undefined ? String(b.floorLevel).trim().slice(0, 48) : existing.floorLevel;
  const gridRef = b.gridRef !== undefined ? String(b.gridRef).trim().toUpperCase().slice(0, 32) : existing.gridRef;
  const workBillingMode =
    b.workBillingMode === 'NMR' || b.workBillingMode === 'RATE'
      ? b.workBillingMode
      : existing.workBillingMode;
  const workRemarks = b.workRemarks !== undefined ? String(b.workRemarks).trim().slice(0, 400) : existing.workRemarks;
  const workItems = b.workItems !== undefined ? sanitizeWorkItems(b.workItems) : existing.workItems;
  const eveningPhotoKeys = Array.isArray(b.eveningPhotoKeys)
    ? b.eveningPhotoKeys.map((k) => String(k || '').trim().slice(0, 160)).filter(Boolean).slice(0, 200)
    : existing.eveningPhotoKeys;

  const primaryItem = workItems?.[0];
  const effectiveActivity = primaryItem?.workActivity ?? workActivity;
  const effectiveFloor = primaryItem?.floorLevel ?? floorLevel;
  const effectiveGrid = primaryItem?.gridRef ?? gridRef;
  const effectiveQty = primaryItem?.workOutputQty ?? workOutputQty;
  const effectiveUnit = primaryItem?.workOutputUnit ?? workOutputUnit;
  const effectiveShift = primaryItem?.materialShift ?? materialShift;
  const effectiveBillingMode = primaryItem?.workBillingMode ?? workBillingMode;

  const workSummary =
    (workItems && workItems.length > 0 ? formatMultiWorkSummary(workItems, existing.building) : '') ||
    formatWorkSummary({
      workActivity: effectiveActivity,
      workOutputQty: effectiveQty,
      workOutputUnit: effectiveUnit,
      building: existing.building,
      floorLevel: effectiveFloor,
      gridRef: effectiveGrid,
      materialShift: effectiveShift,
    });

  const updated: DlrSubmission = {
    ...existing,
    floorLevel: effectiveFloor,
    gridRef: effectiveGrid,
    workBillingMode: effectiveBillingMode,
    workActivity: effectiveActivity,
    workOutputQty: effectiveQty && effectiveQty > 0 ? effectiveQty : undefined,
    workOutputUnit: effectiveUnit,
    workRemarks,
    materialShift: effectiveShift,
    workItems,
    eveningPhotoKeys,
    workSummary: workSummary || undefined,
  };

  const saved = upsertDlrSubmission(updated);
  if (!saved) return null;
  const workEntry = syncDlrWorkEntryRow(saved, actorName);
  return { submission: saved, workEntry };
}

function mapRowToWorkEntry(r: Record<string, unknown>): DlrWorkEntry {
  const matName = r.material_name ? String(r.material_name) : '';
  const fromLoc = r.from_location ? String(r.from_location) : '';
  const toLoc = r.to_location ? String(r.to_location) : '';
  const shiftMethod = r.shift_method ? (String(r.shift_method) as MaterialShiftMethod) : 'Headload';
  const materialShift: MaterialShiftDetails | undefined =
    matName || fromLoc || toLoc
      ? {
          materialName: matName,
          fromLocation: fromLoc,
          toLocation: toLoc,
          qty: Number(r.qty ?? 0),
          unit: String(r.unit ?? 'bags'),
          method: VALID_SHIFT_METHODS.has(shiftMethod) ? shiftMethod : 'Headload',
        }
      : undefined;

  return {
    id: String(r.id),
    dlrId: String(r.dlr_id),
    attendanceDate: String(r.attendance_date),
    session: String(r.session) === 'Evening' ? 'Evening' : 'Morning',
    contractorId: String(r.contractor_id),
    building: String(r.building),
    floorLevel: r.floor_level ? String(r.floor_level) : undefined,
    gridRef: r.grid_ref ? String(r.grid_ref) : undefined,
    workBillingMode:
      r.work_billing_mode === 'NMR' || r.work_billing_mode === 'RATE'
        ? (String(r.work_billing_mode) as 'NMR' | 'RATE')
        : undefined,
    workActivity: String(r.work_activity),
    qty: r.qty !== null && r.qty !== undefined ? Number(r.qty) : undefined,
    unit: r.unit ? String(r.unit) : undefined,
    materialShift,
    workSummary: String(r.work_summary),
    workRemarks: r.work_remarks ? String(r.work_remarks) : undefined,
    photoKeys: safeJsonParse<string[]>(r.photo_keys_json, []),
    recordedBy: String(r.recorded_by),
    updatedAt: String(r.updated_at),
  };
}

export function listWorkEntriesForActor(actor: PublicUserAccount, attendanceDate?: string): DlrWorkEntry[] {
  if (actor.role === 'Employee') return [];
  const isSubcontractor = actor.role === 'Subcontractor';
  if (isSubcontractor && !actor.contractorId) return [];
  const isScopedEngineer = actor.role === 'Site Engineer' || actor.role === 'Foreman';
  const allowedBuildings = new Set([...actor.assignedBuildings, ...actor.delegatedBuildings]);

  const db = getDb();
  const rows = attendanceDate
    ? (db
        .prepare(
          'SELECT * FROM dlr_work_entries WHERE attendance_date = ? ORDER BY attendance_date DESC, updated_at DESC'
        )
        .all(attendanceDate) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM dlr_work_entries ORDER BY attendance_date DESC, updated_at DESC LIMIT 500')
        .all() as Array<Record<string, unknown>>);

  return rows.map(mapRowToWorkEntry).filter((entry) => {
    if (isSubcontractor) return entry.contractorId === actor.contractorId;
    if (isScopedEngineer && allowedBuildings.size > 0) return allowedBuildings.has(entry.building as AllowedBuilding);
    return true;
  });
}

export function upsertEarlyExit(raw: unknown): EarlyExitEvent | null {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const building = normalizeBuildingCode(String(b.building ?? ''));
  const labourId = String(b.labourId ?? '').trim().slice(0, 128);
  const exitTime = String(b.exitTime ?? '').trim().slice(0, 8);
  if (!building || !labourId || !exitTime) return null;

  const event: EarlyExitEvent = {
    id: sanitizeId(b.id, 'ex'),
    attendanceDate: safeDateStr(b.attendanceDate),
    labourId,
    contractorId: String(b.contractorId ?? '').trim().slice(0, 128),
    building,
    exitTime,
    returnTime: String(b.returnTime ?? '').trim().slice(0, 8),
    reason: (['Personal work', 'Medical reason', 'Contractor instruction', 'Work completed', 'Other'].includes(
      String(b.reason)
    )
      ? b.reason
      : 'Other') as EarlyExitEvent['reason'],
    recordedBy: String(b.recordedBy ?? '').slice(0, 100),
    recordedByRole: (b.recordedByRole || 'Site Engineer') as UserRole,
    corroboration: b.corroboration === 'Gate Verified' ? 'Gate Verified' : 'Authorized Manual',
    approvalStatus:
      b.approvalStatus === 'Approved' || b.approvalStatus === 'Rejected' ? b.approvalStatus : 'Pending',
    remarks: String(b.remarks ?? '').slice(0, 400),
    createdAt: String(b.createdAt ?? new Date().toISOString()).slice(0, 40),
  };

  db.prepare(
    `INSERT OR REPLACE INTO early_exits
      (id, attendance_date, labour_id, contractor_id, building, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    event.id,
    event.attendanceDate,
    event.labourId,
    event.contractorId,
    event.building,
    JSON.stringify(event),
    event.createdAt
  );
  return event;
}

export function upsertNmrRate(raw: unknown): NmrRateEntry {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const catRaw = String(b.category ?? 'Skilled');
  const category: LabourCategory =
    catRaw === 'Semi-skilled' || catRaw === 'Unskilled' ? catRaw : 'Skilled';

  const rate: NmrRateEntry = {
    id: sanitizeId(b.id, 'nmr'),
    contractorId: String(b.contractorId ?? '').trim().slice(0, 128),
    designation: String(b.designation ?? '').trim().slice(0, 80),
    category,
    hourlyRate: safeNum(b.hourlyRate, 0, 0, 50_000),
    effectiveFrom: safeDateStr(b.effectiveFrom),
    createdBy: String(b.createdBy ?? '').slice(0, 100),
    active: b.active !== false,
  };

  db.prepare(
    `INSERT OR REPLACE INTO nmr_rates
      (id, contractor_id, designation, category, hourly_rate, effective_from, created_by, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    rate.id,
    rate.contractorId,
    rate.designation,
    rate.category,
    rate.hourlyRate,
    rate.effectiveFrom,
    rate.createdBy,
    rate.active ? 1 : 0
  );
  return rate;
}

export function upsertReport(actorId: string, raw: unknown): ReportEntry | null {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const building = normalizeBuildingCode(String(b.building ?? ''));
  if (!building) return null;

  const statusRaw = String(b.status ?? 'On Track') as ReportStatus;
  const status: ReportStatus = ['On Track', 'At Risk', 'Delayed', 'Struggling'].includes(statusRaw)
    ? statusRaw
    : 'On Track';
  const now = new Date().toISOString();

  const entry: ReportEntry = {
    id: sanitizeId(b.id, 'rep'),
    ownerId: String(b.ownerId ?? actorId).slice(0, 128),
    reportType: b.reportType === 'DPR' ? 'DPR' : 'DLR',
    reportDate: safeDateStr(b.reportDate),
    inTime: b.inTime ? String(b.inTime).slice(0, 16) : '',
    outTime: b.outTime ? String(b.outTime).slice(0, 16) : '',
    building,
    workPackage: String(b.workPackage ?? 'Site Activity').trim().slice(0, 140),
    subcontractor: String(b.subcontractor ?? 'Direct Crew').trim().slice(0, 120),
    trade: String(b.trade ?? 'Civil').trim().slice(0, 80),
    plannedWorkers: Math.round(safeNum(b.plannedWorkers, 0, 0, 10_000)),
    actualWorkers: Math.round(safeNum(b.actualWorkers, 0, 0, 10_000)),
    plannedOutput: safeNum(b.plannedOutput, 0, 0, 1_000_000),
    actualOutput: safeNum(b.actualOutput, 0, 0, 1_000_000),
    yesterdayOutput: safeNum(b.yesterdayOutput, 0, 0, 1_000_000),
    unit: String(b.unit ?? 'units').trim().slice(0, 32),
    productivityPct: safeNum(b.productivityPct, 0, 0, 500),
    yesterdayProductivityPct: safeNum(b.yesterdayProductivityPct, 0, 0, 500),
    delayDays: Math.round(safeNum(b.delayDays, 0, 0, 3650)),
    delayReason: String(b.delayReason ?? '').slice(0, 400),
    status,
    notes: String(b.notes ?? '').slice(0, 1500),
    rawOcrText: String(b.rawOcrText ?? '').slice(0, 8000),
    createdAt: String(b.createdAt ?? now).slice(0, 40),
    updatedAt: now,
  };

  db.prepare(
    `INSERT OR REPLACE INTO reports
      (id, owner_id, report_date, building, subcontractor, payload_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id,
    entry.ownerId,
    entry.reportDate,
    entry.building,
    entry.subcontractor,
    JSON.stringify(entry),
    entry.updatedAt
  );
  return entry;
}

export function deleteReportById(id: string): void {
  const db = getDb();
  db.prepare('DELETE FROM reports WHERE id = ?').run(id);
}

export function upsertDrawing(actorId: string, raw: unknown): DrawingEntry | null {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const building = normalizeBuildingCode(String(b.building ?? ''));
  if (!building) return null;

  const discipline: DrawingDiscipline =
    b.discipline === 'Architectural' ? 'Architectural' : 'Structural';
  const formatRaw = String(b.format ?? 'pdf');
  const format: DrawingFormat =
    formatRaw === 'dxf' || formatRaw === 'dwg' || formatRaw === 'image' ? formatRaw : 'pdf';
  const uploadedAt = String(b.uploadedAt ?? new Date().toISOString()).slice(0, 40);

  const entry: DrawingEntry = {
    id: sanitizeId(b.id, 'dwg'),
    ownerId: String(b.ownerId ?? actorId).slice(0, 128),
    drawingNumber: String(b.drawingNumber ?? 'DWG-001').trim().slice(0, 64),
    title: String(b.title ?? 'Site Drawing').trim().slice(0, 160),
    discipline,
    building,
    revision: String(b.revision ?? 'R0').trim().slice(0, 24),
    sheetScale: String(b.sheetScale ?? 'NTS').trim().slice(0, 24),
    format,
    fileName: String(b.fileName ?? 'drawing').trim().slice(0, 160),
    mimeType: String(b.mimeType ?? 'application/pdf').trim().slice(0, 100),
    sizeBytes: Math.round(safeNum(b.sizeBytes, 0, 0, 200_000_000)),
    extractedNotes: String(b.extractedNotes ?? '').slice(0, 4000),
    isSample: Boolean(b.isSample),
    uploadedAt,
  };

  db.prepare(
    `INSERT OR REPLACE INTO drawings
      (id, owner_id, building, discipline, payload_json, uploaded_at)
      VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id,
    entry.ownerId,
    entry.building,
    entry.discipline,
    JSON.stringify(entry),
    entry.uploadedAt
  );
  return entry;
}

export function deleteDrawingById(id: string): void {
  const db = getDb();
  db.prepare('DELETE FROM drawings WHERE id = ?').run(id);
}

export function upsertPhotoMeta(actorId: string, raw: unknown): ProgressPhotoEntry | null {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const building = normalizeBuildingCode(String(b.building ?? ''));
  if (!building) return null;
  const now = new Date().toISOString();

  const entry: ProgressPhotoEntry = {
    id: sanitizeId(b.id, 'pho'),
    ownerId: String(b.ownerId ?? actorId).slice(0, 128),
    title: String(b.title ?? 'Site Progress Milestone').trim().slice(0, 160),
    building,
    floorLevel: String(b.floorLevel ?? 'Ground').trim().slice(0, 48),
    zone: String(b.zone ?? '').trim().slice(0, 80),
    trade: String(b.trade ?? 'Civil').trim().slice(0, 64),
    subcontractor: String(b.subcontractor ?? 'Direct Crew').trim().slice(0, 120),
    workPackage: String(b.workPackage ?? '').trim().slice(0, 140),
    beforeDate: safeDateStr(b.beforeDate),
    afterDate: safeDateStr(b.afterDate),
    linkedReportId: b.linkedReportId ? String(b.linkedReportId).slice(0, 128) : '',
    beforeCaption: String(b.beforeCaption ?? '').slice(0, 600),
    afterCaption: String(b.afterCaption ?? '').slice(0, 600),
    beforeSampleUrl:
      typeof b.beforeSampleUrl === 'string' && !b.beforeSampleUrl.startsWith('data:')
        ? b.beforeSampleUrl.slice(0, 260)
        : undefined,
    afterSampleUrl:
      typeof b.afterSampleUrl === 'string' && !b.afterSampleUrl.startsWith('data:')
        ? b.afterSampleUrl.slice(0, 260)
        : undefined,
    hasLocalBeforeBlob: Boolean(b.hasLocalBeforeBlob),
    hasLocalAfterBlob: Boolean(b.hasLocalAfterBlob),
    completionPct: Math.round(safeNum(b.completionPct, 0, 0, 100)),
    createdAt: String(b.createdAt ?? now).slice(0, 40),
    updatedAt: now,
  };

  db.prepare(
    `INSERT OR REPLACE INTO photos
      (id, owner_id, building, payload_json, updated_at)
      VALUES (?, ?, ?, ?, ?)`
  ).run(entry.id, entry.ownerId, entry.building, JSON.stringify(entry), entry.updatedAt);
  return entry;
}

export function deletePhotoById(id: string): void {
  const db = getDb();
  db.prepare('DELETE FROM photos WHERE id = ?').run(id);
}

const VALID_SNAG_CATS = new Set<SnagCategory>(['Finishes', 'MEP', 'Doors', 'Grano', 'Facade', 'Civil']);
const VALID_SNAG_SEVS = new Set<SnagSeverity>(['Critical', 'Major', 'Minor']);
const VALID_SNAG_STATUSES = new Set<SnagStatus>(['Open', 'Rectified', 'Contractor Signed', 'Client Closed']);

export function upsertSnag(actorId: string, raw: unknown): SnagItem | null {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const building = normalizeBuildingCode(String(b.building ?? ''));
  if (!building) return null;
  const now = new Date().toISOString();

  const item: SnagItem = {
    id: sanitizeId(b.id, 'sng'),
    ownerId: String(b.ownerId ?? actorId).slice(0, 128),
    snagCode: String(b.snagCode ?? `SN-${building}`).trim().slice(0, 32),
    building,
    floorLevel: String(b.floorLevel ?? 'Level 1').trim().slice(0, 48),
    location: String(b.location ?? building).trim().slice(0, 120),
    category: VALID_SNAG_CATS.has(b.category as SnagCategory) ? (b.category as SnagCategory) : 'Finishes',
    severity: VALID_SNAG_SEVS.has(b.severity as SnagSeverity) ? (b.severity as SnagSeverity) : 'Major',
    status: VALID_SNAG_STATUSES.has(b.status as SnagStatus) ? (b.status as SnagStatus) : 'Open',
    title: String(b.title ?? 'Handover Punch Item').trim().slice(0, 160),
    description: String(b.description ?? '').slice(0, 1000),
    subcontractor: String(b.subcontractor ?? 'Direct Crew').trim().slice(0, 120),
    targetDate: safeDateStr(b.targetDate),
    linkedDprDate: safeDateStr(b.linkedDprDate),
    signedOffBy: String(b.signedOffBy ?? '').slice(0, 120),
    signedOffAt: String(b.signedOffAt ?? '').slice(0, 32),
    resolutionNotes: String(b.resolutionNotes ?? '').slice(0, 1000),
    createdAt: String(b.createdAt ?? now).slice(0, 40),
    updatedAt: now,
  };

  db.prepare(
    `INSERT OR REPLACE INTO snags
      (id, owner_id, building, status, payload_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)`
  ).run(item.id, item.ownerId, item.building, item.status, JSON.stringify(item), item.updatedAt);
  return item;
}

export function deleteSnagById(id: string): void {
  const db = getDb();
  db.prepare('DELETE FROM snags WHERE id = ?').run(id);
}

const VALID_RAB_STATUS = new Set<RabBillStatus>([
  'Draft',
  'Engineer Signed',
  'Submitted',
  'Revision Required',
  'Certified',
]);

export function upsertRabBill(raw: unknown): RabBill | null {
  const db = getDb();
  const b = stripDangerousKeys((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const building = normalizeBuildingCode(String(b.building ?? ''));
  const billNumber = String(b.billNumber ?? '').trim().slice(0, 64);
  if (!building || !billNumber) return null;

  const now = new Date().toISOString();
  const statusRaw = String(b.status ?? 'Draft') as RabBillStatus;
  const lineItems: RabLineItem[] = Array.isArray(b.lineItems) ? (b.lineItems as RabLineItem[]) : [];
  const markedGrids: MarkedGridRegion[] = Array.isArray(b.markedGrids)
    ? (b.markedGrids as MarkedGridRegion[])
    : [];

  const measurementSheet: RabMeasurementRow[] = Array.isArray(b.measurementSheet)
    ? (b.measurementSheet as Array<Record<string, unknown>>).map((m, idx) => {
        const nos = safeNum(m.nos, 1, 0, 100_000);
        const length = safeNum(m.length, 0, 0, 100_000);
        const breadth = safeNum(m.breadth, 0, 0, 100_000);
        const height = safeNum(m.height, 1, 0, 100_000);
        const deductions = safeNum(m.deductions, 0, 0, 1_000_000);
        return {
          id: sanitizeId(m.id, `ms_${idx}`),
          floorLevel: String(m.floorLevel ?? 'All / General').trim().slice(0, 48),
          gridRef: String(m.gridRef ?? '').trim().toUpperCase().slice(0, 32),
          locationDesc: String(m.locationDesc ?? '').trim().slice(0, 160),
          unit: String(m.unit ?? 'sqm').trim().slice(0, 24),
          nos,
          length,
          breadth,
          height,
          deductions,
          netQty: round2(Math.max(0, nos * length * breadth * height - deductions)),
          remarks: String(m.remarks ?? '').trim().slice(0, 300),
        };
      })
    : [];

  let engineerSignature: EngineerSignaturePack | undefined;
  if (b.engineerSignature && typeof b.engineerSignature === 'object') {
    const sig = b.engineerSignature as Record<string, unknown>;
    if (sig.signedBy && sig.signatureHash) {
      engineerSignature = {
        signedBy: String(sig.signedBy).slice(0, 100),
        signedByRole: String(sig.signedByRole ?? 'Site Engineer').slice(0, 64),
        signedAt: String(sig.signedAt ?? now).slice(0, 40),
        signatureHash: String(sig.signatureHash).slice(0, 64),
        remarks: String(sig.remarks ?? '').slice(0, 500),
        packedGridCount: Math.round(safeNum(sig.packedGridCount, markedGrids.length, 0, 10_000)),
        packedMeasurementQty: safeNum(sig.packedMeasurementQty, 0, 0, 10_000_000),
      };
    }
  }

  let billingVerification: BillingEngineerReview | undefined;
  if (b.billingVerification && typeof b.billingVerification === 'object') {
    const rev = b.billingVerification as Record<string, unknown>;
    const qCheck = String(rev.quantityCheck ?? '');
    if (
      rev.reviewedBy &&
      (qCheck === 'Verified Correct' || qCheck === 'Adjusted Qty' || qCheck === 'Returned for Revision')
    ) {
      billingVerification = {
        reviewedBy: String(rev.reviewedBy).slice(0, 100),
        reviewedByRole: String(rev.reviewedByRole ?? 'Billing Engineer').slice(0, 64),
        reviewedAt: String(rev.reviewedAt ?? now).slice(0, 40),
        quantityCheck: qCheck,
        remarks: String(rev.remarks ?? '').slice(0, 500),
      };
    }
  }

  const bill: RabBill = {
    id: sanitizeId(b.id, 'rab'),
    billNumber,
    billType: b.billType === 'NMR' ? 'NMR' : 'RATE',
    contractorId: String(b.contractorId ?? '').trim().slice(0, 128),
    contractorName: String(b.contractorName ?? '').trim().slice(0, 120),
    building,
    floorLevel: b.floorLevel ? String(b.floorLevel).trim().slice(0, 48) : 'All / General',
    workType: String(b.workType ?? 'Plastering').trim().slice(0, 64) as WorkCategory,
    periodFrom: safeDateStr(b.periodFrom),
    periodTo: safeDateStr(b.periodTo),
    billDate: safeDateStr(b.billDate),
    status: VALID_RAB_STATUS.has(statusRaw) ? statusRaw : 'Draft',
    retentionPct: safeNum(b.retentionPct, 5, 0, 50),
    gstPct: safeNum(b.gstPct, 18, 0, 40),
    advanceRecovery: safeNum(b.advanceRecovery, 0, 0, 100_000_000),
    otherDeductions: safeNum(b.otherDeductions, 0, 0, 100_000_000),
    drawingNotes: String(b.drawingNotes ?? '').slice(0, 4000),
    additionalInfo: String(b.additionalInfo ?? '').slice(0, 4000),
    drawingImageKey: b.drawingImageKey ? String(b.drawingImageKey).slice(0, 160) : undefined,
    drawingFileName: b.drawingFileName ? String(b.drawingFileName).slice(0, 160) : undefined,
    lineItems,
    markedGrids,
    measurementSheet,
    engineerSignature,
    billingVerification,
    createdBy: String(b.createdBy ?? '').slice(0, 100),
    createdAt: String(b.createdAt ?? now).slice(0, 40),
    updatedAt: now,
  };

  db.prepare(
    `INSERT OR REPLACE INTO rab_bills
      (id, bill_number, contractor_id, building, work_type, status, payload_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    bill.id,
    bill.billNumber,
    bill.contractorId,
    bill.building,
    bill.workType,
    bill.status,
    JSON.stringify(bill),
    bill.updatedAt
  );
  return bill;
}

export function getRabBillById(id: string): RabBill | null {
  const db = getDb();
  const row = db.prepare('SELECT payload_json FROM rab_bills WHERE id = ?').get(id) as
    | { payload_json: string }
    | undefined;
  return row ? safeJsonParse<RabBill | null>(row.payload_json, null) : null;
}

export function getLabourerContractorIds(ids: string[]): Map<string, string> {
  const result = new Map<string, string>();
  const cleanIds = Array.from(new Set(ids.map((x) => String(x || '').trim()).filter(Boolean)));
  if (cleanIds.length === 0) return result;
  const db = getDb();
  const placeholders = cleanIds.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT id, contractor_id FROM labourers WHERE id IN (${placeholders})`)
    .all(...cleanIds) as Array<{ id: string; contractor_id: string }>;
  for (const r of rows) {
    result.set(String(r.id), String(r.contractor_id));
  }
  return result;
}

export function deleteRabBillById(id: string): void {
  const db = getDb();
  db.prepare('DELETE FROM rab_bills WHERE id = ?').run(id);
}

function readAllTableCounts(db: DatabaseSync) {
  const countOf = (table: string) =>
    Number((db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c || 0);
  return {
    dlr: countOf('dlr_submissions'),
    workEntries: countOf('dlr_work_entries'),
    reports: countOf('reports'),
    drawings: countOf('drawings'),
    snags: countOf('snags'),
    rabBills: countOf('rab_bills'),
    auditLogs: countOf('audit_logs'),
  };
}

export function getScopedWorkspaceBootstrap(actor: PublicUserAccount) {
  const db = getDb();

  const geoRow = db.prepare('SELECT data_json FROM geofence_config WHERE id = ?').get('default') as
    | { data_json: string }
    | undefined;
  const geofence = geoRow
    ? safeJsonParse<GeofenceConfig>(geoRow.data_json, INITIAL_ATTENDANCE_STATE.geofence)
    : INITIAL_ATTENDANCE_STATE.geofence;

  const shifts = (
    db.prepare('SELECT data_json FROM shifts').all() as Array<{ data_json: string }>
  ).map((r) => safeJsonParse<ShiftDefinition>(r.data_json, INITIAL_ATTENDANCE_STATE.shifts[0]));

  const designations = (
    db.prepare('SELECT * FROM designations ORDER BY id ASC').all() as Array<Record<string, unknown>>
  ).map(
    (r): DesignationMasterItem => ({
      id: String(r.id),
      name: String(r.name),
      category: String(r.category) as LabourCategory,
      active: Boolean(r.active),
    })
  );

  const rolePermissions = getRoleTabMatrix();
  const canViewTab = (tab: NavTab) => isTabAllowedWithMatrix(tab, actor, rolePermissions);

  const canViewAllHr =
    actor.isSuperAdmin || actor.role === 'System Administrator' || actor.role === 'HR';
  const canViewRates =
    canViewAllHr ||
    actor.role === 'QS' ||
    actor.role === 'Billing Engineer' ||
    actor.role === 'Project Manager' ||
    actor.role === 'Subcontractor';
  const canViewEmployeeData = canViewAllHr || actor.role === 'Employee';
  const engineerBuildingSet =
    actor.role === 'Site Engineer' || actor.role === 'Foreman'
      ? new Set<AllowedBuilding>([...actor.assignedBuildings, ...actor.delegatedBuildings])
      : null;

  const inEngineerScope = (b: string) =>
    !engineerBuildingSet || engineerBuildingSet.size === 0 || engineerBuildingSet.has(b as AllowedBuilding);

  const isSubcontractor = actor.role === 'Subcontractor';
  const hasLinkedContractor = !isSubcontractor || Boolean(actor.contractorId);

  // Contractors (enriched with linked Subcontractor login ID when present)
  let contractors: ContractorMaster[] = [];
  if (actor.role !== 'Employee' && hasLinkedContractor) {
    const subLoginByContractorId = new Map<string, string>();
    const linkedUsers = db
      .prepare("SELECT login_id, contractor_id FROM users WHERE role = 'Subcontractor' AND contractor_id IS NOT NULL")
      .all() as Array<{ login_id: string; contractor_id: string }>;
    for (const u of linkedUsers) {
      subLoginByContractorId.set(String(u.contractor_id), String(u.login_id));
    }

    const rawContractors = db
      .prepare('SELECT * FROM contractors ORDER BY name ASC')
      .all() as Array<Record<string, unknown>>;
    contractors = rawContractors
      .filter((r) => !isSubcontractor || String(r.id) === actor.contractorId)
      .map((r) => ({
        id: String(r.id),
        contractorCode: String(r.contractor_code),
        name: String(r.name),
        contactPerson: String(r.contact_person),
        phone: decryptField(String(r.phone_enc || '')),
        contractRef: String(r.contract_ref),
        active: Boolean(r.active),
        portalEnabled: Boolean(r.portal_enabled),
        linkedLoginId: subLoginByContractorId.get(String(r.id)),
      }));
  }

  // Employees (protected: hidden from Subcontractor, Planning, QS, Management per SRS)
  let employees: EmployeeMaster[] = [];
  let employeeEvents: EmployeeAttendanceEvent[] = [];
  if (canViewEmployeeData) {
    const rawEmployees = db
      .prepare('SELECT * FROM employees ORDER BY employee_code ASC')
      .all() as Array<Record<string, unknown>>;
    employees = rawEmployees
      .filter((r) => actor.role !== 'Employee' || String(r.id) === actor.employeeId)
      .map((r) => ({
        id: String(r.id),
        employeeCode: String(r.employee_code),
        name: String(r.name),
        mobile: decryptField(String(r.mobile_enc || '')),
        department: String(r.department),
        designation: String(r.designation),
        project: String(r.project),
        shiftId: String(r.shift_id),
        active: Boolean(r.active),
        hasRegisteredPhoto: Boolean(r.has_registered_photo),
        monthlySalaryConfidential:
          canViewAllHr && r.salary_enc
            ? Number(decryptField(String(r.salary_enc))) || undefined
            : undefined,
      }));

    const rawEvents = db
      .prepare('SELECT payload_json FROM employee_events ORDER BY shift_date DESC, created_at DESC')
      .all() as Array<{ payload_json: string }>;
    employeeEvents = rawEvents
      .map((r) => safeJsonParse<EmployeeAttendanceEvent | null>(r.payload_json, null))
      .filter((e): e is EmployeeAttendanceEvent => Boolean(e))
      .filter((e) => actor.role !== 'Employee' || e.employeeId === actor.employeeId);
  }

  // Labourers
  let labourers: LabourMaster[] = [];
  if (actor.role !== 'Employee' && hasLinkedContractor) {
    const rawLabours = db
      .prepare('SELECT * FROM labourers ORDER BY labour_code ASC')
      .all() as Array<Record<string, unknown>>;
    labourers = rawLabours
      .filter((r) => !isSubcontractor || String(r.contractor_id) === actor.contractorId)
      .map((r) => ({
        id: String(r.id),
        labourCode: String(r.labour_code),
        name: String(r.name),
        contractorId: String(r.contractor_id),
        category: String(r.category) as LabourCategory,
        designation: String(r.designation),
        billingType: String(r.billing_type) === 'RATE' ? 'RATE' : 'NMR',
        mobile: r.mobile_enc ? decryptField(String(r.mobile_enc)) || undefined : undefined,
        aadharNumber: r.aadhar_enc ? maskAadhaar(decryptField(String(r.aadhar_enc))) || undefined : undefined,
        joiningDate: String(r.joining_date),
        hasReferencePhoto: Boolean(r.has_reference_photo),
        active: Boolean(r.active),
      }));
  }

  // Engineers
  const engineers: EngineerAssignment[] =
    actor.role === 'Employee' || actor.role === 'Subcontractor'
      ? []
      : (db.prepare('SELECT * FROM engineers').all() as Array<Record<string, unknown>>).map((r) => ({
          id: String(r.id),
          engineerName: String(r.engineer_name),
          engineerEmail: String(r.engineer_email),
          buildings: safeJsonParse<AllowedBuilding[]>(r.buildings_json, []),
          delegatedBuildings: safeJsonParse<AllowedBuilding[]>(r.delegated_buildings_json, []),
          delegatedUntil: r.delegated_until ? String(r.delegated_until) : undefined,
        }));

  // DLR submissions
  let dlrSubmissions: DlrSubmission[] = [];
  if (actor.role !== 'Employee' && hasLinkedContractor) {
    const rawDlr = db
      .prepare('SELECT payload_json FROM dlr_submissions ORDER BY attendance_date DESC, submitted_at DESC')
      .all() as Array<{ payload_json: string }>;
    dlrSubmissions = rawDlr
      .map((r) => safeJsonParse<DlrSubmission | null>(r.payload_json, null))
      .filter((d): d is DlrSubmission => Boolean(d))
      .filter((d) => {
        if (isSubcontractor) return d.contractorId === actor.contractorId;
        return inEngineerScope(d.building);
      });
  }

  // Early exits
  let earlyExits: EarlyExitEvent[] = [];
  if (actor.role !== 'Employee' && hasLinkedContractor) {
    const rawExits = db
      .prepare('SELECT payload_json FROM early_exits ORDER BY attendance_date DESC, created_at DESC')
      .all() as Array<{ payload_json: string }>;
    earlyExits = rawExits
      .map((r) => safeJsonParse<EarlyExitEvent | null>(r.payload_json, null))
      .filter((ex): ex is EarlyExitEvent => Boolean(ex))
      .filter((ex) => {
        if (isSubcontractor) return ex.contractorId === actor.contractorId;
        return inEngineerScope(ex.building);
      });
  }

  // NMR Rates (strictly hidden from unauthorised roles & other contractors)
  let nmrRates: NmrRateEntry[] = [];
  if (canViewRates && hasLinkedContractor) {
    const rawRates = db
      .prepare('SELECT * FROM nmr_rates ORDER BY effective_from DESC')
      .all() as Array<Record<string, unknown>>;
    nmrRates = rawRates
      .filter((r) => !isSubcontractor || String(r.contractor_id) === actor.contractorId)
      .map((r) => ({
        id: String(r.id),
        contractorId: String(r.contractor_id),
        designation: String(r.designation),
        category: String(r.category) as LabourCategory,
        hourlyRate: Number(r.hourly_rate),
        effectiveFrom: String(r.effective_from),
        createdBy: String(r.created_by),
        active: Boolean(r.active),
      }));
  }

  // Audit Logs
  const auditLogs: AuditLogEntry[] = canViewAllHr
    ? (
        db.prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT 250').all() as Array<
          Record<string, unknown>
        >
      ).map((r) => ({
        id: String(r.id),
        action: String(r.action),
        entityType: String(r.entity_type) as AuditLogEntry['entityType'],
        entityId: String(r.entity_id),
        actorName: String(r.actor_name),
        actorRole: String(r.actor_role) as UserRole,
        reason: String(r.reason),
        beforeSummary: r.before_summary ? String(r.before_summary) : undefined,
        afterSummary: r.after_summary ? String(r.after_summary) : undefined,
        timestamp: String(r.timestamp),
      }))
    : [];

  const myContractorName =
    isSubcontractor && contractors[0] ? contractors[0].name.toLowerCase().trim() : null;

  const reports: ReportEntry[] =
    actor.role === 'Employee' || (isSubcontractor && !myContractorName)
      ? []
      : (
          db
            .prepare('SELECT payload_json FROM reports ORDER BY report_date DESC, updated_at DESC')
            .all() as Array<{ payload_json: string }>
        )
          .map((r) => safeJsonParse<ReportEntry | null>(r.payload_json, null))
          .filter((r): r is ReportEntry => Boolean(r))
          .filter((r) => {
            if (isSubcontractor) {
              return Boolean(
                myContractorName && r.subcontractor.toLowerCase().includes(myContractorName)
              );
            }
            return inEngineerScope(r.building);
          });

  const drawings: DrawingEntry[] =
    !canViewTab('drawings')
      ? []
      : (
          db.prepare('SELECT payload_json FROM drawings ORDER BY uploaded_at DESC').all() as Array<{
            payload_json: string;
          }>
        )
          .map((r) => safeJsonParse<DrawingEntry | null>(r.payload_json, null))
          .filter((d): d is DrawingEntry => Boolean(d))
          .filter((d) => inEngineerScope(d.building));

  const photos: ProgressPhotoEntry[] =
    !canViewTab('photos')
      ? []
      : (
          db.prepare('SELECT payload_json FROM photos ORDER BY updated_at DESC').all() as Array<{
            payload_json: string;
          }>
        )
          .map((r) => safeJsonParse<ProgressPhotoEntry | null>(r.payload_json, null))
          .filter((p): p is ProgressPhotoEntry => Boolean(p))
          .filter((p) => inEngineerScope(p.building));

  const snags: SnagItem[] =
    !canViewTab('snags')
      ? []
      : (
          db.prepare('SELECT payload_json FROM snags ORDER BY updated_at DESC').all() as Array<{
            payload_json: string;
          }>
        )
          .map((r) => safeJsonParse<SnagItem | null>(r.payload_json, null))
          .filter((s): s is SnagItem => Boolean(s))
          .filter((s) => inEngineerScope(s.building));

  const rabBills: RabBill[] =
    actor.role === 'Employee' || !hasLinkedContractor
      ? []
      : (
          db.prepare('SELECT payload_json FROM rab_bills ORDER BY updated_at DESC').all() as Array<{
            payload_json: string;
          }>
        )
          .map((r) => safeJsonParse<RabBill | null>(r.payload_json, null))
          .filter((b): b is RabBill => Boolean(b))
          .filter((b) => {
            if (isSubcontractor) return b.contractorId === actor.contractorId;
            return inEngineerScope(b.building);
          });

  const attendanceState: AttendanceWorkspaceState = {
    geofence,
    shifts,
    designations,
    employees,
    employeeEvents,
    contractors,
    labourers,
    engineers,
    dlrSubmissions,
    earlyExits,
    nmrRates,
    auditLogs,
  };

  const workEntries = listWorkEntriesForActor(actor);

  return {
    attendanceState,
    workEntries,
    reports,
    drawings,
    photos,
    snags,
    rabBills,
    rolePermissions,
    securityMeta: {
      engine: 'SQLite (WAL + Prepared Statements)',
      fieldEncryptionActive: isFieldEncryptionActive(),
      lastSyncedAt: new Date().toISOString(),
      tableCounts: readAllTableCounts(db),
    },
  };
}

export function getDatabaseSecuritySummary() {
  const db = getDb();
  const userCount = Number(
    (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c || 0
  );
  const recentSecurityEvents = Number(
    (db.prepare('SELECT COUNT(*) AS c FROM security_events').get() as { c: number }).c || 0
  );
  return {
    ok: true,
    engine: 'SQLite (WAL + Prepared Statements)',
    fieldEncryptionActive: isFieldEncryptionActive(),
    userCount,
    recentSecurityEvents,
    tableCounts: readAllTableCounts(db),
  };
}
