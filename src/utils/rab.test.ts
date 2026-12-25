import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { INITIAL_ATTENDANCE_STATE } from '../data/cleanConfig';
import type { RabBill } from '../types/rab';
import type { ReportEntry } from '../types/reports';
import {
  GRID_PLOT,
  buildLinkedRabLineItems,
  computeMeasurementRowNetQty,
  computeRabFinancialSummary,
  computeSignatureDigest,
  detectCandidateNmrRateOverlap,
  detectNmrRateGridOverlap,
  doGridBoundsOverlap,
  findGridConflicts,
  getLockedGridsForScope,
  getNextRabBillNumber,
  getRabBillOverlapConflicts,
  gridBoundsToCode,
  gridBoundsToPixelRect,
  normalizeFloorLevelKey,
  parseGridCodeToBounds,
  parseGridRefTokens,
  pixelRectToGridBounds,
  summarizeMeasurementSheet,
} from './rab';

describe('Grid notation & coordinate mapping', () => {
  it('formats and parses structural grid codes round-trip', () => {
    const bounds = { colStart: 11, colEnd: 12, rowStart: 2, rowEnd: 3 };
    const code = gridBoundsToCode(bounds);
    assert.equal(code, '11-12/C-D');
    assert.deepEqual(parseGridCodeToBounds(code), bounds);
    assert.deepEqual(parseGridCodeToBounds('5-6/F-G'), {
      colStart: 5,
      colEnd: 6,
      rowStart: 5,
      rowEnd: 6,
    });
    assert.deepEqual(parseGridCodeToBounds('C-D/11-12'), bounds);
  });

  it('maps pixel drag rectangles to snapped grid cells cleanly', () => {
    const target = { colStart: 5, colEnd: 6, rowStart: 5, rowEnd: 6 };
    const rect = gridBoundsToPixelRect(target);
    assert.ok(rect.x >= GRID_PLOT.x && rect.w > 0 && rect.h > 0);
    // Shrink slightly inward to avoid floating-point border rounding
    const detected = pixelRectToGridBounds({
      x: rect.x + 2,
      y: rect.y + 2,
      w: rect.w - 4,
      h: rect.h - 4,
    });
    assert.deepEqual(detected, target);
    assert.equal(gridBoundsToCode(detected), '5-6/F-G');
  });
});

