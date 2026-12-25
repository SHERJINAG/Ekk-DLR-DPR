import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import {
  MAX_DLR_GROUP_PHOTOS,
  buildEmployeeAttendanceWorkbook,
  buildLabourDlrWorkbook,
  buildSrsAttendanceWorkbook,
  checkAllocationConflicts,
  computeNmrRows,
  computeShiftWorkingHours,
  computeWorkingIntervalHours,
  evaluateGeofence,
  findDuplicateLabourAllocations,
  findOpenShiftForEmployee,
  findUnassignedLabourers,
  getEffectiveHourlyRate,
  getRolePermissions,
  isSubmissionLate,
  isTabAllowedWithMatrix,
  isValidAadhaarDigits,
  isValidDlrPhotoCount,
  maskAadhaar,
} from './attendance.ts';
import { INITIAL_ATTENDANCE_STATE } from '../data/cleanConfig.ts';
import {
  HR_MANAGED_ROLES,
  type AttendanceWorkspaceState,
  type DlrSubmission,
  type EmployeeAttendanceEvent,
  type GeofenceConfig,
  type LabourMaster,
  type NmrRateEntry,
} from '../types/attendance.ts';

const GEOFENCE: GeofenceConfig = {
  projectName: 'EKK Foxconn Site',
  centerLat: 12.9716,
  centerLng: 79.9612,
  radiusMeters: 450,
  accuracyToleranceMeters: 60,
  morningDeadline: '09:00',
  finalRegistrationDeadline: '10:00',
  eveningDeadline: '18:30',
  policyNotes: 'Test policy',
};

describe('Geofence & anti-fraud checks', () => {
  it('accepts inside location with good accuracy', () => {
    const res = evaluateGeofence(12.972, 79.9615, 18, GEOFENCE, false);
    assert.equal(res.geofenceStatus, 'Inside');
    assert.equal(res.exceptionFlag, false);
  });

  it('flags outside geofence location for HR review', () => {
    const res = evaluateGeofence(12.985, 79.975, 15, GEOFENCE, false);
    assert.equal(res.geofenceStatus, 'Outside');
    assert.equal(res.exceptionFlag, true);
  });

  it('flags poor GPS accuracy without auto-rejecting', () => {
    const res = evaluateGeofence(12.9718, 79.9613, 140, GEOFENCE, false);
    assert.equal(res.geofenceStatus, 'Poor GPS');
    assert.equal(res.exceptionFlag, true);
  });

  it('flags suspected mock-location spoofing', () => {
    const res = evaluateGeofence(12.9716, 79.9612, 5, GEOFENCE, true);
    assert.equal(res.exceptionFlag, true);
    assert.match(res.exceptionReason, /spoofing/i);
  });
});

describe('Night shifts & open-shift matching', () => {
  it('calculates 12-hour night shift crossing midnight', () => {
    const hrs = computeShiftWorkingHours(
      '2026-11-14T19:30:00.000Z',
      '2026-11-15T07:30:00.000Z',
      0
    );
    assert.equal(hrs, 12);
  });

  it('matches existing open night shift for next-morning checkout', () => {
    const events: EmployeeAttendanceEvent[] = [
      {
        id: 'ev1',
        employeeId: 'emp1',
        employeeCode: 'EMP-1001',
        employeeName: 'Arjun',
        shiftId: 'shift_night',
        shiftDate: '2026-11-14',
        checkInTime: '2026-11-14T19:30:00.000Z',
        checkOutTime: '',
        checkInLat: 12.97,
        checkInLng: 79.96,
        checkInAccuracyMeters: 15,
        checkOutLat: 0,
        checkOutLng: 0,
        checkOutAccuracyMeters: 0,
        distanceMeters: 20,
        geofenceStatus: 'Inside',
        spoofingFlag: false,
        exceptionFlag: false,
        exceptionReason: '',
        hasLivePhoto: true,
        status: 'Open Shift',
        workingHours: 0,
        hrRemarks: '',
        approvedBy: '',
        createdAt: '2026-11-14T19:30:00.000Z',
      },
    ];
    const open = findOpenShiftForEmployee(events, 'emp1');
    assert.equal(open?.shiftDate, '2026-11-14');
  });
});

