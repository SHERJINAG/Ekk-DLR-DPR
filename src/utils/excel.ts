import * as XLSX from 'xlsx';
import type {
  BuildingAnalytics,
  DashboardSummary,
  ReportEntry,
  ReportType,
  SnagItem,
  SubcontractorAnalytics,
  TradeLaborSummary,
} from '../types/reports';
import { ALLOWED_BUILDINGS, normalizeBuildingCode } from '../constants/buildings';
import {
  calculateProductivityPct,
  computeReportStatus,
  getPreviousDate,
  normalizeContractorKey,
  roundToOne,
} from './analytics';

function normalizeExcelDate(raw: unknown, fallbackDate: string): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000) {
    // Convert Excel serial date (days since 1899-12-30 UTC)
    const utcMs = Math.round((raw - 25569) * 86400 * 1000);
    const d = new Date(utcMs);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  const s = String(raw ?? '').trim();
  if (!s) return fallbackDate;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const ymdSlash = s.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/);
  if (ymdSlash) {
    const [, y, m, d] = ymdSlash;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return fallbackDate;
}

function findPriorDayContractorBaseline(
  report: ReportEntry,
  allReports: ReportEntry[]
): { yesterdayPct: number | null; deltaPct: number | null } {
  const prevDate = getPreviousDate(report.reportDate);
  const key = normalizeContractorKey(report.subcontractor);
  const prevMatches = allReports.filter(
    (p) => p.reportDate === prevDate && normalizeContractorKey(p.subcontractor) === key
  );
  if (prevMatches.length === 0) {
    return { yesterdayPct: null, deltaPct: null };
  }
  const yesterdayPct = roundToOne(
    prevMatches.reduce((sum, p) => sum + p.productivityPct, 0) / prevMatches.length
  );
  return {
    yesterdayPct,
    deltaPct: roundToOne(report.productivityPct - yesterdayPct),
  };
}

function formatMasterRow(r: ReportEntry, allReports: ReportEntry[]) {
  const { yesterdayPct, deltaPct } = findPriorDayContractorBaseline(r, allReports);
  return {
    Date: r.reportDate,
    'In Time': r.inTime ?? '',
    'Out Time': r.outTime ?? '',
    Type: r.reportType,
    Building: r.building,
    'Work Package': r.workPackage,
    'Contractor (PRW)': r.subcontractor,
    Trade: r.trade,
    'Planned Labours': r.plannedWorkers,
    'Actual Labours': r.actualWorkers,
    'Planned Output': r.plannedOutput,
    'Actual Output': r.actualOutput,
    Unit: r.unit,
    'Today Productivity (%)': r.productivityPct,
    'Yesterday Productivity (%)': yesterdayPct !== null ? yesterdayPct : '—',
    'Productivity Delta (%)': deltaPct !== null ? deltaPct : 'Same Day Only',
    'Delay (Days)': r.delayDays,
    Status: r.status,
    'Delay Reason': r.delayReason,
    Notes: r.notes,
    'Extracted OCR Words': r.rawOcrText,
  };
}

