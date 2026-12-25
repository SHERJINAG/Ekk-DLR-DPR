export type ReportType = 'DPR' | 'DLR';

export type ReportStatus = 'On Track' | 'At Risk' | 'Delayed' | 'Struggling';

export interface ReportEntry {
  id: string;
  ownerId: string;
  reportType: ReportType;
  reportDate: string; // YYYY-MM-DD
  inTime?: string; // HH:MM (24h) or empty
  outTime?: string; // HH:MM (24h) or empty
  building: string;
  workPackage: string;
  subcontractor: string;
  trade: string;
  plannedWorkers: number;
  actualWorkers: number;
  plannedOutput: number;
  actualOutput: number;
  yesterdayOutput: number;
  unit: string;
  productivityPct: number;
  yesterdayProductivityPct: number;
  delayDays: number;
  delayReason: string;
  status: ReportStatus;
  notes: string;
  rawOcrText: string;
  createdAt: string;
  updatedAt: string;
}

export interface OcrExtractedItem {
  reportType: ReportType;
  reportDate: string;
  inTime?: string;
  outTime?: string;
  building: string;
  workPackage: string;
  subcontractor: string;
  trade: string;
  plannedWorkers: number;
  actualWorkers: number;
  plannedOutput: number;
  actualOutput: number;
  yesterdayOutput: number;
  unit: string;
  delayDays: number;
  delayReason: string;
  notes: string;
  confidence?: 'high' | 'medium' | 'low';
  reviewFlag?: string;
}

export type DrawingDiscipline = 'Structural' | 'Architectural';

export type DrawingFormat = 'dxf' | 'dwg' | 'pdf' | 'image';

export interface DrawingEntry {
  id: string;
  ownerId: string;
  drawingNumber: string;
  title: string;
  discipline: DrawingDiscipline;
  building: string; // Allowed building/corridor A01..C09
  revision: string;
  sheetScale: string;
  format: DrawingFormat;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  extractedNotes: string;
  isSample?: boolean;
  uploadedAt: string;
}

export interface BuildingAnalytics {
  building: string;
  reportCount: number;
  plannedWorkers: number;
  actualWorkers: number;
  todayProductivityPct: number;
  yesterdayProductivityPct: number | null;
  productivityDeltaPct: number | null;
  hasComparison: boolean;
  activeDelays: number;
  totalDelayDays: number;
  strugglingWorks: string[];
  topSubcontractor: string;
  weakestSubcontractor: string;
  health: 'On Track' | 'At Risk' | 'Struggling';
}

export interface SubcontractorAnalytics {
  subcontractor: string;
  trade: string;
  buildings: string[];
  plannedWorkers: number;
  actualWorkers: number;
  yesterdayActualWorkers: number | null;
  workerDeltaPct: number | null;
  attendancePct: number;
  todayProductivityPct: number;
  yesterdayProductivityPct: number | null;
  productivityDeltaPct: number | null;
  hasComparison: boolean;
  delayDays: number;
  delayCount: number;
  performanceTier: 'Top Performing' | 'Nominal' | 'Low Productivity';
}

export interface TradeLaborSummary {
  trade: string;
  buildings: string[];
  contractors: string[];
  plannedWorkers: number;
  actualWorkers: number;
  totalPlannedOutput: number;
  totalActualOutput: number;
  avgProductivityPct: number;
  delayDays: number;
}

export interface HighlightedAlert {
  id: string;
  severity: 'critical' | 'warning';
  category: 'Delay' | 'Low Productivity' | 'Building Struggle';
  title: string;
  detail: string;
  building: string;
  subcontractor: string;
  deltaPct: number | null;
  delayDays: number;
}

export interface DashboardSummary {
  targetDate: string;
  totalReportsToday: number;
  totalPlannedWorkers: number;
  totalActualWorkers: number;
  yesterdayActualWorkers: number | null;
  workerDeltaPct: number | null;
  avgProductivityToday: number;
  avgProductivityYesterday: number | null;
  productivityDeltaPct: number | null;
  hasComparison: boolean;
  matchedContractorsCount: number;
  activeDelayCount: number;
  totalDelayDays: number;
  strugglingBuildingCount: number;
  lowProductivitySubcontractorCount: number;
  topSubcontractor: SubcontractorAnalytics | null;
  lowestSubcontractor: SubcontractorAnalytics | null;
  alerts: HighlightedAlert[];
}

export type SnagCategory = 'Finishes' | 'MEP' | 'Doors' | 'Grano' | 'Facade' | 'Civil';

export type SnagSeverity = 'Critical' | 'Major' | 'Minor';

export type SnagStatus = 'Open' | 'Rectified' | 'Contractor Signed' | 'Client Closed';

export interface ProgressPhotoEntry {
  id: string;
  ownerId: string;
  title: string;
  building: string; // Allowed building/corridor A01..C09
  floorLevel: string; // e.g., "Level 4", "Ground", "Corridor L2"
  zone: string; // e.g., "Grid A-D / 1-3" or "Bay 1-6"
  trade: string;
  subcontractor: string;
  workPackage: string;
  beforeDate: string; // YYYY-MM-DD (linked DPR date)
  afterDate: string; // YYYY-MM-DD (linked DPR date)
  linkedReportId?: string;
  beforeCaption: string;
  afterCaption: string;
  beforeSampleUrl?: string; // Bundled sample asset URL (never raw base64 in Firestore)
  afterSampleUrl?: string;
  hasLocalBeforeBlob: boolean; // Uploaded raw photos live strictly in local IndexedDB
  hasLocalAfterBlob: boolean;
  completionPct: number; // 0-100 milestone progress
  createdAt: string;
  updatedAt: string;
}

export interface SnagItem {
  id: string;
  ownerId: string;
  snagCode: string; // e.g., "SN-C02-01"
  building: string; // Allowed building/corridor A01..C09
  floorLevel: string;
  location: string; // Room / corridor bay / door ref
  category: SnagCategory;
  severity: SnagSeverity;
  status: SnagStatus;
  title: string;
  description: string;
  subcontractor: string;
  targetDate: string; // YYYY-MM-DD
  linkedDprDate: string; // YYYY-MM-DD
  signedOffBy: string; // Contractor / engineer name on sign-off
  signedOffAt: string; // ISO or YYYY-MM-DD
  resolutionNotes: string;
  createdAt: string;
  updatedAt: string;
}

export type NavTab =
  | 'dashboard'
  | 'scanner'
  | 'dlr'
  | 'hr-nmr'
  | 'rab'
  | 'masters'
  | 'users'
  | 'drawings'
  | 'photos'
  | 'snags'
  | 'reports'
  | 'excel';

