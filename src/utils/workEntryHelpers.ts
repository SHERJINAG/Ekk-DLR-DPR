import type {
  DlrSubmission,
  DlrWorkItem,
  MaterialShiftDetails,
  MaterialShiftMethod,
} from '../types/attendance';

export type WorkTileIconKey =
  | 'earthwork'
  | 'excavation'
  | 'pcc'
  | 'barbending'
  | 'shuttering'
  | 'deshuttering'
  | 'concreting'
  | 'chipping'
  | 'scaffolding'
  | 'waterproofing'
  | 'masonry'
  | 'plastering'
  | 'flooring'
  | 'tiles'
  | 'ceiling'
  | 'doors'
  | 'painting'
  | 'mep'
  | 'steel'
  | 'housekeeping'
  | 'shifting';

export type WorkStageCategory =
  | 'Earthworks & Substructure'
  | 'Structure & Concrete'
  | 'Masonry & Plaster'
  | 'Flooring, Tiles & Painting'
  | 'MEP & Steel'
  | 'Shifting & Housekeeping';

export interface WorkActivityTile {
  name: string;
  shortLabel: string;
  category: WorkStageCategory;
  defaultUnit: string;
  defaultBillingMode: 'NMR' | 'RATE';
  iconKey: WorkTileIconKey;
  tone: 'slate' | 'amber' | 'sky' | 'emerald' | 'purple';
}

export interface MaterialTile {
  name: string;
  shortLabel: string;
  defaultUnit: string;
}

export interface TapGridCell {
  col: number; // 1-based column index
  row: number; // 0-based row index (0='A', 1='B'...)
}

export const WORK_STAGE_CATEGORIES: WorkStageCategory[] = [
  'Earthworks & Substructure',
  'Structure & Concrete',
  'Masonry & Plaster',
  'Flooring, Tiles & Painting',
  'MEP & Steel',
  'Shifting & Housekeeping',
];

/**
 * Full construction sequence catalog: Earthworks -> Concreting -> Masonry -> Plastering
 * -> Flooring / Tiles / Painting + MEP + Material Shifting + Housekeeping.
 */
