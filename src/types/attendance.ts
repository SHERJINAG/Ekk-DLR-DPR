import type { AllowedBuilding } from '../constants/buildings';

export type UserRole =
  | 'Employee'
  | 'Subcontractor'
  | 'Foreman'
  | 'Site Engineer'
  | 'Billing Engineer'
  | 'QC Engineer'
  | 'HR'
  | 'IT Employee'
  | 'Planning'
  | 'QS'
  | 'Project Manager'
  | 'Management'
  | 'System Administrator';

export const ALL_USER_ROLES: UserRole[] = [
  'System Administrator',
  'HR',
  'IT Employee',
  'Site Engineer',
  'Foreman',
  'Subcontractor',
  'Billing Engineer',
  'QC Engineer',
  'QS',
  'Planning',
  'Employee',
  'Project Manager',
  'Management',
];

export const HR_MANAGED_ROLES: UserRole[] = [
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
];

export type LabourCategory = 'Skilled' | 'Semi-skilled' | 'Unskilled';

export type AttendanceSessionType = 'Morning' | 'Evening';

export type VerificationStatus = 'Present' | 'Absent' | 'Needs Correction';

export type SubmissionStatus =
  | 'Draft'
  | 'Submitted'
  | 'Verified'
  | 'Returned'
  | 'HR Approved'
  | 'Rejected';

export type EarlyExitReason =
  | 'Personal work'
  | 'Medical reason'
  | 'Contractor instruction'
  | 'Work completed'
  | 'Other';

export interface RolePermissions {
  canViewEmployeePrivate: boolean;
  canSubmitEmployeeAttendance: boolean;
  canManageOwnLabourers: boolean;
  canSubmitDlr: boolean;
  canVerifyAssignedBuildings: boolean;
  canRecordEarlyExit: boolean;
  canApproveHr: boolean;
  canEditAttendance: boolean;
  canViewRates: boolean;
  canEditRates: boolean;
  canExportReports: boolean;
  canManageSystem: boolean;
  canViewAuditLogs: boolean;
  canVerifyBilling: boolean;
  canPackRabForBilling: boolean;
  canViewDrawings: boolean;
}

export type RoleTabMatrix = Record<string, string[]>;

export interface UserSessionProfile {
  uid: string;
  loginId: string;
  email: string;
  displayName: string;
  role: UserRole;
  isSuperAdmin: boolean;
  isDemoMode: boolean;
  employeeId?: string;
  contractorId?: string;
  assignedBuildings: AllowedBuilding[];
  delegatedBuildings: AllowedBuilding[];
  loggedInAt: string;
}

export interface ShiftDefinition {
  id: string;
  name: string;
  startTime: string; // HH:MM (24h)
  endTime: string; // HH:MM (24h)
  crossesMidnight: boolean;
  maxHours: number;
  graceMinutes: number;
  breakMinutes: number;
  isRestDayRule: boolean;
}

export interface GeofenceConfig {
  projectName: string;
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  accuracyToleranceMeters: number;
  morningDeadline: string; // HH:MM e.g. "09:00"
  finalRegistrationDeadline: string; // HH:MM e.g. "10:00"
  eveningDeadline: string; // HH:MM e.g. "18:30"
  policyNotes: string;
}

export interface EmployeeMaster {
  id: string;
  employeeCode: string; // Unique ID e.g. "EMP-1001"
  name: string;
  mobile: string;
  department: string;
  designation: string;
  project: string;
  shiftId: string;
  active: boolean;
  hasRegisteredPhoto: boolean;
  monthlySalaryConfidential?: number; // Hidden from Planning/QS/Management
}

