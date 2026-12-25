import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildPhotoWatermarkLines,
  classifyGpsFailure,
  findMatchingMorningSubmission,
  groupContractorsInBuilding,
  summarizeBuildingsForVerification,
} from './dlrFieldHelpers.ts';
import type { DlrSubmission, LabourMaster } from '../types/attendance.ts';

function makeSub(overrides: Partial<DlrSubmission>): DlrSubmission {
  return {
    id: overrides.id ?? 'dlr_1',
    attendanceDate: overrides.attendanceDate ?? '2026-12-20',
    session: overrides.session ?? 'Morning',
    contractorId: overrides.contractorId ?? 'cnt_1',
    building: overrides.building ?? 'A01',
    shiftId: overrides.shiftId ?? 'shift_day_gen',
    labourIds: overrides.labourIds ?? ['lb_1'],
    marks: overrides.marks ?? {},
    photoKey: 'p1',
    hasGroupPhoto: true,
    submittedBy: 'Suman',
    submittedByRole: 'Subcontractor',
    submittedAt: overrides.submittedAt ?? '2026-12-20T03:00:00.000Z',
    isLate: false,
    status: overrides.status ?? 'Submitted',
    verifiedBy: '',
    verifiedAt: '',
    engineerRemarks: '',
    hrApprovedBy: '',
    hrApprovedAt: '',
    hrRemarks: '',
    correctionReason: '',
  };
}

describe('classifyGpsFailure', () => {
  it('flags insecure context clearly', () => {
    const res = classifyGpsFailure({
      errorCode: 1,
      inIframe: false,
      isSecureContext: false,
    });
    assert.equal(res.code, 'insecure_context');
    assert.equal(res.suggestOpenFullTab, false);
  });

  it('detects iframe permissions-policy block and suggests opening full tab', () => {
    const res = classifyGpsFailure({
      errorCode: 1,
      errorMessage: 'Geolocation has been disabled in this document by permissions policy.',
      inIframe: true,
      isSecureContext: true,
      permissionState: 'prompt',
    });
    assert.equal(res.code, 'iframe_blocked');
    assert.equal(res.suggestOpenFullTab, true);
  });

  it('detects browser permission denied outside iframe', () => {
    const res = classifyGpsFailure({
      errorCode: 1,
      errorMessage: 'User denied Geolocation',
      inIframe: false,
      isSecureContext: true,
      permissionState: 'denied',
    });
    assert.equal(res.code, 'permission_denied');
    assert.equal(res.suggestOpenFullTab, false);
  });

  it('handles timeout gracefully', () => {
    const res = classifyGpsFailure({
      errorCode: 3,
      inIframe: false,
      isSecureContext: true,
    });
    assert.equal(res.code, 'timeout');
  });
});

describe('buildPhotoWatermarkLines', () => {
  it('formats IN-TIME/OUT-TIME watermark with GPS coords and geofence status', () => {
    const lines = buildPhotoWatermarkLines({
      projectName: 'EKK Foxconn',
      building: 'A02',
      session: 'Morning',
      attendanceDate: '2026-12-20',
      localTimeText: '08:15:22',
      contractorName: 'Suman Devi',
      workerCount: 12,
      floorLevel: '1st Floor',
      gridRef: '5-6/F-G',
      lat: 12.97161,
      lng: 79.96123,
      geofenceStatus: 'Inside',
      distanceMeters: 42,
      accuracyMeters: 15,
      frameIndex: 1,
      maxFrames: 10,
    });
    assert.equal(lines.length, 3);
    assert.match(lines[0], /BLDG A02 · IN-TIME \(AM\) · PHOTO 1\/10/);
    assert.match(lines[1], /Suman Devi · 12 LABOURERS · 1st Floor · GRID 5-6\/F-G/);
    assert.match(lines[2], /12\.97161, 79\.96123 · INSIDE · 42m from center \(±15m\)/);
  });

  it('shows clear OUT-TIME label and Poor GPS note when coordinates are unavailable', () => {
    const lines = buildPhotoWatermarkLines({
      projectName: 'EKK Foxconn',
      building: 'A01',
      session: 'Evening',
      attendanceDate: '2026-12-20',
      localTimeText: '18:05:00',
      contractorName: 'Apex Crew',
      workerCount: 4,
      frameIndex: 2,
      maxFrames: 10,
    });
    assert.match(lines[0], /OUT-TIME \(PM\)/);
    assert.match(lines[2], /Poor GPS/i);
  });
});

