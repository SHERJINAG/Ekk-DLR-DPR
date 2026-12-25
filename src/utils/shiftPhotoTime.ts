import type {
  AttendanceSessionType,
  DlrSubmission,
  ShiftDefinition,
} from '../types/attendance';

export const PHOTO_TIME_TOLERANCE_MINUTES = 30;

export type ShiftKind = 'day' | 'night';

export interface ShiftPhotoSchedule {
  shiftKind: ShiftKind;
  checkInSession: AttendanceSessionType;
  checkOutSession: AttendanceSessionType;
  checkInLabel: string;
  checkOutLabel: string;
}

export interface PhotoTimeCheckResult {
  applicable: boolean;
  valid: boolean;
  enteredHhMm: string;
  photoHhMm: string | null;
  diffMinutes: number | null;
  signedDiffMinutes: number | null;
  message: string;
}

export function isNightShiftDefinition(
  shift?: Pick<ShiftDefinition, 'crossesMidnight' | 'name'> | null
): boolean {
  if (!shift) return false;
  return Boolean(shift.crossesMidnight || /\bnight\b/i.test(shift.name || ''));
}

/**
 * Day Shift:   Check-In = Morning photo, Check-Out = Evening photo.
 * Night Shift: Check-In = Evening photo, Check-Out = Morning photo (next day).
 */
export function getShiftPhotoSchedule(
  shift?: Pick<ShiftDefinition, 'crossesMidnight' | 'name'> | null
): ShiftPhotoSchedule {
  if (isNightShiftDefinition(shift)) {
    return {
      shiftKind: 'night',
      checkInSession: 'Evening',
      checkOutSession: 'Morning',
      checkInLabel: 'Evening Check-In (Night Shift)',
      checkOutLabel: 'Morning Check-Out (Night Shift)',
    };
  }
  return {
    shiftKind: 'day',
    checkInSession: 'Morning',
    checkOutSession: 'Evening',
    checkInLabel: 'Morning Check-In (Day Shift)',
    checkOutLabel: 'Evening Check-Out (Day Shift)',
  };
}

export function resolveDlrPhotoPhase(
  sub: Pick<DlrSubmission, 'session' | 'shiftId' | 'attendancePhase'>,
  shifts: Array<Pick<ShiftDefinition, 'id' | 'crossesMidnight' | 'name'>>
): 'Check-In' | 'Check-Out' {
  if (sub.attendancePhase === 'Check-In' || sub.attendancePhase === 'Check-Out') {
    return sub.attendancePhase;
  }
  const shift = shifts.find((s) => s.id === sub.shiftId);
  const schedule = getShiftPhotoSchedule(shift);
  return sub.session === schedule.checkInSession ? 'Check-In' : 'Check-Out';
}