export const WORK_ACTIVITY_TILES: WorkActivityTile[] = [
  // Earthworks & Substructure
  { name: 'Earthworks', shortLabel: 'Earthworks', category: 'Earthworks & Substructure', defaultUnit: 'cum', defaultBillingMode: 'RATE', iconKey: 'earthwork', tone: 'amber' },
  { name: 'Excavation', shortLabel: 'Excavation', category: 'Earthworks & Substructure', defaultUnit: 'cum', defaultBillingMode: 'RATE', iconKey: 'excavation', tone: 'amber' },
  { name: 'Soil Filling / Backfilling', shortLabel: 'Backfilling', category: 'Earthworks & Substructure', defaultUnit: 'cum', defaultBillingMode: 'RATE', iconKey: 'earthwork', tone: 'amber' },
  { name: 'Anti-Termite Treatment', shortLabel: 'Anti-Termite', category: 'Earthworks & Substructure', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'pcc', tone: 'slate' },
  { name: 'PCC', shortLabel: 'PCC', category: 'Earthworks & Substructure', defaultUnit: 'cum', defaultBillingMode: 'RATE', iconKey: 'pcc', tone: 'slate' },
  { name: 'De-watering', shortLabel: 'De-watering', category: 'Earthworks & Substructure', defaultUnit: 'hrs', defaultBillingMode: 'NMR', iconKey: 'earthwork', tone: 'sky' },

  // Structure & Concrete
  { name: 'Footing / Foundation', shortLabel: 'Foundation', category: 'Structure & Concrete', defaultUnit: 'cum', defaultBillingMode: 'RATE', iconKey: 'concreting', tone: 'sky' },
  { name: 'Bar Bending', shortLabel: 'Bar Bending', category: 'Structure & Concrete', defaultUnit: 'MT', defaultBillingMode: 'RATE', iconKey: 'barbending', tone: 'emerald' },
  { name: 'Shuttering', shortLabel: 'Shuttering', category: 'Structure & Concrete', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'shuttering', tone: 'slate' },
  { name: 'De-shuttering', shortLabel: 'De-shutter', category: 'Structure & Concrete', defaultUnit: 'sqm', defaultBillingMode: 'NMR', iconKey: 'deshuttering', tone: 'slate' },
  { name: 'Concreting', shortLabel: 'Concreting', category: 'Structure & Concrete', defaultUnit: 'cum', defaultBillingMode: 'RATE', iconKey: 'concreting', tone: 'sky' },
  { name: 'Chipping', shortLabel: 'Chipping', category: 'Structure & Concrete', defaultUnit: 'sqm', defaultBillingMode: 'NMR', iconKey: 'chipping', tone: 'amber' },
  { name: 'Curing', shortLabel: 'Curing', category: 'Structure & Concrete', defaultUnit: 'hrs', defaultBillingMode: 'NMR', iconKey: 'concreting', tone: 'sky' },
  { name: 'Scaffolding', shortLabel: 'Scaffolding', category: 'Structure & Concrete', defaultUnit: 'sqm', defaultBillingMode: 'NMR', iconKey: 'scaffolding', tone: 'purple' },
  { name: 'Waterproofing', shortLabel: 'Waterproof', category: 'Structure & Concrete', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'waterproofing', tone: 'sky' },

  // Masonry & Plaster
  { name: 'Block Work', shortLabel: 'Block Work', category: 'Masonry & Plaster', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'masonry', tone: 'slate' },
  { name: 'Brick Work', shortLabel: 'Brick Work', category: 'Masonry & Plaster', defaultUnit: 'cum', defaultBillingMode: 'RATE', iconKey: 'masonry', tone: 'amber' },
  { name: 'AAC Masonry', shortLabel: 'AAC Block', category: 'Masonry & Plaster', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'masonry', tone: 'slate' },
  { name: 'Plastering', shortLabel: 'Plastering', category: 'Masonry & Plaster', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'plastering', tone: 'sky' },
  { name: 'Internal Plaster', shortLabel: 'Int. Plaster', category: 'Masonry & Plaster', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'plastering', tone: 'sky' },
  { name: 'External Plaster', shortLabel: 'Ext. Plaster', category: 'Masonry & Plaster', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'plastering', tone: 'sky' },

  // Flooring, Tiles & Painting
  { name: 'Flooring', shortLabel: 'Flooring', category: 'Flooring, Tiles & Painting', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'flooring', tone: 'emerald' },
  { name: 'Tiles Fixing', shortLabel: 'Tiles', category: 'Flooring, Tiles & Painting', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'tiles', tone: 'emerald' },
  { name: 'Marble / Granite', shortLabel: 'Marble/Granite', category: 'Flooring, Tiles & Painting', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'tiles', tone: 'emerald' },
  { name: 'False Ceiling', shortLabel: 'False Ceiling', category: 'Flooring, Tiles & Painting', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'ceiling', tone: 'purple' },
  { name: 'Doors & Windows', shortLabel: 'Doors/Win.', category: 'Flooring, Tiles & Painting', defaultUnit: 'nos', defaultBillingMode: 'RATE', iconKey: 'doors', tone: 'amber' },
  { name: 'Glazing / Aluminum', shortLabel: 'Glazing', category: 'Flooring, Tiles & Painting', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'doors', tone: 'sky' },
  { name: 'Putty & Primer', shortLabel: 'Putty/Primer', category: 'Flooring, Tiles & Painting', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'painting', tone: 'purple' },
  { name: 'Painting', shortLabel: 'Painting', category: 'Flooring, Tiles & Painting', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'painting', tone: 'purple' },

  // MEP & Steel
  { name: 'Structural Steel', shortLabel: 'Struct. Steel', category: 'MEP & Steel', defaultUnit: 'MT', defaultBillingMode: 'RATE', iconKey: 'steel', tone: 'slate' },
  { name: 'Roofing / Cladding', shortLabel: 'Roofing', category: 'MEP & Steel', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'steel', tone: 'slate' },
  { name: 'Plumbing', shortLabel: 'Plumbing', category: 'MEP & Steel', defaultUnit: 'rmt', defaultBillingMode: 'RATE', iconKey: 'mep', tone: 'sky' },
  { name: 'Electrical', shortLabel: 'Electrical', category: 'MEP & Steel', defaultUnit: 'rmt', defaultBillingMode: 'RATE', iconKey: 'mep', tone: 'amber' },
  { name: 'HVAC', shortLabel: 'HVAC', category: 'MEP & Steel', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'mep', tone: 'sky' },
  { name: 'Firefighting', shortLabel: 'Firefighting', category: 'MEP & Steel', defaultUnit: 'rmt', defaultBillingMode: 'RATE', iconKey: 'mep', tone: 'amber' },

  // Shifting & Housekeeping
  { name: 'Material Shifting', shortLabel: 'Mat. Shift', category: 'Shifting & Housekeeping', defaultUnit: 'bags', defaultBillingMode: 'NMR', iconKey: 'shifting', tone: 'amber' },
  { name: 'Housekeeping', shortLabel: 'Housekeep', category: 'Shifting & Housekeeping', defaultUnit: 'hrs', defaultBillingMode: 'NMR', iconKey: 'housekeeping', tone: 'emerald' },
  { name: 'Debris Removal', shortLabel: 'Debris', category: 'Shifting & Housekeeping', defaultUnit: 'trips', defaultBillingMode: 'NMR', iconKey: 'housekeeping', tone: 'amber' },
  { name: 'External Development', shortLabel: 'Ext. Dev.', category: 'Shifting & Housekeeping', defaultUnit: 'sqm', defaultBillingMode: 'RATE', iconKey: 'earthwork', tone: 'slate' },
];

