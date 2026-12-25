import { useMemo, useRef, useState } from 'react';
import { Check, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { ALLOWED_BUILDINGS } from '../constants/buildings';
import type {
  BuildingAnalytics,
  DashboardSummary,
  ReportEntry,
  SubcontractorAnalytics,
  TradeLaborSummary,
} from '../types/reports';
import {
  calculateProductivityPct,
  computeReportStatus,
  getPreviousDate,
  normalizeContractorKey,
  roundToOne,
} from '../utils/analytics';
import { exportReportsToExcel, parseExcelWorkbook } from '../utils/excel';

interface ExcelLedgerViewProps {
  reports: ReportEntry[];
  summary: DashboardSummary;
  buildings: BuildingAnalytics[];
  subcontractors: SubcontractorAnalytics[];
  tradeSummaries: TradeLaborSummary[];
  selectedDate: string;
  ownerId: string;
  onUpdateReport: (entry: ReportEntry) => Promise<void>;
  onImportReports: (entries: ReportEntry[]) => Promise<void>;
}

type SheetTab = 'DPR_DLR_Master' | 'Grano_&_Labours' | string;

export function ExcelLedgerView({
  reports,
  summary,
  buildings,
  subcontractors,
  tradeSummaries,
  selectedDate,
  ownerId,
  onUpdateReport,
  onImportReports,
}: ExcelLedgerViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [activeSheet, setActiveSheet] = useState<SheetTab>('DPR_DLR_Master');

  const sortedReports = useMemo(
    () =>
      [...reports].sort((a, b) =>
        a.reportDate < b.reportDate ? 1 : a.reportDate > b.reportDate ? -1 : 0
      ),
    [reports]
  );

  const visibleReports = useMemo(() => {
    if (activeSheet === 'DPR_DLR_Master' || activeSheet === 'Grano_&_Labours') {
      return sortedReports;
    }
    return sortedReports.filter((r) => r.building === activeSheet);
  }, [sortedReports, activeSheet]);

  const getContractorPriorDelta = (report: ReportEntry): number | null => {
    const prevDate = getPreviousDate(report.reportDate);
    const key = normalizeContractorKey(report.subcontractor);
    const prevMatches = reports.filter(
      (p) => p.reportDate === prevDate && normalizeContractorKey(p.subcontractor) === key
    );
    if (prevMatches.length === 0) return null;
    const prevAvg =
      prevMatches.reduce((sum, p) => sum + p.productivityPct, 0) / prevMatches.length;
    return roundToOne(report.productivityPct - prevAvg);
  };

  const handleCellUpdate = async (
    report: ReportEntry,
    patch: Partial<Pick<ReportEntry, 'actualWorkers' | 'actualOutput' | 'delayDays' | 'inTime' | 'outTime'>>
  ) => {
    const updated: ReportEntry = {
      ...report,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    updated.productivityPct = calculateProductivityPct(updated.plannedOutput, updated.actualOutput);
    updated.status = computeReportStatus(updated.productivityPct, updated.delayDays);
    await onUpdateReport(updated);
    setStatusMessage(`Updated ${updated.building} · ${updated.workPackage}`);
    setTimeout(() => setStatusMessage(''), 2500);
  };

  const handleImportFile = async (file: File | null) => {
    if (!file) return;
    setErrorMessage('');
    setStatusMessage('');
    try {
      const buffer = await file.arrayBuffer();
      const imported = parseExcelWorkbook(buffer, ownerId);
      if (imported.length === 0) {
        setErrorMessage(
          'No valid DPR/DLR rows found in the uploaded sheet. Ensure columns include Building, Contractor (PRW), and Work Package.'
        );
        return;
      }
      await onImportReports(imported);
      setStatusMessage(`Imported ${imported.length} rows from ${file.name} into the live ledger.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to parse Excel workbook.');
    }
  };

  const sheetCountPerBuilding = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of ALLOWED_BUILDINGS) counts.set(b, 0);
    for (const r of reports) {
      counts.set(r.building, (counts.get(r.building) ?? 0) + 1);
    }
    return counts;
  }, [reports]);

  return (
    <div className="space-y-6" data-testid="excel-ledger-view">
      <div className="pb-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
            DPR &amp; DLR Excel Ledger
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Workbook exports <span className="font-mono-tabular">Dashboard</span>,{' '}
            <span className="font-mono-tabular">Grano_&amp;_Labours</span>,{' '}
            <span className="font-mono-tabular">DPR_DLR_Master</span>, and individual sheets for{' '}
            <span className="font-mono-tabular">A01–A13 &amp; C01–C09</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => handleImportFile(e.target.files?.[0] ?? null)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            <Upload className="w-4 h-4 text-slate-500" />
            Import Excel (.xlsx)
          </button>

          <button
            type="button"
            onClick={() =>
              exportReportsToExcel(
                reports,
                summary,
                buildings,
                subcontractors,
                tradeSummaries,
                selectedDate
              )
            }
            className="inline-flex items-center gap-2 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Export Excel (.xlsx)
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-2.5 rounded-xl text-xs flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 text-red-800 px-4 py-2.5 rounded-xl text-xs"
        >
          {errorMessage}
        </div>
      )}

      {/* Workbook Sheet Tabs: Master, Grano & Labours, and Building-wise Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveSheet('DPR_DLR_Master')}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
            activeSheet === 'DPR_DLR_Master'
              ? 'bg-blue-700 text-white'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          DPR_DLR_Master ({sortedReports.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveSheet('Grano_&_Labours')}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
            activeSheet === 'Grano_&_Labours'
              ? 'bg-blue-700 text-white'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          Grano_&amp;_Labours ({tradeSummaries.length})
        </button>

        <span aria-hidden="true" className="text-slate-300 px-1">|</span>

        {ALLOWED_BUILDINGS.map((code) => {
          const count = sheetCountPerBuilding.get(code) ?? 0;
          const isSelected = activeSheet === code;
          return (
            <button
              key={code}
              type="button"
              onClick={() => setActiveSheet(code)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-mono-tabular font-medium transition-colors whitespace-nowrap ${
                isSelected
                  ? 'bg-slate-900 text-white'
                  : count > 0
                  ? 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                  : 'bg-white text-slate-400 border border-slate-200 hover:text-slate-700'
              }`}
            >
              {code}
              {count > 0 ? ` (${count})` : ''}
            </button>
          );
        })}
      </div>

      {/* Grano & Labours Sheet Preview */}
      {activeSheet === 'Grano_&_Labours' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex items-center gap-2 font-medium text-slate-800">
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
              <span>Sheet: Grano_&amp;_Labours ({selectedDate})</span>
            </div>
            <span className="font-mono-tabular font-semibold text-slate-800">
              Total Site Labours: {summary.totalActualWorkers} / {summary.totalPlannedWorkers}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                  <th className="py-2.5 px-4">Trade / Grano</th>
                  <th className="py-2.5 px-4">Buildings</th>
                  <th className="py-2.5 px-4">Contractors (PRW)</th>
                  <th className="py-2.5 px-3 text-right">Planned Labours</th>
                  <th className="py-2.5 px-3 text-right">Actual Labours</th>
                  <th className="py-2.5 px-3 text-right">Attendance %</th>
                  <th className="py-2.5 px-3 text-right">Planned Out</th>
                  <th className="py-2.5 px-3 text-right">Actual Out</th>
                  <th className="py-2.5 px-3 text-right">Avg Prod %</th>
                  <th className="py-2.5 px-4 text-right">Delay (d)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {tradeSummaries.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-slate-500">
                      No Grano or labour entries logged for {selectedDate}.
                    </td>
                  </tr>
                ) : (
                  tradeSummaries.map((t) => {
                    const attendancePct =
                      t.plannedWorkers > 0
                        ? roundToOne((t.actualWorkers / t.plannedWorkers) * 100)
                        : 100;
                    const isGrano = t.trade.toLowerCase().includes('grano');
                    return (
                      <tr key={t.trade} className={isGrano ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'}>
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          {t.trade}
                        </td>
                        <td className="py-2.5 px-4 font-mono-tabular text-slate-700">
                          {t.buildings.join(', ')}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">{t.contractors.join(', ')}</td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-500">
                          {t.plannedWorkers}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                          {t.actualWorkers}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-700">
                          {attendancePct}%
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-500">
                          {t.totalPlannedOutput}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-800">
                          {t.totalActualOutput}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                          {t.avgProductivityPct}%
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular text-slate-700">
                          {t.delayDays}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex items-center gap-2 font-medium text-slate-800">
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
              <span>
                Sheet: {activeSheet} ({visibleReports.length} rows)
              </span>
            </div>
            <span>
              Includes building sheets A01–A13, C01–C09 + Dashboard &amp; Grano_&amp;_Labours on export
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-2">In Time</th>
                  <th className="py-2.5 px-2">Out Time</th>
                  <th className="py-2.5 px-2">Type</th>
                  <th className="py-2.5 px-3">Building</th>
                  <th className="py-2.5 px-3">Work Package</th>
                  <th className="py-2.5 px-3">Contractor (PRW)</th>
                  <th className="py-2.5 px-3">Trade</th>
                  <th className="py-2.5 px-2 text-right">Plan Labours</th>
                  <th className="py-2.5 px-2 text-right">Act Labours</th>
                  <th className="py-2.5 px-2 text-right">Target Out</th>
                  <th className="py-2.5 px-2 text-right">Today Out</th>
                  <th className="py-2.5 px-2">Unit</th>
                  <th className="py-2.5 px-2 text-right">Prod %</th>
                  <th className="py-2.5 px-2 text-right">vs Yest</th>
                  <th className="py-2.5 px-2 text-right">Delay (d)</th>
                  <th className="py-2.5 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {visibleReports.length === 0 ? (
                  <tr>
                    <td colSpan={17} className="py-8 text-center text-slate-500">
                      No DPR/DLR records logged yet for sheet {activeSheet}.
                    </td>
                  </tr>
                ) : (
                  visibleReports.map((r) => {
                    const delta = getContractorPriorDelta(r);
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-mono-tabular text-slate-700 whitespace-nowrap">
                          {r.reportDate}
                        </td>
                        <td className="py-2 px-2">
                          <input
                            type="time"
                            aria-label={`In time for ${r.workPackage}`}
                            value={r.inTime ?? ''}
                            onChange={(e) => handleCellUpdate(r, { inTime: e.target.value })}
                            className="w-24 border border-slate-200 rounded px-1 py-0.5 font-mono-tabular bg-white focus:outline-none focus:ring-1 focus:ring-blue-600"
                          />
                        </td>
                        <td className="py-2 px-2">
                          <input
                            type="time"
                            aria-label={`Out time for ${r.workPackage}`}
                            value={r.outTime ?? ''}
                            onChange={(e) => handleCellUpdate(r, { outTime: e.target.value })}
                            className="w-24 border border-slate-200 rounded px-1 py-0.5 font-mono-tabular bg-white focus:outline-none focus:ring-1 focus:ring-blue-600"
                          />
                        </td>
                        <td className="py-2 px-2 font-semibold text-slate-700">{r.reportType}</td>
                        <td className="py-2 px-3 font-medium text-slate-900 whitespace-nowrap font-mono-tabular">
                          {r.building}
                        </td>
                        <td
                          className="py-2 px-3 text-slate-800 max-w-[200px] truncate"
                          title={r.workPackage}
                        >
                          {r.workPackage}
                        </td>
                        <td className="py-2 px-3 text-slate-700 whitespace-nowrap">
                          {r.subcontractor}
                        </td>
                        <td className="py-2 px-3 text-slate-600 whitespace-nowrap">{r.trade}</td>
                        <td className="py-2 px-2 text-right font-mono-tabular text-slate-500">
                          {r.plannedWorkers}
                        </td>
                        <td className="py-2 px-2 text-right">
                          <input
                            type="number"
                            min={0}
                            aria-label={`Actual labours for ${r.workPackage}`}
                            value={r.actualWorkers}
                            onChange={(e) =>
                              handleCellUpdate(r, { actualWorkers: Number(e.target.value) || 0 })
                            }
                            className="w-14 text-right border border-slate-200 rounded px-1.5 py-0.5 font-mono-tabular bg-white focus:outline-none focus:ring-1 focus:ring-blue-600"
                          />
                        </td>
                        <td className="py-2 px-2 text-right font-mono-tabular text-slate-500">
                          {r.plannedOutput}
                        </td>
                        <td className="py-2 px-2 text-right">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            aria-label={`Today output for ${r.workPackage}`}
                            value={r.actualOutput}
                            onChange={(e) =>
                              handleCellUpdate(r, { actualOutput: Number(e.target.value) || 0 })
                            }
                            className="w-16 text-right border border-slate-200 rounded px-1.5 py-0.5 font-mono-tabular bg-white focus:outline-none focus:ring-1 focus:ring-blue-600"
                          />
                        </td>
                        <td className="py-2 px-2 text-slate-500">{r.unit}</td>
                        <td className="py-2 px-2 text-right font-mono-tabular font-semibold text-slate-900">
                          {r.productivityPct}%
                        </td>
                        <td
                          className={`py-2 px-2 text-right font-mono-tabular font-medium ${
                            delta === null
                              ? 'text-slate-400'
                              : delta < 0
                              ? 'text-red-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {delta !== null ? (delta >= 0 ? `+${delta}%` : `${delta}%`) : '—'}
                        </td>
                        <td className="py-2 px-2 text-right">
                          <input
                            type="number"
                            min={0}
                            aria-label={`Delay days for ${r.workPackage}`}
                            value={r.delayDays}
                            onChange={(e) =>
                              handleCellUpdate(r, { delayDays: Number(e.target.value) || 0 })
                            }
                            className="w-12 text-right border border-slate-200 rounded px-1.5 py-0.5 font-mono-tabular bg-white focus:outline-none focus:ring-1 focus:ring-blue-600"
                          />
                        </td>
                        <td
                          className={`py-2 px-3 font-semibold whitespace-nowrap ${
                            r.status === 'Delayed'
                              ? 'text-red-700'
                              : r.status === 'Struggling' || r.status === 'At Risk'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {r.status}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