describe('findMatchingMorningSubmission', () => {
  it('returns the latest matching Morning submission for the contractor and building', () => {
    const subs = [
      makeSub({ id: 'old_am', session: 'Morning', building: 'A01', contractorId: 'c1', submittedAt: '2026-12-20T02:30:00Z' }),
      makeSub({ id: 'new_am', session: 'Morning', building: 'A01', contractorId: 'c1', submittedAt: '2026-12-20T03:15:00Z' }),
      makeSub({ id: 'pm_sub', session: 'Evening', building: 'A01', contractorId: 'c1', submittedAt: '2026-12-20T12:00:00Z' }),
      makeSub({ id: 'other_bldg', session: 'Morning', building: 'A02', contractorId: 'c1', submittedAt: '2026-12-20T04:00:00Z' }),
    ];
    assert.equal(findMatchingMorningSubmission(subs, '2026-12-20', 'c1', 'A01')?.id, 'new_am');
    assert.equal(findMatchingMorningSubmission(subs, '2026-12-20', 'c1', 'A04'), null);
  });
});

describe('Engineer 3-step verification grouping', () => {
  it('summarizes buildings and groups subcontractors with NMR/RATE counts and AM/PM pairs', () => {
    const subs = [
      makeSub({ id: 'am_1', building: 'A01', contractorId: 'c1', session: 'Morning', labourIds: ['l1', 'l2'], status: 'Submitted' }),
      makeSub({ id: 'pm_1', building: 'A01', contractorId: 'c1', session: 'Evening', labourIds: ['l1', 'l2'], status: 'Submitted' }),
      makeSub({ id: 'am_2', building: 'A02', contractorId: 'c2', session: 'Morning', labourIds: ['l3'], status: 'Verified' }),
    ];
    const overlaps = new Map<string, unknown[]>([['am_1', [{ message: 'overlap' }]]]);
    const buildings = summarizeBuildingsForVerification(subs, ['A01', 'A02', 'A04'], overlaps);
    assert.equal(buildings[0].building, 'A01');
    assert.equal(buildings[0].pendingCount, 2);
    assert.equal(buildings[0].workerCount, 2);
    assert.equal(buildings[0].overlapCount, 1);
    assert.equal(buildings[2].building, 'A04');
    assert.equal(buildings[2].submissionCount, 0);

    const labourMap = new Map<string, LabourMaster>([
      ['l1', { id: 'l1', labourCode: 'L1', name: 'One', contractorId: 'c1', category: 'Skilled', designation: 'Mason', billingType: 'NMR', joiningDate: '2026-12-01', hasReferencePhoto: true, active: true }],
      ['l2', { id: 'l2', labourCode: 'L2', name: 'Two', contractorId: 'c1', category: 'Skilled', designation: 'Carpenter', billingType: 'RATE', joiningDate: '2026-12-01', hasReferencePhoto: true, active: true }],
    ]);
    const groups = groupContractorsInBuilding(
      subs,
      'A01',
      new Map([['c1', 'Suman Devi']]),
      labourMap,
      overlaps
    );
    assert.equal(groups.length, 1);
    assert.equal(groups[0].contractorName, 'Suman Devi');
    assert.equal(groups[0].morningSub?.id, 'am_1');
    assert.equal(groups[0].eveningSub?.id, 'pm_1');
    assert.equal(groups[0].nmrCount, 1);
    assert.equal(groups[0].rateCount, 1);
    assert.equal(groups[0].overlapCount, 1);
  });
});
