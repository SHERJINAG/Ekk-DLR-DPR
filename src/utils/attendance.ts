import * as XLSX from 'xlsx';
import type { AllowedBuilding } from '../constants/buildings';
import type {
  AttendanceNotification,
  AttendanceSessionType,
  AttendanceWorkspaceState,
  ContractorMaster,
  DlrSubmission,
  EarlyExitEvent,
  EmployeeAttendanceEvent,
  GeofenceConfig,
  LabourMaster,
  NmrCalculationRow,
  NmrRateEntry,
  RolePermissions,
  RoleTabMatrix,
  ShiftDefinition,
  UserRole,
  UserSessionProfile,
} from '../types/attendance';
import type { NavTab } from '../types/reports';
import { formatMultiWorkSummary, formatWorkSummary } from './workEntryHelpers';
import { MAX_SHIFT_HOURS, formatLocalDateTimeFromIso } from './shiftPhotoTime';

export function getSubmissionWorkText(sub?: DlrSubmission | null): string {
  if (!sub) return '';
  if (sub.workSummary?.trim()) return sub.workSummary.trim();
  if (sub.workItems && sub.workItems.length > 0) {
    const multi = formatMultiWorkSummary(sub.workItems, sub.building);
    if (multi) return multi;
  }
  return formatWorkSummary({
    workActivity: sub.workActivity,
    workOutputQty: sub.workOutputQty,
    workOutputUnit: sub.workOutputUnit,
    building: sub.building,
    floorLevel: sub.floorLevel,
    gridRef: sub.gridRef,
    materialShift: sub.materialShift,
  });
}

export function getSubmissionFloorGridText(sub?: DlrSubmission | null): string {
  if (!sub) return '';
  if (sub.workItems && sub.workItems.length > 0) {
    const parts = sub.workItems
      .map((w) => [w.floorLevel, w.gridRef ? `Grid ${w.gridRef}` : ''].filter(Boolean).join(' '))
      .filter(Boolean);
    if (parts.length > 0) return Array.from(new Set(parts)).join(' | ');
  }
  return [sub.floorLevel, sub.gridRef ? `Grid ${sub.gridRef}` : ''].filter(Boolean).join(' · ');
}

export function getRolePermissions(role: UserRole): RolePermissions {
  switch (role) {
    case 'System Administrator':
      return {
        canViewEmployeePrivate: true,
        canSubmitEmployeeAttendance: true,
        canManageOwnLabourers: true,
        canSubmitDlr: true,
        canVerifyAssignedBuildings: true,
        canRecordEarlyExit: true,
        canApproveHr: true,
        canEditAttendance: true,
        canViewRates: true,
        canEditRates: true,
        canExportReports: true,
        canManageSystem: true,
        canViewAuditLogs: true,
        canVerifyBilling: true,
        canPackRabForBilling: true,
        canViewDrawings: true,
      };
    case 'HR':
      return {
        canViewEmployeePrivate: true,
        canSubmitEmployeeAttendance: false,
        canManageOwnLabourers: false,
        canSubmitDlr: false,
        canVerifyAssignedBuildings: false,
        canRecordEarlyExit: true,
        canApproveHr: true,
        canEditAttendance: true,
        canViewRates: true,
        canEditRates: false,
        canExportReports: true,
        canManageSystem: false,
        canViewAuditLogs: true,
        canVerifyBilling: false,
        canPackRabForBilling: false,
        canViewDrawings: false,
      };
    case 'Site Engineer':
      return {
        canViewEmployeePrivate: false,
        canSubmitEmployeeAttendance: false,
        canManageOwnLabourers: false,
        canSubmitDlr: true,
        canVerifyAssignedBuildings: true,
        canRecordEarlyExit: true,
        canApproveHr: false,
        canEditAttendance: true,
        canViewRates: false,
        canEditRates: false,
        canExportReports: true,
        canManageSystem: false,
        canViewAuditLogs: false,
        canVerifyBilling: false,
        canPackRabForBilling: true,
        canViewDrawings: true,
      };
    case 'Foreman':
      return {
        canViewEmployeePrivate: false,
        canSubmitEmployeeAttendance: false,
        canManageOwnLabourers: false,
        canSubmitDlr: true,
        canVerifyAssignedBuildings: true,
        canRecordEarlyExit: true,
        canApproveHr: false,
        canEditAttendance: false,
        canViewRates: false,
        canEditRates: false,
        canExportReports: true,
        canManageSystem: false,
        canViewAuditLogs: false,
        canVerifyBilling: false,
        canPackRabForBilling: true,
        canViewDrawings: true,
      };
    case 'Subcontractor':
      return {
        canViewEmployeePrivate: false,
        canSubmitEmployeeAttendance: false,
        canManageOwnLabourers: false,
        canSubmitDlr: true,
        canVerifyAssignedBuildings: false,
        canRecordEarlyExit: false,
        canApproveHr: false,
        canEditAttendance: false,
        canViewRates: true,
        canEditRates: false,
        canExportReports: false,
        canManageSystem: false,
        canViewAuditLogs: false,
        canVerifyBilling: false,
        canPackRabForBilling: false,
        canViewDrawings: false,
      };
    case 'Billing Engineer':
      return {
        canViewEmployeePrivate: false,
        canSubmitEmployeeAttendance: false,
        canManageOwnLabourers: false,
        canSubmitDlr: false,
        canVerifyAssignedBuildings: false,
        canRecordEarlyExit: false,
        canApproveHr: false,
        canEditAttendance: false,
        canViewRates: true,
        canEditRates: false,
        canExportReports: true,
        canManageSystem: false,
        canViewAuditLogs: false,
        canVerifyBilling: true,
        canPackRabForBilling: false,
        canViewDrawings: true,
      };
    case 'Employee':
      return {
        canViewEmployeePrivate: false,
        canSubmitEmployeeAttendance: false,
        canManageOwnLabourers: false,
        canSubmitDlr: false,
        canVerifyAssignedBuildings: false,
        canRecordEarlyExit: false,
        canApproveHr: false,
        canEditAttendance: false,
        canViewRates: false,
        canEditRates: false,
        canExportReports: false,
        canManageSystem: false,
        canViewAuditLogs: false,
        canVerifyBilling: false,
        canPackRabForBilling: false,
        canViewDrawings: false,
      };
    case 'QS':
      return {
        canViewEmployeePrivate: false,
        canSubmitEmployeeAttendance: false,
        canManageOwnLabourers: false,
        canSubmitDlr: false,
        canVerifyAssignedBuildings: false,
        canRecordEarlyExit: false,
        canApproveHr: false,
        canEditAttendance: false,
        canViewRates: true,
        canEditRates: true,
        canExportReports: true,
        canManageSystem: false,
        canViewAuditLogs: false,
        canVerifyBilling: true,
        canPackRabForBilling: false,
        canViewDrawings: true,
      };
    case 'Project Manager':
      return {
        canViewEmployeePrivate: false,
        canSubmitEmployeeAttendance: false,
        canManageOwnLabourers: false,
        canSubmitDlr: false,
        canVerifyAssignedBuildings: true,
        canRecordEarlyExit: false,
        canApproveHr: false,
        canEditAttendance: false,
        canViewRates: true,
        canEditRates: false,
        canExportReports: true,
        canManageSystem: false,
        canViewAuditLogs: false,
        canVerifyBilling: true,
        canPackRabForBilling: true,
        canViewDrawings: true,
      };
    case 'QC Engineer':
      return {
        canViewEmployeePrivate: false,
        canSubmitEmployeeAttendance: false,
        canManageOwnLabourers: false,
        canSubmitDlr: false,
        canVerifyAssignedBuildings: false,
        canRecordEarlyExit: false,
        canApproveHr: false,
        canEditAttendance: false,
        canViewRates: false,
        canEditRates: false,
        canExportReports: true,
        canManageSystem: false,
        canViewAuditLogs: false,
        canVerifyBilling: false,
        canPackRabForBilling: false,
        canViewDrawings: true,
      };
    case 'IT Employee':
      return {
        canViewEmployeePrivate: false,
        canSubmitEmployeeAttendance: false,
        canManageOwnLabourers: false,
        canSubmitDlr: false,
        canVerifyAssignedBuildings: false,
        canRecordEarlyExit: false,
        canApproveHr: false,
        canEditAttendance: false,
        canViewRates: false,
        canEditRates: false,
        canExportReports: true,
        canManageSystem: false,
        canViewAuditLogs: true,
        canVerifyBilling: false,
        canPackRabForBilling: false,
        canViewDrawings: true,
      };
    case 'Planning':
    case 'Management':
      return {
        canViewEmployeePrivate: false,
        canSubmitEmployeeAttendance: false,
        canManageOwnLabourers: false,
        canSubmitDlr: false,
        canVerifyAssignedBuildings: false,
        canRecordEarlyExit: false,
        canApproveHr: false,
        canEditAttendance: false,
        canViewRates: false,
        canEditRates: false,
        canExportReports: true,
        canManageSystem: false,
        canViewAuditLogs: false,
        canVerifyBilling: false,
        canPackRabForBilling: false,
        canViewDrawings: true,
      };
  }
}

