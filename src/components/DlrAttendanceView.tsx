import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Filter,
  LocateFixed,
  LogOut,
  MapPin,
  Mic,
  MicOff,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  UserX,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { ALLOWED_BUILDINGS, type AllowedBuilding } from '../constants/buildings';
import type {
  AttendanceSessionType,
  AttendanceWorkspaceState,
  DlrSubmission,
  DlrWorkEntry,
  EarlyExitEvent,
  EarlyExitReason,
  LabourMark,
  MaterialShiftDetails,
  SubmissionStatus,
  UserSessionProfile,
  VerificationStatus,
} from '../types/attendance';
import type { RabBill } from '../types/rab';
import {
  MAX_DLR_GROUP_PHOTOS,
  checkAllocationConflicts,
  computeWorkingIntervalHours,
  evaluateGeofence,
  exportLabourDlrExcel,
  findDuplicateLabourAllocations,
  findUnassignedLabourers,
  getRequiredPhotoCount,
  getRolePermissions,
  isSubmissionLate,
  isValidDlrPhotoCount,
  roleRequiresGps,
} from '../utils/attendance';
import { exportDlrSummaryPdf } from '../utils/dlrPdfExport';
import {
  exportContractorBuildingHalfMonthExcel,
  getHalfMonthDateRange,
  type HalfMonthPeriod,
} from '../utils/contractorHalfMonthExport';
import {
  DEFAULT_DLR_FILTERS,
  buildQuickJumpDays,
  countActiveDlrFilters,
  filterDlrSubmissions,
  filterEarlyExits,
  getRecentSubmissionDates,
  shiftIsoDate,
  type DlrBuildingFilter,
  type DlrFilterCriteria,
  type DlrSessionFilter,
  type DlrStatusFilter,
} from '../utils/dlrFilters';
import {
  MAX_SHIFT_HOURS,
  PHOTO_TIME_TOLERANCE_MINUTES,
  checkMaxShiftDuration,
  checkTimeAgainstPhoto,
  findPairedCheckInSubmission,
  findPairedCheckOutSubmission,
  getCurrentLocalHhMm,
  getShiftPhotoSchedule,
  getSubmissionPhotoHhMm,
  resolveDlrPhotoPhase,
} from '../utils/shiftPhotoTime';
import { QuickAttendanceBar } from './QuickAttendanceBar';
import { detectCandidateNmrRateOverlap, detectNmrRateGridOverlap } from '../utils/rab';
import {
  buildPhotoWatermarkLines,
  classifyGpsFailure,
  findMatchingMorningSubmission,
  groupContractorsInBuilding,
  summarizeBuildingsForVerification,
  type GpsGuidanceInfo,
} from '../utils/dlrFieldHelpers';
import {
  dbGetDlrPhotos,
  dbReverseGeocode,
  dbUploadDlrPhoto,
  type ReverseGeocodeLocation,
  type StoredDlrPhotoDto,
  type UpdateDlrWorkPayload,
} from '../lib/dbClient';
import { getPhotoBlob, savePhotoBlob } from '../utils/photosStore';
import {
  findYesterdayJobs,
  formatMultiWorkSummary,
  formatWorkSummary,
  isMaterialShiftingActivity,
  type RepeatJobTemplate,
} from '../utils/workEntryHelpers';
import { findLatestCopyableDlr } from '../utils/billingHelpers';
import {
  EMPTY_MATERIAL_SHIFT,
  type WorkEntryFormValue,
} from './WorkEntryQuickPanel';
import {
  MultiWorkEntryPanel,
  createEmptyWorkDraft,
  draftsToWorkItems,
  submissionToWorkDrafts,
} from './MultiWorkEntryPanel';

interface DlrAttendanceViewProps {
  session: UserSessionProfile;
  state: AttendanceWorkspaceState;
  rabBills?: RabBill[];
  workEntries?: DlrWorkEntry[];
  selectedDate: string;
  onSelectDate: (date: string) => void;
  onSubmitDlr: (sub: DlrSubmission) => void;
  onVerifyDlr: (
    subId: string,
    decision: 'Verified' | 'Returned',
    marks: Record<string, LabourMark>,
    remarks: string
  ) => void;
  onHrDecisionDlr?: (
    subId: string,
    status: 'HR Approved' | 'Returned' | 'Rejected',
    reason: string
  ) => void;
  onHrSetBillingMode?: (
    subId: string,
    billingMode: 'NMR' | 'RATE' | undefined
  ) => void;
  onUpdateDlrWork?: (
    subId: string,
    payload: UpdateDlrWorkPayload
  ) => Promise<{ submission: DlrSubmission; workEntry: DlrWorkEntry | null }>;
  onRecordEarlyExit: (exit: EarlyExitEvent) => void;
  onUpdateEarlyExit: (exitId: string, patch: Partial<EarlyExitEvent>, reason: string) => void;
  onOpenGeofenceSettings?: () => void;
}

type DlrTab = 'submit' | 'verify' | 'hr-verify' | 'allocations' | 'work-log' | 'early-exits';

function getVerificationBadgeMeta(status: VerificationStatus) {
  switch (status) {
    case 'Present':
      return {
        label: 'Present',
        className:
          'bg-emerald-50 text-emerald-800 border-emerald-300/90 shadow-[0_0_12px_rgba(16,185,129,0.26)] ring-1 ring-emerald-500/20',
        rowClassName: 'hover:bg-emerald-50/30',
        Icon: CheckCircle2,
        iconClass: 'text-emerald-600',
      };
    case 'Needs Correction':
      return {
        label: 'Needs Correction',
        className:
          'bg-amber-50 text-amber-900 border-amber-300/90 shadow-[0_0_12px_rgba(245,158,11,0.28)] ring-1 ring-amber-500/25',
        rowClassName: 'bg-amber-50/25 hover:bg-amber-50/45',
        Icon: AlertTriangle,
        iconClass: 'text-amber-600',
      };
    case 'Absent':
      return {
        label: 'Absent',
        className:
          'bg-rose-50 text-rose-800 border-rose-300/90 shadow-[0_0_12px_rgba(244,63,94,0.24)] ring-1 ring-rose-500/20',
        rowClassName: 'bg-rose-50/20 hover:bg-rose-50/40',
        Icon: XCircle,
        iconClass: 'text-rose-600',
      };
  }
}

function getSubmissionStatusBadgeClass(status: SubmissionStatus, darkSurface = false) {
  if (darkSurface) {
    switch (status) {
      case 'HR Approved':
        return 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40 shadow-[0_0_10px_rgba(16,185,129,0.25)]';
      case 'Verified':
        return 'bg-blue-500/20 text-blue-200 border-blue-400/40 shadow-[0_0_10px_rgba(59,130,246,0.25)]';
      case 'Returned':
      case 'Rejected':
        return 'bg-rose-500/20 text-rose-200 border-rose-400/40 shadow-[0_0_10px_rgba(244,63,94,0.25)]';
      default:
        return 'bg-amber-500/20 text-amber-200 border-amber-400/40 shadow-[0_0_10px_rgba(245,158,11,0.25)]';
    }
  }
  switch (status) {
    case 'HR Approved':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 shadow-[0_0_10px_rgba(16,185,129,0.2)]';
    case 'Verified':
      return 'bg-blue-50 text-blue-800 border-blue-200 shadow-[0_0_10px_rgba(59,130,246,0.2)]';
    case 'Returned':
    case 'Rejected':
      return 'bg-rose-50 text-rose-800 border-rose-200 shadow-[0_0_10px_rgba(244,63,94,0.2)]';
    default:
      return 'bg-amber-50 text-amber-800 border-amber-200 shadow-[0_0_10px_rgba(245,158,11,0.2)]';
  }
}

