import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  MapPin,
  Moon,
  Send,
  Sun,
  Users,
  X,
} from 'lucide-react';
import type { AllowedBuilding } from '../constants/buildings';
import type {
  AttendanceWorkspaceState,
  DlrSubmission,
  LabourMark,
  UserSessionProfile,
} from '../types/attendance';
import {
  MAX_DLR_GROUP_PHOTOS,
  MAX_WORKERS_PER_PHOTO,
  checkAllocationConflicts,
  computeWorkingIntervalHours,
  getRequiredPhotoCount,
  isSubmissionLate,
} from '../utils/attendance';
import {
  MAX_SHIFT_HOURS,
  PHOTO_TIME_TOLERANCE_MINUTES,
  checkMaxShiftDuration,
  checkTimeAgainstPhoto,
  findPairedCheckInSubmission,
  getCurrentLocalHhMm,
  getShiftPhotoSchedule,
  getSubmissionPhotoHhMm,
} from '../utils/shiftPhotoTime';
import {
  findYesterdayJobs,
  formatMultiWorkSummary,
  type RepeatJobTemplate,
} from '../utils/workEntryHelpers';
import { savePhotoBlob } from '../utils/photosStore';
import { dbUploadDlrPhoto, type ReverseGeocodeLocation } from '../lib/dbClient';
import {
  MultiWorkEntryPanel,
  createEmptyWorkDraft,
  draftsToWorkItems,
} from './MultiWorkEntryPanel';
import { EMPTY_MATERIAL_SHIFT, type WorkEntryFormValue } from './WorkEntryQuickPanel';

export interface LiveGpsSnapshot {
  lat: number;
  lng: number;
  accuracy: number;
  distanceMeters: number;
  status: 'Inside' | 'Outside' | 'Poor GPS';
  reason: string;
  checkedAt: string;
  location?: ReverseGeocodeLocation | null;
}

interface QuickAttendanceBarProps {
  session: UserSessionProfile;
  state: AttendanceWorkspaceState;
  selectedDate: string;
  buildingList: string[];
  liveGps: LiveGpsSnapshot | null;
  gpsChecking: boolean;
  gpsError: string;
  onClickGps: () => void;
  onSubmitDlr: (sub: DlrSubmission) => void;
}

