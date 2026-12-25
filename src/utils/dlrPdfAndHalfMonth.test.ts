import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { INITIAL_ATTENDANCE_STATE } from '../data/cleanConfig';
import type { AttendanceWorkspaceState, DlrSubmission } from '../types/attendance';
import {
  buildLabourDlrWorkbook,
  computeNmrRows,
  resolvePairedLabourTimes,
} from './attendance';
import {
  buildContractorBuildingHalfMonthWorkbook,
  getHalfMonthDateRange,
} from './contractorHalfMonthExport';
import { buildDlrSummaryPdf } from './dlrPdfExport';

function buildTestState(): AttendanceWorkspaceState {
  const checkIn: DlrSubmission = {
    id: 'dlr_in_test',
    attendanceDate: '2026-12-10',
    session: 'Morning',
    attendancePhase: 'Check-In',
    photoCapturedHhMm: '08:12',
    contractorId: 'cnt_1',
    building: 'A01',
    shiftId: 'shift_day_gen',
    labourIds: ['lb_nmr', 'lb_rate'],
    marks: {
      lb_nmr: { labourId: 'lb_nmr', verificationStatus: 'Present', remarks: '', inTime: '08:12', outTime: '', approvedHours: 0 },
      lb_rate: { labourId: 'lb_rate', verificationStatus: 'Present', remarks: '', inTime: '08:12', outTime: '', approvedHours: 0 },
    },
    hasGroupPhoto: true,
    submittedBy: 'Site Eng',
    submittedByRole: 'Site Engineer',
    submittedAt: '2026-12-10T02:42:00Z',
    isLate: false,
    status: 'HR Approved',
    verifiedBy: 'Site Eng',
    verifiedAt: '2026-12-10T02:45:00Z',
    engineerRemarks: '',
    hrApprovedBy: 'HR',
    hrApprovedAt: '2026-12-10T14:00:00Z',
    hrRemarks: '',
    correctionReason: '',
  };

  const checkOut: DlrSubmission = {
    ...checkIn,
    id: 'dlr_out_test',
    session: 'Evening',
    attendancePhase: 'Check-Out',
    photoCapturedHhMm: '18:40',
    marks: {
      lb_nmr: { labourId: 'lb_nmr', verificationStatus: 'Present', remarks: '', inTime: '08:12', outTime: '18:45', approvedHours: 9.55 },
      lb_rate: { labourId: 'lb_rate', verificationStatus: 'Present', remarks: '', inTime: '08:12', outTime: '18:45', approvedHours: 9.55 },
    },
    workBillingMode: undefined, // HR has not overridden submission; falls back to labour billingType
    workItems: [
      {
        id: 'w1',
        floorLevel: 'Level 1',
        gridRef: '1-3/A-B',
        workActivity: 'Plastering',
        workOutputQty: 64,
        workOutputUnit: 'sqm',
      },
    ],
    workSummary: '1) Plastering · 64 sqm · A01 Level 1 · Grid 1-3/A-B',
  };

  const period2Sub: DlrSubmission = {
    ...checkOut,
    id: 'dlr_p2_test',
    attendanceDate: '2026-12-22',
    labourIds: ['lb_nmr'],
    marks: {
      lb_nmr: { labourId: 'lb_nmr', verificationStatus: 'Present', remarks: '', inTime: '08:00', outTime: '17:30', approvedHours: 8.5 },
    },
    workItems: [
      {
        id: 'w2',
        floorLevel: 'Level 2',
        gridRef: '2-4/B-C',
        workActivity: 'Painting',
        workOutputQty: 120,
        workOutputUnit: 'sqm',
      },
    ],
    workSummary: '1) Painting · 120 sqm · A01 Level 2 · Grid 2-4/B-C',
  };

  return {
    ...INITIAL_ATTENDANCE_STATE,
    contractors: [
      {
        id: 'cnt_1',
        contractorCode: 'CNT-01',
        name: 'Apex Civil',
        contactPerson: 'Kumar',
        phone: '9000000001',
        contractRef: 'WO-01',
        active: true,
        portalEnabled: true,
      },
    ],
    labourers: [
      {
        id: 'lb_nmr',
        labourCode: 'L-01',
        name: 'Arun NMR',
        contractorId: 'cnt_1',
        category: 'Skilled',
        designation: 'Mason',
        billingType: 'NMR',
        joiningDate: '2026-01-01',
        hasReferencePhoto: true,
        active: true,
      },
      {
        id: 'lb_rate',
        labourCode: 'L-02',
        name: 'Bala RATE',
        contractorId: 'cnt_1',
        category: 'Unskilled',
        designation: 'Helper',
        billingType: 'RATE',
        joiningDate: '2026-01-01',
        hasReferencePhoto: true,
        active: true,
      },
    ],
    nmrRates: [
      {
        id: 'r1',
        contractorId: 'cnt_1',
        designation: 'Mason',
        category: 'Skilled',
        hourlyRate: 100,
        effectiveFrom: '2026-01-01',
        createdBy: 'HR',
        active: true,
      },
    ],
    dlrSubmissions: [checkIn, checkOut, period2Sub],
  };
}