describe('Work-wise anti-duplicate grid lock across bills', () => {
  const rab01Plaster: RabBill = {
    id: 'bill_1',
    billNumber: 'RAB-01',
    billType: 'RATE',
    contractorId: 'c1',
    contractorName: 'Apex Civil',
    building: 'A01',
    floorLevel: 'Ground Floor',
    workType: 'Plastering',
    periodFrom: '2026-12-01',
    periodTo: '2026-12-15',
    billDate: '2026-12-16',
    status: 'Certified',
    retentionPct: 5,
    gstPct: 18,
    advanceRecovery: 0,
    otherDeductions: 0,
    drawingNotes: 'Ground floor plastering complete',
    measurementSheet: [],
    lineItems: [
      {
        id: 'li_1',
        sourceType: 'DPR_QTY',
        workType: 'Plastering',
        building: 'A01',
        description: 'Internal Plastering 12mm',
        unit: 'sqm',
        previousQty: 0,
        currentQty: 200,
        rate: 180,
        linkedGridIds: ['g1'],
        notes: '',
      },
    ],
    markedGrids: [
      {
        id: 'g1',
        rabBillId: 'bill_1',
        rabBillNumber: 'RAB-01',
        building: 'A01',
        workType: 'Plastering',
        gridCode: '11-12/C-D',
        bounds: { colStart: 11, colEnd: 12, rowStart: 2, rowEnd: 3 },
        pixelRect: { x: 660, y: 164, w: 117, h: 112 },
        notes: 'Completed',
        markedBy: 'QS',
        markedAt: '2026-12-16T10:00:00.000Z',
      },
    ],
    createdBy: 'QS',
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
  };

  it('detects overlapping grid cells as duplicate within same building & work type', () => {
    assert.equal(
      doGridBoundsOverlap(
        { colStart: 11, colEnd: 12, rowStart: 2, rowEnd: 3 },
        { colStart: 12, colEnd: 13, rowStart: 3, rowEnd: 4 }
      ),
      true
    );
    assert.equal(
      doGridBoundsOverlap(
        { colStart: 11, colEnd: 12, rowStart: 2, rowEnd: 3 },
        { colStart: 5, colEnd: 6, rowStart: 5, rowEnd: 6 }
      ),
      false
    );

    const lockedPlaster = getLockedGridsForScope([rab01Plaster], 'bill_2', 'A01', 'Plastering');
    assert.equal(lockedPlaster.length, 1);

    const conflict = findGridConflicts(
      { bounds: { colStart: 11, colEnd: 11, rowStart: 2, rowEnd: 2 }, gridCode: '11/C' },
      lockedPlaster
    );
    assert.equal(conflict.priorConflicts.length, 1);
    assert.equal(conflict.priorConflicts[0].rabBillNumber, 'RAB-01');
  });

  it('allows marking the same grid for a different work type or building', () => {
    const lockedPainting = getLockedGridsForScope([rab01Plaster], 'bill_2', 'A01', 'Painting');
    assert.equal(lockedPainting.length, 0);

    const lockedOtherBuilding = getLockedGridsForScope([rab01Plaster], 'bill_2', 'A02', 'Plastering');
    assert.equal(lockedOtherBuilding.length, 0);

    const lockedLevel1 = getLockedGridsForScope([rab01Plaster], 'bill_2', 'A01', 'Plastering', 'Level 1');
    assert.equal(lockedLevel1.length, 0);

    const lockedGround = getLockedGridsForScope([rab01Plaster], 'bill_2', 'A01', 'Plastering', 'Ground Floor');
    assert.equal(lockedGround.length, 1);
  });

  it('generates sequential bill numbers', () => {
    assert.equal(getNextRabBillNumber([]), 'RAB-01');
    assert.equal(getNextRabBillNumber([rab01Plaster]), 'RAB-02');
  });

  it('computes measurement sheet Net Qty, digital signature digests, and NMR vs RATE overlap warnings', () => {
    const rowNet = computeMeasurementRowNetQty({
      nos: 2,
      length: 5,
      breadth: 1,
      height: 3.2,
      deductions: 4,
    });
    assert.equal(rowNet, 28);

    const sheetSummary = summarizeMeasurementSheet([
      {
        id: 'm1',
        floorLevel: 'Ground Floor',
        gridRef: '11-12/C-D',
        locationDesc: 'East Partition',
        unit: 'sqm',
        nos: 2,
        length: 5,
        breadth: 1,
        height: 3.2,
        deductions: 4,
        netQty: 28,
        remarks: '',
      },
    ]);
    assert.equal(sheetSummary.totalRows, 1);
    assert.equal(sheetSummary.totalNetQty, 28);

    const digest1 = computeSignatureDigest(rab01Plaster);
    const digest2 = computeSignatureDigest({ ...rab01Plaster, drawingNotes: 'Tampered note' });
    assert.match(digest1, /^EKK-SIG-[0-9A-F]{16}$/);
    assert.notEqual(digest1, digest2);

    const overlaps = detectNmrRateGridOverlap(
      [
        {
          id: 'dlr_nmr_1',
          attendanceDate: '2026-12-16',
          session: 'Morning',
          contractorId: 'c1',
          building: 'A01',
          floorLevel: 'Ground Floor',
          gridRef: '11/C',
          workBillingMode: 'NMR',
          workActivity: 'Chipping',
          shiftId: 'sh1',
          labourIds: ['l1'],
          marks: {},
          hasGroupPhoto: true,
          submittedBy: 'Eng',
          submittedByRole: 'Site Engineer',
          submittedAt: '2026-12-16T08:45:00Z',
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
      ],
      [rab01Plaster],
      new Map([['c1', 'Apex Civil']])
    );
    assert.equal(overlaps.length, 1);
    assert.equal(overlaps[0].conflictingBillNumber, 'RAB-01');
  });
});

describe('DLR/DPR linking & RAB financial summary waterfall', () => {
  it('links approved DLR NMR hours, matched DPR quantities, and previous certified qty', () => {
    const state = {
      ...INITIAL_ATTENDANCE_STATE,
      contractors: [
        {
          id: 'c1',
          contractorCode: 'CON-01',
          name: 'Apex Civil Works',
          contactPerson: 'Raj',
          phone: '9999999999',
          contractRef: 'WO-01',
          active: true,
          portalEnabled: true,
        },
      ],
      labourers: [
        {
          id: 'l1',
          labourCode: 'LAB-01',
          name: 'Ramesh',
          contractorId: 'c1',
          category: 'Skilled' as const,
          designation: 'Mason',
          joiningDate: '2026-11-01',
          hasReferencePhoto: false,
          active: true,
        },
      ],
      nmrRates: [
        {
          id: 'r1',
          contractorId: 'c1',
          designation: 'Mason',
          category: 'Skilled' as const,
          hourlyRate: 120,
          effectiveFrom: '2026-12-01',
          createdBy: 'QS',
          active: true,
        },
      ],
      dlrSubmissions: [
        {
          id: 's1',
          attendanceDate: '2026-12-10',
          session: 'Morning' as const,
          contractorId: 'c1',
          building: 'A01' as const,
          shiftId: 'shift_day_general',
          labourIds: ['l1'],
          marks: {
            l1: {
              labourId: 'l1',
              verificationStatus: 'Present' as const,
              remarks: '',
              inTime: '08:00',
              outTime: '17:00',
              approvedHours: 8,
            },
          },
          hasGroupPhoto: true,
          submittedBy: 'Raj',
          submittedByRole: 'Subcontractor' as const,
          submittedAt: '2026-12-10T08:30:00Z',
          isLate: false,
          status: 'HR Approved' as const,
          verifiedBy: 'Eng1',
          verifiedAt: '2026-12-10T09:15:00Z',
          engineerRemarks: '',
          hrApprovedBy: 'HR1',
          hrApprovedAt: '2026-12-10T09:45:00Z',
          hrRemarks: '',
          correctionReason: '',
        },
      ],
    };

    const reports: ReportEntry[] = [
      {
        id: 'rep_1',
        ownerId: 'u1',
        reportType: 'DPR',
        reportDate: '2026-12-10',
        building: 'A01',
        workPackage: 'Internal Plastering 12mm',
        subcontractor: 'Apex Civil Works',
        trade: 'Plastering',
        plannedWorkers: 6,
        actualWorkers: 6,
        plannedOutput: 120,
        actualOutput: 100,
        yesterdayOutput: 0,
        unit: 'sqm',
        productivityPct: 83.33,
        yesterdayProductivityPct: 0,
        delayDays: 0,
        delayReason: '',
        status: 'At Risk',
        notes: '',
        rawOcrText: '',
        createdAt: '2026-12-10T18:00:00Z',
        updatedAt: '2026-12-10T18:00:00Z',
      },
    ];

    const linked = buildLinkedRabLineItems({
      attendanceState: state,
      reports,
      existingBills: [],
      currentBillId: 'bill_new',
      contractorId: 'c1',
      contractorName: 'Apex Civil Works',
      building: 'A01',
      workType: 'Plastering',
      periodFrom: '2026-12-01',
      periodTo: '2026-12-15',
    });

    assert.equal(linked.approvedDlrHours, 8);
    assert.equal(linked.matchedDprCount, 1);
    assert.equal(linked.items.length, 2);

    const bill: RabBill = {
      id: 'bill_new',
      billNumber: 'RAB-01',
      billType: 'RATE',
      contractorId: 'c1',
      contractorName: 'Apex Civil Works',
      building: 'A01',
      floorLevel: 'Ground Floor',
      workType: 'Plastering',
      periodFrom: '2026-12-01',
      periodTo: '2026-12-15',
      billDate: '2026-12-16',
      status: 'Draft',
      retentionPct: 5,
      gstPct: 18,
      advanceRecovery: 1000,
      otherDeductions: 0,
      drawingNotes: '',
      lineItems: linked.items.map((it) =>
        it.sourceType === 'DPR_QTY' ? { ...it, rate: 200 } : it
      ),
      markedGrids: [],
      measurementSheet: [],
      createdBy: 'QS',
      createdAt: '2026-12-16T00:00:00Z',
      updatedAt: '2026-12-16T00:00:00Z',
    };

    const summary = computeRabFinancialSummary(bill);
    // DLR: 8 * 120 = 960; DPR: 100 * 200 = 20000; Gross = 20960
    assert.equal(summary.currentDlrAmount, 960);
    assert.equal(summary.currentDprAmount, 20000);
    assert.equal(summary.currentGrossAmount, 20960);
    // Retention 5% = 1048; Taxable = 19912; GST 18% = 3584.16; Total = 23496.16; Less 1000 = 22496.16
    assert.equal(summary.retentionAmount, 1048);
    assert.equal(summary.taxableAmount, 19912);
    assert.equal(summary.gstAmount, 3584.16);
    assert.equal(summary.netPayable, 22496.16);
  });
});

describe('Automatic Cross-Check: NMR DLR vs RATE RAB drawings', () => {
  const rateBill: RabBill = {
    id: 'rab_rate_a01',
    billNumber: 'RAB-04',
    billType: 'RATE',
    contractorId: 'c1',
    contractorName: 'Apex Civil Works',
    building: 'A01',
    floorLevel: 'Level 1',
    workType: 'Shuttering',
    periodFrom: '2026-12-01',
    periodTo: '2026-12-15',
    billDate: '2026-12-16',
    status: 'Engineer Signed',
    retentionPct: 5,
    gstPct: 18,
    advanceRecovery: 0,
    otherDeductions: 0,
    drawingNotes: '',
    lineItems: [],
    markedGrids: [
      {
        id: 'g_a01_l1',
        gridCode: '5-6/F-G',
        bounds: { colStart: 5, colEnd: 6, rowStart: 5, rowEnd: 6 },
        pixelRect: { x: 0, y: 0, w: 100, h: 100 },
        notes: 'Shuttering area marked',
        building: 'A01',
        floorLevel: 'Level 1',
        workType: 'Shuttering',
        rabBillId: 'rab_rate_a01',
        rabBillNumber: 'RAB-04',
        markedBy: 'Site Engineer',
        markedAt: '2026-12-15T10:00:00Z',
      },
    ],
    measurementSheet: [],
    createdBy: 'Site Engineer',
    createdAt: '2026-12-15T10:00:00Z',
    updatedAt: '2026-12-15T10:00:00Z',
  };

  it('normalizes floor aliases and parses messy multi-grid references', () => {
    assert.equal(normalizeFloorLevelKey('Ground'), normalizeFloorLevelKey('Ground Floor'));
    assert.equal(normalizeFloorLevelKey('L1'), normalizeFloorLevelKey('Level 1'));
    assert.equal(
      normalizeFloorLevelKey('Basement'),
      normalizeFloorLevelKey('Foundation / Basement')
    );
    assert.notEqual(normalizeFloorLevelKey('Level 1'), normalizeFloorLevelKey('Level 2'));

    const tokens = parseGridRefTokens('Grid 2/A, 5-6 / F-G; F-G/6-7');
    assert.equal(tokens.length, 3);
    assert.equal(tokens[0].normCode, '2/A');
    assert.equal(tokens[1].normCode, '5-6/F-G');
    assert.deepEqual(tokens[2].bounds, { colStart: 6, colEnd: 7, rowStart: 5, rowEnd: 6 });
  });

  it('flags NMR DLR overlapping RATE drawing across floor alias and flags sameContractor', () => {
    const conflicts = detectNmrRateGridOverlap(
      [
        {
          id: 'dlr_hit_same',
          attendanceDate: '2026-12-20',
          session: 'Morning',
          contractorId: 'c1',
          building: 'A01',
          shiftId: 'shift_day_gen',
          labourIds: ['l1'],
          marks: {},
          hasGroupPhoto: true,
          submittedBy: 'Foreman',
          submittedByRole: 'Foreman',
          submittedAt: '2026-12-20T08:00:00Z',
          isLate: false,
          status: 'Submitted',
          verifiedBy: '',
          verifiedAt: '',
          engineerRemarks: '',
          hrApprovedBy: '',
          hrApprovedAt: '',
          hrRemarks: '',
          correctionReason: '',
          floorLevel: 'L1',
          gridRef: 'Grid 2/A, 6 / F',
          workBillingMode: 'NMR',
          workActivity: 'Chipping',
        },
        {
          id: 'dlr_diff_floor',
          attendanceDate: '2026-12-20',
          session: 'Morning',
          contractorId: 'c1',
          building: 'A01',
          shiftId: 'shift_day_gen',
          labourIds: ['l2'],
          marks: {},
          hasGroupPhoto: true,
          submittedBy: 'Foreman',
          submittedByRole: 'Foreman',
          submittedAt: '2026-12-20T08:00:00Z',
          isLate: false,
          status: 'Submitted',
          verifiedBy: '',
          verifiedAt: '',
          engineerRemarks: '',
          hrApprovedBy: '',
          hrApprovedAt: '',
          hrRemarks: '',
          correctionReason: '',
          floorLevel: 'Level 2',
          gridRef: '5-6/F-G',
          workBillingMode: 'NMR',
          workActivity: 'Chipping',
        },
        {
          id: 'dlr_rate_mode',
          attendanceDate: '2026-12-20',
          session: 'Morning',
          contractorId: 'c1',
          building: 'A01',
          shiftId: 'shift_day_gen',
          labourIds: ['l3'],
          marks: {},
          hasGroupPhoto: true,
          submittedBy: 'Foreman',
          submittedByRole: 'Foreman',
          submittedAt: '2026-12-20T08:00:00Z',
          isLate: false,
          status: 'Submitted',
          verifiedBy: '',
          verifiedAt: '',
          engineerRemarks: '',
          hrApprovedBy: '',
          hrApprovedAt: '',
          hrRemarks: '',
          correctionReason: '',
          floorLevel: 'Level 1',
          gridRef: '5-6/F-G',
          workBillingMode: 'RATE',
          workActivity: 'Shuttering',
        },
        {
          id: 'dlr_rejected',
          attendanceDate: '2026-12-20',
          session: 'Morning',
          contractorId: 'c2',
          building: 'A01',
          shiftId: 'shift_day_gen',
          labourIds: ['l4'],
          marks: {},
          hasGroupPhoto: true,
          submittedBy: 'Foreman',
          submittedByRole: 'Foreman',
          submittedAt: '2026-12-20T08:00:00Z',
          isLate: false,
          status: 'Rejected',
          verifiedBy: '',
          verifiedAt: '',
          engineerRemarks: '',
          hrApprovedBy: '',
          hrApprovedAt: '',
          hrRemarks: '',
          correctionReason: '',
          floorLevel: 'Level 1',
          gridRef: '5-6/F-G',
          workBillingMode: 'NMR',
          workActivity: 'Mason Work',
        },
      ],
      [rateBill],
      new Map([['c1', 'Apex Civil Works']])
    );

    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].dlrId, 'dlr_hit_same');
    assert.equal(conflicts[0].conflictingBillId, 'rab_rate_a01');
    assert.equal(conflicts[0].conflictingBillNumber, 'RAB-04');
    assert.equal(conflicts[0].sameContractor, true);
    assert.match(conflicts[0].message, /SAME subcontractor/);

    const scopedRate = getRabBillOverlapConflicts(conflicts, rateBill);
    assert.equal(scopedRate.length, 1);

    const otherBill: RabBill = { ...rateBill, id: 'rab_other', billNumber: 'RAB-05' };
    assert.equal(getRabBillOverlapConflicts(conflicts, otherBill).length, 0);
  });

  it('supports live pre-submit candidate detection in DLR allocation form', () => {
    const preview = detectCandidateNmrRateOverlap(
      {
        attendanceDate: '2026-12-20',
        session: 'Morning',
        building: 'A01',
        floorLevel: 'Level 1',
        gridRef: 'F-G/5-6',
        workBillingMode: 'NMR',
        workActivity: 'Mason Work',
        contractorId: 'c9',
        contractorName: 'Beta Masonry',
      },
      [rateBill]
    );
    assert.equal(preview.length, 1);
    assert.equal(preview[0].sameContractor, false);
    assert.equal(preview[0].conflictingBillNumber, 'RAB-04');
    assert.match(preview[0].message, /Beta Masonry vs Apex Civil Works/);

    // RATE mode candidate does not trigger NMR-vs-RATE overlap warning
    const ratePreview = detectCandidateNmrRateOverlap(
      {
        attendanceDate: '2026-12-20',
        building: 'A01',
        floorLevel: 'Level 1',
        gridRef: '5-6/F-G',
        workBillingMode: 'RATE',
        contractorId: 'c1',
      },
      [rateBill]
    );
    assert.equal(ratePreview.length, 0);
  });
});
