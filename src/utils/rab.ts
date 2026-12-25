import * as XLSX from 'xlsx';
import type { AllowedBuilding } from '../constants/buildings';
import type { AttendanceWorkspaceState, DlrSubmission } from '../types/attendance';
import {
  GRID_COLUMNS,
  GRID_ROWS,
  WORK_CATEGORIES,
  type GridBounds,
  type MarkedGridRegion,
  type NmrRateOverlapConflict,
  type NormalizedRect,
  type RabBill,
  type RabBillType,
  type RabFinancialSummary,
  type RabLineItem,
  type RabMeasurementRow,
  type WorkCategory,
  type WorkCategoryMeta,
} from '../types/rab';
import type { ReportEntry } from '../types/reports';
import { computeNmrRows, round2 } from './attendance';

/** Canonical SVG coordinate space for the interactive floor-plan grid marker */
export const GRID_CANVAS_W = 1000;
export const GRID_CANVAS_H = 560;

/** Inner drawable grid frame inside the blueprint SVG (leaves room for axis bubbles) */
export const GRID_PLOT = {
  x: 74,
  y: 52,
  w: 882,
  h: 448,
} as const;

export function getWorkCategoryMeta(workType: WorkCategory): WorkCategoryMeta {
  return WORK_CATEGORIES.find((w) => w.id === workType) ?? WORK_CATEGORIES[0];
}

export function clampInt(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

/**
 * Formats normalized GridBounds into standard structural grid notation.
 * Example: { colStart: 11, colEnd: 12, rowStart: 2, rowEnd: 3 } -> "11-12/C-D"
 */
export function gridBoundsToCode(bounds: GridBounds): string {
  const c1 = clampInt(Math.min(bounds.colStart, bounds.colEnd), 1, GRID_COLUMNS.length);
  const c2 = clampInt(Math.max(bounds.colStart, bounds.colEnd), 1, GRID_COLUMNS.length);
  const r1 = clampInt(Math.min(bounds.rowStart, bounds.rowEnd), 0, GRID_ROWS.length - 1);
  const r2 = clampInt(Math.max(bounds.rowStart, bounds.rowEnd), 0, GRID_ROWS.length - 1);
  const colPart = c1 === c2 ? `${c1}` : `${c1}-${c2}`;
  const rowPart = r1 === r2 ? GRID_ROWS[r1] : `${GRID_ROWS[r1]}-${GRID_ROWS[r2]}`;
  return `${colPart}/${rowPart}`;
}

/**
 * Parses editable grid labels like "11-12/C-D", "5-6/F-G", "11/A", or "A-B/3-4" back into GridBounds.
 */
export function parseGridCodeToBounds(raw: string): GridBounds | null {
  const cleaned = (raw || '').trim().toUpperCase().replace(/\s+/g, '');
  const parts = cleaned.split('/');
  if (parts.length !== 2) return null;

  const parseCols = (token: string): [number, number] | null => {
    const m = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(token);
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || a > GRID_COLUMNS.length || b < 1 || b > GRID_COLUMNS.length) return null;
    return [Math.min(a, b), Math.max(a, b)];
  };

  const parseRows = (token: string): [number, number] | null => {
    const m = /^([A-H])(?:-([A-H]))?$/.exec(token);
    if (!m) return null;
    const a = GRID_ROWS.indexOf(m[1] as (typeof GRID_ROWS)[number]);
    const b = m[2] ? GRID_ROWS.indexOf(m[2] as (typeof GRID_ROWS)[number]) : a;
    if (a < 0 || b < 0) return null;
    return [Math.min(a, b), Math.max(a, b)];
  };

  const colsFirst = parseCols(parts[0]);
  const rowsSecond = parseRows(parts[1]);
  if (colsFirst && rowsSecond) {
    return { colStart: colsFirst[0], colEnd: colsFirst[1], rowStart: rowsSecond[0], rowEnd: rowsSecond[1] };
  }

  const rowsFirst = parseRows(parts[0]);
  const colsSecond = parseCols(parts[1]);
  if (rowsFirst && colsSecond) {
    return { colStart: colsSecond[0], colEnd: colsSecond[1], rowStart: rowsFirst[0], rowEnd: rowsFirst[1] };
  }

  return null;
}

/**
 * Converts a drag rectangle in 1000×560 canvas space to A–H × 1–15 GridBounds.
 */