export function parseHhMmStrict(hhmm: string | undefined | null): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function formatMinutesToHhMm(totalMinutes: number): string {
  const norm = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function getCurrentLocalHhMm(date = new Date()): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function extractLocalHhMmFromIso(iso: string | undefined | null): string | null {
  if (!iso) return null;
  const trimmed = iso.trim();
  if (/^\d{1,2}:\d{2}$/.test(trimmed)) {
    const mins = parseHhMmStrict(trimmed);
    return mins === null ? null : formatMinutesToHhMm(mins);
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return getCurrentLocalHhMm(d);
}

/**
 * Returns the device-local HH:MM timestamp associated with a DLR photo.
 * Prefers explicit photoCapturedHhMm so UTC servers vs IST/local devices never drift.
 */
export function getSubmissionPhotoHhMm(
  sub?: Pick<DlrSubmission, 'photoCapturedHhMm' | 'geofenceCheckedAt' | 'submittedAt'> | null
): string | null {
  if (!sub) return null;
  if (sub.photoCapturedHhMm) {
    const parsed = parseHhMmStrict(sub.photoCapturedHhMm);
    if (parsed !== null) return formatMinutesToHhMm(parsed);
  }
  return extractLocalHhMmFromIso(sub.geofenceCheckedAt || sub.submittedAt);
}

/**
 * Shortest distance between two times-of-day on a 24-hour clock.
 * Handles night-shift midnight wraparound (e.g. 23:50 vs 00:10 = +20m).
 */
export function signedCircularMinuteDiff(enteredMin: number, photoMin: number): number {
  let diff = ((enteredMin - photoMin) % 1440 + 1440) % 1440;
  if (diff > 720) diff -= 1440;
  return diff;
}

export function checkTimeAgainstPhoto(
  enteredHhMm: string | undefined | null,
  photoHhMm: string | undefined | null,
  label: 'In-Time' | 'Out-Time',
  toleranceMinutes = PHOTO_TIME_TOLERANCE_MINUTES
): PhotoTimeCheckResult {
  const safeEntered = (enteredHhMm || '').trim();
  if (!photoHhMm) {
    return {
      applicable: false,
      valid: true,
      enteredHhMm: safeEntered,
      photoHhMm: null,
      diffMinutes: null,
      signedDiffMinutes: null,
      message: `${label}: no photo timestamp to compare.`,
    };
  }
  const photoMin = parseHhMmStrict(photoHhMm);
  if (photoMin === null) {
    return {
      applicable: false,
      valid: true,
      enteredHhMm: safeEntered,
      photoHhMm: null,
      diffMinutes: null,
      signedDiffMinutes: null,
      message: `${label}: invalid photo timestamp.`,
    };
  }
  const enteredMin = parseHhMmStrict(safeEntered);
  if (enteredMin === null) {
    return {
      applicable: true,
      valid: false,
      enteredHhMm: safeEntered,
      photoHhMm: formatMinutesToHhMm(photoMin),
      diffMinutes: null,
      signedDiffMinutes: null,
      message: `${label} is required and must be within ±${toleranceMinutes} min of photo time (${formatMinutesToHhMm(photoMin)}).`,
    };
  }
  const signed = signedCircularMinuteDiff(enteredMin, photoMin);
  const absDiff = Math.abs(signed);
  const formattedPhoto = formatMinutesToHhMm(photoMin);
  const signPrefix = signed > 0 ? '+' : '';

  if (absDiff > toleranceMinutes) {
    return {
      applicable: true,
      valid: false,
      enteredHhMm: formatMinutesToHhMm(enteredMin),
      photoHhMm: formattedPhoto,
      diffMinutes: absDiff,
      signedDiffMinutes: signed,
      message: `${label} (${formatMinutesToHhMm(enteredMin)}) is ${signPrefix}${signed}m from photo time (${formattedPhoto}). Maximum allowed mismatch is ±${toleranceMinutes} min.`,
    };
  }
  return {
    applicable: true,
    valid: true,
    enteredHhMm: formatMinutesToHhMm(enteredMin),
    photoHhMm: formattedPhoto,
    diffMinutes: absDiff,
    signedDiffMinutes: signed,
    message: absDiff === 0 ? 'Exact photo match' : `${signPrefix}${signed}m vs photo`,
  };
}

export function getPreviousCalendarDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Finds the paired Check-In DLR for a given Check-Out DLR (or contractor/building/shift).
 * Day shift: Morning on same date.
 * Night shift: Evening on previous date (or same date fallback).
 */
export function findPairedCheckInSubmission(
  submissions: DlrSubmission[],
  target: Pick<DlrSubmission, 'id' | 'attendanceDate' | 'contractorId' | 'building' | 'shiftId' | 'session'>,
  shifts: Array<Pick<ShiftDefinition, 'id' | 'crossesMidnight' | 'name'>>
): DlrSubmission | null {
  const shift = shifts.find((s) => s.id === target.shiftId);
  const schedule = getShiftPhotoSchedule(shift);
  if (target.session === schedule.checkInSession) return null;

  const isNight = schedule.shiftKind === 'night';
  const prevDate = getPreviousCalendarDate(target.attendanceDate);

  const candidates = submissions
    .filter((s) => {
      if (s.id === target.id || s.status === 'Rejected') return false;
      if (s.contractorId !== target.contractorId || s.building !== target.building) return false;
      if (s.session !== schedule.checkInSession) return false;
      if (isNight) {
        return s.attendanceDate === prevDate || s.attendanceDate === target.attendanceDate;
      }
      return s.attendanceDate === target.attendanceDate;
    })
    .sort((a, b) => {
      if (isNight) {
        // Prefer prior evening check-in first for next-morning checkout
        const aPrev = a.attendanceDate === prevDate ? 1 : 0;
        const bPrev = b.attendanceDate === prevDate ? 1 : 0;
        if (aPrev !== bPrev) return bPrev - aPrev;
      }
      const aSameShift = a.shiftId === target.shiftId ? 1 : 0;
      const bSameShift = b.shiftId === target.shiftId ? 1 : 0;
      if (aSameShift !== bSameShift) return bSameShift - aSameShift;
      return b.submittedAt.localeCompare(a.submittedAt);
    });

  return candidates[0] ?? null;
}

/**
 * Finds the paired Check-Out DLR for a given Check-In DLR.
 */
export function findPairedCheckOutSubmission(
  submissions: DlrSubmission[],
  target: Pick<DlrSubmission, 'id' | 'attendanceDate' | 'contractorId' | 'building' | 'shiftId' | 'session'>,
  shifts: Array<Pick<ShiftDefinition, 'id' | 'crossesMidnight' | 'name'>>
): DlrSubmission | null {
  const shift = shifts.find((s) => s.id === target.shiftId);
  const schedule = getShiftPhotoSchedule(shift);
  if (target.session === schedule.checkOutSession) return null;

  const isNight = schedule.shiftKind === 'night';
  const d = new Date(
    Date.UTC(
      Number(target.attendanceDate.slice(0, 4)),
      Number(target.attendanceDate.slice(5, 7)) - 1,
      Number(target.attendanceDate.slice(8, 10))
    )
  );
  d.setUTCDate(d.getUTCDate() + 1);
  const nextDate = d.toISOString().slice(0, 10);

  const candidates = submissions
    .filter((s) => {
      if (s.id === target.id || s.status === 'Rejected') return false;
      if (s.contractorId !== target.contractorId || s.building !== target.building) return false;
      if (s.session !== schedule.checkOutSession) return false;
      if (isNight) {
        return s.attendanceDate === nextDate || s.attendanceDate === target.attendanceDate;
      }
      return s.attendanceDate === target.attendanceDate;
    })
    .sort((a, b) => {
      const aSameShift = a.shiftId === target.shiftId ? 1 : 0;
      const bSameShift = b.shiftId === target.shiftId ? 1 : 0;
      if (aSameShift !== bSameShift) return bSameShift - aSameShift;
      return b.submittedAt.localeCompare(a.submittedAt);
    });

  return candidates[0] ?? null;
}

export const MAX_SHIFT_HOURS = 15;
export const MAX_SHIFT_MINUTES = MAX_SHIFT_HOURS * 60;

export interface ShiftDurationCheckResult {
  valid: boolean;
  spanHours: number | null;
  spanMinutes: number | null;
  message: string;
}

/**
 * Computes elapsed hours between In-Time and Out-Time (HH:MM), handling overnight wraparound.
 */
export function computeShiftSpanHours(
  inHhMm: string | undefined | null,
  outHhMm: string | undefined | null
): number | null {
  const startMin = parseHhMmStrict(inHhMm);
  let endMin = parseHhMmStrict(outHhMm);
  if (startMin === null || endMin === null) return null;
  if (endMin < startMin) endMin += 1440;
  return Math.round(((endMin - startMin) / 60) * 100) / 100;
}

/**
 * Strictly enforces that In-Time to Out-Time span does not exceed 15 hours.
 */
export function checkMaxShiftDuration(
  inHhMm: string | undefined | null,
  outHhMm: string | undefined | null,
  maxHours = MAX_SHIFT_HOURS
): ShiftDurationCheckResult {
  const startMin = parseHhMmStrict(inHhMm);
  let endMin = parseHhMmStrict(outHhMm);
  if (startMin === null || endMin === null) {
    return { valid: true, spanHours: null, spanMinutes: null, message: '' };
  }
  if (endMin < startMin) endMin += 1440;
  const spanMinutes = endMin - startMin;
  const spanHours = Math.round((spanMinutes / 60) * 100) / 100;

  if (spanMinutes > maxHours * 60) {
    return {
      valid: false,
      spanHours,
      spanMinutes,
      message: `In-Time to Out-Time cannot exceed ${maxHours} hours (currently ${spanHours}h). Please correct the time.`,
    };
  }
  return {
    valid: true,
    spanHours,
    spanMinutes,
    message: `${spanHours}h shift (within ${maxHours}h max)`,
  };
}

/**
 * Formats an ISO timestamp or HH:MM string into accurate local "YYYY-MM-DD HH:MM".
 */
export function formatLocalDateTimeFromIso(
  raw: string | undefined | null,
  fallbackDate?: string
): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  if (/^\d{1,2}:\d{2}$/.test(trimmed)) {
    const mins = parseHhMmStrict(trimmed);
    const hhmm = mins === null ? trimmed : formatMinutesToHhMm(mins);
    return fallbackDate ? `${fallbackDate} ${hhmm}` : hhmm;
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed.replace('T', ' ').slice(0, 16);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

