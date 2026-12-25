import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  HardHat,
  TrendingDown,
  Users,
} from 'lucide-react';
import type {
  BuildingAnalytics,
  DashboardSummary,
  NavTab,
  ProgressPhotoEntry,
  SnagItem,
  SubcontractorAnalytics,
  TradeLaborSummary,
} from '../types/reports';

interface DashboardViewProps {
  availableDates: string[];
  selectedDate: string;
  onSelectDate: (date: string) => void;
  summary: DashboardSummary;
  buildings: BuildingAnalytics[];
  subcontractors: SubcontractorAnalytics[];
  tradeSummaries: TradeLaborSummary[];
  photos: ProgressPhotoEntry[];
  snags: SnagItem[];
  onNavigate: (tab: NavTab) => void;
  onSelectBuildingFilter: (building: string) => void;
}

export function DashboardView({
  availableDates,
  selectedDate,
  onSelectDate,
  summary,
  buildings,
  subcontractors,
  tradeSummaries,
  photos,
  snags,
  onNavigate,
  onSelectBuildingFilter,
}: DashboardViewProps) {
  const isProdDrop = summary.productivityDeltaPct !== null && summary.productivityDeltaPct < 0;
  const isWorkerDrop = summary.workerDeltaPct !== null && summary.workerDeltaPct < 0;

  const latestPhoto = photos[0] ?? null;
  const corridorSnags = snags.filter((s) => s.building.startsWith('C'));
  const corridorSigned = corridorSnags.filter(
    (s) => s.status === 'Contractor Signed' || s.status === 'Client Closed'
  ).length;
  const corridorPct =
    corridorSnags.length > 0 ? Math.round((corridorSigned / corridorSnags.length) * 100) : 100;
  const openSnags = snags.filter((s) => s.status === 'Open').length;
  const criticalSnags = snags.filter(
    (s) => s.status !== 'Client Closed' && s.severity === 'Critical'
  ).length;

  return (
    <div className="space-y-6" data-testid="dashboard-view">
      {/* Control Strip: Date Selector & Context */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h2
            className="text-xl font-semibold text-slate-900 tracking-tight"
            style={{ textWrap: 'balance' }}
          >
            Site Progress &amp; Labor Productivity Overview
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            {summary.hasComparison
              ? `Comparing ${summary.matchedContractorsCount} contractor(s) matched with prior day across buildings and Grano/trade labours.`
              : `Showing ${selectedDate} reports. Next-day comparison activates automatically when the same contractor is uploaded on consecutive days.`}
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <label
            htmlFor="dashboard-date-select"
            className="text-xs font-medium text-slate-600 flex items-center gap-1.5"
          >
            <Calendar className="w-4 h-4 text-slate-500" />
            Report Date
          </label>
          <select
            id="dashboard-date-select"
            value={selectedDate}
            onChange={(e) => onSelectDate(e.target.value)}
            className="bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-sm font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            {availableDates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Empty State */}
      {summary.totalReportsToday === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="text-base font-semibold text-slate-900">
            No reports logged for {selectedDate}
          </h3>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Upload scanned DPR/DLR photos or PDFs, paste daily labor text, or import an Excel sheet
            to populate today&apos;s analytics.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('scanner')}
            className="inline-flex items-center gap-2 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-lg transition-colors"
          >
            Scan DPR / DLR Now
          </button>
        </div>
      ) : (
        <>
          {/* 4-Column KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* KPI 1: Workforce */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Active Labours Today</span>
                <Users className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900 font-mono-tabular">
                  {summary.totalActualWorkers}
                </span>
                <span className="text-sm text-slate-500 font-mono-tabular">
                  / {summary.totalPlannedWorkers} planned
                </span>
              </div>
              <div className="mt-2 flex items-center gap-1.5 text-xs">
                {summary.hasComparison &&
                summary.workerDeltaPct !== null &&
                summary.yesterdayActualWorkers !== null ? (
                  isWorkerDrop ? (
                    <span className="inline-flex items-center gap-1 font-medium text-amber-700 font-mono-tabular">
                      <ArrowDownRight className="w-3.5 h-3.5" />
                      {summary.workerDeltaPct}% vs yesterday ({summary.yesterdayActualWorkers})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-medium text-emerald-700 font-mono-tabular">
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      +{summary.workerDeltaPct}% vs yesterday ({summary.yesterdayActualWorkers})
                    </span>
                  )
                ) : (
                  <span className="text-slate-500">Same day only — no prior-day match</span>
                )}
              </div>
            </div>

            {/* KPI 2: Productivity Yesterday vs Today */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Overall Productivity</span>
                <TrendingDown className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900 font-mono-tabular">
                  {summary.avgProductivityToday}%
                </span>
                <span className="text-sm text-slate-500 font-mono-tabular">
                  {summary.avgProductivityYesterday !== null
                    ? `vs ${summary.avgProductivityYesterday}% yest.`
                    : 'same-day rate'}
                </span>
              </div>
              <div className="mt-2 text-xs">
                {summary.hasComparison && summary.productivityDeltaPct !== null ? (
                  isProdDrop ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-red-700 font-mono-tabular">
                      <ArrowDownRight className="w-3.5 h-3.5" />
                      {summary.productivityDeltaPct}% productivity drop
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 font-mono-tabular">
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      +{summary.productivityDeltaPct}% gain vs yesterday
                    </span>
                  )
                ) : (
                  <span className="text-slate-500">Upload same contractor next day to compare</span>
                )}
              </div>
            </div>

            {/* KPI 3: Highlighted Delays */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Active Site Delays</span>
                <Clock className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span
                  className={`text-2xl font-bold font-mono-tabular ${
                    summary.activeDelayCount > 0 ? 'text-red-700' : 'text-emerald-700'
                  }`}
                >
                  {summary.activeDelayCount}
                </span>
                <span className="text-sm text-slate-500 font-mono-tabular">
                  {summary.totalDelayDays} delay-days total
                </span>
              </div>
              <div className="mt-2 text-xs text-slate-600">
                {summary.strugglingBuildingCount > 0
                  ? `${summary.strugglingBuildingCount} building(s) struggling today`
                  : 'All buildings tracking baseline'}
              </div>
            </div>

            {/* KPI 4: Lowest vs Top Contractor (PRW) */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Contractor Watch (PRW)</span>
                <AlertTriangle className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-3">
                <div className="text-sm font-semibold text-red-700 truncate">
                  {summary.lowestSubcontractor
                    ? `Low: ${summary.lowestSubcontractor.subcontractor}`
                    : 'No data'}
                </div>
                <div className="text-xs text-slate-600 font-mono-tabular mt-0.5">
                  {summary.lowestSubcontractor
                    ? summary.lowestSubcontractor.productivityDeltaPct !== null
                      ? `${summary.lowestSubcontractor.todayProductivityPct}% (${summary.lowestSubcontractor.productivityDeltaPct >= 0 ? '+' : ''}${summary.lowestSubcontractor.productivityDeltaPct}% vs yest.)`
                      : `${summary.lowestSubcontractor.todayProductivityPct}% (same day)`
                    : '—'}
                </div>
              </div>
              <div className="mt-2 text-xs text-emerald-700 truncate font-medium">
                {summary.topSubcontractor
                  ? `Top: ${summary.topSubcontractor.subcontractor} (${summary.topSubcontractor.todayProductivityPct}%)`
                  : ''}
              </div>
            </div>
          </div>

          {/* Site Controls Strip: Latest Before/After Photo + Corridor C01-C09 Handover Readiness */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Photo Progress Spotlight (7 cols) */}
            <section className="lg:col-span-7 bg-white border border-slate-200/90 rounded-xl overflow-hidden flex flex-col sm:flex-row">
              <div className="sm:w-64 h-44 sm:h-auto shrink-0 relative bg-slate-900 overflow-hidden grid grid-cols-2">
                {latestPhoto?.beforeSampleUrl ? (
                  <img
                    src={latestPhoto.beforeSampleUrl}
                    alt={`${latestPhoto.title} before`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-slate-200 flex items-center justify-center text-slate-400">
                    <Camera className="w-5 h-5" />
                  </div>
                )}
                {latestPhoto?.afterSampleUrl ? (
                  <img
                    src={latestPhoto.afterSampleUrl}
                    alt={`${latestPhoto.title} after`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover border-l border-white/80"
                  />
                ) : (
                  <div className="w-full h-full bg-slate-300 flex items-center justify-center text-slate-500 border-l border-white/80">
                    <Camera className="w-5 h-5" />
                  </div>
                )}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-slate-950/80 to-transparent flex items-end justify-between px-2.5 pb-1.5 text-[10px] font-mono-tabular text-white">
                  <span>Before</span>
                  <span>After</span>
                </div>
              </div>

              <div className="flex-1 p-5 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span>Photo Progress Timeline</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{photos.length} pairs</span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mt-1">
                    {latestPhoto ? latestPhoto.title : 'Track before and after site milestones'}
                  </h3>
                  <p className="text-xs text-slate-600 mt-1">
                    {latestPhoto
                      ? `${latestPhoto.building} · ${latestPhoto.floorLevel} · ${latestPhoto.beforeDate} → ${latestPhoto.afterDate} · ${latestPhoto.completionPct}% complete`
                      : 'Upload floor-level construction photos linked to DPR dates.'}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                  <span className="text-xs font-mono-tabular text-slate-500">
                    {latestPhoto ? latestPhoto.subcontractor : 'No photos logged yet'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('photos')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap"
                  >
                    Compare Photos
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </section>

            {/* Snag Handover Readiness Spotlight (5 cols) */}
            <section className="lg:col-span-5 bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs text-slate-500 flex items-center gap-1.5">
                    <ClipboardCheck className="w-3.5 h-3.5 text-slate-400" />
                    <span>Corridor C01–C09 Handover</span>
                  </div>
                  <span className="text-xs font-mono-tabular font-semibold text-slate-900">
                    {corridorPct}% signed off
                  </span>
                </div>
                <div className="mt-2.5 h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 rounded-full transition-all duration-200"
                    style={{ width: `${corridorPct}%` }}
                  />
                </div>
                <div className="mt-3.5 grid grid-cols-3 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500">Open Snags</div>
                    <div className="text-lg font-bold font-mono-tabular text-red-700 mt-0.5">
                      {openSnags}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Critical</div>
                    <div className="text-lg font-bold font-mono-tabular text-amber-700 mt-0.5">
                      {criticalSnags}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Signed</div>
                    <div className="text-lg font-bold font-mono-tabular text-emerald-700 mt-0.5">
                      {corridorSigned}/{corridorSnags.length}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <span className="text-xs text-slate-500">Finishes · MEP · Doors · Grano</span>
                <button
                  type="button"
                  onClick={() => onNavigate('snags')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap"
                >
                  Open Punch List
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </section>
          </div>

          {/* Highlighted Delays & Low-Productivity Watchlist */}
          <section
            className="bg-white border border-slate-200 rounded-xl overflow-hidden"
            aria-label="Highlighted Delays and Low Productivity Alerts"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Highlighted Delays &amp; Productivity Drops
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Automatic flags for delayed packages, struggling buildings, and low-productivity PRW contractors.
                </p>
              </div>
            </div>

            {summary.alerts.length === 0 ? (
              <div className="p-6 flex items-center gap-3 text-sm text-emerald-800 bg-emerald-50/50">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                <span>No critical delays or productivity drops flagged for {selectedDate}.</span>
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {summary.alerts.map((alert) => (
                  <div
                    key={alert.id}
                    className={`px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                      alert.severity === 'critical' ? 'bg-red-50/40' : 'bg-amber-50/40'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            alert.severity === 'critical' ? 'text-red-700' : 'text-amber-700'
                          }`}
                        >
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          {alert.severity === 'critical' ? 'Critical' : 'Warning'} · {alert.category}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-slate-600 font-medium">{alert.building}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-slate-600">{alert.subcontractor}</span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900">{alert.title}</p>
                      <p className="text-xs text-slate-600">{alert.detail}</p>
                    </div>

                    <div className="flex items-center gap-4 shrink-0 font-mono-tabular text-xs">
                      {alert.delayDays > 0 && (
                        <span className="font-semibold text-red-700">
                          +{alert.delayDays}d delay
                        </span>
                      )}
                      {alert.deltaPct !== null ? (
                        <span
                          className={`font-semibold ${
                            alert.deltaPct < 0 ? 'text-red-700' : 'text-slate-700'
                          }`}
                        >
                          {alert.deltaPct >= 0 ? `+${alert.deltaPct}%` : `${alert.deltaPct}%`} vs
                          yesterday
                        </span>
                      ) : (
                        <span className="text-slate-500">Same-day log</span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onSelectBuildingFilter(alert.building);
                          onNavigate('reports');
                        }}
                        className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-sans font-medium rounded-lg transition-colors whitespace-nowrap"
                      >
                        Inspect
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 2-Column Analytical Grid: Building-wise Struggles & Yesterday vs Today Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Building-wise Struggle Matrix (7 cols) */}
            <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Building-Wise Progress &amp; Struggling Works
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Sorted from lowest productivity building to highest so bottlenecks stand out.
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto flex-1">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="py-2.5 px-4">Building / Corridor</th>
                      <th className="py-2.5 px-3 text-right">Labours</th>
                      <th className="py-2.5 px-3 text-right">Yesterday</th>
                      <th className="py-2.5 px-3 text-right">Today</th>
                      <th className="py-2.5 px-3 text-right">Delta</th>
                      <th className="py-2.5 px-4">Struggling Works &amp; Health</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {buildings.map((b) => {
                      const deltaClass =
                        b.productivityDeltaPct === null
                          ? 'text-slate-400'
                          : b.productivityDeltaPct <= -10
                          ? 'text-red-700 font-semibold'
                          : b.productivityDeltaPct < 0
                          ? 'text-amber-700 font-medium'
                          : 'text-emerald-700 font-medium';

                      const healthTextClass =
                        b.health === 'Struggling'
                          ? 'text-red-700 font-semibold'
                          : b.health === 'At Risk'
                          ? 'text-amber-700 font-semibold'
                          : 'text-emerald-700 font-medium';

                      return (
                        <tr key={b.building} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 px-4 min-w-[165px]">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectBuildingFilter(b.building);
                                onNavigate('reports');
                              }}
                              className="font-semibold text-slate-900 hover:text-blue-700 text-left whitespace-nowrap"
                            >
                              {b.building}
                            </button>
                            <div
                              className="text-xs text-slate-500 mt-0.5 truncate max-w-[165px]"
                              title={`Weakest: ${b.weakestSubcontractor}`}
                            >
                              Weakest: {b.weakestSubcontractor}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono-tabular text-xs text-slate-700">
                            {b.actualWorkers}/{b.plannedWorkers}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-tabular text-xs text-slate-500">
                            {b.yesterdayProductivityPct !== null
                              ? `${b.yesterdayProductivityPct}%`
                              : '—'}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                            {b.todayProductivityPct}%
                          </td>
                          <td className={`py-3 px-3 text-right font-mono-tabular text-xs ${deltaClass}`}>
                            {b.productivityDeltaPct !== null
                              ? b.productivityDeltaPct >= 0
                                ? `+${b.productivityDeltaPct}%`
                                : `${b.productivityDeltaPct}%`
                              : '—'}
                          </td>
                          <td className="py-3 px-4">
                            <div className={`text-xs whitespace-nowrap ${healthTextClass}`}>
                              {b.health}
                              {b.activeDelays > 0 ? ` · ${b.activeDelays} delay(s)` : ''}
                            </div>
                            <div
                              className="text-xs text-slate-600 mt-0.5 truncate max-w-[200px]"
                              title={b.strugglingWorks.join(', ')}
                            >
                              {b.strugglingWorks.length > 0
                                ? b.strugglingWorks.join(', ')
                                : 'All works on schedule'}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Yesterday vs Today Visual Comparison Chart (5 cols) */}
            <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Contractor-Matched Comparison
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Yesterday bars appear only where the same contractor logged reports on the previous day.
                </p>

                <div className="flex items-center gap-4 mt-3 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-2.5 bg-slate-300 rounded-xs inline-block" />
                    Yesterday (Matched)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-2.5 bg-blue-700 rounded-xs inline-block" />
                    Today (Nominal)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-2.5 bg-red-600 rounded-xs inline-block" />
                    Today (Struggling)
                  </span>
                </div>
              </div>

              <div className="mt-5 space-y-4">
                {buildings.map((b) => {
                  const todayColor =
                    b.health === 'Struggling'
                      ? 'bg-red-600'
                      : b.health === 'At Risk'
                      ? 'bg-amber-600'
                      : 'bg-blue-700';
                  const yWidth =
                    b.yesterdayProductivityPct !== null
                      ? Math.min(100, Math.max(4, Math.round((b.yesterdayProductivityPct / 120) * 100)))
                      : 0;
                  const tWidth = Math.min(
                    100,
                    Math.max(4, Math.round((b.todayProductivityPct / 120) * 100))
                  );

                  return (
                    <div key={b.building} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-900">{b.building}</span>
                        <span className="font-mono-tabular text-slate-600">
                          {b.yesterdayProductivityPct !== null ? (
                            <>
                              {b.yesterdayProductivityPct}% →{' '}
                              <strong
                                className={
                                  b.productivityDeltaPct !== null && b.productivityDeltaPct < 0
                                    ? 'text-red-700'
                                    : 'text-emerald-700'
                                }
                              >
                                {b.todayProductivityPct}%
                              </strong>
                            </>
                          ) : (
                            <>
                              Same day ·{' '}
                              <strong className="text-slate-900">{b.todayProductivityPct}%</strong>
                            </>
                          )}
                        </span>
                      </div>
                      <div className="space-y-1">
                        {b.yesterdayProductivityPct !== null && (
                          <div className="h-2 w-full bg-slate-100 rounded-xs overflow-hidden">
                            <div
                              className="h-full bg-slate-300 rounded-xs transition-all duration-200"
                              style={{ width: `${yWidth}%` }}
                            />
                          </div>
                        )}
                        <div className="h-2.5 w-full bg-slate-100 rounded-xs overflow-hidden">
                          <div
                            className={`h-full ${todayColor} rounded-xs transition-all duration-200`}
                            style={{ width: `${tWidth}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-5 pt-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
                <span>100% Baseline Target</span>
                <span className="font-mono-tabular">
                  {summary.productivityDeltaPct !== null
                    ? `Net Site Delta: ${summary.productivityDeltaPct >= 0 ? `+${summary.productivityDeltaPct}%` : `${summary.productivityDeltaPct}%`}`
                    : 'Net Site Delta: Same day only'}
                </span>
              </div>
            </section>
          </div>

          {/* Grano & Trade Labours Count Section (mirrors Grano_&_Labours Excel sheet) */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <HardHat className="w-4 h-4 text-slate-500" />
                  Grano &amp; Trade Labours Count
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Live labour headcount and Grano output summary exported to the{' '}
                  <span className="font-mono-tabular">Grano_&amp;_Labours</span> Excel sheet.
                </p>
              </div>
              <div className="text-xs font-mono-tabular text-slate-700 font-semibold">
                Total Labours: {summary.totalActualWorkers} / {summary.totalPlannedWorkers}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Trade / Grano</th>
                    <th className="py-2.5 px-4">Buildings</th>
                    <th className="py-2.5 px-4">Contractors (PRW)</th>
                    <th className="py-2.5 px-3 text-right">Planned Labours</th>
                    <th className="py-2.5 px-3 text-right">Actual Labours</th>
                    <th className="py-2.5 px-3 text-right">Actual / Target Out</th>
                    <th className="py-2.5 px-3 text-right">Avg Prod %</th>
                    <th className="py-2.5 px-4 text-right">Delays</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {tradeSummaries.map((t) => {
                    const isGrano = t.trade.toLowerCase().includes('grano');
                    return (
                      <tr
                        key={t.trade}
                        className={
                          isGrano
                            ? 'bg-blue-50/40 hover:bg-blue-50/70 transition-colors'
                            : 'hover:bg-slate-50/80 transition-colors'
                        }
                      >
                        <td className="py-3 px-4 font-semibold text-slate-900">
                          {t.trade}
                          {isGrano && (
                            <span className="ml-2 text-xs font-medium text-blue-700">
                              · Priority Grano
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-xs text-slate-700">
                          {t.buildings.join(', ')}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {t.contractors.join(', ')}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular text-xs text-slate-500">
                          {t.plannedWorkers}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                          {t.actualWorkers}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular text-xs text-slate-700">
                          {t.totalActualOutput} / {t.totalPlannedOutput}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                          {t.avgProductivityPct}%
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular text-xs text-slate-700">
                          {t.delayDays > 0 ? (
                            <span className="text-red-700 font-semibold">{t.delayDays}d</span>
                          ) : (
                            '0d'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Subcontractor Performance Ranking Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Contractor (PRW) Team Performance Ranking
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Comparison shows only when the same contractor was uploaded on the previous day.
                </p>
              </div>
              <span className="text-xs font-mono-tabular text-slate-500">
                {subcontractors.length} active teams
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Rank</th>
                    <th className="py-2.5 px-4">Contractor (PRW)</th>
                    <th className="py-2.5 px-4">Trade · Buildings</th>
                    <th className="py-2.5 px-3 text-right">Labours</th>
                    <th className="py-2.5 px-3 text-right">Yesterday</th>
                    <th className="py-2.5 px-3 text-right">Today</th>
                    <th className="py-2.5 px-3 text-right">Delta</th>
                    <th className="py-2.5 px-3 text-right">Delays</th>
                    <th className="py-2.5 px-4">Tier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {subcontractors.map((sub, index) => {
                    const tierColor =
                      sub.performanceTier === 'Top Performing'
                        ? 'text-emerald-700 font-semibold'
                        : sub.performanceTier === 'Low Productivity'
                        ? 'text-red-700 font-semibold'
                        : 'text-slate-700 font-medium';

                    return (
                      <tr key={sub.subcontractor} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4 font-mono-tabular text-xs text-slate-500">
                          #{index + 1}
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-900">
                          {sub.subcontractor}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {sub.trade} · {sub.buildings.join(', ')}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular text-xs text-slate-700">
                          {sub.actualWorkers}/{sub.plannedWorkers} ({sub.attendancePct}%)
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular text-xs text-slate-500">
                          {sub.yesterdayProductivityPct !== null
                            ? `${sub.yesterdayProductivityPct}%`
                            : '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                          {sub.todayProductivityPct}%
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono-tabular text-xs ${
                            sub.productivityDeltaPct === null
                              ? 'text-slate-400'
                              : sub.productivityDeltaPct < 0
                              ? 'text-red-700 font-semibold'
                              : 'text-emerald-700 font-medium'
                          }`}
                        >
                          {sub.productivityDeltaPct !== null
                            ? sub.productivityDeltaPct >= 0
                              ? `+${sub.productivityDeltaPct}%`
                              : `${sub.productivityDeltaPct}%`
                            : 'Same day'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular text-xs text-slate-700">
                          {sub.delayDays > 0 ? (
                            <span className="text-red-700 font-semibold">{sub.delayDays}d</span>
                          ) : (
                            '0d'
                          )}
                        </td>
                        <td className={`py-3 px-4 text-xs ${tierColor}`}>
                          {sub.performanceTier}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
