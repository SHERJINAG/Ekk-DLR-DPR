import type { AllowedBuilding } from '../constants/buildings.ts';
import type { DlrSubmission, LabourMaster } from '../types/attendance.ts';

export interface GpsGuidanceInfo {
  code: 'iframe_blocked' | 'permission_denied' | 'insecure_context' | 'timeout' | 'unavailable';
  title: string;
  message: string;
  steps: string[];
  suggestOpenFullTab: boolean;
}

export interface GpsErrorContext {
  errorCode: number; // GeolocationPositionError: 1=PERMISSION_DENIED, 2=POSITION_UNAVAILABLE, 3=TIMEOUT
  errorMessage?: string;
  inIframe: boolean;
  isSecureContext: boolean;
  permissionState?: 'granted' | 'prompt' | 'denied' | 'unknown';
}

/**
 * Produces actionable, accurate GPS troubleshooting guidance depending on whether
 * the app is running inside an embedded preview iframe, insecure HTTP, or denied browser settings.
 */
export function classifyGpsFailure(ctx: GpsErrorContext): GpsGuidanceInfo {
  if (!ctx.isSecureContext) {
    return {
      code: 'insecure_context',
      title: 'HTTPS Required for Live GPS',
      message: 'Browsers block GPS location on non-HTTPS links (except localhost).',
      steps: [
        'Open the secure HTTPS link for this portal.',
        'You can still submit attendance now — it will be tagged "Poor GPS" for Engineer/HR review.',
      ],
      suggestOpenFullTab: false,
    };
  }

  if (ctx.errorCode === 1) {
    const looksLikeIframePolicy =
      ctx.inIframe &&
      (ctx.permissionState === 'granted' ||
        /permissions policy|disabled in this document/i.test(ctx.errorMessage ?? '') ||
        ctx.permissionState === 'unknown' ||
        ctx.permissionState === 'prompt');

    if (looksLikeIframePolicy) {
      return {
        code: 'iframe_blocked',
        title: 'Location Blocked by Preview Frame',
        message:
          'This embedded preview frame restricts browser GPS access. Open the portal directly in its own browser tab so Android/Chrome can always allow Location.',
        steps: [
          'Tap "Open App in Full Tab" below.',
          'When prompted in the full tab, tap Allow (or "While using the app").',
          'For this session, you may still submit attendance — it will be flagged "Poor GPS" for Site Engineer review.',
        ],
        suggestOpenFullTab: true,
      };
    }

    return {
      code: 'permission_denied',
      title: 'Location Permission Blocked',
      message:
        'Browser Location access is currently set to Block for this site.',
      steps: [
        'On Android Chrome: tap the Site-Info icon (tune/lock) in the address bar → Permissions → Location → Allow.',
        'On Desktop Chrome/Edge: click the tune/lock icon left of the URL → set Location to Allow → reload or click Re-Verify GPS.',
        'Ensure your phone GPS / Location toggle is turned ON.',
      ],
      suggestOpenFullTab: ctx.inIframe,
    };
  }

  if (ctx.errorCode === 3) {
    return {
      code: 'timeout',
      title: 'GPS Signal Timed Out',
      message:
        'Indoor concrete slabs and basements can delay GPS lock. Retrying with network/Wi-Fi positioning may help.',
      steps: [
        'Step near an open shaft/window or enable Wi-Fi & mobile data for faster location assist.',
        'Click "Re-Verify GPS" to try again, or submit now with "Poor GPS" review status.',
      ],
      suggestOpenFullTab: false,
    };
  }

  return {
    code: 'unavailable',
    title: 'GPS Position Unavailable',
    message: ctx.errorMessage || 'Device could not return coordinates right now.',
    steps: [
      'Confirm device Location services are enabled.',
      'Attendance can still be submitted under "Poor GPS" review status so morning roll call is never lost.',
    ],
    suggestOpenFullTab: false,
  };
}

export interface PhotoWatermarkInput {
  projectName: string;
  building: AllowedBuilding;
  session: 'Morning' | 'Evening';
  attendanceDate: string;
  localTimeText: string;
  contractorName: string;
  workerCount: number;
  floorLevel?: string;
  gridRef?: string;
  lat?: number | null;
  lng?: number | null;
  geofenceStatus?: 'Inside' | 'Outside' | 'Poor GPS';
  distanceMeters?: number | null;
  accuracyMeters?: number | null;
  frameIndex: number;
  maxFrames: number;
}

export function buildPhotoWatermarkLines(input: PhotoWatermarkInput): string[] {
  const tag = input.session === 'Morning' ? 'IN-TIME (AM)' : 'OUT-TIME (PM)';
  const line1 = `${input.projectName} · BLDG ${input.building} · ${tag} · PHOTO ${input.frameIndex}/${input.maxFrames}`;
  const locPart = [input.floorLevel, input.gridRef ? `GRID ${input.gridRef}` : '']
    .filter(Boolean)
    .join(' · ');
  const line2 = `${input.attendanceDate} ${input.localTimeText} · ${input.contractorName || 'Subcontractor'} · ${input.workerCount} LABOURERS${locPart ? ` · ${locPart}` : ''}`;

  let line3 = 'GPS: Pending / Blocked — Tagged Poor GPS for Engineer Review';
  if (typeof input.lat === 'number' && typeof input.lng === 'number' && Number.isFinite(input.lat) && Number.isFinite(input.lng)) {
    const status = input.geofenceStatus ?? 'Poor GPS';
    const dist =
      typeof input.distanceMeters === 'number' && Number.isFinite(input.distanceMeters)
        ? ` · ${input.distanceMeters}m from center`
        : '';
    const acc =
      typeof input.accuracyMeters === 'number' && Number.isFinite(input.accuracyMeters)
        ? ` (±${Math.round(input.accuracyMeters)}m)`
        : '';
    line3 = `GPS: ${input.lat.toFixed(5)}, ${input.lng.toFixed(5)} · ${status.toUpperCase()}${dist}${acc}`;
  }

  return [line1, line2, line3];
}

