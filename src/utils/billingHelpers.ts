import type { AllowedBuilding } from '../constants/buildings';
import type {
  AttendanceWorkspaceState,
  DlrSubmission,
  UserSessionProfile,
} from '../types/attendance';
import { WORK_CATEGORIES, type RabBill, type RabLineItem, type WorkCategory } from '../types/rab';
import { round2 } from './attendance';
import { getNextRabBillNumber } from './rab';

export interface ApprovedDlrBillingGroup {
  contractorId: string;
  contractorName: string;
  building: AllowedBuilding;
  periodFrom: string;
  periodTo: string;
  dlrIds: string[];
  dlrCount: number;
  totalMandays: number;
  totalHours: number;
  estimatedAmount: number;
}

function getEffectiveNmrHourlyRate(
  state: AttendanceWorkspaceState,
  contractorId: string,
  designation: string,
  dateIso: string
): number {
  const matches = state.nmrRates
    .filter((r) => {
      if (r.effectiveFrom > dateIso) return false;
      const desMatch = r.designation.toLowerCase() === designation.toLowerCase();
      const conMatch = !r.contractorId || r.contractorId === contractorId;
      return desMatch && conMatch;
    })
    .sort((a, b) => {
      // Contractor-specific rate beats generic rate, then newest effectiveFrom
      const aSpec = a.contractorId === contractorId ? 1 : 0;
      const bSpec = b.contractorId === contractorId ? 1 : 0;
      if (aSpec !== bSpec) return bSpec - aSpec;
      return b.effectiveFrom.localeCompare(a.effectiveFrom);
    });
  return matches[0]?.hourlyRate ?? 0;
}

function inferWorkCategory(text: string): WorkCategory {
  const lower = text.toLowerCase();
  for (const cat of WORK_CATEGORIES) {
    if (cat.keywords.some((kw) => lower.includes(kw))) {
      return cat.id;
    }
  }
  return 'MEP / Finishing';
}

export function getBilledDlrIds(bills: RabBill[]): Set<string> {
  const ids = new Set<string>();
  for (const bill of bills) {
    for (const item of bill.lineItems) {
      for (const id of item.linkedDlrIds ?? []) {
        if (id) ids.add(id);
      }
    }
  }
  return ids;
}

/**
 * Finds all HR-approved DLR submissions not yet linked to any Subcontractor Bill,
 * grouped by contractor and building for one-click bill generation.
 */
