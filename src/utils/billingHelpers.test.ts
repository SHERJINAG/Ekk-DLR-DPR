import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBillFromApprovedDlrs,
  findLatestCopyableDlr,
  findUnbilledApprovedDlrGroups,
} from './billingHelpers.ts';
import { INITIAL_ATTENDANCE_STATE } from '../data/cleanConfig.ts';
import type { AttendanceWorkspaceState, DlrSubmission } from '../types/attendance.ts';
import type { RabBill } from '../types/rab.ts';

function makeState(): AttendanceWorkspaceState {
  return {
    ...INITIAL_ATTENDANCE_STATE,
    contractors: [
      {
        id: 'cnt_1',
        contractorCode: 'CNT-001',
        name: 'Sri Lakshmi Civil',
        contactPerson: 'Raju',
        phone: '',
        contractRef: 'WO-1',
        active: true,
        portalEnabled: true,
      },
    ],
    labourers: [
      {
        id: 'lb_1',
        labourCode: 'L-01',
        name: 'Kumar',
        designation: 'Mason',
        category: 'Skilled',
        contractorId: 'cnt_1',
        active: true,
        joiningDate: '2026-01-01',
        hasReferencePhoto: false,
      },
      {
        id: 'lb_2',
        labourCode: 'L-02',
        name: 'Babu',
        designation: 'Helper',
        category: 'Unskilled',
        contractorId: 'cnt_1',
        active: true,
        joiningDate: '2026-01-01',
        hasReferencePhoto: false,
      },
    ],
    nmrRates: [
      {
        id: 'nmr_mason',
        contractorId: 'cnt_1',
        designation: 'Mason',
        category: 'Skilled',
        hourlyRate: 120,
        effectiveFrom: '2026-01-01',
        createdBy: 'HR',
        active: true,
      },
      {
        id: 'nmr_helper',
        contractorId: '',
        designation: 'Helper',
        category: 'Unskilled',
        hourlyRate: 75,
        effectiveFrom: '2026-01-01',
        createdBy: 'HR',
        active: true,
      },
    ],
    dlrSubmissions: [
      {
        id: 'dlr_1',
        attendanceDate: '2026-12-23',
        session: 'Evening',
        building: 'A01',
        contractorId: 'cnt_1',
        shiftId: 'shift_day',
        labourIds: ['lb_1', 'lb_2'],
        photoKeys: ['ph_1'],
        hasGroupPhoto: true,
        submittedBy: 'Eng A',
        submittedByRole: 'Site Engineer',
        submittedAt: '2026-12-23T17:31:00Z',
        isLate: false,
        status: 'HR Approved',
        verifiedBy: 'Eng A',
        verifiedAt: '2026-12-23T17:35:00Z',
        engineerRemarks: '',
        hrApprovedBy: 'HR Lead',
        hrApprovedAt: '2026-12-23T18:00:00Z',
        hrRemarks: '',
        correctionReason: '',
        workSummary: 'A01 · F1 · Blockwork',
        marks: {
          lb_1: {
            labourId: 'lb_1',
            inTime: '08:00',
            outTime: '17:00',
            verificationStatus: 'Present',
            approvedHours: 8,
            remarks: '',
          },
          lb_2: {
            labourId: 'lb_2',
            inTime: '08:00',
            outTime: '17:00',
            verificationStatus: 'Absent',
            approvedHours: 0,
            remarks: '',
          },
        },
      },
      {
        id: 'dlr_2',
        attendanceDate: '2026-12-24',
        session: 'Morning',
        building: 'A01',
        contractorId: 'cnt_1',
        shiftId: 'shift_day',
        labourIds: ['lb_1', 'lb_2'],
        photoKeys: ['ph_2'],
        hasGroupPhoto: true,
        submittedBy: 'Eng A',
        submittedByRole: 'Site Engineer',
        submittedAt: '2026-12-24T08:16:00Z',
        isLate: false,
        status: 'Submitted',
        verifiedBy: '',
        verifiedAt: '',
        engineerRemarks: '',
        hrApprovedBy: '',
        hrApprovedAt: '',
        hrRemarks: '',
        correctionReason: '',
        marks: {},
      },
    ],
  };
}

test('findUnbilledApprovedDlrGroups excludes non-approved and absent workers', () => {
  const state = makeState();
  const groups = findUnbilledApprovedDlrGroups(state, []);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].dlrCount, 1);
  assert.equal(groups[0].totalHours, 8);
  assert.equal(groups[0].totalMandays, 1);
  assert.equal(groups[0].estimatedAmount, 960);
});

test('buildBillFromApprovedDlrs creates itemized NMR bill and prevents double billing', () => {
  const state = makeState();
  const groups = findUnbilledApprovedDlrGroups(state, []);
  const bill = buildBillFromApprovedDlrs({
    group: groups[0],
    state,
    existingBills: [],
    session: {
      uid: 'u_billing1',
      loginId: 'billing1',
      email: 'billing1@ekk.local',
      displayName: 'Billing Eng',
      role: 'Billing Engineer',
      isSuperAdmin: false,
      isDemoMode: false,
      assignedBuildings: [],
      delegatedBuildings: [],
      loggedInAt: '2026-12-24T08:00:00Z',
    },
  });

  assert.equal(bill.billType, 'NMR');
  assert.equal(bill.contractorName, 'Sri Lakshmi Civil');
  assert.equal(bill.lineItems.length, 1);
  assert.equal(bill.lineItems[0].currentQty, 8);
  assert.equal(bill.lineItems[0].rate, 120);
  assert.deepEqual(bill.lineItems[0].linkedDlrIds, ['dlr_1']);
  assert.equal(bill.workType, 'Block Work');

  const remaining = findUnbilledApprovedDlrGroups(state, [bill as RabBill]);
  assert.equal(remaining.length, 0);
});

test('findLatestCopyableDlr prefers prior date over same-day submission', () => {
  const state = makeState();
  const latest: DlrSubmission | null = findLatestCopyableDlr(state.dlrSubmissions, '2026-12-24', {
    contractorId: 'cnt_1',
    building: 'A01',
  });
  assert.ok(latest);
  assert.equal(latest.id, 'dlr_1');
});
