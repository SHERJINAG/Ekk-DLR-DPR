import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildShiftLocationPresets,
  findYesterdayJobs,
  formatTapGridCode,
  formatWorkSummary,
  getPreviousIsoDate,
  isCellInGridBounds,
  isMaterialShiftingActivity,
  parseTapGridCode,
} from './workEntryHelpers';
import type { DlrSubmission } from '../types/attendance';

function makeDlr(partial: Partial<DlrSubmission>): DlrSubmission {
  return {
    id: partial.id ?? 'dlr_1',
    attendanceDate: partial.attendanceDate ?? '2026-12-23',
    session: partial.session ?? 'Evening',
    contractorId: partial.contractorId ?? 'cnt_1',
    building: partial.building ?? 'A01',
    shiftId: 'shift_day_gen',
    labourIds: partial.labourIds ?? ['l1', 'l2'],
    marks: {},
    hasGroupPhoto: true,
    submittedBy: 'Engineer',
    submittedByRole: 'Site Engineer',
    submittedAt: partial.submittedAt ?? '2026-12-23T17:30:00.000Z',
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

test('formatTapGridCode formats single and range cells cleanly', () => {
  assert.equal(formatTapGridCode([]), '');
  assert.equal(formatTapGridCode([{ col: 4, row: 1 }]), '4/B');
  assert.equal(
    formatTapGridCode([
      { col: 5, row: 3 },
      { col: 6, row: 5 },
    ]),
    '5-6/D-F'
  );
  // Order independent
  assert.equal(
    formatTapGridCode([
      { col: 8, row: 4 },
      { col: 6, row: 2 },
    ]),
    '6-8/C-E'
  );
});

test('parseTapGridCode and isCellInGridBounds round-trip correctly', () => {
  const bounds = parseTapGridCode('5-6/C-E');
  assert.deepEqual(bounds, { colStart: 5, colEnd: 6, rowStart: 2, rowEnd: 4 });
  assert.equal(isCellInGridBounds(5, 3, bounds), true);
  assert.equal(isCellInGridBounds(6, 4, bounds), true);
  assert.equal(isCellInGridBounds(4, 3, bounds), false);
  assert.equal(isCellInGridBounds(5, 5, bounds), false);

  const single = parseTapGridCode('2/A');
  assert.deepEqual(single, { colStart: 2, colEnd: 2, rowStart: 0, rowEnd: 0 });
  assert.equal(parseTapGridCode('invalid'), null);
});

test('formatWorkSummary builds concise readable strings for regular work and material shifting', () => {
  assert.equal(
    formatWorkSummary({
      workActivity: 'Shuttering',
      workOutputQty: 35,
      workOutputUnit: 'sqm',
      building: 'A01',
      floorLevel: 'Level 2',
      gridRef: '5-6/C-D',
    }),
    'Shuttering · 35 sqm · A01 Level 2 · Grid 5-6/C-D'
  );

  assert.equal(
    formatWorkSummary({
      workActivity: 'Material Shifting',
      materialShift: {
        fromLocation: 'Yard',
        toLocation: 'A02 L2',
        materialName: 'Cement Bags',
        qty: 120,
        unit: 'bags',
        method: 'Lift',
      },
    }),
    'Material Shifting · Cement Bags · 120 bags · Yard → A02 L2 (Lift)'
  );

  assert.equal(isMaterialShiftingActivity('material shifting'), true);
  assert.equal(isMaterialShiftingActivity('Shuttering'), false);
  assert.equal(formatWorkSummary({}), '');
});

test('buildShiftLocationPresets includes base site hubs and active building shortcuts', () => {
  const chips = buildShiftLocationPresets(['A01', 'A02', 'A03'], 'A02', 'Level 4');
  assert.ok(chips.includes('Yard'));
  assert.ok(chips.includes('Store'));
  assert.ok(chips.includes('A02 L4'));
  assert.ok(chips.includes('A02 GF'));
  assert.ok(chips.includes('A01 GF'));
  assert.equal(new Set(chips).size, chips.length);
});

test('getPreviousIsoDate handles month and year boundaries cleanly', () => {
  assert.equal(getPreviousIsoDate('2026-12-24'), '2026-12-23');
  assert.equal(getPreviousIsoDate('2026-01-01'), '2025-12-31');
  assert.equal(getPreviousIsoDate('2026-03-01'), '2026-02-28');
});

test('findYesterdayJobs returns deduplicated jobs from previous active day and respects scope', () => {
  const subs: DlrSubmission[] = [
    makeDlr({
      id: 'old_1',
      attendanceDate: '2026-12-21',
      workActivity: 'Chipping',
      building: 'A01',
      contractorId: 'cnt_1',
    }),
    makeDlr({
      id: 'y_1',
      attendanceDate: '2026-12-23',
      workActivity: 'Shuttering',
      floorLevel: 'Level 2',
      gridRef: '3-4/A-B',
      workOutputQty: 25,
      workOutputUnit: 'sqm',
      building: 'A01',
      contractorId: 'cnt_1',
      submittedAt: '2026-12-23T17:00:00Z',
    }),
    makeDlr({
      id: 'y_1_dup',
      attendanceDate: '2026-12-23',
      workActivity: 'Shuttering',
      floorLevel: 'Level 2',
      gridRef: '3-4/A-B',
      workOutputQty: 25,
      workOutputUnit: 'sqm',
      building: 'A01',
      contractorId: 'cnt_1',
      submittedAt: '2026-12-23T09:00:00Z',
    }),
    makeDlr({
      id: 'y_2',
      attendanceDate: '2026-12-23',
      workActivity: 'Material Shifting',
      building: 'A01',
      contractorId: 'cnt_1',
      materialShift: {
        fromLocation: 'Yard',
        toLocation: 'A01 L2',
        materialName: 'Cement Bags',
        qty: 80,
        unit: 'bags',
        method: 'Lift',
      },
      submittedAt: '2026-12-23T18:00:00Z',
    }),
    makeDlr({
      id: 'other_cnt',
      attendanceDate: '2026-12-23',
      workActivity: 'Plastering',
      building: 'A02',
      contractorId: 'cnt_2',
    }),
  ];

  const scoped = findYesterdayJobs(subs, '2026-12-24', { contractorId: 'cnt_1', building: 'A01' });
  assert.equal(scoped.length, 2);
  assert.equal(scoped[0].workActivity, 'Material Shifting');
  assert.equal(scoped[1].workActivity, 'Shuttering');
  assert.match(scoped[0].workSummary, /Cement Bags/);
  assert.match(scoped[1].workSummary, /Grid 3-4\/A-B/);

  // Falls back to most recent prior day when exact yesterday has no rows
  const fallback = findYesterdayJobs(subs.filter((s) => s.id === 'old_1'), '2026-12-24', {
    contractorId: 'cnt_1',
  });
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].sourceDate, '2026-12-21');
});