test('resolvePairedLabourTimes and Sheet 01 preserve exact Check-In In-Time and Check-Out Out-Time', () => {
  const state = buildTestState();
  const daySubs = state.dlrSubmissions.filter((s) => s.attendanceDate === '2026-12-10');
  const paired = resolvePairedLabourTimes(daySubs, 'lb_nmr', 'A01', 'cnt_1');
  assert.equal(paired.inTime, '08:12');
  assert.equal(paired.outTime, '18:45');

  const rows = computeNmrRows(state, '2026-12-10');
  assert.equal(rows.length, 2);
  const arun = rows.find((r) => r.labourId === 'lb_nmr')!;
  assert.equal(arun.inTime, '08:12');
  assert.equal(arun.outTime, '18:45');
  assert.equal(arun.billingType, 'NMR');

  const wb = buildLabourDlrWorkbook(state, '2026-12-10', { includeRates: true });
  const sheet01 = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['01 - Daily Labour Attendance']);
  const arunRow = sheet01.find((r) => r['Labour ID'] === 'L-01')!;
  assert.equal(arunRow['In Time'], '08:12');
  assert.equal(arunRow['Out Time'], '18:45');
  assert.equal(arunRow['Billing Basis (HR)'], 'NMR');

  // Strictly NMR only in Sheet 10
  const sheet10 = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['10 - NMR Calculation']);
  assert.equal(sheet10.length, 1);
  assert.equal(sheet10[0]['Labour ID'], 'L-01');
  assert.equal(sheet10.some((r) => r['Labour ID'] === 'L-02'), false);
});

test('getHalfMonthDateRange computes 1-15 and 16-28/29/30/31 accurately', () => {
  assert.deepEqual(
    { start: getHalfMonthDateRange('2026-12', '1-15').startDate, end: getHalfMonthDateRange('2026-12', '1-15').endDate },
    { start: '2026-12-01', end: '2026-12-15' }
  );
  assert.equal(getHalfMonthDateRange('2026-12', '16-END').endDate, '2026-12-31');
  assert.equal(getHalfMonthDateRange('2026-04', '16-END').endDate, '2026-04-30');
  assert.equal(getHalfMonthDateRange('2026-02', '16-END').endDate, '2026-02-28');
  assert.equal(getHalfMonthDateRange('2024-02', '16-END').endDate, '2024-02-29');
});

test('buildContractorBuildingHalfMonthWorkbook creates contractor+building sheets and productivity sheet', () => {
  const state = buildTestState();
  const wb1 = buildContractorBuildingHalfMonthWorkbook(state, {
    yearMonth: '2026-12',
    period: '1-15',
  });
  assert.ok(wb1.SheetNames.includes('01 - Summary'));
  assert.ok(wb1.SheetNames.includes('CNT-01 A01'));
  assert.ok(wb1.SheetNames.includes('Productivity - Work & Qty'));
  assert.ok(wb1.SheetNames.includes('Productivity Summary'));

  const detail = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb1.Sheets['CNT-01 A01']);
  const arun = detail.find((r) => r['Labour ID'] === 'L-01')!;
  assert.equal(arun['Skilled'], 1);
  assert.equal(arun['Unskilled'], 0);
  assert.equal(arun['In Time'], '08:12');
  assert.equal(arun['Out Time'], '18:45');
  assert.ok(String(arun['Works']).includes('Plastering'));

  const prod = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb1.Sheets['Productivity - Work & Qty']);
  assert.equal(prod.length, 1);
  assert.equal(prod[0]['Work Activity'], 'Plastering');
  assert.equal(prod[0]['Qty'], 64);
  assert.equal(prod[0]['Unit'], 'sqm');
  assert.equal(prod[0]['Total Workers (Crew)'], 2);
  assert.equal(prod[0]['Qty / Worker'], 32);

  // Period 16-31 only includes 2026-12-22 Painting entry
  const wb2 = buildContractorBuildingHalfMonthWorkbook(state, {
    yearMonth: '2026-12',
    period: '16-END',
  });
  const prod2 = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb2.Sheets['Productivity - Work & Qty']);
  assert.equal(prod2.length, 1);
  assert.equal(prod2[0]['Work Activity'], 'Painting');
  assert.equal(prod2[0]['Qty'], 120);
});

test('buildDlrSummaryPdf creates a formatted PDF document without errors', () => {
  const state = buildTestState();
  const doc = buildDlrSummaryPdf(state, '2026-12-10', { generatedBy: 'HR Manager' });
  assert.ok(doc.getNumberOfPages() >= 1);
  const bytes = doc.output('arraybuffer');
  assert.ok(bytes.byteLength > 1000);
});
