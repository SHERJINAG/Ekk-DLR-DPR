import { getAuthToken } from './authClient';
import type {
  AttendanceWorkspaceState,
  AuditLogEntry,
  ContractorMaster,
  DesignationMasterItem,
  DlrSubmission,
  DlrWorkEntry,
  EarlyExitEvent,
  EmployeeAttendanceEvent,
  EmployeeMaster,
  EngineerAssignment,
  GeofenceConfig,
  LabourMaster,
  MaterialShiftDetails,
  NmrRateEntry,
  RoleTabMatrix,
} from '../types/attendance';
import type {
  DrawingEntry,
  ProgressPhotoEntry,
  ReportEntry,
  SnagItem,
} from '../types/reports';
import type { RabBill } from '../types/rab';

export interface WorkspaceBootstrapResponse {
  attendanceState: AttendanceWorkspaceState;
  workEntries?: DlrWorkEntry[];
  reports: ReportEntry[];
  drawings: DrawingEntry[];
  photos: ProgressPhotoEntry[];
  snags: SnagItem[];
  rabBills: RabBill[];
  rolePermissions?: RoleTabMatrix;
  securityMeta: {
    engine: string;
    fieldEncryptionActive: boolean;
    lastSyncedAt: string;
    tableCounts: {
      dlr: number;
      workEntries?: number;
      reports: number;
      drawings: number;
      snags: number;
      rabBills: number;
      auditLogs: number;
    };
  };
}