export function QuickAttendanceBar({
  session,
  state,
  selectedDate,
  buildingList,
  liveGps,
  gpsChecking,
  gpsError,
  onClickGps,
  onSubmitDlr,
}: QuickAttendanceBarProps) {
  const isSubcontractor = session.role === 'Subcontractor';
  const dayShift = useMemo(
    () => state.shifts.find((s) => !s.crossesMidnight && !s.isRestDayRule) ?? state.shifts[0],
    [state.shifts]
  );
  const nightShift = useMemo(
    () => state.shifts.find((s) => s.crossesMidnight) ?? null,
    [state.shifts]
  );

  const visibleContractors = useMemo(
    () =>
      isSubcontractor && session.contractorId
        ? state.contractors.filter((c) => c.id === session.contractorId)
        : state.contractors.filter((c) => c.active),
    [isSubcontractor, session.contractorId, state.contractors]
  );

  const [shiftKind, setShiftKind] = useState<'day' | 'night'>('day');
  const [phase, setPhase] = useState<'Check-In' | 'Check-Out'>('Check-In');
  const [contractorId, setContractorId] = useState<string>(
    session.contractorId || visibleContractors[0]?.id || ''
  );
  const [building, setBuilding] = useState<AllowedBuilding | ''>(
    ((session.assignedBuildings?.[0] || buildingList[0] || '') as AllowedBuilding | '')
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchText, setSearchText] = useState<string>('');
  const [photos, setPhotos] = useState<Array<{ dataUrl: string; capturedHhMm: string; capturedIso: string }>>([]);

  // Engineer Check-Out times & multi-work items (Check-Out ONLY, never Check-In, never Subcontractor)
  const [inTime, setInTime] = useState<string>('08:00');
  const [outTime, setOutTime] = useState<string>('17:00');
  const [workDrafts, setWorkDrafts] = useState<WorkEntryFormValue[]>([createEmptyWorkDraft()]);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');
  const inTimeManualRef = useRef<boolean>(false);
  const outTimeManualRef = useRef<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeShift = shiftKind === 'night' && nightShift ? nightShift : dayShift;
  const schedule = getShiftPhotoSchedule(activeShift);
  const targetSession = phase === 'Check-In' ? schedule.checkInSession : schedule.checkOutSession;
  const showWorkEntry = !isSubcontractor && phase === 'Check-Out';

  useEffect(() => {
    if (isSubcontractor && session.contractorId && contractorId !== session.contractorId) {
      setContractorId(session.contractorId);
    } else if (!contractorId && visibleContractors.length > 0) {
      setContractorId(visibleContractors[0].id);
    }
  }, [isSubcontractor, session.contractorId, contractorId, visibleContractors]);

  const pairedCheckIn = useMemo(() => {
    if (phase !== 'Check-Out' || !contractorId || !building || !activeShift) return null;
    return findPairedCheckInSubmission(
      state.dlrSubmissions,
      {
        id: '__quick_preview__',
        attendanceDate: selectedDate,
        contractorId,
        building,
        shiftId: activeShift.id,
        session: targetSession,
      },
      state.shifts
    );
  }, [phase, contractorId, building, activeShift, state.dlrSubmissions, state.shifts, selectedDate, targetSession]);

  const checkInPhotoHhMm = useMemo(
    () => (phase === 'Check-Out' ? getSubmissionPhotoHhMm(pairedCheckIn) : null),
    [phase, pairedCheckIn]
  );

  const checkOutPhotoHhMm = useMemo(
    () => (phase === 'Check-Out' && photos.length > 0 ? photos[0].capturedHhMm : null),
    [phase, photos]
  );

  useEffect(() => {
    // Reset manual flags only when switching phase or shift
    inTimeManualRef.current = false;
    outTimeManualRef.current = false;
  }, [phase, activeShift?.id, pairedCheckIn?.id]);

  useEffect(() => {
    if (phase === 'Check-Out') {
      if (pairedCheckIn && selectedIds.length === 0) {
        setSelectedIds([...pairedCheckIn.labourIds]);
      }
      if (!inTimeManualRef.current) {
        const pairedInMark = pairedCheckIn
          ? Object.values(pairedCheckIn.marks || {}).find((m) => m.inTime)?.inTime
          : '';
        if (pairedInMark) {
          setInTime(pairedInMark);
        } else if (checkInPhotoHhMm) {
          setInTime(checkInPhotoHhMm);
        } else if (activeShift) {
          setInTime(activeShift.startTime);
        }
      }
      if (!outTimeManualRef.current) {
        if (checkOutPhotoHhMm) {
          setOutTime(checkOutPhotoHhMm);
        } else if (activeShift) {
          setOutTime(activeShift.endTime);
        }
      }
    } else if (activeShift && !inTimeManualRef.current) {
      setInTime(activeShift.startTime);
      setOutTime('');
    }
  }, [phase, pairedCheckIn?.id, checkInPhotoHhMm, checkOutPhotoHhMm, activeShift?.id]);

  const inTimeCheck = useMemo(
    () =>
      showWorkEntry
        ? checkTimeAgainstPhoto(inTime, checkInPhotoHhMm, 'In-Time', PHOTO_TIME_TOLERANCE_MINUTES)
        : { applicable: false, valid: true, enteredHhMm: inTime, photoHhMm: null, diffMinutes: null, signedDiffMinutes: null, message: '' },
    [showWorkEntry, inTime, checkInPhotoHhMm]
  );

  const outTimeCheck = useMemo(
    () =>
      showWorkEntry
        ? checkTimeAgainstPhoto(outTime, checkOutPhotoHhMm, 'Out-Time', PHOTO_TIME_TOLERANCE_MINUTES)
        : { applicable: false, valid: true, enteredHhMm: outTime, photoHhMm: null, diffMinutes: null, signedDiffMinutes: null, message: '' },
    [showWorkEntry, outTime, checkOutPhotoHhMm]
  );

  const durationCheck = useMemo(
    () =>
      showWorkEntry
        ? checkMaxShiftDuration(inTime, outTime, MAX_SHIFT_HOURS)
        : { valid: true, spanHours: null, spanMinutes: null, message: '' },
    [showWorkEntry, inTime, outTime]
  );

  const yesterdayJobs = useMemo(
    () =>
      showWorkEntry && building
        ? findYesterdayJobs(state.dlrSubmissions, selectedDate, { contractorId, building, maxResults: 5 })
        : [],
    [showWorkEntry, state.dlrSubmissions, selectedDate, contractorId, building]
  );

  const applyYesterdayJob = (job: RepeatJobTemplate) => {
    if (job.workItems && job.workItems.length > 0) {
      setWorkDrafts(
        job.workItems.map((item, idx) => ({
          id: `wi_rep_${idx}_${Date.now()}`,
          floorLevel: item.floorLevel || 'Ground Floor',
          gridRef: item.gridRef || '',
          workBillingMode: undefined,
          workActivity: item.workActivity,
          workOutputQty: item.workOutputQty ? String(item.workOutputQty) : '',
          workOutputUnit: item.workOutputUnit || 'sqm',
          workRemarks: item.workRemarks || '',
          materialShift: item.materialShift ? { ...item.materialShift } : { ...EMPTY_MATERIAL_SHIFT },
        }))
      );
      return;
    }
    setWorkDrafts([
      {
        id: `wi_rep_${Date.now()}`,
        floorLevel: job.floorLevel || 'Ground Floor',
        gridRef: job.gridRef || '',
        workBillingMode: undefined,
        workActivity: job.workActivity || '',
        workOutputQty: job.workOutputQty ? String(job.workOutputQty) : '',
        workOutputUnit: job.workOutputUnit || 'sqm',
        workRemarks: job.workRemarks || '',
        materialShift: job.materialShift ? { ...job.materialShift } : { ...EMPTY_MATERIAL_SHIFT },
      },
    ]);
  };

  // List ALL active labourers belonging to the selected subcontractor (no 10-worker limit)
  const allContractorLabourers = useMemo(
    () => state.labourers.filter((l) => l.active && l.contractorId === contractorId),
    [state.labourers, contractorId]
  );

  const filteredLabourers = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return allContractorLabourers;
    return allContractorLabourers.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.labourCode.toLowerCase().includes(q) ||
        l.designation.toLowerCase().includes(q)
    );
  }, [allContractorLabourers, searchText]);

  const requiredPhotoCount = getRequiredPhotoCount(selectedIds.length);
  const hasBuilding = Boolean(building);
  const gpsLocked = Boolean(liveGps && liveGps.status !== 'Outside');
  const hasEnoughPhotos = selectedIds.length > 0 ? photos.length >= requiredPhotoCount : photos.length >= 1;
  const hasLabours = selectedIds.length > 0;
  const timeMismatchBlocked =
    showWorkEntry && (!inTimeCheck.valid || !outTimeCheck.valid || !durationCheck.valid);

  // Submit button strictly disabled until Building + GPS + Required Photos + Labours are ALL ready
  const canSubmit = hasBuilding && gpsLocked && hasEnoughPhotos && hasLabours && !timeMismatchBlocked && !submitting;

  const drawWatermark = (
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    capturedIso: string,
    capturedHhMm: string,
    frameNum: number
  ) => {
    const bandH = 104;
    ctx.fillStyle = 'rgba(11, 18, 32, 0.90)';
    ctx.fillRect(0, h - bandH, w, bandH);

    const loc = liveGps?.location;
    const villageStr = loc?.village || 'Site Area';
    const postStr = loc?.postOffice || '';
    const distStr = loc?.district || '';
    const stateStr = loc?.state || '';
    const addressLine = [
      `VILL: ${villageStr}`,
      postStr ? `POST: ${postStr}` : '',
      distStr ? `DIST: ${distStr}` : '',
      stateStr ? `STATE: ${stateStr}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const secs = new Date(capturedIso).toTimeString().slice(0, 8) || `${capturedHhMm}:00`;
    ctx.fillStyle = phase === 'Check-In' ? '#34d399' : '#38bdf8';
    ctx.font = 'bold 13px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(
      `EKK · ${shiftKind.toUpperCase()} SHIFT · ${phase.toUpperCase()} (${targetSession.toUpperCase()}) · GROUP #${frameNum}`,
      14,
      h - 80
    );
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 12px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(
      `DATE: ${selectedDate}  TIME: ${secs}  |  BLDG: ${building || '-'}  |  WORKERS: ${selectedIds.length} (max ${MAX_WORKERS_PER_PHOTO}/photo)`,
      14,
      h - 58
    );
    ctx.fillStyle = '#fde68a';
    ctx.font = '11px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(addressLine.slice(0, 96), 14, h - 36);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '11px ui-monospace, SFMono-Regular, monospace';
    const gpsTxt = liveGps
      ? `LAT: ${liveGps.lat.toFixed(6)}  LNG: ${liveGps.lng.toFixed(6)}  |  ±${liveGps.accuracy}m · ${liveGps.distanceMeters}m (${liveGps.status})`
      : 'GPS Pending';
    ctx.fillText(gpsTxt, 14, h - 14);
  };

  const handlePhotoFile = async (file: File | null) => {
    if (!file) return;
    setErrorMsg('');
    setSuccessMsg('');
    if (!gpsLocked) {
      setErrorMsg('Tap "Click GPS" first so every photo includes verified GPS, village, post, district & state.');
      return;
    }
    if (photos.length >= MAX_DLR_GROUP_PHOTOS) {
      setErrorMsg(`Maximum ${MAX_DLR_GROUP_PHOTOS} group photos per submission.`);
      return;
    }
    const now = new Date();
    const capturedHhMm = getCurrentLocalHhMm(now);
    const capturedIso = now.toISOString();
    const frameNum = photos.length + 1;

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read photo file.'));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error('Invalid image file.'));
          img.onload = () => {
            const maxW = 960;
            const scale = img.width > maxW ? maxW / img.width : 1;
            const w = Math.max(420, Math.round(img.width * scale));
            const h = Math.max(280, Math.round(img.height * scale));
            const canvas = canvasRef.current ?? document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) return reject(new Error('Canvas unavailable.'));
            ctx.drawImage(img, 0, 0, w, h);
            drawWatermark(ctx, w, h, capturedIso, capturedHhMm, frameNum);
            resolve(canvas.toDataURL('image/jpeg', 0.74));
          };
          img.src = String(reader.result);
        };
        reader.readAsDataURL(file);
      });
      setPhotos((prev) => [...prev, { dataUrl, capturedHhMm, capturedIso }]);
      if (phase === 'Check-Out' && photos.length === 0 && !outTimeManualRef.current) {
        setOutTime(capturedHhMm);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to watermark photo.');
    }
  };

  const handleStampQuickFrame = () => {
    setErrorMsg('');
    setSuccessMsg('');
    if (!gpsLocked) {
      setErrorMsg('Tap "Click GPS" first so every photo includes verified GPS, village, post, district & state.');
      return;
    }
    if (photos.length >= MAX_DLR_GROUP_PHOTOS) {
      setErrorMsg(`Maximum ${MAX_DLR_GROUP_PHOTOS} group photos per submission.`);
      return;
    }
    const now = new Date();
    const capturedHhMm = getCurrentLocalHhMm(now);
    const capturedIso = now.toISOString();
    const canvas = canvasRef.current ?? document.createElement('canvas');
    canvas.width = 820;
    canvas.height = 420;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = phase === 'Check-In' ? '#10b981' : '#38bdf8';
    ctx.lineWidth = 3;
    ctx.strokeRect(18, 18, canvas.width - 36, canvas.height - 138);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(`${building || 'SITE'} · ${shiftKind === 'night' ? 'NIGHT' : 'DAY'} ${phase.toUpperCase()}`, 36, 92);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '16px sans-serif';
    ctx.fillText(`${targetSession} Group Photo #${photos.length + 1} · ${selectedIds.length} workers selected`, 36, 134);
    drawWatermark(ctx, canvas.width, canvas.height, capturedIso, capturedHhMm, photos.length + 1);
    setPhotos((prev) => [...prev, { dataUrl: canvas.toDataURL('image/jpeg', 0.76), capturedHhMm, capturedIso }]);
    if (phase === 'Check-Out' && photos.length === 0 && !outTimeManualRef.current) {
      setOutTime(capturedHhMm);
    }
  };

  const toggleWorker = (id: string) => {
    setErrorMsg('');
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSubmit = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    if (!canSubmit || !building || !liveGps || !activeShift) return;

    const conflicts = checkAllocationConflicts(
      state.dlrSubmissions,
      selectedIds,
      selectedDate,
      targetSession,
      activeShift.id,
      building
    );
    if (conflicts.length > 0) {
      setErrorMsg(
        `Already submitted in another building for ${targetSession}: ${conflicts
          .map((c) => c.existingBuilding)
          .filter((v, i, a) => a.indexOf(v) === i)
          .join(', ')}.`
      );
      return;
    }

    const subId = `dlr_${targetSession === 'Morning' ? 'am' : 'pm'}_${building}_${Date.now()}`;
    const firstPhoto = photos[0];
    const nowIso = firstPhoto.capturedIso;
    const photoKeys: string[] = [];

    setSubmitting(true);
    try {
      for (let i = 0; i < photos.length; i++) {
        const key = `dlr_group_${subId}_${i + 1}`;
        const p = photos[i];
        photoKeys.push(key);
        try {
          const blob = await (await fetch(p.dataUrl)).blob();
          await savePhotoBlob(key, blob);
          if (i === 0) await savePhotoBlob(`dlr_group_${subId}`, blob);
        } catch {
          /* local cache optional */
        }
        void dbUploadDlrPhoto({
          photoKey: key,
          dlrId: subId,
          building,
          contractorId,
          session: targetSession,
          dataUrl: p.dataUrl,
          capturedAt: p.capturedIso,
          lat: liveGps.lat,
          lng: liveGps.lng,
          geofenceStatus: liveGps.status,
        }).catch(() => {});
      }

      // Preserve exact entered In/Out time on Check-Out; keep outTime blank on Check-In (never fabricate 17:00)
      const useIn = phase === 'Check-Out'
        ? (showWorkEntry ? inTime : (pairedCheckIn ? Object.values(pairedCheckIn.marks || {}).find((m) => m.inTime)?.inTime : '') || activeShift.startTime)
        : firstPhoto.capturedHhMm;
      const useOut = phase === 'Check-Out'
        ? (showWorkEntry ? outTime : firstPhoto.capturedHhMm)
        : '';

      const marks: Record<string, LabourMark> = {};
      for (const lid of selectedIds) {
        const workerExits = state.earlyExits.filter(
          (ex) => ex.attendanceDate === selectedDate && ex.labourId === lid
        );
        marks[lid] = {
          labourId: lid,
          verificationStatus: 'Present',
          remarks: '',
          inTime: useIn,
          outTime: useOut,
          approvedHours:
            phase === 'Check-Out'
              ? computeWorkingIntervalHours(useIn, useOut, workerExits, activeShift.breakMinutes)
              : 0,
        };
      }

      const isLate =
        !isSubcontractor &&
        shiftKind === 'day' &&
        phase === 'Check-In' &&
        isSubmissionLate(nowIso, state.geofence.morningDeadline);

      const workItems = showWorkEntry ? draftsToWorkItems(workDrafts) : [];
      const primaryWork = workItems[0];
      const summary = showWorkEntry ? formatMultiWorkSummary(workItems, building) : '';

      const isEngineerDirectSubmit = showWorkEntry;
      onSubmitDlr({
        id: subId,
        attendanceDate: selectedDate,
        session: targetSession,
        attendancePhase: phase,
        photoCapturedHhMm: firstPhoto.capturedHhMm,
        contractorId,
        building,
        shiftId: activeShift.id,
        labourIds: selectedIds,
        marks,
        photoKey: photoKeys[0],
        photoKeys,
        hasGroupPhoto: true,
        submittedBy: session.displayName,
        submittedByRole: session.role,
        submittedAt: nowIso,
        isLate,
        status: isEngineerDirectSubmit ? 'Verified' : 'Submitted',
        verifiedBy: isEngineerDirectSubmit ? session.displayName : '',
        verifiedAt: isEngineerDirectSubmit ? new Date().toISOString() : '',
        engineerRemarks: isEngineerDirectSubmit
          ? `Direct quick check-out (${firstPhoto.capturedHhMm} photo, ±${PHOTO_TIME_TOLERANCE_MINUTES}m verified)`
          : '',
        hrApprovedBy: '',
        hrApprovedAt: '',
        hrRemarks: '',
        correctionReason: '',
        geofenceStatus: liveGps.status,
        geofenceDistanceMeters: liveGps.distanceMeters,
        geofenceAccuracyMeters: liveGps.accuracy,
        geofenceLat: liveGps.lat,
        geofenceLng: liveGps.lng,
        geofenceCheckedAt: liveGps.checkedAt,
        locationMeta: liveGps.location ?? undefined,
        offlineSyncStatus: 'queued',
        floorLevel: primaryWork?.floorLevel,
        gridRef: primaryWork?.gridRef,
        // NMR / RATE is strictly assigned by HR during verification (never during field attendance)
        workBillingMode: undefined,
        workActivity: primaryWork?.workActivity,
        workOutputQty: primaryWork?.workOutputQty,
        workOutputUnit: primaryWork?.workOutputUnit,
        workRemarks: primaryWork?.workRemarks,
        materialShift: primaryWork?.materialShift,
        workItems: workItems.length > 0 ? workItems : undefined,
        workSummary: summary || undefined,
        eveningPhotoKeys: targetSession === 'Evening' ? photoKeys : undefined,
      });

      setPhotos([]);
      setSelectedIds([]);
      setWorkDrafts([createEmptyWorkDraft()]);
      setSuccessMsg(
        `Submitted ${shiftKind === 'night' ? 'Night' : 'Day'} ${phase} · ${selectedIds.length} worker(s) · ${photoKeys.length} photo(s) in ${building}${workItems.length > 0 ? ` · ${workItems.length} work item(s)` : ''}.`
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="quick-attendance-bar"
      className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden"
    >
      {/* Compact Top Status Header (Submit button moved to LAST step at the bottom) */}
      <div className="bg-[#0b1220] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
          <span className="font-bold tracking-tight text-white mr-1">
            Daily Labour Attendance ({phase})
          </span>
          <span className={`px-2 py-0.5 rounded-full ${hasBuilding ? 'bg-emerald-600/30 text-emerald-200 border border-emerald-500/40' : 'bg-white/10 text-slate-300'}`}>
            {hasBuilding ? '✓' : '○'} Bldg {building || '—'}
          </span>
          <span className={`px-2 py-0.5 rounded-full ${gpsLocked ? 'bg-emerald-600/30 text-emerald-200 border border-emerald-500/40' : 'bg-white/10 text-slate-300'}`}>
            {gpsLocked ? '✓' : '○'} GPS {gpsLocked ? `${liveGps?.distanceMeters ?? 0}m` : ''}
          </span>
          <span className={`px-2 py-0.5 rounded-full ${hasEnoughPhotos ? 'bg-emerald-600/30 text-emerald-200 border border-emerald-500/40' : 'bg-white/10 text-slate-300'}`}>
            {hasEnoughPhotos ? '✓' : '○'} Photo {photos.length}/{selectedIds.length > 0 ? requiredPhotoCount : 1}
          </span>
          <span className={`px-2 py-0.5 rounded-full ${hasLabours ? 'bg-emerald-600/30 text-emerald-200 border border-emerald-500/40' : 'bg-white/10 text-slate-300'}`}>
            {hasLabours ? '✓' : '○'} Labours {selectedIds.length}
          </span>
        </div>
        <span className="text-[11px] text-slate-300">
          {phase === 'Check-In' ? 'Photos & names only (no work needed)' : 'Include work, grid & qty below'}
        </span>
      </div>

      {/* Controls Body */}
      <div className="p-4 space-y-3.5">
        {/* Shift + Phase */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="inline-flex rounded-lg border border-slate-300 p-0.5 bg-slate-50 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setShiftKind('day')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md ${
                shiftKind === 'day' ? 'bg-slate-900 text-white' : 'text-slate-600'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              Day Shift
            </button>
            <button
              type="button"
              disabled={!nightShift}
              onClick={() => setShiftKind('night')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md disabled:opacity-40 ${
                shiftKind === 'night' ? 'bg-indigo-900 text-white' : 'text-slate-600'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              Night Shift
            </button>
          </div>
          <div className="inline-flex rounded-lg border border-slate-300 p-0.5 bg-slate-50 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => { setPhase('Check-In'); setPhotos([]); setErrorMsg(''); }}
              className={`px-2.5 py-1 rounded-md ${phase === 'Check-In' ? 'bg-emerald-700 text-white' : 'text-slate-600'}`}
            >
              Check-In ({schedule.checkInSession})
            </button>
            <button
              type="button"
              onClick={() => { setPhase('Check-Out'); setPhotos([]); setErrorMsg(''); }}
              className={`px-2.5 py-1 rounded-md ${phase === 'Check-Out' ? 'bg-sky-700 text-white' : 'text-slate-600'}`}
            >
              Check-Out ({schedule.checkOutSession})
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <select
            aria-label="Select subcontractor"
            value={contractorId}
            disabled={isSubcontractor}
            onChange={(e) => { setContractorId(e.target.value); setSelectedIds([]); }}
            className="px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 font-semibold"
          >
            {visibleContractors.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>

          <select
            aria-label="Select building"
            value={building}
            onChange={(e) => setBuilding(e.target.value as AllowedBuilding | '')}
            className="px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono-tabular font-semibold"
          >
            <option value="">Select Building...</option>
            {buildingList.map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>

          <button
            type="button"
            data-testid="quick-gps-btn"
            disabled={gpsChecking}
            onClick={onClickGps}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold ${
              gpsLocked
                ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                : 'bg-slate-900 hover:bg-slate-800 text-white'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            {gpsChecking ? 'Checking GPS...' : gpsLocked ? `GPS OK · ${liveGps?.distanceMeters ?? 0}m` : 'Click GPS'}
          </button>

          <div className="flex gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => { void handlePhotoFile(e.target.files?.[0] ?? null); e.target.value = ''; }}
            />
            <button
              type="button"
              data-testid="quick-photo-btn"
              onClick={() => fileInputRef.current?.click()}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold ${
                gpsLocked ? 'bg-sky-700 hover:bg-sky-800 text-white' : 'bg-slate-200 text-slate-500'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              Photo ({photos.length}/{selectedIds.length > 0 ? requiredPhotoCount : 1})
            </button>
            <button
              type="button"
              onClick={handleStampQuickFrame}
              className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[10px] font-bold text-slate-700"
            >
              Stamp
            </button>
          </div>
        </div>

        {/* Live GPS Address Preview (Village, Post, District, State + Lat/Lng) */}
        {(liveGps || gpsError) && (
          <div className={`rounded-lg border px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
            gpsLocked ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'
          }`}>
            {liveGps ? (
              <>
                <span className="font-mono-tabular">
                  <strong>GPS:</strong> {liveGps.lat.toFixed(6)}, {liveGps.lng.toFixed(6)} (±{liveGps.accuracy}m · {liveGps.distanceMeters}m)
                </span>
                <span className="font-semibold">
                  {liveGps.location?.formatted || 'Fetching Village / Post / District / State...'}
                </span>
              </>
            ) : (
              <span>{gpsError}</span>
            )}
          </div>
        )}

        {/* Group Photos Strip (1 photo per max 10 workers, up to 200 photos) */}
        {photos.length > 0 && (
          <div className="flex flex-wrap gap-2 p-2 bg-slate-50 border border-slate-200 rounded-lg">
            {photos.map((p, idx) => (
              <div key={idx} className="relative w-24 h-16 rounded overflow-hidden border border-slate-300 bg-slate-900">
                <img src={p.dataUrl} alt={`Group photo ${idx + 1}`} className="w-full h-full object-cover" />
                <span className="absolute bottom-0 left-0 right-0 bg-slate-950/85 text-white text-[9px] text-center font-mono-tabular">
                  #{idx + 1} · {p.capturedHhMm}
                </span>
                <button
                  type="button"
                  aria-label="Remove photo"
                  onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                  className="absolute top-0.5 right-0.5 bg-slate-950/85 text-white p-0.5 rounded-full"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        <canvas ref={canvasRef} className="hidden" />

        {/* ALL Labourers List of Selected Subcontractor */}
        <div className="space-y-2 border border-slate-200 rounded-xl p-3 bg-slate-50/70">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-bold text-slate-800">
              <Users className="w-3.5 h-3.5" />
              All Subcontractor Labourers ({allContractorLabourers.length}) · Selected: {selectedIds.length}
              <span className="text-[10px] font-normal text-slate-500">
                · 1 photo per {MAX_WORKERS_PER_PHOTO} workers (need {selectedIds.length > 0 ? requiredPhotoCount : 1} photo{requiredPhotoCount > 1 ? 's' : ''})
              </span>
            </span>
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => setSelectedIds(allContractorLabourers.map((l) => l.id))}
                className="text-blue-700 font-bold hover:underline"
              >
                Select All ({allContractorLabourers.length})
              </button>
              {selectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-slate-500 hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Search by Labour ID, name, or trade..."
            className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-44 overflow-y-auto pr-1">
            {filteredLabourers.length === 0 ? (
              <div className="col-span-full py-3 text-center text-xs text-slate-500">
                No active labourers registered for this subcontractor yet. HR can add them with Labour ID in Masters.
              </div>
            ) : (
              filteredLabourers.map((l) => {
                const checked = selectedIds.includes(l.id);
                return (
                  <label
                    key={l.id}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                      checked
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-950 font-semibold'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input type="checkbox" checked={checked} onChange={() => toggleWorker(l.id)} />
                      <span className="truncate">
                        <span className="font-mono-tabular font-bold">{l.labourCode}</span> · {l.name}
                      </span>
                    </span>
                    <span className="text-[10px] text-slate-500 shrink-0">{l.designation}</span>
                  </label>
                );
              })
            )}
          </div>
        </div>

        {/* Check-In Note (no work entry at Check-In) */}
        {!isSubcontractor && phase === 'Check-In' && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900 font-medium">
            Check-In only checks <strong>photos &amp; labour names</strong>. Grid, work type &amp; quantity are entered at <strong>Check-Out</strong>.
          </div>
        )}

        {/* Engineer-Only CHECK-OUT Times (±30m check) & Multi-Work Entry (Grid + Work + Qty + Add Another Work) */}
        {showWorkEntry && (
          <div className="space-y-3">
            <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-slate-900">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-sky-700" />
                  Check-Out Times (±{PHOTO_TIME_TOLERANCE_MINUTES}m vs photo · Max {MAX_SHIFT_HOURS}h shift)
                </span>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-tabular">
                  {durationCheck.spanHours !== null && (
                    <span className={durationCheck.valid ? 'text-emerald-800' : 'text-red-700 font-bold'}>
                      Span: {durationCheck.spanHours}h / {MAX_SHIFT_HOURS}h max
                    </span>
                  )}
                  {checkInPhotoHhMm && (
                    <span className="text-emerald-800">
                      Check-In Photo: {checkInPhotoHhMm}
                    </span>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[10px] font-bold uppercase text-slate-600">In-Time</label>
                  <input
                    type="time"
                    value={inTime}
                    onChange={(e) => {
                      inTimeManualRef.current = true;
                      setInTime(e.target.value);
                    }}
                    className={`w-full px-2.5 py-1.5 border rounded-lg bg-white font-mono-tabular ${
                      inTimeCheck.applicable && !inTimeCheck.valid ? 'border-red-500 text-red-900' : 'border-slate-300'
                    }`}
                  />
                  {inTimeCheck.applicable && (
                    <div className={`text-[10px] font-semibold mt-0.5 ${inTimeCheck.valid ? 'text-emerald-700' : 'text-red-700'}`}>
                      {inTimeCheck.message}
                    </div>
                  )}
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-slate-600">Out-Time</label>
                  <input
                    type="time"
                    value={outTime}
                    onChange={(e) => {
                      outTimeManualRef.current = true;
                      setOutTime(e.target.value);
                    }}
                    className={`w-full px-2.5 py-1.5 border rounded-lg bg-white font-mono-tabular ${
                      outTimeCheck.applicable && !outTimeCheck.valid ? 'border-red-500 text-red-900' : 'border-slate-300'
                    }`}
                  />
                  {outTimeCheck.applicable && (
                    <div className={`text-[10px] font-semibold mt-0.5 ${outTimeCheck.valid ? 'text-emerald-700' : 'text-red-700'}`}>
                      {outTimeCheck.message}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <MultiWorkEntryPanel
              building={building || 'Site'}
              availableBuildings={buildingList}
              items={workDrafts}
              onChange={setWorkDrafts}
              yesterdayJobs={yesterdayJobs}
              onApplyYesterdayJob={applyYesterdayJob}
              compact
              headingPrefix="Check-Out Work Entry"
            />
          </div>
        )}

        {(errorMsg || successMsg || timeMismatchBlocked) && (
          <div
            className={`rounded-lg border px-3 py-2 text-xs font-medium flex items-center gap-2 ${
              successMsg && !errorMsg && !timeMismatchBlocked
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            {successMsg && !errorMsg && !timeMismatchBlocked ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-700" />
            )}
            <span>
              {errorMsg ||
                (!durationCheck.valid
                  ? durationCheck.message
                  : !inTimeCheck.valid
                    ? inTimeCheck.message
                    : !outTimeCheck.valid
                      ? outTimeCheck.message
                      : successMsg)}
            </span>
          </div>
        )}

        {/* Submit DLR Button — placed LAST as final action step */}
        <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
          <div className="text-[11px] text-slate-600">
            {canSubmit ? (
              <span className="text-emerald-700 font-semibold">
                Ready to submit {selectedIds.length} worker(s) · {photos.length} photo(s) in {building}
              </span>
            ) : (
              <span>
                Required before submit: {[
                  !hasBuilding && 'Building',
                  !gpsLocked && 'GPS',
                  !hasEnoughPhotos && `Photo (${photos.length}/${selectedIds.length > 0 ? requiredPhotoCount : 1})`,
                  !hasLabours && 'Labours',
                  !durationCheck.valid && `Max ${MAX_SHIFT_HOURS}h shift`,
                  (!inTimeCheck.valid || !outTimeCheck.valid) && 'Fix ±30m time',
                ].filter(Boolean).join(', ')}
              </span>
            )}
          </div>
          <button
            type="button"
            data-testid="quick-submit-btn"
            disabled={!canSubmit}
            onClick={() => void handleSubmit()}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-[#c81e1e] hover:bg-red-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-sm font-bold transition-colors whitespace-nowrap shadow-sm"
          >
            <Send className="w-4 h-4" />
            {submitting ? 'Submitting DLR...' : `Submit DLR Attendance (${selectedIds.length}w)`}
          </button>
        </div>
      </div>
    </div>
  );
}