export interface EmployeeAttendanceEvent {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  shiftId: string;
  shiftDate: string; // Logical shift start date (YYYY-MM-DD) — preserved for night shifts crossing midnight
  checkInTime: string; // ISO timestamp
  checkOutTime: string; // ISO timestamp or ''
  checkInLat: number;
  checkInLng: number;
  checkInAccuracyMeters: number;
  checkOutLat: number;
  checkOutLng: number;
  checkOutAccuracyMeters: number;
  distanceMeters: number;
  geofenceStatus: 'Inside' | 'Outside' | 'Poor GPS';
  spoofingFlag: boolean;
  exceptionFlag: boolean;
  exceptionReason: string;
  livePhotoKey?: string; // IndexedDB blob key (never raw base64 in Firestore)
  hasLivePhoto: boolean;
  status: 'Open Shift' | 'Completed' | 'Leave' | 'Pending HR' | 'HR Approved' | 'Rejected';
  workingHours: number;
  hrRemarks: string;
  approvedBy: string;
  createdAt: string;
}

export interface ContractorMaster {
  id: string;
  contractorCode: string;
  name: string;
  contactPerson: string;
  phone: string;
  contractRef: string;
  active: boolean;
  portalEnabled: boolean;
  linkedLoginId?: string;
}

export interface LabourMaster {
  id: string;
  labourCode: string; // Permanent unique Labour ID retained across buildings & dates
  name: string;
  contractorId: string;
  category: LabourCategory;
  designation: string;
  billingType?: 'NMR' | 'RATE'; // Worker engagement basis (NMR time-rate or RATE contract)
  mobile?: string;
  aadharNumber?: string; // 12-digit Aadhaar encrypted at rest and masked as XXXX-XXXX-1234 in responses
  joiningDate: string; // YYYY-MM-DD
  hasReferencePhoto: boolean;
  active: boolean;
}

export interface DesignationMasterItem {
  id: string;
  name: string;
  category: LabourCategory;
  active: boolean;
}

export interface EngineerAssignment {
  id: string;
  engineerName: string;
  engineerEmail: string;
  buildings: AllowedBuilding[];
  delegatedBuildings: AllowedBuilding[];
  delegatedUntil?: string;
}

export interface LabourMark {
  labourId: string;
  verificationStatus: VerificationStatus;
  actualDesignation?: string; // Optional override if trade changed for the day
  remarks: string;
  inTime: string; // HH:MM
  outTime: string; // HH:MM
  approvedHours: number;
}

export interface DlrSubmission {
  id: string;
  attendanceDate: string; // YYYY-MM-DD
  session: AttendanceSessionType;
  contractorId: string;
  building: AllowedBuilding;
  shiftId: string;
  labourIds: string[];
  marks: Record<string, LabourMark>;
  photoKey?: string; // Primary local IndexedDB blob key for building group photo
  photoKeys?: string[]; // Up to 200 local IndexedDB blob keys for building group photos (1 photo per max 10 workers)
  hasGroupPhoto: boolean;
  submittedBy: string;
  submittedByRole: UserRole;
  submittedAt: string; // ISO server-style timestamp
  isLate: boolean;
  status: SubmissionStatus;
  verifiedBy: string;
  verifiedAt: string;
  engineerRemarks: string;
  hrApprovedBy: string;
  hrApprovedAt: string;
  hrRemarks: string;
  correctionReason: string;
  geofenceStatus?: 'Inside' | 'Outside' | 'Poor GPS';
  geofenceDistanceMeters?: number;
  geofenceAccuracyMeters?: number;
  geofenceLat?: number;
  geofenceLng?: number;
  geofenceCheckedAt?: string;
  offlineSyncStatus?: 'queued' | 'synced' | 'conflict';
  floorLevel?: string;
  gridRef?: string;
  workBillingMode?: 'NMR' | 'RATE';
  workActivity?: string;
  workOutputQty?: number;
  workOutputUnit?: string;
  workRemarks?: string;
  workSummary?: string;
  workItems?: DlrWorkItem[];
  materialShift?: MaterialShiftDetails;
  eveningPhotoKeys?: string[];
  attendancePhase?: 'Check-In' | 'Check-Out';
  photoCapturedHhMm?: string;
  locationMeta?: {
    village?: string;
    postOffice?: string;
    district?: string;
    state?: string;
    postcode?: string;
    formatted?: string;
  };
}

