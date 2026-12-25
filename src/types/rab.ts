import type { AllowedBuilding } from '../constants/buildings';

export type WorkDiscipline = 'Structural' | 'Masonry' | 'Finishing';

export type WorkCategory =
  | 'Plastering'
  | 'Block Work'
  | 'Painting'
  | 'Bar Bending'
  | 'Scaffolding'
  | 'Shuttering'
  | 'Concreting'
  | 'Grano Flooring'
  | 'Tile / Flooring'
  | 'Waterproofing'
  | 'MEP / Finishing';

export interface WorkCategoryMeta {
  id: WorkCategory;
  discipline: WorkDiscipline;
  defaultUnit: string;
  keywords: string[];
  accentColor: string;
}

export const WORK_CATEGORIES: WorkCategoryMeta[] = [
  {
    id: 'Plastering',
    discipline: 'Finishing',
    defaultUnit: 'sqm',
    keywords: ['plaster', 'plastering', 'rendering', 'putty'],
    accentColor: '#0284c7',
  },
  {
    id: 'Block Work',
    discipline: 'Masonry',
    defaultUnit: 'cum',
    keywords: ['block', 'aac', 'masonry', 'brick', 'wall'],
    accentColor: '#d97706',
  },
  {
    id: 'Painting',
    discipline: 'Finishing',
    defaultUnit: 'sqm',
    keywords: ['paint', 'painting', 'primer', 'emulsion', 'coating', 'epoxy'],
    accentColor: '#7c3aed',
  },
  {
    id: 'Bar Bending',
    discipline: 'Structural',
    defaultUnit: 'MT',
    keywords: ['bar', 'bender', 'bending', 'rebar', 'steel', 'reinforcement', 'bbs'],
    accentColor: '#c81e1e',
  },
  {
    id: 'Scaffolding',
    discipline: 'Structural',
    defaultUnit: 'sqm',
    keywords: ['scaffold', 'scaffolding', 'staging', 'cup-lock', 'cuplock'],
    accentColor: '#0f766e',
  },
  {
    id: 'Shuttering',
    discipline: 'Structural',
    defaultUnit: 'sqm',
    keywords: ['shutter', 'shuttering', 'formwork', 'centering', 'ply'],
    accentColor: '#b45309',
  },
  {
    id: 'Concreting',
    discipline: 'Structural',
    defaultUnit: 'cum',
    keywords: ['concrete', 'concreting', 'rcc', 'pcc', 'slab', 'pour', 'rmc'],
    accentColor: '#334155',
  },
  {
    id: 'Grano Flooring',
    discipline: 'Finishing',
    defaultUnit: 'sqm',
    keywords: ['grano', 'hardener', 'trimix', 'vdf', 'trowel'],
    accentColor: '#059669',
  },
  {
    id: 'Tile / Flooring',
    discipline: 'Finishing',
    defaultUnit: 'sqm',
    keywords: ['tile', 'tiling', 'floor', 'granite', 'marble', 'skirting'],
    accentColor: '#0891b2',
  },
  {
    id: 'Waterproofing',
    discipline: 'Finishing',
    defaultUnit: 'sqm',
    keywords: ['waterproof', 'waterproofing', 'membrane', 'coba', 'screed'],
    accentColor: '#2563eb',
  },
  {
    id: 'MEP / Finishing',
    discipline: 'Finishing',
    defaultUnit: 'nos',
    keywords: ['mep', 'door', 'electrical', 'plumbing', 'gi pipe', 'hvac', 'fire'],
    accentColor: '#4f46e5',
  },
];

export const GRID_COLUMNS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const;
export const GRID_ROWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;

export const FLOOR_LEVELS = [
  'All / General',
  'Foundation / Basement',
  'Ground Floor',
  'Level 1',
  'Level 2',
  'Level 3',
  'Level 4',
  'Level 5',
  'Terrace / Roof',
] as const;

export type FloorLevel = (typeof FLOOR_LEVELS)[number];