function dbHeaders(): HeadersInit {
  const token = getAuthToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function dbRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...dbHeaders(),
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Database request failed (${res.status})`);
  }
  return data;
}

export function fetchWorkspaceBootstrap(): Promise<WorkspaceBootstrapResponse> {
  return dbRequest<WorkspaceBootstrapResponse>('/api/db/bootstrap');
}

export function dbRestoreCloudRecords(
  records: Array<{ recordType: string; payload: Record<string, unknown> }>
): Promise<{ restoredCount: number; skippedCount: number }> {
  return dbRequest('/api/db/restore-cloud', {
    method: 'POST',
    body: JSON.stringify({ records }),
  });
}

export function dbInsertAudit(entry: Partial<AuditLogEntry>): Promise<{ ok: boolean }> {
  return dbRequest('/api/db/audit', {
    method: 'POST',
    body: JSON.stringify(entry),
  });
}

export function dbSaveGeofence(cfg: GeofenceConfig): Promise<{ geofence: GeofenceConfig }> {
  return dbRequest('/api/db/geofence', {
    method: 'PUT',
    body: JSON.stringify(cfg),
  });
}

export function dbSaveContractor(
  item: ContractorMaster & { loginId?: string; tempPassword?: string }
): Promise<{ contractor: ContractorMaster; createdUser?: { id: string; loginId: string; displayName: string } }> {
  return dbRequest('/api/db/contractors', {
    method: 'POST',
    body: JSON.stringify(item),
  });
}

export function dbSaveDesignation(item: DesignationMasterItem): Promise<{ designation: DesignationMasterItem }> {
  return dbRequest('/api/db/designations', {
    method: 'POST',
    body: JSON.stringify(item),
  });
}

export function dbSaveEmployee(item: EmployeeMaster): Promise<{ employee: EmployeeMaster }> {
  return dbRequest('/api/db/employees', {
    method: 'POST',
    body: JSON.stringify(item),
  });
}

export function dbSaveEmployeeEvent(item: EmployeeAttendanceEvent): Promise<{ event: EmployeeAttendanceEvent }> {
  return dbRequest('/api/db/employee-events', {
    method: 'POST',
    body: JSON.stringify(item),
  });
}

export function dbSaveLabourer(item: LabourMaster): Promise<{ labourer: LabourMaster }> {
  return dbRequest('/api/db/labourers', {
    method: 'POST',
    body: JSON.stringify(item),
  });
}

export function dbToggleLabourer(id: string): Promise<{ labourer: LabourMaster }> {
  return dbRequest(`/api/db/labourers/${encodeURIComponent(id)}/toggle`, {
    method: 'PATCH',
  });
}

export function dbSaveEngineer(item: EngineerAssignment): Promise<{ engineer: EngineerAssignment }> {
  return dbRequest('/api/db/engineers', {
    method: 'POST',
    body: JSON.stringify(item),
  });
}

export function dbSaveDlr(sub: DlrSubmission): Promise<{ submission: DlrSubmission }> {
  return dbRequest('/api/db/dlr', {
    method: 'POST',
    body: JSON.stringify(sub),
  });
}

export interface UpdateDlrWorkPayload {
  floorLevel?: string;
  gridRef?: string;
  workBillingMode?: 'NMR' | 'RATE';
  workActivity?: string;
  workOutputQty?: number;
  workOutputUnit?: string;
  workRemarks?: string;
  materialShift?: MaterialShiftDetails;
  workItems?: import('../types/attendance').DlrWorkItem[];
  eveningPhotoKeys?: string[];
}

export function dbUpdateDlrWork(
  dlrId: string,
  payload: UpdateDlrWorkPayload
): Promise<{ submission: DlrSubmission; workEntry: DlrWorkEntry | null }> {
  return dbRequest(`/api/db/dlr/${encodeURIComponent(dlrId)}/work`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function dbListWorkEntries(date?: string): Promise<{ workEntries: DlrWorkEntry[] }> {
  const qs = date ? `?date=${encodeURIComponent(date)}` : '';
  return dbRequest(`/api/db/work-entries${qs}`);
}

export interface StoredDlrPhotoDto {
  photoKey: string;
  dlrId: string;
  building: string;
  contractorId: string;
  session: 'Morning' | 'Evening';
  dataUrl: string;
  capturedAt: string;
  lat?: number;
  lng?: number;
  geofenceStatus?: string;
  uploadedBy: string;
}

export function dbUploadDlrPhoto(payload: {
  photoKey: string;
  dlrId: string;
  building: string;
  contractorId: string;
  session: 'Morning' | 'Evening';
  dataUrl: string;
  capturedAt: string;
  lat?: number;
  lng?: number;
  geofenceStatus?: string;
}): Promise<{ photo: StoredDlrPhotoDto }> {
  return dbRequest('/api/db/dlr-photos', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function dbGetDlrPhotos(dlrId: string): Promise<{ photos: StoredDlrPhotoDto[] }> {
  return dbRequest(`/api/db/dlr/${encodeURIComponent(dlrId)}/photos`);
}

export function dbSaveEarlyExit(exit: EarlyExitEvent): Promise<{ earlyExit: EarlyExitEvent }> {
  return dbRequest('/api/db/early-exits', {
    method: 'POST',
    body: JSON.stringify(exit),
  });
}

export function dbSaveNmrRate(rate: NmrRateEntry): Promise<{ rate: NmrRateEntry }> {
  return dbRequest('/api/db/nmr-rates', {
    method: 'POST',
    body: JSON.stringify(rate),
  });
}

export function dbSaveReports(entries: ReportEntry[]): Promise<{ reports: ReportEntry[] }> {
  return dbRequest('/api/db/reports', {
    method: 'POST',
    body: JSON.stringify({ entries }),
  });
}

export function dbDeleteReport(id: string): Promise<{ ok: boolean }> {
  return dbRequest(`/api/db/reports/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function dbSaveDrawing(entry: DrawingEntry): Promise<{ drawing: DrawingEntry }> {
  return dbRequest('/api/db/drawings', {
    method: 'POST',
    body: JSON.stringify(entry),
  });
}

export function dbDeleteDrawing(id: string): Promise<{ ok: boolean }> {
  return dbRequest(`/api/db/drawings/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function dbSavePhoto(entry: ProgressPhotoEntry): Promise<{ photo: ProgressPhotoEntry }> {
  return dbRequest('/api/db/photos', {
    method: 'POST',
    body: JSON.stringify(entry),
  });
}

export function dbDeletePhoto(id: string): Promise<{ ok: boolean }> {
  return dbRequest(`/api/db/photos/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function dbSaveSnag(item: SnagItem): Promise<{ snag: SnagItem }> {
  return dbRequest('/api/db/snags', {
    method: 'POST',
    body: JSON.stringify(item),
  });
}

export function dbDeleteSnag(id: string): Promise<{ ok: boolean }> {
  return dbRequest(`/api/db/snags/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function dbSaveRabBill(bill: RabBill): Promise<{ bill: RabBill }> {
  return dbRequest('/api/db/rab', {
    method: 'POST',
    body: JSON.stringify(bill),
  });
}

export function dbDeleteRabBill(id: string): Promise<{ ok: boolean }> {
  return dbRequest(`/api/db/rab/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export interface ReverseGeocodeLocation {
  village?: string;
  postOffice?: string;
  district?: string;
  state?: string;
  postcode?: string;
  formatted?: string;
}

export async function dbReverseGeocode(
  lat: number,
  lng: number
): Promise<ReverseGeocodeLocation | null> {
  try {
    const res = await dbRequest<{ location: ReverseGeocodeLocation | null }>(
      `/api/geocode?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`
    );
    return res.location ?? null;
  } catch {
    return null;
  }
}
