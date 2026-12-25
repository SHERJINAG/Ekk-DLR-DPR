import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Download,
  FileCheck2,
  FilePlus2,
  Link2,
  Lock,
  PenTool,
  Plus,
  Printer,
  RefreshCw,
  Ruler,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ALLOWED_BUILDINGS, type AllowedBuilding } from '../constants/buildings';
import type { AttendanceWorkspaceState, UserSessionProfile } from '../types/attendance';
import {
  FLOOR_LEVELS,
  WORK_CATEGORIES,
  type BillingEngineerReview,
  type MarkedGridRegion,
  type RabBill,
  type RabBillStatus,
  type RabBillType,
  type RabLineItem,
  type RabMeasurementRow,
  type WorkCategory,
} from '../types/rab';
import type { ReportEntry } from '../types/reports';
import {
  exportEmployeeAttendanceExcel,
  getRolePermissions,
  round2,
} from '../utils/attendance';
import {
  exportNmrAndLabourWageExcel,
  exportRateSheetExcel,
} from '../utils/billingExport';
import {
  buildBillFromApprovedDlrs,
  findUnbilledApprovedDlrGroups,
  type ApprovedDlrBillingGroup,
} from '../utils/billingHelpers';
import {
  buildLinkedRabLineItems,
  computeMeasurementRowNetQty,
  computeRabFinancialSummary,
  computeSignatureDigest,
  detectNmrRateGridOverlap,
  exportRabWorkbook,
  formatInr,
  getLockedGridsForScope,
  getNextRabBillNumber,
  getRabBillOverlapConflicts,
  getWorkCategoryMeta,
  summarizeMeasurementSheet,
} from '../utils/rab';
import { RabGridMarker } from './RabGridMarker';

interface RabBillingViewProps {
  session: UserSessionProfile;
  attendanceState: AttendanceWorkspaceState;
  reports: ReportEntry[];
  bills: RabBill[];
  onSaveBill: (bill: RabBill) => void;
  onDeleteBill: (billId: string) => void;
  onGridSaved?: (region: MarkedGridRegion) => void;
}

