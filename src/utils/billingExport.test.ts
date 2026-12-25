import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import type { AttendanceWorkspaceState } from '../types/attendance.ts';
import type { RabBill } from '../types/rab.ts';
import { INITIAL_ATTENDANCE_STATE } from '../data/cleanConfig.ts';
import {
  buildNmrAndLabourWageWorkbook,
  buildRateSheetWorkbook,
  parseCoordinatesInput,
} from './billingExport.ts';

function makeFixture(): { bills: RabBill[]; state: AttendanceWorkspaceState } {
  const state: AttendanceWorkspaceState = {
    ...INITIAL_ATTENDANCE_STATE,
    contractors: [
      {
        id: 'cnt_a',
        contractorCode: 'CNT-001',
        name: 'Alpha Civil',
        contactPerson: 'Ravi',
        phone: '9000000001',
        contractRef: 'EKK/001',
        active: true,
        portalEnabled: true,
      },
      {
        id: 'cnt_b',
        contractorCode: 'CNT-002',
        name: 'Beta Works',
        contactPerson: 'Suresh',
        phone: '9000000002',
        contractRef: 'EKK/002',
        active: true,
        portalEnabled: true,
      },
    ],
    employees: [
      {
        id: 'emp_secret',
        employeeCode: 'EKK-9999',
        name: 'Confidential Manager',
        mobile: '9999999999',
        department: 'HQ',
        designation: 'PM',
        project: 'EKK',
        shiftId: 'shift_day_gen',
        active: true,
        hasRegisteredPhoto: false,
        monthlySalaryConfidential: 185000,
      },
    ],
    labourers: [
      {
        id: 'lb_a1',
        labourCode: 'FXN-L001',
        name: 'Arun Mason',
        contractorId: 'cnt_a',
        category: 'Skilled',
        designation: 'Mason',
        billingType: 'NMR',
        joiningDate: '2026-01-01',
        hasReferencePhoto: true,
        active: true,
      },
      {
        id: 'lb_b1',
        labourCode: 'FXN-L002',
        name: 'Bala Helper',
        contractorId: 'cnt_b',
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
        id: 'rate_1',
        contractorId: 'cnt_a',
        designation: 'Mason',
        category: 'Skilled',
        hourlyRate: 120,
        effectiveFrom: '2026-01-01',
        createdBy: 'HR',
        active: true,
      },
      {
        id: 'rate_2',
        contractorId: 'cnt_b',
        designation: 'Helper',
        category: 'Unskilled',
        hourlyRate: 80,
        effectiveFrom: '2026-01-01',
        createdBy: 'HR',
        active: true,
      },
    ],
    dlrSubmissions: [
      {
        id: 'dlr_a',
        attendanceDate: '2026-12-10',
        session: 'Evening',
        contractorId: 'cnt_a',
        building: 'A01',
        shiftId: 'shift_day_gen',
        labourIds: ['lb_a1'],
        marks: {
          lb_a1: {
            labourId: 'lb_a1',
            verificationStatus: 'Present',
            remarks: '',
            inTime: '08:00',
            outTime: '17:00',
            approvedHours: 8,
          },
        },
        hasGroupPhoto: true,
        submittedBy: 'Alpha Sub',
        submittedByRole: 'Subcontractor',
        submittedAt: '2026-12-10T17:10:00Z',
        isLate: false,
        status: 'HR Approved',
        verifiedBy: 'Eng A',
        verifiedAt: '2026-12-10T17:30:00Z',
        engineerRemarks: '',
        hrApprovedBy: 'HR',
        hrApprovedAt: '2026-12-10T18:00:00Z',
        hrRemarks: '',
        correctionReason: '',
        floorLevel: 'Ground Floor',
        gridRef: 'A-1',
        workBillingMode: 'NMR',
        workActivity: 'Chipping',
        geofenceStatus: 'Inside',
      },
      {
        id: 'dlr_b',
        attendanceDate: '2026-12-10',
        session: 'Evening',
        contractorId: 'cnt_b',
        building: 'A02',
        shiftId: 'shift_day_gen',
        labourIds: ['lb_b1'],
        marks: {
          lb_b1: {
            labourId: 'lb_b1',
            verificationStatus: 'Present',
            remarks: '',
            inTime: '08:00',
            outTime: '17:00',
            approvedHours: 8,
          },
        },
        hasGroupPhoto: true,
        submittedBy: 'Beta Sub',
        submittedByRole: 'Subcontractor',
        submittedAt: '2026-12-10T17:10:00Z',
        isLate: false,
        status: 'HR Approved',
        verifiedBy: 'Eng B',
        verifiedAt: '2026-12-10T17:30:00Z',
        engineerRemarks: '',
        hrApprovedBy: 'HR',
        hrApprovedAt: '2026-12-10T18:00:00Z',
        hrRemarks: '',
        correctionReason: '',
        geofenceStatus: 'Inside',
      },
    ],
  };

  const bills: RabBill[] = [
    {
      id: 'bill_nmr_a',
      billNumber: 'SB-01',
      billType: 'NMR',
      contractorId: 'cnt_a',
      contractorName: 'Alpha Civil',
      building: 'A01',
      floorLevel: 'Ground Floor',
      workType: 'Block Work',
      periodFrom: '2026-12-01',
      periodTo: '2026-12-15',
      billDate: '2026-12-15',
      status: 'Draft',
      retentionPct: 5,
      gstPct: 18,
      advanceRecovery: 0,
      otherDeductions: 0,
      drawingNotes: '',
      lineItems: [
        {
          id: 'li_1',
          sourceType: 'DLR_NMR',
          workType: 'Block Work',
          building: 'A01',
          description: 'NMR Mason hours',
          unit: 'Hrs',
          previousQty: 0,
          currentQty: 8,
          rate: 120,
          linkedGridIds: [],
          notes: '',
        },
      ],
      markedGrids: [],
      measurementSheet: [],
      createdBy: 'Eng',
      createdAt: '2026-12-15T10:00:00Z',
      updatedAt: '2026-12-15T10:00:00Z',
    },
    {
      id: 'bill_rate_b',
      billNumber: 'SB-02',
      billType: 'RATE',
      contractorId: 'cnt_b',
      contractorName: 'Beta Works',
      building: 'A02',
      floorLevel: 'First Floor',
      workType: 'Plastering',
      periodFrom: '2026-12-01',
      periodTo: '2026-12-15',
      billDate: '2026-12-15',
      status: 'Engineer Signed',
      retentionPct: 5,
      gstPct: 18,
      advanceRecovery: 0,
      otherDeductions: 0,
      drawingNotes: 'Checked on drawing',
      lineItems: [
        {
          id: 'li_2',
          sourceType: 'DPR_QTY',
          workType: 'Plastering',
          building: 'A02',
          description: 'Internal plastering',
          unit: 'sqm',
          previousQty: 10,
          currentQty: 50,
          rate: 250,
          linkedGridIds: ['mg_1'],
          notes: '',
        },
      ],
      measurementSheet: [
        {
          id: 'ms_1',
          floorLevel: 'First Floor',
          gridRef: 'B-2',
          locationDesc: 'East wall',
          unit: 'sqm',
          nos: 2,
          length: 5,
          breadth: 3,
          height: 1,
          deductions: 4,
          netQty: 26,
          remarks: 'Window deduction',
        },
      ],
      markedGrids: [
        {
          id: 'mg_1',
          rabBillId: 'bill_rate_b',
          rabBillNumber: 'SB-02',
          building: 'A02',
          floorLevel: 'First Floor',
          workType: 'Plastering',
          gridCode: 'B-2',
          bounds: { colStart: 2, colEnd: 2, rowStart: 1, rowEnd: 1 },
          pixelRect: { x: 100, y: 100, w: 60, h: 60 },
          notes: 'Done',
          markedBy: 'Eng B',
          markedAt: '2026-12-15T10:00:00Z',
        },
      ],
      createdBy: 'Eng',
      createdAt: '2026-12-15T10:00:00Z',
      updatedAt: '2026-12-15T10:00:00Z',
    },
  ];

  return { bills, state };
}

