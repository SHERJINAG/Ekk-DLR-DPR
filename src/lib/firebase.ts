import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { ALLOWED_BUILDINGS, normalizeBuildingCode } from '../constants/buildings';
import type {
  DrawingDiscipline,
  DrawingEntry,
  DrawingFormat,
  ProgressPhotoEntry,
  ReportEntry,
  SnagCategory,
  SnagItem,
  SnagSeverity,
  SnagStatus,
} from '../types/reports';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration — Firestore client is offline.');
      return false;
    }
    // Permission denied on test/connection is expected when rules deny unauthenticated/default reads
    return true;
  }
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export function subscribeAuth(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `id_${Date.now()}`;
}

function clampStr(val: string, maxLen: number): string {
  return (val || '').trim().slice(0, maxLen);
}

function safeDateStr(val: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(val) ? val : new Date().toISOString().slice(0, 10);
}

export function subscribeUserReports(
  uid: string,
  onData: (reports: ReportEntry[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'reports';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(150));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: ReportEntry[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? uid),
          reportType: data.reportType === 'DPR' ? 'DPR' : 'DLR',
          reportDate: String(data.reportDate ?? ''),
          inTime: String(data.inTime ?? ''),
          outTime: String(data.outTime ?? ''),
          building: String(data.building ?? ''),
          workPackage: String(data.workPackage ?? ''),
          subcontractor: String(data.subcontractor ?? ''),
          trade: String(data.trade ?? ''),
          plannedWorkers: Number(data.plannedWorkers ?? 0),
          actualWorkers: Number(data.actualWorkers ?? 0),
          plannedOutput: Number(data.plannedOutput ?? 0),
          actualOutput: Number(data.actualOutput ?? 0),
          yesterdayOutput: Number(data.yesterdayOutput ?? 0),
          unit: String(data.unit ?? 'units'),
          productivityPct: Number(data.productivityPct ?? 0),
          yesterdayProductivityPct: Number(data.yesterdayProductivityPct ?? 0),
          delayDays: Number(data.delayDays ?? 0),
          delayReason: String(data.delayReason ?? ''),
          status: (data.status as ReportEntry['status']) ?? 'On Track',
          notes: String(data.notes ?? ''),
          rawOcrText: String(data.rawOcrText ?? ''),
          createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : new Date().toISOString(),
          updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : new Date().toISOString(),
        };
      });
      onData(items);
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    }
  );
}