function createDraftBill(params: {
  bills: RabBill[];
  attendanceState: AttendanceWorkspaceState;
  reports: ReportEntry[];
  session: UserSessionProfile;
  billType?: RabBillType;
  building?: AllowedBuilding;
  floorLevel?: string;
  workType?: WorkCategory;
  contractorId?: string;
  contractorName?: string;
}): RabBill {
  const today = new Date().toISOString().slice(0, 10);
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  const contractor =
    params.attendanceState.contractors.find((c) => c.id === params.contractorId) ??
    params.attendanceState.contractors[0];

  const billType: RabBillType = params.billType ?? 'RATE';
  const building: AllowedBuilding = params.building ?? 'A01';
  const floorLevel = params.floorLevel ?? 'Ground Floor';
  const workType: WorkCategory = params.workType ?? 'Plastering';
  const contractorId = contractor?.id ?? params.contractorId ?? '';
  const contractorName = params.contractorName ?? contractor?.name ?? '';

  const billId = `rab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const linked = contractorName
    ? buildLinkedRabLineItems({
        attendanceState: params.attendanceState,
        reports: params.reports,
        existingBills: params.bills,
        currentBillId: billId,
        contractorId,
        contractorName,
        building,
        workType,
        periodFrom: firstOfMonth,
        periodTo: today,
        billType,
      })
    : { items: [] };

  return {
    id: billId,
    billNumber: getNextRabBillNumber(params.bills),
    billType,
    contractorId,
    contractorName,
    building,
    floorLevel,
    workType,
    periodFrom: firstOfMonth,
    periodTo: today,
    billDate: today,
    status: 'Draft',
    retentionPct: 5,
    gstPct: 18,
    advanceRecovery: 0,
    otherDeductions: 0,
    drawingNotes: '',
    additionalInfo: '',
    lineItems: linked.items,
    markedGrids: [],
    measurementSheet: [],
    createdBy: params.session.displayName,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function RabBillingView({
  session,
  attendanceState: rawAttendanceState,
  reports: rawReports,
  bills: rawBills,
  onSaveBill,
  onDeleteBill,
  onGridSaved,
}: RabBillingViewProps) {
  const isSubcontractor = session.role === 'Subcontractor';
  const myContractorId = session.contractorId?.trim() || '';
  const rolePerms = getRolePermissions(session.role);
  const canExportEmployees = rolePerms.canViewEmployeePrivate;

  // Strict frontend defense-in-depth scoping for Subcontractor logins
  const attendanceState = useMemo<AttendanceWorkspaceState>(() => {
    if (!isSubcontractor) return rawAttendanceState;
    if (!myContractorId) {
      return {
        ...rawAttendanceState,
        contractors: [],
        labourers: [],
        dlrSubmissions: [],
        earlyExits: [],
        nmrRates: [],
        employees: [],
        employeeEvents: [],
      };
    }
    return {
      ...rawAttendanceState,
      contractors: rawAttendanceState.contractors.filter((c) => c.id === myContractorId),
      labourers: rawAttendanceState.labourers.filter((l) => l.contractorId === myContractorId),
      dlrSubmissions: rawAttendanceState.dlrSubmissions.filter(
        (d) => d.contractorId === myContractorId
      ),
      earlyExits: rawAttendanceState.earlyExits.filter((e) => e.contractorId === myContractorId),
      nmrRates: rawAttendanceState.nmrRates.filter((r) => r.contractorId === myContractorId),
      employees: [],
      employeeEvents: [],
    };
  }, [isSubcontractor, myContractorId, rawAttendanceState]);

  const bills = useMemo(() => {
    if (!isSubcontractor) return rawBills;
    if (!myContractorId) return [];
    return rawBills.filter((b) => b.contractorId === myContractorId);
  }, [isSubcontractor, myContractorId, rawBills]);

  const reports = useMemo(() => {
    if (!isSubcontractor) return rawReports;
    const myName = attendanceState.contractors[0]?.name.toLowerCase().trim() || '';
    if (!myName) return [];
    return rawReports.filter((r) => (r.subcontractor || '').toLowerCase().includes(myName));
  }, [isSubcontractor, attendanceState.contractors, rawReports]);

  const [activeBillId, setActiveBillId] = useState<string>(() => bills[0]?.id ?? '');
  const [syncNotice, setSyncNotice] = useState<string>('');
  const [showNewBillForm, setShowNewBillForm] = useState<boolean>(!isSubcontractor && bills.length === 0);
  const [showVoucherModal, setShowVoucherModal] = useState<boolean>(false);

  const unbilledApprovedGroups = useMemo(
    () => (isSubcontractor ? [] : findUnbilledApprovedDlrGroups(attendanceState, bills)),
    [isSubcontractor, attendanceState, bills]
  );

  // New Bill quick-creator inputs
  const [newBillType, setNewBillType] = useState<RabBillType>('RATE');
  const [newContractorId, setNewContractorId] = useState<string>(
    attendanceState.contractors[0]?.id ?? ''
  );
  const [newContractorName, setNewContractorName] = useState<string>('');
  const [newBuilding, setNewBuilding] = useState<AllowedBuilding>('A01');
  const [newFloorLevel, setNewFloorLevel] = useState<string>('Ground Floor');
  const [newWorkType, setNewWorkType] = useState<WorkCategory>('Plastering');

  // Measurement sheet inline row creator inputs
  const [msGridRef, setMsGridRef] = useState<string>('');
  const [msLocation, setMsLocation] = useState<string>('');
  const [msUnit, setMsUnit] = useState<string>('sqm');
  const [msNos, setMsNos] = useState<string>('1');
  const [msLength, setMsLength] = useState<string>('');
  const [msBreadth, setMsBreadth] = useState<string>('');
  const [msHeight, setMsHeight] = useState<string>('1');
  const [msDeductions, setMsDeductions] = useState<string>('0');
  const [msRemarks, setMsRemarks] = useState<string>('');

  // Engineer Digital Signature Pack & Billing Engineer Review inputs
  const [signPackRemarks, setSignPackRemarks] = useState<string>('');
  const [billingQtyCheck, setBillingQtyCheck] =
    useState<BillingEngineerReview['quantityCheck']>('Verified Correct');
  const [billingCheckRemarks, setBillingCheckRemarks] = useState<string>('');
  const [overlapAckBillId, setOverlapAckBillId] = useState<string>('');

  // Known subcontractor choices from Masters + DPR extracted reports
  const contractorOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const c of attendanceState.contractors) {
      map.set(c.name.toLowerCase().trim(), { id: c.id, name: c.name });
    }
    for (const r of reports) {
      const n = (r.subcontractor || '').trim();
      if (n && !map.has(n.toLowerCase())) {
        map.set(n.toLowerCase(), { id: '', name: n });
      }
    }
    return Array.from(map.values());
  }, [attendanceState.contractors, reports]);

  const contractorNameMap = useMemo(
    () => new Map(attendanceState.contractors.map((c) => [c.id, c.name])),
    [attendanceState.contractors]
  );

  const activeBill = useMemo(
    () => bills.find((b) => b.id === activeBillId) ?? bills[0] ?? null,
    [bills, activeBillId]
  );

  const activeFloorLevel = activeBill?.floorLevel || 'All / General';
  const activeBillType: RabBillType = activeBill?.billType ?? 'RATE';
  const activeMeasurementSheet = activeBill?.measurementSheet ?? [];
  const msSummary = useMemo(
    () => summarizeMeasurementSheet(activeMeasurementSheet),
    [activeMeasurementSheet]
  );

  const lockedPriorGrids = useMemo(() => {
    if (!activeBill) return [];
    return getLockedGridsForScope(
      bills,
      activeBill.id,
      activeBill.building,
      activeBill.workType,
      activeBill.floorLevel
    );
  }, [bills, activeBill]);

  const nmrRateOverlaps = useMemo(
    () => detectNmrRateGridOverlap(attendanceState.dlrSubmissions, bills, contractorNameMap),
    [attendanceState.dlrSubmissions, bills, contractorNameMap]
  );

  const activeBillOverlaps = useMemo(
    () => (activeBill ? getRabBillOverlapConflicts(nmrRateOverlaps, activeBill) : []),
    [nmrRateOverlaps, activeBill]
  );

  const otherBillOverlaps = useMemo(() => {
    if (!activeBill) return nmrRateOverlaps;
    const activeSet = new Set(activeBillOverlaps.map((c) => `${c.dlrId}|${c.conflictingBillId}|${c.gridCode}`));
    return nmrRateOverlaps.filter((c) => !activeSet.has(`${c.dlrId}|${c.conflictingBillId}|${c.gridCode}`));
  }, [nmrRateOverlaps, activeBill, activeBillOverlaps]);

  const overlapAckRequired = activeBillOverlaps.length > 0;
  const overlapAcknowledged = Boolean(activeBill && overlapAckBillId === activeBill.id);

  const summary = useMemo(
    () => (activeBill ? computeRabFinancialSummary(activeBill) : null),
    [activeBill]
  );

  // Live DLR / DPR link metrics for the active bill
  const linkPreview = useMemo(() => {
    if (!activeBill || !activeBill.contractorName.trim()) {
      return { approvedDlrHours: 0, pendingDlrHours: 0, matchedDprCount: 0, items: [] as RabLineItem[] };
    }
    return buildLinkedRabLineItems({
      attendanceState,
      reports,
      existingBills: bills,
      currentBillId: activeBill.id,
      contractorId: activeBill.contractorId,
      contractorName: activeBill.contractorName,
      building: activeBill.building,
      workType: activeBill.workType,
      periodFrom: activeBill.periodFrom,
      periodTo: activeBill.periodTo,
      billType: activeBill.billType ?? 'RATE',
    });
  }, [activeBill, attendanceState, reports, bills]);

  const isAdmin = session.isSuperAdmin || session.role === 'System Administrator';
  const canPackAndSign =
    isAdmin || ['Site Engineer', 'Foreman', 'Project Manager'].includes(session.role);
  const canVerifyBill =
    isAdmin || ['Billing Engineer', 'QS', 'Project Manager'].includes(session.role);
  const canEdit = canPackAndSign || canVerifyBill || session.role === 'HR';

  const updateActive = (patch: Partial<RabBill>) => {
    if (!activeBill) return;
    onSaveBill({
      ...activeBill,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleCreateBill = () => {
    const selectedMaster = attendanceState.contractors.find((c) => c.id === newContractorId);
    const resolvedName = (newContractorName.trim() || selectedMaster?.name || '').trim();
    if (!resolvedName) {
      setSyncNotice('Enter or select a subcontractor name to create a Subcontractor Bill.');
      return;
    }
    const created = createDraftBill({
      bills,
      attendanceState,
      reports,
      session,
      billType: newBillType,
      building: newBuilding,
      floorLevel: newFloorLevel,
      workType: newWorkType,
      contractorId: selectedMaster?.id ?? '',
      contractorName: resolvedName,
    });
    onSaveBill(created);
    setActiveBillId(created.id);
    setShowNewBillForm(false);
    setSyncNotice(
      `Created ${created.billNumber} (${newBillType} · ${newBuilding} · ${newFloorLevel} · ${newWorkType}) with ${created.lineItems.length} linked item(s).`
    );
  };

  const handleGenerateFromApprovedDlrs = (group: ApprovedDlrBillingGroup) => {
    const generated = buildBillFromApprovedDlrs({
      group,
      state: attendanceState,
      existingBills: bills,
      session,
    });
    onSaveBill(generated);
    setActiveBillId(generated.id);
    setShowNewBillForm(false);
    setSyncNotice(
      `Generated ${generated.billNumber} for ${group.contractorName} (${group.building}) from ${group.dlrCount} HR-approved DLR(s) · ${group.totalMandays} mandays.`
    );
  };

  const handleSyncDlrDpr = () => {
    if (!activeBill) return;
    const manualItems = activeBill.lineItems.filter((it) => it.sourceType === 'MANUAL');
    const synced = buildLinkedRabLineItems({
      attendanceState,
      reports,
      existingBills: bills,
      currentBillId: activeBill.id,
      contractorId: activeBill.contractorId,
      contractorName: activeBill.contractorName,
      building: activeBill.building,
      workType: activeBill.workType,
      periodFrom: activeBill.periodFrom,
      periodTo: activeBill.periodTo,
      billType: activeBill.billType ?? 'RATE',
    });
    // Preserve any BOQ rate QS/Billing Engineer already typed on matching DPR rows
    const oldRateByDesc = new Map<string, number>();
    for (const old of activeBill.lineItems) {
      if (old.sourceType === 'DPR_QTY' && old.rate > 0) {
        oldRateByDesc.set(old.description.toLowerCase().trim(), old.rate);
      }
    }
    const mergedAuto = synced.items.map((it) => {
      if (it.sourceType === 'DPR_QTY') {
        const preserved = oldRateByDesc.get(it.description.toLowerCase().trim());
        if (preserved) return { ...it, rate: preserved };
      }
      return it;
    });
    updateActive({ lineItems: [...mergedAuto, ...manualItems] });
    setSyncNotice(
      `Synced ${synced.approvedDlrHours} approved DLR hrs (${synced.pendingDlrHours} pending) and ${synced.matchedDprCount} DPR report(s).`
    );
  };

  const handleAddManualItem = () => {
    if (!activeBill) return;
    const meta = getWorkCategoryMeta(activeBill.workType);
    const newItem: RabLineItem = {
      id: `rab_man_${Date.now()}`,
      sourceType: 'MANUAL',
      workType: activeBill.workType,
      building: activeBill.building,
      description: `${activeBill.workType} (${activeFloorLevel}) — Measurement / BOQ Item`,
      unit: meta.defaultUnit,
      previousQty: 0,
      currentQty: 0,
      rate: 0,
      linkedGridIds: activeBill.markedGrids.map((g) => g.id),
      notes: '',
    };
    updateActive({ lineItems: [...activeBill.lineItems, newItem] });
  };

  const handleUpdateItem = (itemId: string, patch: Partial<RabLineItem>) => {
    if (!activeBill) return;
    updateActive({
      lineItems: activeBill.lineItems.map((it) =>
        it.id === itemId ? { ...it, ...patch } : it
      ),
    });
  };

  const handleRemoveItem = (itemId: string) => {
    if (!activeBill) return;
    updateActive({
      lineItems: activeBill.lineItems.filter((it) => it.id !== itemId),
    });
  };

  const handleAddGrid = (region: MarkedGridRegion) => {
    if (!activeBill) return;
    updateActive({ markedGrids: [...activeBill.markedGrids, region] });
    onGridSaved?.(region);
  };

  const handleRemoveGrid = (gridId: string) => {
    if (!activeBill) return;
    updateActive({
      markedGrids: activeBill.markedGrids.filter((g) => g.id !== gridId),
    });
  };

  const handleAddMeasurementRow = () => {
    if (!activeBill) return;
    const draft: Omit<RabMeasurementRow, 'id' | 'netQty'> = {
      floorLevel: activeFloorLevel,
      gridRef:
        msGridRef.trim().toUpperCase() ||
        activeBill.markedGrids[activeBill.markedGrids.length - 1]?.gridCode ||
        '—',
      locationDesc: msLocation.trim() || `${activeBill.workType} zone`,
      unit: msUnit || getWorkCategoryMeta(activeBill.workType).defaultUnit,
      nos: Number(msNos) || 1,
      length: Number(msLength) || 0,
      breadth: Number(msBreadth) || 0,
      height: Number(msHeight) || 1,
      deductions: Number(msDeductions) || 0,
      remarks: msRemarks.trim(),
    };
    const row: RabMeasurementRow = {
      id: `ms_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      ...draft,
      netQty: computeMeasurementRowNetQty(draft),
    };
    updateActive({ measurementSheet: [...activeMeasurementSheet, row] });
    setMsGridRef('');
    setMsLocation('');
    setMsLength('');
    setMsBreadth('');
    setMsDeductions('0');
    setMsRemarks('');
  };

  const handleDeleteMeasurementRow = (rowId: string) => {
    if (!activeBill) return;
    updateActive({
      measurementSheet: activeMeasurementSheet.filter((r) => r.id !== rowId),
    });
  };

  const handleSyncMeasurementToBoq = () => {
    if (!activeBill || activeMeasurementSheet.length === 0) return;
    const totalNet = msSummary.totalNetQty;
    const targetUnit =
      activeMeasurementSheet[0]?.unit || getWorkCategoryMeta(activeBill.workType).defaultUnit;
    const msDesc = `Measurement Sheet Total — ${activeBill.workType} (${activeFloorLevel})`;
    const existingIdx = activeBill.lineItems.findIndex((it) =>
      it.id.startsWith('rab_ms_sync_')
    );
    const syncedItem: RabLineItem = {
      id: existingIdx >= 0 ? activeBill.lineItems[existingIdx].id : `rab_ms_sync_${Date.now()}`,
      sourceType: 'MANUAL',
      workType: activeBill.workType,
      building: activeBill.building,
      description: msDesc,
      unit: targetUnit,
      previousQty: existingIdx >= 0 ? activeBill.lineItems[existingIdx].previousQty : 0,
      currentQty: totalNet,
      rate: existingIdx >= 0 ? activeBill.lineItems[existingIdx].rate : 0,
      linkedGridIds: activeBill.markedGrids.map((g) => g.id),
      notes: `Synced from ${activeMeasurementSheet.length} measurement row(s) · Grids: ${
        activeBill.markedGrids.map((g) => g.gridCode).join(', ') || 'See sheet'
      }`,
    };
    const nextItems =
      existingIdx >= 0
        ? activeBill.lineItems.map((it, idx) => (idx === existingIdx ? syncedItem : it))
        : [...activeBill.lineItems, syncedItem];
    updateActive({ lineItems: nextItems });
    setSyncNotice(`Synced ${totalNet} ${targetUnit} from Measurement Sheet into BOQ line items.`);
  };

  const handlePackAndSign = () => {
    if (!activeBill) return;
    const signatureHash = computeSignatureDigest(activeBill);
    const pack = {
      signedBy: session.displayName,
      signedByRole: session.role,
      signedAt: new Date().toISOString(),
      signatureHash,
      remarks: signPackRemarks.trim() || 'Drawings, measurement sheet & notes verified on site.',
      packedGridCount: activeBill.markedGrids.length,
      packedMeasurementQty: msSummary.totalNetQty,
    };
    updateActive({
      status: 'Engineer Signed',
      engineerSignature: pack,
    });
    setSyncNotice(
      `Bill ${activeBill.billNumber} digitally signed (${signatureHash}) and forwarded to Billing Engineer.`
    );
  };

  const handleBillingDecision = (nextStatus: 'Certified' | 'Revision Required') => {
    if (!activeBill) return;
    if (nextStatus === 'Certified' && overlapAckRequired && !overlapAcknowledged) {
      setSyncNotice(
        `Anti-Duplication check required: confirm you verified the ${activeBillOverlaps.length} overlapping NMR DLR record(s) before certifying ${activeBill.billNumber}.`
      );
      return;
    }
    const review: BillingEngineerReview = {
      reviewedBy: session.displayName,
      reviewedByRole: session.role,
      reviewedAt: new Date().toISOString(),
      quantityCheck:
        nextStatus === 'Revision Required' ? 'Returned for Revision' : billingQtyCheck,
      remarks:
        billingCheckRemarks.trim() ||
        (nextStatus === 'Certified'
          ? overlapAckRequired
            ? 'Quantities verified; overlapping NMR DLR hours cross-checked with no duplicate payment.'
            : 'Quantities and marked floor grids verified against site measurements.'
          : 'Returned by Billing Engineer for grid/measurement clarification.'),
    };
    updateActive({
      status: nextStatus,
      billingVerification: review,
    });
    setSyncNotice(
      nextStatus === 'Certified'
        ? `${activeBill.billNumber} certified & locked by Billing Engineer (${review.reviewedBy}).`
        : `${activeBill.billNumber} returned for revision.`
    );
  };

  return (
    <div className="space-y-6">
      {/* Corporate EKK Banner Header */}
      <div className="bg-[#0c1424] rounded-xl overflow-hidden text-white">
        <div className="h-1 bg-gradient-to-r from-[#c81e1e] via-[#f59e0b] to-[#c81e1e]" />
        <div className="p-5 sm:p-6 flex flex-col gap-4">
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-amber-400">
              EKK Infrastructure Ltd · Quantity Surveying &amp; Billing
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2.5">
              <Calculator className="w-5 h-5 text-[#f59e0b] shrink-0" />
              Subcontractors Bills &amp; Wage Logs
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 max-w-3xl">
              {isSubcontractor
                ? 'View your assigned NMR & Rate bills, attendance-linked wages, and marked grids. Download your Excel logs below.'
                : 'Directly linked to HR-approved DLR NMR hours and extracted DPR quantities. Mark work-wise floor grids below to prevent duplicate billing across subcontractor bills.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/10 print:hidden">
            {canEdit && (
              <button
                type="button"
                onClick={() => setShowNewBillForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#c81e1e] hover:bg-red-800 text-white text-xs font-bold rounded-lg transition-colors whitespace-nowrap"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                New Subcontractor Bill
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                exportNmrAndLabourWageExcel(bills, attendanceState, {
                  contractorId: isSubcontractor ? myContractorId || '__none__' : undefined,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export NMR &amp; Labour Wages
            </button>
            <button
              type="button"
              onClick={() =>
                exportRateSheetExcel(bills, {
                  contractorId: isSubcontractor ? myContractorId || '__none__' : undefined,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export Rate Sheets
            </button>
            {canExportEmployees && (
              <button
                type="button"
                onClick={() =>
                  exportEmployeeAttendanceExcel(
                    rawAttendanceState,
                    new Date().toISOString().slice(0, 10)
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold rounded-lg whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Export Employee Wages
              </button>
            )}
            {activeBill && (
              <>
                <button
                  type="button"
                  onClick={() => exportRabWorkbook(activeBill, lockedPriorGrids)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-white text-slate-900 hover:bg-slate-100 text-xs font-semibold rounded-lg whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Active Bill
                </button>
                <button
                  type="button"
                  onClick={() => setShowVoucherModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-800 border border-slate-700 hover:bg-slate-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print PDF Voucher
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Empty state for Subcontractor with no bills yet */}
      {isSubcontractor && bills.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
          <Calculator className="w-8 h-8 text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-slate-800">No Subcontractor Bills Generated Yet</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Only bills belonging to your linked contractor account are shown here. You can still download your NMR &amp; Labour Wages Excel log above.
          </p>
        </div>
      )}

      {/* One-Click Bill Generation from HR-Approved DLRs */}
      {!isSubcontractor && canEdit && unbilledApprovedGroups.length > 0 && (
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 space-y-3 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-950">
              <Sparkles className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Ready to Bill · Unbilled HR-Approved DLRs ({unbilledApprovedGroups.length} group(s))</span>
            </div>
            <span className="text-[11px] text-emerald-800">
              One click creates an itemized NMR Subcontractor Bill using active HR rates.
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {unbilledApprovedGroups.map((group) => (
              <div
                key={`${group.contractorId}::${group.building}`}
                className="bg-white border border-emerald-200 rounded-lg p-3 flex flex-col justify-between gap-2.5"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-900 truncate">{group.contractorName}</span>
                    <span className="font-mono-tabular font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded text-[10px]">
                      {group.building}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono-tabular">
                    {group.periodFrom} → {group.periodTo} · {group.dlrCount} DLR(s)
                  </div>
                  <div className="text-[11px] font-semibold text-slate-800 font-mono-tabular">
                    {group.totalMandays} mandays ({group.totalHours} hrs) · Est. {formatInr(group.estimatedAmount)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleGenerateFromApprovedDlrs(group)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg transition-colors"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  Generate NMR Bill
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* New Subcontractor Bill Creator Drawer */}
      {(showNewBillForm || (!activeBill && canEdit)) && canEdit && (
        <div className="bg-white border-2 border-[#0c1424]/15 rounded-xl p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Create Subcontractor Bill ({getNextRabBillNumber(bills)})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Pick Building &amp; Work Type. Any grids already marked in previous bills for that exact Building + Work Type will lock automatically.
              </p>
            </div>
            {activeBill && (
              <button
                type="button"
                onClick={() => setShowNewBillForm(false)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-900"
              >
                Cancel
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Bill Type</label>
              <select
                value={newBillType}
                onChange={(e) => setNewBillType(e.target.value as RabBillType)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#0c1424]"
              >
                <option value="RATE">RATE Bill (Grids + Measurements)</option>
                <option value="NMR">NMR Bill (Time-Basis Hours)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Subcontractor Name</label>
              <input
                list="ekk-rab-contractors"
                type="text"
                value={newContractorName}
                onChange={(e) => {
                  setNewContractorName(e.target.value);
                  const found = attendanceState.contractors.find(
                    (c) => c.name.toLowerCase() === e.target.value.toLowerCase().trim()
                  );
                  setNewContractorId(found?.id ?? '');
                }}
                placeholder={contractorOptions[0]?.name || 'e.g., Sri Lakshmi Civil Works'}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0c1424]"
              />
              <datalist id="ekk-rab-contractors">
                {contractorOptions.map((c) => (
                  <option key={`${c.id}-${c.name}`} value={c.name} />
                ))}
              </datalist>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Building / Corridor</label>
              <select
                value={newBuilding}
                onChange={(e) => setNewBuilding(e.target.value as AllowedBuilding)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#0c1424]"
              >
                {ALLOWED_BUILDINGS.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Floor Level</label>
              <select
                value={newFloorLevel}
                onChange={(e) => setNewFloorLevel(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0c1424]"
              >
                {FLOOR_LEVELS.map((fl) => (
                  <option key={fl} value={fl}>{fl}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Work Category (Grid Scope)</label>
              <select
                value={newWorkType}
                onChange={(e) => setNewWorkType(e.target.value as WorkCategory)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0c1424]"
              >
                {WORK_CATEGORIES.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.id} ({w.discipline})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end">
              <button
                type="button"
                onClick={handleCreateBill}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-[#0c1424] hover:bg-slate-800 text-white text-xs font-bold rounded-lg transition-colors"
              >
                <Plus className="w-4 h-4" />
                Create &amp; Link DLR/DPR
              </button>
            </div>
          </div>
        </div>
      )}

      {syncNotice && (
        <div className="text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {syncNotice}
          </span>
          <button
            type="button"
            onClick={() => setSyncNotice('')}
            className="text-emerald-700 font-bold hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Active Subcontractor Bill Workspace */}
      {activeBill && summary && (
        <>
          {/* Bill Selector & Work-Category Switcher */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 min-w-0">
                <select
                  aria-label="Select active Subcontractor Bill"
                  value={activeBill.id}
                  onChange={(e) => setActiveBillId(e.target.value)}
                  className="w-full sm:w-auto sm:max-w-[360px] min-w-0 px-3 py-2 bg-[#0c1424] text-white text-xs font-mono-tabular font-bold rounded-lg focus:outline-none truncate"
                >
                  {bills.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.billNumber} · {b.billType ?? 'RATE'} · {b.building} · {b.floorLevel || 'All'} ({b.contractorName})
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Bill status"
                  disabled={!canEdit}
                  value={activeBill.status}
                  onChange={(e) => updateActive({ status: e.target.value as RabBillStatus })}
                  className={`w-full sm:w-auto px-3 py-2 text-xs font-bold rounded-lg border ${
                    activeBill.status === 'Certified'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                      : activeBill.status === 'Engineer Signed'
                      ? 'bg-blue-50 border-blue-300 text-blue-800'
                      : activeBill.status === 'Revision Required'
                      ? 'bg-rose-50 border-rose-300 text-rose-800'
                      : activeBill.status === 'Submitted'
                      ? 'bg-amber-50 border-amber-300 text-amber-800'
                      : 'bg-slate-50 border-slate-300 text-slate-800'
                  }`}
                >
                  <option value="Draft">Draft</option>
                  <option value="Engineer Signed">Engineer Signed Pack</option>
                  <option value="Submitted">Submitted for Certification</option>
                  <option value="Revision Required">Revision Required</option>
                  <option value="Certified">Certified &amp; Locked</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
                <input
                  type="date"
                  value={activeBill.periodFrom}
                  onChange={(e) => updateActive({ periodFrom: e.target.value })}
                  className="flex-1 sm:flex-none min-w-0 px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono-tabular bg-white"
                />
                <span className="text-slate-400">to</span>
                <input
                  type="date"
                  value={activeBill.periodTo}
                  onChange={(e) => updateActive({ periodTo: e.target.value })}
                  className="flex-1 sm:flex-none min-w-0 px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono-tabular bg-white"
                />
                {canEdit && (
                  <button
                    type="button"
                    onClick={handleSyncDlrDpr}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Sync Approved DLR &amp; DPR
                  </button>
                )}
              </div>
            </div>

            {/* Editable Scope Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs pt-3 border-t border-slate-100">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-500 uppercase">Bill Type</label>
                <select
                  disabled={!canEdit}
                  value={activeBillType}
                  onChange={(e) => updateActive({ billType: e.target.value as RabBillType })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-bold bg-white"
                >
                  <option value="RATE">RATE Bill (Drawings + Qty)</option>
                  <option value="NMR">NMR Bill (Time-Basis)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-500 uppercase">Subcontractor</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={activeBill.contractorName}
                  onChange={(e) => updateActive({ contractorName: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-semibold text-slate-900 bg-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-500 uppercase">Building / Zone</label>
                <select
                  disabled={!canEdit}
                  value={activeBill.building}
                  onChange={(e) => updateActive({ building: e.target.value as AllowedBuilding })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono-tabular font-semibold bg-white"
                >
                  {ALLOWED_BUILDINGS.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-500 uppercase">Floor Level</label>
                <select
                  disabled={!canEdit}
                  value={activeFloorLevel}
                  onChange={(e) => updateActive({ floorLevel: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-semibold bg-white"
                >
                  {FLOOR_LEVELS.map((fl) => (
                    <option key={fl} value={fl}>{fl}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-500 uppercase">Work Category (Drawing Scope)</label>
                <select
                  disabled={!canEdit}
                  value={activeBill.workType}
                  onChange={(e) => updateActive({ workType: e.target.value as WorkCategory })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-semibold bg-white"
                >
                  {WORK_CATEGORIES.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.id} — {w.discipline}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Work-wise quick switch chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {WORK_CATEGORIES.map((w) => {
                const isActive = activeBill.workType === w.id;
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => updateActive({ workType: w.id })}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap border transition-colors ${
                      isActive
                        ? 'bg-[#0c1424] text-white border-[#0c1424]'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {w.id}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Linked DLR / DPR Live Telemetry Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500 font-medium inline-flex items-center gap-1">
                <Link2 className="w-3.5 h-3.5 text-emerald-600" />
                Approved DLR Hours
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">
                {linkPreview.approvedDlrHours}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {linkPreview.pendingDlrHours > 0
                  ? `${linkPreview.pendingDlrHours} hrs awaiting HR`
                  : 'NMR rate linked'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500 font-medium inline-flex items-center gap-1">
                <Link2 className="w-3.5 h-3.5 text-sky-600" />
                Matched DPR Entries
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">
                {linkPreview.matchedDprCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {activeBill.building} · {activeBill.workType}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500 font-medium inline-flex items-center gap-1">
                <Lock className="w-3.5 h-3.5 text-[#c81e1e]" />
                Grids Marked / Locked
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">
                {activeBill.markedGrids.length}
                <span className="text-sm font-semibold text-red-700 ml-1.5">
                  / {lockedPriorGrids.length} locked
                </span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Duplicate grid lock active
              </div>
            </div>

            <div className="bg-[#0c1424] border border-slate-800 rounded-xl p-4 text-white">
              <div className="text-xs text-amber-400 font-semibold">Net Payable ({activeBill.billNumber})</div>
              <div className="text-xl sm:text-2xl font-bold font-mono-tabular text-white mt-1 truncate">
                {formatInr(summary.netPayable)}
              </div>
              <div className="text-[11px] text-slate-300 mt-0.5">
                After {activeBill.retentionPct}% retention &amp; {activeBill.gstPct}% GST
              </div>
            </div>
          </div>

          {/* NMR vs RATE Cross-Billing Anti-Duplication Alert */}
          {nmrRateOverlaps.length > 0 && (
            <div
              role="alert"
              data-testid="rab-antidup-banner"
              className={`rounded-xl px-4 py-3 space-y-2 text-xs border ${
                activeBillOverlaps.length > 0
                  ? 'bg-amber-50 border-amber-400 text-amber-950'
                  : 'bg-amber-50/70 border-amber-300 text-amber-950'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    Anti-Duplication Alert: Daily NMR Labour Overlaps RATE Drawing Grids ({nmrRateOverlaps.length})
                  </span>
                </div>
                {activeBillOverlaps.length > 0 && (
                  <span className="px-2 py-0.5 rounded bg-red-100 border border-red-300 text-red-900 text-[10px] font-bold">
                    {activeBillOverlaps.length} affect {activeBill.billNumber}
                  </span>
                )}
              </div>
              {activeBillOverlaps.length > 0 && (
                <ul className="space-y-1 pl-6 list-disc text-[11px] text-amber-950">
                  {activeBillOverlaps.map((c, idx) => (
                    <li key={`act_${c.dlrId}_${c.conflictingBillNumber}_${idx}`}>
                      <span>{c.message}</span>
                      {c.sameContractor && (
                        <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-red-100 border border-red-300 text-red-900 text-[10px] font-bold">
                          Same Contractor
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {otherBillOverlaps.length > 0 && (
                <div className="pl-6 space-y-1">
                  {activeBillOverlaps.length > 0 && (
                    <div className="text-[10px] font-bold uppercase tracking-wide text-amber-800">
                      Other Bills Flagged ({otherBillOverlaps.length})
                    </div>
                  )}
                  <ul className="space-y-1 list-disc pl-4 text-[11px] text-amber-900">
                    {otherBillOverlaps.map((c, idx) => (
                      <li key={`oth_${c.dlrId}_${c.conflictingBillNumber}_${idx}`}>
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
            </div>
          )}

          {/* Interactive Work-Wise Floor Plan Grid Marker + Notes Textbox */}
          <RabGridMarker
            billId={activeBill.id}
            billNumber={activeBill.billNumber}
            building={activeBill.building}
            floorLevel={activeFloorLevel}
            workType={activeBill.workType}
            currentUserLabel={session.displayName}
            currentBillGrids={activeBill.markedGrids}
            lockedPriorGrids={lockedPriorGrids}
            drawingImageKey={activeBill.drawingImageKey}
            drawingFileName={activeBill.drawingFileName}
            drawingNotes={activeBill.drawingNotes}
            onChangeDrawingImage={(key, fileName) =>
              updateActive({ drawingImageKey: key, drawingFileName: fileName })
            }
            onAddGrid={handleAddGrid}
            onRemoveGrid={handleRemoveGrid}
            onChangeNotes={(notes) => updateActive({ drawingNotes: notes })}
          />

          {/* Measurement Sheet (Nos × L × B × H − Deductions) & Additional Information */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Ruler className="w-4 h-4 text-[#c81e1e]" />
                  Engineering Measurement Sheet ({activeBill.building} · {activeFloorLevel} · {activeBill.workType})
                </h3>
                <p className="text-[11px] text-slate-500">
                  Enter dimension-by-dimension field measurements (Nos × L × B × H − Deductions = Net Qty). Syncs straight to BOQ before packing digital signature.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="px-2.5 py-1 rounded bg-slate-900 text-white text-xs font-mono-tabular font-bold">
                  Net Qty: {msSummary.totalNetQty}
                </span>
                {canEdit && activeMeasurementSheet.length > 0 && (
                  <button
                    type="button"
                    onClick={handleSyncMeasurementToBoq}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Sync Net Qty to BOQ
                  </button>
                )}
              </div>
            </div>

            {canEdit && (
              <div className="p-4 border-b border-slate-200 bg-slate-50/40 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-10 gap-2 text-xs">
                <input
                  type="text"
                  aria-label="Measurement grid reference"
                  value={msGridRef}
                  onChange={(e) => setMsGridRef(e.target.value.toUpperCase())}
                  placeholder="Grid (e.g. 5-6/F-G)"
                  className="min-w-0 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-tabular"
                />
                <input
                  type="text"
                  aria-label="Location or member description"
                  value={msLocation}
                  onChange={(e) => setMsLocation(e.target.value)}
                  placeholder="Location / Wall / Beam"
                  className="min-w-0 sm:col-span-2 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                />
                <input
                  type="number"
                  step="any"
                  aria-label="Nos"
                  value={msNos}
                  onChange={(e) => setMsNos(e.target.value)}
                  placeholder="Nos"
                  className="min-w-0 px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-tabular text-right"
                />
                <input
                  type="number"
                  step="any"
                  aria-label="Length"
                  value={msLength}
                  onChange={(e) => setMsLength(e.target.value)}
                  placeholder="L (m)"
                  className="min-w-0 px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-tabular text-right"
                />
                <input
                  type="number"
                  step="any"
                  aria-label="Breadth"
                  value={msBreadth}
                  onChange={(e) => setMsBreadth(e.target.value)}
                  placeholder="B (m)"
                  className="min-w-0 px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-tabular text-right"
                />
                <input
                  type="number"
                  step="any"
                  aria-label="Height"
                  value={msHeight}
                  onChange={(e) => setMsHeight(e.target.value)}
                  placeholder="H (m)"
                  className="min-w-0 px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-tabular text-right"
                />
                <input
                  type="number"
                  step="any"
                  aria-label="Deductions"
                  value={msDeductions}
                  onChange={(e) => setMsDeductions(e.target.value)}
                  placeholder="Deduct"
                  className="min-w-0 px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-tabular text-right"
                />
                <div className="col-span-2 lg:col-span-2 flex gap-1.5 min-w-0">
                  <select
                    aria-label="Measurement Unit"
                    value={msUnit}
                    onChange={(e) => setMsUnit(e.target.value)}
                    className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-tabular shrink-0"
                  >
                    <option value="sqm">sqm</option>
                    <option value="cum">cum</option>
                    <option value="MT">MT</option>
                    <option value="nos">nos</option>
                    <option value="rmt">rmt</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleAddMeasurementRow}
                    className="flex-1 min-w-0 px-3 py-1.5 bg-[#0c1424] hover:bg-slate-800 text-white font-semibold rounded-lg whitespace-nowrap"
                  >
                    Add Row
                  </button>
                </div>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs min-w-[700px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2 px-3">Floor</th>
                    <th className="py-2 px-3">Grid</th>
                    <th className="py-2 px-3">Location / Member</th>
                    <th className="py-2 px-2 text-right">Nos</th>
                    <th className="py-2 px-2 text-right">L</th>
                    <th className="py-2 px-2 text-right">B</th>
                    <th className="py-2 px-2 text-right">H</th>
                    <th className="py-2 px-2 text-right">Deduct</th>
                    <th className="py-2 px-3 text-right">Net Qty</th>
                    <th className="py-2 px-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeMeasurementSheet.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/60">
                      <td className="py-2 px-3 text-slate-600">{row.floorLevel}</td>
                      <td className="py-2 px-3 font-mono-tabular font-semibold text-slate-900">{row.gridRef}</td>
                      <td className="py-2 px-3 font-medium text-slate-800">{row.locationDesc}</td>
                      <td className="py-2 px-2 text-right font-mono-tabular">{row.nos}</td>
                      <td className="py-2 px-2 text-right font-mono-tabular">{row.length}</td>
                      <td className="py-2 px-2 text-right font-mono-tabular">{row.breadth}</td>
                      <td className="py-2 px-2 text-right font-mono-tabular">{row.height}</td>
                      <td className="py-2 px-2 text-right font-mono-tabular text-red-700">{row.deductions}</td>
                      <td className="py-2 px-3 text-right font-mono-tabular font-bold text-slate-900">
                        {computeMeasurementRowNetQty(row)} {row.unit}
                      </td>
                      <td className="py-2 px-2 text-right">
                        {canEdit && (
                          <button
                            type="button"
                            aria-label={`Delete measurement row ${row.locationDesc}`}
                            onClick={() => handleDeleteMeasurementRow(row.id)}
                            className="p-1 text-slate-400 hover:text-red-700"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {activeMeasurementSheet.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-6 text-center text-slate-400">
                        No measurement rows added yet. Enter L × B × H above to compute Net Qty automatically.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="p-4 border-t border-slate-200 bg-white space-y-1.5">
              <label
                htmlFor={`rab-additional-info-${activeBill.id}`}
                className="block text-xs font-bold text-slate-800 uppercase tracking-wide"
              >
                Additional Information / Field Clarifications (Included in Digital Signature Pack)
              </label>
              <textarea
                id={`rab-additional-info-${activeBill.id}`}
                rows={2}
                disabled={!canEdit}
                value={activeBill.additionalInfo ?? ''}
                onChange={(e) => updateActive({ additionalInfo: e.target.value })}
                placeholder="Include slab thickness notes, concrete grade, NMR work clearance, or deductions for Billing Engineer check..."
                className="w-full px-3 py-2 text-xs bg-slate-50 focus:bg-white border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Two-Stage Sign-Off Pipeline: Engineer Digital Signature Pack -> Billing Engineer Verification */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Stage 1: Engineer Pack & Digital Signature */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <PenTool className="w-4 h-4 text-blue-700" />
                    Stage 1 · Site Engineer Digital Signature Pack
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Seals marked grids ({activeBill.markedGrids.length}), measurement sheet ({msSummary.totalNetQty} net qty), and additional info with a tamper-evident hash for Billing Engineer review.
                  </p>
                </div>
                {activeBill.engineerSignature && (
                  <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800 text-[11px] font-bold shrink-0">
                    Signed
                  </span>
                )}
              </div>

              {activeBill.engineerSignature && (
                <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-3 text-xs space-y-1">
                  <div className="font-mono-tabular font-bold text-blue-950">
                    Digest: {activeBill.engineerSignature.signatureHash}
                  </div>
                  <div className="text-blue-900">
                    Signed by <strong>{activeBill.engineerSignature.signedBy}</strong> ({activeBill.engineerSignature.signedByRole}) ·{' '}
                    {activeBill.engineerSignature.signedAt.replace('T', ' ').slice(0, 16)}
                  </div>
                  <div className="text-[11px] text-blue-800">
                    Packed {activeBill.engineerSignature.packedGridCount} grid(s) · Measurement Net Qty {activeBill.engineerSignature.packedMeasurementQty} · &ldquo;{activeBill.engineerSignature.remarks}&rdquo;
                  </div>
                </div>
              )}

              {canPackAndSign ? (
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={signPackRemarks}
                    onChange={(e) => setSignPackRemarks(e.target.value)}
                    placeholder="Engineer sign-off note (optional)..."
                    className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={handlePackAndSign}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#0c1424] hover:bg-slate-800 text-white text-xs font-bold rounded-lg whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                    Pack &amp; Digitally Sign Bill
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Only Site Engineer, Foreman, Project Manager, or Super Admin can seal &amp; digitally sign Stage 1.
                </p>
              )}
            </div>

            {/* Stage 2: Billing Engineer Quantity Audit & Certification */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <FileCheck2 className="w-4 h-4 text-emerald-700" />
                    Stage 2 · Billing Engineer Quantity Verification
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Billing Engineer opens the sealed pack, cross-checks drawings/NMR hours for accuracy, and either certifies or returns for revision.
                  </p>
                </div>
                {activeBill.billingVerification && (
                  <span
                    className={`px-2 py-0.5 rounded border text-[11px] font-bold shrink-0 ${
                      activeBill.status === 'Certified'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {activeBill.billingVerification.quantityCheck}
                  </span>
                )}
              </div>

              {activeBill.billingVerification && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1">
                  <div className="font-semibold text-slate-900">
                    {activeBill.billingVerification.quantityCheck} by {activeBill.billingVerification.reviewedBy} ({activeBill.billingVerification.reviewedByRole})
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {activeBill.billingVerification.reviewedAt.replace('T', ' ').slice(0, 16)} · {activeBill.billingVerification.remarks}
                  </div>
                </div>
              )}

              {canVerifyBill ? (
                <div className="space-y-2.5">
                  {overlapAckRequired && (
                    <div
                      role="alert"
                      data-testid="rab-stage2-antidup-gate"
                      className="bg-amber-50 border border-amber-400 rounded-lg p-3 space-y-2 text-[11px] text-amber-950"
                    >
                      <div className="flex items-center gap-1.5 font-bold text-amber-900">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        Cross-Check Required Before Certifying {activeBill.billNumber}
                      </div>
                      <p className="text-amber-900">
                        {activeBillOverlaps.length} daily NMR DLR record(s) overlap marked drawing grids on{' '}
                        <strong>{activeBill.building}</strong>. Confirm whether chipping, shuttering, or mason gangs are excluded from duplicate payment before certifying.
                      </p>
                      <label className="flex items-start gap-2 cursor-pointer font-semibold text-amber-950">
                        <input
                          type="checkbox"
                          checked={overlapAcknowledged}
                          onChange={(e) =>
                            setOverlapAckBillId(e.target.checked ? activeBill.id : '')
                          }
                          className="mt-0.5 rounded border-amber-500 text-amber-700 focus:ring-amber-500"
                        />
                        <span>
                          I have cross-checked the overlapping NMR DLR hours and confirmed no double billing.
                        </span>
                      </label>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <select
                      aria-label="Billing quantity check result"
                      value={billingQtyCheck}
                      onChange={(e) =>
                        setBillingQtyCheck(
                          e.target.value as BillingEngineerReview['quantityCheck']
                        )
                      }
                      className="px-3 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                    >
                      <option value="Verified Correct">Quantity Verified Correct</option>
                      <option value="Adjusted Qty">Adjusted Qty Verified</option>
                    </select>
                    <input
                      type="text"
                      value={billingCheckRemarks}
                      onChange={(e) => setBillingCheckRemarks(e.target.value)}
                      placeholder="Billing Engineer audit remarks..."
                      className="px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={overlapAckRequired && !overlapAcknowledged}
                      onClick={() => handleBillingDecision('Certified')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold rounded-lg"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Certify Bill
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBillingDecision('Revision Required')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-semibold rounded-lg"
                    >
                      Return for Revision
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Awaiting verification &amp; certification by Billing Engineer / QS / Project Manager.
                </p>
              )}
            </div>
          </div>

          {/* BOQ / DLR / DPR Line Items + Financial Summary Waterfall */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            {/* Line Items Table (2 cols on xl) */}
            <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    BOQ, Approved DLR &amp; DPR Quantities
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Adjust current quantities or enter contract unit rates (₹). Amounts update automatically.
                  </p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={handleAddManualItem}
                    className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Item
                  </button>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[680px]">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                      <th className="py-2.5 px-3">Source</th>
                      <th className="py-2.5 px-3">Description</th>
                      <th className="py-2.5 px-2">Unit</th>
                      <th className="py-2.5 px-2 text-right">Prev Qty</th>
                      <th className="py-2.5 px-2 text-right">Curr Qty</th>
                      <th className="py-2.5 px-2 text-right">Rate (₹)</th>
                      <th className="py-2.5 px-3 text-right">This Bill (₹)</th>
                      <th className="py-2.5 px-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {activeBill.lineItems.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-10 px-4 text-center text-slate-500">
                          No linked DLR/DPR items yet for {activeBill.contractorName} ({activeBill.building}). Click <strong>Sync Approved DLR &amp; DPR</strong> or <strong>Add Item</strong>.
                        </td>
                      </tr>
                    ) : (
                      activeBill.lineItems.map((item) => {
                        const currAmt = round2(Math.max(0, item.currentQty) * Math.max(0, item.rate));
                        return (
                          <tr key={item.id} className="hover:bg-slate-50/60 align-top">
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  item.sourceType === 'DLR_NMR'
                                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                    : item.sourceType === 'DPR_QTY'
                                    ? 'bg-sky-50 text-sky-800 border border-sky-200'
                                    : 'bg-slate-100 text-slate-700 border border-slate-200'
                                }`}
                              >
                                {item.sourceType === 'DLR_NMR'
                                  ? 'DLR NMR'
                                  : item.sourceType === 'DPR_QTY'
                                  ? 'DPR Qty'
                                  : 'Manual'}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 min-w-[180px]">
                              <input
                                type="text"
                                disabled={!canEdit}
                                value={item.description}
                                onChange={(e) =>
                                  handleUpdateItem(item.id, { description: e.target.value })
                                }
                                className="w-full font-medium text-slate-900 bg-transparent border-b border-transparent focus:border-slate-300 focus:outline-none"
                              />
                              {item.notes && (
                                <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                                  {item.notes}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2">
                              <input
                                type="text"
                                disabled={!canEdit}
                                value={item.unit}
                                onChange={(e) => handleUpdateItem(item.id, { unit: e.target.value })}
                                className="w-12 px-1 py-0.5 border border-slate-200 rounded text-[11px] font-mono-tabular bg-white"
                              />
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono-tabular text-slate-600">
                              {item.previousQty}
                            </td>
                            <td className="py-2.5 px-2 text-right">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                disabled={!canEdit}
                                value={item.currentQty}
                                onChange={(e) =>
                                  handleUpdateItem(item.id, {
                                    currentQty: Number(e.target.value) || 0,
                                  })
                                }
                                className="w-20 px-1.5 py-0.5 text-right border border-slate-300 rounded font-mono-tabular font-semibold bg-white"
                              />
                            </td>
                            <td className="py-2.5 px-2 text-right">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                disabled={!canEdit}
                                value={item.rate}
                                onChange={(e) =>
                                  handleUpdateItem(item.id, {
                                    rate: Number(e.target.value) || 0,
                                  })
                                }
                                className="w-20 px-1.5 py-0.5 text-right border border-slate-300 rounded font-mono-tabular font-semibold bg-white"
                              />
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular font-bold text-slate-900 whitespace-nowrap">
                              {formatInr(currAmt)}
                            </td>
                            <td className="py-2.5 px-2">
                              {canEdit && (
                                <button
                                  type="button"
                                  aria-label={`Remove ${item.description}`}
                                  onClick={() => handleRemoveItem(item.id)}
                                  className="text-slate-400 hover:text-red-700 p-1"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Financial Summary Waterfall Card */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit">
              <div className="pb-3 border-b border-slate-100">
                <h3 className="text-sm font-bold text-slate-900">
                  Bill Financial Summary ({activeBill.billNumber})
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Subcontractor deduction &amp; tax waterfall
                </p>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Previous Certified Work</span>
                  <span className="font-mono-tabular font-semibold">{formatInr(summary.previousAmount)}</span>
                </div>
                <div className="flex justify-between text-emerald-800">
                  <span>Approved DLR / NMR</span>
                  <span className="font-mono-tabular font-semibold">{formatInr(summary.currentDlrAmount)}</span>
                </div>
                <div className="flex justify-between text-sky-800">
                  <span>Linked DPR Quantities</span>
                  <span className="font-mono-tabular font-semibold">{formatInr(summary.currentDprAmount)}</span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>Manual / Extra Items</span>
                  <span className="font-mono-tabular font-semibold">{formatInr(summary.currentManualAmount)}</span>
                </div>

                <div className="pt-2 border-t border-slate-200 flex justify-between font-bold text-slate-900 text-sm">
                  <span>Current Gross Bill</span>
                  <span className="font-mono-tabular">{formatInr(summary.currentGrossAmount)}</span>
                </div>
                <div className="flex justify-between text-[11px] text-slate-500">
                  <span>Cumulative Work Done</span>
                  <span className="font-mono-tabular font-semibold">{formatInr(summary.cumulativeAmount)}</span>
                </div>

                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-slate-600 inline-flex items-center gap-1.5">
                      Retention
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.5"
                        disabled={!canEdit}
                        value={activeBill.retentionPct}
                        onChange={(e) =>
                          updateActive({ retentionPct: Number(e.target.value) || 0 })
                        }
                        className="w-14 px-1.5 py-0.5 text-right border border-slate-300 rounded font-mono-tabular text-[11px]"
                      />
                      %
                    </label>
                    <span className="font-mono-tabular text-red-700 font-semibold">
                      −{formatInr(summary.retentionAmount)}
                    </span>
                  </div>

                  <div className="flex justify-between text-slate-700 font-medium">
                    <span>Taxable Subtotal</span>
                    <span className="font-mono-tabular">{formatInr(summary.taxableAmount)}</span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label className="text-slate-600 inline-flex items-center gap-1.5">
                      GST
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.5"
                        disabled={!canEdit}
                        value={activeBill.gstPct}
                        onChange={(e) =>
                          updateActive({ gstPct: Number(e.target.value) || 0 })
                        }
                        className="w-14 px-1.5 py-0.5 text-right border border-slate-300 rounded font-mono-tabular text-[11px]"
                      />
                      %
                    </label>
                    <span className="font-mono-tabular text-slate-900 font-semibold">
                      +{formatInr(summary.gstAmount)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label className="text-slate-600">Advance Recovery (₹)</label>
                    <input
                      type="number"
                      min={0}
                      disabled={!canEdit}
                      value={activeBill.advanceRecovery}
                      onChange={(e) =>
                        updateActive({ advanceRecovery: Number(e.target.value) || 0 })
                      }
                      className="w-24 px-2 py-0.5 text-right border border-slate-300 rounded font-mono-tabular text-[11px]"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label className="text-slate-600">Other Deductions (₹)</label>
                    <input
                      type="number"
                      min={0}
                      disabled={!canEdit}
                      value={activeBill.otherDeductions}
                      onChange={(e) =>
                        updateActive({ otherDeductions: Number(e.target.value) || 0 })
                      }
                      className="w-24 px-2 py-0.5 text-right border border-slate-300 rounded font-mono-tabular text-[11px]"
                    />
                  </div>
                </div>

                <div className="pt-3 mt-2 border-t-2 border-[#0c1424] flex items-baseline justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#0c1424]">
                    Net Payable
                  </span>
                  <span className="font-display text-2xl font-bold font-mono-tabular text-[#c81e1e]">
                    {formatInr(summary.netPayable)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Subcontractor Bills Ledger */}
      {bills.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              Subcontractor Bills Register ({bills.length})
            </h3>
            <span className="text-[11px] text-slate-500">
              Click any bill to open its drawing grids &amp; summary
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[640px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Bill No.</th>
                  <th className="py-2.5 px-2">Type</th>
                  <th className="py-2.5 px-3">Subcontractor</th>
                  <th className="py-2.5 px-3">Building / Floor</th>
                  <th className="py-2.5 px-3">Work Type</th>
                  <th className="py-2.5 px-3">Grids</th>
                  <th className="py-2.5 px-3 text-right">Net Payable</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {bills.map((b) => {
                  const s = computeRabFinancialSummary(b);
                  const isCurr = activeBill?.id === b.id;
                  return (
                    <tr
                      key={b.id}
                      onClick={() => setActiveBillId(b.id)}
                      className={`cursor-pointer transition-colors ${
                        isCurr ? 'bg-red-50/40' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2.5 px-4 font-mono-tabular font-bold text-slate-900">
                        {b.billNumber}
                      </td>
                      <td className="py-2.5 px-2">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                            (b.billType ?? 'RATE') === 'NMR'
                              ? 'bg-purple-50 text-purple-800 border-purple-200'
                              : 'bg-sky-50 text-sky-800 border-sky-200'
                          }`}
                        >
                          {b.billType ?? 'RATE'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-800">{b.contractorName}</td>
                      <td className="py-2.5 px-3 font-semibold text-slate-700">
                        <span className="font-mono-tabular">{b.building}</span>
                        {b.floorLevel ? ` · ${b.floorLevel}` : ''}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">{b.workType}</td>
                      <td className="py-2.5 px-3 font-mono-tabular text-slate-600">
                        {b.markedGrids.map((g) => g.gridCode).join(', ') || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular font-bold text-slate-900">
                        {formatInr(s.netPayable)}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`font-bold ${
                            b.status === 'Certified'
                              ? 'text-emerald-700'
                              : b.status === 'Engineer Signed'
                              ? 'text-blue-700'
                              : b.status === 'Revision Required'
                              ? 'text-rose-700'
                              : b.status === 'Submitted'
                              ? 'text-amber-700'
                              : 'text-slate-600'
                          }`}
                        >
                          {b.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {canEdit && (
                          <button
                            type="button"
                            aria-label={`Delete ${b.billNumber}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteBill(b.id);
                            }}
                            className="p-1 text-slate-400 hover:text-red-700"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Printable PDF Subcontractor Bill Voucher Modal */}
      {showVoucherModal && activeBill && (() => {
        const fin = computeRabFinancialSummary(activeBill);
        return (
          <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-3 sm:p-6 overflow-y-auto print:static print:bg-white print:p-0">
            <div className="bg-white rounded-2xl max-w-4xl w-full shadow-2xl border border-slate-200 overflow-hidden print:shadow-none print:border-0 print:rounded-none">
              {/* Screen-only toolbar */}
              <div className="px-5 py-3 bg-[#0c1424] text-white flex items-center justify-between gap-3 print:hidden">
                <span className="text-xs font-bold">
                  Printable PDF Voucher · {activeBill.billNumber}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold rounded-lg"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print / Save PDF
                  </button>
                  <button
                    type="button"
                    aria-label="Close voucher preview"
                    onClick={() => setShowVoucherModal(false)}
                    className="p-1 text-slate-300 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Printable Voucher Sheet */}
              <div className="p-6 sm:p-8 space-y-6 text-slate-900">
                <div className="border-b-2 border-slate-900 pb-4 flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-widest text-[#c81e1e]">
                      Subcontractor Payment Voucher
                    </div>
                    <h2 className="text-xl font-bold text-slate-900 mt-0.5">
                      EKK Infrastructure · Site Operations
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Buildings A01–A13 &amp; Corridors C01–C09
                    </p>
                  </div>
                  <div className="text-left sm:text-right text-xs space-y-0.5 font-mono-tabular">
                    <div className="font-bold text-sm">{activeBill.billNumber}</div>
                    <div>Date: {activeBill.billDate}</div>
                    <div>Type: {activeBill.billType ?? 'RATE'} Bill</div>
                    <div>Status: {activeBill.status}</div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-slate-50 border border-slate-200 rounded-lg p-4">
                  <div className="space-y-1">
                    <div><span className="font-semibold text-slate-500">Subcontractor:</span> <strong className="text-slate-900">{activeBill.contractorName}</strong></div>
                    <div><span className="font-semibold text-slate-500">Building / Floor:</span> {activeBill.building} · {activeBill.floorLevel || 'All / General'}</div>
                    <div><span className="font-semibold text-slate-500">Work Category:</span> {activeBill.workType}</div>
                  </div>
                  <div className="space-y-1 sm:text-right">
                    <div><span className="font-semibold text-slate-500">Billing Period:</span> <span className="font-mono-tabular">{activeBill.periodFrom} → {activeBill.periodTo}</span></div>
                    <div><span className="font-semibold text-slate-500">Prepared By:</span> {activeBill.createdBy}</div>
                    <div><span className="font-semibold text-slate-500">Line Items:</span> {activeBill.lineItems.length}</div>
                  </div>
                </div>

                <div className="overflow-x-auto border border-slate-300 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-300 text-[11px] font-bold text-slate-700">
                        <th className="py-2 px-3 w-10">#</th>
                        <th className="py-2 px-3">Description / Trade / Work</th>
                        <th className="py-2 px-3">Source</th>
                        <th className="py-2 px-3 text-right">Qty</th>
                        <th className="py-2 px-3">Unit</th>
                        <th className="py-2 px-3 text-right">Rate</th>
                        <th className="py-2 px-3 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {activeBill.lineItems.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-4 px-3 text-center text-slate-500">
                            No line items attached to this bill.
                          </td>
                        </tr>
                      ) : (
                        activeBill.lineItems.map((item, idx) => (
                          <tr key={item.id}>
                            <td className="py-2 px-3 font-mono-tabular text-slate-500">{idx + 1}</td>
                            <td className="py-2 px-3 text-slate-800">{item.description}</td>
                            <td className="py-2 px-3 text-[10px] font-semibold text-slate-500">{item.sourceType}</td>
                            <td className="py-2 px-3 text-right font-mono-tabular">{item.currentQty}</td>
                            <td className="py-2 px-3 text-slate-600">{item.unit}</td>
                            <td className="py-2 px-3 text-right font-mono-tabular">{formatInr(item.rate)}</td>
                            <td className="py-2 px-3 text-right font-mono-tabular font-semibold">{formatInr(round2(item.currentQty * item.rate))}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end">
                  <div className="w-full max-w-xs space-y-1.5 text-xs border border-slate-300 rounded-lg p-4 bg-slate-50">
                    <div className="flex justify-between">
                      <span className="text-slate-600">Gross Work Value</span>
                      <span className="font-mono-tabular font-semibold">{formatInr(fin.currentGrossAmount)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Retention ({activeBill.retentionPct}%)</span>
                      <span className="font-mono-tabular text-rose-700">- {formatInr(fin.retentionAmount)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Advance Recovery</span>
                      <span className="font-mono-tabular text-rose-700">- {formatInr(activeBill.advanceRecovery || 0)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Other Deductions</span>
                      <span className="font-mono-tabular text-rose-700">- {formatInr(activeBill.otherDeductions || 0)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">GST ({activeBill.gstPct}%)</span>
                      <span className="font-mono-tabular">+ {formatInr(fin.gstAmount)}</span>
                    </div>
                    <div className="flex justify-between pt-2 border-t border-slate-300 text-sm font-bold text-slate-900">
                      <span>Net Payable</span>
                      <span className="font-mono-tabular">{formatInr(fin.netPayable)}</span>
                    </div>
                  </div>
                </div>

                {activeBill.additionalInfo && (
                  <p className="text-[11px] text-slate-600 italic border-l-2 border-slate-300 pl-3">
                    {activeBill.additionalInfo}
                  </p>
                )}

                {/* Formal 4-Role Approval Signature Blocks */}
                <div className="pt-8 grid grid-cols-2 sm:grid-cols-4 gap-6 text-[11px] text-center">
                  {[
                    { title: 'Subcontractor', sub: activeBill.contractorName || 'Authorized Signatory' },
                    { title: 'Site Engineer', sub: activeBill.engineerSignature?.signedBy || 'Verification Sign' },
                    { title: 'Billing Engineer / QS', sub: activeBill.billingVerification?.reviewedBy || 'Quantity & Rate Check' },
                    { title: 'Project Manager', sub: 'Final Approval' },
                  ].map((sig) => (
                    <div key={sig.title} className="space-y-1">
                      <div className="h-10 border-b border-slate-400" />
                      <div className="font-bold text-slate-900">{sig.title}</div>
                      <div className="text-[10px] text-slate-500 truncate">{sig.sub}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