export const MATERIAL_TILES: MaterialTile[] = [
  { name: 'Cement Bags', shortLabel: 'Cement', defaultUnit: 'bags' },
  { name: 'Steel Bars', shortLabel: 'Steel', defaultUnit: 'MT' },
  { name: 'AAC Blocks', shortLabel: 'AAC Blocks', defaultUnit: 'nos' },
  { name: 'Sand', shortLabel: 'Sand', defaultUnit: 'cum' },
  { name: 'Aggregate', shortLabel: 'Aggregate', defaultUnit: 'cum' },
  { name: 'Bricks', shortLabel: 'Bricks', defaultUnit: 'nos' },
  { name: 'Shuttering Ply', shortLabel: 'Ply', defaultUnit: 'nos' },
  { name: 'Scaffolding Pipes', shortLabel: 'Pipes', defaultUnit: 'nos' },
  { name: 'Tiles', shortLabel: 'Tiles', defaultUnit: 'nos' },
  { name: 'Granite / Marble', shortLabel: 'Granite', defaultUnit: 'sqm' },
  { name: 'Paint / Putty', shortLabel: 'Paint/Putty', defaultUnit: 'bags' },
  { name: 'Soil / Murrum', shortLabel: 'Soil', defaultUnit: 'cum' },
  { name: 'Pipes / Conduit', shortLabel: 'Pipes/MEP', defaultUnit: 'rmt' },
  { name: 'Doors / Frames', shortLabel: 'Doors', defaultUnit: 'nos' },
  { name: 'Debris', shortLabel: 'Debris', defaultUnit: 'trips' },
];

export const SHIFT_METHODS: MaterialShiftMethod[] = ['Headload', 'Trolley', 'Lift', 'Crane'];
export const WORK_QTY_UNITS = ['sqm', 'sqft', 'cum', 'cft', 'MT', 'kg', 'nos', 'rmt', 'trips', 'bags', 'hrs', 'ls'] as const;
export const QTY_INCREMENT_PRESETS = [10, 25, 50] as const;

export const TAP_GRID_COLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export const TAP_GRID_ROWS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

export function isMaterialShiftingActivity(activity: string | undefined | null): boolean {
  return String(activity ?? '').trim().toLowerCase() === 'material shifting';
}