export function findMatchingMorningSubmission(
  submissions: DlrSubmission[],
  attendanceDate: string,
  contractorId: string,
  building: AllowedBuilding
): DlrSubmission | null {
  if (!contractorId || !building) return null;
  const matches = submissions
    .filter(
      (s) =>
        s.attendanceDate === attendanceDate &&
        s.session === 'Morning' &&
        s.contractorId === contractorId &&
        s.building === building
    )
    .sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''));
  return matches[0] ?? null;
}

export interface BuildingVerificationSummary {
  building: AllowedBuilding;
  submissionCount: number;
  pendingCount: number;
  contractorCount: number;
  workerCount: number;
  overlapCount: number;
}

export interface ContractorVerificationGroup {
  contractorId: string;
  contractorName: string;
  building: AllowedBuilding;
  morningSub: DlrSubmission | null;
  eveningSub: DlrSubmission | null;
  allSubmissions: DlrSubmission[];
  uniqueLabourIds: string[];
  nmrCount: number;
  rateCount: number;
  pendingCount: number;
  overlapCount: number;
}

export function summarizeBuildingsForVerification(
  submissions: DlrSubmission[],
  allowedBuildings: AllowedBuilding[] | null,
  overlapsByDlrId: Map<string, unknown[]>
): BuildingVerificationSummary[] {
  const byBuilding = new Map<AllowedBuilding, DlrSubmission[]>();
  if (allowedBuildings) {
    for (const b of allowedBuildings) {
      byBuilding.set(b, []);
    }
  }
  for (const s of submissions) {
    const list = byBuilding.get(s.building) ?? [];
    list.push(s);
    byBuilding.set(s.building, list);
  }

  return Array.from(byBuilding.entries())
    .map(([building, list]) => {
      const contractors = new Set<string>();
      const workers = new Set<string>();
      let pendingCount = 0;
      let overlapCount = 0;
      for (const s of list) {
        contractors.add(s.contractorId);
        for (const lid of s.labourIds) workers.add(lid);
        if (s.status === 'Submitted') pendingCount++;
        overlapCount += overlapsByDlrId.get(s.id)?.length ?? 0;
      }
      return {
        building,
        submissionCount: list.length,
        pendingCount,
        contractorCount: contractors.size,
        workerCount: workers.size,
        overlapCount,
      };
    })
    .sort((a, b) => {
      if (b.pendingCount !== a.pendingCount) return b.pendingCount - a.pendingCount;
      if (b.submissionCount !== a.submissionCount) return b.submissionCount - a.submissionCount;
      return a.building.localeCompare(b.building);
    });
}

export function groupContractorsInBuilding(
  submissions: DlrSubmission[],
  building: AllowedBuilding,
  contractorNames: Map<string, string>,
  labourMap: Map<string, LabourMaster>,
  overlapsByDlrId: Map<string, unknown[]>
): ContractorVerificationGroup[] {
  const byContractor = new Map<string, DlrSubmission[]>();
  for (const s of submissions) {
    if (s.building !== building) continue;
    const list = byContractor.get(s.contractorId) ?? [];
    list.push(s);
    byContractor.set(s.contractorId, list);
  }

  return Array.from(byContractor.entries())
    .map(([contractorId, list]) => {
      const sorted = [...list].sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''));
      const morningSub = sorted.find((s) => s.session === 'Morning') ?? null;
      const eveningSub = sorted.find((s) => s.session === 'Evening') ?? null;
      const labourSet = new Set<string>();
      let pendingCount = 0;
      let overlapCount = 0;
      for (const s of sorted) {
        for (const lid of s.labourIds) labourSet.add(lid);
        if (s.status === 'Submitted') pendingCount++;
        overlapCount += overlapsByDlrId.get(s.id)?.length ?? 0;
      }
      const uniqueLabourIds = Array.from(labourSet);
      let nmrCount = 0;
      let rateCount = 0;
      for (const lid of uniqueLabourIds) {
        const lb = labourMap.get(lid);
        if (lb?.billingType === 'RATE') rateCount++;
        else nmrCount++;
      }
      return {
        contractorId,
        contractorName: contractorNames.get(contractorId) ?? contractorId,
        building,
        morningSub,
        eveningSub,
        allSubmissions: sorted,
        uniqueLabourIds,
        nmrCount,
        rateCount,
        pendingCount,
        overlapCount,
      };
    })
    .sort((a, b) => {
      if (b.pendingCount !== a.pendingCount) return b.pendingCount - a.pendingCount;
      return a.contractorName.localeCompare(b.contractorName);
    });
}
