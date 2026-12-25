import { useMemo, useState } from 'react';
import {
  Bell,
  Download,
  FileSpreadsheet,
  History,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import type {
  AttendanceWorkspaceState,
  LabourCategory,
  NmrRateEntry,
  UserSessionProfile,
} from '../types/attendance';
import {
  computeAttendanceNotifications,
  computeNmrRows,
  exportLabourDlrExcel,
  getRolePermissions,
  round2,
} from '../utils/attendance';

interface HrNmrViewProps {
  session: UserSessionProfile;
  state: AttendanceWorkspaceState;
  selectedDate: string;
  onSelectDate: (d: string) => void;
  onHrDecisionDlr: (subId: string, status: 'HR Approved' | 'Returned' | 'Rejected', reason: string) => void;
  onAddNmrRate: (rate: NmrRateEntry, reason: string) => void;
}

type HrSubTab = 'dashboard' | 'approvals' | 'nmr' | 'alerts' | 'audit';

export function HrNmrView({
  session,
  state,
  selectedDate,
  onSelectDate,
  onHrDecisionDlr,
  onAddNmrRate,
}: HrNmrViewProps) {
  const perms = getRolePermissions(session.role);
  const [subTab, setSubTab] = useState<HrSubTab>(
    session.role === 'QS' || session.role === 'Billing Engineer' ? 'nmr' : 'dashboard'
  );

  // HR decision modal state (mandatory reason!)
  const [decisionTarget, setDecisionTarget] = useState<{
    id: string;
    label: string;
    action: 'HR Approved' | 'Returned' | 'Rejected';
  } | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [decisionError, setDecisionError] = useState('');

  // Add NMR Rate state
  const [showAddRate, setShowAddRate] = useState(false);
  const [rtContractor, setRtContractor] = useState(state.contractors[0]?.id ?? '');
  const [rtDesig, setRtDesig] = useState('Carpenter');
  const [rtCat, setRtCat] = useState<LabourCategory>('Skilled');
  const [rtAmount, setRtAmount] = useState('110');
  const [rtEffective, setRtEffective] = useState(selectedDate);
  const [rtReason, setRtReason] = useState('');

  const contractorMap = useMemo(
    () => new Map(state.contractors.map((c) => [c.id, c])),
    [state.contractors]
  );

  const nmrRows = useMemo(() => {
    const all = computeNmrRows(state, selectedDate).filter((r) => r.billingType === 'NMR');
    if (session.role === 'Subcontractor' && session.contractorId) {
      return all.filter((r) => r.contractorId === session.contractorId);
    }
    return all;
  }, [state, selectedDate, session]);

  const alerts = useMemo(
    () => computeAttendanceNotifications(state, selectedDate),
    [state, selectedDate]
  );

  const visibleRates = useMemo(() => {
    const filtered =
      session.role === 'Subcontractor' && session.contractorId
        ? state.nmrRates.filter((r) => r.contractorId === session.contractorId)
        : state.nmrRates;
    return [...filtered].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  }, [state.nmrRates, session]);

  const daySubs = state.dlrSubmissions.filter((s) => s.attendanceDate === selectedDate);
  const morningCount = daySubs.filter((s) => s.session === 'Morning').reduce((s, x) => s + x.labourIds.length, 0);
  const eveningCount = daySubs.filter((s) => s.session === 'Evening').reduce((s, x) => s + x.labourIds.length, 0);
  const pendingHrSubs = daySubs.filter((s) => s.status === 'Verified' || s.status === 'Submitted');
  const totalNmrAmount = round2(nmrRows.reduce((s, r) => s + r.amount, 0));
  const totalApprovedHours = round2(nmrRows.reduce((s, r) => s + r.approvedHours, 0));

  const skilledCount = nmrRows.filter((r) => r.category === 'Skilled').length;
  const semiCount = nmrRows.filter((r) => r.category === 'Semi-skilled').length;
  const unskilledCount = nmrRows.filter((r) => r.category === 'Unskilled').length;

  const confirmDecision = () => {
    if (!decisionTarget) return;
    if (!decisionReason.trim()) {
      setDecisionError('A mandatory reason is required for all HR approvals, rejections, and corrections.');
      return;
    }
    onHrDecisionDlr(decisionTarget.id, decisionTarget.action, decisionReason.trim());
    setDecisionTarget(null);
    setDecisionReason('');
    setDecisionError('');
  };

  const handleSaveRate = () => {
    const num = Number(rtAmount);
    if (!rtContractor || !Number.isFinite(num) || num <= 0) return;
    onAddNmrRate(
      {
        id: `rt_${Date.now()}`,
        contractorId: rtContractor,
        designation: rtDesig,
        category: rtCat,
        hourlyRate: round2(num),
        effectiveFrom: rtEffective,
        createdBy: session.displayName,
        active: true,
      },
      rtReason.trim() || `Effective-dated rate added for ${rtDesig} from ${rtEffective}`
    );
    setRtReason('');
    setShowAddRate(false);
  };

  const tabs: Array<{ id: HrSubTab; label: string; show: boolean }> = [
    { id: 'dashboard', label: 'HR & Workforce Summary', show: true },
    {
      id: 'approvals',
      label: `HR Approvals (${pendingHrSubs.length})`,
      show: perms.canApproveHr,
    },
    { id: 'nmr', label: 'NMR & Rate Master', show: perms.canViewRates },
    { id: 'alerts', label: `Alerts (${alerts.filter((a) => !a.read).length})`, show: true },
    { id: 'audit', label: `Audit Trail (${state.auditLogs.length})`, show: perms.canViewAuditLogs },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">
            HR Approvals, NMR &amp; Audit Controls
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Effective-dated contractor rates, exception queue, audit trail &amp; 10-sheet EKK Foxconn SRS Excel reporting.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => onSelectDate(e.target.value)}
            className="px-3 py-2 text-xs font-mono-tabular bg-white border border-slate-300 rounded-lg"
          />
          {perms.canExportReports && (
            <button
              type="button"
              onClick={() =>
                exportLabourDlrExcel(state, selectedDate, {
                  includeRates: perms.canViewRates,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0b1220] hover:bg-slate-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export Labours DLR (.xlsx)
            </button>
          )}
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-[#0b1220] text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
      </div>

      {/* DASHBOARD TAB */}
      {subTab === 'dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200/90 rounded-xl p-4">
              <div className="text-xs text-slate-500 font-medium">Registered Labourers</div>
              <div className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">
                {state.labourers.filter((l) => l.active).length}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {state.contractors.filter((c) => c.active).length} active contractors
              </div>
            </div>
            <div className="bg-white border border-slate-200/90 rounded-xl p-4">
              <div className="text-xs text-slate-500 font-medium">Morning / Evening DLR</div>
              <div className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">
                {morningCount} / {eveningCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {pendingHrSubs.length} pending HR approval
              </div>
            </div>
            <div className="bg-white border border-slate-200/90 rounded-xl p-4">
              <div className="text-xs text-slate-500 font-medium">Skill Mix (Unique)</div>
              <div className="text-lg font-bold font-mono-tabular text-slate-900 mt-1.5">
                {skilledCount} · {semiCount} · {unskilledCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Skilled · Semi · Unskilled</div>
            </div>
            <div className="bg-white border border-slate-200/90 rounded-xl p-4">
              <div className="text-xs text-slate-500 font-medium">
                {perms.canViewRates ? 'Estimated Daily NMR' : 'Approved Man-Hours'}
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-emerald-700 mt-1">
                {perms.canViewRates ? `₹${totalNmrAmount.toLocaleString()}` : `${totalApprovedHours}h`}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {totalApprovedHours} approved hours
              </div>
            </div>
          </div>

          {/* 10-Sheet Export Overview */}
          <div className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-blue-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  SRS 10-Sheet Excel Workbook Structure
                </h3>
              </div>
              {perms.canExportReports && (
                <button
                  type="button"
                  onClick={() =>
                    exportLabourDlrExcel(state, selectedDate, {
                      includeRates: perms.canViewRates,
                    })
                  }
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  Download Labours DLR (.xlsx) →
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 text-[11px] text-slate-600">
              {[
                '01 · Daily Labour Attendance',
                '02 · Contractor Summary',
                '03 · Building Summary',
                '04 · Designation Summary',
                '05 · Category Summary',
                '06 · Time Details',
                '07 · Early Exit & Absence',
                '08 · Engineer Verification',
                '09 · HR Approval',
                '10 · NMR Calculation',
              ].map((sheet) => (
                <div key={sheet} className="px-2.5 py-2 bg-slate-50 border border-slate-200/80 rounded-lg font-medium">
                  {sheet}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* HR APPROVALS TAB */}
      {subTab === 'approvals' && perms.canApproveHr && (
        <div className="space-y-6">
          {/* DLR Submissions Queue */}
          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">
                Daily Labour Submissions ({daySubs.length})
              </h3>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {daySubs.map((sub) => (
                <div key={sub.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900">
                      <span className="font-mono-tabular">{sub.building}</span> · {sub.session} ·{' '}
                      {contractorMap.get(sub.contractorId)?.name}
                      {sub.isLate && <span className="text-amber-700 ml-2">Late</span>}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {sub.labourIds.length} workers · Status: <strong>{sub.status}</strong>
                      {sub.verifiedBy ? ` · Verified by ${sub.verifiedBy}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {sub.status !== 'HR Approved' && (
                      <button
                        type="button"
                        onClick={() =>
                          setDecisionTarget({
                            id: sub.id,
                            label: `${sub.building} ${sub.session} (${contractorMap.get(sub.contractorId)?.name})`,
                            action: 'HR Approved',
                          })
                        }
                        className="px-3 py-1.5 bg-emerald-700 text-white font-semibold rounded-lg"
                      >
                        Finalise
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setDecisionTarget({
                          id: sub.id,
                          label: `${sub.building} ${sub.session}`,
                          action: 'Returned',
                        })
                      }
                      className="px-3 py-1.5 bg-white border border-amber-300 text-amber-800 font-semibold rounded-lg"
                    >
                      Return
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDecisionTarget({
                          id: sub.id,
                          label: `${sub.building} ${sub.session}`,
                          action: 'Rejected',
                        })
                      }
                      className="px-3 py-1.5 bg-white border border-red-300 text-red-700 font-semibold rounded-lg"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* NMR & RATE MASTER TAB */}
      {subTab === 'nmr' && perms.canViewRates && (
        <div className="space-y-6">
          {/* Rate Master */}
          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Contractor-Specific Hourly Rate Master (Effective-Dated)
                </h3>
                <p className="text-[11px] text-slate-500">
                  New rates take effect strictly from their effective date — historical attendance is never altered.
                </p>
              </div>
              {perms.canEditRates && (
                <button
                  type="button"
                  onClick={() => setShowAddRate((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#0b1220] text-white text-xs font-semibold rounded-lg whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Effective Rate
                </button>
              )}
            </div>

            {showAddRate && perms.canEditRates && (
              <div className="p-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                <select value={rtContractor} onChange={(e) => setRtContractor(e.target.value)} className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white">
                  {state.contractors.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <select value={rtDesig} onChange={(e) => setRtDesig(e.target.value)} className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white">
                  {state.designations.map((d) => (
                    <option key={d.id} value={d.name}>{d.name}</option>
                  ))}
                </select>
                <select value={rtCat} onChange={(e) => setRtCat(e.target.value as LabourCategory)} className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white">
                  <option value="Skilled">Skilled</option>
                  <option value="Semi-skilled">Semi-skilled</option>
                  <option value="Unskilled">Unskilled</option>
                </select>
                <input type="number" value={rtAmount} onChange={(e) => setRtAmount(e.target.value)} placeholder="₹/hr" className="px-2.5 py-2 border border-slate-300 rounded-lg font-mono-tabular" />
                <input type="date" value={rtEffective} onChange={(e) => setRtEffective(e.target.value)} className="px-2.5 py-2 border border-slate-300 rounded-lg font-mono-tabular" />
                <button type="button" onClick={handleSaveRate} className="px-3 py-2 bg-blue-700 text-white font-semibold rounded-lg">Save Rate</button>
              </div>
            )}

            <div className="overflow-x-auto max-h-64">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <tr>
                    <th className="py-2 px-4">Contractor</th>
                    <th className="py-2 px-3">Designation</th>
                    <th className="py-2 px-3">Category</th>
                    <th className="py-2 px-3">Hourly Rate</th>
                    <th className="py-2 px-3">Effective From</th>
                    <th className="py-2 px-4">Added By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleRates.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 px-4 font-medium text-slate-900">{contractorMap.get(r.contractorId)?.name ?? r.contractorId}</td>
                      <td className="py-2 px-3 text-slate-700">{r.designation}</td>
                      <td className="py-2 px-3 text-slate-500">{r.category}</td>
                      <td className="py-2 px-3 font-mono-tabular font-semibold text-slate-900">₹{r.hourlyRate}/hr</td>
                      <td className="py-2 px-3 font-mono-tabular text-slate-600">{r.effectiveFrom}</td>
                      <td className="py-2 px-4 text-slate-500">{r.createdBy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Calculated NMR Table */}
          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                NMR Calculation · {selectedDate} (Formula: Approved Hours × Effective Rate)
              </h3>
              <span className="font-mono-tabular text-sm font-bold text-emerald-700">
                Total: ₹{totalNmrAmount.toLocaleString()}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Labour</th>
                    <th className="py-2.5 px-3">Contractor</th>
                    <th className="py-2.5 px-3">Bldg</th>
                    <th className="py-2.5 px-3">Designation</th>
                    <th className="py-2.5 px-3">Hrs</th>
                    <th className="py-2.5 px-3">Rate</th>
                    <th className="py-2.5 px-3">NMR (₹)</th>
                    <th className="py-2.5 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {nmrRows.map((r) => (
                    <tr key={`${r.attendanceDate}_${r.labourId}`} className="hover:bg-slate-50/70">
                      <td className="py-2 px-4">
                        <div className="font-semibold text-slate-900">{r.labourName}</div>
                        <div className="text-[11px] font-mono-tabular text-slate-500">{r.labourCode}</div>
                      </td>
                      <td className="py-2 px-3 text-slate-700">{r.contractorName}</td>
                      <td className="py-2 px-3 font-mono-tabular font-semibold">{r.building}</td>
                      <td className="py-2 px-3 text-slate-600">{r.designation}</td>
                      <td className="py-2 px-3 font-mono-tabular">{r.approvedHours}</td>
                      <td className="py-2 px-3 font-mono-tabular">₹{r.hourlyRate}</td>
                      <td className="py-2 px-3 font-mono-tabular font-semibold text-slate-900">₹{r.amount}</td>
                      <td className="py-2 px-4 font-semibold text-slate-700">{r.hrStatus}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ALERTS CENTER TAB */}
      {subTab === 'alerts' && (
        <div className="bg-white border border-slate-200/90 rounded-xl divide-y divide-slate-100">
          {alerts.map((a) => (
            <div key={a.id} className="px-5 py-3.5 flex items-start gap-3 text-xs">
              <Bell
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  a.severity === 'critical'
                    ? 'text-red-600'
                    : a.severity === 'warning'
                    ? 'text-amber-600'
                    : 'text-blue-600'
                }`}
              />
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-slate-900">{a.title}</span>
                  <span className="text-[11px] text-slate-500">· {a.trigger} · {a.recipient}</span>
                </div>
                <p className="text-slate-600 mt-0.5">{a.detail}</p>
              </div>
              <span className="font-mono-tabular text-[11px] text-slate-400 shrink-0">
                {a.createdAt.slice(11, 16)}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* AUDIT TRAIL TAB */}
      {subTab === 'audit' && perms.canViewAuditLogs && (
        <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
            <History className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-bold text-slate-900">Immutable Audit Log</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 px-3">Actor &amp; Role</th>
                  <th className="py-2.5 px-3">Change</th>
                  <th className="py-2.5 px-4">Mandatory Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">
                      {log.timestamp.replace('T', ' ').slice(0, 16)}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900">{log.action}</td>
                    <td className="py-2.5 px-3 text-slate-700">
                      {log.actorName} <span className="text-slate-400">· {log.actorRole}</span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {log.beforeSummary ? `${log.beforeSummary} → ${log.afterSummary}` : log.afterSummary || log.entityId}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{log.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Mandatory-Reason HR Decision Modal */}
      {decisionTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Confirm HR Action: {decisionTarget.action}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{decisionTarget.label}</p>
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Mandatory Audit Reason
              </label>
              <textarea
                rows={3}
                value={decisionReason}
                onChange={(e) => {
                  setDecisionReason(e.target.value);
                  setDecisionError('');
                }}
                placeholder="Enter justification recorded permanently in the audit log..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              {decisionError && <p className="text-[11px] text-red-700">{decisionError}</p>}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setDecisionTarget(null);
                  setDecisionReason('');
                  setDecisionError('');
                }}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDecision}
                className="px-4 py-2 bg-[#0b1220] hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
              >
                Confirm &amp; Log
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