describe('buildNmrAndLabourWageWorkbook', () => {
  it('excludes RATE bills and never leaks internal employee records', () => {
    const { bills, state } = makeFixture();
    const wb = buildNmrAndLabourWageWorkbook(bills, state, { dateLabel: '2026-12-15' });
    assert.deepEqual(wb.SheetNames, [
      '01_NMR_Bills_Summary',
      '02_NMR_Line_Items',
      '03_Labour_Wage_Log',
    ]);
    const serialized = JSON.stringify(
      wb.SheetNames.map((n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 }))
    );
    assert.ok(serialized.includes('SB-01'));
    assert.ok(serialized.includes('Arun Mason'));
    assert.ok(serialized.includes('960')); // 8 hrs * ₹120
    assert.equal(serialized.includes('SB-02'), false);
    assert.equal(serialized.includes('Confidential Manager'), false);
    assert.equal(serialized.includes('185000'), false);
  });

  it('strictly scopes output to a single subcontractor when contractorId is provided', () => {
    const { bills, state } = makeFixture();
    const wb = buildNmrAndLabourWageWorkbook(bills, state, {
      contractorId: 'cnt_a',
      dateLabel: '2026-12-15',
    });
    const wageSheet = JSON.stringify(
      XLSX.utils.sheet_to_json(wb.Sheets['03_Labour_Wage_Log'], { header: 1 })
    );
    assert.ok(wageSheet.includes('Arun Mason'));
    assert.equal(wageSheet.includes('Bala Helper'), false);
    assert.equal(wageSheet.includes('Beta Works'), false);
  });
});