export function buildReportsWorkbook(
  reports: ReportEntry[],
  summary: DashboardSummary,
  buildings: BuildingAnalytics[],
  subcontractors: SubcontractorAnalytics[],
  tradeSummaries: TradeLaborSummary[],
  targetDate: string,
  snags: SnagItem[] = []
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Dashboard Summary (KPIs + Comparison Status + Building Health)
  const dashboardRows: Array<Record<string, unknown>> = [
    {
      Section: 'Site KPIs',
      Metric: 'Report Date',
      Value: targetDate,
      Notes: summary.hasComparison
        ? `Comparing ${summary.matchedContractorsCount} contractor(s) matched with prior day`
        : 'Same day only — upload next day for same contractor to enable comparison',
    },
    {
      Section: 'Site KPIs',
      Metric: 'Total Planned Labours',
      Value: summary.totalPlannedWorkers,
      Notes: '',
    },
    {
      Section: 'Site KPIs',
      Metric: 'Total Actual Labours',
      Value: summary.totalActualWorkers,
      Notes:
        summary.workerDeltaPct !== null && summary.yesterdayActualWorkers !== null
          ? `${summary.workerDeltaPct >= 0 ? '+' : ''}${summary.workerDeltaPct}% vs yesterday (${summary.yesterdayActualWorkers})`
          : 'Same Day Only',
    },
    {
      Section: 'Site KPIs',
      Metric: 'Overall Productivity (%)',
      Value: summary.avgProductivityToday,
      Notes:
        summary.hasComparison && summary.productivityDeltaPct !== null
          ? `${summary.productivityDeltaPct >= 0 ? '+' : ''}${summary.productivityDeltaPct}% vs yesterday (${summary.avgProductivityYesterday}%)`
          : 'Same Day Only',
    },
    {
      Section: 'Site KPIs',
      Metric: 'Active Site Delays',
      Value: summary.activeDelayCount,
      Notes: `${summary.totalDelayDays} delay-days total`,
    },
    {
      Section: 'Site KPIs',
      Metric: 'Top Contractor (PRW)',
      Value: summary.topSubcontractor?.subcontractor ?? 'N/A',
      Notes: summary.topSubcontractor
        ? `${summary.topSubcontractor.todayProductivityPct}% productivity`
        : '',
    },
    {
      Section: 'Site KPIs',
      Metric: 'Lowest Contractor (PRW)',
      Value: summary.lowestSubcontractor?.subcontractor ?? 'N/A',
      Notes: summary.lowestSubcontractor
        ? `${summary.lowestSubcontractor.todayProductivityPct}% productivity`
        : '',
    },
  ];

  for (const b of buildings) {
    dashboardRows.push({
      Section: `Building ${b.building}`,
      Metric: `${b.health} (${b.actualWorkers}/${b.plannedWorkers} labours)`,
      Value: `${b.todayProductivityPct}%`,
      Notes:
        b.hasComparison && b.productivityDeltaPct !== null
          ? `Delta: ${b.productivityDeltaPct >= 0 ? '+' : ''}${b.productivityDeltaPct}% vs yest. | Struggling: ${b.strugglingWorks.join('; ') || 'None'}`
          : `Same Day Only | Struggling: ${b.strugglingWorks.join('; ') || 'None'}`,
    });
  }

  const wsDashboard = XLSX.utils.json_to_sheet(dashboardRows);
  XLSX.utils.book_append_sheet(wb, wsDashboard, 'Dashboard');

  // Sheet 2: Grano & Labours Count Breakdown
  const granoTradeRows = tradeSummaries.map((t) => ({
    Trade: t.trade,
    'Is Grano': t.trade.toLowerCase().includes('grano') ? 'YES' : 'No',
    Buildings: t.buildings.join(', '),
    'Contractors (PRW)': t.contractors.join(', '),
    'Planned Labours': t.plannedWorkers,
    'Actual Labours': t.actualWorkers,
    'Attendance (%)':
      t.plannedWorkers > 0 ? roundToOne((t.actualWorkers / t.plannedWorkers) * 100) : 100,
    'Planned Output': t.totalPlannedOutput,
    'Actual Output': t.totalActualOutput,
    'Avg Productivity (%)': t.avgProductivityPct,
    'Delay (Days)': t.delayDays,
  }));

  if (granoTradeRows.length > 0) {
    const totalPlanned = tradeSummaries.reduce((s, t) => s + t.plannedWorkers, 0);
    const totalActual = tradeSummaries.reduce((s, t) => s + t.actualWorkers, 0);
    granoTradeRows.push({
      Trade: 'TOTAL SITE LABOURS',
      'Is Grano': '-',
      Buildings: [...new Set(tradeSummaries.flatMap((t) => t.buildings))].join(', '),
      'Contractors (PRW)': `${subcontractors.length} contractor(s)`,
      'Planned Labours': totalPlanned,
      'Actual Labours': totalActual,
      'Attendance (%)': totalPlanned > 0 ? roundToOne((totalActual / totalPlanned) * 100) : 100,
      'Planned Output': roundToOne(tradeSummaries.reduce((s, t) => s + t.totalPlannedOutput, 0)),
      'Actual Output': roundToOne(tradeSummaries.reduce((s, t) => s + t.totalActualOutput, 0)),
      'Avg Productivity (%)': summary.avgProductivityToday,
      'Delay (Days)': summary.totalDelayDays,
    });
  }

  const wsGranoLabours = XLSX.utils.json_to_sheet(
    granoTradeRows.length > 0
      ? granoTradeRows
      : [{ Message: `No Grano or labour counts logged for ${targetDate}` }]
  );
  XLSX.utils.book_append_sheet(wb, wsGranoLabours, 'Grano_&_Labours');

  // Sheet 3: DPR & DLR Master Register
  const sortedAll = [...reports].sort((a, b) =>
    a.reportDate < b.reportDate ? 1 : a.reportDate > b.reportDate ? -1 : 0
  );
  const masterRows = sortedAll.map((r) => formatMasterRow(r, reports));
  const wsMaster = XLSX.utils.json_to_sheet(
    masterRows.length > 0 ? masterRows : [{ Message: 'No DPR/DLR records logged yet' }]
  );
  XLSX.utils.book_append_sheet(wb, wsMaster, 'DPR_DLR_Master');

  // Sheet 4: Subcontractor Ranking (next-day comparison only when same contractor exists on prev day)
  const subRows = subcontractors.map((s, idx) => ({
    Rank: idx + 1,
    'Contractor (PRW)': s.subcontractor,
    Trade: s.trade,
    'Performance Tier': s.performanceTier,
    Buildings: s.buildings.join(', '),
    'Planned Labours': s.plannedWorkers,
    'Actual Labours': s.actualWorkers,
    'Attendance (%)': s.attendancePct,
    'Today Productivity (%)': s.todayProductivityPct,
    'Yesterday Productivity (%)':
      s.yesterdayProductivityPct !== null ? s.yesterdayProductivityPct : '—',
    'Productivity Delta (%)':
      s.productivityDeltaPct !== null ? s.productivityDeltaPct : 'Same Day Only',
    'Delay Days': s.delayDays,
  }));
  const wsSubs = XLSX.utils.json_to_sheet(
    subRows.length > 0 ? subRows : [{ Message: `No contractor records on ${targetDate}` }]
  );
  XLSX.utils.book_append_sheet(wb, wsSubs, 'Subcontractor_Ranking');

  // Sheet 5: Highlighted Delays & Alerts
  const alertRows = summary.alerts.map((a) => ({
    Severity: a.severity.toUpperCase(),
    Category: a.category,
    Building: a.building,
    'Contractor (PRW)': a.subcontractor,
    'Delay (Days)': a.delayDays,
    'Productivity Delta (%)': a.deltaPct !== null ? a.deltaPct : 'Same Day Only',
    Headline: a.title,
    Details: a.detail,
  }));
  const wsAlerts = XLSX.utils.json_to_sheet(
    alertRows.length > 0 ? alertRows : [{ Message: `No active delays on ${targetDate}` }]
  );
  XLSX.utils.book_append_sheet(wb, wsAlerts, 'Delays_Watchlist');

  // Building-Wise Sheets: one dedicated sheet per allowed building/corridor (A01..C09)
  for (const buildingCode of ALLOWED_BUILDINGS) {
    const bReports = sortedAll.filter((r) => r.building === buildingCode);
    const bRows =
      bReports.length > 0
        ? bReports.map((r) => formatMasterRow(r, reports))
        : [
            {
              Date: targetDate,
              Building: buildingCode,
              Status: `No DPR/DLR records logged yet for ${buildingCode}`,
            },
          ];
    const wsBuilding = XLSX.utils.json_to_sheet(bRows);
    XLSX.utils.book_append_sheet(wb, wsBuilding, buildingCode);
  }

  // Optional Sheet: Snag Handover & Punch List
  if (snags.length > 0) {
    const snagRows = snags.map((s) => ({
      'Snag ID': s.snagCode,
      'Building / Corridor': s.building,
      Floor: s.floorLevel,
      Location: s.location,
      Category: s.category,
      Severity: s.severity,
      Status: s.status,
      Issue: s.title,
      'Contractor (PRW)': s.subcontractor,
      'Target Date': s.targetDate,
      'Linked DPR Date': s.linkedDprDate,
      'Signed Off By': s.signedOffBy,
      'Sign-Off Date': s.signedOffAt,
      'Resolution Notes': s.resolutionNotes,
    }));
    const wsSnags = XLSX.utils.json_to_sheet(snagRows);
    XLSX.utils.book_append_sheet(wb, wsSnags, 'Snag_Handover');
  }

  return wb;
}