describe('Early exit & working interval calculation', () => {
  it('excludes away-from-site gap when worker exits early and returns', () => {
    const hrs = computeWorkingIntervalHours(
      '08:00',
      '17:00',
      [{ exitTime: '12:00', returnTime: '14:00', approvalStatus: 'Approved' }],
      0
    );
    assert.equal(hrs, 7);
  });

  it('caps hours at early exit when worker does not return', () => {
    const hrs = computeWorkingIntervalHours(
      '08:00',
      '17:00',
      [{ exitTime: '13:30', returnTime: '', approvalStatus: 'Pending' }],
      0
    );
    assert.equal(hrs, 5.5);
  });

  it('ignores rejected early exit records', () => {
    const hrs = computeWorkingIntervalHours(
      '08:00',
      '17:00',
      [{ exitTime: '12:00', returnTime: '14:00', approvalStatus: 'Rejected' }],
      60
    );
    assert.equal(hrs, 8);
  });

  it('merges multiple away intervals and skips full lunch break when leaving <=5h', () => {
    // 08:00-17:00, away 10:00-11:00 (1h) + left at 15:00 (2h) = 6h worked span (break=0 -> 6h)
    const multiHrs = computeWorkingIntervalHours(
      '08:00',
      '17:00',
      [
        { exitTime: '10:00', returnTime: '11:00', approvalStatus: 'Approved' },
        { exitTime: '15:00', returnTime: '', approvalStatus: 'Approved' },
      ],
      0
    );
    assert.equal(multiHrs, 6);

    // 08:00-17:00 with 60m midday break, left permanently at 12:00 (4h worked before lunch) -> 4h, not 3h
    const halfDay = computeWorkingIntervalHours(
      '08:00',
      '17:00',
      [{ exitTime: '12:00', returnTime: '', approvalStatus: 'Approved' }],
      60
    );
    assert.equal(halfDay, 4);
  });
});

describe('Allocation duplicate guard & deadlines', () => {
  const subs: DlrSubmission[] = [
    {
      id: 's1',
      attendanceDate: '2026-12-19',
      session: 'Morning',
      contractorId: 'c1',
      building: 'A01',
      shiftId: 'sh1',
      labourIds: ['l1', 'l2'],
      marks: {},
      hasGroupPhoto: true,
      submittedBy: 'Sub',
      submittedByRole: 'Subcontractor',
      submittedAt: '2026-12-19T08:40:00',
      isLate: false,
      status: 'Submitted',
      verifiedBy: '',
      verifiedAt: '',
      engineerRemarks: '',
      hrApprovedBy: '',
      hrApprovedAt: '',
      hrRemarks: '',
      correctionReason: '',
    },
    {
      id: 's2',
      attendanceDate: '2026-12-19',
      session: 'Morning',
      contractorId: 'c1',
      building: 'A02',
      shiftId: 'sh1',
      labourIds: ['l2', 'l3'],
      marks: {},
      hasGroupPhoto: true,
      submittedBy: 'Sub',
      submittedByRole: 'Subcontractor',
      submittedAt: '2026-12-19T09:15:00',
      isLate: true,
      status: 'Submitted',
      verifiedBy: '',
      verifiedAt: '',
      engineerRemarks: '',
      hrApprovedBy: '',
      hrApprovedAt: '',
      hrRemarks: '',
      correctionReason: '',
    },
  ];

  it('detects duplicate labour across buildings on same date & session', () => {
    const dups = findDuplicateLabourAllocations(subs, '2026-12-19', 'Morning', 'sh1');
    assert.deepEqual(dups, { l2: ['A01', 'A02'] });
  });

  it('blocks candidate conflict against another building', () => {
    const conflicts = checkAllocationConflicts(
      subs,
      ['l1', 'l4'],
      '2026-12-19',
      'Morning',
      'sh1',
      'A04'
    );
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].existingBuilding, 'A01');
  });

  it('finds unassigned active labourers', () => {
    const labourers: LabourMaster[] = [
      { id: 'l1', labourCode: 'LB-1', name: 'One', contractorId: 'c1', category: 'Skilled', designation: 'Mason', joiningDate: '2026-01-01', hasReferencePhoto: true, active: true },
      { id: 'l5', labourCode: 'LB-5', name: 'Five', contractorId: 'c1', category: 'Unskilled', designation: 'Helper', joiningDate: '2026-01-01', hasReferencePhoto: false, active: true },
    ];
    const unassigned = findUnassignedLabourers(labourers, subs, '2026-12-19', 'Morning');
    assert.equal(unassigned.length, 1);
    assert.equal(unassigned[0].id, 'l5');
  });

  it('flags submissions after 09:00 deadline', () => {
    assert.equal(isSubmissionLate('2026-12-19T08:59:00', '09:00'), false);
    assert.equal(isSubmissionLate('2026-12-19T09:05:00', '09:00'), true);
  });
});

