import * as XLSX from 'xlsx';
import type { AllowedBuilding } from '../constants/buildings';
import type { AttendanceWorkspaceState, DlrSubmission } from '../types/attendance';
import {
  computeNmrRows,
  getSubmissionFloorGridText,
  getSubmissionWorkText,
  resolveEffectiveBillingMode,
  round2,
} from './attendance';
import { formatWorkSummary } from './workEntryHelpers';

export type HalfMonthPeriod = '1-15' | '16-END';

export interface HalfMonthDateRange {
  yearMonth: string; // YYYY-MM
  period: HalfMonthPeriod;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  daysInMonth: number;
  label: string; // e.g. "2026-12 (1 to 15)" or "2026-12 (16 to 31)"
}

export interface ContractorHalfMonthExportOptions {
  yearMonth: string; // YYYY-MM
  period: HalfMonthPeriod;
  contractorId?: string;
  building?: AllowedBuilding | '';
  allowedBuildings?: AllowedBuilding[];
}

export function getHalfMonthDateRange(
  yearMonth: string,
  period: HalfMonthPeriod
): HalfMonthDateRange {
  const m = /^(\d{4})-(\d{2})$/.exec((yearMonth || '').trim());
  const now = new Date();
  const year = m ? Number(m[1]) : now.getFullYear();
  const month = m ? Math.min(12, Math.max(1, Number(m[2]))) : now.getMonth() + 1;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const ym = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;

  if (period === '1-15') {
    return {
      yearMonth: ym,
      period,
      startDate: `${ym}-01`,
      endDate: `${ym}-15`,
      daysInMonth,
      label: `${ym} (1 to 15)`,
    };
  }
  return {
    yearMonth: ym,
    period,
    startDate: `${ym}-16`,
    endDate: `${ym}-${String(daysInMonth).padStart(2, '0')}`,
    daysInMonth,
    label: `${ym} (16 to ${daysInMonth})`,
  };
}

function sanitizeSheetName(raw: string, used: Set<string>): string {
  let clean = raw
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31);
  if (!clean) clean = 'Sheet';
  let candidate = clean;
  let counter = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = `_${counter}`;
    candidate = `${clean.slice(0, 31 - suffix.length)}${suffix}`;
    counter++;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Builds the Contractor-Wise & Building-Wise Half-Monthly Excel Report (1–15 or 16–30/31)
 * including:
 *   - 01 - Summary (Contractor x Building skilled/semi/unskilled/hours/works rollup)
 *   - Per-(Contractor, Building) Labour Attendance sheets with In Time, Out Time, Works & totals
 *   - Productivity - Work & Qty sheet with Work, Qty, Unit, Manpower, Output/Worker & Output/Hour
 */
