import test from 'node:test';
import assert from 'node:assert/strict';
import type { DlrSubmission, EarlyExitEvent } from '../types/attendance';
import {
  DEFAULT_DLR_FILTERS,
  buildQuickJumpDays,
  countActiveDlrFilters,
  filterDlrSubmissions,
  filterEarlyExits,
  getRecentSubmissionDates,
  shiftIsoDate,
} from './dlrFilters';

function makeSub(partial: Partial<DlrSubmission> & Pick<DlrSubmission, 'id' | 'attendanceDate' | 'building' | 'contractorId'>): DlrSubmission {
  return {
    session: 'Morning',
    shiftId: 'shift_day_gen',
    labourIds: ['lb_1', 'lb_2'],
    marks: {},
    hasGroupPhoto: true,
    submittedBy: 'Ravi',
    submittedByRole: 'Site Engineer',
    submittedAt: `${partial.attendanceDate}T08:15:00.000Z`,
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

test('shiftIsoDate shifts across month and year boundaries cleanly', () => {
  assert.equal(shiftIsoDate('2026-12-19', -7), '2026-12-12');
  assert.equal(shiftIsoDate('2026-03-01', -1), '2026-02-28');
  assert.equal(shiftIsoDate('2026-12-31', 1), '2027-01-01');
});

test('buildQuickJumpDays generates 7-day rolling window with exact submission and pending counts', () => {
  const subs = [
    makeSub({ id: '1', attendanceDate: '2026-12-19', building: 'A01', contractorId: 'c1', status: 'Submitted' }),
    makeSub({ id: '2', attendanceDate: '2026-12-19', building: 'A02', contractorId: 'c1', status: 'HR Approved' }),
    makeSub({ id: '3', attendanceDate: '2026-12-16', building: 'C01', contractorId: 'c2', status: 'Returned' }),
  ];

  const days = buildQuickJumpDays('2026-12-19', '2026-12-19', subs, 7);
  assert.equal(days.length, 7);
  assert.equal(days[0].iso, '2026-12-13');
  assert.equal(days[6].iso, '2026-12-19');
  assert.equal(days[6].label, 'Today');
  assert.equal(days[6].submissionCount, 2);
  assert.equal(days[6].pendingCount, 1);
  assert.equal(days[5].label, 'Yesterday');
  assert.equal(days[3].iso, '2026-12-16');
  assert.equal(days[3].submissionCount, 1);
  assert.equal(days[3].pendingCount, 1);
});

test('filterDlrSubmissions filters by session, building, contractor, status, and keyword', () => {
  const subs = [
    makeSub({ id: '1', attendanceDate: '2026-12-18', building: 'A01', contractorId: 'c1', session: 'Morning', status: 'Verified', engineerRemarks: 'Grano bay clear' }),
    makeSub({ id: '2', attendanceDate: '2026-12-18', building: 'A02', contractorId: 'c2', session: 'Evening', status: 'Submitted', engineerRemarks: 'Night slab' }),
    makeSub({ id: '3', attendanceDate: '2026-12-18', building: 'A01', contractorId: 'c2', session: 'Morning', status: 'Returned', labourIds: ['lb_99'] }),
  ];
  const cMap = new Map([
    ['c1', 'Alpha Civil Works'],
    ['c2', 'Metro Infra Builders'],
  ]);
  const lMap = new Map([['lb_99', 'LBR-099 Murugan Mason']]);

  assert.equal(filterDlrSubmissions(subs, DEFAULT_DLR_FILTERS, cMap, lMap).length, 3);
  assert.deepEqual(
    filterDlrSubmissions(subs, { ...DEFAULT_DLR_FILTERS, building: 'A01', status: 'Verified' }, cMap, lMap).map((s) => s.id),
    ['1']
  );
  assert.deepEqual(
    filterDlrSubmissions(subs, { ...DEFAULT_DLR_FILTERS, session: 'Evening' }, cMap, lMap).map((s) => s.id),
    ['2']
  );
  assert.deepEqual(
    filterDlrSubmissions(subs, { ...DEFAULT_DLR_FILTERS, searchQuery: 'murugan' }, cMap, lMap).map((s) => s.id),
    ['3']
  );
  assert.deepEqual(
    filterDlrSubmissions(subs, { ...DEFAULT_DLR_FILTERS, contractorId: 'c1', searchQuery: 'grano' }, cMap, lMap).map((s) => s.id),
    ['1']
  );
});

test('filterEarlyExits scopes by building, contractor, and search query', () => {
  const exits: EarlyExitEvent[] = [
    {
      id: 'ex1',
      attendanceDate: '2026-12-18',
      labourId: 'lb_1',
      contractorId: 'c1',
      building: 'A02',
      exitTime: '14:00',
      returnTime: '',
      reason: 'Medical reason',
      recordedBy: 'Ravi',
      recordedByRole: 'Site Engineer',
      corroboration: 'Gate Verified',
      approvalStatus: 'Pending',
      remarks: 'Clinic visit',
      createdAt: '2026-12-18T14:00:00Z',
    },
    {
      id: 'ex2',
      attendanceDate: '2026-12-18',
      labourId: 'lb_2',
      contractorId: 'c2',
      building: 'C03',
      exitTime: '15:30',
      returnTime: '16:30',
      reason: 'Personal work',
      recordedBy: 'Ravi',
      recordedByRole: 'Site Engineer',
      corroboration: 'Authorized Manual',
      approvalStatus: 'Approved',
      remarks: '',
      createdAt: '2026-12-18T15:30:00Z',
    },
  ];
  const cMap = new Map([['c1', 'Alpha'], ['c2', 'Beta']]);
  assert.deepEqual(
    filterEarlyExits(exits, { ...DEFAULT_DLR_FILTERS, searchQuery: 'clinic' }, cMap).map((e) => e.id),
    ['ex1']
  );
  assert.deepEqual(
    filterEarlyExits(exits, { ...DEFAULT_DLR_FILTERS, building: 'C03' }, cMap).map((e) => e.id),
    ['ex2']
  );
});

test('countActiveDlrFilters and getRecentSubmissionDates compute accurately', () => {
  assert.equal(countActiveDlrFilters(DEFAULT_DLR_FILTERS), 0);
  assert.equal(
    countActiveDlrFilters({
      ...DEFAULT_DLR_FILTERS,
      building: 'A04',
      status: 'Submitted',
      searchQuery: '  mason ',
    }),
    3
  );

  const recent = getRecentSubmissionDates(
    [
      makeSub({ id: '1', attendanceDate: '2026-12-10', building: 'A01', contractorId: 'c1' }),
      makeSub({ id: '2', attendanceDate: '2026-12-18', building: 'A01', contractorId: 'c1' }),
      makeSub({ id: '3', attendanceDate: '2026-12-18', building: 'A02', contractorId: 'c1' }),
      makeSub({ id: '4', attendanceDate: '2026-12-15', building: 'C02', contractorId: 'c1' }),
    ],
    2
  );
  assert.deepEqual(recent, [
    { date: '2026-12-18', count: 2 },
    { date: '2026-12-15', count: 1 },
  ]);
});
