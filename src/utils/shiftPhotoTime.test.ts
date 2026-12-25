import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkTimeAgainstPhoto,
  findPairedCheckInSubmission,
  getShiftPhotoSchedule,
  resolveDlrPhotoPhase,
  signedCircularMinuteDiff,
} from './shiftPhotoTime.ts';
import type { DlrSubmission, ShiftDefinition } from '../types/attendance.ts';

const DAY_SHIFT: ShiftDefinition = {
  id: 'shift_day_gen',
  name: 'General Day Shift',
  startTime: '08:00',
  endTime: '17:00',
  crossesMidnight: false,
  maxHours: 9,
  graceMinutes: 15,
  breakMinutes: 60,
  isRestDayRule: false,
};

const NIGHT_SHIFT: ShiftDefinition = {
  id: 'shift_night_12',
  name: 'Night Shift (Crosses Midnight)',
  startTime: '19:30',
  endTime: '07:30',
  crossesMidnight: true,
  maxHours: 12,
  graceMinutes: 15,
  breakMinutes: 0,
  isRestDayRule: false,
};

function makeDlr(partial: Partial<DlrSubmission> & Pick<DlrSubmission, 'id' | 'attendanceDate' | 'session' | 'shiftId'>): DlrSubmission {
  return {
    contractorId: 'cnt_1',
    building: 'A01',
    labourIds: ['lb_1'],
    marks: {},
    hasGroupPhoto: true,
    submittedBy: 'Eng',
    submittedByRole: 'Site Engineer',
    submittedAt: `${partial.attendanceDate}T08:00:00`,
    isLate: false,
    status: 'Submitted',
    verifiedBy: '',
    verifiedAt: '',
    engineerRemarks: '',
    hrApprovedBy: '',
    hrApprovedAt: '',
    hrRemarks: '',
    correctionReason: '',
    ...partial,
  };
}

test('getShiftPhotoSchedule maps Day Shift to Morning In / Evening Out and Night Shift to Evening In / Morning Out', () => {
  const day = getShiftPhotoSchedule(DAY_SHIFT);
  assert.equal(day.shiftKind, 'day');
  assert.equal(day.checkInSession, 'Morning');
  assert.equal(day.checkOutSession, 'Evening');

  const night = getShiftPhotoSchedule(NIGHT_SHIFT);
  assert.equal(night.shiftKind, 'night');
  assert.equal(night.checkInSession, 'Evening');
  assert.equal(night.checkOutSession, 'Morning');
});

test('checkTimeAgainstPhoto enforces exact ±30 minute boundary and midnight wraparound', () => {
  // Exactly +30m and -30m are valid
  assert.equal(checkTimeAgainstPhoto('08:40', '08:10', 'In-Time').valid, true);
  assert.equal(checkTimeAgainstPhoto('07:40', '08:10', 'In-Time').valid, true);

  // +31m and -31m are rejected
  const late = checkTimeAgainstPhoto('08:41', '08:10', 'In-Time');
  assert.equal(late.valid, false);
  assert.equal(late.diffMinutes, 31);

  const early = checkTimeAgainstPhoto('16:29', '17:00', 'Out-Time');
  assert.equal(early.valid, false);
  assert.equal(early.diffMinutes, 31);

  // Night shift midnight wraparound
  assert.equal(signedCircularMinuteDiff(10, 23 * 60 + 50), 20);
  assert.equal(checkTimeAgainstPhoto('00:10', '23:50', 'Out-Time').valid, true);
  assert.equal(checkTimeAgainstPhoto('00:25', '23:50', 'Out-Time').valid, false);
});

test('findPairedCheckInSubmission links next-morning night checkout to prior evening checkin', () => {
  const nightIn = makeDlr({
    id: 'dlr_n_in',
    attendanceDate: '2026-12-23',
    session: 'Evening',
    shiftId: 'shift_night_12',
    photoCapturedHhMm: '19:35',
  });
  const nightOut = makeDlr({
    id: 'dlr_n_out',
    attendanceDate: '2026-12-24',
    session: 'Morning',
    shiftId: 'shift_night_12',
    photoCapturedHhMm: '07:25',
  });
  const paired = findPairedCheckInSubmission([nightIn, nightOut], nightOut, [DAY_SHIFT, NIGHT_SHIFT]);
  assert.equal(paired?.id, 'dlr_n_in');
  assert.equal(resolveDlrPhotoPhase(nightIn, [DAY_SHIFT, NIGHT_SHIFT]), 'Check-In');
  assert.equal(resolveDlrPhotoPhase(nightOut, [DAY_SHIFT, NIGHT_SHIFT]), 'Check-Out');
});
