import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Calculator,
  Camera,
  ClipboardCheck,
  CloudOff,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
  ScanText,
  ShieldCheck,
  UserCheck,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { DashboardView } from './components/DashboardView';
import { DlrAttendanceView } from './components/DlrAttendanceView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExcelLedgerView } from './components/ExcelLedgerView';
import { GridFloorPhotosView } from './components/GridFloorPhotosView';
import { HrNmrView } from './components/HrNmrView';
import { LoginView } from './components/LoginView';
import { MastersView } from './components/MastersView';
import { OcrScannerView } from './components/OcrScannerView';
import { OfflineQueueDrawer } from './components/OfflineQueueDrawer';
import { PhotoProgressView } from './components/PhotoProgressView';
import { RabBillingView } from './components/RabBillingView';
import { ReportsFeedView } from './components/ReportsFeedView';
import { RoleChecklistPanel } from './components/RoleChecklistPanel';
import { SnagHandoverView } from './components/SnagHandoverView';
import { UserManagementView } from './components/UserManagementView';
import type { AllowedBuilding } from './constants/buildings';
import type { User as FirebaseUser } from 'firebase/auth';
import { INITIAL_ATTENDANCE_STATE } from './data/cleanConfig';
import {
  fetchSingleUserBackup,
  fetchUsersBackup,
  logoutSession,
  restoreUsersBackup,
  syncOfflineBatch,
} from './lib/authClient';
import {
  deleteAttendanceRecordFromFirestore,
  deleteDrawingFromFirestore,
  deleteManagedUserBackupFromFirestore,
  deleteProgressPhotoFromFirestore,
  deleteReportFromFirestore,
  deleteSnagFromFirestore,
  fetchManagedUsersBackupFromFirestore,
  saveAttendanceRecordToFirestore,
  saveDrawingToFirestore,
  saveManagedUserBackupToFirestore,
  saveProgressPhotoToFirestore,
  fetchAllAttendanceRecordsFromFirestore,
  saveReportToFirestore,
  saveSnagToFirestore,
  signInWithGoogle,
  subscribeAttendanceRecords,
  subscribeAuth,
  subscribeManagedUsersBackup,
  testFirestoreConnection,
} from './lib/firebase';
import {
  dbDeleteDrawing,
  dbDeletePhoto,
  dbDeleteRabBill,
  dbDeleteReport,
  dbDeleteSnag,
  dbInsertAudit,
  dbRestoreCloudRecords,
  dbSaveContractor,
  dbSaveDesignation,
  dbSaveDlr,
  dbSaveDrawing,
  dbSaveEarlyExit,
  dbSaveEmployee,
  dbSaveEngineer,
  dbSaveGeofence,
  dbSaveLabourer,
  dbSaveNmrRate,
  dbSavePhoto,
  dbSaveRabBill,
  dbSaveReports,
  dbSaveSnag,
  dbToggleLabourer,
  dbUpdateDlrWork,
  fetchWorkspaceBootstrap,
  type UpdateDlrWorkPayload,
} from './lib/dbClient';
import type {
  AttendanceWorkspaceState,
  AuditLogEntry,
  ContractorMaster,
  DesignationMasterItem,
  DlrSubmission,
  DlrWorkEntry,
  EarlyExitEvent,
  EmployeeMaster,
  GeofenceConfig,
  LabourMark,
  LabourMaster,
  NmrRateEntry,
  RoleTabMatrix,
  UserRole,
  UserSessionProfile,
} from './types/attendance';
import type {
  DrawingEntry,
  NavTab,
  ProgressPhotoEntry,
  ReportEntry,
  SnagItem,
} from './types/reports';
import type { MarkedGridRegion, RabBill } from './types/rab';
import {
  computeBuildingAnalytics,
  computeDashboardSummary,
  computeSubcontractorAnalytics,
  computeTradeLaborSummaries,
} from './utils/analytics';
import {
  DEFAULT_ROLE_TAB_MATRIX,
  computeAttendanceNotifications,
  getRolePermissions,
  isTabAllowedWithMatrix,
  maskAadhaar,
} from './utils/attendance';
import { exportReportsToExcel } from './utils/excel';
import { detectNmrRateGridOverlap } from './utils/rab';
import {
  applySyncOutcomes,
  createDlrQueueItem,
  createGridQueueItem,
  deleteOfflineQueueItem,
  getQueueItemsToSync,
  loadOfflineQueue,
  persistOfflineQueueItem,
  replaceOfflineQueueItems,
  summarizeOfflineQueue,
  upsertQueueItem,
  type OfflineQueueItem,
} from './utils/offlineQueue';

// Legacy plaintext localStorage keys — purged on sign-in/sign-out to prevent cross-user data leakage
const LEGACY_LS_KEYS = [
  'ekk_reports_prod_v1',
  'ekk_drawings_prod_v1',
  'ekk_photos_prod_v1',
  'ekk_snags_prod_v1',
  'ekk_attendance_prod_v1',
  'ekk_rab_bills_prod_v1',
];