describe('buildRateSheetWorkbook', () => {
  it('exports only RATE bills including Measurement Sheet and Marked Grids', () => {
    const { bills } = makeFixture();
    const wb = buildRateSheetWorkbook(bills, { dateLabel: '2026-12-15' });
    assert.deepEqual(wb.SheetNames, [
      '01_Rate_Bills_Summary',
      '02_Rate_BOQ_Line_Items',
      '03_Measurement_Sheet',
      '04_Marked_Floor_Grids',
    ]);
    const allText = JSON.stringify(
      wb.SheetNames.map((n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 }))
    );
    assert.ok(allText.includes('SB-02'));
    assert.ok(allText.includes('East wall'));
    assert.ok(allText.includes('26')); // 2 * 5 * 3 * 1 - 4 = 26
    assert.ok(allText.includes('B-2'));
    assert.equal(allText.includes('SB-01'), false);
  });

  it('hides other subcontractors Rate Sheets when scoped', () => {
    const { bills } = makeFixture();
    const wb = buildRateSheetWorkbook(bills, { contractorId: 'cnt_a', dateLabel: '2026-12-15' });
    const summaryText = JSON.stringify(
      XLSX.utils.sheet_to_json(wb.Sheets['01_Rate_Bills_Summary'], { header: 1 })
    );
    assert.equal(summaryText.includes('Beta Works'), false);
    assert.ok(summaryText.includes('No Rate Sheet bills available'));
  });
});

describe('parseCoordinatesInput', () => {
  it('parses plain comma-separated and space-separated coordinates', () => {
    assert.deepEqual(parseCoordinatesInput('12.971599, 79.961234'), {
      lat: 12.971599,
      lng: 79.961234,
    });
    assert.deepEqual(parseCoordinatesInput('12.9716 79.9612'), {
      lat: 12.9716,
      lng: 79.9612,
    });
  });

  it('parses Google Maps @lat,lng, q=lat,lng, and !3d!4d pin URLs', () => {
    assert.deepEqual(
      parseCoordinatesInput('https://www.google.com/maps/@12.9716,79.9612,17z'),
      { lat: 12.9716, lng: 79.9612 }
    );
    assert.deepEqual(
      parseCoordinatesInput('https://maps.google.com/?q=12.9501,79.9102'),
      { lat: 12.9501, lng: 79.9102 }
    );
    assert.deepEqual(
      parseCoordinatesInput(
        'https://www.google.com/maps/place/Site/@12.95,79.91,15z/data=!3d12.961234!4d79.941234'
      ),
      { lat: 12.961234, lng: 79.941234 }
    );
  });

  it('rejects invalid or out-of-range coordinates', () => {
    assert.equal(parseCoordinatesInput(''), null);
    assert.equal(parseCoordinatesInput('not a coordinate'), null);
    assert.equal(parseCoordinatesInput('99.5, 79.9'), null);
    assert.equal(parseCoordinatesInput('12.9, 200.1'), null);
  });
});
