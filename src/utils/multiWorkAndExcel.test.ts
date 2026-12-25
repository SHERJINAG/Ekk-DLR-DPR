import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  WORK_ACTIVITY_TILES,
  formatMultiWorkSummary,
} from './workEntryHelpers';
import { buildLabourDlrWorkbook } from './attendance';
import { INITIAL_ATTENDANCE_STATE } from '../data/cleanConfig';
import type { AttendanceWorkspaceState, DlrSubmission } from '../types/attendance';

test('work catalog spans from Earthworks to Flooring, Tiles, Painting, Material Shifting & Housekeeping', () => {
  const names = new Set(WORK_ACTIVITY_TILES.map((t) => t.name.toLowerCase()));
  for (const required of [
    'earthworks',
    'excavation',
    'pcc',
    'bar bending',
    'shuttering',
    'concreting',
    'block work',
    'plastering',
    'flooring',
    'tiles fixing',
    'painting',
    'material shifting',
    'housekeeping',
  ]) {
    assert.ok(names.has(required), `Missing work activity: ${required}`);
  }
});

test('formatMultiWorkSummary combines multiple work items done by same crew', () => {
  const summary = formatMultiWorkSummary(
    [
      {
        id: 'w1',
        floorLevel: 'Level 1',
        gridRef: '1-3/A-B',
        workBillingMode: 'RATE',
        workActivity: 'Concreting',
        workOutputQty: 22,
        workOutputUnit: 'cum',
      },
      {
        id: 'w2',
        floorLevel: 'Level 1',
        workBillingMode: 'NMR',
        workActivity: 'Material Shifting',
        workOutputQty: 40,
        workOutputUnit: 'bags',
        materialShift: {
          fromLocation: 'Yard',
          toLocation: 'F01 L1',
          materialName: 'Cement Bags',
          qty: 40,
          unit: 'bags',
          method: 'Trolley',
        },
      },
    ],
    'F01'
  );
  assert.ok(summary.includes('1) Concreting · 22 cum · F01 Level 1 · Grid 1-3/A-B'));
  assert.ok(summary.includes('2) Material Shifting · Cement Bags · 40 bags · Yard → F01 L1 (Trolley)'));
});

test('buildLabourDlrWorkbook includes Work column pulled from Check-Out across NMR sheets', () => {
  const checkIn: DlrSubmission = {
    id: 'dlr_in_1',
    attendanceDate: '2026-12-24',
    session: 'Morning',
    attendancePhase: 'Check-In',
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
        outTime: '17:00',
        approvedHours: 8,
      },
    },
    hasGroupPhoto: true,
    submittedBy: 'Eng',
    submittedByRole: 'Site Engineer',
    submittedAt: '2026-12-24T08:00:00Z',
    isLate: false,
    status: 'HR Approved',
    verifiedBy: 'Eng',
    verifiedAt: '2026-12-24T08:05:00Z',
    engineerRemarks: '',
    hrApprovedBy: 'HR',
    hrApprovedAt: '2026-12-24T18:00:00Z',
    hrRemarks: '',
    correctionReason: '',
  };

  const checkOut: DlrSubmission = {
    ...checkIn,
    id: 'dlr_out_1',
    session: 'Evening',
    attendancePhase: 'Check-Out',
    workItems: [
      {
        id: 'w1',
        floorLevel: 'Ground Floor',
        gridRef: '2-4/B-C',
        workBillingMode: 'RATE',
        workActivity: 'Tiles Fixing',
        workOutputQty: 35,
        workOutputUnit: 'sqm',
      },
      {
        id: 'w2',
        floorLevel: 'Ground Floor',
        workBillingMode: 'NMR',
        workActivity: 'Housekeeping',
        workOutputQty: 4,
        workOutputUnit: 'hrs',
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
        billingType: 'NMR',
        joiningDate: '2026-01-01',
        hasReferencePhoto: true,
        active: true,
      },
    ],
    dlrSubmissions: [checkIn, checkOut],
    earlyExits: [],
  };

  const wb = buildLabourDlrWorkbook(state, '2026-12-24', { includeRates: true });
  for (const sheetName of [
    '01 - Daily Labour Attendance',
    '02 - Contractor Summary',
    '03 - Building Summary',
    '06 - Time Details',
    '08 - Engineer Verification',
    '09 - HR Approval',
    '10 - NMR Calculation',
  ]) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName]);
    assert.ok(rows.length > 0, `${sheetName} should have rows`);
    assert.ok('Work' in rows[0], `${sheetName} missing Work column`);
  }

  const nmrRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['10 - NMR Calculation']);
  assert.ok(String(nmrRows[0]['Work']).includes('Tiles Fixing'));
  assert.ok(String(nmrRows[0]['Work']).includes('Housekeeping'));
});