function purgeLegacyLocalStorage(): void {
  try {
    for (const key of LEGACY_LS_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    /* ignore storage restrictions */
  }
}

interface NavGroup {
  label: string;
  items: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Workforce & DLR',
    items: [
      { id: 'dlr', label: 'DLR Attendance', icon: UserCheck },
      { id: 'hr-nmr', label: 'HR Approvals & NMR', icon: ShieldCheck },
      { id: 'rab', label: 'Subcontractors Bills', icon: Calculator },
      { id: 'masters', label: 'Labour & Masters', icon: Users },
    ],
  },
  {
    label: 'Field Operations',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'scanner', label: 'OCR Scan & Upload', icon: ScanText },
      { id: 'reports', label: 'Extracted Reports', icon: FileText },
      { id: 'excel', label: 'Excel Ledger', icon: FileSpreadsheet },
    ],
  },
  {
    label: 'Site Controls',
    items: [
      { id: 'drawings', label: 'Grid & Floor Photos', icon: Layers },
      { id: 'photos', label: 'Photo Progress', icon: Camera },
      { id: 'snags', label: 'Snag Handover', icon: ClipboardCheck },
    ],
  },
  {
    label: 'Administration',
    items: [
      { id: 'users', label: 'User Accounts', icon: UserCog },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

function getDefaultTabForRole(role: UserRole): NavTab {
  if (role === 'Subcontractor' || role === 'Site Engineer' || role === 'Foreman') return 'dlr';
  if (role === 'Billing Engineer' || role === 'QS') return 'rab';
  if (role === 'HR') return 'hr-nmr';
  return 'dlr';
}

function EkkOperationsPortal() {
  // Auth session held strictly in memory (issued solely by Login ID + Password API)
  const [session, setSession] = useState<UserSessionProfile | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('dlr');
  const [mastersSubTab, setMastersSubTab] = useState<'labourers' | 'policy'>('labourers');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [alertsOpen, setAlertsOpen] = useState<boolean>(false);
  const [buildingFilterForFeed, setBuildingFilterForFeed] = useState<string>('ALL');

  const todayIso = new Date().toISOString().slice(0, 10);
  const [attendanceDate, setAttendanceDate] = useState<string>(todayIso);
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);

  // In-memory workspace state strictly hydrated from authenticated SQLite backend (never plaintext localStorage)
  const [attendanceState, setAttendanceState] = useState<AttendanceWorkspaceState>(
    INITIAL_ATTENDANCE_STATE
  );
  const [reports, setReports] = useState<ReportEntry[]>([]);
  const [drawings, setDrawings] = useState<DrawingEntry[]>([]);
  const [photos, setPhotos] = useState<ProgressPhotoEntry[]>([]);
  const [snags, setSnags] = useState<SnagItem[]>([]);
  const [rabBills, setRabBills] = useState<RabBill[]>([]);
  const [workEntries, setWorkEntries] = useState<DlrWorkEntry[]>([]);
  const [rolePermissions, setRolePermissions] = useState<RoleTabMatrix>(DEFAULT_ROLE_TAB_MATRIX);
  const [dbLoading, setDbLoading] = useState<boolean>(false);
  const [dbError, setDbError] = useState<string>('');

  // Offline IndexedDB Queue state (basement cellular-free resilience)
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueueItem[]>([]);
  const [queueDrawerOpen, setQueueDrawerOpen] = useState<boolean>(false);
  const [isSyncingQueue, setIsSyncingQueue] = useState<boolean>(false);
  const [lastSyncMessage, setLastSyncMessage] = useState<string>('');
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [usersSyncVersion, setUsersSyncVersion] = useState<number>(0);
  const [usersCloudError, setUsersCloudError] = useState<string>('');
  const lastUsersCloudPushKey = useRef<string>('');
  const lastSiteCloudPushKey = useRef<string>('');
  const lastSiteCloudFingerprint = useRef<string>('');

  // Purge any legacy plaintext operational records on boot & validate Firestore connectivity
  useEffect(() => {
    purgeLegacyLocalStorage();
    void testFirestoreConnection();
    const unsub = subscribeAuth((u) => setFirebaseUser(u));
    return unsub;
  }, []);

  // Load persisted IndexedDB queue on boot & track device connectivity
  useEffect(() => {
    let active = true;
    loadOfflineQueue().then((items) => {
      if (active) setOfflineQueue(items);
    });
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Load role-scoped data from hardened server SQLite database upon sign-in
  const loadWorkspaceFromDatabase = async () => {
    setDbLoading(true);
    setDbError('');
    try {
      const data = await fetchWorkspaceBootstrap();
      setAttendanceState(data.attendanceState);
      setReports(data.reports);
      setDrawings(data.drawings);
      setPhotos(data.photos);
      setSnags(data.snags);
      setRabBills(data.rabBills);
      setWorkEntries(data.workEntries ?? []);
      if (data.rolePermissions) {
        setRolePermissions(data.rolePermissions);
      }
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Unable to sync records from server database.');
    } finally {
      setDbLoading(false);
    }
  };

  const queueSummary = useMemo(
    () => summarizeOfflineQueue(offlineQueue),
    [offlineQueue]
  );

  // Flush queued DLR submissions & RAB grid marks in FIFO order with idempotency
  const flushOfflineQueue = async (sourceList?: OfflineQueueItem[]) => {
    if (!session || isSyncingQueue) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOnline(false);
      setLastSyncMessage('Device is offline. Queued items remain safely stored in IndexedDB.');
      return;
    }
    const baseList = sourceList ?? offlineQueue;
    const toSync = getQueueItemsToSync(baseList);
    if (toSync.length === 0) return;

    setIsSyncingQueue(true);
    setLastSyncMessage(`Syncing ${toSync.length} queued record(s)...`);
    const sendingKeys = new Set(toSync.map((t) => t.idempotencyKey));
    const markingSyncing = baseList.map((i) =>
      sendingKeys.has(i.idempotencyKey) ? { ...i, status: 'syncing' as const } : i
    );
    setOfflineQueue(markingSyncing);

    try {
      const res = await syncOfflineBatch(
        toSync.map((i) => ({
          idempotencyKey: i.idempotencyKey,
          type: i.type,
          building: i.building,
          queuedAt: i.queuedAt,
          payload: i.payload,
        }))
      );
      const updated = applySyncOutcomes(baseList, res.outcomes);
      setOfflineQueue(updated);
      await replaceOfflineQueueItems(updated);

      // Reflect server-confirmed sync/conflict statuses back onto DLR cards & RAB grids
      const dlrStatusById = new Map<string, 'synced' | 'conflict'>();
      const gridStatusById = new Map<string, 'synced' | 'conflict'>();
      const outcomeMap = new Map(res.outcomes.map((o) => [o.idempotencyKey, o]));
      for (const item of toSync) {
        const out = outcomeMap.get(item.idempotencyKey);
        if (!out) continue;
        const badge: 'synced' | 'conflict' | null =
          out.status === 'synced' || out.status === 'duplicate'
            ? 'synced'
            : out.status === 'conflict'
            ? 'conflict'
            : null;
        if (!badge) continue;
        if (item.type === 'DLR_SUBMISSION') {
          const subId = String((item.payload as { id?: string }).id ?? '');
          if (subId) dlrStatusById.set(subId, badge);
        } else {
          const regId = String(
            ((item.payload as { region?: { id?: string } }).region?.id) ?? ''
          );
          if (regId) gridStatusById.set(regId, badge);
        }
      }
      if (dlrStatusById.size > 0) {
        setAttendanceState((prev) => ({
          ...prev,
          dlrSubmissions: prev.dlrSubmissions.map((s) => {
            const st = dlrStatusById.get(s.id);
            return st ? { ...s, offlineSyncStatus: st } : s;
          }),
        }));
      }
      if (gridStatusById.size > 0) {
        setRabBills((prev) =>
          prev.map((bill) => ({
            ...bill,
            markedGrids: bill.markedGrids.map((g) => {
              const st = gridStatusById.get(g.id);
              return st ? { ...g, offlineSyncStatus: st } : g;
            }),
          }))
        );
      }

      const syncedCount = res.outcomes.filter(
        (o) => o.status === 'synced' || o.status === 'duplicate'
      ).length;
      const conflictCount = res.outcomes.filter((o) => o.status === 'conflict').length;
      setLastSyncMessage(
        conflictCount > 0
          ? `Synced ${syncedCount} record(s); ${conflictCount} grid conflict(s) flagged for review.`
          : `Synced ${syncedCount} record(s) to server cleanly.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network unreachable.';
      const reverted = baseList.map((i) =>
        sendingKeys.has(i.idempotencyKey)
          ? { ...i, status: 'failed' as const, attempts: i.attempts + 1, lastError: msg }
          : i
      );
      setOfflineQueue(reverted);
      await replaceOfflineQueueItems(reverted);
      setLastSyncMessage(`Paused offline: ${msg}`);
    } finally {
      setIsSyncingQueue(false);
    }
  };

  // Auto-sync whenever cellular/Wi-Fi connectivity is restored while signed in
  useEffect(() => {
    if (isOnline && session && queueSummary.pending > 0 && !isSyncingQueue) {
      void flushOfflineQueue();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, session]);

  const handleRetryConflict = async (id: string) => {
    const nextList = offlineQueue.map((i) =>
      i.id === id ? { ...i, status: 'pending' as const, lastError: undefined } : i
    );
    setOfflineQueue(nextList);
    await replaceOfflineQueueItems(nextList);
    if (isOnline && session) {
      await flushOfflineQueue(nextList);
    }
  };

  const handleOpenConflictRecord = (item: OfflineQueueItem) => {
    setQueueDrawerOpen(false);
    setActiveTab(item.type === 'RAB_GRID_MARK' ? 'rab' : 'dlr');
  };

  const enqueueAndSync = async (item: OfflineQueueItem) => {
    await persistOfflineQueueItem(item);
    const nextList = upsertQueueItem(offlineQueue, item);
    setOfflineQueue(nextList);
    if (typeof navigator !== 'undefined' && navigator.onLine && session) {
      await flushOfflineQueue(nextList);
    } else {
      setLastSyncMessage(`Saved "${item.label}" offline in IndexedDB queue.`);
    }
  };

  const handleRemoveQueueItem = async (id: string) => {
    await deleteOfflineQueueItem(id);
    setOfflineQueue((prev) => prev.filter((i) => i.id !== id));
  };

  const handleClearSyncedQueue = async () => {
    const remaining = offlineQueue.filter((i) => i.status !== 'synced');
    setOfflineQueue(remaining);
    await replaceOfflineQueueItems(remaining);
    setLastSyncMessage('Cleared synced records from queue.');
  };

  const availableDates = useMemo(() => {
    const dates = [...new Set(reports.map((r) => r.reportDate))].sort().reverse();
    return dates.length > 0 ? dates : [todayIso];
  }, [reports, todayIso]);

  useEffect(() => {
    if (availableDates.length > 0 && !availableDates.includes(selectedDate)) {
      setSelectedDate(availableDates[0]);
    }
  }, [availableDates, selectedDate]);

  const summary = useMemo(
    () => computeDashboardSummary(reports, selectedDate),
    [reports, selectedDate]
  );
  const buildings = useMemo(
    () => computeBuildingAnalytics(reports, selectedDate),
    [reports, selectedDate]
  );
  const subcontractors = useMemo(
    () => computeSubcontractorAnalytics(reports, selectedDate),
    [reports, selectedDate]
  );
  const tradeSummaries = useMemo(
    () => computeTradeLaborSummaries(reports, selectedDate),
    [reports, selectedDate]
  );

  const contractorNameLookup = useMemo(
    () => new Map(attendanceState.contractors.map((c) => [c.id, c.name])),
    [attendanceState.contractors]
  );

  const nmrRateOverlaps = useMemo(
    () => detectNmrRateGridOverlap(attendanceState.dlrSubmissions, rabBills, contractorNameLookup),
    [attendanceState.dlrSubmissions, rabBills, contractorNameLookup]
  );

  const notifications = useMemo(() => {
    const base = computeAttendanceNotifications(attendanceState, attendanceDate);
    const overlapAlerts = nmrRateOverlaps.map((c, idx) => ({
      id: `antidup_${c.dlrId}_${c.conflictingBillNumber ?? idx}_${idx}`,
      trigger: 'Duplicate Allocation' as const,
      severity: 'critical' as const,
      recipient: 'Site Engineer & Billing Engineer',
      title: `Anti-Duplication Alert · ${c.building} Grid ${c.gridCode} (${c.conflictingBillNumber})`,
      detail: c.message,
      createdAt: c.attendanceDate,
      read: false,
    }));
    return [...overlapAlerts, ...base];
  }, [attendanceState, attendanceDate, nmrRateOverlaps]);
  const unreadAlertsCount = notifications.filter((n) => !n.read).length;

  const openSnagsCount = useMemo(
    () => snags.filter((s) => s.status === 'Open' || s.status === 'Rectified').length,
    [snags]
  );
  const pendingDlrCount = useMemo(
    () =>
      attendanceState.dlrSubmissions.filter(
        (s) => s.attendanceDate === attendanceDate && (s.status === 'Submitted' || s.status === 'Returned')
      ).length,
    [attendanceState.dlrSubmissions, attendanceDate]
  );

  const appendAudit = (
    action: string,
    entityType: AuditLogEntry['entityType'],
    entityId: string,
    reason: string,
    beforeSummary?: string,
    afterSummary?: string,
    actorOverride?: UserSessionProfile
  ) => {
    const actor = actorOverride ?? session;
    const entry: AuditLogEntry = {
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      action,
      entityType,
      entityId,
      actorName: actor?.displayName ?? 'System',
      actorRole: actor?.role ?? 'System Administrator',
      reason,
      beforeSummary,
      afterSummary,
      timestamp: new Date().toISOString(),
    };
    setAttendanceState((prev) => ({
      ...prev,
      auditLogs: [entry, ...prev.auditLogs].slice(0, 250),
    }));
    void dbInsertAudit(entry).catch(() => { /* offline/non-blocking audit write */ });
  };

  const handleAuthenticated = (profile: UserSessionProfile) => {
    purgeLegacyLocalStorage();
    setSession(profile);
    setActiveTab(getDefaultTabForRole(profile.role));
    void loadWorkspaceFromDatabase();
    appendAudit(
      'User Sign-In',
      'Auth',
      profile.loginId,
      `Authenticated with Login ID (${profile.role})`,
      undefined,
      profile.isSuperAdmin ? 'Super Admin Session' : `${profile.role} Session`,
      profile
    );
  };

  const handleSignOut = async () => {
    await logoutSession();
    purgeLegacyLocalStorage();
    setSession(null);
    // Clear sensitive operational state from browser memory immediately on sign-out
    setAttendanceState(INITIAL_ATTENDANCE_STATE);
    setReports([]);
    setDrawings([]);
    setPhotos([]);
    setSnags([]);
    setRabBills([]);
    setWorkEntries([]);
    setRolePermissions(DEFAULT_ROLE_TAB_MATRIX);
    setDbError('');
    setAlertsOpen(false);
    setMobileMenuOpen(false);
  };

  const isFirebaseConnected = Boolean(firebaseUser && firebaseUser.emailVerified);
  const firebaseUid = isFirebaseConnected ? firebaseUser!.uid : '';

  const mirrorToFirestore = (
    recordId: string,
    recordType: Parameters<typeof saveAttendanceRecordToFirestore>[2],
    recordDate: string,
    building: string,
    payload: unknown
  ) => {
    if (!firebaseUid) return;
    void saveAttendanceRecordToFirestore(
      firebaseUid,
      recordId,
      recordType,
      recordDate,
      building,
      payload
    ).catch((err) => console.error('Firestore mirror failed:', err));
  };

  const syncSingleUserToCloud = (userId: string) => {
    if (!firebaseUid || !session?.isSuperAdmin || !userId || userId === 'env_super_admin') return;
    void fetchSingleUserBackup(userId)
      .then((backupDoc) => saveManagedUserBackupToFirestore(firebaseUid, backupDoc))
      .catch((err) => {
        console.error('User cloud backup failed:', err);
        setUsersCloudError(err instanceof Error ? err.message : 'Unable to save user to cloud.');
      });
  };

  const deleteSingleUserFromCloud = (userId: string) => {
    if (!firebaseUid || !session?.isSuperAdmin || !userId || userId === 'env_super_admin') return;
    void deleteManagedUserBackupFromFirestore(userId).catch((err) => {
      console.error('User cloud delete failed:', err);
      setUsersCloudError(err instanceof Error ? err.message : 'Unable to remove user from cloud.');
    });
  };

  const handleConnectGoogleCloud = async () => {
    setUsersCloudError('');
    try {
      await signInWithGoogle();
    } catch (err) {
      setUsersCloudError(
        err instanceof Error ? err.message : 'Google sign-in was cancelled or blocked.'
      );
    }
  };

  // Real-time instant cloud listener for managed user accounts (zero manual sync button).
  // Never writes inside onSnapshot; a single one-time local->cloud push runs outside it on connect.
  useEffect(() => {
    if (!session?.isSuperAdmin || !firebaseUid) {
      if (!session) lastUsersCloudPushKey.current = '';
      setUsersCloudError('');
      return;
    }

    let cancelled = false;
    const key = `${session.loginId}::${firebaseUid}`;

    const unsubscribe = subscribeManagedUsersBackup(
      firebaseUid,
      (cloudUsers) => {
        if (cancelled || cloudUsers.length === 0) return;
        void restoreUsersBackup(cloudUsers)
          .then((res) => {
            if (!cancelled && (res.restoredCount > 0 || res.updatedCount > 0)) {
              setUsersSyncVersion((v) => v + 1);
            }
          })
          .catch((err) => {
            console.error('Instant user restore failed:', err);
          });
      },
      (err) => {
        console.error('Managed user live listener failed:', err);
        if (!cancelled) {
          setUsersCloudError(
            err instanceof Error ? err.message : 'Unable to listen for live cloud account updates.'
          );
        }
      }
    );

    if (lastUsersCloudPushKey.current !== key) {
      lastUsersCloudPushKey.current = key;
      void (async () => {
        try {
          const [cloudUsers, localUsers] = await Promise.all([
            fetchManagedUsersBackupFromFirestore(firebaseUid),
            fetchUsersBackup(),
          ]);
          const cloudMap = new Map(cloudUsers.map((u) => [u.id, u]));
          for (const local of localUsers) {
            if (cancelled) return;
            const existingCloud = cloudMap.get(local.id);
            const localMs = Date.parse(local.updatedAt || local.createdAt) || 0;
            const cloudMs = existingCloud
              ? Date.parse(existingCloud.updatedAt || existingCloud.createdAt) || 0
              : -1;
            if (!existingCloud || localMs > cloudMs) {
              await saveManagedUserBackupToFirestore(firebaseUid, local);
            }
          }
        } catch (err) {
          console.error('Initial user cloud push failed:', err);
        }
      })();
    }

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [session?.isSuperAdmin, session?.loginId, firebaseUid]);

  // Real-time cloud auto-restore & live multi-device sync for all site data
  // (contractors, labourers, DLR, early exits, NMR rates, bills, geofence, designations, engineers).
  // Strictly gated to Super Admin so role isolation (e.g., Subcontractor) is never bypassed.
  useEffect(() => {
    if (!session?.isSuperAdmin || !firebaseUid) {
      if (!session) {
        lastSiteCloudPushKey.current = '';
        lastSiteCloudFingerprint.current = '';
      }
      return;
    }

    let cancelled = false;
    const key = `${session.loginId}::${firebaseUid}`;

    const unsubscribe = subscribeAttendanceRecords(
      firebaseUid,
      (records) => {
        if (cancelled || records.length === 0) return;
        const fp = records
          .map((r) => `${r.id}:${r.recordType}:${JSON.stringify(r.payload).length}`)
          .sort()
          .join('|');
        if (fp === lastSiteCloudFingerprint.current) return;
        lastSiteCloudFingerprint.current = fp;

        void dbRestoreCloudRecords(
          records.map((r) => ({ recordType: r.recordType, payload: r.payload }))
        )
          .then((res) => {
            if (!cancelled && res.restoredCount > 0) {
              return fetchWorkspaceBootstrap().then((data) => {
                if (cancelled) return;
                setAttendanceState(data.attendanceState);
                setRabBills(data.rabBills);
                setWorkEntries(data.workEntries ?? []);
              });
            }
          })
          .catch((err) => console.error('Live site cloud restore failed:', err));
      },
      (err) => console.error('Live attendanceRecords listener failed:', err)
    );

    if (lastSiteCloudPushKey.current !== key) {
      lastSiteCloudPushKey.current = key;
      void (async () => {
        try {
          const [cloudRecords, boot] = await Promise.all([
            fetchAllAttendanceRecordsFromFirestore(firebaseUid),
            fetchWorkspaceBootstrap(),
          ]);
          if (cancelled) return;
          const existingIds = new Set(cloudRecords.map((r) => r.id));
          const today = new Date().toISOString().slice(0, 10);

          const pushIfMissing = async (
            id: string,
            recordType: Parameters<typeof saveAttendanceRecordToFirestore>[2],
            recordDate: string,
            building: string,
            payload: unknown
          ) => {
            if (cancelled || existingIds.has(id)) return;
            await saveAttendanceRecordToFirestore(
              firebaseUid,
              id,
              recordType,
              recordDate,
              building,
              payload
            );
          };

          const st = boot.attendanceState;
          await pushIfMissing('geofence_default', 'geofence', today, '', st.geofence);
          for (const d of st.designations.slice(0, 60)) {
            await pushIfMissing(`des_${d.id}`, 'designation', today, '', d);
          }
          for (const c of st.contractors.slice(0, 100)) {
            await pushIfMissing(`cnt_${c.id}`, 'contractor', today, '', c);
          }
          for (const e of st.engineers.slice(0, 60)) {
            await pushIfMissing(`eng_${e.id}`, 'engineer', today, '', e);
          }
          for (const l of st.labourers.slice(0, 200)) {
            await pushIfMissing(`lb_${l.id}`, 'labour', l.joiningDate || today, '', {
              ...l,
              aadharNumber: l.aadharNumber ? maskAadhaar(l.aadharNumber) : '',
            });
          }
          for (const r of st.nmrRates.slice(0, 100)) {
            await pushIfMissing(`nmr_${r.id}`, 'nmrRate', r.effectiveFrom || today, '', r);
          }
          for (const d of st.dlrSubmissions.slice(0, 150)) {
            await pushIfMissing(`dlr_${d.id}`, 'dlr', d.attendanceDate, d.building, d);
          }
          for (const ex of st.earlyExits.slice(0, 100)) {
            await pushIfMissing(`ex_${ex.id}`, 'earlyExit', ex.attendanceDate, ex.building, ex);
          }
          for (const b of boot.rabBills.slice(0, 100)) {
            await pushIfMissing(`rab_${b.id}`, 'rabBill', b.billDate || today, b.building || '', b);
          }
        } catch (err) {
          console.error('Initial site data cloud push failed:', err);
        }
      })();
    }

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [session?.isSuperAdmin, session?.loginId, firebaseUid]);

  // Attendance & DLR handlers
  const handleSubmitDlr = (sub: DlrSubmission) => {
    setAttendanceState((prev) => ({ ...prev, dlrSubmissions: [sub, ...prev.dlrSubmissions] }));
    appendAudit(
      `${sub.session} DLR Submitted`,
      'DLR',
      sub.id,
      `${sub.labourIds.length} workers · ${sub.building}${
        sub.geofenceStatus === 'Inside' ? ` (Geofence verified ${sub.geofenceDistanceMeters}m)` : ''
      }${!isOnline ? ' · Queued Offline' : ''}`
    );
    const newOverlaps = detectNmrRateGridOverlap([sub], rabBills, contractorNameLookup);
    if (newOverlaps.length > 0) {
      appendAudit(
        'Anti-Duplication Alert Raised',
        'DLR',
        sub.id,
        `NMR "${sub.workActivity || 'Labour'}" on ${sub.building} · ${sub.floorLevel || 'All / General'} · Grid ${sub.gridRef || ''} overlaps RATE bill(s): ${Array.from(
          new Set(newOverlaps.map((o) => o.conflictingBillNumber))
        ).join(', ')}`
      );
    }
    if (isOnline) {
      void dbSaveDlr(sub).catch(() => { /* fallback handled by offline queue */ });
      mirrorToFirestore(`dlr_${sub.id}`, 'dlr', sub.attendanceDate, sub.building, sub);
    }
    void enqueueAndSync(createDlrQueueItem(sub, session?.displayName ?? 'Site Engineer'));
  };

  const handleVerifyDlr = (
    subId: string,
    decision: 'Verified' | 'Returned',
    marks: Record<string, LabourMark>,
    remarks: string
  ) => {
    const existing = attendanceState.dlrSubmissions.find((s) => s.id === subId);
    if (!existing || !session) return;
    const updated: DlrSubmission = {
      ...existing,
      marks,
      status: decision,
      verifiedBy: session.displayName,
      verifiedAt: new Date().toISOString(),
      engineerRemarks: remarks,
    };
    setAttendanceState((prev) => ({
      ...prev,
      dlrSubmissions: prev.dlrSubmissions.map((s) => (s.id === subId ? updated : s)),
    }));
    void dbSaveDlr(updated).catch((err) => setDbError(err instanceof Error ? err.message : 'Failed to save verification'));
    mirrorToFirestore(`dlr_${updated.id}`, 'dlr', updated.attendanceDate, updated.building, updated);
    appendAudit(
      decision === 'Verified' ? 'Engineer Verified DLR' : 'DLR Returned',
      'DLR',
      subId,
      remarks || `Marked ${decision}`,
      `Status: ${existing.status}`,
      `Status: ${decision}`
    );
  };

  const handleUpdateDlrWork = async (subId: string, payload: UpdateDlrWorkPayload) => {
    const res = await dbUpdateDlrWork(subId, payload);
    setAttendanceState((prev) => ({
      ...prev,
      dlrSubmissions: prev.dlrSubmissions.map((s) => (s.id === subId ? res.submission : s)),
    }));
    setWorkEntries((prev) => {
      const rest = prev.filter((e) => e.dlrId !== subId);
      return res.workEntry ? [res.workEntry, ...rest] : rest;
    });
    mirrorToFirestore(
      `dlr_${res.submission.id}`,
      'dlr',
      res.submission.attendanceDate,
      res.submission.building,
      res.submission
    );
    appendAudit(
      'Updated Work Log',
      'DLR',
      subId,
      res.submission.workSummary || res.submission.workActivity || 'Cleared work details'
    );
    return res;
  };

  const handleHrDecisionDlr = (
    subId: string,
    status: 'HR Approved' | 'Returned' | 'Rejected',
    reason: string
  ) => {
    const existing = attendanceState.dlrSubmissions.find((s) => s.id === subId);
    if (!existing || !session) return;
    const updated: DlrSubmission = {
      ...existing,
      status,
      hrApprovedBy: session.displayName,
      hrApprovedAt: new Date().toISOString(),
      hrRemarks: reason,
      correctionReason: reason,
    };
    setAttendanceState((prev) => ({
      ...prev,
      dlrSubmissions: prev.dlrSubmissions.map((s) => (s.id === subId ? updated : s)),
    }));
    void dbSaveDlr(updated).catch((err) => setDbError(err instanceof Error ? err.message : 'Failed to save HR decision'));
    mirrorToFirestore(`dlr_${updated.id}`, 'dlr', updated.attendanceDate, updated.building, updated);
    appendAudit(`HR Decision: ${status}`, 'HRApproval', subId, reason, `Status: ${existing.status}`, `Status: ${status}`);
  };

  const handleHrSetDlrBillingMode = (
    subId: string,
    billingMode: 'NMR' | 'RATE' | undefined
  ) => {
    const existing = attendanceState.dlrSubmissions.find((s) => s.id === subId);
    if (!existing || !session) return;
    if (!session.isSuperAdmin && session.role !== 'HR') return;
    const updated: DlrSubmission = {
      ...existing,
      workBillingMode: billingMode,
    };
    setAttendanceState((prev) => ({
      ...prev,
      dlrSubmissions: prev.dlrSubmissions.map((s) => (s.id === subId ? updated : s)),
    }));
    void dbSaveDlr(updated).catch((err) =>
      setDbError(err instanceof Error ? err.message : 'Failed to save HR billing basis')
    );
    mirrorToFirestore(`dlr_${updated.id}`, 'dlr', updated.attendanceDate, updated.building, updated);
    appendAudit(
      'HR Billing Basis Set',
      'HRApproval',
      subId,
      `Set billing basis to ${billingMode || 'Unassigned'}`,
      existing.workBillingMode || 'Unassigned',
      billingMode || 'Unassigned'
    );
  };

  const handleRecordEarlyExit = (exit: EarlyExitEvent) => {
    setAttendanceState((prev) => ({ ...prev, earlyExits: [exit, ...prev.earlyExits] }));
    void dbSaveEarlyExit(exit).catch((err) => setDbError(err instanceof Error ? err.message : 'Failed to save early exit'));
    mirrorToFirestore(`ex_${exit.id}`, 'earlyExit', exit.attendanceDate, exit.building, exit);
    appendAudit('Early Exit Logged', 'EarlyExit', exit.id, `${exit.reason} · ${exit.corroboration}`);
  };

  const handleUpdateEarlyExit = (exitId: string, patch: Partial<EarlyExitEvent>, reason: string) => {
    const existing = attendanceState.earlyExits.find((e) => e.id === exitId);
    if (!existing) return;
    const updated: EarlyExitEvent = { ...existing, ...patch };
    setAttendanceState((prev) => ({
      ...prev,
      earlyExits: prev.earlyExits.map((e) => (e.id === exitId ? updated : e)),
    }));
    void dbSaveEarlyExit(updated).catch((err) => setDbError(err instanceof Error ? err.message : 'Failed to update early exit'));
    mirrorToFirestore(`ex_${updated.id}`, 'earlyExit', updated.attendanceDate, updated.building, updated);
    appendAudit('Early Exit Updated', 'EarlyExit', exitId, reason);
  };

  const handleAddLabour = (item: LabourMaster) => {
    setAttendanceState((prev) => ({ ...prev, labourers: [...prev.labourers, item] }));
    void dbSaveLabourer(item).catch((err) => setDbError(err instanceof Error ? err.message : 'Failed to save labourer'));
    mirrorToFirestore(
      `lb_${item.id}`,
      'labour',
      item.joiningDate || todayIso,
      '',
      { ...item, aadharNumber: item.aadharNumber ? maskAadhaar(item.aadharNumber) : '' }
    );
    appendAudit('Labourer Registered', 'LabourMaster', item.labourCode, `${item.name} (${item.designation})`);
  };

  const handleToggleLabourStatus = (id: string) => {
    const existing = attendanceState.labourers.find((l) => l.id === id);
    setAttendanceState((prev) => ({
      ...prev,
      labourers: prev.labourers.map((l) => (l.id === id ? { ...l, active: !l.active } : l)),
    }));
    void dbToggleLabourer(id).catch((err) => setDbError(err instanceof Error ? err.message : 'Failed to toggle labourer'));
    if (existing) {
      const toggled = { ...existing, active: !existing.active, aadharNumber: existing.aadharNumber ? maskAadhaar(existing.aadharNumber) : '' };
      mirrorToFirestore(`lb_${existing.id}`, 'labour', existing.joiningDate || todayIso, '', toggled);
    }
  };

  const handleAddContractor = async (
    item: ContractorMaster,
    loginOpts?: { loginId?: string; tempPassword?: string }
  ): Promise<{ ok: boolean; error?: string; createdLoginId?: string }> => {
    try {
      const res = await dbSaveContractor({
        ...item,
        ...(loginOpts?.loginId ? { loginId: loginOpts.loginId } : {}),
        ...(loginOpts?.tempPassword ? { tempPassword: loginOpts.tempPassword } : {}),
      });
      const saved = res.contractor ?? item;
      setAttendanceState((prev) => ({
        ...prev,
        contractors: prev.contractors.some((c) => c.id === saved.id)
          ? prev.contractors.map((c) => (c.id === saved.id ? saved : c))
          : [...prev.contractors, saved],
      }));
      mirrorToFirestore(`cnt_${saved.id}`, 'contractor', todayIso, '', saved);
      if (res.createdUser?.id) {
        syncSingleUserToCloud(res.createdUser.id);
      }
      appendAudit(
        res.createdUser ? 'Contractor + Login Added' : 'Contractor Added',
        'ContractorMaster',
        saved.contractorCode,
        res.createdUser ? `${saved.name} (login: ${res.createdUser.loginId})` : saved.name
      );
      return { ok: true, createdLoginId: res.createdUser?.loginId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save contractor';
      setDbError(msg);
      return { ok: false, error: msg };
    }
  };

  const handleAddDesignation = (item: DesignationMasterItem) => {
    setAttendanceState((prev) => ({ ...prev, designations: [...prev.designations, item] }));
    void dbSaveDesignation(item).catch((err) => setDbError(err instanceof Error ? err.message : 'Failed to save trade'));
    mirrorToFirestore(`des_${item.id}`, 'designation', todayIso, '', item);
    appendAudit('Trade Added', 'Policy', item.id, `${item.name} (${item.category})`);
  };

  const handleUpdateEngineerDelegation = (
    engineerId: string,
    building: AllowedBuilding,
    add: boolean
  ) => {
    const target = attendanceState.engineers.find((eng) => eng.id === engineerId);
    const updatedEng = target
      ? {
          ...target,
          delegatedBuildings: add
            ? Array.from(new Set([...target.delegatedBuildings, building]))
            : target.delegatedBuildings.filter((b) => b !== building),
        }
      : null;
    if (updatedEng) {
      setAttendanceState((prev) => ({
        ...prev,
        engineers: prev.engineers.map((eng) => (eng.id === engineerId ? updatedEng : eng)),
      }));
      void dbSaveEngineer(updatedEng).catch((err) => setDbError(err instanceof Error ? err.message : 'Failed to save delegation'));
      mirrorToFirestore(`eng_${updatedEng.id}`, 'engineer', todayIso, '', updatedEng);
    }
    appendAudit(
      add ? 'Delegation Granted' : 'Delegation Removed',
      'Policy',
      engineerId,
      `${building} ${add ? 'granted' : 'removed'}`
    );
  };

  const handleUpdateGeofence = (cfg: GeofenceConfig) => {
    setAttendanceState((prev) => ({ ...prev, geofence: cfg }));
    void dbSaveGeofence(cfg).catch((err) => setDbError(err instanceof Error ? err.message : 'Failed to save geofence'));
    mirrorToFirestore('geofence_default', 'geofence', todayIso, '', cfg);
    appendAudit('Geofence Policy Updated', 'Policy', 'geofence', `Radius ${cfg.radiusMeters}m · Morning ${cfg.morningDeadline}`);
  };

  const handleAddEmployee = (emp: EmployeeMaster) => {
    setAttendanceState((prev) => ({ ...prev, employees: [...prev.employees, emp] }));
    void dbSaveEmployee(emp).catch((err) => setDbError(err instanceof Error ? err.message : 'Failed to save employee'));
    appendAudit('Employee Added', 'Policy', emp.employeeCode, emp.name);
  };

  const handleAddNmrRate = (rate: NmrRateEntry, reason: string) => {
    setAttendanceState((prev) => ({ ...prev, nmrRates: [rate, ...prev.nmrRates] }));
    void dbSaveNmrRate(rate).catch((err) => setDbError(err instanceof Error ? err.message : 'Failed to save NMR rate'));
    mirrorToFirestore(`nmr_${rate.id}`, 'nmrRate', rate.effectiveFrom || todayIso, '', rate);
    appendAudit('NMR Rate Added', 'NmrRate', rate.id, reason, undefined, `INR ${rate.hourlyRate}/hr`);
  };

  // Civil reports / drawings / photos / snags handlers (persisted in SQLite + mirrored to Firestore when linked)
  const handleSaveReports = async (entries: ReportEntry[]) => {
    setReports((prev) => {
      const map = new Map(prev.map((r) => [r.id, r]));
      for (const e of entries) map.set(e.id, e);
      return Array.from(map.values());
    });
    if (entries[0]?.reportDate) setSelectedDate(entries[0].reportDate);
    try {
      await dbSaveReports(entries);
      if (firebaseUid) {
        for (const e of entries) {
          void saveReportToFirestore(firebaseUid, e).catch((err) => console.error('Firestore report sync failed:', err));
        }
      }
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Failed to save reports');
    }
  };

  const handleUpdateReport = async (entry: ReportEntry) => {
    setReports((prev) => prev.map((r) => (r.id === entry.id ? entry : r)));
    try {
      await dbSaveReports([entry]);
      if (firebaseUid) {
        void saveReportToFirestore(firebaseUid, entry).catch((err) => console.error('Firestore report sync failed:', err));
      }
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Failed to update report');
    }
  };

  const handleDeleteReport = async (id: string) => {
    setReports((prev) => prev.filter((r) => r.id !== id));
    try {
      await dbDeleteReport(id);
      if (firebaseUid) {
        void deleteReportFromFirestore(id).catch((err) => console.error('Firestore report delete failed:', err));
      }
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Failed to delete report');
    }
  };

  const handleSaveDrawing = async (entry: DrawingEntry) => {
    setDrawings((prev) => {
      const map = new Map(prev.map((d) => [d.id, d]));
      map.set(entry.id, entry);
      return Array.from(map.values());
    });
    try {
      await dbSaveDrawing(entry);
      if (firebaseUid) {
        void saveDrawingToFirestore(firebaseUid, entry).catch((err) => console.error('Firestore drawing sync failed:', err));
      }
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Failed to save drawing');
    }
  };

  const handleDeleteDrawing = async (id: string) => {
    setDrawings((prev) => prev.filter((d) => d.id !== id));
    try {
      await dbDeleteDrawing(id);
      if (firebaseUid) {
        void deleteDrawingFromFirestore(id).catch((err) => console.error('Firestore drawing delete failed:', err));
      }
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Failed to delete drawing');
    }
  };

  const handleSavePhoto = async (entry: ProgressPhotoEntry) => {
    setPhotos((prev) => {
      const map = new Map(prev.map((p) => [p.id, p]));
      map.set(entry.id, entry);
      return Array.from(map.values());
    });
    try {
      await dbSavePhoto(entry);
      if (firebaseUid) {
        void saveProgressPhotoToFirestore(firebaseUid, entry).catch((err) => console.error('Firestore photo sync failed:', err));
      }
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Failed to save photo record');
    }
  };

  const handleDeletePhoto = async (id: string) => {
    setPhotos((prev) => prev.filter((p) => p.id !== id));
    try {
      await dbDeletePhoto(id);
      if (firebaseUid) {
        void deleteProgressPhotoFromFirestore(id).catch((err) => console.error('Firestore photo delete failed:', err));
      }
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Failed to delete photo record');
    }
  };

  const handleSaveSnag = async (item: SnagItem) => {
    setSnags((prev) => {
      const map = new Map(prev.map((s) => [s.id, s]));
      map.set(item.id, item);
      return Array.from(map.values());
    });
    try {
      await dbSaveSnag(item);
      if (firebaseUid) {
        void saveSnagToFirestore(firebaseUid, item).catch((err) => console.error('Firestore snag sync failed:', err));
      }
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Failed to save snag');
    }
  };

  const handleDeleteSnag = async (id: string) => {
    setSnags((prev) => prev.filter((s) => s.id !== id));
    try {
      await dbDeleteSnag(id);
      if (firebaseUid) {
        void deleteSnagFromFirestore(id).catch((err) => console.error('Firestore snag delete failed:', err));
      }
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Failed to delete snag');
    }
  };

  // Gate strictly behind Login ID & Password authentication
  if (!session) {
    return <LoginView onAuthenticated={handleAuthenticated} />;
  }

  const perms = getRolePermissions(session.role);
  const visibleNavGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => isTabAllowedWithMatrix(item.id, session, rolePermissions)),
  })).filter((g) => g.items.length > 0);

  const navCounts: Partial<Record<NavTab, number>> = {
    dlr: pendingDlrCount,
    rab: rabBills.length,
    drawings: drawings.length,
    photos: photos.length,
    snags: openSnagsCount,
    reports: reports.length,
  };

  const ownerId = firebaseUid || session.uid;
  const activeNavLabel = ALL_NAV_ITEMS.find((i) => i.id === activeTab)?.label ?? 'Operations';

  // Mobile bottom quick-nav tabs (max 4 primary + menu drawer)
  const mobileQuickItems: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dlr', label: 'DLR', icon: UserCheck },
    { id: 'rab', label: 'Bills', icon: Calculator },
    { id: 'hr-nmr', label: 'HR / NMR', icon: ShieldCheck },
    {
      id: session.isSuperAdmin || session.role === 'HR' ? 'users' : 'dashboard',
      label: session.isSuperAdmin || session.role === 'HR' ? 'Users' : 'Overview',
      icon: session.isSuperAdmin || session.role === 'HR' ? UserCog : LayoutDashboard,
    },
  ];
  const mobileQuickTabs = mobileQuickItems.filter((t) =>
    isTabAllowedWithMatrix(t.id, session, rolePermissions)
  );

  return (
    <div className="min-h-screen bg-[#f4f6f9] flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Corporate Obsidian Left Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-64 bg-[#0c1424] border-r border-slate-800/90 flex flex-col justify-between transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="flex flex-col min-h-0">
          {/* Official EKK Infrastructure Limited Logo Header */}
          <div className="h-16 px-4 border-b border-slate-800/90 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5 bg-white rounded-lg px-2.5 py-1.5 min-w-0">
              <img
                src="/assets/ekk-logo.png"
                alt="EKK Infrastructure Ltd"
                className="h-6 w-auto object-contain shrink-0"
              />
              <span className="text-[10px] font-bold tracking-wider text-slate-900 uppercase border-l border-slate-200 pl-2 leading-tight">
                Infra Ltd
              </span>
            </div>
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1.5 text-slate-400 hover:text-white rounded-lg"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Grouped Navigation */}
          <nav
            aria-label="Primary Workspace Navigation"
            className="flex-1 overflow-y-auto px-3 py-4 space-y-5"
          >
            {visibleNavGroups.map((group) => (
              <div key={group.label} className="space-y-1">
                <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  {group.label}
                </div>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  const count = navCounts[item.id];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 lg:py-2 text-sm lg:text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-[#c81e1e] text-white font-semibold shadow-xs'
                          : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-white' : 'text-slate-400'
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {typeof count === 'number' && count > 0 && (
                        <span
                          className={`text-[11px] font-mono-tabular shrink-0 ${
                            isActive ? 'text-red-100' : 'text-slate-400'
                          }`}
                        >
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        {/* Account Footer */}
        <div className="p-4 border-t border-slate-800/90 space-y-2.5 shrink-0">
          <div className="text-xs space-y-0.5">
            <div className="font-semibold text-white truncate">{session.displayName}</div>
            <div className="text-amber-400 font-medium truncate text-[11px]">
              {session.isSuperAdmin ? 'Super Admin' : session.role}
            </div>
            <div className="text-slate-400 font-mono-tabular truncate text-[10px]">
              ID: {session.loginId}
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-900 border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-semibold rounded-lg transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Sticky Top Corporate Bar (EKK Website Accent Ribbon) */}
        <header className="bg-white/95 backdrop-blur-sm border-b border-slate-200 sticky top-0 z-30">
          <div className="h-0.5 w-full bg-gradient-to-r from-[#c81e1e] via-[#f59e0b] to-[#0c1424]" />
          <div className="h-14 sm:h-15 px-3 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 text-slate-700 hover:bg-slate-100 rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <img
              src="/assets/ekk-logo.png"
              alt="EKK Infrastructure"
              className="h-6 w-auto object-contain lg:hidden shrink-0"
            />
            <div className="hidden sm:flex items-center gap-2 text-sm truncate">
              <span className="text-slate-400 font-medium">EKK Infrastructure</span>
              <span className="text-slate-300">/</span>
              <h1 className="font-semibold text-slate-900 truncate">{activeNavLabel}</h1>
            </div>
            <h1 className="sm:hidden text-sm font-bold text-slate-900 truncate">
              {activeNavLabel}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0 relative">
            {/* Compact Offline / Sync Queue Trigger */}
            <button
              type="button"
              aria-label="Open offline sync queue"
              onClick={() => setQueueDrawerOpen(true)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                !isOnline
                  ? 'bg-amber-50 border-amber-400 text-amber-900'
                  : queueSummary.conflict > 0
                  ? 'bg-red-50 border-red-300 text-red-900'
                  : queueSummary.unsyncedCount > 0
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-600'
              }`}
            >
              {isSyncingQueue ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-700" />
              ) : !isOnline ? (
                <CloudOff className="w-3.5 h-3.5 text-amber-700" />
              ) : (
                <CloudOff className="w-3.5 h-3.5 text-slate-400" />
              )}
              {!isOnline ? (
                <span>
                  Offline{queueSummary.unsyncedCount > 0 ? ` · ${queueSummary.unsyncedCount}` : ''}
                </span>
              ) : queueSummary.unsyncedCount > 0 ? (
                <span className="font-mono-tabular">Sync {queueSummary.unsyncedCount}</span>
              ) : (
                <span className="hidden sm:inline">Queue</span>
              )}
            </button>

            <button
              type="button"
              aria-label="Open alerts"
              onClick={() => setAlertsOpen((v) => !v)}
              className="relative p-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg"
            >
              <Bell className="w-4 h-4" />
              {unreadAlertsCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 bg-[#c81e1e] text-white text-[10px] font-mono-tabular font-bold rounded-full flex items-center justify-center">
                  {unreadAlertsCount}
                </span>
              )}
            </button>

            {alertsOpen && (
              <div className="absolute right-0 top-12 w-[calc(100vw-1.5rem)] max-w-sm bg-white border border-slate-200 rounded-xl shadow-lg z-50 overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-900">
                  <span>Operational Alerts ({notifications.length})</span>
                  {isTabAllowedWithMatrix('hr-nmr', session, rolePermissions) && (
                    <button
                      type="button"
                      onClick={() => {
                        setAlertsOpen(false);
                        setActiveTab('hr-nmr');
                      }}
                      className="text-[#c81e1e] font-semibold hover:underline"
                    >
                      View All
                    </button>
                  )}
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
                  {notifications.length > 0 ? (
                    notifications.slice(0, 8).map((n) => (
                      <div key={n.id} className="px-4 py-2.5 space-y-0.5">
                        <div className="font-semibold text-slate-900">{n.title}</div>
                        <div className="text-slate-500 text-[11px]">{n.detail}</div>
                      </div>
                    ))
                  ) : (
                    <div className="px-4 py-6 text-center text-slate-500">
                      No pending alerts for {attendanceDate}.
                    </div>
                  )}
                </div>
              </div>
            )}

            {perms.canExportReports && reports.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  exportReportsToExcel(
                    reports,
                    summary,
                    buildings,
                    subcontractors,
                    tradeSummaries,
                    selectedDate,
                    snags
                  )
                }
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                Export Excel
              </button>
            )}

            {isTabAllowedWithMatrix('scanner', session, rolePermissions) && (
              <button
                type="button"
                onClick={() => setActiveTab('scanner')}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0c1424] hover:bg-slate-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
              >
                <ScanText className="w-3.5 h-3.5" />
                Scan DPR / DLR
              </button>
            )}
          </div>
          </div>
        </header>

        {/* Responsive Main Viewport */}
        <main className="flex-1 p-3.5 sm:p-6 lg:p-8 pb-24 lg:pb-8 max-w-[1440px] w-full mx-auto">
          {dbError && (
            <div
              role="alert"
              className="mb-4 px-4 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-center justify-between gap-3"
            >
              <span>{dbError}</span>
              <button
                type="button"
                onClick={() => void loadWorkspaceFromDatabase()}
                className="font-semibold text-red-900 underline whitespace-nowrap"
              >
                Retry Sync
              </button>
            </div>
          )}
          {dbLoading && (
            <div className="mb-4 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-400" />
              Loading encrypted workspace records from server database...
            </div>
          )}
          {['dlr', 'hr-nmr', 'rab', 'dashboard'].includes(activeTab) && (
            <RoleChecklistPanel
              session={session}
              state={attendanceState}
              rabBills={rabBills}
              selectedDate={attendanceDate}
              conflictCount={queueSummary.conflict}
              onNavigateTab={(target) => {
                if (isTabAllowedWithMatrix(target, session, rolePermissions)) {
                  setActiveTab(target);
                }
              }}
              onOpenConflicts={() => setQueueDrawerOpen(true)}
            />
          )}
          <div key={activeTab} className="animate-tab-slide">
            {activeTab === 'dlr' && (
              <DlrAttendanceView
                session={session}
                state={attendanceState}
                rabBills={rabBills}
                selectedDate={attendanceDate}
                onSelectDate={setAttendanceDate}
                onSubmitDlr={handleSubmitDlr}
                onVerifyDlr={handleVerifyDlr}
                onHrDecisionDlr={handleHrDecisionDlr}
                onHrSetBillingMode={handleHrSetDlrBillingMode}
                workEntries={workEntries}
                onUpdateDlrWork={handleUpdateDlrWork}
                onRecordEarlyExit={handleRecordEarlyExit}
                onUpdateEarlyExit={handleUpdateEarlyExit}
                onOpenGeofenceSettings={() => {
                  setMastersSubTab('policy');
                  setActiveTab('masters');
                }}
              />
            )}

            {activeTab === 'hr-nmr' && (
              <HrNmrView
                session={session}
                state={attendanceState}
                selectedDate={attendanceDate}
                onSelectDate={setAttendanceDate}
                onHrDecisionDlr={handleHrDecisionDlr}
                onAddNmrRate={handleAddNmrRate}
              />
            )}

            {activeTab === 'rab' && (
              <RabBillingView
                session={session}
                attendanceState={attendanceState}
                reports={reports}
                bills={rabBills}
                onSaveBill={(bill) => {
                  setRabBills((prev) => {
                    const idx = prev.findIndex((b) => b.id === bill.id);
                    if (idx === -1) return [bill, ...prev];
                    const next = [...prev];
                    next[idx] = bill;
                    return next;
                  });
                  void dbSaveRabBill(bill).catch((err) =>
                    setDbError(err instanceof Error ? err.message : 'Failed to save Subcontractor Bill')
                  );
                  mirrorToFirestore(
                    `rab_${bill.id}`,
                    'rabBill',
                    bill.billDate || todayIso,
                    bill.building || '',
                    bill
                  );
                }}
                onDeleteBill={(id) => {
                  setRabBills((prev) => prev.filter((b) => b.id !== id));
                  void dbDeleteRabBill(id).catch((err) =>
                    setDbError(err instanceof Error ? err.message : 'Failed to delete Subcontractor Bill')
                  );
                  if (firebaseUid) {
                    void deleteAttendanceRecordFromFirestore(`rab_${id}`).catch((err) =>
                      console.error('Firestore Subcontractor Bill delete failed:', err)
                    );
                  }
                }}
                onGridSaved={(region: MarkedGridRegion) => {
                  void enqueueAndSync(
                    createGridQueueItem(region, session.displayName)
                  );
                }}
              />
            )}

            {activeTab === 'masters' && (
              <MastersView
                session={session}
                state={attendanceState}
                initialSubTab={mastersSubTab}
                onAddLabour={handleAddLabour}
                onToggleLabourStatus={handleToggleLabourStatus}
                onAddContractor={handleAddContractor}
                onAddDesignation={handleAddDesignation}
                onUpdateEngineerDelegation={handleUpdateEngineerDelegation}
                onUpdateGeofence={handleUpdateGeofence}
                onAddEmployee={handleAddEmployee}
              />
            )}

            {activeTab === 'users' && (session.isSuperAdmin || session.role === 'HR') && (
              <UserManagementView
                session={session}
                rolePermissions={rolePermissions}
                onUpdatePermissions={setRolePermissions}
                contractors={attendanceState.contractors}
                employees={attendanceState.employees}
                isFirebaseConnected={isFirebaseConnected}
                usersSyncVersion={usersSyncVersion}
                cloudError={usersCloudError}
                onConnectCloudBackup={handleConnectGoogleCloud}
                onUserSavedToDb={syncSingleUserToCloud}
                onUserDeletedFromDb={deleteSingleUserFromCloud}
                onAudit={(action, targetId, reason) =>
                  appendAudit(action, 'Auth', targetId, reason)
                }
                onContractorCreated={(contractor) => {
                  setAttendanceState((prev) => ({
                    ...prev,
                    contractors: prev.contractors.some((c) => c.id === contractor.id)
                      ? prev.contractors.map((c) => (c.id === contractor.id ? contractor : c))
                      : [...prev.contractors, contractor],
                  }));
                }}
              />
            )}

          {activeTab === 'dashboard' && (
            <DashboardView
              availableDates={availableDates}
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
              summary={summary}
              buildings={buildings}
              subcontractors={subcontractors}
              tradeSummaries={tradeSummaries}
              photos={photos}
              snags={snags}
              onNavigate={setActiveTab}
              onSelectBuildingFilter={(b) => setBuildingFilterForFeed(b)}
            />
          )}

          {activeTab === 'scanner' && (
            <OcrScannerView
              defaultDate={selectedDate}
              ownerId={ownerId}
              isFirebaseConnected={isFirebaseConnected}
              reports={reports}
              photos={photos}
              onSaveReports={handleSaveReports}
              onDone={() => setActiveTab('dashboard')}
            />
          )}

          {activeTab === 'drawings' && (
            <GridFloorPhotosView
              photos={photos}
              reports={reports}
              ownerId={ownerId}
              defaultDate={selectedDate}
              isFirebaseConnected={isFirebaseConnected}
              canUploadServerCopy={
                session.role !== 'Employee' &&
                session.role !== 'Planning' &&
                session.role !== 'Management' &&
                session.role !== 'QS' &&
                session.role !== 'Billing Engineer'
              }
              defaultContractorId={session.contractorId || 'site_grid_photo'}
              defaultContractorName={
                session.role === 'Subcontractor' ? session.displayName : ''
              }
              onSavePhoto={handleSavePhoto}
              onDeletePhoto={handleDeletePhoto}
            />
          )}

          {activeTab === 'photos' && (
            <PhotoProgressView
              photos={photos}
              reports={reports}
              ownerId={ownerId}
              isFirebaseConnected={isFirebaseConnected}
              onSavePhoto={handleSavePhoto}
              onDeletePhoto={handleDeletePhoto}
              onJumpToBuildingReports={(b) => {
                setBuildingFilterForFeed(b);
                setActiveTab('reports');
              }}
            />
          )}

          {activeTab === 'snags' && (
            <SnagHandoverView
              snags={snags}
              ownerId={ownerId}
              isFirebaseConnected={isFirebaseConnected}
              onSaveSnag={handleSaveSnag}
              onDeleteSnag={handleDeleteSnag}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsFeedView
              reports={reports}
              photos={photos}
              ownerId={ownerId}
              initialBuildingFilter={buildingFilterForFeed}
              onClearBuildingFilter={() => setBuildingFilterForFeed('ALL')}
              onSaveReport={(entry) => handleSaveReports([entry])}
              onDeleteReport={handleDeleteReport}
            />
          )}

            {activeTab === 'excel' && (
              <ExcelLedgerView
                reports={reports}
                summary={summary}
                buildings={buildings}
                subcontractors={subcontractors}
                tradeSummaries={tradeSummaries}
                selectedDate={selectedDate}
                ownerId={ownerId}
                onUpdateReport={handleUpdateReport}
                onImportReports={handleSaveReports}
              />
            )}
          </div>
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile Quick Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 px-2 py-1.5 flex items-center justify-around shadow-[0_-2px_10px_rgba(15,23,42,0.06)]"
      >
        {mobileQuickTabs.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 px-3 py-1.5 rounded-lg min-w-[60px] transition-colors ${
                active ? 'text-[#c81e1e]' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-semibold">{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 px-3 py-1.5 rounded-lg min-w-[60px] text-slate-500"
        >
          <Menu className="w-5 h-5" />
          <span className="text-[10px] font-semibold">More</span>
        </button>
      </nav>

      {/* Slide-over Offline Sync Queue Drawer */}
      <OfflineQueueDrawer
        open={queueDrawerOpen}
        onClose={() => setQueueDrawerOpen(false)}
        isOnline={isOnline}
        isSyncing={isSyncingQueue}
        items={offlineQueue}
        lastSyncMessage={lastSyncMessage}
        onSyncNow={() => void flushOfflineQueue()}
        onRemoveItem={(id) => void handleRemoveQueueItem(id)}
        onRetryConflict={(id) => void handleRetryConflict(id)}
        onOpenRelated={handleOpenConflictRecord}
        onClearSynced={() => void handleClearSyncedQueue()}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <EkkOperationsPortal />
    </ErrorBoundary>
  );
}