export function DlrAttendanceView({
  session,
  state,
  rabBills,
  workEntries = [],
  selectedDate,
  onSelectDate,
  onSubmitDlr,
  onVerifyDlr,
  onHrDecisionDlr,
  onHrSetBillingMode,
  onUpdateDlrWork,
  onRecordEarlyExit,
  onUpdateEarlyExit,
  onOpenGeofenceSettings,
}: DlrAttendanceViewProps) {
  const perms = getRolePermissions(session.role);
  const isSuperAdmin = session.isSuperAdmin || session.role === 'System Administrator';
  const isSubcontractor = session.role === 'Subcontractor';
  const requiresGps = roleRequiresGps(session.role);
  const visibleContractors = useMemo(() => {
    if (!isSubcontractor) return state.contractors;
    if (!session.contractorId) return [];
    return state.contractors.filter((c) => c.id === session.contractorId);
  }, [isSubcontractor, session.contractorId, state.contractors]);
  const visibleLabourers = useMemo(() => {
    if (!isSubcontractor) return state.labourers;
    if (!session.contractorId) return [];
    return state.labourers.filter((l) => l.contractorId === session.contractorId);
  }, [isSubcontractor, session.contractorId, state.labourers]);
  const [tab, setTab] = useState<DlrTab>(
    session.role === 'Subcontractor'
      ? 'submit'
      : session.role === 'HR'
      ? 'hr-verify'
      : ['Site Engineer', 'Foreman'].includes(session.role)
      ? 'verify'
      : 'allocations'
  );
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [stripAnchorDate, setStripAnchorDate] = useState<string>(selectedDate || todayIso);
  const [filters, setFilters] = useState<DlrFilterCriteria>(DEFAULT_DLR_FILTERS);

  // Half-Monthly Contractor+Building Excel Export Modal State
  const [showHalfMonthModal, setShowHalfMonthModal] = useState(false);
  const [hmYearMonth, setHmYearMonth] = useState<string>((selectedDate || todayIso).slice(0, 7));
  const [hmPeriod, setHmPeriod] = useState<HalfMonthPeriod>(
    Number((selectedDate || todayIso).slice(8, 10)) <= 15 ? '1-15' : '16-END'
  );
  const [hmContractorId, setHmContractorId] = useState<string>(
    session.role === 'Subcontractor' && session.contractorId ? session.contractorId : ''
  );
  const [hmBuilding, setHmBuilding] = useState<AllowedBuilding | ''>('');

  // New Allocation form state
  const [showAllocForm, setShowAllocForm] = useState(false);
  const [allocSession, setAllocSession] = useState<AttendanceSessionType>('Morning');
  const [allocContractorId, setAllocContractorId] = useState<string>(
    session.role === 'Subcontractor' && session.contractorId
      ? session.contractorId
      : state.contractors[0]?.id ?? ''
  );
  const [allocBuilding, setAllocBuilding] = useState<AllowedBuilding>('A01');
  const [allocShiftId, setAllocShiftId] = useState<string>(state.shifts[0]?.id ?? 'shift_day_gen');
  const [allocFloorLevel, setAllocFloorLevel] = useState<string>('Ground Floor');
  const [allocGridRef, setAllocGridRef] = useState<string>('');
  const [allocBillingMode, setAllocBillingMode] = useState<'RATE' | 'NMR'>('RATE');
  const [allocWorkActivity, setAllocWorkActivity] = useState<string>('');
  const [allocOutputQty, setAllocOutputQty] = useState<string>('');
  const [allocOutputUnit, setAllocOutputUnit] = useState<string>('sqm');
  const [allocWorkRemarks, setAllocWorkRemarks] = useState<string>('');
  const [allocWorkDrafts, setAllocWorkDrafts] = useState<WorkEntryFormValue[]>([createEmptyWorkDraft()]);
  const [allocMaterialShift, setAllocMaterialShift] = useState<MaterialShiftDetails>({
    ...EMPTY_MATERIAL_SHIFT,
  });
  const [allocLabourIds, setAllocLabourIds] = useState<string[]>([]);
  const [allocPhotoDataUrls, setAllocPhotoDataUrls] = useState<string[]>([]);
  const [allocError, setAllocError] = useState<string>('');
  const [allocSubmitting, setAllocSubmitting] = useState(false);
  const [copyMorningMsg, setCopyMorningMsg] = useState<string>('');
  const [buildingList, setBuildingList] = useState<string[]>(() => [...ALLOWED_BUILDINGS]);
  const [showBuildingManager, setShowBuildingManager] = useState<boolean>(false);
  const [newBuildingCodeInput, setNewBuildingCodeInput] = useState<string>('');
  const [isDictating, setIsDictating] = useState(false);
  const photoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);

  // Engineer 3-step Verification drill-down (Building -> Subcontractor -> Labours + Photos)
  const [verifyBuilding, setVerifyBuilding] = useState<AllowedBuilding | ''>('');
  const [verifyContractorId, setVerifyContractorId] = useState<string>('');
  const [verifySubId, setVerifySubId] = useState<string>('');
  const [draftMarks, setDraftMarks] = useState<Record<string, LabourMark>>({});
  const [engRemarks, setEngRemarks] = useState<string>('');
  const [verifyWorkDrafts, setVerifyWorkDrafts] = useState<WorkEntryFormValue[]>([createEmptyWorkDraft()]);
  const [verifyWorkDraft, setVerifyWorkDraft] = useState<WorkEntryFormValue>({
    floorLevel: 'Ground Floor',
    gridRef: '',
    workBillingMode: 'NMR',
    workActivity: '',
    workOutputQty: '',
    workOutputUnit: 'sqm',
    workRemarks: '',
    materialShift: { ...EMPTY_MATERIAL_SHIFT },
  });
  const [savingWorkLog, setSavingWorkLog] = useState(false);
  const [workLogSavedMsg, setWorkLogSavedMsg] = useState('');
  const [workLogError, setWorkLogError] = useState('');
  const [sharedPhotosByDlr, setSharedPhotosByDlr] = useState<Record<string, StoredDlrPhotoDto[]>>({});
  const [loadingPhotosFor, setLoadingPhotosFor] = useState<Record<string, boolean>>({});
  const [lightboxPhoto, setLightboxPhoto] = useState<{
    dataUrl: string;
    caption: string;
    meta: string;
  } | null>(null);

  // Live on-site geofence verification state
  const [liveGps, setLiveGps] = useState<{
    lat: number;
    lng: number;
    accuracy: number;
    distanceMeters: number;
    status: 'Inside' | 'Outside' | 'Poor GPS';
    reason: string;
    checkedAt: string;
    location?: ReverseGeocodeLocation | null;
  } | null>(null);
  const [gpsChecking, setGpsChecking] = useState(false);
  const [gpsError, setGpsError] = useState('');
  const [gpsPermissionDenied, setGpsPermissionDenied] = useState(false);
  const [gpsGuidance, setGpsGuidance] = useState<GpsGuidanceInfo | null>(null);

  const supportsSpeechDictation = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }, []);

  const isInIframe = useMemo(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  }, []);

  // Early Exit form
  const [showExitForm, setShowExitForm] = useState(false);
  const [exitLabourId, setExitLabourId] = useState<string>(state.labourers[0]?.id ?? '');
  const [exitBuilding, setExitBuilding] = useState<AllowedBuilding>('A02');
  const [exitTime, setExitTime] = useState<string>('14:00');
  const [exitReturnTime, setExitReturnTime] = useState<string>('');
  const [exitReason, setExitReason] = useState<EarlyExitReason>('Personal work');
  const [exitCorrob, setExitCorrob] = useState<'Gate Verified' | 'Authorized Manual'>('Authorized Manual');
  const [exitRemarks, setExitRemarks] = useState<string>('');

  useEffect(() => {
    if (session.role === 'Subcontractor' && session.contractorId) {
      if (allocContractorId !== session.contractorId) {
        setAllocContractorId(session.contractorId);
      }
      return;
    }
    if (!allocContractorId && state.contractors.length > 0) {
      setAllocContractorId(state.contractors[0].id);
    }
  }, [session.role, session.contractorId, state.contractors, allocContractorId]);

  useEffect(() => {
    if (!exitLabourId && state.labourers.length > 0) {
      setExitLabourId(state.labourers[0].id);
    }
  }, [state.labourers, exitLabourId]);

  const verifyLiveSiteGeofence = async () => {
    setGpsError('');
    setGpsPermissionDenied(false);
    setGpsGuidance(null);

    const secure = typeof window !== 'undefined' ? window.isSecureContext : true;
    if (!navigator.geolocation) {
      const guide = classifyGpsFailure({
        errorCode: 2,
        errorMessage: 'Geolocation is not supported by this browser.',
        inIframe: isInIframe,
        isSecureContext: secure,
      });
      setGpsGuidance(guide);
      setGpsError(guide.message);
      return;
    }

    let permState: 'granted' | 'prompt' | 'denied' | 'unknown' = 'unknown';
    try {
      if (navigator.permissions?.query) {
        const res = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
        if (res.state === 'granted' || res.state === 'prompt' || res.state === 'denied') {
          permState = res.state;
        }
      }
    } catch {
      /* Permissions API not supported on older mobile browsers */
    }

    setGpsChecking(true);

    const onSuccess = (pos: GeolocationPosition) => {
      const { latitude, longitude, accuracy } = pos.coords;
      const evalRes = evaluateGeofence(latitude, longitude, accuracy, state.geofence, false);
      const checkedAt = new Date().toISOString();
      setLiveGps({
        lat: latitude,
        lng: longitude,
        accuracy: Math.round(accuracy),
        distanceMeters: evalRes.distanceMeters,
        status: evalRes.geofenceStatus,
        reason: evalRes.exceptionReason,
        checkedAt,
        location: null,
      });
      setGpsGuidance(null);
      setGpsPermissionDenied(false);
      setGpsError('');
      setGpsChecking(false);
      // Reverse-geocode Village, Post, District & State for photo watermarks
      void dbReverseGeocode(latitude, longitude).then((loc) => {
        if (!loc) return;
        setLiveGps((prev) => (prev && prev.checkedAt === checkedAt ? { ...prev, location: loc } : prev));
      });
    };

    const handleFailure = (err: GeolocationPositionError) => {
      const guide = classifyGpsFailure({
        errorCode: err.code,
        errorMessage: err.message,
        inIframe: isInIframe,
        isSecureContext: secure,
        permissionState: permState,
      });
      setGpsGuidance(guide);
      setGpsPermissionDenied(err.code === err.PERMISSION_DENIED);
      setGpsError(guide.message);
      setGpsChecking(false);
    };

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          handleFailure(err);
          return;
        }
        // Fallback to network/Wi-Fi low-accuracy fix for indoor slabs & basements
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          handleFailure,
          { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 }
        );
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
    );
  };

  const contractorMap = useMemo(
    () => new Map(state.contractors.map((c) => [c.id, c])),
    [state.contractors]
  );
  const labourMap = useMemo(
    () => new Map(state.labourers.map((l) => [l.id, l])),
    [state.labourers]
  );

  // Scope enforcement for Site Engineer, Foreman & Subcontractor
  const engineerAllowedBuildings = useMemo(() => {
    if (!['Site Engineer', 'Foreman'].includes(session.role)) return null;
    return new Set<AllowedBuilding>([...session.assignedBuildings, ...session.delegatedBuildings]);
  }, [session]);

  const contractorNameMap = useMemo(
    () => new Map(state.contractors.map((c) => [c.id, c.name])),
    [state.contractors]
  );
  const labourLabelMap = useMemo(
    () => new Map(state.labourers.map((l) => [l.id, `${l.labourCode} ${l.name} ${l.designation}`])),
    [state.labourers]
  );

  // All submissions strictly visible in the current user's role scope (across ALL dates for quick-jump counts)
  const scopedAllSubs = useMemo(() => {
    return state.dlrSubmissions.filter((s) => {
      if (session.role === 'Subcontractor' && session.contractorId && s.contractorId !== session.contractorId) {
        return false;
      }
      if (engineerAllowedBuildings && engineerAllowedBuildings.size > 0 && !engineerAllowedBuildings.has(s.building)) {
        return false;
      }
      return true;
    });
  }, [state.dlrSubmissions, session, engineerAllowedBuildings]);

  const quickJumpDays = useMemo(
    () => buildQuickJumpDays(stripAnchorDate, todayIso, scopedAllSubs, 7),
    [stripAnchorDate, todayIso, scopedAllSubs]
  );

  const recentDatesWithData = useMemo(
    () => getRecentSubmissionDates(scopedAllSubs, 5),
    [scopedAllSubs]
  );

  const daySubs = useMemo(
    () => scopedAllSubs.filter((s) => s.attendanceDate === selectedDate),
    [scopedAllSubs, selectedDate]
  );

  const filteredSubs = useMemo(
    () => filterDlrSubmissions(daySubs, filters, contractorNameMap, labourLabelMap),
    [daySubs, filters, contractorNameMap, labourLabelMap]
  );

  const activeFilterCount = useMemo(() => countActiveDlrFilters(filters), [filters]);

  const effectiveDupSession: AttendanceSessionType =
    filters.session === 'Evening' ? 'Evening' : 'Morning';

  const duplicates = useMemo(
    () => findDuplicateLabourAllocations(state.dlrSubmissions, selectedDate, effectiveDupSession),
    [state.dlrSubmissions, selectedDate, effectiveDupSession]
  );

  const jumpToDate = (iso: string) => {
    if (!iso) return;
    onSelectDate(iso);
    // Keep anchor aligned when user picks a date outside the current 7-day strip
    if (iso > stripAnchorDate || iso < shiftIsoDate(stripAnchorDate, -6)) {
      setStripAnchorDate(iso);
    }
  };
  const unassigned = useMemo(() => {
    const allUnassigned = findUnassignedLabourers(
      state.labourers,
      state.dlrSubmissions,
      selectedDate,
      'Morning'
    );
    if (session.role === 'Subcontractor' && session.contractorId) {
      return allUnassigned.filter((l) => l.contractorId === session.contractorId);
    }
    return allUnassigned;
  }, [state.labourers, state.dlrSubmissions, selectedDate, session]);

  const contractorLabourers = state.labourers.filter(
    (l) => l.active && l.contractorId === allocContractorId
  );

  const renderWatermarkBand = (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    frameIndex: number
  ) => {
    const localTimeText = new Date().toLocaleTimeString('en-IN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const lines = buildPhotoWatermarkLines({
      projectName: state.geofence.projectName || 'EKK Infrastructure',
      building: allocBuilding,
      session: allocSession,
      attendanceDate: selectedDate,
      localTimeText,
      contractorName: contractorMap.get(allocContractorId)?.name ?? '',
      workerCount: allocLabourIds.length,
      floorLevel: allocFloorLevel,
      gridRef: allocGridRef.trim().toUpperCase(),
      lat: liveGps?.lat ?? null,
      lng: liveGps?.lng ?? null,
      geofenceStatus: liveGps?.status,
      distanceMeters: liveGps?.distanceMeters ?? null,
      accuracyMeters: liveGps?.accuracy ?? null,
      frameIndex,
      maxFrames: MAX_DLR_GROUP_PHOTOS,
    });
    const loc = liveGps?.location;
    if (loc && (loc.village || loc.postOffice || loc.district || loc.state)) {
      const addrLine = [
        loc.village ? `VILL: ${loc.village}` : '',
        loc.postOffice ? `POST: ${loc.postOffice}` : '',
        loc.district ? `DIST: ${loc.district}` : '',
        loc.state ? `STATE: ${loc.state}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      if (addrLine) lines.splice(2, 0, addrLine);
    }

    const fontSize = Math.max(12, Math.round(width / 46));
    const lineHeight = Math.round(fontSize * 1.42);
    const padX = Math.max(12, Math.round(width * 0.025));
    const padY = Math.max(10, Math.round(height * 0.025));
    const bandHeight = lineHeight * lines.length + padY * 2;
    const bandY = Math.max(0, height - bandHeight);

    ctx.fillStyle = 'rgba(11, 18, 32, 0.86)';
    ctx.fillRect(0, bandY, width, bandHeight);
    ctx.fillStyle = allocSession === 'Morning' ? '#10b981' : '#f59e0b';
    ctx.fillRect(0, bandY, width, 3);

    lines.forEach((line, idx) => {
      ctx.font =
        idx === 0
          ? `bold ${fontSize}px ui-monospace, SFMono-Regular, monospace`
          : `${Math.max(11, fontSize - 1)}px ui-monospace, SFMono-Regular, monospace`;
      ctx.fillStyle =
        idx === 0
          ? '#ffffff'
          : idx === 1
          ? '#e2e8f0'
          : liveGps?.status === 'Inside'
          ? '#6ee7b7'
          : '#fcd34d';
      ctx.fillText(line, padX, bandY + padY + lineHeight * (idx + 0.72), width - padX * 2);
    });
  };

  const handleCameraFileSelected = async (file: File | null) => {
    if (!file) return;
    setAllocError('');
    if (allocPhotoDataUrls.length >= MAX_DLR_GROUP_PHOTOS) {
      setAllocError(`Maximum ${MAX_DLR_GROUP_PHOTOS} group photos allowed per building DLR group.`);
      return;
    }
    const frameIndex = allocPhotoDataUrls.length + 1;
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read selected photo.'));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error('Could not decode photo image.'));
          img.onload = () => {
            const maxW = 960;
            const scale = img.width > maxW ? maxW / img.width : 1;
            const w = Math.max(320, Math.round(img.width * scale));
            const h = Math.max(240, Math.round(img.height * scale));
            const canvas = photoCanvasRef.current ?? document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('Canvas unavailable.'));
              return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            renderWatermarkBand(ctx, w, h, frameIndex);
            resolve(canvas.toDataURL('image/jpeg', 0.76));
          };
          img.src = String(reader.result);
        };
        reader.readAsDataURL(file);
      });
      setAllocPhotoDataUrls((prev) =>
        prev.length >= MAX_DLR_GROUP_PHOTOS ? prev : [...prev, dataUrl]
      );
    } catch (err) {
      setAllocError(err instanceof Error ? err.message : 'Unable to watermark camera photo.');
    }
  };

  const captureGroupFrame = () => {
    setAllocError('');
    if (allocPhotoDataUrls.length >= MAX_DLR_GROUP_PHOTOS) {
      setAllocError(`Maximum ${MAX_DLR_GROUP_PHOTOS} group photos allowed per building DLR group.`);
      return;
    }
    const frameIndex = allocPhotoDataUrls.length + 1;
    const canvas = photoCanvasRef.current ?? document.createElement('canvas');
    canvas.width = 760;
    canvas.height = 420;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const grad = ctx.createLinearGradient(0, 0, 760, 420);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#1e293b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.strokeRect(20, 20, canvas.width - 40, canvas.height - 135);

    ctx.fillStyle = allocSession === 'Morning' ? '#10b981' : '#f59e0b';
    ctx.font = 'bold 14px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(
      allocSession === 'Morning'
        ? 'LIVE IN-TIME (MORNING) GROUP EVIDENCE'
        : 'LIVE OUT-TIME (EVENING) GROUP EVIDENCE',
      38,
      64
    );

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText(`BLDG ${allocBuilding} · ${allocLabourIds.length} LABOURERS`, 38, 118);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '15px sans-serif';
    ctx.fillText(
      `Contractor: ${contractorMap.get(allocContractorId)?.name ?? 'Unassigned'}`,
      38,
      158
    );
    ctx.fillText(
      `Zone: ${allocFloorLevel}${allocGridRef.trim() ? ` · Grid ${allocGridRef.trim().toUpperCase()}` : ''} · Mode: ${allocBillingMode}`,
      38,
      188
    );
    ctx.fillStyle = '#94a3b8';
    ctx.font = '12px sans-serif';
    ctx.fillText(
      'Uploaded securely to database (shared with assigned Site Engineer & HR).',
      38,
      232
    );

    renderWatermarkBand(ctx, canvas.width, canvas.height, frameIndex);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    setAllocPhotoDataUrls((prev) =>
      prev.length >= MAX_DLR_GROUP_PHOTOS ? prev : [...prev, dataUrl]
    );
  };

  const handleCopyMorningToEvening = () => {
    setCopyMorningMsg('');
    const morning = findMatchingMorningSubmission(
      state.dlrSubmissions,
      selectedDate,
      allocContractorId,
      allocBuilding
    );
    if (!morning) {
      setCopyMorningMsg(
        `No Morning (In-Time) DLR found on ${selectedDate} for ${contractorMap.get(allocContractorId)?.name ?? 'this contractor'} in ${allocBuilding}.`
      );
      return;
    }
    setAllocSession('Evening');
    setAllocShiftId(morning.shiftId);
    setAllocLabourIds([...morning.labourIds]);
    if (morning.floorLevel) setAllocFloorLevel(morning.floorLevel);
    if (morning.gridRef) setAllocGridRef(morning.gridRef);
    if (morning.workBillingMode) setAllocBillingMode(morning.workBillingMode);
    if (morning.workActivity) setAllocWorkActivity(morning.workActivity);
    if (morning.workOutputUnit) setAllocOutputUnit(morning.workOutputUnit);
    if (morning.workRemarks) setAllocWorkRemarks(morning.workRemarks);
    if (morning.materialShift) setAllocMaterialShift({ ...morning.materialShift });
    setCopyMorningMsg(
      `Copied ${morning.labourIds.length} worker(s) & location from Morning DLR. Attach Out-Time photo and tap today's completed work & qty.`
    );
  };

  const applyYesterdayJobToAlloc = (job: RepeatJobTemplate) => {
    setAllocFloorLevel(job.floorLevel || 'Ground Floor');
    setAllocGridRef(job.gridRef || '');
    setAllocBillingMode(job.workBillingMode || 'NMR');
    setAllocWorkActivity(job.workActivity || '');
    setAllocOutputQty(job.workOutputQty ? String(job.workOutputQty) : '');
    setAllocOutputUnit(job.workOutputUnit || 'sqm');
    setAllocWorkRemarks(job.workRemarks || '');
    setAllocMaterialShift(
      job.materialShift ? { ...job.materialShift } : { ...EMPTY_MATERIAL_SHIFT }
    );
    const loadedDraft: WorkEntryFormValue = {
      id: `wi_rep_${Date.now()}`,
      floorLevel: job.floorLevel || 'Ground Floor',
      gridRef: job.gridRef || '',
      workBillingMode: job.workBillingMode || 'NMR',
      workActivity: job.workActivity || '',
      workOutputQty: job.workOutputQty ? String(job.workOutputQty) : '',
      workOutputUnit: job.workOutputUnit || 'sqm',
      workRemarks: job.workRemarks || '',
      materialShift: job.materialShift ? { ...job.materialShift } : { ...EMPTY_MATERIAL_SHIFT },
    };
    setAllocWorkDrafts(
      job.workItems && job.workItems.length > 0
        ? job.workItems.map((item, idx) => ({
            id: item.id || `wi_rep_${idx}`,
            floorLevel: item.floorLevel || 'Ground Floor',
            gridRef: item.gridRef || '',
            workBillingMode: item.workBillingMode || 'NMR',
            workActivity: item.workActivity,
            workOutputQty: item.workOutputQty ? String(item.workOutputQty) : '',
            workOutputUnit: item.workOutputUnit || 'sqm',
            workRemarks: item.workRemarks || '',
            materialShift: item.materialShift ? { ...item.materialShift } : { ...EMPTY_MATERIAL_SHIFT },
          }))
        : [loadedDraft]
    );
    if (job.labourIds.length > 0 && allocLabourIds.length === 0) {
      const validIds = job.labourIds.filter((id) =>
        contractorLabourers.some((l) => l.id === id)
      );
      if (validIds.length > 0) setAllocLabourIds(validIds);
    }
    setCopyMorningMsg(
      `Loaded yesterday's job (${job.sourceDate}): ${job.workSummary || job.workActivity}. Adjust qty if needed.`
    );
  };

  const applyYesterdayJobToVerify = (job: RepeatJobTemplate) => {
    const nextDraft: WorkEntryFormValue = {
      id: `wi_vrep_${Date.now()}`,
      floorLevel: job.floorLevel || 'Ground Floor',
      gridRef: job.gridRef || '',
      workBillingMode: job.workBillingMode || 'NMR',
      workActivity: job.workActivity || '',
      workOutputQty: job.workOutputQty ? String(job.workOutputQty) : '',
      workOutputUnit: job.workOutputUnit || 'sqm',
      workRemarks: job.workRemarks || '',
      materialShift: job.materialShift ? { ...job.materialShift } : { ...EMPTY_MATERIAL_SHIFT },
    };
    setVerifyWorkDraft(nextDraft);
    setVerifyWorkDrafts(
      job.workItems && job.workItems.length > 0
        ? job.workItems.map((item, idx) => ({
            id: item.id || `wi_vrep_${idx}`,
            floorLevel: item.floorLevel || 'Ground Floor',
            gridRef: item.gridRef || '',
            workBillingMode: item.workBillingMode || 'NMR',
            workActivity: item.workActivity,
            workOutputQty: item.workOutputQty ? String(item.workOutputQty) : '',
            workOutputUnit: item.workOutputUnit || 'sqm',
            workRemarks: item.workRemarks || '',
            materialShift: item.materialShift ? { ...item.materialShift } : { ...EMPTY_MATERIAL_SHIFT },
          }))
        : [nextDraft]
    );
    setWorkLogSavedMsg(`Loaded job from ${job.sourceDate} — tap "Save Work Log to DB" to persist.`);
    setWorkLogError('');
  };

  const toggleVoiceDictation = () => {
    if (isDictating) {
      speechRecRef.current?.stop();
      setIsDictating(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
    };
    const RecCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!RecCtor) return;
    try {
      const rec = new RecCtor();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.onresult = (event) => {
        const lastIdx = event.results.length - 1;
        const transcript = event.results[lastIdx]?.[0]?.transcript?.trim();
        if (transcript) {
          setAllocWorkRemarks((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };
      rec.onerror = () => setIsDictating(false);
      rec.onend = () => setIsDictating(false);
      speechRecRef.current = rec;
      setIsDictating(true);
      rec.start();
    } catch {
      setIsDictating(false);
    }
  };

  const nmrRateOverlaps = useMemo(
    () => detectNmrRateGridOverlap(daySubs, rabBills ?? [], contractorNameMap),
    [daySubs, rabBills, contractorNameMap]
  );

  const overlapsByDlrId = useMemo(() => {
    const map = new Map<string, typeof nmrRateOverlaps>();
    for (const c of nmrRateOverlaps) {
      const list = map.get(c.dlrId) ?? [];
      list.push(c);
      map.set(c.dlrId, list);
    }
    return map;
  }, [nmrRateOverlaps]);

  const candidateNmrOverlaps = useMemo(
    () =>
      detectCandidateNmrRateOverlap(
        {
          attendanceDate: selectedDate,
          session: allocSession,
          building: allocBuilding,
          floorLevel: allocFloorLevel,
          gridRef: allocGridRef,
          workBillingMode: allocBillingMode,
          workActivity: allocWorkActivity,
          contractorId: allocContractorId,
          contractorName: contractorMap.get(allocContractorId)?.name,
        },
        rabBills ?? []
      ),
    [
      selectedDate,
      allocSession,
      allocBuilding,
      allocFloorLevel,
      allocGridRef,
      allocBillingMode,
      allocWorkActivity,
      allocContractorId,
      contractorMap,
      rabBills,
    ]
  );

  const handleCreateAllocation = async () => {
    setAllocError('');
    if (!liveGps || liveGps.status === 'Outside') {
      setAllocError(
        'GPS Geotag is mandatory. Please tap "Verify On-Site GPS" and ensure you are inside the site geofence boundary before submitting attendance photos.'
      );
      return;
    }
    if (!allocContractorId || allocLabourIds.length === 0) {
      setAllocError('Select at least one registered labourer for this building.');
      return;
    }
    const requiredPhotos = getRequiredPhotoCount(allocLabourIds.length);
    if (!isValidDlrPhotoCount(allocPhotoDataUrls.length) || allocPhotoDataUrls.length < requiredPhotos) {
      setAllocError(
        allocPhotoDataUrls.length === 0
          ? `At least ${requiredPhotos} group photo${requiredPhotos > 1 ? 's are' : ' is'} required for ${allocLabourIds.length} workers (max 10 workers per photo).`
          : allocPhotoDataUrls.length < requiredPhotos
            ? `Need ${requiredPhotos} group photo${requiredPhotos > 1 ? 's' : ''} for ${allocLabourIds.length} workers (max 10 workers per photo). Currently uploaded: ${allocPhotoDataUrls.length}.`
            : `Maximum ${MAX_DLR_GROUP_PHOTOS} group photos allowed per building DLR group.`
      );
      return;
    }

    const conflicts = checkAllocationConflicts(
      state.dlrSubmissions,
      allocLabourIds,
      selectedDate,
      allocSession,
      allocShiftId,
      allocBuilding
    );
    if (conflicts.length > 0) {
      const names = conflicts
        .map((c) => `${labourMap.get(c.labourId)?.labourCode ?? c.labourId} (already in ${c.existingBuilding})`)
        .join(', ');
      setAllocError(`Duplicate allocation blocked: ${names}. A labourer cannot be in two buildings simultaneously.`);
      return;
    }

    const subId = `dlr_${allocSession === 'Morning' ? 'am' : 'pm'}_${allocBuilding}_${Date.now()}`;
    const photoKeys: string[] = [];
    const nowIso = new Date().toISOString();
    const effectiveGpsStatus: 'Inside' | 'Outside' | 'Poor GPS' = liveGps?.status ?? 'Poor GPS';

    setAllocSubmitting(true);
    try {
      for (let idx = 0; idx < allocPhotoDataUrls.length; idx++) {
        const key = `dlr_group_${subId}_${idx + 1}`;
        const dataUrl = allocPhotoDataUrls[idx];
        photoKeys.push(key);
        try {
          const blob = await (await fetch(dataUrl)).blob();
          await savePhotoBlob(key, blob);
          if (idx === 0) {
            await savePhotoBlob(`dlr_group_${subId}`, blob);
          }
        } catch {
          /* continue with metadata flag */
        }
        // Upload compressed watermarked photo to shared backend DB so Engineers see it across devices
        void dbUploadDlrPhoto({
          photoKey: key,
          dlrId: subId,
          building: allocBuilding,
          contractorId: allocContractorId,
          session: allocSession,
          dataUrl,
          capturedAt: nowIso,
          lat: liveGps?.lat,
          lng: liveGps?.lng,
          geofenceStatus: effectiveGpsStatus,
        }).catch(() => {
          /* offline queue / local IndexedDB still holds the copy */
        });
      }

      const shift = state.shifts.find((s) => s.id === allocShiftId);
      const shiftSchedule = getShiftPhotoSchedule(shift);
      const derivedPhase: 'Check-In' | 'Check-Out' =
        allocSession === shiftSchedule.checkInSession ? 'Check-In' : 'Check-Out';
      const localPhotoHhMm = getCurrentLocalHhMm(new Date(nowIso));

      const marks: Record<string, LabourMark> = {};
      for (const lid of allocLabourIds) {
        const workerExits = state.earlyExits.filter(
          (ex) => ex.attendanceDate === selectedDate && ex.labourId === lid
        );
        const markIn = derivedPhase === 'Check-In' ? localPhotoHhMm : (shift?.startTime ?? '08:00');
        const markOut = derivedPhase === 'Check-Out' ? localPhotoHhMm : '';
        marks[lid] = {
          labourId: lid,
          verificationStatus: 'Present',
          remarks: '',
          inTime: markIn,
          outTime: markOut,
          approvedHours:
            derivedPhase === 'Check-Out'
              ? computeWorkingIntervalHours(
                  markIn,
                  markOut,
                  workerExits,
                  shift?.breakMinutes ?? 0
                )
              : 0,
        };
      }

      const isLate =
        session.role !== 'Subcontractor' &&
        allocSession === 'Morning' &&
        isSubmissionLate(nowIso, state.geofence.morningDeadline);
      const allowAllocWork = session.role !== 'Subcontractor' && derivedPhase === 'Check-Out';
      const allocWorkItems = allowAllocWork ? draftsToWorkItems(allocWorkDrafts) : [];
      const primaryAllocWork = allocWorkItems[0];
      const computedWorkSummary = allowAllocWork
        ? formatMultiWorkSummary(allocWorkItems, allocBuilding)
        : undefined;

      onSubmitDlr({
        id: subId,
        attendanceDate: selectedDate,
        session: allocSession,
        attendancePhase: derivedPhase,
        photoCapturedHhMm: localPhotoHhMm,
        contractorId: allocContractorId,
        building: allocBuilding,
        shiftId: allocShiftId,
        labourIds: allocLabourIds,
        marks,
        photoKey: photoKeys[0],
        photoKeys,
        hasGroupPhoto: true,
        submittedBy: session.displayName,
        submittedByRole: session.role,
        submittedAt: nowIso,
        isLate,
        status: 'Submitted',
        verifiedBy: '',
        verifiedAt: '',
        engineerRemarks: '',
        hrApprovedBy: '',
        hrApprovedAt: '',
        hrRemarks: '',
        correctionReason: '',
        geofenceStatus: effectiveGpsStatus,
        geofenceDistanceMeters: liveGps?.distanceMeters,
        geofenceAccuracyMeters: liveGps?.accuracy,
        geofenceLat: liveGps?.lat,
        geofenceLng: liveGps?.lng,
        geofenceCheckedAt: liveGps?.checkedAt ?? nowIso,
        locationMeta: liveGps?.location ?? undefined,
        offlineSyncStatus: 'queued',
        floorLevel: allowAllocWork ? primaryAllocWork?.floorLevel : undefined,
        gridRef: allowAllocWork ? primaryAllocWork?.gridRef : undefined,
        // NMR / RATE is strictly assigned by HR during verification (never during field attendance)
        workBillingMode: undefined,
        workActivity: allowAllocWork ? primaryAllocWork?.workActivity : undefined,
        workOutputQty: allowAllocWork ? primaryAllocWork?.workOutputQty : undefined,
        workOutputUnit: allowAllocWork ? primaryAllocWork?.workOutputUnit : undefined,
        workRemarks: allowAllocWork ? primaryAllocWork?.workRemarks : undefined,
        materialShift: allowAllocWork ? primaryAllocWork?.materialShift : undefined,
        workItems: allowAllocWork && allocWorkItems.length > 0 ? allocWorkItems : undefined,
        workSummary: computedWorkSummary || undefined,
        eveningPhotoKeys: allocSession === 'Evening' ? photoKeys : undefined,
      });

      setAllocLabourIds([]);
      setAllocPhotoDataUrls([]);
      setAllocGridRef('');
      setAllocWorkActivity('');
      setAllocOutputQty('');
      setAllocWorkRemarks('');
      setAllocMaterialShift({ ...EMPTY_MATERIAL_SHIFT });
      setAllocWorkDrafts([createEmptyWorkDraft()]);
      setCopyMorningMsg('');
      setShowAllocForm(false);
    } finally {
      setAllocSubmitting(false);
    }
  };

  const fetchSharedPhotosForSub = async (sub: DlrSubmission) => {
    if (sharedPhotosByDlr[sub.id] || loadingPhotosFor[sub.id]) return;
    setLoadingPhotosFor((prev) => ({ ...prev, [sub.id]: true }));
    try {
      const res = await dbGetDlrPhotos(sub.id);
      if (res.photos.length > 0) {
        setSharedPhotosByDlr((prev) => ({ ...prev, [sub.id]: res.photos }));
        return;
      }
    } catch {
      /* fallback to local IndexedDB below */
    } finally {
      setLoadingPhotosFor((prev) => ({ ...prev, [sub.id]: false }));
    }

    // Offline / local fallback from IndexedDB
    const keys = sub.photoKeys?.length ? sub.photoKeys : sub.photoKey ? [sub.photoKey] : [];
    const fallback: StoredDlrPhotoDto[] = [];
    for (const k of keys) {
      try {
        const blob = await getPhotoBlob(k);
        if (!blob) continue;
        const dataUrl = await new Promise<string>((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result));
          r.readAsDataURL(blob);
        });
        fallback.push({
          photoKey: k,
          dlrId: sub.id,
          building: sub.building,
          contractorId: sub.contractorId,
          session: sub.session,
          dataUrl,
          capturedAt: sub.submittedAt,
          lat: sub.geofenceLat,
          lng: sub.geofenceLng,
          geofenceStatus: sub.geofenceStatus,
          uploadedBy: sub.submittedBy,
        });
      } catch {
        /* ignore missing blob */
      }
    }
    if (fallback.length > 0) {
      setSharedPhotosByDlr((prev) => ({ ...prev, [sub.id]: fallback }));
    }
  };

  const openVerification = (sub: DlrSubmission) => {
    setVerifyBuilding(sub.building);
    setVerifyContractorId(sub.contractorId);
    setVerifySubId(sub.id);
    const nextMarks: Record<string, LabourMark> = JSON.parse(JSON.stringify(sub.marks));
    const phase = resolveDlrPhotoPhase(sub, state.shifts);
    const checkInSub =
      phase === 'Check-In'
        ? sub
        : findPairedCheckInSubmission(state.dlrSubmissions, sub, state.shifts);
    const checkOutSub =
      phase === 'Check-Out'
        ? sub
        : findPairedCheckOutSubmission(state.dlrSubmissions, sub, state.shifts);
    const inPhotoHhMm = getSubmissionPhotoHhMm(checkInSub);
    const outPhotoHhMm = getSubmissionPhotoHhMm(checkOutSub);
    const subShift = state.shifts.find((s) => s.id === sub.shiftId);

    // Pre-fill unverified marks with actual Check-In / Check-Out photo timestamps
    if (sub.status === 'Submitted' || sub.status === 'Returned') {
      for (const lid of sub.labourIds) {
        const m = nextMarks[lid];
        if (!m) continue;
        const nextIn = inPhotoHhMm || m.inTime;
        const nextOut = outPhotoHhMm || m.outTime;
        const workerExits = state.earlyExits.filter(
          (ex) => ex.attendanceDate === sub.attendanceDate && ex.labourId === lid && ex.approvalStatus !== 'Rejected'
        );
        nextMarks[lid] = {
          ...m,
          inTime: nextIn,
          outTime: nextOut,
          approvedHours:
            m.verificationStatus === 'Present'
              ? computeWorkingIntervalHours(nextIn, nextOut, workerExits, subShift?.breakMinutes ?? 60)
              : 0,
        };
      }
    }

    setDraftMarks(nextMarks);
    setEngRemarks(sub.engineerRemarks || '');
    setWorkLogSavedMsg('');
    setWorkLogError('');
    const initialDrafts = submissionToWorkDrafts(sub);
    setVerifyWorkDrafts(initialDrafts);
    setVerifyWorkDraft(initialDrafts[0] ?? createEmptyWorkDraft());
    void fetchSharedPhotosForSub(sub);
  };

  const buildWorkPayloadFromDrafts = (
    drafts: WorkEntryFormValue[],
    eveningPhotoKeys?: string[]
  ): UpdateDlrWorkPayload => {
    const workItems = draftsToWorkItems(drafts);
    const primary = workItems[0];
    return {
      floorLevel: primary?.floorLevel,
      gridRef: primary?.gridRef,
      workBillingMode: primary?.workBillingMode,
      workActivity: primary?.workActivity,
      workOutputQty: primary?.workOutputQty,
      workOutputUnit: primary?.workOutputUnit,
      workRemarks: primary?.workRemarks,
      materialShift: primary?.materialShift,
      workItems,
      eveningPhotoKeys,
    };
  };

  const handleSaveVerifyWorkLog = async (targetSub: DlrSubmission) => {
    if (!onUpdateDlrWork) return;
    setSavingWorkLog(true);
    setWorkLogError('');
    setWorkLogSavedMsg('');
    try {
      const pmPhotos =
        activeContractorGroup?.eveningSub?.photoKeys ??
        (targetSub.session === 'Evening' ? targetSub.photoKeys : undefined);
      const res = await onUpdateDlrWork(
        targetSub.id,
        buildWorkPayloadFromDrafts(verifyWorkDrafts, pmPhotos)
      );
      setWorkLogSavedMsg(
        res.submission.workSummary
          ? `Saved to DB Work column: ${res.submission.workSummary}`
          : 'Work entry updated in database.'
      );
    } catch (err) {
      setWorkLogError(err instanceof Error ? err.message : 'Failed to save work log.');
    } finally {
      setSavingWorkLog(false);
    }
  };

  const verificationBuildings = useMemo(
    () =>
      summarizeBuildingsForVerification(
        filteredSubs,
        engineerAllowedBuildings && engineerAllowedBuildings.size > 0
          ? Array.from(engineerAllowedBuildings)
          : null,
        overlapsByDlrId
      ),
    [filteredSubs, engineerAllowedBuildings, overlapsByDlrId]
  );

  const effectiveVerifyBuilding = useMemo<AllowedBuilding | ''>(() => {
    if (verifyBuilding && verificationBuildings.some((b) => b.building === verifyBuilding)) {
      return verifyBuilding;
    }
    return verificationBuildings[0]?.building ?? '';
  }, [verifyBuilding, verificationBuildings]);

  const verificationContractors = useMemo(
    () =>
      effectiveVerifyBuilding
        ? groupContractorsInBuilding(
            filteredSubs,
            effectiveVerifyBuilding,
            contractorNameMap,
            labourMap,
            overlapsByDlrId
          )
        : [],
    [filteredSubs, effectiveVerifyBuilding, contractorNameMap, labourMap, overlapsByDlrId]
  );

  const activeContractorGroup = useMemo(
    () => verificationContractors.find((g) => g.contractorId === verifyContractorId) ?? null,
    [verificationContractors, verifyContractorId]
  );

  useEffect(() => {
    if (tab !== 'verify' || !activeContractorGroup) return;
    if (activeContractorGroup.morningSub) {
      void fetchSharedPhotosForSub(activeContractorGroup.morningSub);
    }
    if (activeContractorGroup.eveningSub) {
      void fetchSharedPhotosForSub(activeContractorGroup.eveningSub);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, activeContractorGroup?.contractorId, activeContractorGroup?.building]);

  const selectedVerifySub = daySubs.find((s) => s.id === verifySubId) ?? null;

  const billedGridsForBuildingFloor = useMemo(() => {
    const mapCodes = (building: string, floor: string) => {
      const codes: string[] = [];
      for (const bill of rabBills ?? []) {
        if (bill.building !== building) continue;
        for (const r of bill.markedGrids ?? []) {
          if (r.floorLevel && floor && r.floorLevel !== floor) continue;
          if (r.gridCode) codes.push(r.gridCode);
        }
      }
      return Array.from(new Set(codes));
    };
    return mapCodes;
  }, [rabBills]);

  const allocYesterdayJobs = useMemo(() => {
    const scoped = findYesterdayJobs(state.dlrSubmissions, selectedDate, {
      contractorId: allocContractorId || undefined,
      building: allocBuilding || undefined,
    });
    if (scoped.length > 0) return scoped;
    return findYesterdayJobs(state.dlrSubmissions, selectedDate, {
      contractorId: allocContractorId || undefined,
    });
  }, [state.dlrSubmissions, selectedDate, allocContractorId, allocBuilding]);

  const latestCopyableDlr = useMemo(() => {
    const exact = findLatestCopyableDlr(state.dlrSubmissions, selectedDate, {
      contractorId: allocContractorId || undefined,
      building: allocBuilding || undefined,
    });
    if (exact) return exact;
    return findLatestCopyableDlr(state.dlrSubmissions, selectedDate, {
      contractorId: allocContractorId || undefined,
    });
  }, [state.dlrSubmissions, selectedDate, allocContractorId, allocBuilding]);

  const handleCopyYesterdayCrewAndWork = () => {
    if (!latestCopyableDlr) return;
    const activeSet = new Set(
      state.labourers
        .filter((l) => l.active && l.contractorId === latestCopyableDlr.contractorId)
        .map((l) => l.id)
    );
    const copiedIds = latestCopyableDlr.labourIds
      .filter((id) => activeSet.size === 0 || activeSet.has(id))
      .slice(0, 10);

    setAllocContractorId(latestCopyableDlr.contractorId);
    setAllocBuilding(latestCopyableDlr.building);
    if (latestCopyableDlr.shiftId) setAllocShiftId(latestCopyableDlr.shiftId);
    if (latestCopyableDlr.floorLevel) setAllocFloorLevel(latestCopyableDlr.floorLevel);
    setAllocGridRef(latestCopyableDlr.gridRef ?? '');
    if (latestCopyableDlr.workBillingMode) setAllocBillingMode(latestCopyableDlr.workBillingMode);
    setAllocWorkActivity(latestCopyableDlr.workActivity ?? '');
    if (latestCopyableDlr.workOutputUnit) setAllocOutputUnit(latestCopyableDlr.workOutputUnit);
    setAllocOutputQty('');
    setAllocWorkRemarks(latestCopyableDlr.workRemarks ?? '');
    setAllocMaterialShift(
      latestCopyableDlr.materialShift
        ? { ...latestCopyableDlr.materialShift }
        : { ...EMPTY_MATERIAL_SHIFT }
    );
    setAllocLabourIds(copiedIds);
    setAllocPhotoDataUrls([]);
    setCopyMorningMsg(
      `Copied ${copiedIds.length} active worker(s) & work setup from ${latestCopyableDlr.attendanceDate} (${latestCopyableDlr.building}). Now capture today’s live GPS photo.`
    );
  };

  const verifyYesterdayJobs = useMemo(() => {
    if (!selectedVerifySub) return [];
    const scoped = findYesterdayJobs(state.dlrSubmissions, selectedVerifySub.attendanceDate, {
      contractorId: selectedVerifySub.contractorId,
      building: selectedVerifySub.building,
    });
    if (scoped.length > 0) return scoped;
    return findYesterdayJobs(state.dlrSubmissions, selectedVerifySub.attendanceDate, {
      contractorId: selectedVerifySub.contractorId,
    });
  }, [state.dlrSubmissions, selectedVerifySub]);

  const dayWorkEntries = useMemo(() => {
    const fromDb = workEntries.filter((e) => e.attendanceDate === selectedDate);
    if (fromDb.length > 0) return fromDb;
    // Also reflect any freshly queued DLR submissions with work logged before refresh
    return daySubs
      .filter((s) => Boolean(s.workSummary || s.workActivity || s.materialShift))
      .map((s) => ({
        id: `wrk_${s.id}`,
        dlrId: s.id,
        attendanceDate: s.attendanceDate,
        session: s.session,
        contractorId: s.contractorId,
        building: s.building,
        floorLevel: s.floorLevel,
        gridRef: s.gridRef,
        workBillingMode: s.workBillingMode,
        workActivity: s.workActivity || (s.materialShift ? 'Material Shifting' : 'General Work'),
        qty: s.materialShift?.qty ?? s.workOutputQty,
        unit: s.materialShift?.unit ?? s.workOutputUnit,
        materialShift: s.materialShift,
        workSummary:
          s.workSummary ||
          formatWorkSummary({
            workActivity: s.workActivity,
            workOutputQty: s.workOutputQty,
            workOutputUnit: s.workOutputUnit,
            building: s.building,
            floorLevel: s.floorLevel,
            gridRef: s.gridRef,
            materialShift: s.materialShift,
          }),
        workRemarks: s.workRemarks,
        photoKeys: s.eveningPhotoKeys ?? s.photoKeys ?? (s.photoKey ? [s.photoKey] : []),
        recordedBy: s.verifiedBy || s.submittedBy,
        updatedAt: s.verifiedAt || s.submittedAt,
      }));
  }, [workEntries, daySubs, selectedDate]);

  const handleSaveEarlyExit = () => {
    if (!exitLabourId) return;
    const labour = labourMap.get(exitLabourId);
    if (!labour) return;
    onRecordEarlyExit({
      id: `ex_${Date.now()}`,
      attendanceDate: selectedDate,
      labourId: labour.id,
      contractorId: labour.contractorId,
      building: exitBuilding,
      exitTime,
      returnTime: exitReturnTime,
      reason: exitReason,
      recordedBy: session.displayName,
      recordedByRole: session.role,
      corroboration: exitCorrob,
      approvalStatus: 'Pending',
      remarks: exitRemarks.trim(),
      createdAt: new Date().toISOString(),
    });
    setExitRemarks('');
    setExitReturnTime('');
    setShowExitForm(false);
  };

  const dayExits = useMemo(() => {
    const scoped = state.earlyExits.filter((ex) => {
      if (ex.attendanceDate !== selectedDate) return false;
      if (session.role === 'Subcontractor' && session.contractorId && ex.contractorId !== session.contractorId) {
        return false;
      }
      if (engineerAllowedBuildings && engineerAllowedBuildings.size > 0 && !engineerAllowedBuildings.has(ex.building)) {
        return false;
      }
      return true;
    });
    return filterEarlyExits(scoped, filters, contractorNameMap, labourLabelMap);
  }, [state.earlyExits, selectedDate, session, engineerAllowedBuildings, filters, contractorNameMap, labourLabelMap]);

  const morningCount = daySubs.filter((s) => s.session === 'Morning').reduce((s, d) => s + d.labourIds.length, 0);
  const eveningCount = daySubs.filter((s) => s.session === 'Evening').reduce((s, d) => s + d.labourIds.length, 0);
  const pendingVerifyCount = daySubs.filter((s) => s.status === 'Submitted').length;
  const filteredWorkerTotal = filteredSubs.reduce((sum, s) => sum + s.labourIds.length, 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">
            Daily Labour Attendance (DLR)
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Morning deadline {state.geofence.morningDeadline} · Final lock {state.geofence.finalRegistrationDeadline} · Evening roll call {state.geofence.eveningDeadline} (never overwrites Morning).
          </p>
        </div>
        <div className="flex flex-wrap items-center sm:justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={() => jumpToDate(todayIso)}
            className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
              selectedDate === todayIso
                ? 'bg-[#c81e1e] border-[#c81e1e] text-white'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            Today
          </button>
          <label className="sr-only" htmlFor="dlr-header-date">Jump to attendance date</label>
          <input
            id="dlr-header-date"
            type="date"
            value={selectedDate}
            onChange={(e) => jumpToDate(e.target.value)}
            className="px-3 py-2 text-xs font-mono-tabular bg-white border border-slate-300 rounded-lg"
          />
          {perms.canExportReports && (
            <>
              <button
                type="button"
                data-testid="export-dlr-pdf-btn"
                onClick={() =>
                  exportDlrSummaryPdf(state, selectedDate, {
                    contractorId:
                      session.role === 'Subcontractor' ? session.contractorId : undefined,
                    allowedBuildings: engineerAllowedBuildings
                      ? Array.from(engineerAllowedBuildings)
                      : undefined,
                    generatedBy: session.displayName,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap transition-colors"
              >
                <FileText className="w-3.5 h-3.5" />
                Export DLR PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  exportLabourDlrExcel(state, selectedDate, {
                    contractorId:
                      session.role === 'Subcontractor' ? session.contractorId : undefined,
                    allowedBuildings: engineerAllowedBuildings
                      ? Array.from(engineerAllowedBuildings)
                      : undefined,
                    includeRates: perms.canViewRates,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-slate-600" />
                Export Labours Excel
              </button>
              <button
                type="button"
                data-testid="open-half-month-excel-btn"
                onClick={() => {
                  setHmYearMonth((selectedDate || todayIso).slice(0, 7));
                  setHmPeriod(Number((selectedDate || todayIso).slice(8, 10)) <= 15 ? '1-15' : '16-END');
                  setShowHalfMonthModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap transition-colors"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Half-Month Excel (1-15 / 16-End)
              </button>
            </>
          )}
          {perms.canSubmitDlr && (
            <button
              type="button"
              onClick={() => {
                if (tab !== 'allocations') {
                  setTab('allocations');
                  setShowAllocForm(true);
                } else {
                  setShowAllocForm((v) => !v);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0b1220] hover:bg-slate-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Building Allocation
            </button>
          )}
          {perms.canRecordEarlyExit && tab === 'early-exits' && (
            <button
              type="button"
              onClick={() => setShowExitForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0b1220] hover:bg-slate-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Log Early Exit
            </button>
          )}
        </div>
      </div>

      {/* Compact Top Attendance Submit Rectangle — ONLY for Subcontractor, Site Engineer & Foreman */}
      {requiresGps && (
        <QuickAttendanceBar
          session={session}
          state={state}
          selectedDate={selectedDate}
          buildingList={buildingList}
          liveGps={liveGps}
          gpsChecking={gpsChecking}
          gpsError={gpsError}
          onClickGps={() => void verifyLiveSiteGeofence()}
          onSubmitDlr={onSubmitDlr}
        />
      )}

      {/* Live Site Geofence Verification Bar — strictly hidden for HR, Admin, Billing, QS, QC, Planning, IT, PM, Management & Employee */}
      {requiresGps && (
      <div
        className={`rounded-xl border px-4 py-3.5 flex flex-col gap-3 ${
          liveGps?.status === 'Inside'
            ? 'bg-emerald-50/90 border-emerald-200'
            : liveGps?.status === 'Poor GPS' || gpsPermissionDenied || gpsGuidance
            ? 'bg-amber-50/90 border-amber-200'
            : liveGps?.status === 'Outside'
            ? 'bg-red-50/90 border-red-200'
            : 'bg-white border-slate-200'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                liveGps?.status === 'Inside'
                  ? 'bg-emerald-600 text-white'
                  : liveGps?.status === 'Poor GPS' || gpsPermissionDenied || gpsGuidance
                  ? 'bg-amber-500 text-white'
                  : liveGps?.status === 'Outside'
                  ? 'bg-red-600 text-white'
                  : 'bg-slate-900 text-white'
              }`}
            >
              <MapPin className="w-4 h-4" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-900">
                  {liveGps?.status === 'Inside'
                    ? 'Live Geofence Verified · On Site'
                    : liveGps?.status === 'Poor GPS'
                    ? 'Live GPS · Low Accuracy Warning'
                    : liveGps?.status === 'Outside'
                    ? 'Outside Approved Site Geofence'
                    : gpsGuidance
                    ? gpsGuidance.title
                    : 'Site Geofence Verification Ready'}
                </span>
                {liveGps && (
                  <span className="text-[11px] font-mono-tabular font-semibold text-slate-700">
                    {liveGps.distanceMeters}m / {state.geofence.radiusMeters}m · ±{liveGps.accuracy}m
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-600">
                {gpsError ? (
                  <span className="text-amber-900 font-medium">{gpsError}</span>
                ) : liveGps ? (
                  <span>
                    Checked {liveGps.checkedAt.slice(11, 19)} · Lat {liveGps.lat.toFixed(5)}, Lng{' '}
                    {liveGps.lng.toFixed(5)}
                    {liveGps.location?.formatted ? ` · ${liveGps.location.formatted}` : ''}
                    {liveGps.reason ? ` · ${liveGps.reason}` : ''}
                  </span>
                ) : (
                  `Tap Verify GPS once per session. Village, Post, District, State & coordinates are stamped onto every In-Time / Out-Time group photo.`
                )}
              </p>
              <p className="text-[10px] font-mono-tabular text-slate-500">
                Configured Site Fence: {state.geofence.projectName} · Lat {state.geofence.centerLat.toFixed(5)}, Lng {state.geofence.centerLng.toFixed(5)} · ±{state.geofence.radiusMeters}m
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {gpsGuidance?.suggestOpenFullTab && typeof window !== 'undefined' && (
              <a
                href={window.location.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white border border-amber-400 hover:bg-amber-100 text-amber-950 text-xs font-semibold rounded-lg whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open App in Full Tab
              </a>
            )}
            <button
              type="button"
              onClick={() => void verifyLiveSiteGeofence()}
              disabled={gpsChecking}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 bg-[#0c1424] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
            >
              <LocateFixed className="w-3.5 h-3.5" />
              {gpsChecking ? 'Locating...' : liveGps || gpsGuidance ? 'Re-Verify GPS' : 'Verify On-Site GPS'}
            </button>
          </div>
        </div>
        {gpsGuidance && gpsGuidance.steps.length > 0 && (
          <ul className="pl-12 list-disc space-y-0.5 text-[11px] text-amber-950/90">
            {gpsGuidance.steps.map((step, i) => (
              <li key={`gps_step_${i}`}>{step}</li>
            ))}
          </ul>
        )}
      </div>
      )}

      {/* Anti-Duplication Alert: NMR daily labour touching RATE Subcontractor Bill drawing grids */}
      {nmrRateOverlaps.length > 0 && (
        <div
          role="alert"
          data-testid="dlr-antidup-banner"
          className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 space-y-1.5 text-xs text-amber-950"
        >
          <div className="flex flex-wrap items-center gap-2 font-bold text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Anti-Duplication Alert ({nmrRateOverlaps.length}) — NMR DLR Overlaps RATE Bill Drawing Grids
            </span>
          </div>
          <p className="text-[11px] text-amber-900/90 pl-6">
            Automatic cross-check flagged chipping/shuttering/mason gangs on Building + Floor + Grid already marked under a RATE contract. Verify before approving hours or certifying Subcontractor Bill payment.
          </p>
          <ul className="space-y-1 pl-6 list-disc text-[11px] text-amber-950">
            {nmrRateOverlaps.map((c, idx) => (
              <li key={`${c.dlrId}_${c.conflictingBillNumber}_${idx}`}>
                <span>{c.message}</span>
                {c.sameContractor && (
                  <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-red-100 border border-red-300 text-red-900 text-[10px] font-bold">
                    Same Contractor
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-slate-200/90 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Morning Headcount</div>
          <div className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">{morningCount}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">{daySubs.filter((s) => s.session === 'Morning').length} building list(s)</div>
        </div>
        <div className="bg-white border border-slate-200/90 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Evening Reconciliation</div>
          <div className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">{eveningCount}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Separate from Morning</div>
        </div>
        <div className="bg-white border border-slate-200/90 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Awaiting Verification</div>
          <div className="text-2xl font-bold font-mono-tabular text-amber-700 mt-1">{pendingVerifyCount}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {engineerAllowedBuildings ? `Scoped: ${Array.from(engineerAllowedBuildings).join(', ')}` : 'All buildings'}
          </div>
        </div>
        <div className="bg-white border border-slate-200/90 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">Unassigned / Exceptions</div>
          <div className="text-2xl font-bold font-mono-tabular text-red-700 mt-1">
            {unassigned.length + Object.keys(duplicates).length + nmrRateOverlaps.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {unassigned.length} unassigned · {Object.keys(duplicates).length} dup worker · {nmrRateOverlaps.length} NMR/RATE
          </div>
        </div>
      </div>

      {/* Quick-Jump Prior Week Date Strip & Batch Filter Toolbar */}
      <section
        aria-label="Quick-jump date picker and batch filters"
        className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-3.5"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 min-w-0">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#c81e1e] shrink-0" />
              <span className="text-xs font-bold text-slate-900 whitespace-nowrap">Quick-Jump Review Week</span>
            </div>
            <span className="text-[11px] font-mono-tabular text-slate-500 whitespace-nowrap pl-6 sm:pl-0">
              {quickJumpDays[0]?.iso} → {quickJumpDays[quickJumpDays.length - 1]?.iso}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-label="Previous week"
              onClick={() => {
                const prevAnchor = shiftIsoDate(stripAnchorDate, -7);
                setStripAnchorDate(prevAnchor);
                onSelectDate(prevAnchor);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev Week
            </button>
            <button
              type="button"
              aria-label="Next week"
              onClick={() => {
                const nextAnchor = shiftIsoDate(stripAnchorDate, 7);
                setStripAnchorDate(nextAnchor);
                onSelectDate(nextAnchor);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg"
            >
              Next Week
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            {recentDatesWithData.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap pl-1">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mr-0.5">
                  Logged:
                </span>
                {recentDatesWithData.slice(0, 3).map((item) => (
                  <button
                    key={item.date}
                    type="button"
                    onClick={() => jumpToDate(item.date)}
                    className={`px-2 py-1 text-[10px] font-mono-tabular font-semibold rounded border transition-colors ${
                      selectedDate === item.date
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {item.date.slice(5)} ({item.count})
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 7-Day Horizontal Quick-Jump Strip */}
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {quickJumpDays.map((day) => {
            const active = day.iso === selectedDate;
            return (
              <button
                key={day.iso}
                type="button"
                aria-label={`Jump to ${day.label} (${day.iso}), ${day.submissionCount} submissions`}
                aria-pressed={active}
                onClick={() => onSelectDate(day.iso)}
                className={`min-w-0 flex flex-col items-center justify-center rounded-lg border py-2 px-1 transition-colors ${
                  active
                    ? 'bg-[#0c1424] border-[#0c1424] text-white shadow-xs'
                    : day.submissionCount > 0
                    ? 'bg-slate-50 border-slate-300 text-slate-900 hover:bg-slate-100'
                    : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                }`}
              >
                <span
                  className={`text-[10px] font-semibold uppercase ${
                    active ? 'text-amber-300' : day.isToday ? 'text-[#c81e1e]' : 'text-slate-400'
                  }`}
                >
                  {day.shortDay}
                </span>
                <span className="text-sm font-bold font-mono-tabular leading-tight mt-0.5">
                  {day.dayNum}
                </span>
                <span
                  className={`mt-1 text-[10px] font-mono-tabular font-semibold ${
                    active
                      ? day.pendingCount > 0
                        ? 'text-amber-300'
                        : 'text-emerald-300'
                      : day.pendingCount > 0
                      ? 'text-amber-700'
                      : day.submissionCount > 0
                      ? 'text-emerald-700'
                      : 'text-slate-300'
                  }`}
                >
                  {day.submissionCount > 0 ? `${day.submissionCount} DLR` : '—'}
                </span>
              </button>
            );
          })}
        </div>

        {/* Batch Filter Toolbar */}
        <div className="pt-2.5 border-t border-slate-100 space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
            <div className="sm:col-span-2 lg:col-span-2 relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <label className="sr-only" htmlFor="dlr-batch-search">Search DLR submissions</label>
              <input
                id="dlr-batch-search"
                type="search"
                value={filters.searchQuery}
                onChange={(e) => setFilters((prev) => ({ ...prev, searchQuery: e.target.value }))}
                placeholder="Search contractor, worker, building, remarks..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 focus:bg-white border border-slate-200 rounded-lg outline-none focus:border-slate-400"
              />
            </div>

            <div>
              <label className="sr-only" htmlFor="dlr-filter-session">Filter by session</label>
              <select
                id="dlr-filter-session"
                value={filters.session}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, session: e.target.value as DlrSessionFilter }))
                }
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="ALL">All Sessions</option>
                <option value="Morning">Morning</option>
                <option value="Evening">Evening</option>
              </select>
            </div>

            <div>
              <label className="sr-only" htmlFor="dlr-filter-building">Filter by building</label>
              <select
                id="dlr-filter-building"
                value={filters.building}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, building: e.target.value as DlrBuildingFilter }))
                }
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg font-mono-tabular"
              >
                <option value="ALL">All Buildings</option>
                {buildingList.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="sr-only" htmlFor="dlr-filter-contractor">Filter by contractor</label>
              <select
                id="dlr-filter-contractor"
                value={filters.contractorId}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, contractorId: e.target.value }))
                }
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="ALL">All Contractors</option>
                {visibleContractors.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="sr-only" htmlFor="dlr-filter-status">Filter by status</label>
              <select
                id="dlr-filter-status"
                value={filters.status}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, status: e.target.value as DlrStatusFilter }))
                }
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="ALL">All Statuses</option>
                <option value="Submitted">Submitted</option>
                <option value="Verified">Verified</option>
                <option value="Returned">Returned</option>
                <option value="HR Approved">HR Approved</option>
                <option value="Rejected">Rejected</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <div className="flex items-center gap-2 flex-wrap">
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              <span>
                Showing <strong className="font-mono-tabular text-slate-900">{filteredSubs.length}</strong> of{' '}
                <strong className="font-mono-tabular text-slate-900">{daySubs.length}</strong> batch(es) on{' '}
                <strong className="font-mono-tabular text-slate-900">{selectedDate}</strong>
                {filteredSubs.length > 0 && (
                  <>
                    {' '}· <strong className="font-mono-tabular text-slate-900">{filteredWorkerTotal}</strong> worker(s)
                  </>
                )}
              </span>
              {activeFilterCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-semibold font-mono-tabular">
                  {activeFilterCount} active filter{activeFilterCount > 1 ? 's' : ''}
                </span>
              )}
            </div>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={() => setFilters(DEFAULT_DLR_FILTERS)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#c81e1e] hover:underline"
              >
                <X className="w-3.5 h-3.5" />
                Clear Filters
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Mode Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          {requiresGps && (
            <button
              type="button"
              data-testid="tab-submit-dlr"
              onClick={() => setTab('submit')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                tab === 'submit' ? 'bg-[#c81e1e] text-white' : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              Submit DLR
            </button>
          )}
          <button
            type="button"
            data-testid="tab-subcontractor-verify"
            onClick={() => setTab('verify')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
              tab === 'verify' ? 'bg-[#0b1220] text-white' : 'bg-white border border-slate-200 text-slate-600'
            }`}
          >
            Subcontractor Submissions ({pendingVerifyCount})
          </button>
          {(perms.canApproveHr || isSuperAdmin || session.role === 'Project Manager') && (
            <button
              type="button"
              data-testid="tab-hr-verify"
              onClick={() => setTab('hr-verify')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                tab === 'hr-verify' ? 'bg-emerald-800 text-white' : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              HR Verification ({state.dlrSubmissions.filter((s) => s.status === 'Verified').length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('allocations')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
              tab === 'allocations' ? 'bg-[#0b1220] text-white' : 'bg-white border border-slate-200 text-slate-600'
            }`}
          >
            All Building Lists ({filteredSubs.length})
          </button>
          <button
            type="button"
            data-testid="tab-work-log"
            onClick={() => setTab('work-log')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
              tab === 'work-log' ? 'bg-[#0b1220] text-white' : 'bg-white border border-slate-200 text-slate-600'
            }`}
          >
            Daily Work Log ({dayWorkEntries.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('early-exits')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
              tab === 'early-exits' ? 'bg-[#0b1220] text-white' : 'bg-white border border-slate-200 text-slate-600'
            }`}
          >
            Early Exit &amp; Return ({dayExits.length})
          </button>
        </div>

        {tab === 'allocations' && (
          <div className="flex items-center gap-1 bg-slate-200/70 p-1 rounded-lg">
            {(['ALL', 'Morning', 'Evening'] as DlrSessionFilter[]).map((sess) => (
              <button
                key={sess}
                type="button"
                onClick={() => setFilters((prev) => ({ ...prev, session: sess }))}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                  filters.session === sess ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {sess === 'ALL' ? 'All' : sess}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ALLOCATIONS TAB */}
      {tab === 'allocations' && (
        <div className="space-y-5">
          {showAllocForm && perms.canSubmitDlr && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Submit Building-Wise DLR Allocation &amp; Group Photo
                </h3>
                <div className="flex items-center gap-2">
                  {latestCopyableDlr && (
                    <button
                      type="button"
                      onClick={handleCopyYesterdayCrewAndWork}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold transition-colors whitespace-nowrap"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copy Yesterday ({latestCopyableDlr.attendanceDate.slice(5)} · {latestCopyableDlr.labourIds.length}w)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAllocForm(false)}
                    className="text-xs text-slate-500 hover:text-slate-800"
                  >
                    Close
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <select
                  aria-label="Attendance session"
                  value={allocSession}
                  onChange={(e) => {
                    setAllocSession(e.target.value as AttendanceSessionType);
                    setCopyMorningMsg('');
                  }}
                  className="px-3 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="Morning">Morning (In-Time Photo)</option>
                  <option value="Evening">Evening (Out-Time Photo)</option>
                </select>
                <select
                  aria-label="Subcontractor for DLR allocation"
                  value={allocContractorId}
                  disabled={session.role === 'Subcontractor'}
                  onChange={(e) => {
                    setAllocContractorId(e.target.value);
                    setAllocLabourIds([]);
                    setCopyMorningMsg('');
                  }}
                  className="px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                >
                  {visibleContractors.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <div className="space-y-1 sm:col-span-2 lg:col-span-1">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-semibold text-slate-700">Building / Zone</label>
                    <button
                      type="button"
                      onClick={() => setShowBuildingManager((v) => !v)}
                      className="text-[11px] font-bold text-[#c81e1e] hover:underline"
                    >
                      {showBuildingManager ? 'Close Manager' : '+ Add / Remove Building'}
                    </button>
                  </div>
                  <select
                    aria-label="Building code"
                    value={allocBuilding}
                    onChange={(e) => {
                      setAllocBuilding(e.target.value as AllowedBuilding);
                      setCopyMorningMsg('');
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono-tabular"
                  >
                    {buildingList.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </div>
                {showBuildingManager && (
                  <div className="sm:col-span-2 lg:col-span-4 bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2 text-xs">
                    <div className="font-bold text-slate-900">Manage Working Buildings &amp; Zones</div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={newBuildingCodeInput}
                        onChange={(e) => setNewBuildingCodeInput(e.target.value)}
                        placeholder="e.g. B01, Tower-A, Wing-C"
                        className="flex-1 px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const code = newBuildingCodeInput.trim().toUpperCase();
                          if (!code) return;
                          if (!buildingList.includes(code)) {
                            setBuildingList((prev) => [...prev, code]);
                          }
                          setAllocBuilding(code as AllowedBuilding);
                          setNewBuildingCodeInput('');
                        }}
                        className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white font-semibold rounded-lg"
                      >
                        Add Building
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {buildingList.map((b) => {
                        const isDefault = ALLOWED_BUILDINGS.includes(b as any);
                        return (
                          <span
                            key={b}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 rounded-lg font-mono-tabular text-[11px]"
                          >
                            {b}
                            {!isDefault && (
                              <button
                                type="button"
                                onClick={() => {
                                  setBuildingList((prev) => prev.filter((x) => x !== b));
                                  if (allocBuilding === b) {
                                    setAllocBuilding(buildingList[0] as AllowedBuilding);
                                  }
                                }}
                                className="text-red-700 font-bold ml-1 hover:text-red-900"
                                title="Remove custom building"
                              >
                                ×
                              </button>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}
                <select
                  aria-label="Shift schedule"
                  value={allocShiftId}
                  onChange={(e) => setAllocShiftId(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {state.shifts.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>

              {allocSession === 'Evening' && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="text-amber-950">
                    <span className="font-bold">Zero-typing Evening Shortcut:</span>{' '}
                    Copy workers, floor, grid &amp; work activity straight from Morning In-Time DLR.
                    {copyMorningMsg && (
                      <div className="text-[11px] text-amber-800 font-medium mt-0.5">{copyMorningMsg}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyMorningToEvening}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy Morning Workers &amp; Work
                  </button>
                </div>
              )}

              {/* Tap-Only Multi-Work & Material Shifting Panel (Engineers/Foremen/Admins on CHECK-OUT ONLY — never Check-In, never Subcontractors) */}
              {session.role !== 'Subcontractor' && (() => {
                const curShift = state.shifts.find((s) => s.id === allocShiftId);
                const curSched = getShiftPhotoSchedule(curShift);
                const isCheckOutAlloc = allocSession === curSched.checkOutSession;
                if (!isCheckOutAlloc) {
                  return (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900 font-medium">
                      Check-In ({allocSession}) records <strong>photos &amp; labour names only</strong> — work, grid &amp; quantity are entered on <strong>Check-Out ({curSched.checkOutSession})</strong>.
                    </div>
                  );
                }
                return (
                  <MultiWorkEntryPanel
                    building={allocBuilding}
                    availableBuildings={buildingList}
                    items={allocWorkDrafts}
                    onChange={setAllocWorkDrafts}
                    yesterdayJobs={allocYesterdayJobs}
                    onApplyYesterdayJob={applyYesterdayJobToAlloc}
                    billedGridCodesForFloor={(fl) => billedGridsForBuildingFloor(allocBuilding, fl)}
                    supportsSpeechDictation={supportsSpeechDictation}
                    isDictating={isDictating}
                    onToggleDictation={toggleVoiceDictation}
                    headingPrefix="Check-Out Work Entry"
                  />
                );
              })()}

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">
                    Select Registered Labourers ({allocLabourIds.length} selected)
                  </span>
                  <button
                    type="button"
                    onClick={() => setAllocLabourIds(contractorLabourers.map((l) => l.id))}
                    className="text-blue-700 font-medium hover:underline"
                  >
                    Select All ({contractorLabourers.length})
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto p-2 bg-slate-50 rounded-lg border border-slate-200">
                  {contractorLabourers.map((lb) => {
                    const checked = allocLabourIds.includes(lb.id);
                    return (
                      <label
                        key={lb.id}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border text-xs cursor-pointer ${
                          checked ? 'bg-blue-50 border-blue-400 text-blue-950' : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setAllocLabourIds((prev) =>
                                e.target.checked ? [...prev, lb.id] : prev.filter((id) => id !== lb.id)
                              )
                            }
                          />
                          <span className="truncate">
                            <span className="font-mono-tabular font-semibold">{lb.labourCode}</span> · {lb.name}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 px-1.5 py-0.5 rounded border text-[9px] font-bold ${
                            lb.billingType === 'RATE'
                              ? 'bg-sky-50 text-sky-800 border-sky-200'
                              : 'bg-purple-50 text-purple-800 border-purple-200'
                          }`}
                        >
                          {lb.billingType === 'RATE' ? 'RATE' : 'NMR'}
                        </span>
                      </label>
                    );
                  })}
                  {contractorLabourers.length === 0 && (
                    <div className="col-span-full py-4 text-center text-xs text-slate-500">
                      No active labourers registered for this subcontractor yet. Ask HR to add labourers in <strong>Labour &amp; Masters</strong>.
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      void handleCameraFileSelected(e.target.files?.[0] ?? null);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={allocPhotoDataUrls.length >= MAX_DLR_GROUP_PHOTOS}
                    onClick={() => cameraInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0b1220] hover:bg-slate-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-lg"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Take {allocSession === 'Morning' ? 'In-Time' : 'Out-Time'} Camera Photo
                  </button>
                  <button
                    type="button"
                    disabled={allocPhotoDataUrls.length >= MAX_DLR_GROUP_PHOTOS}
                    onClick={captureGroupFrame}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed text-slate-800 text-xs font-semibold rounded-lg"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    Stamp {allocSession === 'Morning' ? 'In-Time' : 'Out-Time'} Frame ({allocPhotoDataUrls.length}/{MAX_DLR_GROUP_PHOTOS})
                  </button>
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-mono-tabular font-semibold ${
                      allocPhotoDataUrls.length > 0 ? 'text-emerald-700' : 'text-slate-500'
                    }`}
                  >
                    {allocPhotoDataUrls.length > 0 && <CheckCircle2 className="w-3.5 h-3.5" />}
                    {allocPhotoDataUrls.length} / {MAX_DLR_GROUP_PHOTOS} watermarked photos
                  </span>
                  <canvas ref={photoCanvasRef} className="hidden" />
                </div>
                <p className="text-[11px] text-slate-500">
                  Group photo rule: 1 photo covers max 10 workers (need {getRequiredPhotoCount(Math.max(allocLabourIds.length, 1))} photo{getRequiredPhotoCount(Math.max(allocLabourIds.length, 1)) > 1 ? 's' : ''} for {allocLabourIds.length} selected; up to {MAX_DLR_GROUP_PHOTOS} photos). Every photo is stamped with Village, Post, District, State, date, exact time, building, headcount &amp; GPS latitude/longitude.
                </p>

                {allocPhotoDataUrls.length > 0 && (
                  <div className="flex flex-wrap gap-2.5 p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                    {allocPhotoDataUrls.map((url, idx) => (
                      <div
                        key={`group_frame_${idx}`}
                        className="relative group rounded-md overflow-hidden border border-slate-300 bg-slate-900 w-36 h-20 shrink-0 cursor-pointer"
                        onClick={() =>
                          setLightboxPhoto({
                            dataUrl: url,
                            caption: `${allocBuilding} · ${allocSession === 'Morning' ? 'In-Time (Morning)' : 'Out-Time (Evening)'} Photo #${idx + 1}`,
                            meta: `${selectedDate} · ${contractorMap.get(allocContractorId)?.name ?? ''} · ${allocLabourIds.length} workers`,
                          })
                        }
                      >
                        <img
                          src={url}
                          alt={`${allocBuilding} ${allocSession} group evidence ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute left-1 bottom-1 px-1.5 py-0.5 bg-slate-950/85 text-white text-[9px] font-mono-tabular rounded">
                          {allocSession === 'Morning' ? 'IN' : 'OUT'} #{idx + 1}
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove group photo ${idx + 1}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setAllocPhotoDataUrls((prev) => prev.filter((_, pIdx) => pIdx !== idx));
                          }}
                          className="absolute right-1 top-1 p-0.5 bg-slate-950/80 hover:bg-red-700 text-white rounded-full"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {candidateNmrOverlaps.length > 0 && (
                <div
                  role="alert"
                  data-testid="dlr-candidate-antidup-alert"
                  className="bg-amber-50 border border-amber-400 rounded-lg px-3.5 py-2.5 space-y-1 text-xs text-amber-950"
                >
                  <div className="flex items-center gap-1.5 font-bold text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                    Anti-Duplication Alert: This NMR grid overlaps {candidateNmrOverlaps.length} RATE Subcontractor Bill drawing grid(s)
                  </div>
                  <ul className="space-y-0.5 pl-5 list-disc text-[11px] text-amber-900">
                    {candidateNmrOverlaps.map((c, idx) => (
                      <li key={`cand_${c.conflictingBillNumber}_${idx}`}>
                        {c.message}
                      </li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-amber-800 pl-5">
                    You may still submit for Site Engineer review; it will stay flagged in both DLR and Subcontractors Bills until cleared.
                  </p>
                </div>
              )}

              {allocError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {allocError}
                </div>
              )}

              <button
                type="button"
                disabled={allocSubmitting || (session.role === 'Subcontractor' && liveGps?.status === 'Outside')}
                onClick={() => void handleCreateAllocation()}
                className="px-4 py-2 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-lg"
              >
                {allocSubmitting
                  ? 'Uploading photos & saving...'
                  : `Submit ${allocBuilding} ${allocSession === 'Morning' ? 'In-Time (Morning)' : 'Out-Time (Evening)'} DLR`}
              </button>
            </div>
          )}

          {/* Building Submissions Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredSubs.map((sub) => {
              const contractor = contractorMap.get(sub.contractorId);
              const subOverlaps = overlapsByDlrId.get(sub.id) ?? [];
              return (
                <div
                  key={sub.id}
                  className={`bg-white rounded-xl p-5 space-y-3 border ${
                    subOverlaps.length > 0
                      ? 'border-amber-400 ring-1 ring-amber-200/80'
                      : 'border-slate-200/90'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular text-sm font-bold text-slate-900">
                          {sub.building}
                        </span>
                        <span className="text-xs text-slate-500">· {sub.session}</span>
                        {sub.isLate && (
                          <span className="text-[11px] font-semibold text-amber-700">· Late Submission</span>
                        )}
                      </div>
                      <div className="text-xs font-semibold text-slate-700 mt-0.5">
                        {contractor?.name ?? sub.contractorId}
                      </div>
                    </div>
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-semibold transition-all duration-300 ease-out motion-reduce:transition-none ${getSubmissionStatusBadgeClass(
                        sub.status
                      )}`}
                    >
                      {sub.status}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
                    <span className="font-mono-tabular font-semibold text-slate-900">
                      {sub.labourIds.length} labourers
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono-tabular">
                      <Camera className="w-3.5 h-3.5 text-slate-400" />
                      {sub.hasGroupPhoto
                        ? `${sub.photoKeys?.length || 1} / ${MAX_DLR_GROUP_PHOTOS} group photo${
                            (sub.photoKeys?.length || 1) > 1 ? 's' : ''
                          }`
                        : 'Photo missing'}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono-tabular">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {sub.submittedAt.slice(11, 16)}
                    </span>
                    {sub.geofenceStatus === 'Inside' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800 font-mono-tabular">
                        <MapPin className="w-3 h-3 text-emerald-600" />
                        On-Site Verified · {sub.geofenceDistanceMeters ?? 0}m
                      </span>
                    ) : sub.geofenceStatus === 'Poor GPS' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800 font-mono-tabular">
                        <MapPin className="w-3 h-3 text-amber-600" />
                        Poor GPS · ±{sub.geofenceAccuracyMeters ?? 0}m
                      </span>
                    ) : sub.geofenceStatus === 'Outside' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-[11px] font-semibold text-red-800 font-mono-tabular">
                        <MapPin className="w-3 h-3 text-red-600" />
                        Outside Fence · {sub.geofenceDistanceMeters ?? 0}m
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                        <MapPin className="w-3 h-3" />
                        No GPS fix
                      </span>
                    )}
                    {sub.offlineSyncStatus === 'queued' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-[11px] font-semibold text-amber-900">
                        Queued Offline
                      </span>
                    )}
                    {sub.offlineSyncStatus === 'conflict' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 border border-red-300 text-[11px] font-semibold text-red-900">
                        Sync Conflict
                      </span>
                    )}
                  </div>

                  {(sub.workSummary || sub.floorLevel || sub.gridRef || sub.workActivity || sub.workBillingMode || sub.materialShift) && (
                    <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 space-y-1.5 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500 mr-0.5">
                          Work:
                        </span>
                        {sub.workBillingMode && (
                          <span
                            className={`px-1.5 py-0.5 rounded border font-bold text-[10px] ${
                              sub.workBillingMode === 'NMR'
                                ? 'bg-purple-50 text-purple-800 border-purple-200'
                                : 'bg-sky-50 text-sky-800 border-sky-200'
                            }`}
                          >
                            {sub.workBillingMode}
                          </span>
                        )}
                        {sub.floorLevel && (
                          <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-700 font-medium text-[10px]">
                            {sub.floorLevel}
                          </span>
                        )}
                        {sub.gridRef && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 font-mono-tabular font-semibold text-[10px]">
                            Grid {sub.gridRef}
                          </span>
                        )}
                        {sub.session === 'Evening' && sub.hasGroupPhoto && (
                          <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-900 font-semibold text-[10px]">
                            Out-Time Photo
                          </span>
                        )}
                      </div>
                      <div className="font-semibold text-slate-800 leading-snug">
                        {sub.workSummary ||
                          formatWorkSummary({
                            workActivity: sub.workActivity,
                            workOutputQty: sub.workOutputQty,
                            workOutputUnit: sub.workOutputUnit,
                            building: sub.building,
                            floorLevel: sub.floorLevel,
                            gridRef: sub.gridRef,
                            materialShift: sub.materialShift,
                          }) ||
                          sub.workActivity ||
                          'Work logged'}
                      </div>
                    </div>
                  )}

                  {subOverlaps.length > 0 && (
                    <div
                      role="alert"
                      className="bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 text-[11px] text-amber-950 space-y-0.5"
                    >
                      <div className="flex items-center gap-1.5 font-bold text-amber-900">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        Anti-Duplication Alert · Overlaps RATE Bill{' '}
                        {Array.from(new Set(subOverlaps.map((o) => o.conflictingBillNumber))).join(', ')}
                      </div>
                      <div className="text-amber-900">
                        {subOverlaps
                          .map((o) => `${o.conflictingWorkType} (Grid ${o.gridCode})`)
                          .join(' · ')}
                        {subOverlaps.some((o) => o.sameContractor) ? ' — Same Subcontractor!' : ''}
                      </div>
                    </div>
                  )}

                  {sub.engineerRemarks && (
                    <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2">
                      {sub.engineerRemarks}
                    </p>
                  )}

                  {perms.canVerifyAssignedBuildings && (
                    <button
                      type="button"
                      onClick={() => {
                        openVerification(sub);
                        setTab('verify');
                      }}
                      className="text-xs font-semibold text-blue-700 hover:underline"
                    >
                      Review &amp; Verify Individual Labourers →
                    </button>
                  )}
                </div>
              );
            })}
            {filteredSubs.length === 0 && (
              <div className="col-span-full bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500 space-y-2">
                <div>
                  {activeFilterCount > 0
                    ? `No DLR submissions match your active filters for ${selectedDate}.`
                    : `No DLR submissions found for ${selectedDate} in your role scope.`}
                </div>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilters(DEFAULT_DLR_FILTERS)}
                    className="text-xs font-semibold text-[#c81e1e] hover:underline"
                  >
                    Clear Filters
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Unassigned Active Labourers Exception List */}
          {unassigned.length > 0 && (
            <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                <UserX className="w-4 h-4 text-amber-700" />
                Unassigned Active Labourers ({unassigned.length}) — Not listed in Morning DLR for {selectedDate}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-amber-900/90">
                {unassigned.map((u) => (
                  <span key={u.id}>
                    <span className="font-mono-tabular font-semibold">{u.labourCode}</span> {u.name} (
                    {contractorMap.get(u.contractorId)?.name})
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SITE ENGINEER 3-STEP VERIFICATION TAB: Building -> Subcontractor -> Labours & Shared Photos */}
      {tab === 'verify' && (
        <div className="space-y-5">
          {/* Step 1: Building Selector Chips */}
          <div className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Building2 className="w-4 h-4 text-[#c81e1e]" />
                Step 1: Select Building ({verificationBuildings.length})
              </div>
              <span className="text-[11px] text-slate-500">
                Only subcontractors &amp; labourers working in the selected building are displayed below.
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {verificationBuildings.map((b) => {
                const active = effectiveVerifyBuilding === b.building;
                return (
                  <button
                    key={b.building}
                    type="button"
                    data-testid={`verify-building-${b.building}`}
                    onClick={() => {
                      setVerifyBuilding(b.building);
                      setVerifyContractorId('');
                      setVerifySubId('');
                    }}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-semibold font-mono-tabular transition-colors ${
                      active
                        ? 'bg-[#0b1220] border-[#0b1220] text-white shadow-xs'
                        : b.pendingCount > 0
                        ? 'bg-amber-50/80 border-amber-300 text-slate-900 hover:bg-amber-100'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span>{b.building}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                        active
                          ? 'bg-white/20 text-white'
                          : b.pendingCount > 0
                          ? 'bg-amber-200 text-amber-950'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {b.pendingCount > 0 ? `${b.pendingCount} pending` : `${b.workerCount} workers`}
                    </span>
                    {b.overlapCount > 0 && (
                      <AlertTriangle className={`w-3.5 h-3.5 ${active ? 'text-amber-300' : 'text-amber-600'}`} />
                    )}
                  </button>
                );
              })}
              {verificationBuildings.length === 0 && (
                <p className="text-xs text-slate-500">
                  No building submissions found for {selectedDate} in your assigned scope.
                </p>
              )}
            </div>
          </div>

          {effectiveVerifyBuilding && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Step 2: Subcontractor List in Selected Building */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold text-slate-600 uppercase tracking-wide">
                  Step 2: Subcontractors in {effectiveVerifyBuilding} ({verificationContractors.length})
                </h3>
                {verificationContractors.map((grp) => {
                  const selected = verifyContractorId === grp.contractorId;
                  return (
                    <button
                      key={grp.contractorId}
                      type="button"
                      data-testid={`verify-contractor-${grp.contractorId}`}
                      onClick={() => {
                        setVerifyContractorId(grp.contractorId);
                        const preferred =
                          grp.morningSub?.status === 'Submitted'
                            ? grp.morningSub
                            : grp.eveningSub?.status === 'Submitted'
                            ? grp.eveningSub
                            : grp.morningSub ?? grp.eveningSub ?? grp.allSubmissions[0];
                        if (preferred) openVerification(preferred);
                        if (grp.morningSub) void fetchSharedPhotosForSub(grp.morningSub);
                        if (grp.eveningSub) void fetchSharedPhotosForSub(grp.eveningSub);
                      }}
                      className={`w-full text-left p-4 rounded-xl border transition-colors space-y-2 ${
                        selected
                          ? 'bg-[#0b1220] border-[#0b1220] text-white'
                          : grp.overlapCount > 0
                          ? 'bg-amber-50/70 border-amber-300 text-slate-900 hover:bg-amber-50'
                          : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold">{grp.contractorName}</div>
                          <div className={`text-[11px] font-mono-tabular mt-0.5 ${selected ? 'text-slate-300' : 'text-slate-500'}`}>
                            {grp.uniqueLabourIds.length} workers · {grp.nmrCount} NMR · {grp.rateCount} RATE
                          </div>
                        </div>
                        {grp.pendingCount > 0 && (
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              selected ? 'bg-amber-400/20 text-amber-300' : 'bg-amber-100 text-amber-900'
                            }`}
                          >
                            {grp.pendingCount} pending
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                        <span
                          className={`px-2 py-0.5 rounded border ${
                            grp.morningSub
                              ? selected
                                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : selected
                              ? 'bg-white/10 border-white/15 text-slate-400'
                              : 'bg-slate-100 border-slate-200 text-slate-400'
                          }`}
                        >
                          {grp.morningSub ? 'AM In-Time ✓' : 'No AM Photo'}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border ${
                            grp.eveningSub
                              ? selected
                                ? 'bg-sky-500/20 border-sky-400/40 text-sky-200'
                                : 'bg-sky-50 border-sky-200 text-sky-800'
                              : selected
                              ? 'bg-white/10 border-white/15 text-slate-400'
                              : 'bg-slate-100 border-slate-200 text-slate-400'
                          }`}
                        >
                          {grp.eveningSub ? 'PM Out-Time ✓' : 'No PM Photo'}
                        </span>
                        {grp.overlapCount > 0 && (
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-bold ${
                              selected
                                ? 'bg-amber-400/20 text-amber-300 border border-amber-400/40'
                                : 'bg-amber-100 text-amber-900 border border-amber-300'
                            }`}
                          >
                            <AlertTriangle className="w-2.5 h-2.5" />
                            RATE Overlap
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
                {verificationContractors.length === 0 && (
                  <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
                    No subcontractors submitted DLR for {effectiveVerifyBuilding} on {selectedDate}.
                  </div>
                )}
              </div>

              {/* Step 3: Side-by-Side Shared Photos + Labour In/Out Verification */}
              <div className="lg:col-span-2">
                {selectedVerifySub ? (
                  <div className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          Step 3: {selectedVerifySub.building} · {contractorMap.get(selectedVerifySub.contractorId)?.name ?? selectedVerifySub.contractorId}
                          {selectedVerifySub.floorLevel ? ` · ${selectedVerifySub.floorLevel}` : ''}
                          {selectedVerifySub.gridRef ? ` · Grid ${selectedVerifySub.gridRef}` : ''}
                        </h3>
                        <p className="text-xs text-slate-500">
                          {selectedVerifySub.session === 'Morning' ? 'In-Time (Morning)' : 'Out-Time (Evening)'} submission
                          {selectedVerifySub.workBillingMode ? ` · ${selectedVerifySub.workBillingMode} Mode` : ''}
                          {selectedVerifySub.workActivity
                            ? ` (${selectedVerifySub.workActivity}${selectedVerifySub.workOutputQty ? `: ${selectedVerifySub.workOutputQty} ${selectedVerifySub.workOutputUnit ?? ''}` : ''})`
                            : ''}
                          {' '}· Check watermarked photos, NMR/RATE tag &amp; In/Out hours.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {activeContractorGroup && activeContractorGroup.allSubmissions.length > 1 && (
                          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                            {activeContractorGroup.allSubmissions.map((s) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => openVerification(s)}
                                className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                                  selectedVerifySub.id === s.id
                                    ? 'bg-[#0b1220] text-white'
                                    : 'text-slate-600 hover:bg-slate-200'
                                }`}
                              >
                                {s.session === 'Morning' ? 'In-Time (AM)' : 'Out-Time (PM)'}
                              </button>
                            ))}
                          </div>
                        )}
                        <ShieldCheck className="w-5 h-5 text-blue-600 shrink-0" />
                      </div>
                    </div>

                    {/* Side-by-Side Shared DB Watermarked Photos (In-Time AM vs Out-Time PM) */}
                    {(() => {
                      const amSub = activeContractorGroup?.morningSub ?? (selectedVerifySub.session === 'Morning' ? selectedVerifySub : null);
                      const pmSub = activeContractorGroup?.eveningSub ?? (selectedVerifySub.session === 'Evening' ? selectedVerifySub : null);
                      const renderPhotoPanel = (label: string, targetSub: DlrSubmission | null, tone: 'emerald' | 'sky') => {
                        const photos = targetSub ? sharedPhotosByDlr[targetSub.id] ?? [] : [];
                        const isLoading = targetSub ? Boolean(loadingPhotosFor[targetSub.id]) : false;
                        return (
                          <div
                            className={`rounded-lg border p-3 space-y-2 ${
                              tone === 'emerald' ? 'bg-emerald-50/40 border-emerald-200' : 'bg-sky-50/40 border-sky-200'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
                              <span className={tone === 'emerald' ? 'text-emerald-900' : 'text-sky-900'}>
                                {label}
                              </span>
                              <span className="font-mono-tabular text-slate-600 whitespace-nowrap">
                                {targetSub ? `${photos.length || targetSub.photoKeys?.length || 0} photo(s)` : 'Not submitted'}
                              </span>
                            </div>
                            {!targetSub ? (
                              <div className="h-28 rounded border border-dashed border-slate-300 bg-white/70 flex items-center justify-center text-[11px] text-slate-400">
                                Waiting for subcontractor upload
                              </div>
                            ) : isLoading ? (
                              <div className="h-28 rounded bg-white/80 flex items-center justify-center text-[11px] text-slate-500">
                                Loading watermarked photos from DB...
                              </div>
                            ) : photos.length > 0 ? (
                              <div className="flex gap-2 overflow-x-auto pb-1">
                                {photos.map((ph, i) => (
                                  <button
                                    key={ph.photoKey}
                                    type="button"
                                    onClick={() =>
                                      setLightboxPhoto({
                                        dataUrl: ph.dataUrl,
                                        caption: `${label} · ${ph.building} · Photo #${i + 1}`,
                                        meta: `Captured ${ph.capturedAt.replace('T', ' ').slice(0, 19)}${
                                          ph.geofenceStatus ? ` · ${ph.geofenceStatus}` : ''
                                        }${
                                          typeof ph.lat === 'number' && typeof ph.lng === 'number'
                                            ? ` · ${ph.lat.toFixed(5)}, ${ph.lng.toFixed(5)}`
                                            : ''
                                        }`,
                                      })
                                    }
                                    className="relative group shrink-0 w-44 h-28 rounded-md overflow-hidden border border-slate-300 bg-slate-900"
                                  >
                                    <img
                                      src={ph.dataUrl}
                                      alt={`${label} ${i + 1}`}
                                      className="w-full h-full object-cover"
                                    />
                                    <span className="absolute right-1.5 top-1.5 p-1 rounded-full bg-slate-950/75 text-white opacity-90 group-hover:opacity-100">
                                      <ZoomIn className="w-3 h-3" />
                                    </span>
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <div className="h-28 rounded border border-dashed border-slate-300 bg-white/70 flex items-center justify-center text-[11px] text-slate-500 px-3 text-center">
                                Photo metadata recorded ({targetSub.photoKeys?.length || 1} key), awaiting shared image upload from device.
                              </div>
                            )}
                          </div>
                        );
                      };
                      const amCount = amSub?.labourIds.length ?? 0;
                      const pmCount = pmSub?.labourIds.length ?? 0;
                      const countsMatch = amSub && pmSub ? amCount === pmCount : null;
                      const amTime = getSubmissionPhotoHhMm(amSub);
                      const pmTime = getSubmissionPhotoHhMm(pmSub);
                      return (
                        <div className="space-y-2.5">
                          {(amSub || pmSub) && (
                            <div
                              className={`rounded-lg border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                                countsMatch === true
                                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                                  : countsMatch === false
                                  ? 'bg-amber-50/80 border-amber-300 text-amber-950'
                                  : 'bg-slate-50 border-slate-200 text-slate-700'
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium">
                                <span className="font-bold">Morning vs Evening Check:</span>
                                <span className="font-mono-tabular">
                                  AM: {amSub ? `${amCount}w${amTime ? ` @ ${amTime}` : ''}` : 'Missing'}
                                </span>
                                <span className="text-slate-400">vs</span>
                                <span className="font-mono-tabular">
                                  PM: {pmSub ? `${pmCount}w${pmTime ? ` @ ${pmTime}` : ''}` : 'Pending'}
                                </span>
                              </div>
                              <span
                                className={`font-bold uppercase tracking-wide text-[10px] ${
                                  countsMatch === true
                                    ? 'text-emerald-700'
                                    : countsMatch === false
                                    ? 'text-amber-800'
                                    : 'text-slate-500'
                                }`}
                              >
                                {countsMatch === true
                                  ? 'Crew Match'
                                  : countsMatch === false
                                  ? `Count Diff (${pmCount - amCount > 0 ? `+${pmCount - amCount}` : pmCount - amCount})`
                                  : 'One Session Logged'}
                              </span>
                            </div>
                          )}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {renderPhotoPanel('In-Time (Morning) Watermarked Photos', amSub, 'emerald')}
                            {renderPhotoPanel('Out-Time (Evening) Watermarked Photos', pmSub, 'sky')}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Engineer-Only Check-Out Multi-Work Entry (NEVER asked on Check-In — Check-In verifies photos & names only) */}
                    {perms.canVerifyAssignedBuildings && onUpdateDlrWork && (() => {
                      const phase = resolveDlrPhotoPhase(selectedVerifySub, state.shifts);
                      if (phase !== 'Check-Out') {
                        return (
                          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900 font-medium">
                            Check-In verification checks <strong>photos &amp; labour names only</strong>. Work, grid &amp; quantity are entered on the <strong>Check-Out</strong> photo submission.
                          </div>
                        );
                      }
                      return (
                        <div className="space-y-2.5">
                          <MultiWorkEntryPanel
                            compact
                            headingPrefix={`Check-Out Work · ${selectedVerifySub.building}`}
                            building={selectedVerifySub.building}
                            availableBuildings={buildingList}
                            items={verifyWorkDrafts}
                            onChange={(next) => {
                              setVerifyWorkDrafts(next);
                              if (next[0]) setVerifyWorkDraft(next[0]);
                              setWorkLogSavedMsg('');
                            }}
                            yesterdayJobs={verifyYesterdayJobs}
                            onApplyYesterdayJob={applyYesterdayJobToVerify}
                            billedGridCodesForFloor={(fl) =>
                              billedGridsForBuildingFloor(selectedVerifySub.building, fl)
                            }
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-[11px] min-w-0">
                              {workLogSavedMsg && (
                                <span className="text-emerald-700 font-semibold">{workLogSavedMsg}</span>
                              )}
                              {workLogError && (
                                <span className="text-red-700 font-semibold">{workLogError}</span>
                              )}
                            </div>
                            <button
                              type="button"
                              data-testid="save-verify-work-log-btn"
                              disabled={savingWorkLog}
                              onClick={() => void handleSaveVerifyWorkLog(selectedVerifySub)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0c1424] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-amber-400" />
                              {savingWorkLog ? 'Saving Work Log...' : 'Save Work Log to DB'}
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    {(overlapsByDlrId.get(selectedVerifySub.id)?.length ?? 0) > 0 && (
                      <div
                        role="alert"
                        data-testid="dlr-verify-antidup-alert"
                        className="bg-amber-50 border border-amber-400 rounded-lg px-3.5 py-2.5 space-y-1 text-xs text-amber-950"
                      >
                        <div className="flex items-center gap-1.5 font-bold text-amber-900">
                          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                          Site Engineer Cross-Check: Potential Double Billing Detected
                        </div>
                        <ul className="space-y-0.5 pl-5 list-disc text-[11px] text-amber-900">
                          {(overlapsByDlrId.get(selectedVerifySub.id) ?? []).map((c, idx) => (
                            <li key={`ver_${c.conflictingBillNumber}_${idx}`}>{c.message}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {(() => {
                      const vPhase = resolveDlrPhotoPhase(selectedVerifySub, state.shifts);
                      const vShift = state.shifts.find((s) => s.id === selectedVerifySub.shiftId);
                      const vSchedule = getShiftPhotoSchedule(vShift);
                      const vCheckInSub =
                        vPhase === 'Check-In'
                          ? selectedVerifySub
                          : findPairedCheckInSubmission(state.dlrSubmissions, selectedVerifySub, state.shifts);
                      const vCheckOutSub =
                        vPhase === 'Check-Out'
                          ? selectedVerifySub
                          : findPairedCheckOutSubmission(state.dlrSubmissions, selectedVerifySub, state.shifts);
                      const vInPhoto = getSubmissionPhotoHhMm(vCheckInSub);
                      const vOutPhoto = getSubmissionPhotoHhMm(vCheckOutSub);
                      const mismatchErrors: string[] = [];
                      for (const lid of selectedVerifySub.labourIds) {
                        const m = draftMarks[lid] ?? selectedVerifySub.marks[lid];
                        if (!m || m.verificationStatus !== 'Present') continue;
                        const lbName = labourMap.get(lid)?.name ?? lid;
                        const inRes = checkTimeAgainstPhoto(m.inTime, vInPhoto, 'In-Time', PHOTO_TIME_TOLERANCE_MINUTES);
                        if (!inRes.valid) mismatchErrors.push(`${lbName}: ${inRes.message}`);
                        const outRes = checkTimeAgainstPhoto(m.outTime, vOutPhoto, 'Out-Time', PHOTO_TIME_TOLERANCE_MINUTES);
                        if (!outRes.valid) mismatchErrors.push(`${lbName}: ${outRes.message}`);
                        const durRes = checkMaxShiftDuration(m.inTime, m.outTime, MAX_SHIFT_HOURS);
                        if (!durRes.valid) mismatchErrors.push(`${lbName}: ${durRes.message}`);
                      }
                      const hasTimeMismatch = mismatchErrors.length > 0;
                      return (
                        <div className="space-y-3">
                          {(vInPhoto || vOutPhoto) && (
                            <div
                              data-testid="verify-photo-time-strip"
                              className={`rounded-lg border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                                hasTimeMismatch
                                  ? 'bg-red-50 border-red-300 text-red-900'
                                  : 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span className="font-bold">
                                  {vSchedule.shiftKind === 'night' ? 'Night Shift' : 'Day Shift'} Time Rules (±{PHOTO_TIME_TOLERANCE_MINUTES}m vs photo · Max {MAX_SHIFT_HOURS}h shift):
                                </span>
                                <span className="font-mono-tabular">
                                  In Photo: <strong>{vInPhoto || '—'}</strong>
                                </span>
                                <span className="font-mono-tabular">
                                  Out Photo: <strong>{vOutPhoto || '—'}</strong>
                                </span>
                              </div>
                              {perms.canVerifyAssignedBuildings && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDraftMarks((prev) => {
                                      const next = { ...prev };
                                      for (const lid of selectedVerifySub.labourIds) {
                                        const cur = next[lid] ?? selectedVerifySub.marks[lid];
                                        if (!cur) continue;
                                        const nextIn = vInPhoto || cur.inTime;
                                        const nextOut = vOutPhoto || cur.outTime;
                                        const workerExits = state.earlyExits.filter(
                                          (ex) =>
                                            ex.attendanceDate === selectedVerifySub.attendanceDate &&
                                            ex.labourId === lid &&
                                            ex.approvalStatus !== 'Rejected'
                                        );
                                        next[lid] = {
                                          ...cur,
                                          inTime: nextIn,
                                          outTime: nextOut,
                                          approvedHours:
                                            cur.verificationStatus === 'Present'
                                              ? computeWorkingIntervalHours(
                                                  nextIn,
                                                  nextOut,
                                                  workerExits,
                                                  vShift?.breakMinutes ?? 60
                                                )
                                              : 0,
                                        };
                                      }
                                      return next;
                                    });
                                  }}
                                  className="px-2.5 py-1 rounded bg-white border border-slate-300 hover:bg-slate-50 text-slate-900 font-bold text-[10px]"
                                >
                                  Match Photo Times
                                </button>
                              )}
                            </div>
                          )}

                          <div className="overflow-x-auto border border-slate-200 rounded-lg">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                                  <th className="py-2 px-3">Labour</th>
                                  <th className="py-2 px-3">Trade / Billing</th>
                                  <th className="py-2 px-3">Verification Status</th>
                                  <th className="py-2 px-3">In / Out Time (±30m photo)</th>
                                  <th className="py-2 px-3">Hrs</th>
                                  <th className="py-2 px-3">Remarks</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {selectedVerifySub.labourIds.map((lid) => {
                                  const lb = labourMap.get(lid);
                                  const mark = draftMarks[lid] ?? selectedVerifySub.marks[lid];
                                  if (!lb || !mark) return null;
                                  const subShift = state.shifts.find((s) => s.id === selectedVerifySub.shiftId);
                                  const workerExits = state.earlyExits.filter(
                                    (ex) =>
                                      ex.attendanceDate === selectedVerifySub.attendanceDate &&
                                      ex.labourId === lid &&
                                      ex.approvalStatus !== 'Rejected'
                                  );
                                  const badgeMeta = getVerificationBadgeMeta(mark.verificationStatus);
                                  const StatusIcon = badgeMeta.Icon;
                                  const inChk = checkTimeAgainstPhoto(mark.inTime, vInPhoto, 'In-Time', PHOTO_TIME_TOLERANCE_MINUTES);
                                  const outChk = checkTimeAgainstPhoto(mark.outTime, vOutPhoto, 'Out-Time', PHOTO_TIME_TOLERANCE_MINUTES);
                                  return (
                                    <tr
                                      key={lid}
                                      className={`transition-colors duration-200 ${badgeMeta.rowClassName}`}
                                    >
                                      <td className="py-2.5 px-3 whitespace-nowrap">
                                        <div className="font-semibold text-slate-900">{lb.name}</div>
                                        <div className="text-[11px] font-mono-tabular text-slate-500 whitespace-nowrap">
                                          {lb.labourCode}
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-3 whitespace-nowrap">
                                        <div className="text-slate-700">{lb.designation}</div>
                                        <span
                                          className={`inline-block mt-0.5 px-1.5 py-0.2 rounded border text-[9px] font-bold ${
                                            lb.billingType === 'RATE'
                                              ? 'bg-sky-50 text-sky-800 border-sky-200'
                                              : 'bg-purple-50 text-purple-800 border-purple-200'
                                          }`}
                                        >
                                          {lb.billingType === 'RATE' ? 'RATE' : 'NMR'}
                                        </span>
                                      </td>
                                      <td className="py-2.5 px-3">
                                        <div className="flex flex-col items-start gap-1.5">
                                          <span
                                            key={`${lid}_${mark.verificationStatus}`}
                                            data-status-badge={mark.verificationStatus}
                                            className={`animate-status-settle inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap w-fit transition-all duration-300 ease-out motion-reduce:transition-none ${badgeMeta.className}`}
                                          >
                                            <StatusIcon className={`w-3 h-3 shrink-0 ${badgeMeta.iconClass}`} />
                                            {badgeMeta.label}
                                          </span>
                                          <select
                                            aria-label={`Verification status for ${lb.name}`}
                                            disabled={!perms.canVerifyAssignedBuildings}
                                            value={mark.verificationStatus}
                                            onChange={(e) => {
                                              const nextStatus = e.target.value as VerificationStatus;
                                              const recomputedHours =
                                                nextStatus === 'Present'
                                                  ? computeWorkingIntervalHours(
                                                      mark.inTime || subShift?.startTime || '08:00',
                                                      mark.outTime || subShift?.endTime || '17:00',
                                                      workerExits,
                                                      subShift?.breakMinutes ?? 60
                                                    )
                                                  : 0;
                                              setDraftMarks((prev) => ({
                                                ...prev,
                                                [lid]: {
                                                  ...mark,
                                                  verificationStatus: nextStatus,
                                                  approvedHours: recomputedHours,
                                                },
                                              }));
                                            }}
                                            className="px-2 py-1 border border-slate-300 rounded-md bg-white text-xs text-slate-800 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-slate-400"
                                          >
                                            <option value="Present">Present</option>
                                            <option value="Absent">Absent</option>
                                            <option value="Needs Correction">Needs Correction</option>
                                          </select>
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-3 whitespace-nowrap">
                                        <div className="flex items-center gap-1 font-mono-tabular">
                                          <input
                                            type="time"
                                            aria-label={`In time for ${lb.name}`}
                                            disabled={!perms.canVerifyAssignedBuildings}
                                            value={mark.inTime}
                                            onChange={(e) => {
                                              const nextIn = e.target.value;
                                              const recomputed =
                                                mark.verificationStatus === 'Present'
                                                  ? computeWorkingIntervalHours(
                                                      nextIn,
                                                      mark.outTime || subShift?.endTime || '17:00',
                                                      workerExits,
                                                      subShift?.breakMinutes ?? 60
                                                    )
                                                  : 0;
                                              setDraftMarks((prev) => ({
                                                ...prev,
                                                [lid]: { ...mark, inTime: nextIn, approvedHours: recomputed },
                                              }));
                                            }}
                                            className={`px-1.5 py-0.5 border rounded bg-white text-[11px] ${
                                              mark.verificationStatus === 'Present' && inChk.applicable && !inChk.valid
                                                ? 'border-red-500 text-red-900'
                                                : 'border-slate-300'
                                            }`}
                                          />
                                          <span className="text-slate-400">–</span>
                                          <input
                                            type="time"
                                            aria-label={`Out time for ${lb.name}`}
                                            disabled={!perms.canVerifyAssignedBuildings}
                                            value={mark.outTime}
                                            onChange={(e) => {
                                              const nextOut = e.target.value;
                                              const recomputed =
                                                mark.verificationStatus === 'Present'
                                                  ? computeWorkingIntervalHours(
                                                      mark.inTime || subShift?.startTime || '08:00',
                                                      nextOut,
                                                      workerExits,
                                                      subShift?.breakMinutes ?? 60
                                                    )
                                                  : 0;
                                              setDraftMarks((prev) => ({
                                                ...prev,
                                                [lid]: { ...mark, outTime: nextOut, approvedHours: recomputed },
                                              }));
                                            }}
                                            className={`px-1.5 py-0.5 border rounded bg-white text-[11px] ${
                                              mark.verificationStatus === 'Present' && outChk.applicable && !outChk.valid
                                                ? 'border-red-500 text-red-900'
                                                : 'border-slate-300'
                                            }`}
                                          />
                                        </div>
                                        {mark.verificationStatus === 'Present' && (inChk.applicable || outChk.applicable) && (
                                          <div className="flex gap-2 mt-1 text-[9px] font-semibold">
                                            {inChk.applicable && (
                                              <span className={inChk.valid ? 'text-emerald-700' : 'text-red-700'}>
                                                IN: {inChk.valid ? `${inChk.diffMinutes === 0 ? 'exact' : `${inChk.signedDiffMinutes! > 0 ? '+' : ''}${inChk.signedDiffMinutes}m`}` : `${inChk.signedDiffMinutes! > 0 ? '+' : ''}${inChk.signedDiffMinutes}m (>30m)`}
                                              </span>
                                            )}
                                            {outChk.applicable && (
                                              <span className={outChk.valid ? 'text-emerald-700' : 'text-red-700'}>
                                                OUT: {outChk.valid ? `${outChk.diffMinutes === 0 ? 'exact' : `${outChk.signedDiffMinutes! > 0 ? '+' : ''}${outChk.signedDiffMinutes}m`}` : `${outChk.signedDiffMinutes! > 0 ? '+' : ''}${outChk.signedDiffMinutes}m (>30m)`}
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </td>
                                      <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap">
                                        <span className="font-semibold text-slate-900">{mark.approvedHours}h</span>
                                        {workerExits.length > 0 && (
                                          <div className="text-[10px] text-amber-700 font-medium">
                                            {workerExits.length} early exit
                                          </div>
                                        )}
                                      </td>
                                      <td className="py-2.5 px-3">
                                        <input
                                          disabled={!perms.canVerifyAssignedBuildings}
                                          value={mark.remarks}
                                          onChange={(e) =>
                                            setDraftMarks((prev) => ({
                                              ...prev,
                                              [lid]: { ...mark, remarks: e.target.value },
                                            }))
                                          }
                                          placeholder="Optional remark"
                                          className="w-full px-2 py-1 border border-slate-200 rounded text-xs"
                                        />
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>

                          {hasTimeMismatch && (
                            <div
                              role="alert"
                              data-testid="verify-time-mismatch-alert"
                              className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-[11px] text-red-900 flex items-start gap-2"
                            >
                              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                              <div>
                                <div className="font-bold">Cannot approve — time exceeds ±{PHOTO_TIME_TOLERANCE_MINUTES} min photo limit</div>
                                <div className="mt-0.5">{mismatchErrors[0]}{mismatchErrors.length > 1 ? ` (+${mismatchErrors.length - 1} more)` : ''}</div>
                              </div>
                            </div>
                          )}

                          <textarea
                            rows={2}
                            disabled={!perms.canVerifyAssignedBuildings}
                            value={engRemarks}
                            onChange={(e) => setEngRemarks(e.target.value)}
                            placeholder="Verification remarks (recorded with engineer ID & timestamp)..."
                            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                          />

                          {perms.canVerifyAssignedBuildings ? (
                            <div className="flex flex-wrap items-center gap-2.5">
                              <button
                                type="button"
                                disabled={hasTimeMismatch}
                                onClick={async () => {
                                  if (hasTimeMismatch) return;
                                  if (
                                    onUpdateDlrWork &&
                                    vPhase === 'Check-Out' &&
                                    draftsToWorkItems(verifyWorkDrafts).length > 0
                                  ) {
                                    const pmPhotos =
                                      activeContractorGroup?.eveningSub?.photoKeys ??
                                      (selectedVerifySub.session === 'Evening' ? selectedVerifySub.photoKeys : undefined);
                                    await onUpdateDlrWork(
                                      selectedVerifySub.id,
                                      buildWorkPayloadFromDrafts(verifyWorkDrafts, pmPhotos)
                                    ).catch(() => {});
                                  }
                                  onVerifyDlr(selectedVerifySub.id, 'Verified', draftMarks, engRemarks);
                                  setVerifySubId('');
                                }}
                                className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-lg"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Approve Verification
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onVerifyDlr(
                                    selectedVerifySub.id,
                                    'Returned',
                                    draftMarks,
                                    engRemarks || 'Returned for correction by site engineer.'
                                  );
                                  setVerifySubId('');
                                }}
                                className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-red-300 text-red-700 hover:bg-red-50 text-xs font-semibold rounded-lg"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Return for Correction
                              </button>
                            </div>
                          ) : (
                            <p className="text-xs text-slate-500">
                              Read-only view — only the assigned Site Engineer or System Administrator can verify submissions.
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
                    Select a subcontractor in <strong>{effectiveVerifyBuilding}</strong> to inspect their shared In-Time &amp; Out-Time watermarked photos and verify labourers.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* DEDICATED SUBMIT DLR PAGE (Engineer / Foreman / Subcontractor — separate from Subcontractor Review) */}
      {tab === 'submit' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Your Recent Submissions ({selectedDate})
              </h3>
              <span className="text-[11px] text-slate-500">
                Group photo rule: 1 photo per max 10 workers (upload 10, 20, or up to 200 photos for large crews)
              </span>
            </div>
            <div className="divide-y divide-slate-100">
              {daySubs
                .filter((s) =>
                  isSubcontractor ? s.contractorId === session.contractorId : s.submittedBy === session.displayName
                )
                .map((sub) => (
                  <div key={sub.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-slate-900">
                        {sub.building} · {sub.session} ({sub.attendancePhase || (sub.session === 'Morning' ? 'Check-In' : 'Check-Out')}) — {sub.labourIds.length} worker(s)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {contractorMap.get(sub.contractorId)?.name ?? sub.contractorId} · {sub.photoKeys?.length || 1} photo(s)
                        {sub.photoCapturedHhMm ? ` @ ${sub.photoCapturedHhMm}` : ''}
                        {sub.locationMeta?.formatted ? ` · ${sub.locationMeta.formatted}` : ''}
                      </div>
                    </div>
                    <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${getSubmissionStatusBadgeClass(sub.status)}`}>
                      {sub.status}
                    </span>
                  </div>
                ))}
              {daySubs.filter((s) =>
                isSubcontractor ? s.contractorId === session.contractorId : s.submittedBy === session.displayName
              ).length === 0 && (
                <div className="px-4 py-8 text-center text-xs text-slate-500">
                  No submissions yet for {selectedDate}. Use the Submit Attendance panel above.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* DEDICATED HR VERIFICATION PAGE */}
      {tab === 'hr-verify' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-emerald-50/70 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  HR Verification Queue — Engineer-Verified DLRs
                </h3>
                <p className="text-[11px] text-slate-600">
                  Inspect photo count, location watermark (village, post, district, state), work summary &amp; approve directly for NMR billing.
                </p>
              </div>
              <span className="text-xs font-mono-tabular font-bold text-emerald-800">
                {state.dlrSubmissions.filter((s) => s.status === 'Verified').length} pending HR approval
              </span>
            </div>
            <div className="divide-y divide-slate-100">
              {state.dlrSubmissions
                .filter((s) => s.status === 'Verified' || (s.attendanceDate === selectedDate && s.status !== 'Draft'))
                .sort((a, b) => (a.status === 'Verified' ? -1 : b.status === 'Verified' ? 1 : b.submittedAt.localeCompare(a.submittedAt)))
                .map((sub) => (
                  <div key={sub.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular font-bold text-slate-900">{sub.building}</span>
                        <span className="font-bold text-slate-900">
                          {contractorMap.get(sub.contractorId)?.name ?? sub.contractorId}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold text-[10px]">
                          {sub.attendanceDate} · {sub.session}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${getSubmissionStatusBadgeClass(sub.status)}`}>
                          {sub.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600">
                        <strong>{sub.labourIds.length}</strong> workers · <strong>{sub.photoKeys?.length || 1}</strong> group photo(s)
                        {sub.photoCapturedHhMm ? ` @ ${sub.photoCapturedHhMm}` : ''} · Verified by {sub.verifiedBy || 'Pending'}
                      </div>
                      {sub.locationMeta?.formatted && (
                        <div className="text-[11px] text-slate-500">
                          Location: {sub.locationMeta.formatted}
                        </div>
                      )}
                      {sub.workSummary && (
                        <div className="text-[11px] font-medium text-sky-900 bg-sky-50 border border-sky-200 rounded px-2 py-0.5 inline-block">
                          Work: {sub.workSummary}
                        </div>
                      )}
                    </div>
                    {(onHrDecisionDlr || onHrSetBillingMode) && (perms.canApproveHr || isSuperAdmin) && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {onHrSetBillingMode && (
                          <select
                            aria-label={`Select NMR or RATE billing basis for ${sub.building}`}
                            data-testid={`hr-billing-select-${sub.id}`}
                            value={sub.workBillingMode || ''}
                            onChange={(e) => {
                              const v = e.target.value;
                              onHrSetBillingMode(
                                sub.id,
                                v === 'NMR' || v === 'RATE' ? v : undefined
                              );
                            }}
                            className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold ${
                              sub.workBillingMode === 'NMR'
                                ? 'bg-purple-50 border-purple-300 text-purple-900'
                                : sub.workBillingMode === 'RATE'
                                  ? 'bg-sky-50 border-sky-300 text-sky-900'
                                  : 'bg-amber-50 border-amber-300 text-amber-900'
                            }`}
                          >
                            <option value="">Select NMR / RATE...</option>
                            <option value="NMR">NMR (Time-Rate)</option>
                            <option value="RATE">RATE (Contract)</option>
                          </select>
                        )}
                        {onHrDecisionDlr && sub.status !== 'HR Approved' && (
                          <>
                            <button
                              type="button"
                              onClick={() => onHrDecisionDlr(sub.id, 'HR Approved', 'Approved from HR Verification queue')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => onHrDecisionDlr(sub.id, 'Returned', 'Returned by HR for verification correction')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-800 hover:bg-amber-50 text-xs font-semibold"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Return
                            </button>
                            <button
                              type="button"
                              onClick={() => onHrDecisionDlr(sub.id, 'Rejected', 'Rejected by HR')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-red-300 text-red-700 hover:bg-red-50 text-xs font-semibold"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              {state.dlrSubmissions.filter((s) => s.status === 'Verified' || s.attendanceDate === selectedDate).length === 0 && (
                <div className="px-4 py-8 text-center text-xs text-slate-500">
                  No verified DLR entries awaiting HR approval.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* DAILY WORK LOG TAB (Dedicated DB Work Column linked to Evening Out-Time Photos) */}
      {tab === 'work-log' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Daily Work &amp; Material Shifting Ledger — {selectedDate}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Linked directly to database <span className="font-mono-tabular font-semibold">work_summary</span> column and Evening Out-Time photos.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-[#0c1424] text-white text-[11px] font-mono-tabular font-semibold">
                {dayWorkEntries.length} work record(s)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table data-testid="daily-work-ledger-table" className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3 whitespace-nowrap">Session</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Building / Floor</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Subcontractor</th>
                    <th className="py-2.5 px-3 min-w-[220px]">Work</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Grid / Route</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Qty</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Billing</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Out-Time Photo</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Logged By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dayWorkEntries.map((entry) => {
                    const cName = contractorNameMap.get(entry.contractorId) ?? entry.contractorId;
                    const linkedSub = state.dlrSubmissions.find((s) => s.id === entry.dlrId);
                    const isShift = Boolean(entry.materialShift || isMaterialShiftingActivity(entry.workActivity));
                    return (
                      <tr key={entry.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                              entry.session === 'Evening'
                                ? 'bg-sky-50 border-sky-200 text-sky-900'
                                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            }`}
                          >
                            {entry.session === 'Evening' ? 'Out-Time (PM)' : 'In-Time (AM)'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-mono-tabular font-bold text-slate-900">{entry.building}</div>
                          <div className="text-[11px] text-slate-500">{entry.floorLevel || '—'}</div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap font-medium text-slate-800">
                          {cName}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className={`font-semibold ${isShift ? 'text-amber-900' : 'text-slate-900'}`}>
                            {entry.workSummary || entry.workActivity}
                          </div>
                          {entry.workRemarks && (
                            <div className="text-[11px] text-slate-500 mt-0.5">{entry.workRemarks}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap font-mono-tabular text-[11px]">
                          {entry.materialShift && (entry.materialShift.fromLocation || entry.materialShift.toLocation) ? (
                            <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-950 font-semibold">
                              {entry.materialShift.fromLocation || '?'} → {entry.materialShift.toLocation || '?'}
                            </span>
                          ) : entry.gridRef ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold">
                              Grid {entry.gridRef}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap font-mono-tabular font-semibold text-slate-900">
                          {entry.qty ? `${entry.qty} ${entry.unit ?? ''}` : '—'}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {entry.workBillingMode ? (
                            <span
                              className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                                entry.workBillingMode === 'NMR'
                                  ? 'bg-purple-50 text-purple-800 border-purple-200'
                                  : 'bg-sky-50 text-sky-800 border-sky-200'
                              }`}
                            >
                              {entry.workBillingMode}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {entry.photoKeys.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (linkedSub) {
                                  openVerification(linkedSub);
                                  setTab('verify');
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 border border-slate-200 text-[11px] font-semibold text-slate-800 font-mono-tabular"
                            >
                              <Camera className="w-3 h-3 text-slate-500" />
                              {entry.photoKeys.length} photo{entry.photoKeys.length > 1 ? 's' : ''}
                            </button>
                          ) : (
                            <span className="text-slate-400 text-[11px]">None</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                          {entry.recordedBy}
                        </td>
                      </tr>
                    );
                  })}
                  {dayWorkEntries.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-500 text-xs">
                        No work entries logged for {selectedDate} yet. Engineers can tap-log work in{' '}
                        <strong>New DLR Allocation</strong> or inside <strong>Engineer Verification</strong>.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* EARLY EXIT & RETURN TAB */}
      {tab === 'early-exits' && (
        <div className="space-y-4">
          {showExitForm && perms.canRecordEarlyExit && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <select value={exitLabourId} onChange={(e) => setExitLabourId(e.target.value)} className="px-3 py-2 border border-slate-300 rounded-lg bg-white">
                {visibleLabourers.filter((l) => l.active).map((l) => (
                  <option key={l.id} value={l.id}>{l.labourCode} · {l.name}</option>
                ))}
              </select>
              <select value={exitBuilding} onChange={(e) => setExitBuilding(e.target.value as AllowedBuilding)} className="px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono-tabular">
                {buildingList.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
              <input type="time" value={exitTime} onChange={(e) => setExitTime(e.target.value)} className="px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular" />
              <input type="time" value={exitReturnTime} onChange={(e) => setExitReturnTime(e.target.value)} placeholder="Return time (opt)" className="px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular" />
              <select value={exitReason} onChange={(e) => setExitReason(e.target.value as EarlyExitReason)} className="px-3 py-2 border border-slate-300 rounded-lg bg-white">
                <option value="Personal work">Personal work</option>
                <option value="Medical reason">Medical reason</option>
                <option value="Contractor instruction">Contractor instruction</option>
                <option value="Work completed">Work completed</option>
                <option value="Other">Other</option>
              </select>
              <select value={exitCorrob} onChange={(e) => setExitCorrob(e.target.value as 'Gate Verified' | 'Authorized Manual')} className="px-3 py-2 border border-slate-300 rounded-lg bg-white">
                <option value="Gate Verified">Gate Verified</option>
                <option value="Authorized Manual">Authorized Manual</option>
              </select>
              <input value={exitRemarks} onChange={(e) => setExitRemarks(e.target.value)} placeholder="Remarks" className="px-3 py-2 border border-slate-300 rounded-lg" />
              <button type="button" onClick={handleSaveEarlyExit} className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg">
                Save Early Exit
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2 text-xs text-slate-600">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              Working hours are strictly calculated from active intervals — time away from site is never counted. Building changes are not exits.
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Labour</th>
                    <th className="py-2.5 px-3">Building</th>
                    <th className="py-2.5 px-3">Exit</th>
                    <th className="py-2.5 px-3">Return</th>
                    <th className="py-2.5 px-3">Reason</th>
                    <th className="py-2.5 px-3">Proof</th>
                    <th className="py-2.5 px-3">Status</th>
                    {perms.canRecordEarlyExit && <th className="py-2.5 px-4 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dayExits.map((ex) => {
                    const lb = labourMap.get(ex.labourId);
                    return (
                      <tr key={ex.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900">{lb?.name ?? ex.labourId}</div>
                          <div className="text-[11px] font-mono-tabular text-slate-500">{lb?.labourCode}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular font-semibold">{ex.building}</td>
                        <td className="py-2.5 px-3 font-mono-tabular">{ex.exitTime}</td>
                        <td className="py-2.5 px-3 font-mono-tabular">{ex.returnTime || 'Left for day'}</td>
                        <td className="py-2.5 px-3 text-slate-700">{ex.reason}</td>
                        <td className="py-2.5 px-3 text-slate-600">{ex.corroboration}</td>
                        <td className="py-2.5 px-3 font-semibold text-slate-800">{ex.approvalStatus}</td>
                        {perms.canRecordEarlyExit && (
                          <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-2">
                            {ex.approvalStatus === 'Pending' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateEarlyExit(
                                      ex.id,
                                      { approvalStatus: 'Approved' },
                                      `Approved early exit (${ex.reason}).`
                                    )
                                  }
                                  className="text-emerald-700 font-semibold hover:underline"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateEarlyExit(
                                      ex.id,
                                      { approvalStatus: 'Rejected' },
                                      'Rejected early exit record.'
                                    )
                                  }
                                  className="text-red-700 font-semibold hover:underline"
                                >
                                  Reject
                                </button>
                              </>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {dayExits.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        No early exit or return events recorded for {selectedDate}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Full-Size Watermarked Photo Lightbox */}
      {lightboxPhoto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Watermarked group photo preview"
          onClick={() => setLightboxPhoto(null)}
          className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border border-slate-700 rounded-xl max-w-4xl w-full overflow-hidden shadow-2xl"
          >
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3 text-white">
              <div className="min-w-0">
                <div className="text-sm font-bold truncate">{lightboxPhoto.caption}</div>
                <div className="text-[11px] font-mono-tabular text-slate-300 truncate">{lightboxPhoto.meta}</div>
              </div>
              <button
                type="button"
                aria-label="Close photo preview"
                onClick={() => setLightboxPhoto(null)}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-black flex items-center justify-center min-h-[240px] max-h-[75vh] overflow-auto">
              <img
                src={lightboxPhoto.dataUrl}
                alt={lightboxPhoto.caption}
                className="max-w-full max-h-[75vh] object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {/* HALF-MONTHLY CONTRACTOR + BUILDING EXCEL EXPORT MODAL */}
      {showHalfMonthModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Half-Monthly Contractor and Building Excel Export"
          onClick={() => setShowHalfMonthModal(false)}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full shadow-2xl overflow-hidden"
          >
            <div className="bg-[#0b1220] text-white px-5 py-3.5 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold">Contractor &amp; Building Half-Month Excel</h3>
                <p className="text-[11px] text-slate-300">
                  1–15 or 16–30/31 · Skilled, Unskilled, In/Out Time, Works &amp; Productivity sheet
                </p>
              </div>
              <button
                type="button"
                aria-label="Close export dialog"
                onClick={() => setShowHalfMonthModal(false)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Month</label>
                <input
                  type="month"
                  value={hmYearMonth}
                  onChange={(e) => setHmYearMonth(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Period</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setHmPeriod('1-15')}
                    className={`px-3 py-2 rounded-lg border text-xs font-bold transition-colors ${
                      hmPeriod === '1-15'
                        ? 'bg-emerald-700 border-emerald-700 text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    1 to 15
                  </button>
                  <button
                    type="button"
                    onClick={() => setHmPeriod('16-END')}
                    className={`px-3 py-2 rounded-lg border text-xs font-bold transition-colors ${
                      hmPeriod === '16-END'
                        ? 'bg-emerald-700 border-emerald-700 text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    16 to {getHalfMonthDateRange(hmYearMonth, '16-END').daysInMonth}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Contractor</label>
                <select
                  value={hmContractorId}
                  disabled={isSubcontractor}
                  onChange={(e) => setHmContractorId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                >
                  {!isSubcontractor && <option value="">All Contractors (1 sheet per Contractor + Bldg)</option>}
                  {state.contractors
                    .filter((c) => !isSubcontractor || c.id === session.contractorId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.contractorCode})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Building</label>
                <select
                  value={hmBuilding}
                  onChange={(e) => setHmBuilding(e.target.value as AllowedBuilding | '')}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono-tabular"
                >
                  <option value="">All Buildings</option>
                  {buildingList.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-[11px] text-slate-600">
                Includes: <strong>01 - Summary</strong>, Contractor+Building sheets (<strong>Skilled, Semi-skilled, Unskilled, In Time, Out Time, Works</strong>), <strong>Productivity - Work &amp; Qty</strong>, and <strong>Productivity Summary</strong>.
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowHalfMonthModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="download-half-month-excel-btn"
                  onClick={() => {
                    exportContractorBuildingHalfMonthExcel(state, {
                      yearMonth: hmYearMonth,
                      period: hmPeriod,
                      contractorId: hmContractorId || undefined,
                      building: hmBuilding || undefined,
                      allowedBuildings: engineerAllowedBuildings
                        ? Array.from(engineerAllowedBuildings)
                        : undefined,
                    });
                    setShowHalfMonthModal(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Excel ({getHalfMonthDateRange(hmYearMonth, hmPeriod).label})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