export function findUnbilledApprovedDlrGroups(
  state: AttendanceWorkspaceState,
  existingBills: RabBill[]
): ApprovedDlrBillingGroup[] {
  const billedIds = getBilledDlrIds(existingBills);
  const contractorNames = new Map(state.contractors.map((c) => [c.id, c.name]));
  const labourMap = new Map(state.labourers.map((l) => [l.id, l]));

  const buckets = new Map<
    string,
    {
      contractorId: string;
      contractorName: string;
      building: AllowedBuilding;
      dlrs: DlrSubmission[];
    }
  >();

  for (const dlr of state.dlrSubmissions) {
    if (dlr.status !== 'HR Approved') continue;
    if (billedIds.has(dlr.id)) continue;
    const key = `${dlr.contractorId}::${dlr.building}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.dlrs.push(dlr);
    } else {
      buckets.set(key, {
        contractorId: dlr.contractorId,
        contractorName: contractorNames.get(dlr.contractorId) ?? dlr.contractorId,
        building: dlr.building,
        dlrs: [dlr],
      });
    }
  }

  const groups: ApprovedDlrBillingGroup[] = [];
  for (const bucket of buckets.values()) {
    const dates = bucket.dlrs.map((d) => d.attendanceDate).sort();
    let totalMandays = 0;
    let totalHours = 0;
    let estimatedAmount = 0;

    for (const dlr of bucket.dlrs) {
      for (const lid of dlr.labourIds) {
        const mark = dlr.marks?.[lid];
        if (mark && mark.verificationStatus === 'Absent') continue;
        const hrs = mark ? Number(mark.approvedHours || 0) : 8;
        if (hrs <= 0) continue;
        const lab = labourMap.get(lid);
        const hourlyRate = getEffectiveNmrHourlyRate(
          state,
          dlr.contractorId,
          lab?.designation ?? 'Helper',
          dlr.attendanceDate
        );
        totalHours += hrs;
        totalMandays += hrs / 8;
        estimatedAmount += hrs * hourlyRate;
      }
    }

    groups.push({
      contractorId: bucket.contractorId,
      contractorName: bucket.contractorName,
      building: bucket.building,
      periodFrom: dates[0],
      periodTo: dates[dates.length - 1],
      dlrIds: bucket.dlrs.map((d) => d.id),
      dlrCount: bucket.dlrs.length,
      totalMandays: round2(totalMandays),
      totalHours: round2(totalHours),
      estimatedAmount: round2(estimatedAmount),
    });
  }

  return groups.sort((a, b) => b.periodTo.localeCompare(a.periodTo));
}

/**
 * Generates a draft NMR Subcontractor Bill with itemized trade/manday/rate rows
 * straight from unbilled HR-approved DLR submissions.
 */
export function buildBillFromApprovedDlrs(params: {
  group: ApprovedDlrBillingGroup;
  state: AttendanceWorkspaceState;
  existingBills: RabBill[];
  session: UserSessionProfile;
}): RabBill {
  const { group, state, existingBills, session } = params;
  const labourMap = new Map(state.labourers.map((l) => [l.id, l]));
  const dlrSet = new Set(group.dlrIds);
  const matchingDlrs = state.dlrSubmissions.filter((d) => dlrSet.has(d.id));
  const today = new Date().toISOString().slice(0, 10);
  const billId = `rab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  const lineItems: RabLineItem[] = [];
  for (const dlr of matchingDlrs) {
    const tradeBuckets = new Map<
      string,
      { designation: string; workers: number; hours: number; hourlyRate: number }
    >();

    for (const lid of dlr.labourIds) {
      const mark = dlr.marks?.[lid];
      if (mark && mark.verificationStatus === 'Absent') continue;
      const hrs = mark ? Number(mark.approvedHours || 0) : 8;
      if (hrs <= 0) continue;
      const lab = labourMap.get(lid);
      const designation = lab?.designation ?? 'Helper';
      const hourlyRate = getEffectiveNmrHourlyRate(
        state,
        dlr.contractorId,
        designation,
        dlr.attendanceDate
      );
      const key = `${designation}::${hourlyRate}`;
      const cur = tradeBuckets.get(key);
      if (cur) {
        cur.workers += 1;
        cur.hours += hrs;
      } else {
        tradeBuckets.set(key, { designation, workers: 1, hours: hrs, hourlyRate });
      }
    }

    for (const [key, b] of tradeBuckets.entries()) {
      const workSummary = dlr.workSummary || dlr.workActivity || `${b.designation} NMR Labour`;
      lineItems.push({
        id: `rab_dlr_${dlr.id}_${key.replace(/[^a-zA-Z0-9]/g, '_')}`,
        sourceType: 'DLR_NMR',
        workType: inferWorkCategory(workSummary),
        building: group.building,
        description: `${dlr.attendanceDate} · ${dlr.session} · ${b.designation} (${b.workers}w) — ${workSummary.slice(0, 80)}`,
        unit: 'hr',
        previousQty: 0,
        currentQty: round2(b.hours),
        rate: b.hourlyRate,
        linkedDlrHours: round2(b.hours),
        linkedDlrStatus: 'HR Approved',
        linkedDlrIds: [dlr.id],
        linkedGridIds: [],
        notes: `Auto-billed from ${dlr.id} (${dlr.attendanceDate} ${dlr.session})`,
      });
    }
  }

  return {
    id: billId,
    billNumber: getNextRabBillNumber(existingBills),
    billType: 'NMR',
    contractorId: group.contractorId,
    contractorName: group.contractorName,
    building: group.building,
    floorLevel: matchingDlrs[0]?.floorLevel || 'All / General',
    workType: lineItems[0]?.workType ?? 'MEP / Finishing',
    periodFrom: group.periodFrom,
    periodTo: group.periodTo,
    billDate: today,
    status: 'Draft',
    retentionPct: 5,
    gstPct: 18,
    advanceRecovery: 0,
    otherDeductions: 0,
    drawingNotes: '',
    additionalInfo: `Auto-generated from ${group.dlrCount} HR-approved DLR submission(s) (${group.totalMandays} mandays / ${group.totalHours} hrs).`,
    lineItems,
    markedGrids: [],
    measurementSheet: [],
    createdBy: session.displayName,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Finds the most recent prior DLR submission so engineers/foremen can copy
 * yesterday's crew and work setup in a single tap.
 */
export function findLatestCopyableDlr(
  submissions: DlrSubmission[],
  selectedDate: string,
  options?: { contractorId?: string; building?: AllowedBuilding }
): DlrSubmission | null {
  const candidates = submissions
    .filter((d) => {
      if (d.attendanceDate > selectedDate) return false;
      if (options?.contractorId && d.contractorId !== options.contractorId) return false;
      if (options?.building && d.building !== options.building) return false;
      return d.labourIds.length > 0;
    })
    .sort((a, b) => {
      // Strictly prefer earlier dates first ("yesterday"), then latest submission time
      const aPrior = a.attendanceDate < selectedDate ? 1 : 0;
      const bPrior = b.attendanceDate < selectedDate ? 1 : 0;
      if (aPrior !== bPrior) return bPrior - aPrior;
      if (a.attendanceDate !== b.attendanceDate) return b.attendanceDate.localeCompare(a.attendanceDate);
      return b.submittedAt.localeCompare(a.submittedAt);
    });
  return candidates[0] ?? null;
}
