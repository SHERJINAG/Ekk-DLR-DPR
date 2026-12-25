import type { AllowedBuilding } from '../constants/buildings';
import type {
  AttendanceSessionType,
  DlrSubmission,
  EarlyExitEvent,
  SubmissionStatus,
} from '../types/attendance';

export type DlrSessionFilter = 'ALL' | AttendanceSessionType;
export type DlrBuildingFilter = 'ALL' | AllowedBuilding;
export type DlrStatusFilter = 'ALL' | SubmissionStatus;

export interface DlrFilterCriteria {
  session: DlrSessionFilter;
  building: DlrBuildingFilter;
  contractorId: string; // 'ALL' or contractor id
  status: DlrStatusFilter;
  searchQuery: string;
}

export const DEFAULT_DLR_FILTERS: DlrFilterCriteria = {
  session: 'ALL',
  building: 'ALL',
  contractorId: 'ALL',
  status: 'ALL',
  searchQuery: '',
};

export interface QuickJumpDay {
  iso: string;
  shortDay: string; // e.g. 'Mon'
  dayNum: string; // e.g. '19'
  shortMonth: string; // e.g. 'Dec'
  label: string; // e.g. 'Today', 'Yesterday', or 'Mon 14'
  submissionCount: number;
  pendingCount: number;
  isToday: boolean;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function parseIsoDateUtc(iso: string): Date {
  if (ISO_DATE_RE.test(iso)) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  }
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function formatIsoDateUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftIsoDate(iso: string, deltaDays: number): string {
  const dt = parseIsoDateUtc(iso);
  dt.setUTCDate(dt.getUTCDate() + Math.trunc(deltaDays));
  return formatIsoDateUtc(dt);
}

/**
 * Builds a 7-day rolling quick-jump window ending on `anchorDate` (defaulting to today)
 * with exact submission & pending verification counts per date.
 */
export function buildQuickJumpDays(
  anchorDate: string,
  todayIso: string,
  submissions: DlrSubmission[],
  windowDays = 7
): QuickJumpDay[] {
  const counts = new Map<string, { total: number; pending: number }>();
  for (const s of submissions) {
    const prev = counts.get(s.attendanceDate) ?? { total: 0, pending: 0 };
    prev.total += 1;
    if (s.status === 'Submitted' || s.status === 'Returned') {
      prev.pending += 1;
    }
    counts.set(s.attendanceDate, prev);
  }

  const yesterdayIso = shiftIsoDate(todayIso, -1);
  const days: QuickJumpDay[] = [];
  for (let offset = -(windowDays - 1); offset <= 0; offset++) {
    const iso = shiftIsoDate(anchorDate, offset);
    const dt = parseIsoDateUtc(iso);
    const shortDay = DAY_NAMES[dt.getUTCDay()];
    const dayNum = String(dt.getUTCDate());
    const shortMonth = MONTH_NAMES[dt.getUTCMonth()];
    const stat = counts.get(iso) ?? { total: 0, pending: 0 };
    const isToday = iso === todayIso;
    const label = isToday ? 'Today' : iso === yesterdayIso ? 'Yesterday' : `${shortDay} ${dayNum}`;
    days.push({
      iso,
      shortDay,
      dayNum,
      shortMonth,
      label,
      submissionCount: stat.total,
      pendingCount: stat.pending,
      isToday,
    });
  }
  return days;
}

/**
 * Computes active non-default filter count for the toolbar badge.
 */
export function countActiveDlrFilters(filters: DlrFilterCriteria): number {
  let count = 0;
  if (filters.session !== 'ALL') count++;
  if (filters.building !== 'ALL') count++;
  if (filters.contractorId !== 'ALL') count++;
  if (filters.status !== 'ALL') count++;
  if (filters.searchQuery.trim().length > 0) count++;
  return count;
}

/**
 * Applies session, building, contractor, status, and keyword search filters
 * to a list of already role-scoped DLR submissions.
 */
export function filterDlrSubmissions(
  submissions: DlrSubmission[],
  filters: DlrFilterCriteria,
  contractorNameById: Map<string, string>,
  labourLabelById?: Map<string, string>
): DlrSubmission[] {
  const q = filters.searchQuery.trim().toLowerCase();
  return submissions.filter((sub) => {
    if (filters.session !== 'ALL' && sub.session !== filters.session) return false;
    if (filters.building !== 'ALL' && sub.building !== filters.building) return false;
    if (filters.contractorId !== 'ALL' && sub.contractorId !== filters.contractorId) return false;
    if (filters.status !== 'ALL' && sub.status !== filters.status) return false;
    if (q) {
      const cName = (contractorNameById.get(sub.contractorId) ?? sub.contractorId).toLowerCase();
      const hayParts = [
        sub.building.toLowerCase(),
        sub.session.toLowerCase(),
        sub.status.toLowerCase(),
        cName,
        (sub.submittedBy ?? '').toLowerCase(),
        (sub.engineerRemarks ?? '').toLowerCase(),
        (sub.hrRemarks ?? '').toLowerCase(),
      ];
      if (labourLabelById) {
        for (const lid of sub.labourIds) {
          const label = labourLabelById.get(lid);
          if (label) hayParts.push(label.toLowerCase());
        }
      }
      if (!hayParts.some((p) => p.includes(q))) return false;
    }
    return true;
  });
}

/**
 * Applies building, contractor, and keyword search filters to early exit events.
 */
export function filterEarlyExits(
  exits: EarlyExitEvent[],
  filters: DlrFilterCriteria,
  contractorNameById: Map<string, string>,
  labourLabelById?: Map<string, string>
): EarlyExitEvent[] {
  const q = filters.searchQuery.trim().toLowerCase();
  return exits.filter((ex) => {
    if (filters.building !== 'ALL' && ex.building !== filters.building) return false;
    if (filters.contractorId !== 'ALL' && ex.contractorId !== filters.contractorId) return false;
    if (q) {
      const cName = (contractorNameById.get(ex.contractorId) ?? ex.contractorId).toLowerCase();
      const lName = (labourLabelById?.get(ex.labourId) ?? ex.labourId).toLowerCase();
      const match =
        ex.building.toLowerCase().includes(q) ||
        cName.includes(q) ||
        lName.includes(q) ||
        ex.reason.toLowerCase().includes(q) ||
        ex.approvalStatus.toLowerCase().includes(q) ||
        ex.remarks.toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  });
}

/**
 * Collects unique prior dates with submissions (sorted newest first) for instant jump pills.
 */
export function getRecentSubmissionDates(
  submissions: DlrSubmission[],
  maxCount = 5
): Array<{ date: string; count: number }> {
  const map = new Map<string, number>();
  for (const s of submissions) {
    map.set(s.attendanceDate, (map.get(s.attendanceDate) ?? 0) + 1);
  }
  return Array.from(map.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, maxCount)
    .map(([date, count]) => ({ date, count }));
}