export function buildShiftLocationPresets(
  buildings: string[],
  activeBuilding?: string,
  activeFloor?: string
): string[] {
  const chips: string[] = ['Yard', 'Store', 'Main Gate', 'Batching Plant'];
  const shortFloor = (fl?: string) => {
    if (!fl) return '';
    const lower = fl.toLowerCase();
    if (lower.includes('basement')) return 'B1';
    if (lower.includes('ground')) return 'GF';
    const match = fl.match(/\d+/);
    if (match) return `L${match[0]}`;
    if (lower.includes('terrace')) return 'TR';
    if (lower.includes('roof')) return 'RF';
    return fl.slice(0, 6);
  };

  if (activeBuilding) {
    if (activeFloor) {
      chips.push(`${activeBuilding} ${shortFloor(activeFloor)}`.trim());
    }
    chips.push(`${activeBuilding} GF`, `${activeBuilding} L1`, `${activeBuilding} L2`, `${activeBuilding} L3`);
  }

  for (const b of buildings.slice(0, 3)) {
    if (b !== activeBuilding) {
      chips.push(`${b} GF`);
    }
  }

  const seen = new Set<string>();
  return chips.filter((c) => {
    const key = c.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface FormatWorkSummaryInput {
  workActivity?: string;
  workOutputQty?: number;
  workOutputUnit?: string;
  building?: string;
  floorLevel?: string;
  gridRef?: string;
  materialShift?: MaterialShiftDetails | null;
}

export function formatWorkSummary(input: FormatWorkSummaryInput): string {
  const activity = String(input.workActivity ?? '').trim();
  const ms = input.materialShift;

  if (isMaterialShiftingActivity(activity) || (ms && (ms.materialName || ms.fromLocation || ms.toLocation))) {
    const parts: string[] = ['Material Shifting'];
    const mat = ms?.materialName?.trim();
    if (mat) parts.push(mat);

    const qty = ms?.qty && ms.qty > 0 ? ms.qty : input.workOutputQty && input.workOutputQty > 0 ? input.workOutputQty : 0;
    const unit = (ms?.unit || input.workOutputUnit || '').trim();
    if (qty > 0) parts.push(unit ? `${qty} ${unit}` : `${qty}`);

    const from = ms?.fromLocation?.trim();
    const to = ms?.toLocation?.trim();
    if (from && to) {
      parts.push(`${from} → ${to}`);
    } else if (from) {
      parts.push(`From ${from}`);
    } else if (to) {
      parts.push(`To ${to}`);
    }

    if (ms?.method) {
      return `${parts.join(' · ')} (${ms.method})`;
    }
    return parts.join(' · ');
  }

  if (!activity && !input.gridRef) return '';

  const parts: string[] = [];
  if (activity) parts.push(activity);
  if (input.workOutputQty && input.workOutputQty > 0) {
    const unit = (input.workOutputUnit ?? '').trim();
    parts.push(unit ? `${input.workOutputQty} ${unit}` : `${input.workOutputQty}`);
  }
  const zoneParts = [input.building?.trim(), input.floorLevel?.trim()].filter(Boolean);
  if (zoneParts.length > 0 && activity) {
    parts.push(zoneParts.join(' '));
  }
  if (input.gridRef?.trim()) {
    parts.push(`Grid ${input.gridRef.trim().toUpperCase()}`);
  }
  return parts.join(' · ');
}

/**
 * Combines 1 or more work items performed by the same crew on Check-Out into a single
 * clean database/Excel Work string.
 */
export function formatMultiWorkSummary(
  items: DlrWorkItem[] | undefined | null,
  building?: string
): string {
  if (!items || items.length === 0) return '';
  const summaries = items
    .map((item) =>
      formatWorkSummary({
        workActivity: item.workActivity,
        workOutputQty: item.workOutputQty,
        workOutputUnit: item.workOutputUnit,
        building,
        floorLevel: item.floorLevel,
        gridRef: item.gridRef,
        materialShift: item.materialShift,
      })
    )
    .filter(Boolean);

  if (summaries.length === 0) return '';
  if (summaries.length === 1) return summaries[0];
  return summaries.map((s, idx) => `${idx + 1}) ${s}`).join(' | ');
}

export function formatTapGridCode(cells: TapGridCell[]): string {
  if (!cells.length) return '';
  let minCol = cells[0].col;
  let maxCol = cells[0].col;
  let minRow = cells[0].row;
  let maxRow = cells[0].row;

  for (const c of cells) {
    if (c.col < minCol) minCol = c.col;
    if (c.col > maxCol) maxCol = c.col;
    if (c.row < minRow) minRow = c.row;
    if (c.row > maxRow) maxRow = c.row;
  }

  const colPart = minCol === maxCol ? `${minCol}` : `${minCol}-${maxCol}`;
  const rStart = TAP_GRID_ROWS[minRow] ?? String(minRow + 1);
  const rEnd = TAP_GRID_ROWS[maxRow] ?? String(maxRow + 1);
  const rowPart = minRow === maxRow ? rStart : `${rStart}-${rEnd}`;
  return `${colPart}/${rowPart}`;
}

export interface ParsedGridBounds {
  colStart: number;
  colEnd: number;
  rowStart: number;
  rowEnd: number;
}

export function parseTapGridCode(raw: string | undefined | null): ParsedGridBounds | null {
  const cleaned = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!cleaned) return null;
  const match = cleaned.match(/^(\d+)(?:-(\d+))?\/([A-Z])(?:-([A-Z]))?$/);
  if (!match) return null;

  const c1 = Number(match[1]);
  const c2 = match[2] ? Number(match[2]) : c1;
  const r1 = TAP_GRID_ROWS.indexOf(match[3] as (typeof TAP_GRID_ROWS)[number]);
  const r2 = match[4]
    ? TAP_GRID_ROWS.indexOf(match[4] as (typeof TAP_GRID_ROWS)[number])
    : r1;

  if (!Number.isFinite(c1) || !Number.isFinite(c2) || r1 < 0 || r2 < 0) return null;
  return {
    colStart: Math.min(c1, c2),
    colEnd: Math.max(c1, c2),
    rowStart: Math.min(r1, r2),
    rowEnd: Math.max(r1, r2),
  };
}

export function isCellInGridBounds(col: number, row: number, bounds: ParsedGridBounds | null): boolean {
  if (!bounds) return false;
  return col >= bounds.colStart && col <= bounds.colEnd && row >= bounds.rowStart && row <= bounds.rowEnd;
}

export function getPreviousIsoDate(isoDate: string): string {
  const m = String(isoDate ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

export interface RepeatJobTemplate {
  sourceDate: string;
  sourceDlrId: string;
  building: string;
  contractorId: string;
  floorLevel?: string;
  gridRef?: string;
  workBillingMode?: 'NMR' | 'RATE';
  workActivity: string;
  workOutputQty?: number;
  workOutputUnit?: string;
  workRemarks?: string;
  materialShift?: MaterialShiftDetails;
  workItems?: DlrWorkItem[];
  labourIds: string[];
  workSummary: string;
}

export function findYesterdayJobs(
  submissions: DlrSubmission[],
  targetDate: string,
  opts?: { contractorId?: string; building?: string; maxResults?: number }
): RepeatJobTemplate[] {
  const maxResults = opts?.maxResults ?? 6;
  const prior = submissions
    .filter((s) => s.attendanceDate < targetDate)
    .filter((s) => !opts?.contractorId || s.contractorId === opts.contractorId)
    .filter((s) => !opts?.building || s.building === opts.building)
    .filter((s) => Boolean(s.workActivity?.trim() || s.materialShift?.materialName || (s.workItems && s.workItems.length > 0)))
    .sort((a, b) => {
      if (a.attendanceDate !== b.attendanceDate) return b.attendanceDate.localeCompare(a.attendanceDate);
      return b.submittedAt.localeCompare(a.submittedAt);
    });

  if (prior.length === 0) return [];

  const exactYesterday = getPreviousIsoDate(targetDate);
  const hasExactYesterday = prior.some((s) => s.attendanceDate === exactYesterday);
  const preferredDate = hasExactYesterday ? exactYesterday : prior[0].attendanceDate;
  const pool = prior.filter((s) => s.attendanceDate === preferredDate);

  const seen = new Set<string>();
  const templates: RepeatJobTemplate[] = [];
  for (const s of pool) {
    const key = [
      s.building,
      s.contractorId,
      s.floorLevel ?? '',
      s.gridRef ?? '',
      s.workActivity ?? '',
      s.materialShift?.materialName ?? '',
      s.materialShift?.fromLocation ?? '',
      s.materialShift?.toLocation ?? '',
    ]
      .join('|')
      .toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const summary =
      s.workSummary ||
      formatMultiWorkSummary(s.workItems, s.building) ||
      formatWorkSummary({
        workActivity: s.workActivity,
        workOutputQty: s.workOutputQty,
        workOutputUnit: s.workOutputUnit,
        building: s.building,
        floorLevel: s.floorLevel,
        gridRef: s.gridRef,
        materialShift: s.materialShift,
      });

    templates.push({
      sourceDate: s.attendanceDate,
      sourceDlrId: s.id,
      building: s.building,
      contractorId: s.contractorId,
      floorLevel: s.floorLevel,
      gridRef: s.gridRef,
      workBillingMode: s.workBillingMode,
      workActivity: s.workActivity || (s.materialShift ? 'Material Shifting' : ''),
      workOutputQty: s.workOutputQty,
      workOutputUnit: s.workOutputUnit,
      workRemarks: s.workRemarks,
      materialShift: s.materialShift,
      workItems: s.workItems ? [...s.workItems] : undefined,
      labourIds: [...s.labourIds],
      workSummary: summary,
    });
    if (templates.length >= maxResults) break;
  }
  return templates;
}