export interface GridBounds {
  /** 1-indexed column start (1..15) */
  colStart: number;
  /** 1-indexed column end (1..15), >= colStart */
  colEnd: number;
  /** 0-indexed row start (0='A' .. 7='H') */
  rowStart: number;
  /** 0-indexed row end (0='A' .. 7='H'), >= rowStart */
  rowEnd: number;
}

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MarkedGridRegion {
  id: string;
  rabBillId: string;
  rabBillNumber: string;
  building: AllowedBuilding;
  floorLevel?: string;
  workType: WorkCategory;
  gridCode: string; // e.g., "11-12/C-D"
  bounds: GridBounds;
  pixelRect: NormalizedRect; // Relative to 1000 x 560 SVG viewBox
  notes: string;
  markedBy: string;
  markedAt: string;
  offlineSyncStatus?: 'queued' | 'synced' | 'conflict';
}

export type RabLineSource = 'DLR_NMR' | 'DPR_QTY' | 'MANUAL';

export interface RabLineItem {
  id: string;
  sourceType: RabLineSource;
  workType: WorkCategory;
  building: AllowedBuilding;
  description: string;
  unit: string;
  previousQty: number;
  currentQty: number;
  rate: number;
  linkedDlrHours?: number;
  linkedDlrStatus?: string;
  linkedDlrIds?: string[];
  linkedDprReportIds?: string[];
  linkedGridIds: string[];
  notes: string;
}

export type RabBillType = 'NMR' | 'RATE';

export type RabBillStatus =
  | 'Draft'
  | 'Engineer Signed'
  | 'Submitted'
  | 'Revision Required'
  | 'Certified';

export interface RabMeasurementRow {
  id: string;
  floorLevel: string;
  gridRef: string;
  locationDesc: string;
  unit: string;
  nos: number;
  length: number;
  breadth: number;
  height: number;
  deductions: number;
  netQty: number;
  remarks: string;
}

export interface EngineerSignaturePack {
  signedBy: string;
  signedByRole: string;
  signedAt: string;
  signatureHash: string;
  remarks: string;
  packedGridCount: number;
  packedMeasurementQty: number;
}

export interface BillingEngineerReview {
  reviewedBy: string;
  reviewedByRole: string;
  reviewedAt: string;
  quantityCheck: 'Verified Correct' | 'Adjusted Qty' | 'Returned for Revision';
  remarks: string;
}

export interface NmrRateOverlapConflict {
  dlrId: string;
  attendanceDate: string;
  dlrSession?: 'Morning' | 'Evening';
  dlrStatus?: string;
  building: AllowedBuilding;
  floorLevel: string;
  gridCode: string;
  dlrGridRef?: string;
  workActivity: string;
  contractorId?: string;
  contractorName: string;
  conflictingBillId?: string;
  conflictingBillNumber?: string;
  conflictingBillStatus?: string;
  conflictingFloorLevel?: string;
  conflictingWorkType?: WorkCategory;
  conflictingContractorName?: string;
  sameContractor?: boolean;
  severity: 'overlap' | 'same-grid-warning';
  message: string;
}

export interface RabBill {
  id: string;
  billNumber: string; // e.g., "RAB-01"
  billType: RabBillType;
  contractorId: string;
  contractorName: string;
  building: AllowedBuilding;
  floorLevel?: string;
  workType: WorkCategory;
  periodFrom: string; // YYYY-MM-DD
  periodTo: string; // YYYY-MM-DD
  billDate: string; // YYYY-MM-DD
  status: RabBillStatus;
  retentionPct: number;
  gstPct: number;
  advanceRecovery: number;
  otherDeductions: number;
  drawingNotes: string; // Notes textbox right below drawing & grids
  additionalInfo?: string; // Additional engineering/NMR clarification packaged with digital signature
  drawingImageKey?: string; // Optional custom uploaded drawing in IndexedDB
  drawingFileName?: string;
  lineItems: RabLineItem[];
  markedGrids: MarkedGridRegion[];
  measurementSheet: RabMeasurementRow[];
  engineerSignature?: EngineerSignaturePack;
  billingVerification?: BillingEngineerReview;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface RabFinancialSummary {
  previousAmount: number;
  currentDlrAmount: number;
  currentDprAmount: number;
  currentManualAmount: number;
  currentGrossAmount: number;
  cumulativeAmount: number;
  retentionAmount: number;
  taxableAmount: number;
  gstAmount: number;
  totalWithGst: number;
  totalDeductions: number;
  netPayable: number;
}