export function pixelRectToGridBounds(rect: NormalizedRect): GridBounds {
  const colStep = GRID_PLOT.w / GRID_COLUMNS.length;
  const rowStep = GRID_PLOT.h / GRID_ROWS.length;

  const x1 = Math.max(GRID_PLOT.x, Math.min(GRID_PLOT.x + GRID_PLOT.w - 1, rect.x));
  const x2 = Math.max(GRID_PLOT.x, Math.min(GRID_PLOT.x + GRID_PLOT.w - 1, rect.x + rect.w));
  const y1 = Math.max(GRID_PLOT.y, Math.min(GRID_PLOT.y + GRID_PLOT.h - 1, rect.y));
  const y2 = Math.max(GRID_PLOT.y, Math.min(GRID_PLOT.y + GRID_PLOT.h - 1, rect.y + rect.h));

  const colStart = clampInt(Math.floor((Math.min(x1, x2) - GRID_PLOT.x) / colStep) + 1, 1, GRID_COLUMNS.length);
  const colEnd = clampInt(Math.floor((Math.max(x1, x2) - GRID_PLOT.x) / colStep) + 1, 1, GRID_COLUMNS.length);
  const rowStart = clampInt(Math.floor((Math.min(y1, y2) - GRID_PLOT.y) / rowStep), 0, GRID_ROWS.length - 1);
  const rowEnd = clampInt(Math.floor((Math.max(y1, y2) - GRID_PLOT.y) / rowStep), 0, GRID_ROWS.length - 1);

  return { colStart, colEnd, rowStart, rowEnd };
}

/**
 * Converts GridBounds back to a crisp snapped rectangle inside the blueprint plot area.
 */
export function gridBoundsToPixelRect(bounds: GridBounds): NormalizedRect {
  const colStep = GRID_PLOT.w / GRID_COLUMNS.length;
  const rowStep = GRID_PLOT.h / GRID_ROWS.length;
  const c1 = clampInt(Math.min(bounds.colStart, bounds.colEnd), 1, GRID_COLUMNS.length);
  const c2 = clampInt(Math.max(bounds.colStart, bounds.colEnd), 1, GRID_COLUMNS.length);
  const r1 = clampInt(Math.min(bounds.rowStart, bounds.rowEnd), 0, GRID_ROWS.length - 1);
  const r2 = clampInt(Math.max(bounds.rowStart, bounds.rowEnd), 0, GRID_ROWS.length - 1);

  return {
    x: round2(GRID_PLOT.x + (c1 - 1) * colStep),
    y: round2(GRID_PLOT.y + r1 * rowStep),
    w: round2((c2 - c1 + 1) * colStep),
    h: round2((r2 - r1 + 1) * rowStep),
  };
}

/**
 * Checks whether two grid cell ranges intersect (any shared column AND shared row).
 */
export function doGridBoundsOverlap(a: GridBounds, b: GridBounds): boolean {
  const colOverlap = Math.max(a.colStart, b.colStart) <= Math.min(a.colEnd, b.colEnd);
  const rowOverlap = Math.max(a.rowStart, b.rowStart) <= Math.min(a.rowEnd, b.rowEnd);
  return colOverlap && rowOverlap;
}

/**
 * Finds previously billed / locked grids from OTHER RAB bills for the same Building + Work Type (+ Floor Level if scoped).
 * Guarantees a grid marked for e.g. A01 / Level 2 / Plastering in RAB-01 cannot be duplicated in RAB-02,
 * while allowing different work types, buildings, or floors to mark the same grid code.
 */
export function getLockedGridsForScope(
  allBills: RabBill[],
  currentBillId: string,
  building: AllowedBuilding,
  workType: WorkCategory,
  floorLevel?: string
): MarkedGridRegion[] {
  const targetFloor = (floorLevel || 'All / General').trim();
  const locked: MarkedGridRegion[] = [];
  for (const bill of allBills) {
    if (bill.id === currentBillId) continue;
    if (bill.building !== building || bill.workType !== workType) continue;
    for (const g of bill.markedGrids ?? []) {
      const gFloor = (g.floorLevel || bill.floorLevel || 'All / General').trim();
      if (targetFloor !== 'All / General' && gFloor !== 'All / General' && gFloor !== targetFloor) {
        continue;
      }
      locked.push({
        ...g,
        floorLevel: gFloor,
        rabBillNumber: g.rabBillNumber || bill.billNumber,
      });
    }
  }
  return locked;
}

/**
 * Checks whether a candidate grid overlaps any locked grid from prior bills (or same bill).
 */
export function findGridConflicts(
  candidate: { bounds: GridBounds; gridCode: string },
  lockedGrids: MarkedGridRegion[],
  currentBillGrids: MarkedGridRegion[] = []
): { priorConflicts: MarkedGridRegion[]; selfConflicts: MarkedGridRegion[] } {
  const normCode = candidate.gridCode.trim().toUpperCase().replace(/\s+/g, '');
  const matches = (g: MarkedGridRegion) =>
    g.gridCode.trim().toUpperCase().replace(/\s+/g, '') === normCode ||
    doGridBoundsOverlap(candidate.bounds, g.bounds);

  return {
    priorConflicts: lockedGrids.filter(matches),
    selfConflicts: currentBillGrids.filter(matches),
  };
}