export type MaterialShiftMethod = 'Headload' | 'Trolley' | 'Lift' | 'Crane';

export interface MaterialShiftDetails {
  fromLocation: string;
  toLocation: string;
  materialName: string;
  qty: number;
  unit: string;
  method: MaterialShiftMethod;
}

export interface DlrWorkItem {
  id: string;
  floorLevel?: string;
  gridRef?: string;
  workBillingMode?: 'NMR' | 'RATE';
  workActivity: string;
  workOutputQty?: number;
  workOutputUnit?: string;
  workRemarks?: string;
  materialShift?: MaterialShiftDetails;
}

export interface DlrWorkEntry {
  id: string;
  dlrId: string;
  attendanceDate: string;
  session: AttendanceSessionType;
  contractorId: string;
  building: string;
  floorLevel?: string;
  gridRef?: string;
  workBillingMode?: 'NMR' | 'RATE';
  workActivity: string;
  qty?: number;
  unit?: string;
  materialShift?: MaterialShiftDetails;
  workSummary: string;
  workRemarks?: string;
  photoKeys: string[];
  recordedBy: string;
  updatedAt: string;
}

export interface EarlyExitEvent {
  id: string;
  attendanceDate: string;
  labourId: string;
  contractorId: string;
  building: AllowedBuilding;
  exitTime: string; // HH:MM (24h)
  returnTime: string; // HH:MM (24h) or ''
  reason: EarlyExitReason;
  recordedBy: string;
  recordedByRole: UserRole;
  corroboration: 'Gate Verified' | 'Authorized Manual';
  approvalStatus: 'Pending' | 'Approved' | 'Rejected';
  remarks: string;
  createdAt: string;
}

export interface NmrRateEntry {
  id: string;
  contractorId: string;
  designation: string;
  category: LabourCategory;
  hourlyRate: number;
  effectiveFrom: string; // YYYY-MM-DD
  createdBy: string;
  active: boolean;
}

export interface NmrCalculationRow {
  attendanceDate: string;
  labourId: string;
  labourCode: string;
  labourName: string;
  contractorId: string;
  contractorName: string;
  building: AllowedBuilding;
  category: LabourCategory;
  designation: string;
  inTime?: string;
  outTime?: string;
  billingType?: 'NMR' | 'RATE' | 'Unassigned';
  approvedHours: number;
  hourlyRate: number;
  effectiveFrom: string;
  amount: number;
  hrStatus: SubmissionStatus;
}

export interface AttendanceNotification {
  id: string;
  trigger:
    | 'Morning Not Submitted'
    | 'New Submission'
    | 'Verification Pending'
    | 'Submission Returned'
    | 'Morning Deadline Missed'
    | 'Evening Pending'
    | 'Early Exit Recorded'
    | 'Duplicate Allocation'
    | 'NMR Ready'
    | 'Final Approved';
  severity: 'critical' | 'warning' | 'info';
  recipient: string;
  title: string;
  detail: string;
  building?: AllowedBuilding;
  contractorId?: string;
  read: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  action: string;
  entityType:
    | 'Auth'
    | 'EmployeeAttendance'
    | 'DLR'
    | 'EarlyExit'
    | 'LabourMaster'
    | 'ContractorMaster'
    | 'NmrRate'
    | 'HRApproval'
    | 'Policy';
  entityId: string;
  actorName: string;
  actorRole: UserRole;
  reason: string;
  beforeSummary?: string;
  afterSummary?: string;
  timestamp: string;
}

export interface AttendanceWorkspaceState {
  geofence: GeofenceConfig;
  shifts: ShiftDefinition[];
  designations: DesignationMasterItem[];
  employees: EmployeeMaster[];
  employeeEvents: EmployeeAttendanceEvent[];
  contractors: ContractorMaster[];
  labourers: LabourMaster[];
  engineers: EngineerAssignment[];
  dlrSubmissions: DlrSubmission[];
  earlyExits: EarlyExitEvent[];
  nmrRates: NmrRateEntry[];
  auditLogs: AuditLogEntry[];
}
