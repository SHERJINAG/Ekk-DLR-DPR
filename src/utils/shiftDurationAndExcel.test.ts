import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  MAX_SHIFT_HOURS,
  checkMaxShiftDuration,
  computeShiftSpanHours,
} from './shiftPhotoTime';
import {
  buildEmployeeAttendanceWorkbook,
  buildLabourDlrWorkbook,
  computeWorkingIntervalHours,
} from './attendance';
import { INITIAL_ATTENDANCE_STATE } from '../data/cleanConfig';
import type { AttendanceWorkspaceState, DlrSubmission } from '../types/attendance';

test('checkMaxShiftDuration enforces exact 15-hour maximum including overnight shifts', () => {
  assert.equal(MAX_SHIFT_HOURS, 15);
  assert.equal(computeShiftSpanHours('08:00', '23:00'), 15);
  assert.equal(checkMaxShiftDuration('08:00', '23:00').valid, true);
  assert.equal(checkMaxShiftDuration('08:00', '23:01').valid, false);
  // Overnight night shift
  assert.equal(computeShiftSpanHours('20:00', '10:00'), 14);
  assert.equal(checkMaxShiftDuration('20:00', '10:00').valid, true);
  assert.equal(computeShiftSpanHours('20:00', '11:00'), 15);
  assert.equal(checkMaxShiftDuration('20:00', '11:00').valid, true);
  assert.equal(computeShiftSpanHours('20:00', '12:00'), 16);
  assert.equal(checkMaxShiftDuration('20:00', '12:00').valid, false);
});

test('computeWorkingIntervalHours caps net shift hours at 15', () => {
  assert.equal(computeWorkingIntervalHours('06:00', '23:30', [], 0), 15);
});

test('Employee & Labour Excel exports include accurate In/Out Time and Engineer Out-Time Works across ALL sheets', () => {
  const checkOutDlr: DlrSubmission = {
    id: 'dlr_co_1',
    attendanceDate: '2026-12-24',
    session: 'Evening',
    attendancePhase: 'Check-Out',
    contractorId: 'cnt_1',
    building: 'A01',
    shiftId: 'shift_day_gen',
    labourIds: ['lb_1'],
    marks: {
      lb_1: {
        labourId: 'lb_1',
        verificationStatus: 'Present',
        remarks: '',
        inTime: '08:00',
        outTime: '17:30',
        approvedHours: 8.5,
      },
    },
    hasGroupPhoto: true,
    submittedBy: 'Eng Arun',
    submittedByRole: 'Site Engineer',
    submittedAt: '2026-12-24T17:30:00Z',
    isLate: false,
    status: 'Verified',
    verifiedBy: 'Eng Arun',
    verifiedAt: '2026-12-24T17:35:00Z',
    engineerRemarks: '',
    hrApprovedBy: '',
    hrApprovedAt: '',
    hrRemarks: '',
    correctionReason: '',
    workItems: [
      {
        id: 'w1',
        floorLevel: 'Level 2',
        gridRef: '1-4/A-C',
        workBillingMode: 'RATE',
        workActivity: 'Concreting',
        workOutputQty: 28,
        workOutputUnit: 'cum',
      },
    ],
  };

  const state: AttendanceWorkspaceState = {
    ...INITIAL_ATTENDANCE_STATE,
    contractors: [
      {
        id: 'cnt_1',
        contractorCode: 'C-01',
        name: 'Alpha Builders',
        contactPerson: 'Raj',
        phone: '9999999999',
        contractRef: 'WO-101',
        active: true,
        portalEnabled: true,
      },
    ],
    labourers: [
      {
        id: 'lb_1',
        labourCode: 'L-101',
        name: 'Ramesh',
        contractorId: 'cnt_1',
        category: 'Skilled',
        designation: 'Mason',
        joiningDate: '2026-01-01',
        hasReferencePhoto: true,
        active: true,
      },
    ],
    employees: [
      {
        id: 'emp_1',
        employeeCode: 'E-01',
        name: 'Eng Arun',
        department: 'Site Engineering',
        designation: 'Site Engineer',
        project: 'Foxconn',
        shiftId: 'shift_day_gen',
        mobile: '9876543210',
        hasRegisteredPhoto: true,
        active: true,
      },
    ],
    employeeEvents: [
      {
        id: 'eev_1',
        employeeId: 'emp_1',
        employeeCode: 'E-01',
        employeeName: 'Eng Arun',
        shiftId: 'shift_day_gen',
        shiftDate: '2026-12-24',
        checkInTime: '2026-12-24T08:00:00',
        checkOutTime: '2026-12-24T17:30:00',
        checkInLat: 12.96,
        checkInLng: 79.94,
        checkInAccuracyMeters: 10,
        checkOutLat: 12.96,
        checkOutLng: 79.94,
        checkOutAccuracyMeters: 10,
        distanceMeters: 20,
        geofenceStatus: 'Inside',
        spoofingFlag: false,
        exceptionFlag: true,
        exceptionReason: 'Test review',
        hasLivePhoto: true,
        status: 'Pending HR',
        workingHours: 9.5,
        hrRemarks: '',
        approvedBy: '',
        createdAt: '2026-12-24T08:00:00',
      },
    ],
    dlrSubmissions: [checkOutDlr],
    earlyExits: [],
  };

  // Check ALL 10 Labour sheets have 'Work' column
  const labourWb = buildLabourDlrWorkbook(state, '2026-12-24', { includeRates: true });
  assert.equal(labourWb.SheetNames.length, 10);
  for (const sheet of labourWb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(labourWb.Sheets[sheet]);
    if (rows.length > 0 && !('Message' in rows[0])) {
      assert.ok('Work' in rows[0], `Labour sheet "${sheet}" missing Work column`);
    }
  }

  // Check ALL 4 Employee sheets have 'Engineer Out-Time Works' column and accurate In/Out Time
  const empWb = buildEmployeeAttendanceWorkbook(state, '2026-12-24', { canViewPrivate: true });
  assert.equal(empWb.SheetNames.length, 4);
  for (const sheet of empWb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(empWb.Sheets[sheet]);
    if (rows.length > 0 && !('Message' in rows[0])) {
      assert.ok('Engineer Out-Time Works' in rows[0], `Employee sheet "${sheet}" missing Engineer Out-Time Works column`);
    }
  }

  const empLog = XLSX.utils.sheet_to_json<Record<string, unknown>>(empWb.Sheets['01 - Employee Attendance Log']);
  assert.equal(empLog[0]['In Time'], '2026-12-24 08:00');
  assert.equal(empLog[0]['Out Time'], '2026-12-24 17:30');
  assert.equal(empLog[0]['Working Hours'], 9.5);
  assert.equal(empLog[0]['Duration Check (Max 15h)'], 'OK');
  assert.ok(String(empLog[0]['Engineer Out-Time Works']).includes('Concreting'));
});