/**
 * Computes next sequential RAB bill number (e.g., RAB-01, RAB-02, ...).
 */
export function getNextRabBillNumber(existingBills: RabBill[]): string {
  let maxNum = 0;
  for (const b of existingBills) {
    const m = /RAB[-_\s]*(\d+)/i.exec(b.billNumber);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  return `RAB-${String(maxNum + 1).padStart(2, '0')}`;
}

function normalizeName(s: string): string {
  return (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function matchesContractor(a: string, b: string): boolean {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
}

/**
 * Generates linked RAB line items directly from:
 * 1) Approved / verified DLR NMR records (effective-dated contractor rates × approved hours)
 * 2) Extracted DPR quantities matching the subcontractor, building, date range, and work type
 * Automatically computes previousQty from earlier certified bills so cumulative billing never double-counts.
 */
export function buildLinkedRabLineItems(params: {
  attendanceState: AttendanceWorkspaceState;
  reports: ReportEntry[];
  existingBills: RabBill[];
  currentBillId: string;
  contractorId: string;
  contractorName: string;
  building: AllowedBuilding;
  workType: WorkCategory;
  periodFrom: string;
  periodTo: string;
  billType?: RabBillType | 'ALL';
}): {
  items: RabLineItem[];
  approvedDlrHours: number;
  pendingDlrHours: number;
  matchedDprCount: number;
} {
  const {
    attendanceState,
    reports,
    existingBills,
    currentBillId,
    contractorId,
    contractorName,
    building,
    workType,
    periodFrom,
    periodTo,
    billType = 'ALL',
  } = params;

  const meta = getWorkCategoryMeta(workType);

  // Previous certified quantities indexed by normalized source + description
  const prevQtyMap = new Map<string, number>();
  for (const bill of existingBills) {
    if (bill.id === currentBillId) continue;
    if (bill.status !== 'Certified') continue;
    if (bill.building !== building || bill.workType !== workType) continue;
    if (!matchesContractor(bill.contractorName, contractorName) && bill.contractorId !== contractorId) continue;
    for (const item of bill.lineItems) {
      const key = `${item.sourceType}__${item.description.toLowerCase().trim()}__${item.unit.toLowerCase().trim()}`;
      prevQtyMap.set(key, round2((prevQtyMap.get(key) ?? 0) + item.currentQty));
    }
  }

  const includeDlr = billType === 'ALL' || billType === 'NMR';
  const includeDpr = billType === 'ALL' || billType === 'RATE';

  const items: RabLineItem[] = [];
  let approvedDlrHours = 0;
  let pendingDlrHours = 0;

  // 1) DLR NMR Aggregation (grouped by designation + effective rate)
  const nmrRows = includeDlr
    ? computeNmrRows(attendanceState).filter((row) => {
        if (row.building !== building) return false;
        if (periodFrom && row.attendanceDate < periodFrom) return false;
        if (periodTo && row.attendanceDate > periodTo) return false;
        if (contractorId && row.contractorId === contractorId) return true;
        return matchesContractor(row.contractorName, contractorName);
      })
    : [];

  const dlrGrouped = new Map<
    string,
    { designation: string; rate: number; approvedHrs: number; pendingHrs: number; category: string }
  >();

  for (const row of nmrRows) {
    const isApproved = row.hrStatus === 'HR Approved';
    if (isApproved) approvedDlrHours += row.approvedHours;
    else pendingDlrHours += row.approvedHours;

    const gKey = `${row.designation}__${row.hourlyRate}`;
    const existing = dlrGrouped.get(gKey) ?? {
      designation: row.designation,
      rate: row.hourlyRate,
      approvedHrs: 0,
      pendingHrs: 0,
      category: row.category,
    };
    if (isApproved) existing.approvedHrs += row.approvedHours;
    else existing.pendingHrs += row.approvedHours;
    dlrGrouped.set(gKey, existing);
  }

  let idx = 1;
  for (const grp of dlrGrouped.values()) {
    const billableHrs = round2(grp.approvedHrs > 0 ? grp.approvedHrs : grp.pendingHrs);
    if (billableHrs <= 0) continue;
    const desc = `DLR NMR — ${grp.designation} (${grp.category})`;
    const prevKey = `DLR_NMR__${desc.toLowerCase().trim()}__hrs`;
    items.push({
      id: `rab_dlr_${Date.now()}_${idx++}`,
      sourceType: 'DLR_NMR',
      workType,
      building,
      description: desc,
      unit: 'hrs',
      previousQty: prevQtyMap.get(prevKey) ?? 0,
      currentQty: billableHrs,
      rate: grp.rate,
      linkedDlrHours: billableHrs,
      linkedDlrStatus: grp.approvedHrs > 0 ? 'HR Approved' : 'Pending HR Approval',
      linkedGridIds: [],
      notes:
        grp.approvedHrs > 0
          ? `Linked from ${round2(grp.approvedHrs)} HR-approved DLR hrs (${periodFrom} to ${periodTo}).`
          : `Unapproved draft DLR hrs (${round2(grp.pendingHrs)} hrs) — verify HR approval before certification.`,
    });
  }

  // 2) DPR Quantity Aggregation (matched by contractor, building, period, and work type keywords)
  const matchedDprs = includeDpr
    ? reports.filter((r) => {
        if (r.reportType !== 'DPR') return false;
        if (r.building !== building) return false;
        if (periodFrom && r.reportDate < periodFrom) return false;
        if (periodTo && r.reportDate > periodTo) return false;
        if (!matchesContractor(r.subcontractor, contractorName)) return false;
        return true;
      })
    : [];

  // Prefer reports matching work-type keywords; if none match keyword explicitly, include all for contractor/building
  const keywordMatched = matchedDprs.filter((r) => {
    const haystack = `${r.workPackage} ${r.trade} ${r.notes}`.toLowerCase();
    return meta.keywords.some((kw) => haystack.includes(kw));
  });
  const chosenDprs = keywordMatched.length > 0 ? keywordMatched : matchedDprs;

  const dprGrouped = new Map<
    string,
    { desc: string; unit: string; qty: number; ids: string[] }
  >();

  for (const r of chosenDprs) {
    if (r.actualOutput <= 0) continue;
    const unit = (r.unit || meta.defaultUnit).trim();
    const desc = (r.workPackage || `${workType} — ${r.trade || 'Civil'}`).trim();
    const gKey = `${desc.toLowerCase()}__${unit.toLowerCase()}`;
    const existing = dprGrouped.get(gKey) ?? { desc, unit, qty: 0, ids: [] };
    existing.qty = round2(existing.qty + r.actualOutput);
    existing.ids.push(r.id);
    dprGrouped.set(gKey, existing);
  }

  for (const grp of dprGrouped.values()) {
    const prevKey = `DPR_QTY__${grp.desc.toLowerCase().trim()}__${grp.unit.toLowerCase().trim()}`;
    items.push({
      id: `rab_dpr_${Date.now()}_${idx++}`,
      sourceType: 'DPR_QTY',
      workType,
      building,
      description: grp.desc,
      unit: grp.unit,
      previousQty: prevQtyMap.get(prevKey) ?? 0,
      currentQty: grp.qty,
      rate: 0, // QS / Billing Engineer fills BOQ item rate
      linkedDprReportIds: grp.ids,
      linkedGridIds: [],
      notes: `Auto-linked from ${grp.ids.length} DPR report(s). Enter contract BOQ unit rate.`,
    });
  }

  return {
    items,
    approvedDlrHours: round2(approvedDlrHours),
    pendingDlrHours: round2(pendingDlrHours),
    matchedDprCount: chosenDprs.length,
  };
}

export function computeMeasurementRowNetQty(
  row: Pick<RabMeasurementRow, 'nos' | 'length' | 'breadth' | 'height' | 'deductions'>
): number {
  const nos = Math.max(0, Number(row.nos) || 0);
  const length = Math.max(0, Number(row.length) || 0);
  const breadth = Math.max(0, Number(row.breadth) || 0);
  const height = Math.max(0, Number(row.height) || 0);
  const deductions = Math.max(0, Number(row.deductions) || 0);
  return round2(Math.max(0, nos * length * breadth * height - deductions));
}

export function summarizeMeasurementSheet(rows: RabMeasurementRow[] = []): {
  totalRows: number;
  totalNetQty: number;
} {
  let totalNetQty = 0;
  for (const row of rows) {
    totalNetQty += computeMeasurementRowNetQty(row);
  }
  return {
    totalRows: rows.length,
    totalNetQty: round2(totalNetQty),
  };
}

/**
 * Computes a deterministic verification hash over bill grids, measurement sheet, and notes
 * for Engineer Digital Signature Packs (compatible across browser and Node.js).
 */
export function computeSignatureDigest(
  bill: Pick<
    RabBill,
    | 'billNumber'
    | 'billType'
    | 'contractorId'
    | 'building'
    | 'floorLevel'
    | 'workType'
    | 'periodFrom'
    | 'periodTo'
    | 'markedGrids'
    | 'measurementSheet'
    | 'lineItems'
    | 'additionalInfo'
    | 'drawingNotes'
  >
): string {
  const payload = JSON.stringify({
    billNumber: bill.billNumber,
    billType: bill.billType ?? 'RATE',
    contractorId: bill.contractorId,
    building: bill.building,
    floorLevel: bill.floorLevel ?? 'All / General',
    workType: bill.workType,
    periodFrom: bill.periodFrom,
    periodTo: bill.periodTo,
    grids: (bill.markedGrids ?? []).map((g) => ({
      code: g.gridCode,
      floor: g.floorLevel ?? '',
      notes: g.notes,
    })),
    measurements: (bill.measurementSheet ?? []).map((m) => ({
      floor: m.floorLevel,
      grid: m.gridRef,
      net: computeMeasurementRowNetQty(m),
    })),
    items: (bill.lineItems ?? []).map((it) => ({
      src: it.sourceType,
      desc: it.description,
      qty: it.currentQty,
      rate: it.rate,
    })),
    drawingNotes: bill.drawingNotes ?? '',
    additionalInfo: bill.additionalInfo ?? '',
  });

  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + ((i * 31) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  const hex = h1.toString(16).padStart(8, '0').toUpperCase() + h2.toString(16).padStart(8, '0').toUpperCase();
  return `EKK-SIG-${hex}`;
}

/**
 * Normalizes floor labels so common aliases match reliably during cross-checks
 * (e.g., "Ground" == "Ground Floor", "L1" == "Level 1", "Basement" == "Foundation / Basement").
 */
export function normalizeFloorLevelKey(raw?: string): string {
  const cleaned = (raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!cleaned || cleaned === 'all' || cleaned === 'all / general' || cleaned === 'general') {
    return 'ALL';
  }
  if (cleaned === 'ground' || cleaned === 'ground floor' || cleaned === 'gf' || cleaned === 'lvl 0') {
    return 'GROUND';
  }
  if (
    cleaned === 'basement' ||
    cleaned === 'foundation / basement' ||
    cleaned === 'foundation' ||
    cleaned === 'b1' ||
    cleaned === 'substructure'
  ) {
    return 'BASEMENT';
  }
  if (cleaned === 'terrace' || cleaned === 'roof' || cleaned === 'terrace / roof') {
    return 'TERRACE';
  }
  const lvlMatch = /^(?:level|lvl|floor|l)\s*(\d+)$/.exec(cleaned);
  if (lvlMatch) {
    return `LEVEL ${Number(lvlMatch[1])}`;
  }
  const ordMatch = /^(\d+)(?:st|nd|rd|th)\s*(?:floor|level)?$/.exec(cleaned);
  if (ordMatch) {
    return `LEVEL ${Number(ordMatch[1])}`;
  }
  return cleaned.toUpperCase();
}

export function areFloorsCompatibleForOverlap(floorA?: string, floorB?: string): boolean {
  const a = normalizeFloorLevelKey(floorA);
  const b = normalizeFloorLevelKey(floorB);
  return a === 'ALL' || b === 'ALL' || a === b;
}

/**
 * Parses one or more grid tokens from a DLR grid reference field.
 * Handles "Grid 5-6/F-G", "5-6 / F-G", "2/A, 5-6/F-G", and "F-G/5-6".
 */
export function parseGridRefTokens(
  raw: string
): Array<{ label: string; normCode: string; bounds: GridBounds | null }> {
  const parts = (raw || '')
    .split(/[,;]+/)
    .map((part) => part.replace(/^grid\s*/i, '').trim())
    .filter(Boolean);

  return parts.map((label) => {
    const normCode = label.toUpperCase().replace(/\s+/g, '');
    return {
      label: normCode,
      normCode,
      bounds: parseGridCodeToBounds(normCode),
    };
  });
}

function normalizeContractorKey(value?: string): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function buildOverlapConflictForEntry(
  entry: {
    dlrId: string;
    attendanceDate: string;
    dlrSession?: 'Morning' | 'Evening';
    dlrStatus?: string;
    building: AllowedBuilding;
    floorLevel?: string;
    gridRef?: string;
    workActivity?: string;
    contractorId?: string;
    contractorName: string;
  },
  allBills: RabBill[]
): NmrRateOverlapConflict[] {
  const tokens = parseGridRefTokens(entry.gridRef || '');
  if (tokens.length === 0) return [];

  const conflicts: NmrRateOverlapConflict[] = [];
  const rateBills = allBills.filter((b) => (b.billType ?? 'RATE') === 'RATE');
  const subFloor = (entry.floorLevel || 'All / General').trim();
  const seenKeys = new Set<string>();

  for (const bill of rateBills) {
    if (bill.building !== entry.building) continue;
    for (const grid of bill.markedGrids ?? []) {
      const gridFloor = (grid.floorLevel || bill.floorLevel || 'All / General').trim();
      if (!areFloorsCompatibleForOverlap(subFloor, gridFloor)) continue;

      const normGridCode = grid.gridCode.trim().toUpperCase().replace(/\s+/g, '');
      const matchedToken = tokens.find(
        (tok) => tok.normCode === normGridCode || (tok.bounds ? doGridBoundsOverlap(tok.bounds, grid.bounds) : false)
      );
      if (!matchedToken) continue;

      const dedupeKey = `${entry.dlrId}|${bill.id}|${normGridCode}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const sameContractor = Boolean(
        (entry.contractorId && bill.contractorId && entry.contractorId === bill.contractorId) ||
          (normalizeContractorKey(entry.contractorName) &&
            normalizeContractorKey(entry.contractorName) === normalizeContractorKey(bill.contractorName))
      );

      const activityLabel = entry.workActivity?.trim() || 'NMR Labour';
      const scopeLabel = `${entry.building} · ${subFloor} · Grid ${matchedToken.label}`;
      const partyNote = sameContractor
        ? `SAME subcontractor (${entry.contractorName})`
        : `${entry.contractorName} vs ${bill.contractorName}`;

      conflicts.push({
        dlrId: entry.dlrId,
        attendanceDate: entry.attendanceDate,
        dlrSession: entry.dlrSession,
        dlrStatus: entry.dlrStatus,
        building: entry.building,
        floorLevel: subFloor,
        gridCode: grid.gridCode,
        dlrGridRef: (entry.gridRef || '').trim(),
        workActivity: activityLabel,
        contractorId: entry.contractorId,
        contractorName: entry.contractorName,
        conflictingBillId: bill.id,
        conflictingBillNumber: bill.billNumber,
        conflictingBillStatus: bill.status,
        conflictingFloorLevel: gridFloor,
        conflictingWorkType: bill.workType,
        conflictingContractorName: bill.contractorName,
        sameContractor,
        severity: 'overlap',
        message: `NMR "${activityLabel}" on ${entry.attendanceDate} (${scopeLabel}) overlaps RATE bill ${bill.billNumber} (${bill.workType}, ${gridFloor}, Grid ${grid.gridCode}) — ${partyNote}. Verify no double payment before certifying.`,
      });
    }
  }

  return conflicts;
}

/**
 * Detects cross-billing duplication risk when daily NMR labour allocations carry a Building + Floor + Grid
 * that overlaps with a RATE-measured RAB drawing grid in the same Building + Floor.
 */
export function detectNmrRateGridOverlap(
  dlrSubmissions: DlrSubmission[],
  allBills: RabBill[],
  contractorMap?: Map<string, string>
): NmrRateOverlapConflict[] {
  const conflicts: NmrRateOverlapConflict[] = [];

  for (const sub of dlrSubmissions) {
    if (sub.status === 'Rejected') continue;
    if (sub.workBillingMode !== 'NMR') continue;
    if (!(sub.gridRef || '').trim()) continue;

    const contractorName = contractorMap?.get(sub.contractorId) || sub.contractorId;
    conflicts.push(
      ...buildOverlapConflictForEntry(
        {
          dlrId: sub.id,
          attendanceDate: sub.attendanceDate,
          dlrSession: sub.session,
          dlrStatus: sub.status,
          building: sub.building,
          floorLevel: sub.floorLevel,
          gridRef: sub.gridRef,
          workActivity: sub.workActivity,
          contractorId: sub.contractorId,
          contractorName,
        },
        allBills
      )
    );
  }

  return conflicts;
}

/**
 * Live pre-submission cross-check used in the DLR allocation form as the engineer selects
 * Building + Floor + Grid + NMR mode before submitting.
 */
export function detectCandidateNmrRateOverlap(
  candidate: {
    attendanceDate: string;
    session?: 'Morning' | 'Evening';
    building: AllowedBuilding;
    floorLevel?: string;
    gridRef?: string;
    workBillingMode?: 'NMR' | 'RATE';
    workActivity?: string;
    contractorId?: string;
    contractorName?: string;
  },
  allBills: RabBill[]
): NmrRateOverlapConflict[] {
  if (candidate.workBillingMode !== 'NMR') return [];
  if (!(candidate.gridRef || '').trim()) return [];
  return buildOverlapConflictForEntry(
    {
      dlrId: 'candidate',
      attendanceDate: candidate.attendanceDate,
      dlrSession: candidate.session,
      dlrStatus: 'Draft',
      building: candidate.building,
      floorLevel: candidate.floorLevel,
      gridRef: candidate.gridRef,
      workActivity: candidate.workActivity,
      contractorId: candidate.contractorId,
      contractorName: candidate.contractorName || candidate.contractorId || 'Selected Contractor',
    },
    allBills
  );
}

/**
 * Filters cross-check conflicts that specifically touch a given RAB bill.
 */
export function getRabBillOverlapConflicts(
  conflicts: NmrRateOverlapConflict[],
  bill: Pick<RabBill, 'id' | 'billType' | 'building' | 'floorLevel' | 'contractorId' | 'contractorName'>
): NmrRateOverlapConflict[] {
  if ((bill.billType ?? 'RATE') === 'RATE') {
    return conflicts.filter((c) => c.conflictingBillId === bill.id);
  }
  // For an NMR RAB bill, surface conflicts matching the same contractor + building + compatible floor
  return conflicts.filter((c) => {
    if (c.building !== bill.building) return false;
    if (!areFloorsCompatibleForOverlap(c.floorLevel, bill.floorLevel)) return false;
    const contractorMatch =
      (bill.contractorId && c.contractorId && bill.contractorId === c.contractorId) ||
      (normalizeContractorKey(bill.contractorName) &&
        normalizeContractorKey(bill.contractorName) === normalizeContractorKey(c.contractorName));
    return Boolean(contractorMatch);
  });
}

/**
 * Computes full Subcontractor Running Account Bill financial waterfall.
 */
export function computeRabFinancialSummary(bill: RabBill): RabFinancialSummary {
  let previousAmount = 0;
  let currentDlrAmount = 0;
  let currentDprAmount = 0;
  let currentManualAmount = 0;

  for (const item of bill.lineItems) {
    const prev = Math.max(0, item.previousQty) * Math.max(0, item.rate);
    const curr = Math.max(0, item.currentQty) * Math.max(0, item.rate);
    previousAmount += prev;
    if (item.sourceType === 'DLR_NMR') currentDlrAmount += curr;
    else if (item.sourceType === 'DPR_QTY') currentDprAmount += curr;
    else currentManualAmount += curr;
  }

  previousAmount = round2(previousAmount);
  currentDlrAmount = round2(currentDlrAmount);
  currentDprAmount = round2(currentDprAmount);
  currentManualAmount = round2(currentManualAmount);

  const currentGrossAmount = round2(currentDlrAmount + currentDprAmount + currentManualAmount);
  const cumulativeAmount = round2(previousAmount + currentGrossAmount);

  const retentionPct = Math.max(0, Math.min(100, bill.retentionPct));
  const gstPct = Math.max(0, Math.min(100, bill.gstPct));
  const retentionAmount = round2((currentGrossAmount * retentionPct) / 100);
  const taxableAmount = round2(Math.max(0, currentGrossAmount - retentionAmount));
  const gstAmount = round2((taxableAmount * gstPct) / 100);
  const totalWithGst = round2(taxableAmount + gstAmount);
  const totalDeductions = round2(
    Math.max(0, bill.advanceRecovery) + Math.max(0, bill.otherDeductions)
  );
  const netPayable = round2(Math.max(0, totalWithGst - totalDeductions));

  return {
    previousAmount,
    currentDlrAmount,
    currentDprAmount,
    currentManualAmount,
    currentGrossAmount,
    cumulativeAmount,
    retentionAmount,
    taxableAmount,
    gstAmount,
    totalWithGst,
    totalDeductions,
    netPayable,
  };
}

/**
 * Formats currency in Indian Rupee notation (₹1,25,000.00).
 */
export function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(Number.isFinite(amount) ? amount : 0);
}

/**
 * Exports a Subcontractor RAB workbook with Summary, BOQ/DLR/DPR items, and Marked Grids sheets.
 */
export function exportRabWorkbook(bill: RabBill, lockedPriorGrids: MarkedGridRegion[]): void {
  const summary = computeRabFinancialSummary(bill);
  const wb = XLSX.utils.book_new();
  const markedGrids = bill.markedGrids ?? [];
  const measurementSheet = bill.measurementSheet ?? [];

  const summaryRows = [
    ['EKK INFRASTRUCTURE LIMITED — SUBCONTRACTOR BILL SUMMARY'],
    ['Bill Number', bill.billNumber, 'Status', bill.status],
    ['Bill Type', bill.billType ?? 'RATE', 'Floor Level', bill.floorLevel ?? 'All / General'],
    ['Subcontractor', bill.contractorName, 'Bill Date', bill.billDate],
    ['Building / Zone', bill.building, 'Work Category', bill.workType],
    ['Billing Period', `${bill.periodFrom} to ${bill.periodTo}`, 'Marked Grids', markedGrids.map((g) => g.gridCode).join(', ') || 'None'],
    [],
    ['FINANCIAL SUMMARY', 'AMOUNT (INR)'],
    ['Previous Certified Work Done', summary.previousAmount],
    ['This Bill — Approved DLR / NMR', summary.currentDlrAmount],
    ['This Bill — Linked DPR Quantities', summary.currentDprAmount],
    ['This Bill — Manual / Extra Items', summary.currentManualAmount],
    ['Current Gross Bill Amount', summary.currentGrossAmount],
    ['Cumulative Work Done (Prev + Current)', summary.cumulativeAmount],
    [`Less: Retention (${bill.retentionPct}%)`, -summary.retentionAmount],
    ['Taxable Subtotal', summary.taxableAmount],
    [`Add: GST (${bill.gstPct}%)`, summary.gstAmount],
    ['Gross Total incl. GST', summary.totalWithGst],
    ['Less: Advance Recovery', -Math.max(0, bill.advanceRecovery)],
    ['Less: Other Deductions / Back-charges', -Math.max(0, bill.otherDeductions)],
    ['NET PAYABLE (SUBCONTRACTOR BILL)', summary.netPayable],
    [],
    ['DRAWING & MEASUREMENT NOTES', bill.drawingNotes || '—'],
    ['ADDITIONAL INFORMATION', bill.additionalInfo || '—'],
    [
      'ENGINEER DIGITAL SIGNATURE PACK',
      bill.engineerSignature
        ? `${bill.engineerSignature.signedBy} (${bill.engineerSignature.signedByRole}) · ${bill.engineerSignature.signatureHash} · ${bill.engineerSignature.signedAt}`
        : 'Not signed yet',
    ],
    [
      'BILLING ENGINEER VERIFICATION',
      bill.billingVerification
        ? `${bill.billingVerification.quantityCheck} by ${bill.billingVerification.reviewedBy} · ${bill.billingVerification.remarks || 'OK'}`
        : 'Pending Billing Engineer check',
    ],
  ];

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 36 }, { wch: 40 }, { wch: 20 }, { wch: 32 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, '01_Bill_Summary');

  const itemHeader = [
    'Source',
    'Work Type',
    'Building',
    'Description',
    'Unit',
    'Prev Qty',
    'Current Qty',
    'Cumulative Qty',
    'Rate (INR)',
    'Prev Amount',
    'Current Amount',
    'Cumulative Amount',
    'Notes',
  ];
  const itemRows = (bill.lineItems ?? []).map((it) => {
    const cumQty = round2(it.previousQty + it.currentQty);
    return [
      it.sourceType,
      it.workType,
      it.building,
      it.description,
      it.unit,
      it.previousQty,
      it.currentQty,
      cumQty,
      it.rate,
      round2(it.previousQty * it.rate),
      round2(it.currentQty * it.rate),
      round2(cumQty * it.rate),
      it.notes,
    ];
  });
  const wsItems = XLSX.utils.aoa_to_sheet([itemHeader, ...itemRows]);
  wsItems['!cols'] = [
    { wch: 12 }, { wch: 16 }, { wch: 10 }, { wch: 34 }, { wch: 8 },
    { wch: 10 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 14 },
    { wch: 14 }, { wch: 16 }, { wch: 34 },
  ];
  XLSX.utils.book_append_sheet(wb, wsItems, '02_BOQ_DLR_DPR_Items');

  const gridHeader = ['Bill No.', 'Lock Status', 'Building', 'Floor', 'Work Type', 'Grid Code', 'Notes', 'Marked By', 'Marked At'];
  const currentRows = markedGrids.map((g) => [
    bill.billNumber,
    'THIS BILL',
    g.building,
    g.floorLevel || bill.floorLevel || 'All / General',
    g.workType,
    g.gridCode,
    g.notes,
    g.markedBy,
    g.markedAt,
  ]);
  const lockedRows = lockedPriorGrids.map((g) => [
    g.rabBillNumber,
    'PREVIOUSLY BILLED (LOCKED)',
    g.building,
    g.floorLevel || 'All / General',
    g.workType,
    g.gridCode,
    g.notes,
    g.markedBy,
    g.markedAt,
  ]);
  const wsGrids = XLSX.utils.aoa_to_sheet([gridHeader, ...currentRows, ...lockedRows]);
  wsGrids['!cols'] = [
    { wch: 12 }, { wch: 24 }, { wch: 10 }, { wch: 18 }, { wch: 16 }, { wch: 14 }, { wch: 34 }, { wch: 18 }, { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, wsGrids, '03_Marked_Grids');

  const msHeader = ['Floor Level', 'Grid Ref', 'Location / Member', 'Unit', 'Nos', 'Length', 'Breadth', 'Height', 'Deductions', 'Net Qty', 'Remarks'];
  const msRows = measurementSheet.map((m) => [
    m.floorLevel,
    m.gridRef,
    m.locationDesc,
    m.unit,
    m.nos,
    m.length,
    m.breadth,
    m.height,
    m.deductions,
    computeMeasurementRowNetQty(m),
    m.remarks,
  ]);
  const wsMs = XLSX.utils.aoa_to_sheet([msHeader, ...msRows]);
  wsMs['!cols'] = [
    { wch: 18 }, { wch: 14 }, { wch: 28 }, { wch: 8 }, { wch: 8 },
    { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsMs, '04_Measurement_Sheet');

  const safeName = `${bill.billNumber}_${bill.building}_${bill.workType}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `EKK_${safeName}.xlsx`);
}