describe('Effective-dated NMR rates & 10-sheet workbook', () => {
  const rates: NmrRateEntry[] = [
    { id: 'r1', contractorId: 'c1', designation: 'Carpenter', category: 'Skilled', hourlyRate: 100, effectiveFrom: '2026-10-01', createdBy: 'Admin', active: true },
    { id: 'r2', contractorId: 'c1', designation: 'Carpenter', category: 'Skilled', hourlyRate: 120, effectiveFrom: '2026-12-01', createdBy: 'Admin', active: true },
  ];

  it('never retroactively applies future rate to older attendance', () => {
    assert.equal(getEffectiveHourlyRate(rates, 'c1', 'Carpenter', '2026-11-15')?.hourlyRate, 100);
    assert.equal(getEffectiveHourlyRate(rates, 'c1', 'Carpenter', '2026-12-19')?.hourlyRate, 120);
  });

  it('generates all 10 SRS Excel sheets without double-counting morning/evening', () => {
    const state: AttendanceWorkspaceState = {
      geofence: GEOFENCE,
      shifts: [{ id: 'sh1', name: 'Day', startTime: '08:00', endTime: '17:00', crossesMidnight: false, maxHours: 12, graceMinutes: 15, breakMinutes: 60, isRestDayRule: false }],
      designations: [{ id: 'd1', name: 'Carpenter', category: 'Skilled', active: true }],
      employees: [],
      employeeEvents: [],
      contractors: [{ id: 'c1', contractorCode: 'CNT-01', name: 'ABC Construction', contactPerson: 'R. Kumar', phone: '9000000001', contractRef: 'C-01', active: true, portalEnabled: true }],
      labourers: [{ id: 'l1', labourCode: 'LB-01', name: 'Suresh', contractorId: 'c1', category: 'Skilled', designation: 'Carpenter', joiningDate: '2026-09-01', hasReferencePhoto: true, active: true }],
      engineers: [],
      dlrSubmissions: [
        {
          id: 'am1',
          attendanceDate: '2026-12-19',
          session: 'Morning',
          contractorId: 'c1',
          building: 'A01',
          shiftId: 'sh1',
          labourIds: ['l1'],
          marks: { l1: { labourId: 'l1', verificationStatus: 'Present', remarks: '', inTime: '08:00', outTime: '17:00', approvedHours: 6 } },
          hasGroupPhoto: true,
          submittedBy: 'ABC',
          submittedByRole: 'Subcontractor',
          submittedAt: '2026-12-19T08:30:00',
          isLate: false,
          status: 'HR Approved',
          verifiedBy: 'Eng 1',
          verifiedAt: '2026-12-19T09:15:00',
          engineerRemarks: 'Verified',
          hrApprovedBy: 'HR Lead',
          hrApprovedAt: '2026-12-19T09:45:00',
          hrRemarks: 'OK',
          correctionReason: '',
        },
        {
          id: 'pm1',
          attendanceDate: '2026-12-19',
          session: 'Evening',
          contractorId: 'c1',
          building: 'A01',
          shiftId: 'sh1',
          labourIds: ['l1'],
          marks: { l1: { labourId: 'l1', verificationStatus: 'Present', remarks: '', inTime: '08:00', outTime: '17:00', approvedHours: 6 } },
          hasGroupPhoto: true,
          submittedBy: 'ABC',
          submittedByRole: 'Subcontractor',
          submittedAt: '2026-12-19T18:00:00',
          isLate: false,
          status: 'Verified',
          verifiedBy: 'Eng 1',
          verifiedAt: '2026-12-19T18:20:00',
          engineerRemarks: 'OK',
          hrApprovedBy: '',
          hrApprovedAt: '',
          hrRemarks: '',
          correctionReason: '',
        },
      ],
      earlyExits: [],
      nmrRates: rates,
      auditLogs: [],
    };
    const nmr = computeNmrRows(state, '2026-12-19');
    assert.equal(nmr.length, 1);
    assert.equal(nmr[0].amount, 720);

    const wb = buildSrsAttendanceWorkbook(state, '2026-12-19');
    assert.equal(wb.SheetNames.length, 10);
    assert.equal(wb.SheetNames[0], '01 - Daily Labour Attendance');
    assert.equal(wb.SheetNames[9], '10 - NMR Calculation');
  });

  it('keeps confidential employee records hidden from Planning, QS, and Management', () => {
    assert.equal(getRolePermissions('Planning').canViewEmployeePrivate, false);
    assert.equal(getRolePermissions('QS').canViewEmployeePrivate, false);
    assert.equal(getRolePermissions('Management').canViewEmployeePrivate, false);
    assert.equal(getRolePermissions('HR').canViewEmployeePrivate, true);
    assert.equal(getRolePermissions('QS').canViewRates, true);
    assert.equal(getRolePermissions('Subcontractor').canSubmitDlr, true);
    assert.equal(getRolePermissions('Foreman').canVerifyAssignedBuildings, true);
    assert.equal(getRolePermissions('Billing Engineer').canVerifyBilling, true);
    assert.equal(getRolePermissions('HR').canViewDrawings, false);
  });

  it('enforces default Role Authorization Matrix (HR denied drawings, Admin unrestricted, HR user scoping)', () => {
    assert.deepEqual(HR_MANAGED_ROLES, ['Employee', 'Subcontractor', 'Foreman']);
    assert.equal(
      isTabAllowedWithMatrix('drawings', { role: 'HR', isSuperAdmin: false }),
      false
    );
    assert.equal(
      isTabAllowedWithMatrix('users', { role: 'HR', isSuperAdmin: false }),
      true
    );
    assert.equal(
      isTabAllowedWithMatrix('drawings', { role: 'HR', isSuperAdmin: false }, { HR: ['dlr', 'drawings'] }),
      true
    );
    assert.equal(
      isTabAllowedWithMatrix('drawings', { role: 'HR', isSuperAdmin: true }),
      true
    );
    assert.equal(
      isTabAllowedWithMatrix('rab', { role: 'Billing Engineer', isSuperAdmin: false }),
      true
    );
  });

  it('validates 12-digit Aadhaar numbers and masks sensitive digits strictly', () => {
    assert.equal(isValidAadhaarDigits('1234 5678 9012'), true);
    assert.equal(isValidAadhaarDigits('12345678'), false);
    assert.equal(maskAadhaar('123456789012'), 'XXXX-XXXX-9012');
    assert.equal(maskAadhaar('1234 5678 4321'), 'XXXX-XXXX-4321');
    assert.equal(maskAadhaar('XXXX-XXXX-9012'), 'XXXX-XXXX-9012');
  });

  it('deducts early exits from NMR even when initial approvedHours was 8 and excludes Needs Correction', () => {
    const state: AttendanceWorkspaceState = {
      geofence: GEOFENCE,
      shifts: [{ id: 'sh1', name: 'Day', startTime: '08:00', endTime: '17:00', crossesMidnight: false, maxHours: 12, graceMinutes: 15, breakMinutes: 60, isRestDayRule: false }],
      designations: [{ id: 'd1', name: 'Carpenter', category: 'Skilled', active: true }],
      employees: [
        {
          id: 'emp1',
          employeeCode: 'EMP-1001',
          name: 'Arjun',
          mobile: '9999999999',
          department: 'Civil',
          designation: 'Site Engineer',
          project: 'EKK Foxconn Site',
          shiftId: 'sh1',
          active: true,
          hasRegisteredPhoto: true,
        },
      ],
      employeeEvents: [
        {
          id: 'ev1',
          employeeId: 'emp1',
          employeeCode: 'EMP-1001',
          employeeName: 'Arjun',
          shiftId: 'sh1',
          shiftDate: '2026-12-19',
          checkInTime: '2026-12-19T08:00:00.000Z',
          checkOutTime: '2026-12-19T17:00:00.000Z',
          checkInLat: 12.9716,
          checkInLng: 79.9612,
          checkInAccuracyMeters: 12,
          checkOutLat: 12.9716,
          checkOutLng: 79.9612,
          checkOutAccuracyMeters: 12,
          distanceMeters: 15,
          geofenceStatus: 'Inside',
          spoofingFlag: false,
          exceptionFlag: false,
          exceptionReason: '',
          hasLivePhoto: true,
          status: 'Completed',
          workingHours: 8,
          hrRemarks: '',
          approvedBy: '',
          createdAt: '2026-12-19T08:00:00.000Z',
        },
      ],
      contractors: [{ id: 'c1', contractorCode: 'CNT-01', name: 'ABC Construction', contactPerson: 'R. Kumar', phone: '9000000001', contractRef: 'C-01', active: true, portalEnabled: true }],
      labourers: [
        { id: 'l1', labourCode: 'LB-01', name: 'Suresh', contractorId: 'c1', category: 'Skilled', designation: 'Carpenter', joiningDate: '2026-09-01', hasReferencePhoto: true, active: true },
        { id: 'l2', labourCode: 'LB-02', name: 'Mahesh', contractorId: 'c1', category: 'Skilled', designation: 'Carpenter', joiningDate: '2026-09-01', hasReferencePhoto: true, active: true },
      ],
      engineers: [],
      dlrSubmissions: [
        {
          id: 'am1',
          attendanceDate: '2026-12-19',
          session: 'Morning',
          contractorId: 'c1',
          building: 'A01',
          shiftId: 'sh1',
          labourIds: ['l1', 'l2'],
          marks: {
            l1: { labourId: 'l1', verificationStatus: 'Present', remarks: '', inTime: '08:00', outTime: '17:00', approvedHours: 8 },
            l2: { labourId: 'l2', verificationStatus: 'Needs Correction', remarks: 'Verify ID', inTime: '08:00', outTime: '17:00', approvedHours: 8 },
          },
          hasGroupPhoto: true,
          submittedBy: 'ABC',
          submittedByRole: 'Subcontractor',
          submittedAt: '2026-12-19T08:30:00',
          isLate: false,
          status: 'Verified',
          verifiedBy: 'Eng 1',
          verifiedAt: '2026-12-19T09:15:00',
          engineerRemarks: 'Checked',
          hrApprovedBy: '',
          hrApprovedAt: '',
          hrRemarks: '',
          correctionReason: '',
        },
      ],
      earlyExits: [
        {
          id: 'ex1',
          attendanceDate: '2026-12-19',
          labourId: 'l1',
          contractorId: 'c1',
          building: 'A01',
          exitTime: '13:30',
          returnTime: '',
          reason: 'Personal work',
          recordedBy: 'Eng 1',
          recordedByRole: 'Site Engineer',
          corroboration: 'Gate Verified',
          approvalStatus: 'Approved',
          remarks: '',
          createdAt: '2026-12-19T13:30:00',
        },
      ],
      nmrRates: rates,
      auditLogs: [],
    };

    const nmr = computeNmrRows(state, '2026-12-19');
    // Only l1 is Present; l2 is Needs Correction and must not be paid
    assert.equal(nmr.length, 1);
    assert.equal(nmr[0].labourId, 'l1');
    // 08:00 to 13:30 (5.5h span > 5h, minus 1h break = 4.5h) overrides initial approvedHours: 8
    assert.equal(nmr[0].approvedHours, 4.5);
    assert.equal(nmr[0].amount, 540);

    // Separate Labour vs Employee workbooks
    const labourWb = buildLabourDlrWorkbook(state, '2026-12-19', { includeRates: false });
    assert.equal(labourWb.SheetNames.length, 10);
    const labourNmrRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(labourWb.Sheets['10 - NMR Calculation']);
    assert.equal(labourNmrRows.length, 1);
    assert.equal('Hourly Rate (INR)' in labourNmrRows[0], false);

    const empWb = buildEmployeeAttendanceWorkbook(state, '2026-12-19', { canViewPrivate: true });
    assert.deepEqual(empWb.SheetNames, [
      '01 - Employee Attendance Log',
      '02 - Open & Night Shifts',
      '03 - GPS & Photo Exceptions',
      '04 - Department Summary',
    ]);
    const empLogRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(empWb.Sheets['01 - Employee Attendance Log']);
    assert.equal(empLogRows.length, 1);
    assert.equal(empLogRows[0]['Employee ID'], 'EMP-1001');
    assert.equal(empLogRows[0]['Working Hours'], 8);
  });

  it('restricts labour registration to HR/Admin, removes break from Night Shift, and caps DLR group photos at 10', () => {
    assert.equal(getRolePermissions('Subcontractor').canManageOwnLabourers, false);
    assert.equal(getRolePermissions('Foreman').canManageOwnLabourers, false);
    assert.equal(getRolePermissions('Site Engineer').canManageOwnLabourers, false);
    assert.equal(getRolePermissions('System Administrator').canManageOwnLabourers, true);
    assert.equal(getRolePermissions('HR').canApproveHr, true);

    const nightShift = INITIAL_ATTENDANCE_STATE.shifts.find((s) => s.id === 'shift_night_12');
    assert.ok(nightShift);
    assert.equal(nightShift.breakMinutes, 0);
    assert.equal(
      computeWorkingIntervalHours(nightShift.startTime, nightShift.endTime, [], nightShift.breakMinutes),
      12
    );

    assert.equal(MAX_DLR_GROUP_PHOTOS, 10);
    assert.equal(isValidDlrPhotoCount(0), false);
    assert.equal(isValidDlrPhotoCount(1), true);
    assert.equal(isValidDlrPhotoCount(10), true);
    assert.equal(isValidDlrPhotoCount(11), false);
  });
});