export const ALL_CONFIGURABLE_TABS: Array<{ id: NavTab; label: string }> = [
  { id: 'dashboard', label: 'Command Center' },
  { id: 'scanner', label: 'AI Report Scanner' },
  { id: 'dlr', label: 'DLR Labours Attendance' },
  { id: 'hr-nmr', label: 'HR & NMR Rates' },
  { id: 'rab', label: 'Subcontractors Bills' },
  { id: 'masters', label: 'Masters & Geofence' },
  { id: 'users', label: 'Users & Permissions' },
  { id: 'drawings', label: 'Drawings' },
  { id: 'photos', label: 'Photo Timeline' },
  { id: 'snags', label: 'Snag Punch List' },
  { id: 'reports', label: 'Analytics & DPR/DLR' },
  { id: 'excel', label: 'Excel Workbook' },
];

export const DEFAULT_ROLE_TAB_MATRIX: RoleTabMatrix = {
  'System Administrator': ALL_CONFIGURABLE_TABS.map((t) => t.id),
  HR: ['dlr', 'hr-nmr', 'masters', 'users', 'dashboard', 'reports', 'excel'],
  'Site Engineer': ['dlr', 'rab', 'masters', 'drawings', 'photos', 'snags', 'scanner', 'reports', 'dashboard'],
  Foreman: ['dlr', 'rab', 'masters', 'drawings', 'photos', 'snags', 'reports'],
  Subcontractor: ['dlr', 'rab', 'masters'],
  'Billing Engineer': ['rab', 'hr-nmr', 'dlr', 'drawings', 'dashboard', 'reports', 'excel'],
  'QC Engineer': ['dashboard', 'dlr', 'drawings', 'photos', 'snags', 'reports'],
  'IT Employee': ['dashboard', 'dlr', 'masters', 'reports', 'excel'],
  QS: ['rab', 'hr-nmr', 'dlr', 'drawings', 'dashboard', 'reports', 'excel'],
  'Project Manager': ['dashboard', 'dlr', 'hr-nmr', 'rab', 'masters', 'drawings', 'photos', 'snags', 'reports', 'excel'],
  Planning: ['dashboard', 'dlr', 'drawings', 'photos', 'snags', 'reports', 'excel'],
  Management: ['dashboard', 'dlr', 'rab', 'drawings', 'photos', 'snags', 'reports', 'excel'],
  Employee: [],
};

export function isTabAllowedWithMatrix(
  tab: NavTab,
  user: Pick<UserSessionProfile, 'role' | 'isSuperAdmin'> | null,
  matrix?: RoleTabMatrix
): boolean {
  if (!user) return false;
  if (user.isSuperAdmin || user.role === 'System Administrator') return true;
  if (tab === 'users') return user.role === 'HR';
  const configured = matrix?.[user.role];
  const allowedList = Array.isArray(configured) ? configured : DEFAULT_ROLE_TAB_MATRIX[user.role] ?? [];
  return allowedList.includes(tab);
}

export function normalizeAadhaarDigits(raw: string): string {
  return (raw || '').replace(/\D/g, '');
}

export function isMaskedAadhaar(raw: string): boolean {
  return /^X{4}-X{4}-\d{4}$/.test((raw || '').trim());
}

export function isValidAadhaarDigits(raw: string): boolean {
  return /^\d{12}$/.test(normalizeAadhaarDigits(raw));
}

export function maskAadhaar(raw: string): string {
  const trimmed = (raw || '').trim();
  if (isMaskedAadhaar(trimmed)) return trimmed;
  const digits = normalizeAadhaarDigits(trimmed);
  if (digits.length !== 12) return '';
  return `XXXX-XXXX-${digits.slice(-4)}`;
}

export const MAX_WORKERS_PER_PHOTO = 10;
export const MAX_DLR_GROUP_PHOTOS = 200;

export function getRequiredPhotoCount(workerCount: number): number {
  if (!Number.isFinite(workerCount) || workerCount <= 0) return 1;
  return Math.max(1, Math.ceil(workerCount / MAX_WORKERS_PER_PHOTO));
}

export function isValidDlrPhotoCount(count: number): boolean {
  return Number.isInteger(count) && count >= 1 && count <= MAX_DLR_GROUP_PHOTOS;
}

/**
 * Only Subcontractor, Site Engineer, and Foreman verify live GPS when submitting DLR attendance.
 */