export async function saveReportToFirestore(uid: string, entry: ReportEntry): Promise<void> {
  const safeId = sanitizeId(entry.id);
  const path = `reports/${safeId}`;
  const normalizedBuilding = normalizeBuildingCode(entry.building);
  if (!normalizedBuilding) {
    throw new Error(
      `Invalid building "${entry.building}". Only ${ALLOWED_BUILDINGS.join(', ')} are permitted.`
    );
  }

  // Only extracted text and structured metrics are stored in Firestore (never images or PDFs).
  const payload = {
    id: safeId,
    ownerId: uid,
    reportType: entry.reportType === 'DPR' ? 'DPR' : 'DLR',
    reportDate: safeDateStr(entry.reportDate),
    inTime: clampStr(entry.inTime ?? '', 16),
    outTime: clampStr(entry.outTime ?? '', 16),
    building: normalizedBuilding,
    workPackage: clampStr(entry.workPackage, 140) || 'Site Activity',
    subcontractor: clampStr(entry.subcontractor, 120) || 'Direct Crew',
    trade: clampStr(entry.trade, 80) || 'Civil',
    plannedWorkers: Math.max(0, Math.min(10000, Math.round(entry.plannedWorkers))),
    actualWorkers: Math.max(0, Math.min(10000, Math.round(entry.actualWorkers))),
    plannedOutput: Math.max(0, Math.min(1000000, Number(entry.plannedOutput) || 0)),
    actualOutput: Math.max(0, Math.min(1000000, Number(entry.actualOutput) || 0)),
    yesterdayOutput: Math.max(0, Math.min(1000000, Number(entry.yesterdayOutput) || 0)),
    unit: clampStr(entry.unit, 32) || 'units',
    productivityPct: Math.max(0, Math.min(500, Number(entry.productivityPct) || 0)),
    yesterdayProductivityPct: Math.max(0, Math.min(500, Number(entry.yesterdayProductivityPct) || 0)),
    delayDays: Math.max(0, Math.min(3650, Math.round(entry.delayDays))),
    delayReason: clampStr(entry.delayReason, 400),
    status: entry.status,
    notes: clampStr(entry.notes, 1500),
    rawOcrText: clampStr(entry.rawOcrText, 8000),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'reports', safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteReportFromFirestore(reportId: string): Promise<void> {
  const safeId = sanitizeId(reportId);
  const path = `reports/${safeId}`;
  try {
    await deleteDoc(doc(db, 'reports', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeUserDrawings(
  uid: string,
  onData: (drawings: DrawingEntry[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'drawings';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(150));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: DrawingEntry[] = snapshot.docs.map((d) => {
        const data = d.data();
        const discipline: DrawingDiscipline =
          data.discipline === 'Architectural' ? 'Architectural' : 'Structural';
        const rawFormat = String(data.format ?? 'pdf');
        const format: DrawingFormat =
          rawFormat === 'dxf' || rawFormat === 'dwg' || rawFormat === 'image' ? rawFormat : 'pdf';
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? uid),
          drawingNumber: String(data.drawingNumber ?? 'DWG-001'),
          title: String(data.title ?? 'Untitled Drawing'),
          discipline,
          building: String(data.building ?? 'A11'),
          revision: String(data.revision ?? 'R0'),
          sheetScale: String(data.sheetScale ?? 'NTS'),
          format,
          fileName: String(data.fileName ?? 'drawing'),
          mimeType: String(data.mimeType ?? 'application/pdf'),
          sizeBytes: Number(data.sizeBytes ?? 0),
          extractedNotes: String(data.extractedNotes ?? ''),
          uploadedAt: data.uploadedAt?.toDate
            ? data.uploadedAt.toDate().toISOString()
            : new Date().toISOString(),
        };
      });
      onData(items);
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    }
  );
}

export async function saveDrawingToFirestore(uid: string, entry: DrawingEntry): Promise<void> {
  const safeId = sanitizeId(entry.id);
  const path = `drawings/${safeId}`;
  const normalizedBuilding = normalizeBuildingCode(entry.building);
  if (!normalizedBuilding) {
    throw new Error(
      `Invalid building "${entry.building}". Only ${ALLOWED_BUILDINGS.join(', ')} are permitted.`
    );
  }

  // Only extracted text metadata is persisted to Firestore — raw CAD/PDF/image files remain local.
  const payload = {
    id: safeId,
    ownerId: uid,
    drawingNumber: clampStr(entry.drawingNumber, 64) || 'DWG-001',
    title: clampStr(entry.title, 160) || 'Site Drawing',
    discipline: entry.discipline === 'Architectural' ? 'Architectural' : 'Structural',
    building: normalizedBuilding,
    revision: clampStr(entry.revision, 24) || 'R0',
    sheetScale: clampStr(entry.sheetScale, 24) || 'NTS',
    format:
      entry.format === 'dxf' || entry.format === 'dwg' || entry.format === 'image'
        ? entry.format
        : 'pdf',
    fileName: clampStr(entry.fileName, 160) || 'drawing',
    mimeType: clampStr(entry.mimeType, 100) || 'application/pdf',
    sizeBytes: Math.max(0, Math.min(100000000, Math.round(entry.sizeBytes || 0))),
    extractedNotes: clampStr(entry.extractedNotes, 4000),
    uploadedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'drawings', safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteDrawingFromFirestore(drawingId: string): Promise<void> {
  const safeId = sanitizeId(drawingId);
  const path = `drawings/${safeId}`;
  try {
    await deleteDoc(doc(db, 'drawings', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeUserProgressPhotos(
  uid: string,
  onData: (items: ProgressPhotoEntry[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'progressPhotos';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(120));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: ProgressPhotoEntry[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? uid),
          title: String(data.title ?? 'Progress Milestone'),
          building: String(data.building ?? 'A11'),
          floorLevel: String(data.floorLevel ?? 'Ground'),
          zone: String(data.zone ?? ''),
          trade: String(data.trade ?? 'Civil'),
          subcontractor: String(data.subcontractor ?? 'Direct Crew'),
          workPackage: String(data.workPackage ?? ''),
          beforeDate: String(data.beforeDate ?? ''),
          afterDate: String(data.afterDate ?? ''),
          linkedReportId: String(data.linkedReportId ?? ''),
          beforeCaption: String(data.beforeCaption ?? ''),
          afterCaption: String(data.afterCaption ?? ''),
          hasLocalBeforeBlob: true,
          hasLocalAfterBlob: true,
          completionPct: Number(data.completionPct ?? 0),
          createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : new Date().toISOString(),
          updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : new Date().toISOString(),
        };
      });
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function saveProgressPhotoToFirestore(
  uid: string,
  entry: ProgressPhotoEntry
): Promise<void> {
  const safeId = sanitizeId(entry.id);
  const path = `progressPhotos/${safeId}`;
  const normalizedBuilding = normalizeBuildingCode(entry.building);
  if (!normalizedBuilding) {
    throw new Error(
      `Invalid building "${entry.building}". Only ${ALLOWED_BUILDINGS.join(', ')} are permitted.`
    );
  }

  // Only text metadata is stored in Firestore — uploaded photo blobs remain in local IndexedDB.
  const payload = {
    id: safeId,
    ownerId: uid,
    title: clampStr(entry.title, 160) || 'Site Progress Photo',
    building: normalizedBuilding,
    floorLevel: clampStr(entry.floorLevel, 48) || 'Ground',
    zone: clampStr(entry.zone, 80),
    trade: clampStr(entry.trade, 64) || 'Civil',
    subcontractor: clampStr(entry.subcontractor, 120) || 'Direct Crew',
    workPackage: clampStr(entry.workPackage, 140),
    beforeDate: safeDateStr(entry.beforeDate),
    afterDate: safeDateStr(entry.afterDate),
    linkedReportId: clampStr(entry.linkedReportId ?? '', 128),
    beforeCaption: clampStr(entry.beforeCaption, 600),
    afterCaption: clampStr(entry.afterCaption, 600),
    completionPct: Math.max(0, Math.min(100, Math.round(entry.completionPct || 0))),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'progressPhotos', safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteProgressPhotoFromFirestore(photoId: string): Promise<void> {
  const safeId = sanitizeId(photoId);
  const path = `progressPhotos/${safeId}`;
  try {
    await deleteDoc(doc(db, 'progressPhotos', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

const VALID_SNAG_CATEGORIES = new Set<SnagCategory>(['Finishes', 'MEP', 'Doors', 'Grano', 'Facade', 'Civil']);
const VALID_SNAG_SEVERITIES = new Set<SnagSeverity>(['Critical', 'Major', 'Minor']);
const VALID_SNAG_STATUSES = new Set<SnagStatus>(['Open', 'Rectified', 'Contractor Signed', 'Client Closed']);

export function subscribeUserSnags(
  uid: string,
  onData: (items: SnagItem[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'snags';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(250));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: SnagItem[] = snapshot.docs.map((d) => {
        const data = d.data();
        const rawCat = String(data.category ?? 'Finishes') as SnagCategory;
        const rawSev = String(data.severity ?? 'Major') as SnagSeverity;
        const rawStatus = String(data.status ?? 'Open') as SnagStatus;
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? uid),
          snagCode: String(data.snagCode ?? 'SN-01'),
          building: String(data.building ?? 'C01'),
          floorLevel: String(data.floorLevel ?? 'Level 1'),
          location: String(data.location ?? ''),
          category: VALID_SNAG_CATEGORIES.has(rawCat) ? rawCat : 'Finishes',
          severity: VALID_SNAG_SEVERITIES.has(rawSev) ? rawSev : 'Major',
          status: VALID_SNAG_STATUSES.has(rawStatus) ? rawStatus : 'Open',
          title: String(data.title ?? ''),
          description: String(data.description ?? ''),
          subcontractor: String(data.subcontractor ?? ''),
          targetDate: String(data.targetDate ?? ''),
          linkedDprDate: String(data.linkedDprDate ?? ''),
          signedOffBy: String(data.signedOffBy ?? ''),
          signedOffAt: String(data.signedOffAt ?? ''),
          resolutionNotes: String(data.resolutionNotes ?? ''),
          createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : new Date().toISOString(),
          updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : new Date().toISOString(),
        };
      });
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function saveSnagToFirestore(uid: string, item: SnagItem): Promise<void> {
  const safeId = sanitizeId(item.id);
  const path = `snags/${safeId}`;
  const normalizedBuilding = normalizeBuildingCode(item.building);
  if (!normalizedBuilding) {
    throw new Error(
      `Invalid building "${item.building}". Only ${ALLOWED_BUILDINGS.join(', ')} are permitted.`
    );
  }

  const payload = {
    id: safeId,
    ownerId: uid,
    snagCode: clampStr(item.snagCode, 32) || `SN-${normalizedBuilding}`,
    building: normalizedBuilding,
    floorLevel: clampStr(item.floorLevel, 48) || 'Level 1',
    location: clampStr(item.location, 120) || normalizedBuilding,
    category: VALID_SNAG_CATEGORIES.has(item.category) ? item.category : 'Finishes',
    severity: VALID_SNAG_SEVERITIES.has(item.severity) ? item.severity : 'Major',
    status: VALID_SNAG_STATUSES.has(item.status) ? item.status : 'Open',
    title: clampStr(item.title, 160) || 'Handover Punch Item',
    description: clampStr(item.description, 1000),
    subcontractor: clampStr(item.subcontractor, 120) || 'Direct Crew',
    targetDate: safeDateStr(item.targetDate),
    linkedDprDate: safeDateStr(item.linkedDprDate),
    signedOffBy: clampStr(item.signedOffBy, 120),
    signedOffAt: clampStr(item.signedOffAt, 32),
    resolutionNotes: clampStr(item.resolutionNotes, 1000),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'snags', safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteSnagFromFirestore(snagId: string): Promise<void> {
  const safeId = sanitizeId(snagId);
  const path = `snags/${safeId}`;
  try {
    await deleteDoc(doc(db, 'snags', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export type AttendanceRecordType =
  | 'dlr'
  | 'employeeEvent'
  | 'earlyExit'
  | 'labour'
  | 'contractor'
  | 'nmrRate'
  | 'auditLog'
  | 'policy'
  | 'rabBill'
  | 'geofence'
  | 'shift'
  | 'designation'
  | 'engineer';

export interface CloudAttendanceRecord {
  id: string;
  recordType: AttendanceRecordType;
  recordDate: string;
  building: string;
  payloadJson: string;
}

export function subscribeUserAttendanceRecords(
  uid: string,
  onData: (records: CloudAttendanceRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'attendanceRecords';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(300));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: CloudAttendanceRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          recordType: String(data.recordType ?? 'auditLog') as AttendanceRecordType,
          recordDate: String(data.recordDate ?? ''),
          building: String(data.building ?? ''),
          payloadJson: String(data.payloadJson ?? '{}'),
        };
      });
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function saveAttendanceRecordToFirestore(
  uid: string,
  recordId: string,
  recordType: AttendanceRecordType,
  recordDate: string,
  building: string,
  payloadObj: unknown
): Promise<void> {
  const safeId = sanitizeId(recordId);
  const path = `attendanceRecords/${safeId}`;
  const normalized = building ? normalizeBuildingCode(building) ?? '' : '';
  const serialized = JSON.stringify(payloadObj);
  if (serialized.length > 63500) {
    throw new Error('Attendance record payload exceeds text-only size limit.');
  }

  const payload = {
    id: safeId,
    ownerId: uid,
    recordType,
    recordDate: safeDateStr(recordDate),
    building: normalized,
    payloadJson: serialized,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'attendanceRecords', safeId), payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteAttendanceRecordFromFirestore(recordId: string): Promise<void> {
  const safeId = sanitizeId(recordId);
  const path = `attendanceRecords/${safeId}`;
  try {
    await deleteDoc(doc(db, 'attendanceRecords', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveUserProfileToFirestore(
  uid: string,
  profile: { role: string; displayName: string; contractorId: string; employeeId: string }
): Promise<void> {
  const safeUid = sanitizeId(uid);
  const path = `userProfiles/${safeUid}`;
  try {
    await setDoc(doc(db, 'userProfiles', safeUid), {
      uid: safeUid,
      role: profile.role,
      displayName: clampStr(profile.displayName, 120),
      contractorId: clampStr(profile.contractorId, 64),
      employeeId: clampStr(profile.employeeId, 64),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncWorkspaceSnapshotToFirestore(
  uid: string,
  snapshot: {
    profile: { role: string; displayName: string; contractorId: string; employeeId: string };
    geofence: Record<string, unknown>;
    shifts: Array<{ id: string }>;
    contractors: Array<{ id: string }>;
    labourers: Array<{ id: string; joiningDate?: string; aadharNumber?: string }>;
    dlrSubmissions: Array<{ id: string; attendanceDate: string; building: string }>;
    earlyExits: Array<{ id: string; attendanceDate: string; building: string }>;
    nmrRates: Array<{ id: string; effectiveFrom: string }>;
    rabBills: Array<{ id: string; billDate?: string; building?: string }>;
    reports: ReportEntry[];
    drawings: DrawingEntry[];
    photos: ProgressPhotoEntry[];
    snags: SnagItem[];
  }
): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);
  let synced = 0;

  await saveUserProfileToFirestore(uid, snapshot.profile);
  synced++;

  await saveAttendanceRecordToFirestore(uid, 'geofence_default', 'geofence', today, '', snapshot.geofence);
  synced++;

  for (const s of snapshot.shifts.slice(0, 20)) {
    await saveAttendanceRecordToFirestore(uid, `shift_${s.id}`, 'shift', today, '', s);
    synced++;
  }
  for (const c of snapshot.contractors.slice(0, 100)) {
    await saveAttendanceRecordToFirestore(uid, `cnt_${c.id}`, 'contractor', today, '', c);
    synced++;
  }
  for (const l of snapshot.labourers.slice(0, 300)) {
    const maskedDigits = l.aadharNumber ? l.aadharNumber.replace(/\D/g, '') : '';
    const safeLabour = {
      ...l,
      aadharNumber:
        maskedDigits.length === 12
          ? `XXXX-XXXX-${maskedDigits.slice(-4)}`
          : l.aadharNumber ?? '',
    };
    await saveAttendanceRecordToFirestore(
      uid,
      `lb_${l.id}`,
      'labour',
      l.joiningDate || today,
      '',
      safeLabour
    );
    synced++;
  }
  for (const d of snapshot.dlrSubmissions.slice(0, 200)) {
    await saveAttendanceRecordToFirestore(uid, `dlr_${d.id}`, 'dlr', d.attendanceDate, d.building, d);
    synced++;
  }
  for (const ex of snapshot.earlyExits.slice(0, 150)) {
    await saveAttendanceRecordToFirestore(
      uid,
      `ex_${ex.id}`,
      'earlyExit',
      ex.attendanceDate,
      ex.building,
      ex
    );
    synced++;
  }
  for (const r of snapshot.nmrRates.slice(0, 150)) {
    await saveAttendanceRecordToFirestore(uid, `nmr_${r.id}`, 'nmrRate', r.effectiveFrom || today, '', r);
    synced++;
  }
  for (const b of snapshot.rabBills.slice(0, 100)) {
    await saveAttendanceRecordToFirestore(
      uid,
      `rab_${b.id}`,
      'rabBill',
      b.billDate || today,
      b.building || '',
      b
    );
    synced++;
  }
  for (const rep of snapshot.reports.slice(0, 150)) {
    await saveReportToFirestore(uid, rep);
    synced++;
  }
  for (const dwg of snapshot.drawings.slice(0, 100)) {
    await saveDrawingToFirestore(uid, dwg);
    synced++;
  }
  for (const ph of snapshot.photos.slice(0, 100)) {
    await saveProgressPhotoToFirestore(uid, ph);
    synced++;
  }
  for (const sg of snapshot.snags.slice(0, 150)) {
    await saveSnagToFirestore(uid, sg);
    synced++;
  }

  return synced;
}

export interface ManagedUserBackupDoc {
  id: string;
  loginId: string;
  displayName: string;
  role: string;
  active: boolean;
  contractorId?: string;
  employeeId?: string;
  assignedBuildings: string[];
  delegatedBuildings: string[];
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

function sanitizeBackupUserId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 128);
}

export async function saveManagedUserBackupToFirestore(
  uid: string,
  user: ManagedUserBackupDoc
): Promise<void> {
  const safeId = sanitizeBackupUserId(user.id);
  if (!safeId || safeId === 'env_super_admin') return;
  const path = `managedUsers/${safeId}`;
  const payload = {
    id: safeId,
    ownerId: uid,
    loginId: clampStr(user.loginId.toLowerCase(), 64),
    displayName: clampStr(user.displayName, 80),
    role: clampStr(user.role, 40),
    active: Boolean(user.active),
    contractorId: clampStr(user.contractorId ?? '', 64),
    employeeId: clampStr(user.employeeId ?? '', 64),
    assignedBuildings: Array.isArray(user.assignedBuildings)
      ? user.assignedBuildings.slice(0, 20).map((b) => clampStr(String(b), 8))
      : [],
    delegatedBuildings: Array.isArray(user.delegatedBuildings)
      ? user.delegatedBuildings.slice(0, 20).map((b) => clampStr(String(b), 8))
      : [],
    passwordSalt: clampStr(user.passwordSalt.toLowerCase(), 128),
    passwordHash: clampStr(user.passwordHash.toLowerCase(), 256),
    createdAt: clampStr(user.createdAt, 40),
    updatedAt: clampStr(user.updatedAt || user.createdAt, 40),
    createdBy: clampStr(user.createdBy || 'Super Admin', 80),
    syncedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'managedUsers', safeId), payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteManagedUserBackupFromFirestore(userId: string): Promise<void> {
  const safeId = sanitizeBackupUserId(userId);
  if (!safeId || safeId === 'env_super_admin') return;
  const path = `managedUsers/${safeId}`;
  try {
    await deleteDoc(doc(db, 'managedUsers', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchManagedUsersBackupFromFirestore(
  uid: string
): Promise<ManagedUserBackupDoc[]> {
  const path = 'managedUsers';
  try {
    const q = query(
      collection(db, 'managedUsers'),
      where('ownerId', '==', uid),
      limit(250)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapManagedUserBackupDoc(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function mapManagedUserBackupDoc(
  docId: string,
  data: Record<string, unknown>
): ManagedUserBackupDoc {
  return {
    id: String(data.id || docId),
    loginId: String(data.loginId || ''),
    displayName: String(data.displayName || ''),
    role: String(data.role || ''),
    active: Boolean(data.active),
    contractorId: data.contractorId ? String(data.contractorId) : undefined,
    employeeId: data.employeeId ? String(data.employeeId) : undefined,
    assignedBuildings: Array.isArray(data.assignedBuildings)
      ? data.assignedBuildings.map((b) => String(b))
      : [],
    delegatedBuildings: Array.isArray(data.delegatedBuildings)
      ? data.delegatedBuildings.map((b) => String(b))
      : [],
    passwordSalt: String(data.passwordSalt || ''),
    passwordHash: String(data.passwordHash || ''),
    createdAt: String(data.createdAt || new Date().toISOString()),
    updatedAt: String(data.updatedAt || data.createdAt || new Date().toISOString()),
    createdBy: String(data.createdBy || 'Cloud Backup'),
  };
}

export function subscribeManagedUsersBackup(
  uid: string,
  onUpdate: (users: ManagedUserBackupDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(db, 'managedUsers'),
    where('ownerId', '==', uid),
    limit(250)
  );
  return onSnapshot(
    q,
    (snap) => {
      const docs = snap.docs.map((d) =>
        mapManagedUserBackupDoc(d.id, d.data() as Record<string, unknown>)
      );
      onUpdate(docs);
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, 'managedUsers');
      }
    }
  );
}

export interface CloudAttendanceDoc {
  id: string;
  recordType: AttendanceRecordType;
  recordDate: string;
  building: string;
  payload: Record<string, unknown>;
}

function mapCloudAttendanceDoc(
  docId: string,
  data: Record<string, unknown>
): CloudAttendanceDoc | null {
  try {
    const rawJson = String(data.payloadJson ?? '');
    if (!rawJson) return null;
    const parsed = JSON.parse(rawJson) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      id: String(data.id || docId),
      recordType: String(data.recordType || '') as AttendanceRecordType,
      recordDate: String(data.recordDate || ''),
      building: String(data.building || ''),
      payload: parsed as Record<string, unknown>,
    };
  } catch {
    return null;
  }
}

export async function fetchAllAttendanceRecordsFromFirestore(
  uid: string
): Promise<CloudAttendanceDoc[]> {
  const path = 'attendanceRecords';
  try {
    const q = query(
      collection(db, 'attendanceRecords'),
      where('ownerId', '==', uid),
      limit(500)
    );
    const snap = await getDocs(q);
    const out: CloudAttendanceDoc[] = [];
    for (const d of snap.docs) {
      const mapped = mapCloudAttendanceDoc(d.id, d.data() as Record<string, unknown>);
      if (mapped) out.push(mapped);
    }
    return out;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeAttendanceRecords(
  uid: string,
  onUpdate: (records: CloudAttendanceDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(db, 'attendanceRecords'),
    where('ownerId', '==', uid),
    limit(500)
  );
  return onSnapshot(
    q,
    (snap) => {
      const out: CloudAttendanceDoc[] = [];
      for (const d of snap.docs) {
        const mapped = mapCloudAttendanceDoc(d.id, d.data() as Record<string, unknown>);
        if (mapped) out.push(mapped);
      }
      onUpdate(out);
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, 'attendanceRecords');
      }
    }
  );
}





