import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  Clock,
  FileSpreadsheet,
  FileText,
  Plus,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { ALLOWED_BUILDINGS, normalizeBuildingCode } from '../constants/buildings';
import type { ProgressPhotoEntry, ReportEntry, ReportType } from '../types/reports';
import {
  calculateProductivityPct,
  computeReportStatus,
  getPreviousDate,
  normalizeContractorKey,
  roundToOne,
} from '../utils/analytics';
import { exportDprExcel } from '../utils/dprExcelExport';

interface ReportsFeedViewProps {
  reports: ReportEntry[];
  photos?: ProgressPhotoEntry[];
  ownerId: string;
  initialBuildingFilter: string;
  onClearBuildingFilter: () => void;
  onSaveReport: (entry: ReportEntry) => Promise<void>;
  onDeleteReport: (id: string) => Promise<void>;
}

export function ReportsFeedView({
  reports,
  photos = [],
  ownerId,
  initialBuildingFilter,
  onClearBuildingFilter,
  onSaveReport,
  onDeleteReport,
}: ReportsFeedViewProps) {
  const [typeFilter, setTypeFilter] = useState<'ALL' | ReportType>('ALL');
  const [buildingFilter, setBuildingFilter] = useState<string>(initialBuildingFilter || 'ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string>('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string>('');
  const [showManualModal, setShowManualModal] = useState<boolean>(false);
  const [formError, setFormError] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (initialBuildingFilter && initialBuildingFilter !== 'ALL') {
      setBuildingFilter(initialBuildingFilter);
    }
  }, [initialBuildingFilter]);

  // Manual entry form state (restricted to allowed buildings & extracted text only)
  const [reportType, setReportType] = useState<ReportType>('DPR');
  const [reportDate, setReportDate] = useState<string>('2026-12-18');
  const [inTime, setInTime] = useState<string>('08:00');
  const [outTime, setOutTime] = useState<string>('17:30');
  const [building, setBuilding] = useState<string>('A11');
  const [workPackage, setWorkPackage] = useState<string>('');
  const [subcontractor, setSubcontractor] = useState<string>('');
  const [trade, setTrade] = useState<string>('Concrete');
  const [plannedWorkers, setPlannedWorkers] = useState<number>(12);
  const [actualWorkers, setActualWorkers] = useState<number>(12);
  const [plannedOutput, setPlannedOutput] = useState<number>(100);
  const [actualOutput, setActualOutput] = useState<number>(95);
  const [yesterdayOutput, setYesterdayOutput] = useState<number>(0);
  const [unit, setUnit] = useState<string>('m3');
  const [delayDays, setDelayDays] = useState<number>(0);
  const [delayReason, setDelayReason] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  const activeBuildingFilter =
    initialBuildingFilter && initialBuildingFilter !== 'ALL'
      ? initialBuildingFilter
      : buildingFilter;

  const filteredReports = useMemo(() => {
    return [...reports]
      .sort((a, b) => (a.reportDate < b.reportDate ? 1 : a.reportDate > b.reportDate ? -1 : 0))
      .filter((r) => {
        if (typeFilter !== 'ALL' && r.reportType !== typeFilter) return false;
        if (activeBuildingFilter !== 'ALL' && r.building !== activeBuildingFilter) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const match =
            r.building.toLowerCase().includes(q) ||
            r.subcontractor.toLowerCase().includes(q) ||
            r.workPackage.toLowerCase().includes(q) ||
            r.notes.toLowerCase().includes(q) ||
            r.rawOcrText.toLowerCase().includes(q);
          if (!match) return false;
        }
        return true;
      });
  }, [reports, typeFilter, activeBuildingFilter, searchQuery]);

  const getMatchedDelta = (report: ReportEntry): { prevPct: number | null; delta: number | null } => {
    const prevDate = getPreviousDate(report.reportDate);
    const key = normalizeContractorKey(report.subcontractor);
    const prevMatches = reports.filter(
      (p) => p.reportDate === prevDate && normalizeContractorKey(p.subcontractor) === key
    );
    if (prevMatches.length === 0) return { prevPct: null, delta: null };
    const prevPct = roundToOne(
      prevMatches.reduce((sum, p) => sum + p.productivityPct, 0) / prevMatches.length
    );
    return { prevPct, delta: roundToOne(report.productivityPct - prevPct) };
  };

  const handleShare = async (report: ReportEntry) => {
    const { prevPct, delta } = getMatchedDelta(report);
    const compLine =
      prevPct !== null && delta !== null
        ? `(${report.productivityPct}% vs ${prevPct}% yesterday, ${delta >= 0 ? `+${delta}%` : `${delta}%`})`
        : `(${report.productivityPct}% — same-day log)`;
    const shareText = [
      `[${report.reportType}] ${report.reportDate} — ${report.building}`,
      report.inTime || report.outTime
        ? `Shift: In ${report.inTime || '—'} · Out ${report.outTime || '—'}`
        : '',
      `Work: ${report.workPackage} (${report.trade})`,
      `Contractor (PRW): ${report.subcontractor}`,
      `Labours: ${report.actualWorkers}/${report.plannedWorkers} crew`,
      `Output: ${report.actualOutput}/${report.plannedOutput} ${report.unit} ${compLine}`,
      `Status: ${report.status}${report.delayDays > 0 ? ` (${report.delayDays}d delay: ${report.delayReason})` : ''}`,
      report.notes ? `Notes: ${report.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      await navigator.clipboard.writeText(shareText);
    } catch {
      // Clipboard API fallback
    }
    setCopiedId(report.id);
    setTimeout(() => setCopiedId(''), 2500);
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validBuilding = normalizeBuildingCode(building);
    if (!validBuilding || !workPackage.trim() || !subcontractor.trim()) {
      setFormError(
        'Allowed Building/Corridor (A01, A02, A04, A11, A13, C01–C09), Work Package, and Subcontractor are required.'
      );
      return;
    }

    setFormError('');
    setIsSubmitting(true);
    try {
      const productivityPct = calculateProductivityPct(plannedOutput, actualOutput);
      const yesterdayProductivityPct =
        yesterdayOutput > 0
          ? calculateProductivityPct(plannedOutput, yesterdayOutput)
          : 0;
      const status = computeReportStatus(productivityPct, delayDays);
      const nowIso = new Date().toISOString();

      await onSaveReport({
        id: `man_${Date.now()}`,
        ownerId,
        reportType,
        reportDate,
        inTime: inTime.trim(),
        outTime: outTime.trim(),
        building: validBuilding,
        workPackage: workPackage.trim(),
        subcontractor: subcontractor.trim(),
        trade: trade.trim() || 'General',
        plannedWorkers,
        actualWorkers,
        plannedOutput,
        actualOutput,
        yesterdayOutput,
        unit: unit.trim() || 'units',
        productivityPct,
        yesterdayProductivityPct,
        delayDays,
        delayReason: delayReason.trim(),
        status,
        notes: notes.trim(),
        rawOcrText: `${reportType} ${reportDate} | ${validBuilding} | ${workPackage.trim()} | ${subcontractor.trim()} | ${actualWorkers}/${plannedWorkers} crew | ${actualOutput}/${plannedOutput} ${unit.trim() || 'units'}`,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      setShowManualModal(false);
      setWorkPackage('');
      setSubcontractor('');
      setDelayDays(0);
      setDelayReason('');
      setNotes('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save report.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="reports-feed-view">
      {/* Header & Toolbar */}
      <div className="pb-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
            Real-Time Extracted DPR &amp; DLR Logs
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Inspect extracted text records across A01, A02, A04, A11, A13 &amp; corridors C01–C09, and share daily summaries.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto shrink-0">
          <button
            type="button"
            onClick={() =>
              exportDprExcel(reports, photos, {
                building: activeBuildingFilter,
                includeDlrReports: typeFilter !== 'DPR',
              })
            }
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export DPR Excel
          </button>
          <button
            type="button"
            onClick={() => setShowManualModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Log Manual Report
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(['ALL', 'DPR', 'DLR'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  typeFilter === t
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t === 'ALL' ? 'All Reports' : t}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by building"
            value={activeBuildingFilter}
            onChange={(e) => {
              onClearBuildingFilter();
              setBuildingFilter(e.target.value);
            }}
            className="bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-800 font-mono-tabular focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="ALL">All Allowed Buildings &amp; Corridors</option>
            {ALLOWED_BUILDINGS.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            aria-label="Search reports"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search building, subcontractor, text..."
            className="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
      </div>

      {/* Report Cards */}
      {filteredReports.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <Building2 className="w-7 h-7 text-slate-400 mx-auto" />
          <h3 className="text-sm font-semibold text-slate-900">No matching DPR or DLR reports</h3>
          <p className="text-xs text-slate-500">
            Adjust your building/corridor filters or log a new report.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredReports.map((report) => {
            const { delta } = getMatchedDelta(report);
            const statusColor =
              report.status === 'Delayed'
                ? 'text-red-700'
                : report.status === 'Struggling'
                ? 'text-amber-700'
                : report.status === 'At Risk'
                ? 'text-amber-700'
                : 'text-emerald-700';

            return (
              <article
                key={report.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col justify-between"
              >
                <div className="p-5 space-y-3 flex-1">
                  {/* Unboxed clean metadata line */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-slate-800">{report.reportType}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{report.reportDate}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold font-mono-tabular text-blue-800">{report.building}</span>
                      <span aria-hidden="true">·</span>
                      <span>{report.trade}</span>
                    </div>
                    <span className={`font-semibold ${statusColor}`}>{report.status}</span>
                  </div>

                  <div>
                    <h3 className="text-base font-semibold text-slate-900">{report.workPackage}</h3>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600 mt-0.5">
                      <span>PRW: {report.subcontractor}</span>
                      {(report.inTime || report.outTime) && (
                        <span className="inline-flex items-center gap-1 font-mono-tabular text-slate-700">
                          <Clock className="w-3 h-3 text-slate-400" />
                          In {report.inTime || '—'} · Out {report.outTime || '—'}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-3 py-2.5 border-y border-slate-100 text-xs">
                    <div>
                      <div className="text-slate-500">Labours</div>
                      <div className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                        {report.actualWorkers} / {report.plannedWorkers}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Output</div>
                      <div className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                        {report.actualOutput} / {report.plannedOutput} {report.unit}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">
                        {delta !== null ? 'vs Yesterday' : 'Productivity'}
                      </div>
                      <div
                        className={`font-mono-tabular font-semibold mt-0.5 ${
                          delta === null
                            ? 'text-slate-700'
                            : delta < 0
                            ? 'text-red-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {delta !== null
                          ? `${report.productivityPct}% (${delta >= 0 ? `+${delta}%` : `${delta}%`})`
                          : `${report.productivityPct}% (Same day)`}
                      </div>
                    </div>
                  </div>

                  {report.delayReason && (
                    <div className="flex items-start gap-2 text-xs text-red-800 bg-red-50/70 border border-red-100 rounded-lg p-2.5">
                      <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold">{report.delayDays}d Delay: </span>
                        {report.delayReason}
                      </div>
                    </div>
                  )}

                  {report.notes && (
                    <p className="text-xs text-slate-600 leading-relaxed">{report.notes}</p>
                  )}

                  {report.rawOcrText && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                        <FileText className="w-3.5 h-3.5" />
                        <span>Extracted Text</span>
                      </div>
                      <p className="text-xs font-mono-tabular text-slate-700 line-clamp-3 whitespace-pre-wrap">
                        {report.rawOcrText}
                      </p>
                    </div>
                  )}
                </div>

                <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleShare(report)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-800 transition-colors"
                  >
                    {copiedId === report.id ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Copied summary to share
                      </>
                    ) : (
                      <>
                        <Share2 className="w-3.5 h-3.5" />
                        Share Report
                      </>
                    )}
                  </button>

                  {confirmDeleteId === report.id ? (
                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={async () => {
                          await onDeleteReport(report.id);
                          setConfirmDeleteId('');
                        }}
                        className="font-semibold text-red-700 hover:underline"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId('')}
                        className="text-slate-500 hover:text-slate-800"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Delete report ${report.workPackage}`}
                      onClick={() => setConfirmDeleteId(report.id)}
                      className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-red-700 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Manual Report Modal */}
      {showManualModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Log Manual DPR or DLR Report"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">Log Manual DPR / DLR Entry</h3>
              <button
                type="button"
                aria-label="Close manual entry modal"
                onClick={() => setShowManualModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div role="alert" className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs">
                {formError}
              </div>
            )}

            <form onSubmit={handleManualSubmit} className="space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="man-type" className="block text-xs font-medium text-slate-700 mb-1">
                    Report Type
                  </label>
                  <select
                    id="man-type"
                    value={reportType}
                    onChange={(e) => setReportType(e.target.value as ReportType)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                  >
                    <option value="DPR">DPR (Progress)</option>
                    <option value="DLR">DLR (Labor)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="man-date" className="block text-xs font-medium text-slate-700 mb-1">
                    Date
                  </label>
                  <input
                    id="man-date"
                    type="date"
                    value={reportDate}
                    onChange={(e) => setReportDate(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="man-bldg" className="block text-xs font-medium text-slate-700 mb-1">
                    Building / Corridor *
                  </label>
                  <select
                    id="man-bldg"
                    value={building}
                    onChange={(e) => setBuilding(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular bg-white"
                  >
                    {ALLOWED_BUILDINGS.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="man-intime" className="block text-xs font-medium text-slate-700 mb-1">
                    In Time (Shift Start)
                  </label>
                  <input
                    id="man-intime"
                    type="time"
                    value={inTime}
                    onChange={(e) => setInTime(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="man-outtime" className="block text-xs font-medium text-slate-700 mb-1">
                    Out Time (Shift End)
                  </label>
                  <input
                    id="man-outtime"
                    type="time"
                    value={outTime}
                    onChange={(e) => setOutTime(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label htmlFor="man-work" className="block text-xs font-medium text-slate-700 mb-1">
                    Work Package *
                  </label>
                  <input
                    id="man-work"
                    type="text"
                    required
                    value={workPackage}
                    onChange={(e) => setWorkPackage(e.target.value)}
                    placeholder="e.g. Level 4 Slab Pour"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="man-trade" className="block text-xs font-medium text-slate-700 mb-1">
                    Trade
                  </label>
                  <input
                    id="man-trade"
                    type="text"
                    value={trade}
                    onChange={(e) => setTrade(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="man-sub" className="block text-xs font-medium text-slate-700 mb-1">
                  Subcontractor Team *
                </label>
                <input
                  id="man-sub"
                  type="text"
                  required
                  value={subcontractor}
                  onChange={(e) => setSubcontractor(e.target.value)}
                  placeholder="e.g. Apex Structural Concrete"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="man-pw" className="block text-xs font-medium text-slate-700 mb-1">
                    Planned Crew
                  </label>
                  <input
                    id="man-pw"
                    type="number"
                    min={0}
                    value={plannedWorkers}
                    onChange={(e) => setPlannedWorkers(Number(e.target.value) || 0)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="man-aw" className="block text-xs font-medium text-slate-700 mb-1">
                    Actual Crew
                  </label>
                  <input
                    id="man-aw"
                    type="number"
                    min={0}
                    value={actualWorkers}
                    onChange={(e) => setActualWorkers(Number(e.target.value) || 0)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="man-po" className="block text-xs font-medium text-slate-700 mb-1">
                    Planned Output
                  </label>
                  <input
                    id="man-po"
                    type="number"
                    min={0}
                    step="any"
                    value={plannedOutput}
                    onChange={(e) => setPlannedOutput(Number(e.target.value) || 0)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="man-ao" className="block text-xs font-medium text-slate-700 mb-1">
                    Actual Output
                  </label>
                  <input
                    id="man-ao"
                    type="number"
                    min={0}
                    step="any"
                    value={actualOutput}
                    onChange={(e) => setActualOutput(Number(e.target.value) || 0)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="man-yo" className="block text-xs font-medium text-slate-700 mb-1">
                    Yesterday Output
                  </label>
                  <input
                    id="man-yo"
                    type="number"
                    min={0}
                    step="any"
                    value={yesterdayOutput}
                    onChange={(e) => setYesterdayOutput(Number(e.target.value) || 0)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="man-unit" className="block text-xs font-medium text-slate-700 mb-1">
                    Unit
                  </label>
                  <input
                    id="man-unit"
                    type="text"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="man-delay" className="block text-xs font-medium text-slate-700 mb-1">
                    Delay (Days)
                  </label>
                  <input
                    id="man-delay"
                    type="number"
                    min={0}
                    value={delayDays}
                    onChange={(e) => setDelayDays(Number(e.target.value) || 0)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="man-reason" className="block text-xs font-medium text-slate-700 mb-1">
                  Delay Reason (if any)
                </label>
                <input
                  id="man-reason"
                  type="text"
                  value={delayReason}
                  onChange={(e) => setDelayReason(e.target.value)}
                  placeholder="Material shortage, crane downtime, absent crew..."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="man-notes" className="block text-xs font-medium text-slate-700 mb-1">
                  Field Notes
                </label>
                <textarea
                  id="man-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowManualModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-lg transition-colors"
                >
                  {isSubmitting ? 'Saving...' : 'Save Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