export function roleRequiresGps(role: UserRole): boolean {
  return role === 'Subcontractor' || role === 'Site Engineer' || role === 'Foreman';
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Haversine distance in meters between two GPS coordinates.
 */
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function evaluateGeofence(
  lat: number,
  lng: number,
  accuracyMeters: number,
  geofence: GeofenceConfig,
  spoofingDetected = false
): {
  distanceMeters: number;
  geofenceStatus: 'Inside' | 'Outside' | 'Poor GPS';
  exceptionFlag: boolean;
  exceptionReason: string;
} {
  const distanceMeters = haversineMeters(lat, lng, geofence.centerLat, geofence.centerLng);
  if (spoofingDetected) {
    return {
      distanceMeters,
      geofenceStatus: 'Outside',
      exceptionFlag: true,
      exceptionReason: 'Possible mock location / GPS spoofing indicator detected — routed to HR.',
    };
  }
  if (accuracyMeters > geofence.accuracyToleranceMeters) {
    return {
      distanceMeters,
      geofenceStatus: 'Poor GPS',
      exceptionFlag: true,
      exceptionReason: `Poor GPS accuracy (${Math.round(accuracyMeters)}m > ${geofence.accuracyToleranceMeters}m tolerance) — retained for HR review.`,
    };
  }
  if (distanceMeters > geofence.radiusMeters) {
    return {
      distanceMeters,
      geofenceStatus: 'Outside',
      exceptionFlag: true,
      exceptionReason: `Location is ${distanceMeters}m from ${geofence.projectName} geofence (limit ${geofence.radiusMeters}m).`,
    };
  }
  return {
    distanceMeters,
    geofenceStatus: 'Inside',
    exceptionFlag: false,
    exceptionReason: '',
  };
}

export function parseHhMmToMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Calculates shift working hours between two ISO timestamps.
 * Properly handles night shifts crossing midnight (e.g. 14 Nov 19:30 -> 15 Nov 07:30 = 12h).
 */
export function computeShiftWorkingHours(
  checkInIso: string,
  checkOutIso: string,
  breakMinutes = 0
): number {
  const start = new Date(checkInIso).getTime();
  const end = new Date(checkOutIso).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  const rawMinutes = (end - start) / 60000 - Math.max(0, breakMinutes);
  return round2(Math.max(0, rawMinutes / 60));
}

/**
 * Determines the logical shift start date so a night-shift checkout on the next morning
 * closes the existing open shift instead of creating a duplicate new shift.
 */
export function findOpenShiftForEmployee(
  events: EmployeeAttendanceEvent[],
  employeeId: string
): EmployeeAttendanceEvent | null {
  return (
    events.find(
      (e) =>
        e.employeeId === employeeId &&
        e.status === 'Open Shift' &&
        !e.checkOutTime
    ) ?? null
  );
}

/**
 * Calculates actual working hours for a labourer considering early exit and optional return.
 * Time spent away from site is NEVER counted as working hours.
 * Merges multiple/overlapping away intervals and avoids deducting a full midday break
 * when a worker leaves permanently with <= 5 hours of worked span.
 */
export function computeWorkingIntervalHours(
  inTime: string,
  outTime: string,
  earlyExits: Pick<EarlyExitEvent, 'exitTime' | 'returnTime' | 'approvalStatus'>[] = [],
  breakMinutes = 0
): number {
  const startMin = parseHhMmToMinutes(inTime);
  let endMin = parseHhMmToMinutes(outTime);
  if (startMin === null || endMin === null) return 0;
  if (endMin < startMin) {
    // Handle night shift crossing midnight
    endMin += 1440;
  }

  const awayIntervals: Array<[number, number]> = [];

  for (const ev of earlyExits) {
    if (ev.approvalStatus === 'Rejected') continue;
    const exRaw = parseHhMmToMinutes(ev.exitTime);
    if (exRaw === null) continue;
    const exitMin = exRaw < startMin ? exRaw + 1440 : exRaw;
    if (exitMin >= endMin || exitMin < startMin) continue;

    if (ev.returnTime) {
      const retRaw = parseHhMmToMinutes(ev.returnTime);
      if (retRaw !== null) {
        const retMin = retRaw < exitMin ? retRaw + 1440 : retRaw;
        const awayEnd = Math.min(retMin, endMin);
        if (awayEnd > exitMin) {
          awayIntervals.push([exitMin, awayEnd]);
        }
        continue;
      }
    }
    // No return event recorded — worker left early for the remainder of the shift
    awayIntervals.push([exitMin, endMin]);
  }

  // Merge overlapping away-from-site intervals so time away is neither undercounted nor double-deducted
  awayIntervals.sort((a, b) => a[0] - b[0]);
  let awayMinutes = 0;
  let activeStart = -1;
  let activeEnd = -1;
  for (const [s, e] of awayIntervals) {
    if (activeStart === -1) {
      activeStart = s;
      activeEnd = e;
    } else if (s <= activeEnd) {
      activeEnd = Math.max(activeEnd, e);
    } else {
      awayMinutes += activeEnd - activeStart;
      activeStart = s;
      activeEnd = e;
    }
  }
  if (activeStart !== -1) {
    awayMinutes += activeEnd - activeStart;
  }

  const workedSpanMinutes = Math.max(0, endMin - startMin - awayMinutes);
  const appliedBreak = workedSpanMinutes > 300 ? Math.max(0, breakMinutes) : 0;
  const netMinutes = Math.max(0, workedSpanMinutes - appliedBreak);
  return round2(Math.min(MAX_SHIFT_HOURS, netMinutes / 60));
}

/**
 * Checks whether a submission timestamp is late against the configured HH:MM deadline.
 */
export function isSubmissionLate(submittedAtIso: string, deadlineHhMm: string): boolean {
  const d = new Date(submittedAtIso);
  if (Number.isNaN(d.getTime())) return false;
  const deadlineMin = parseHhMmToMinutes(deadlineHhMm);
  if (deadlineMin === null) return false;
  const subMin = d.getHours() * 60 + d.getMinutes();
  return subMin > deadlineMin;
}

/**
 * Detects duplicate labourer allocations on the same date, session, and shift across buildings.
 * Returns a map from labourId -> array of buildings where they are duplicated.
 */
export function findDuplicateLabourAllocations(
  submissions: DlrSubmission[],
  attendanceDate: string,
  session: AttendanceSessionType,
  shiftId?: string
): Record<string, AllowedBuilding[]> {
  const map = new Map<string, Set<AllowedBuilding>>();
  for (const sub of submissions) {
    if (sub.attendanceDate !== attendanceDate || sub.session !== session) continue;
    if (shiftId && sub.shiftId !== shiftId) continue;
    if (sub.status === 'Rejected') continue;
    for (const lid of sub.labourIds) {
      const set = map.get(lid) ?? new Set<AllowedBuilding>();
      set.add(sub.building);
      map.set(lid, set);
    }
  }
  const duplicates: Record<string, AllowedBuilding[]> = {};
  for (const [lid, bSet] of map.entries()) {
    if (bSet.size > 1) {
      duplicates[lid] = Array.from(bSet);
    }
  }
  return duplicates;
}

/**
 * Finds whether candidate labour IDs conflict with another building on the same date/session/shift.
 */
export function checkAllocationConflicts(
  existingSubmissions: DlrSubmission[],
  candidateLabourIds: string[],
  attendanceDate: string,
  session: AttendanceSessionType,
  shiftId: string,
  targetBuilding: AllowedBuilding,
  excludeSubmissionId?: string
): Array<{ labourId: string; existingBuilding: AllowedBuilding }> {
  const conflicts: Array<{ labourId: string; existingBuilding: AllowedBuilding }> = [];
  const candidateSet = new Set(candidateLabourIds);
  for (const sub of existingSubmissions) {
    if (sub.id === excludeSubmissionId) continue;
    if (sub.attendanceDate !== attendanceDate || sub.session !== session || sub.shiftId !== shiftId) continue;
    if (sub.building === targetBuilding || sub.status === 'Rejected') continue;
    for (const lid of sub.labourIds) {
      if (candidateSet.has(lid)) {
        conflicts.push({ labourId: lid, existingBuilding: sub.building });
      }
    }
  }
  return conflicts;
}

/**
 * Finds active labourers not assigned to any building submission for the selected date & session.
 */
export function findUnassignedLabourers(
  labourers: LabourMaster[],
  submissions: DlrSubmission[],
  attendanceDate: string,
  session: AttendanceSessionType
): LabourMaster[] {
  const assignedIds = new Set<string>();
  for (const sub of submissions) {
    if (sub.attendanceDate !== attendanceDate || sub.session !== session || sub.status === 'Rejected') continue;
    for (const lid of sub.labourIds) assignedIds.add(lid);
  }
  return labourers.filter((l) => l.active && !assignedIds.has(l.id));
}

/**
 * Finds the applicable contractor-specific hourly rate effective on or before targetDate.
 * Never retroactively applies a future rate to older attendance.
 */
export function getEffectiveHourlyRate(
  rates: NmrRateEntry[],
  contractorId: string,
  designation: string,
  targetDate: string
): NmrRateEntry | null {
  const normDesig = designation.trim().toLowerCase();
  const candidates = rates
    .filter(
      (r) =>
        r.active &&
        r.contractorId === contractorId &&
        r.designation.trim().toLowerCase() === normDesig &&
        r.effectiveFrom <= targetDate
    )
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  return candidates[0] ?? null;
}

const STATUS_PRIORITY: Record<DlrSubmission['status'], number> = {
  'HR Approved': 0,
  Verified: 1,
  Submitted: 2,
  Returned: 3,
  Draft: 4,
  Rejected: 5,
};

function sortDlrSubmissionsForConsolidation(submissions: DlrSubmission[]): DlrSubmission[] {
  return [...submissions].sort((a, b) => {
    if (a.attendanceDate !== b.attendanceDate) return a.attendanceDate.localeCompare(b.attendanceDate);
    if (a.session !== b.session) return a.session === 'Morning' ? -1 : 1;
    return (STATUS_PRIORITY[a.status] ?? 9) - (STATUS_PRIORITY[b.status] ?? 9);
  });
}

/**
 * Determines HR-controlled billing basis for a worker on a submission.
 * Explicit submission tag set by HR overrides labourer master tag.
 */
export function resolveEffectiveBillingMode(
  sub?: Pick<DlrSubmission, 'workBillingMode'> | null,
  labour?: Pick<LabourMaster, 'billingType'> | null
): 'NMR' | 'RATE' | 'Unassigned' {
  if (sub?.workBillingMode === 'NMR' || sub?.workBillingMode === 'RATE') {
    return sub.workBillingMode;
  }
  if (labour?.billingType === 'NMR' || labour?.billingType === 'RATE') {
    return labour.billingType;
  }
  return 'Unassigned';
}

/**
 * Resolves accurate paired (inTime, outTime) for a labourer across a day's
 * Check-In (Morning/Night Start) and Check-Out (Evening/Night End) DLRs.
 * Prevents a Check-In row's blank/default out-time from masking the real Check-Out time.
 */
export function resolvePairedLabourTimes(
  daySubs: DlrSubmission[],
  labourId: string,
  building: string,
  contractorId: string,
  shift?: Pick<ShiftDefinition, 'startTime' | 'endTime' | 'crossesMidnight' | 'name'> | null
): { inTime: string; outTime: string; checkInSub: DlrSubmission | null; checkOutSub: DlrSubmission | null } {
  const matches = daySubs.filter(
    (s) =>
      s.status !== 'Rejected' &&
      s.building === building &&
      s.contractorId === contractorId &&
      s.labourIds.includes(labourId)
  );
  const checkInMatches = matches.filter((s) =>
    s.attendancePhase ? s.attendancePhase === 'Check-In' : s.session === 'Morning'
  );
  const checkOutMatches = matches.filter((s) =>
    s.attendancePhase ? s.attendancePhase === 'Check-Out' : s.session === 'Evening'
  );

  // Pick highest-status Check-In and Check-Out submissions
  const sortByStatus = (arr: DlrSubmission[]) =>
    [...arr].sort((a, b) => (STATUS_PRIORITY[a.status] ?? 9) - (STATUS_PRIORITY[b.status] ?? 9));

  const checkInSub = sortByStatus(checkInMatches)[0] ?? null;
  const checkOutSub = sortByStatus(checkOutMatches)[0] ?? null;

  const inMark = checkInSub?.marks[labourId];
  const outMark = checkOutSub?.marks[labourId];

  const inTime = (inMark?.inTime || outMark?.inTime || checkInSub?.photoCapturedHhMm || shift?.startTime || '').trim();
  const outTime = (outMark?.outTime || checkOutSub?.photoCapturedHhMm || inMark?.outTime || '').trim();

  return { inTime, outTime, checkInSub, checkOutSub };
}

/**
 * Computes daily consolidated labour attendance rows (one row per Present labourer per date)
 * with accurate paired Check-In/Check-Out times and HR billing classification.
 */
export function computeNmrRows(
  state: AttendanceWorkspaceState,
  targetDate?: string
): NmrCalculationRow[] {
  const labourMap = new Map<string, LabourMaster>(state.labourers.map((l) => [l.id, l]));
  const contractorMap = new Map<string, ContractorMaster>(state.contractors.map((c) => [c.id, c]));
  const shiftMap = new Map<string, ShiftDefinition>(state.shifts.map((s) => [s.id, s]));

  const nonRejectedSubs = state.dlrSubmissions.filter(
    (s) => (!targetDate || s.attendanceDate === targetDate) && s.status !== 'Rejected'
  );
  const sortedSubs = sortDlrSubmissionsForConsolidation(nonRejectedSubs);

  const seenDayLabour = new Set<string>();
  const rows: NmrCalculationRow[] = [];

  for (const sub of sortedSubs) {
    const shift = shiftMap.get(sub.shiftId);
    const contractor = contractorMap.get(sub.contractorId);
    if (!contractor) continue;

    const sameDaySubs = nonRejectedSubs.filter((s) => s.attendanceDate === sub.attendanceDate);

    for (const lid of sub.labourIds) {
      const dedupeKey = `${sub.attendanceDate}__${lid}`;
      if (seenDayLabour.has(dedupeKey)) continue;

      const labour = labourMap.get(lid);
      if (!labour) continue;
      const mark = sub.marks[lid];
      if (!mark || mark.verificationStatus !== 'Present') continue;

      seenDayLabour.add(dedupeKey);

      const paired = resolvePairedLabourTimes(sameDaySubs, lid, sub.building, sub.contractorId, shift);
      const effectiveIn = paired.inTime || mark.inTime || shift?.startTime || '';
      const effectiveOut = paired.outTime || mark.outTime || '';

      const workerExits = state.earlyExits.filter(
        (ex) => ex.attendanceDate === sub.attendanceDate && ex.labourId === lid
      );
      const activeExits = workerExits.filter((ex) => ex.approvalStatus !== 'Rejected');
      const intervalHours =
        effectiveIn && effectiveOut
          ? computeWorkingIntervalHours(
              effectiveIn,
              effectiveOut,
              workerExits,
              shift?.breakMinutes ?? 0
            )
          : 0;

      const outMarkHours = paired.checkOutSub?.marks[lid]?.approvedHours ?? 0;
      const rawApprovedHours = outMarkHours > 0 ? outMarkHours : mark.approvedHours;
      const calcHours =
        effectiveIn && effectiveOut
          ? intervalHours > 0
            ? Math.min(MAX_SHIFT_HOURS, intervalHours)
            : Math.min(MAX_SHIFT_HOURS, rawApprovedHours)
          : activeExits.length > 0
            ? 0
            : Math.min(MAX_SHIFT_HOURS, rawApprovedHours);

      // Prefer HR's tag on Check-Out or Check-In submission, then labour master
      const billingBasis = resolveEffectiveBillingMode(
        paired.checkOutSub?.workBillingMode
          ? paired.checkOutSub
          : paired.checkInSub?.workBillingMode
            ? paired.checkInSub
            : sub,
        labour
      );

      const effectiveDesignation =
        paired.checkOutSub?.marks[lid]?.actualDesignation || mark.actualDesignation || labour.designation;
      const rateEntry =
        billingBasis === 'NMR'
          ? getEffectiveHourlyRate(
              state.nmrRates,
              sub.contractorId,
              effectiveDesignation,
              sub.attendanceDate
            )
          : null;
      const hourlyRate = rateEntry?.hourlyRate ?? 0;

      rows.push({
        attendanceDate: sub.attendanceDate,
        labourId: lid,
        labourCode: labour.labourCode,
        labourName: labour.name,
        contractorId: contractor.id,
        contractorName: contractor.name,
        building: sub.building,
        category: labour.category,
        designation: effectiveDesignation,
        inTime: effectiveIn,
        outTime: effectiveOut,
        billingType: billingBasis,
        approvedHours: round2(calcHours),
        hourlyRate,
        effectiveFrom: rateEntry?.effectiveFrom ?? (billingBasis === 'NMR' ? 'No Rate' : billingBasis),
        amount: billingBasis === 'NMR' ? round2(calcHours * hourlyRate) : 0,
        hrStatus: paired.checkOutSub?.status === 'HR Approved' || sub.status === 'HR Approved'
          ? 'HR Approved'
          : paired.checkOutSub?.status === 'Verified' || sub.status === 'Verified'
            ? 'Verified'
            : sub.status,
      });
    }
  }

  return rows;
}

/**
 * Generates in-app notification alerts covering all 10 triggers from SRS Section 16.
 */
export function computeAttendanceNotifications(
  state: AttendanceWorkspaceState,
  targetDate: string
): AttendanceNotification[] {
  const alerts: AttendanceNotification[] = [];
  const contractorMap = new Map(state.contractors.map((c) => [c.id, c.name]));
  const morningSubs = state.dlrSubmissions.filter(
    (s) => s.attendanceDate === targetDate && s.session === 'Morning'
  );
  const eveningSubs = state.dlrSubmissions.filter(
    (s) => s.attendanceDate === targetDate && s.session === 'Evening'
  );
  const submittedMorningContractors = new Set(morningSubs.map((s) => s.contractorId));
  const submittedEveningContractors = new Set(eveningSubs.map((s) => s.contractorId));

  // 1. Morning attendance not submitted
  for (const c of state.contractors) {
    if (c.active && !submittedMorningContractors.has(c.id)) {
      alerts.push({
        id: `n_miss_am_${c.id}`,
        trigger: 'Morning Not Submitted',
        severity: 'critical',
        recipient: 'Subcontractor & HR',
        title: `${c.name} morning DLR pending`,
        detail: `No building-wise morning labour list received yet for ${targetDate} (target before ${state.geofence.morningDeadline}).`,
        contractorId: c.id,
        read: false,
        createdAt: `${targetDate}T08:45:00`,
      });
    }
  }

  // 2–5. New submissions, verification pending, returned, late
  for (const sub of state.dlrSubmissions.filter((s) => s.attendanceDate === targetDate)) {
    const cName = contractorMap.get(sub.contractorId) ?? 'Contractor';
    if (sub.status === 'Submitted') {
      alerts.push({
        id: `n_ver_${sub.id}`,
        trigger: 'Verification Pending',
        severity: 'warning',
        recipient: `Site Engineer (${sub.building})`,
        title: `${sub.building} ${sub.session} DLR awaiting verification`,
        detail: `${cName} submitted ${sub.labourIds.length} labourer(s) with group photo evidence.`,
        building: sub.building,
        contractorId: sub.contractorId,
        read: false,
        createdAt: sub.submittedAt,
      });
    }
    if (sub.status === 'Returned') {
      alerts.push({
        id: `n_ret_${sub.id}`,
        trigger: 'Submission Returned',
        severity: 'critical',
        recipient: cName,
        title: `${sub.building} ${sub.session} DLR returned for correction`,
        detail: sub.engineerRemarks || 'Site engineer flagged discrepancies for contractor correction.',
        building: sub.building,
        contractorId: sub.contractorId,
        read: false,
        createdAt: sub.verifiedAt || sub.submittedAt,
      });
    }
    if (sub.isLate && sub.session === 'Morning') {
      alerts.push({
        id: `n_late_${sub.id}`,
        trigger: 'Morning Deadline Missed',
        severity: 'warning',
        recipient: 'Subcontractor & HR',
        title: `Late morning submission: ${sub.building}`,
        detail: `${cName} submitted after ${state.geofence.morningDeadline} deadline.`,
        building: sub.building,
        contractorId: sub.contractorId,
        read: false,
        createdAt: sub.submittedAt,
      });
    }
    if (sub.status === 'Verified') {
      alerts.push({
        id: `n_nmr_${sub.id}`,
        trigger: 'NMR Ready',
        severity: 'info',
        recipient: 'HR & QS',
        title: `${sub.building} ready for HR approval & NMR`,
        detail: `${cName} (${sub.labourIds.length} workers) verified by ${sub.verifiedBy || 'Engineer'}.`,
        building: sub.building,
        contractorId: sub.contractorId,
        read: false,
        createdAt: sub.verifiedAt || sub.submittedAt,
      });
    }
    if (sub.status === 'HR Approved') {
      alerts.push({
        id: `n_app_${sub.id}`,
        trigger: 'Final Approved',
        severity: 'info',
        recipient: 'Planning, QS & Management',
        title: `${sub.building} ${sub.session} attendance finalised`,
        detail: `${cName} approved by ${sub.hrApprovedBy || 'HR'} for NMR & reporting.`,
        building: sub.building,
        contractorId: sub.contractorId,
        read: true,
        createdAt: sub.hrApprovedAt || sub.submittedAt,
      });
    }
  }

  // 6. Evening pending
  for (const c of state.contractors) {
    if (c.active && submittedMorningContractors.has(c.id) && !submittedEveningContractors.has(c.id)) {
      alerts.push({
        id: `n_miss_pm_${c.id}`,
        trigger: 'Evening Pending',
        severity: 'info',
        recipient: c.name,
        title: `${c.name} evening reconciliation pending`,
        detail: `Submit separate evening group photo & roll call before ${state.geofence.eveningDeadline}.`,
        contractorId: c.id,
        read: false,
        createdAt: `${targetDate}T17:30:00`,
      });
    }
  }

  // 7. Early exits recorded
  for (const ex of state.earlyExits.filter((e) => e.attendanceDate === targetDate)) {
    alerts.push({
      id: `n_exit_${ex.id}`,
      trigger: 'Early Exit Recorded',
      severity: ex.approvalStatus === 'Pending' ? 'warning' : 'info',
      recipient: `Engineer (${ex.building}) & HR`,
      title: `Early exit logged at ${ex.exitTime} (${ex.building})`,
      detail: `Reason: ${ex.reason} · ${ex.corroboration}${ex.returnTime ? ` · Returned ${ex.returnTime}` : ''}.`,
      building: ex.building,
      contractorId: ex.contractorId,
      read: ex.approvalStatus !== 'Pending',
      createdAt: ex.createdAt,
    });
  }

  // 8. Duplicate allocations
  const duplicates = findDuplicateLabourAllocations(state.dlrSubmissions, targetDate, 'Morning');
  const dupEntries = Object.entries(duplicates);
  if (dupEntries.length > 0) {
    alerts.push({
      id: `n_dup_${targetDate}`,
      trigger: 'Duplicate Allocation',
      severity: 'critical',
      recipient: 'Subcontractor & HR',
      title: `${dupEntries.length} duplicate labour assignment(s) detected`,
      detail: `Same Labour ID assigned to overlapping buildings on ${targetDate}. Resolve before HR approval.`,
      read: false,
      createdAt: `${targetDate}T09:10:00`,
    });
  }

  return alerts;
}

export interface LabourExcelExportOptions {
  contractorId?: string;
  allowedBuildings?: AllowedBuilding[];
  includeRates?: boolean;
}

export interface EmployeeExcelExportOptions {
  employeeId?: string;
  canViewPrivate?: boolean;
}

/**
 * Builds the 10-sheet Labour DLR & NMR Excel Workbook (SRS Section 15).
 * Ensures each labourer is counted ONCE in consolidated daily attendance, with separate
 * time-detail/exit sheets so totals are never double-counted.
 */
export function buildLabourDlrWorkbook(
  state: AttendanceWorkspaceState,
  targetDate: string,
  options: LabourExcelExportOptions = {}
): XLSX.WorkBook {
  const { contractorId, allowedBuildings, includeRates = true } = options;
  const buildingSet = allowedBuildings && allowedBuildings.length > 0 ? new Set(allowedBuildings) : null;

  const scopedSubs = state.dlrSubmissions.filter((s) => {
    if (contractorId && s.contractorId !== contractorId) return false;
    if (buildingSet && !buildingSet.has(s.building)) return false;
    return true;
  });
  const scopedLabourers = state.labourers.filter((l) => (!contractorId || l.contractorId === contractorId));
  const scopedContractors = state.contractors.filter((c) => (!contractorId || c.id === contractorId));
  const scopedExits = state.earlyExits.filter((ex) => {
    if (contractorId && ex.contractorId !== contractorId) return false;
    if (buildingSet && !buildingSet.has(ex.building)) return false;
    return true;
  });

  const scopedState: AttendanceWorkspaceState = {
    ...state,
    contractors: scopedContractors,
    labourers: scopedLabourers,
    dlrSubmissions: scopedSubs,
    earlyExits: scopedExits,
  };

  const wb = XLSX.utils.book_new();
  const contractorMap = new Map(scopedContractors.map((c) => [c.id, c]));
  const labourMap = new Map(scopedLabourers.map((l) => [l.id, l]));
  const daySubs = sortDlrSubmissionsForConsolidation(
    scopedSubs.filter((s) => s.attendanceDate === targetDate && s.status !== 'Rejected')
  );
  const nmrRows = computeNmrRows(scopedState, targetDate);

  const resolveDayWorkForLabour = (building: string, contractorIdVal: string, labourId: string) => {
    const matches = daySubs.filter(
      (s) =>
        s.building === building &&
        s.contractorId === contractorIdVal &&
        s.labourIds.includes(labourId)
    );
    const withWork = matches
      .filter((s) => Boolean(getSubmissionWorkText(s)))
      .sort((a, b) => {
        const aOut = a.attendancePhase === 'Check-Out' || a.session === 'Evening' ? 1 : 0;
        const bOut = b.attendancePhase === 'Check-Out' || b.session === 'Evening' ? 1 : 0;
        return bOut - aOut;
      });
    return withWork[0] ?? matches[0] ?? null;
  };

  const joinUniqueWorks = (subs: DlrSubmission[]): string => {
    const set = new Set<string>();
    for (const s of subs) {
      const txt = getSubmissionWorkText(s);
      if (txt) set.add(txt);
    }
    return Array.from(set).join(' || ') || '—';
  };

  // Sheet 01 - Daily Labour Attendance (unique per labourer per date)
  const dailyRows = nmrRows.map((r) => {
    const sub = daySubs.find(
      (s) =>
        s.building === r.building &&
        s.contractorId === r.contractorId &&
        s.labourIds.includes(r.labourId) &&
        s.marks[r.labourId]?.verificationStatus === 'Present'
    );
    const workSub = resolveDayWorkForLabour(r.building, r.contractorId, r.labourId);
    const mark = sub?.marks[r.labourId];
    return {
      'Labour ID': r.labourCode,
      Name: r.labourName,
      Contractor: r.contractorName,
      Date: r.attendanceDate,
      Building: r.building,
      'Floor / Grid': getSubmissionFloorGridText(workSub) || '—',
      Work: getSubmissionWorkText(workSub) || '—',
      Category: r.category,
      Designation: r.designation,
      'Billing Basis (HR)': r.billingType ?? 'Unassigned',
      'In Time': r.inTime || mark?.inTime || '—',
      'Out Time': r.outTime || mark?.outTime || '—',
      'Approved Hours': r.approvedHours,
      'Verification Status': mark?.verificationStatus ?? 'Present',
      'HR Status': r.hrStatus,
    };
  });
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(dailyRows.length ? dailyRows : [{ Message: `No labour attendance on ${targetDate}` }]),
    '01 - Daily Labour Attendance'
  );

  // Sheet 02 - Contractor Summary
  const contractorRows = scopedContractors.map((c) => {
    const reg = scopedLabourers.filter((l) => l.contractorId === c.id && l.active).length;
    const cNmr = nmrRows.filter((r) => r.contractorId === c.id);
    const cSubs = daySubs.filter((s) => s.contractorId === c.id);
    const approved = cNmr.filter((r) => r.hrStatus === 'HR Approved').length;
    const pending = cNmr.filter((r) => r.hrStatus !== 'HR Approved').length;
    const absent = Math.max(0, reg - cNmr.length);
    return {
      'Contractor ID': c.contractorCode,
      Contractor: c.name,
      Registered: reg,
      Present: cNmr.length,
      'Absent / Unassigned': absent,
      'Pending Approval': pending,
      Approved: approved,
      'Approved Hours': round2(cNmr.reduce((s, r) => s + r.approvedHours, 0)),
      Work: joinUniqueWorks(cSubs),
      ...(includeRates ? { 'Total NMR (INR)': round2(cNmr.reduce((s, r) => s + r.amount, 0)) } : {}),
    };
  });
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(contractorRows.length ? contractorRows : [{ Message: 'No contractors in scope' }]),
    '02 - Contractor Summary'
  );

  // Sheet 03 - Building Summary
  const buildingTotals = new Map<string, { present: number; hours: number; amount: number }>();
  for (const r of nmrRows) {
    const prev = buildingTotals.get(r.building) ?? { present: 0, hours: 0, amount: 0 };
    buildingTotals.set(r.building, {
      present: prev.present + 1,
      hours: round2(prev.hours + r.approvedHours),
      amount: round2(prev.amount + r.amount),
    });
  }
  const buildingRows = Array.from(buildingTotals.entries()).map(([building, stats]) => ({
    Building: building,
    'Unique Labourers': stats.present,
    'Approved Hours': stats.hours,
    Work: joinUniqueWorks(daySubs.filter((s) => s.building === building)),
    ...(includeRates ? { 'NMR Amount (INR)': stats.amount } : {}),
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(buildingRows.length ? buildingRows : [{ Message: 'No building data' }]),
    '03 - Building Summary'
  );

  // Sheet 04 - Designation Summary
  const desigTotals = new Map<string, { category: string; count: number; hours: number }>();
  for (const r of nmrRows) {
    const prev = desigTotals.get(r.designation) ?? { category: r.category, count: 0, hours: 0 };
    desigTotals.set(r.designation, {
      category: r.category,
      count: prev.count + 1,
      hours: round2(prev.hours + r.approvedHours),
    });
  }
  const desigRows = Array.from(desigTotals.entries()).map(([designation, s]) => {
    const matchedSubs = daySubs.filter((sub) =>
      sub.labourIds.some((lid) => {
        const lb = labourMap.get(lid);
        return (sub.marks[lid]?.actualDesignation || lb?.designation) === designation;
      })
    );
    return {
      Designation: designation,
      Category: s.category,
      Count: s.count,
      'Total Hours': s.hours,
      Work: joinUniqueWorks(matchedSubs),
    };
  });
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(desigRows.length ? desigRows : [{ Message: 'No designations' }]),
    '04 - Designation Summary'
  );

  // Sheet 05 - Category Summary
  const catOrder = ['Skilled', 'Semi-skilled', 'Unskilled'] as const;
  const catRows = catOrder.map((cat) => {
    const matched = nmrRows.filter((r) => r.category === cat);
    const catSubs = daySubs.filter((sub) =>
      sub.labourIds.some((lid) => labourMap.get(lid)?.category === cat)
    );
    return {
      Category: cat,
      Count: matched.length,
      'Approved Hours': round2(matched.reduce((s, r) => s + r.approvedHours, 0)),
      Work: joinUniqueWorks(catSubs),
      ...(includeRates ? { 'NMR Amount (INR)': round2(matched.reduce((s, r) => s + r.amount, 0)) } : {}),
    };
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(catRows), '05 - Category Summary');

  // Sheet 06 - Time Details (separate intervals & building sessions so totals aren't double-counted)
  const timeRows: Array<Record<string, unknown>> = [];
  for (const sub of daySubs) {
    const fgText = getSubmissionFloorGridText(sub) || '—';
    const workText = getSubmissionWorkText(sub) || '—';
    for (const lid of sub.labourIds) {
      const labour = labourMap.get(lid);
      const mark = sub.marks[lid];
      timeRows.push({
        Date: sub.attendanceDate,
        Session: sub.session,
        Phase: sub.attendancePhase || (sub.session === 'Morning' ? 'Check-In' : 'Check-Out'),
        Building: sub.building,
        'Floor / Grid': fgText,
        Work: workText,
        'Labour ID': labour?.labourCode ?? lid,
        Name: labour?.name ?? 'Unknown',
        Contractor: contractorMap.get(sub.contractorId)?.name ?? sub.contractorId,
        'In Time': mark?.inTime ?? '',
        'Out Time': mark?.outTime ?? '',
        'Verification Status': mark?.verificationStatus ?? 'Present',
        'Approved Hours': mark?.approvedHours ?? 0,
        'Submitted At': sub.submittedAt,
        'Late Flag': sub.isLate ? 'LATE' : 'On Time',
      });
    }
  }
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(timeRows.length ? timeRows : [{ Message: 'No time intervals' }]),
    '06 - Time Details'
  );

  // Sheet 07 - Early Exit and Absence
  const unassigned = findUnassignedLabourers(scopedLabourers, scopedSubs, targetDate, 'Morning');
  const exitRows: Array<Record<string, unknown>> = [
    ...scopedExits
      .filter((ex) => ex.attendanceDate === targetDate)
      .map((ex) => {
        const wSub = resolveDayWorkForLabour(ex.building, ex.contractorId, ex.labourId);
        return {
          Type: 'Early Exit / Return',
          'Labour ID': labourMap.get(ex.labourId)?.labourCode ?? ex.labourId,
          Name: labourMap.get(ex.labourId)?.name ?? '',
          Contractor: contractorMap.get(ex.contractorId)?.name ?? '',
          Building: ex.building,
          Work: getSubmissionWorkText(wSub) || '—',
          'Exit Time': ex.exitTime,
          'Return Time': ex.returnTime || 'Did not return',
          Reason: ex.reason,
          Corroboration: ex.corroboration,
          'Approval Status': ex.approvalStatus,
          Remarks: ex.remarks,
        };
      }),
    ...unassigned.map((u) => ({
      Type: 'Unassigned / Absent',
      'Labour ID': u.labourCode,
      Name: u.name,
      Contractor: contractorMap.get(u.contractorId)?.name ?? '',
      Building: 'Unassigned',
      Work: '—',
      'Exit Time': '—',
      'Return Time': '—',
      Reason: 'Not allocated to Morning DLR',
      Corroboration: 'System Flag',
      'Approval Status': 'Exception',
      Remarks: '',
    })),
  ];
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(exitRows.length ? exitRows : [{ Message: 'No exits or absences' }]),
    '07 - Early Exit and Absence'
  );

  // Sheet 08 - Engineer Verification
  const verRows = daySubs.map((sub) => ({
    Date: sub.attendanceDate,
    Session: sub.session,
    Phase: sub.attendancePhase || (sub.session === 'Morning' ? 'Check-In' : 'Check-Out'),
    Building: sub.building,
    'Floor / Grid': getSubmissionFloorGridText(sub) || '—',
    Work: getSubmissionWorkText(sub) || '—',
    Contractor: contractorMap.get(sub.contractorId)?.name ?? '',
    'Headcount Listed': sub.labourIds.length,
    'Group Photo': sub.hasGroupPhoto ? `${sub.photoKeys?.length || 1} Attached` : 'Missing',
    Decision: sub.status,
    'Verified By': sub.verifiedBy || 'Pending',
    'Verified At': sub.verifiedAt || '',
    'Engineer Remarks': sub.engineerRemarks,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(verRows.length ? verRows : [{ Message: 'No verifications' }]),
    '08 - Engineer Verification'
  );

  // Sheet 09 - HR Approval
  const hrRows = daySubs.map((sub) => ({
    Date: sub.attendanceDate,
    Session: sub.session,
    Building: sub.building,
    'Floor / Grid': getSubmissionFloorGridText(sub) || '—',
    Work: getSubmissionWorkText(sub) || '—',
    Contractor: contractorMap.get(sub.contractorId)?.name ?? '',
    'Final Status': sub.status,
    Approver: sub.hrApprovedBy || 'Pending HR',
    'Approved At': sub.hrApprovedAt || '',
    'Correction Reason': sub.correctionReason || '',
    'HR Remarks': sub.hrRemarks || '',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(hrRows.length ? hrRows : [{ Message: 'No HR approvals' }]),
    '09 - HR Approval'
  );

  // Sheet 10 - NMR Calculation (STRICTLY NMR-tagged labours/submissions only — never RATE or unassigned)
  const nmrOnlyRows = nmrRows.filter((r) => r.billingType === 'NMR');
  const nmrSheetRows = nmrOnlyRows.map((r) => {
    const workSub = resolveDayWorkForLabour(r.building, r.contractorId, r.labourId);
    return {
      Date: r.attendanceDate,
      'Labour ID': r.labourCode,
      Name: r.labourName,
      Contractor: r.contractorName,
      Building: r.building,
      'Floor / Grid': getSubmissionFloorGridText(workSub) || '—',
      Work: getSubmissionWorkText(workSub) || '—',
      Category: r.category,
      Designation: r.designation,
      'Billing Basis (HR)': 'NMR',
      'In Time': r.inTime || '—',
      'Out Time': r.outTime || '—',
      'Approved Hours': r.approvedHours,
      ...(includeRates
        ? {
            'Effective Rate Date': r.effectiveFrom,
            'Hourly Rate (INR)': r.hourlyRate,
            'NMR Amount (INR)': r.amount,
          }
        : {}),
      Status: r.hrStatus,
    };
  });
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(nmrSheetRows.length ? nmrSheetRows : [{ Message: 'No HR-assigned NMR labours for this date' }]),
    '10 - NMR Calculation'
  );

  return wb;
}

export function buildSrsAttendanceWorkbook(
  state: AttendanceWorkspaceState,
  targetDate: string
): XLSX.WorkBook {
  return buildLabourDlrWorkbook(state, targetDate, { includeRates: true });
}

export function exportLabourDlrExcel(
  state: AttendanceWorkspaceState,
  targetDate: string,
  options: LabourExcelExportOptions = {}
): void {
  const wb = buildLabourDlrWorkbook(state, targetDate, options);
  XLSX.writeFile(wb, `EKK_DLR_Labours_${targetDate}.xlsx`);
}

export function exportSrsAttendanceExcel(
  state: AttendanceWorkspaceState,
  targetDate: string
): void {
  const wb = buildSrsAttendanceWorkbook(state, targetDate);
  XLSX.writeFile(wb, `EKK_Foxconn_DLR_Attendance_NMR_${targetDate}.xlsx`);
}

/**
 * Builds a dedicated Excel workbook for Company Employee Attendance (separate from Labour DLR).
 * Confidential employee payroll fields are never exported. Roles without employee visibility
 * only receive their own linked employee record (if any).
 */
export function buildEmployeeAttendanceWorkbook(
  state: AttendanceWorkspaceState,
  targetDate: string,
  options: EmployeeExcelExportOptions = {}
): XLSX.WorkBook {
  const { employeeId, canViewPrivate = true } = options;
  const wb = XLSX.utils.book_new();

  const scopedEmployees = canViewPrivate
    ? state.employees
    : employeeId
    ? state.employees.filter((e) => e.id === employeeId)
    : [];
  const empMap = new Map(scopedEmployees.map((e) => [e.id, e]));
  const shiftMap = new Map(state.shifts.map((s) => [s.id, s]));

  const scopedEvents = state.employeeEvents.filter((ev) => {
    if (!canViewPrivate && ev.employeeId !== employeeId) return false;
    return true;
  });

  const dayEvents = scopedEvents.filter((ev) => ev.shiftDate === targetDate);
  const eventsForLog = dayEvents.length > 0 ? dayEvents : scopedEvents;

  const getEngineerOutTimeWorks = (shiftDate: string, employeeName?: string): string => {
    const checkOutDlrs = state.dlrSubmissions.filter(
      (s) =>
        s.attendanceDate === shiftDate &&
        s.status !== 'Rejected' &&
        (s.attendancePhase === 'Check-Out' || s.session === 'Evening') &&
        Boolean(getSubmissionWorkText(s))
    );
    const normName = (employeeName || '').trim().toLowerCase();
    const own = normName
      ? checkOutDlrs.filter(
          (s) =>
            (s.verifiedBy || '').trim().toLowerCase() === normName ||
            (s.submittedBy || '').trim().toLowerCase() === normName
        )
      : [];
    const source = own.length > 0 ? own : canViewPrivate ? checkOutDlrs : [];
    const unique = Array.from(new Set(source.map((s) => getSubmissionWorkText(s)).filter(Boolean)));
    return unique.join(' || ') || '—';
  };

  const resolveEmpWorkingHours = (ev: EmployeeAttendanceEvent): { hours: number; flag: string } => {
    if (ev.checkInTime && ev.checkOutTime) {
      const start = new Date(ev.checkInTime).getTime();
      const end = new Date(ev.checkOutTime).getTime();
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
        const rawHours = round2((end - start) / 3600000);
        if (rawHours > MAX_SHIFT_HOURS) {
          return { hours: MAX_SHIFT_HOURS, flag: `Exceeds ${MAX_SHIFT_HOURS}h (${rawHours}h)` };
        }
        return { hours: ev.workingHours > 0 ? round2(Math.min(MAX_SHIFT_HOURS, ev.workingHours)) : rawHours, flag: 'OK' };
      }
    }
    const hrs = ev.workingHours > 0 ? round2(Math.min(MAX_SHIFT_HOURS, ev.workingHours)) : 0;
    const flag = ev.workingHours > MAX_SHIFT_HOURS ? `Exceeds ${MAX_SHIFT_HOURS}h` : 'OK';
    return { hours: hrs, flag };
  };

  // Sheet 01 - Employee Attendance Log
  const logRows = eventsForLog.map((ev) => {
    const emp = empMap.get(ev.employeeId);
    const shift = shiftMap.get(ev.shiftId);
    const dur = resolveEmpWorkingHours(ev);
    const inFormatted = formatLocalDateTimeFromIso(ev.checkInTime, ev.shiftDate) || '—';
    const outFormatted = ev.checkOutTime
      ? formatLocalDateTimeFromIso(ev.checkOutTime, ev.shiftDate)
      : 'Open Shift';
    return {
      'Employee ID': ev.employeeCode,
      Name: ev.employeeName,
      Department: emp?.department ?? '—',
      Designation: emp?.designation ?? '—',
      Project: emp?.project ?? state.geofence.projectName,
      Shift: shift?.name ?? ev.shiftId,
      'Shift Date': ev.shiftDate,
      'In Time': inFormatted,
      'Out Time': outFormatted,
      'Working Hours': dur.hours,
      'Duration Check (Max 15h)': dur.flag,
      'Engineer Out-Time Works': getEngineerOutTimeWorks(ev.shiftDate, ev.employeeName),
      'Geofence Status': ev.geofenceStatus,
      'Distance (m)': ev.distanceMeters,
      'GPS Accuracy (m)': ev.checkInAccuracyMeters,
      'Live Photo': ev.hasLivePhoto ? 'Captured' : 'Missing',
      'Spoofing Flag': ev.spoofingFlag ? 'YES' : 'No',
      'Exception Flag': ev.exceptionFlag ? 'YES' : 'No',
      Status: ev.status,
      'Approved By': ev.approvedBy || 'Pending',
      Remarks: ev.exceptionReason || ev.hrRemarks || '',
    };
  });
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      logRows.length ? logRows : [{ Message: `No employee attendance records on ${targetDate}` }]
    ),
    '01 - Employee Attendance Log'
  );

  // Sheet 02 - Open & Night Shifts
  const openNightRows = scopedEvents
    .filter((ev) => ev.status === 'Open Shift' || Boolean(shiftMap.get(ev.shiftId)?.crossesMidnight))
    .map((ev) => {
      const shift = shiftMap.get(ev.shiftId);
      const dur = resolveEmpWorkingHours(ev);
      return {
        'Employee ID': ev.employeeCode,
        Name: ev.employeeName,
        Shift: shift?.name ?? ev.shiftId,
        'Crosses Midnight': shift?.crossesMidnight ? 'Yes' : 'No',
        'Logical Shift Date': ev.shiftDate,
        'In Time': formatLocalDateTimeFromIso(ev.checkInTime, ev.shiftDate) || '—',
        'Out Time': ev.checkOutTime
          ? formatLocalDateTimeFromIso(ev.checkOutTime, ev.shiftDate)
          : 'Still Open',
        'Working Hours': dur.hours,
        'Duration Check (Max 15h)': dur.flag,
        'Engineer Out-Time Works': getEngineerOutTimeWorks(ev.shiftDate, ev.employeeName),
        Status: ev.status,
      };
    });
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(openNightRows.length ? openNightRows : [{ Message: 'No open or night shifts' }]),
    '02 - Open & Night Shifts'
  );

  // Sheet 03 - GPS & Photo Exceptions
  const exceptionRows = scopedEvents
    .filter((ev) => ev.exceptionFlag || ev.spoofingFlag || ev.status === 'Pending HR' || ev.status === 'Rejected')
    .map((ev) => ({
      'Employee ID': ev.employeeCode,
      Name: ev.employeeName,
      'Shift Date': ev.shiftDate,
      'In Time': formatLocalDateTimeFromIso(ev.checkInTime, ev.shiftDate) || '—',
      'Out Time': ev.checkOutTime
        ? formatLocalDateTimeFromIso(ev.checkOutTime, ev.shiftDate)
        : 'Open Shift',
      'Engineer Out-Time Works': getEngineerOutTimeWorks(ev.shiftDate, ev.employeeName),
      'Geofence Status': ev.geofenceStatus,
      'Distance (m)': ev.distanceMeters,
      'Accuracy (m)': ev.checkInAccuracyMeters,
      'Spoofing Flag': ev.spoofingFlag ? 'YES' : 'No',
      Status: ev.status,
      'Exception Reason': ev.exceptionReason || 'Manual Review Required',
      'HR Remarks': ev.hrRemarks || '',
    }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(exceptionRows.length ? exceptionRows : [{ Message: 'No GPS or photo exceptions' }]),
    '03 - GPS & Photo Exceptions'
  );

  // Sheet 04 - Department Summary
  const deptMap = new Map<
    string,
    { activeStaff: number; checkedIn: number; completed: number; exceptions: number; hours: number; works: Set<string> }
  >();
  for (const emp of scopedEmployees) {
    if (!emp.active) continue;
    const prev = deptMap.get(emp.department) ?? {
      activeStaff: 0,
      checkedIn: 0,
      completed: 0,
      exceptions: 0,
      hours: 0,
      works: new Set<string>(),
    };
    prev.activeStaff += 1;
    deptMap.set(emp.department, prev);
  }
  for (const ev of eventsForLog) {
    const dept = empMap.get(ev.employeeId)?.department ?? 'Unassigned';
    const prev = deptMap.get(dept) ?? {
      activeStaff: 0,
      checkedIn: 0,
      completed: 0,
      exceptions: 0,
      hours: 0,
      works: new Set<string>(),
    };
    prev.checkedIn += 1;
    if (ev.status === 'Completed' || ev.status === 'HR Approved') prev.completed += 1;
    if (ev.exceptionFlag) prev.exceptions += 1;
    prev.hours = round2(prev.hours + resolveEmpWorkingHours(ev).hours);
    const wText = getEngineerOutTimeWorks(ev.shiftDate, ev.employeeName);
    if (wText && wText !== '—') prev.works.add(wText);
    deptMap.set(dept, prev);
  }
  const deptRows = Array.from(deptMap.entries()).map(([department, stats]) => ({
    Department: department,
    'Active Staff': stats.activeStaff,
    'Shift Events Logged': stats.checkedIn,
    'Completed / HR Approved': stats.completed,
    'Exceptions Flagged': stats.exceptions,
    'Total Working Hours': stats.hours,
    'Engineer Out-Time Works': Array.from(stats.works).join(' || ') || '—',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(deptRows.length ? deptRows : [{ Message: 'No department data' }]),
    '04 - Department Summary'
  );

  return wb;
}

export function exportEmployeeAttendanceExcel(
  state: AttendanceWorkspaceState,
  targetDate: string,
  options: EmployeeExcelExportOptions = {}
): void {
  const wb = buildEmployeeAttendanceWorkbook(state, targetDate, options);
  XLSX.writeFile(wb, `EKK_Employee_Attendance_${targetDate}.xlsx`);
}