export function exportReportsToExcel(
  reports: ReportEntry[],
  summary: DashboardSummary,
  buildings: BuildingAnalytics[],
  subcontractors: SubcontractorAnalytics[],
  tradeSummaries: TradeLaborSummary[],
  targetDate: string,
  snags: SnagItem[] = []
): void {
  const wb = buildReportsWorkbook(
    reports,
    summary,
    buildings,
    subcontractors,
    tradeSummaries,
    targetDate,
    snags
  );
  XLSX.writeFile(wb, `SiteLedger_DPR_DLR_${targetDate}.xlsx`);
}

function parseRowsFromSheet(
  rawRows: Array<Record<string, unknown>>,
  ownerId: string,
  fallbackBuilding: string | null,
  prefixIndex: number
): ReportEntry[] {
  const nowIso = new Date().toISOString();
  const fallbackToday = nowIso.slice(0, 10);
  const parsed: ReportEntry[] = [];

  rawRows.forEach((row, index) => {
    const getRaw = (keys: string[]): unknown => {
      for (const k of keys) {
        const matchKey = Object.keys(row).find(
          (rk) => rk.toLowerCase().trim() === k.toLowerCase()
        );
        if (matchKey !== undefined && String(row[matchKey]).trim() !== '') {
          return row[matchKey];
        }
      }
      return '';
    };

    const getStr = (keys: string[], fallback = ''): string => {
      const val = getRaw(keys);
      const s = String(val ?? '').trim();
      return s !== '' ? s : fallback;
    };

    const getNum = (keys: string[], fallback = 0): number => {
      const s = getStr(keys, '');
      const n = Number(s);
      return Number.isFinite(n) && s !== '' ? n : fallback;
    };

    const rawBuilding = getStr(
      ['Building', 'Zone', 'Block', 'Tower', 'Corridor'],
      fallbackBuilding ?? ''
    );
    const building = normalizeBuildingCode(rawBuilding);
    const subcontractor = getStr(
      ['Contractor (PRW)', 'PRW', 'Name of the PRW', 'Subcontractor', 'Contractor', 'Team'],
      ''
    );
    const workPackage = getStr(['Work Package', 'Activity', 'Work', 'Task'], '');
    if (!building || (!subcontractor && !workPackage)) return;

    const rawType = getStr(['Type', 'Report Type', 'ReportType'], 'DLR').toUpperCase();
    const reportType: ReportType = rawType === 'DPR' ? 'DPR' : 'DLR';

    const rawDate = getRaw(['Date', 'Report Date', 'ReportDate']);
    const reportDate = normalizeExcelDate(rawDate, fallbackToday);

    const plannedWorkers = Math.max(
      0,
      Math.round(getNum(['Planned Labours', 'Planned Labor', 'Planned Workers', 'Planned'], 10))
    );
    const actualWorkers = Math.max(
      0,
      Math.round(
        getNum(['Actual Labours', 'Actual Labor', 'Actual Workers', 'Actual'], plannedWorkers)
      )
    );
    const plannedOutput = Math.max(0, getNum(['Planned Output', 'Target Output'], 100));
    const actualOutput = Math.max(0, getNum(['Actual Output', 'Output'], plannedOutput));
    const yesterdayOutput = Math.max(0, getNum(['Yesterday Output', 'Prev Output'], 0));

    const explicitProd = getNum(['Today Productivity (%)', 'Productivity (%)', 'Productivity'], -1);
    const productivityPct =
      explicitProd >= 0 ? explicitProd : calculateProductivityPct(plannedOutput, actualOutput);

    const explicitPrevProd = getNum(['Yesterday Productivity (%)', 'Prev Productivity (%)'], -1);
    const yesterdayProductivityPct =
      explicitPrevProd >= 0
        ? explicitPrevProd
        : yesterdayOutput > 0
        ? calculateProductivityPct(plannedOutput, yesterdayOutput)
        : 0;

    const delayDays = Math.max(0, Math.round(getNum(['Delay (Days)', 'Delay Days', 'Delay'], 0)));
    const status = computeReportStatus(productivityPct, delayDays);

    const rawTrade = getStr(['Trade', 'Discipline'], 'Civil');
    const inferredTrade =
      /grano/i.test(workPackage) && !/grano/i.test(rawTrade) ? 'Grano' : rawTrade;

    parsed.push({
      id: `xls_${Date.now()}_${prefixIndex}_${index}`,
      ownerId,
      reportType,
      reportDate,
      inTime: getStr(['In Time', 'InTime', 'Time In', 'Start Time', 'Shift In'], ''),
      outTime: getStr(['Out Time', 'OutTime', 'Time Out', 'End Time', 'Shift Out'], ''),
      building,
      workPackage: workPackage || 'Site Activity',
      subcontractor: subcontractor || 'General Contractor',
      trade: inferredTrade,
      plannedWorkers,
      actualWorkers,
      plannedOutput,
      actualOutput,
      yesterdayOutput,
      unit: getStr(['Unit', 'UOM'], 'units'),
      productivityPct,
      yesterdayProductivityPct,
      delayDays,
      delayReason: getStr(['Delay Reason', 'Reason', 'Blocker'], ''),
      status,
      notes: getStr(['Notes', 'Remarks'], 'Imported from Excel ledger'),
      rawOcrText: getStr(['Extracted OCR Words', 'OCR Text'], ''),
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  });

  return parsed;
}

export function parseExcelWorkbook(buffer: ArrayBuffer, ownerId: string): ReportEntry[] {
  const wb = XLSX.read(buffer, { type: 'array' });
  if (wb.SheetNames.length === 0) return [];

  // Prefer DPR_DLR_Master if present (contains all rows)
  const masterName = wb.SheetNames.find(
    (name) => name.toLowerCase() === 'dpr_dlr_master'
  );
  if (masterName) {
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[masterName], {
      defval: '',
    });
    return parseRowsFromSheet(rawRows, ownerId, null, 0);
  }

  // Otherwise check building-wise sheets or any generic data sheets (skip summary-only tabs)
  const summarySheetNames = new Set([
    'dashboard',
    'grano_&_labours',
    'building_struggles',
    'subcontractor_ranking',
    'delays_watchlist',
  ]);

  const allParsed: ReportEntry[] = [];
  wb.SheetNames.forEach((sheetName, sheetIdx) => {
    if (summarySheetNames.has(sheetName.toLowerCase())) return;
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], {
      defval: '',
    });
    const fallbackBuilding = normalizeBuildingCode(sheetName);
    const rows = parseRowsFromSheet(rawRows, ownerId, fallbackBuilding, sheetIdx);
    allParsed.push(...rows);
  });

  return allParsed;
}