export function buildContractorBuildingHalfMonthWorkbook(
  state: AttendanceWorkspaceState,
  options: ContractorHalfMonthExportOptions
): XLSX.WorkBook {
  const range = getHalfMonthDateRange(options.yearMonth, options.period);
  const allowedSet =
    options.allowedBuildings && options.allowedBuildings.length > 0
      ? new Set(options.allowedBuildings)
      : null;

  const periodSubs = state.dlrSubmissions.filter((s) => {
    if (s.status === 'Rejected') return false;
    if (s.attendanceDate < range.startDate || s.attendanceDate > range.endDate) return false;
    if (options.contractorId && s.contractorId !== options.contractorId) return false;
    if (options.building && s.building !== options.building) return false;
    if (allowedSet && !allowedSet.has(s.building)) return false;
    return true;
  });

  const scopedState: AttendanceWorkspaceState = {
    ...state,
    dlrSubmissions: periodSubs,
  };

  const allRows = computeNmrRows(scopedState).sort((a, b) => {
    if (a.contractorName !== b.contractorName) return a.contractorName.localeCompare(b.contractorName);
    if (a.building !== b.building) return a.building.localeCompare(b.building);
    if (a.attendanceDate !== b.attendanceDate) return a.attendanceDate.localeCompare(b.attendanceDate);
    return a.labourName.localeCompare(b.labourName);
  });

  const contractorMap = new Map(state.contractors.map((c) => [c.id, c]));
  const labourMap = new Map(state.labourers.map((l) => [l.id, l]));
  const shiftMap = new Map(state.shifts.map((s) => [s.id, s.name]));

  const resolveRowWorkSub = (
    date: string,
    building: string,
    contractorId: string,
    labourId: string
  ): DlrSubmission | null => {
    const matches = periodSubs.filter(
      (s) =>
        s.attendanceDate === date &&
        s.building === building &&
        s.contractorId === contractorId &&
        s.labourIds.includes(labourId)
    );
    const withWork = matches.filter((s) => Boolean(getSubmissionWorkText(s)));
    const sorted = (withWork.length ? withWork : matches).sort((a, b) => {
      const ao = a.attendancePhase === 'Check-Out' || a.session === 'Evening' ? 1 : 0;
      const bo = b.attendancePhase === 'Check-Out' || b.session === 'Evening' ? 1 : 0;
      return bo - ao;
    });
    return sorted[0] ?? null;
  };

  const wb = XLSX.utils.book_new();
  const usedSheetNames = new Set<string>();

  // Group rows by Contractor + Building
  const pairGroups = new Map<
    string,
    { contractorId: string; contractorName: string; building: string; rows: typeof allRows }
  >();
  for (const r of allRows) {
    const key = `${r.contractorId}__${r.building}`;
    const g = pairGroups.get(key) ?? {
      contractorId: r.contractorId,
      contractorName: r.contractorName,
      building: r.building,
      rows: [],
    };
    g.rows.push(r);
    pairGroups.set(key, g);
  }

  // Sheet 1: 01 - Summary
  const summaryRows: Array<Record<string, string | number>> = [];
  let grandSkilled = 0;
  let grandSemi = 0;
  let grandUnskilled = 0;
  let grandHours = 0;

  for (const grp of pairGroups.values()) {
    const skilled = grp.rows.filter((r) => r.category === 'Skilled').length;
    const semi = grp.rows.filter((r) => r.category === 'Semi-skilled').length;
    const unskilled = grp.rows.filter((r) => r.category === 'Unskilled').length;
    const hrs = round2(grp.rows.reduce((s, r) => s + r.approvedHours, 0));
    const nmr = grp.rows.filter((r) => r.billingType === 'NMR').length;
    const rate = grp.rows.filter((r) => r.billingType === 'RATE').length;
    const pending = grp.rows.filter((r) => !r.billingType || r.billingType === 'Unassigned').length;
    const activeDates = new Set(grp.rows.map((r) => r.attendanceDate)).size;
    const worksSet = new Set<string>();
    for (const s of periodSubs) {
      if (s.contractorId === grp.contractorId && s.building === grp.building) {
        const txt = getSubmissionWorkText(s);
        if (txt) worksSet.add(txt);
      }
    }
    grandSkilled += skilled;
    grandSemi += semi;
    grandUnskilled += unskilled;
    grandHours = round2(grandHours + hrs);

    summaryRows.push({
      Period: range.label,
      Contractor: grp.contractorName,
      Building: grp.building,
      'Active Days': activeDates,
      Skilled: skilled,
      'Semi-skilled': semi,
      Unskilled: unskilled,
      'Total Mandays': grp.rows.length,
      'Total Hours': hrs,
      'NMR Count': nmr,
      'RATE Count': rate,
      'Pending HR Basis': pending,
      Works: Array.from(worksSet).join(' || ') || '—',
    });
  }

  if (summaryRows.length > 0) {
    summaryRows.push({
      Period: range.label,
      Contractor: 'TOTAL',
      Building: `${pairGroups.size} group(s)`,
      'Active Days': new Set(allRows.map((r) => r.attendanceDate)).size,
      Skilled: grandSkilled,
      'Semi-skilled': grandSemi,
      Unskilled: grandUnskilled,
      'Total Mandays': allRows.length,
      'Total Hours': grandHours,
      'NMR Count': allRows.filter((r) => r.billingType === 'NMR').length,
      'RATE Count': allRows.filter((r) => r.billingType === 'RATE').length,
      'Pending HR Basis': allRows.filter((r) => !r.billingType || r.billingType === 'Unassigned').length,
      Works: '',
    });
  }

  const wsSummary = XLSX.utils.json_to_sheet(
    summaryRows.length
      ? summaryRows
      : [{ Message: `No attendance found for ${range.label}` }]
  );
  XLSX.utils.book_append_sheet(
    wb,
    wsSummary,
    sanitizeSheetName('01 - Summary', usedSheetNames)
  );

  // Per Contractor + Building Attendance Sheets (cap individual tabs at 20; overflow goes to combined tab)
  const groupEntries = Array.from(pairGroups.values());
  const individualGroups = groupEntries.slice(0, 20);
  for (const grp of individualGroups) {
    const cCode = contractorMap.get(grp.contractorId)?.contractorCode || grp.contractorName.slice(0, 12);
    const sheetTitle = sanitizeSheetName(`${cCode} ${grp.building}`, usedSheetNames);
    const sheetRows: Array<Record<string, string | number>> = grp.rows.map((r) => {
      const wSub = resolveRowWorkSub(r.attendanceDate, r.building, r.contractorId, r.labourId);
      const lb = labourMap.get(r.labourId);
      return {
        Date: r.attendanceDate,
        Contractor: r.contractorName,
        Building: r.building,
        'Floor / Grid': getSubmissionFloorGridText(wSub) || '—',
        Shift: wSub ? (shiftMap.get(wSub.shiftId) ?? wSub.shiftId) : 'Day Shift',
        'Labour ID': r.labourCode,
        'Labour Name': r.labourName,
        Category: r.category,
        Skilled: r.category === 'Skilled' ? 1 : 0,
        'Semi-skilled': r.category === 'Semi-skilled' ? 1 : 0,
        Unskilled: r.category === 'Unskilled' ? 1 : 0,
        Designation: r.designation,
        'Billing Basis (HR)': r.billingType ?? resolveEffectiveBillingMode(wSub, lb),
        'In Time': r.inTime || '—',
        'Out Time': r.outTime || '—',
        'Working Hours': r.approvedHours,
        Works: getSubmissionWorkText(wSub) || '—',
        'HR Status': r.hrStatus,
      };
    });

    const sk = grp.rows.filter((r) => r.category === 'Skilled').length;
    const sm = grp.rows.filter((r) => r.category === 'Semi-skilled').length;
    const un = grp.rows.filter((r) => r.category === 'Unskilled').length;
    const hrs = round2(grp.rows.reduce((s, r) => s + r.approvedHours, 0));
    sheetRows.push({
      Date: range.label,
      Contractor: grp.contractorName,
      Building: grp.building,
      'Floor / Grid': 'TOTAL',
      Shift: '',
      'Labour ID': '',
      'Labour Name': `${grp.rows.length} Mandays`,
      Category: '',
      Skilled: sk,
      'Semi-skilled': sm,
      Unskilled: un,
      Designation: '',
      'Billing Basis (HR)': '',
      'In Time': '',
      'Out Time': '',
      'Working Hours': hrs,
      Works: '',
      'HR Status': '',
    });

    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetRows), sheetTitle);
  }

  // Dedicated Sheet: Productivity - Work & Qty (per Check-Out work entry + rolled up totals)
  const productivityRows: Array<Record<string, string | number>> = [];
  const rollupMap = new Map<
    string,
    {
      contractorName: string;
      building: string;
      workActivity: string;
      unit: string;
      qty: number;
      skilled: number;
      semi: number;
      unskilled: number;
      totalWorkers: number;
      totalHours: number;
      entries: number;
    }
  >();

  // Only count submissions that have work entries (Check-Out DLRs or explicit work logged)
  const workSubs = periodSubs
    .filter((s) => {
      const hasMulti = Boolean(s.workItems && s.workItems.length > 0);
      const hasSingle = Boolean(s.workActivity || s.workSummary || s.materialShift);
      return hasMulti || hasSingle;
    })
    .sort((a, b) => {
      if (a.attendanceDate !== b.attendanceDate) return a.attendanceDate.localeCompare(b.attendanceDate);
      return a.building.localeCompare(b.building);
    });

  for (const sub of workSubs) {
    const cName = contractorMap.get(sub.contractorId)?.name ?? sub.contractorId;
    const presentIds = sub.labourIds.filter((lid) => {
      const m = sub.marks?.[lid];
      return !m || m.verificationStatus === 'Present';
    });
    const skilled = presentIds.filter((lid) => labourMap.get(lid)?.category === 'Skilled').length;
    const semi = presentIds.filter((lid) => labourMap.get(lid)?.category === 'Semi-skilled').length;
    const unskilled = presentIds.filter((lid) => labourMap.get(lid)?.category === 'Unskilled').length;
    const totalWorkers = presentIds.length;
    const totalHours = round2(
      presentIds.reduce((sum, lid) => sum + Math.min(15, sub.marks?.[lid]?.approvedHours ?? 0), 0)
    );

    const items =
      sub.workItems && sub.workItems.length > 0
        ? sub.workItems
        : [
            {
              id: 'single',
              floorLevel: sub.floorLevel,
              gridRef: sub.gridRef,
              workBillingMode: sub.workBillingMode,
              workActivity: sub.workActivity || (sub.materialShift ? 'Material Shifting' : 'General Work'),
              workOutputQty: sub.workOutputQty ?? sub.materialShift?.qty,
              workOutputUnit: sub.workOutputUnit ?? sub.materialShift?.unit,
              workRemarks: sub.workRemarks,
              materialShift: sub.materialShift,
            },
          ];

    const splitRatio = items.length > 0 ? 1 / items.length : 1;

    for (const item of items) {
      const qty = round2(Number(item.workOutputQty ?? item.materialShift?.qty ?? 0));
      const unit = item.workOutputUnit || item.materialShift?.unit || '';
      const workLabel = item.workActivity || 'General Work';
      const detailText = formatWorkSummary({
        workActivity: item.workActivity,
        workOutputQty: qty,
        workOutputUnit: unit,
        building: sub.building,
        floorLevel: item.floorLevel || sub.floorLevel,
        gridRef: item.gridRef || sub.gridRef,
        materialShift: item.materialShift,
      });
      const workersShare = round2(totalWorkers * splitRatio);
      const hoursShare = round2(totalHours * splitRatio);
      const prodPerWorker = qty > 0 && workersShare > 0 ? round2(qty / workersShare) : 0;
      const prodPerHour = qty > 0 && hoursShare > 0 ? round2(qty / hoursShare) : 0;

      productivityRows.push({
        Date: sub.attendanceDate,
        Contractor: cName,
        Building: sub.building,
        Floor: item.floorLevel || sub.floorLevel || '—',
        Grid: item.gridRef || sub.gridRef || '—',
        'Work Activity': workLabel,
        'Work Details': detailText || workLabel,
        Qty: qty,
        Unit: unit || '—',
        Skilled: skilled,
        'Semi-skilled': semi,
        Unskilled: unskilled,
        'Total Workers (Crew)': totalWorkers,
        'Total Hours (Crew)': totalHours,
        'Qty / Worker': prodPerWorker,
        'Qty / Hour': prodPerHour,
        'Billing Basis (HR)': resolveEffectiveBillingMode(
          item.workBillingMode ? { workBillingMode: item.workBillingMode } : sub,
          null
        ),
        'HR Status': sub.status,
      });

      const rKey = `${sub.contractorId}__${sub.building}__${workLabel.toLowerCase()}__${unit.toLowerCase()}`;
      const prev = rollupMap.get(rKey) ?? {
        contractorName: cName,
        building: sub.building,
        workActivity: workLabel,
        unit: unit || '—',
        qty: 0,
        skilled: 0,
        semi: 0,
        unskilled: 0,
        totalWorkers: 0,
        totalHours: 0,
        entries: 0,
      };
      prev.qty = round2(prev.qty + qty);
      prev.skilled += skilled;
      prev.semi += semi;
      prev.unskilled += unskilled;
      prev.totalWorkers = round2(prev.totalWorkers + workersShare);
      prev.totalHours = round2(prev.totalHours + hoursShare);
      prev.entries += 1;
      rollupMap.set(rKey, prev);
    }
  }

  const wsProd = XLSX.utils.json_to_sheet(
    productivityRows.length
      ? productivityRows
      : [{ Message: `No Check-Out work & qty entries found for ${range.label}` }]
  );
  XLSX.utils.book_append_sheet(
    wb,
    wsProd,
    sanitizeSheetName('Productivity - Work & Qty', usedSheetNames)
  );

  // Productivity Rollup Summary by Contractor + Building + Work Activity
  const rollupRows = Array.from(rollupMap.values()).map((r) => ({
    Period: range.label,
    Contractor: r.contractorName,
    Building: r.building,
    'Work Activity': r.workActivity,
    Unit: r.unit,
    'Total Qty': r.qty,
    Entries: r.entries,
    'Mandays (Allocated)': r.totalWorkers,
    'Hours (Allocated)': r.totalHours,
    'Avg Qty / Worker': r.totalWorkers > 0 && r.qty > 0 ? round2(r.qty / r.totalWorkers) : 0,
    'Avg Qty / Hour': r.totalHours > 0 && r.qty > 0 ? round2(r.qty / r.totalHours) : 0,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      rollupRows.length ? rollupRows : [{ Message: `No productivity summary for ${range.label}` }]
    ),
    sanitizeSheetName('Productivity Summary', usedSheetNames)
  );

  return wb;
}

export function exportContractorBuildingHalfMonthExcel(
  state: AttendanceWorkspaceState,
  options: ContractorHalfMonthExportOptions
): void {
  const range = getHalfMonthDateRange(options.yearMonth, options.period);
  const wb = buildContractorBuildingHalfMonthWorkbook(state, options);
  const cSlug = options.contractorId ? `_${options.contractorId}` : '_AllContractors';
  const bSlug = options.building ? `_${options.building}` : '';
  const pSlug = options.period === '1-15' ? '01_15' : `16_${range.daysInMonth}`;
  XLSX.writeFile(wb, `EKK_Contractor_Building_${range.yearMonth}_${pSlug}${cSlug}${bSlug}.xlsx`);
}
