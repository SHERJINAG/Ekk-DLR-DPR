import type {
  BuildingAnalytics,
  DashboardSummary,
  HighlightedAlert,
  ReportEntry,
  ReportStatus,
  SubcontractorAnalytics,
  TradeLaborSummary,
} from '../types/reports';

export function roundToOne(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

export function normalizeContractorKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function calculateProductivityPct(plannedOutput: number, actualOutput: number): number {
  if (plannedOutput <= 0) {
    return actualOutput > 0 ? 100 : 0;
  }
  return roundToOne((actualOutput / plannedOutput) * 100);
}

export function computeReportStatus(productivityPct: number, delayDays: number): ReportStatus {
  if (delayDays >= 2 || productivityPct < 70) {
    return 'Delayed';
  }
  if (delayDays === 1 || productivityPct < 85) {
    return 'Struggling';
  }
  if (productivityPct < 95) {
    return 'At Risk';
  }
  return 'On Track';
}

export function getLatestReportDate(reports: ReportEntry[]): string {
  if (reports.length === 0) {
    return new Date().toISOString().slice(0, 10);
  }
  const sortedDates = [...new Set(reports.map((r) => r.reportDate))].sort();
  return sortedDates[sortedDates.length - 1];
}

export function getPreviousDate(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return dateStr;
  }
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function computeBuildingAnalytics(
  reports: ReportEntry[],
  targetDate: string
): BuildingAnalytics[] {
  const dayReports = reports.filter((r) => r.reportDate === targetDate);
  const prevDate = getPreviousDate(targetDate);
  const prevDayReports = reports.filter((r) => r.reportDate === prevDate);

  const byBuilding = new Map<string, ReportEntry[]>();
  for (const report of dayReports) {
    const key = report.building.trim() || 'A11';
    const list = byBuilding.get(key) ?? [];
    list.push(report);
    byBuilding.set(key, list);
  }

  const results: BuildingAnalytics[] = [];

  for (const [building, items] of byBuilding.entries()) {
    const plannedWorkers = items.reduce((sum, r) => sum + r.plannedWorkers, 0);
    const actualWorkers = items.reduce((sum, r) => sum + r.actualWorkers, 0);

    const todayProductivityPct = roundToOne(
      items.reduce((sum, r) => sum + r.productivityPct, 0) / items.length
    );

    // Compare strictly when the SAME contractor(s) have reports uploaded on the previous day.
    const todayContractors = new Set(items.map((r) => normalizeContractorKey(r.subcontractor)));
    const matchedPrevBuildingItems = prevDayReports.filter(
      (r) =>
        r.building.trim() === building &&
        todayContractors.has(normalizeContractorKey(r.subcontractor))
    );
    const matchedPrevContractorItems =
      matchedPrevBuildingItems.length > 0
        ? matchedPrevBuildingItems
        : prevDayReports.filter((r) =>
            todayContractors.has(normalizeContractorKey(r.subcontractor))
          );

    const hasComparison = matchedPrevContractorItems.length > 0;
    const yesterdayProductivityPct = hasComparison
      ? roundToOne(
          matchedPrevContractorItems.reduce((sum, r) => sum + r.productivityPct, 0) /
            matchedPrevContractorItems.length
        )
      : null;

    const productivityDeltaPct =
      yesterdayProductivityPct !== null
        ? roundToOne(todayProductivityPct - yesterdayProductivityPct)
        : null;

    const activeDelays = items.filter((r) => r.delayDays > 0 || r.status === 'Delayed').length;
    const totalDelayDays = items.reduce((sum, r) => sum + r.delayDays, 0);

    const strugglingWorks = items
      .filter((r) => {
        if (r.status === 'Delayed' || r.status === 'Struggling' || r.productivityPct < 85) {
          return true;
        }
        const prevSubItems = prevDayReports.filter(
          (p) => normalizeContractorKey(p.subcontractor) === normalizeContractorKey(r.subcontractor)
        );
        if (prevSubItems.length > 0) {
          const prevSubAvg =
            prevSubItems.reduce((s, p) => s + p.productivityPct, 0) / prevSubItems.length;
          return r.productivityPct - prevSubAvg <= -10;
        }
        return false;
      })
      .map((r) => `${r.workPackage} (${r.productivityPct}%)`);

    const subScores = new Map<string, number[]>();
    for (const item of items) {
      const arr = subScores.get(item.subcontractor) ?? [];
      arr.push(item.productivityPct);
      subScores.set(item.subcontractor, arr);
    }

    const subAverages = [...subScores.entries()].map(([name, vals]) => ({
      name,
      avg: vals.reduce((a, b) => a + b, 0) / vals.length,
    }));
    subAverages.sort((a, b) => b.avg - a.avg);

    const topSubcontractor = subAverages[0]?.name ?? 'N/A';
    const weakestSubcontractor = subAverages[subAverages.length - 1]?.name ?? 'N/A';

    let health: BuildingAnalytics['health'] = 'On Track';
    if (
      activeDelays > 0 ||
      todayProductivityPct < 80 ||
      (productivityDeltaPct !== null && productivityDeltaPct <= -12)
    ) {
      health = 'Struggling';
    } else if (
      strugglingWorks.length > 0 ||
      todayProductivityPct < 92 ||
      (productivityDeltaPct !== null && productivityDeltaPct <= -5)
    ) {
      health = 'At Risk';
    }

    results.push({
      building,
      reportCount: items.length,
      plannedWorkers,
      actualWorkers,
      todayProductivityPct,
      yesterdayProductivityPct,
      productivityDeltaPct,
      hasComparison,
      activeDelays,
      totalDelayDays,
      strugglingWorks,
      topSubcontractor,
      weakestSubcontractor,
      health,
    });
  }

  return results.sort((a, b) => a.todayProductivityPct - b.todayProductivityPct);
}

export function computeSubcontractorAnalytics(
  reports: ReportEntry[],
  targetDate: string
): SubcontractorAnalytics[] {
  const dayReports = reports.filter((r) => r.reportDate === targetDate);
  const prevDate = getPreviousDate(targetDate);
  const prevDayReports = reports.filter((r) => r.reportDate === prevDate);

  const bySub = new Map<string, { displayName: string; items: ReportEntry[] }>();
  for (const report of dayReports) {
    const displayName = report.subcontractor.trim() || 'Unspecified Contractor';
    const key = normalizeContractorKey(displayName);
    const group = bySub.get(key) ?? { displayName, items: [] };
    group.items.push(report);
    bySub.set(key, group);
  }

  const results: SubcontractorAnalytics[] = [];

  for (const [subKey, { displayName, items }] of bySub.entries()) {
    const plannedWorkers = items.reduce((sum, r) => sum + r.plannedWorkers, 0);
    const actualWorkers = items.reduce((sum, r) => sum + r.actualWorkers, 0);
    const attendancePct =
      plannedWorkers > 0 ? roundToOne((actualWorkers / plannedWorkers) * 100) : 100;

    const todayProductivityPct = roundToOne(
      items.reduce((sum, r) => sum + r.productivityPct, 0) / items.length
    );

    // Strictly match the SAME contractor on the previous day.
    const prevItems = prevDayReports.filter(
      (r) => normalizeContractorKey(r.subcontractor) === subKey
    );

    const hasComparison = prevItems.length > 0;
    const yesterdayProductivityPct = hasComparison
      ? roundToOne(prevItems.reduce((sum, r) => sum + r.productivityPct, 0) / prevItems.length)
      : null;

    const productivityDeltaPct =
      yesterdayProductivityPct !== null
        ? roundToOne(todayProductivityPct - yesterdayProductivityPct)
        : null;

    const yesterdayActualWorkers = hasComparison
      ? prevItems.reduce((sum, r) => sum + r.actualWorkers, 0)
      : null;

    const workerDeltaPct =
      yesterdayActualWorkers !== null && yesterdayActualWorkers > 0
        ? roundToOne(((actualWorkers - yesterdayActualWorkers) / yesterdayActualWorkers) * 100)
        : null;

    const delayDays = items.reduce((sum, r) => sum + r.delayDays, 0);
    const delayCount = items.filter((r) => r.delayDays > 0 || r.status === 'Delayed').length;

    let performanceTier: SubcontractorAnalytics['performanceTier'] = 'Nominal';
    if (todayProductivityPct >= 95 && delayCount === 0) {
      performanceTier = 'Top Performing';
    } else if (
      todayProductivityPct < 80 ||
      delayCount > 0 ||
      (productivityDeltaPct !== null && productivityDeltaPct <= -12)
    ) {
      performanceTier = 'Low Productivity';
    }

    results.push({
      subcontractor: displayName,
      trade: [...new Set(items.map((r) => r.trade.trim() || 'General'))].join(', '),
      buildings: [...new Set(items.map((r) => r.building))],
      plannedWorkers,
      actualWorkers,
      yesterdayActualWorkers,
      workerDeltaPct,
      attendancePct,
      todayProductivityPct,
      yesterdayProductivityPct,
      productivityDeltaPct,
      hasComparison,
      delayDays,
      delayCount,
      performanceTier,
    });
  }

  return results.sort((a, b) => b.todayProductivityPct - a.todayProductivityPct);
}

export function computeTradeLaborSummaries(
  reports: ReportEntry[],
  targetDate: string
): TradeLaborSummary[] {
  const dayReports = reports.filter((r) => r.reportDate === targetDate);
  const byTrade = new Map<string, { displayName: string; items: ReportEntry[] }>();

  for (const r of dayReports) {
    const displayName = r.trade.trim() || 'General';
    const key = displayName.toLowerCase();
    const bucket = byTrade.get(key) ?? { displayName, items: [] };
    bucket.items.push(r);
    byTrade.set(key, bucket);
  }

  const summaries: TradeLaborSummary[] = [];
  for (const { displayName, items } of byTrade.values()) {
    summaries.push({
      trade: displayName,
      buildings: [...new Set(items.map((r) => r.building))],
      contractors: [...new Set(items.map((r) => r.subcontractor))],
      plannedWorkers: items.reduce((s, r) => s + r.plannedWorkers, 0),
      actualWorkers: items.reduce((s, r) => s + r.actualWorkers, 0),
      totalPlannedOutput: roundToOne(items.reduce((s, r) => s + r.plannedOutput, 0)),
      totalActualOutput: roundToOne(items.reduce((s, r) => s + r.actualOutput, 0)),
      avgProductivityPct: roundToOne(
        items.reduce((s, r) => s + r.productivityPct, 0) / items.length
      ),
      delayDays: items.reduce((s, r) => s + r.delayDays, 0),
    });
  }

  // Keep Grano at the top if present, otherwise sort by actual labour headcount descending
  return summaries.sort((a, b) => {
    const aIsGrano = a.trade.toLowerCase().includes('grano') ? 1 : 0;
    const bIsGrano = b.trade.toLowerCase().includes('grano') ? 1 : 0;
    if (aIsGrano !== bIsGrano) return bIsGrano - aIsGrano;
    return b.actualWorkers - a.actualWorkers;
  });
}

export function computeDashboardSummary(
  reports: ReportEntry[],
  targetDate: string
): DashboardSummary {
  const dayReports = reports.filter((r) => r.reportDate === targetDate);
  const prevDate = getPreviousDate(targetDate);
  const prevReports = reports.filter((r) => r.reportDate === prevDate);

  const totalPlannedWorkers = dayReports.reduce((sum, r) => sum + r.plannedWorkers, 0);
  const totalActualWorkers = dayReports.reduce((sum, r) => sum + r.actualWorkers, 0);

  const avgProductivityToday =
    dayReports.length > 0
      ? roundToOne(dayReports.reduce((sum, r) => sum + r.productivityPct, 0) / dayReports.length)
      : 0;

  const buildings = computeBuildingAnalytics(reports, targetDate);
  const subcontractors = computeSubcontractorAnalytics(reports, targetDate);

  // Comparison ONLY happens across the SAME contractors that also have records on the previous day.
  const matchedSubs = subcontractors.filter((s) => s.hasComparison);
  const matchedContractorsCount = matchedSubs.length;
  const hasComparison = matchedContractorsCount > 0;

  const matchedTodayKeys = new Set(
    matchedSubs.map((s) => normalizeContractorKey(s.subcontractor))
  );
  const matchedTodayReports = dayReports.filter((r) =>
    matchedTodayKeys.has(normalizeContractorKey(r.subcontractor))
  );
  const matchedPrevReports = prevReports.filter((r) =>
    matchedTodayKeys.has(normalizeContractorKey(r.subcontractor))
  );

  const yesterdayActualWorkers = hasComparison
    ? matchedPrevReports.reduce((sum, r) => sum + r.actualWorkers, 0)
    : null;
  const matchedTodayWorkers = matchedTodayReports.reduce((sum, r) => sum + r.actualWorkers, 0);

  const workerDeltaPct =
    hasComparison && yesterdayActualWorkers !== null && yesterdayActualWorkers > 0
      ? roundToOne(((matchedTodayWorkers - yesterdayActualWorkers) / yesterdayActualWorkers) * 100)
      : null;

  const avgProductivityYesterday =
    hasComparison && matchedPrevReports.length > 0
      ? roundToOne(
          matchedPrevReports.reduce((sum, r) => sum + r.productivityPct, 0) /
            matchedPrevReports.length
        )
      : null;

  const matchedTodayAvgProd =
    hasComparison && matchedTodayReports.length > 0
      ? roundToOne(
          matchedTodayReports.reduce((sum, r) => sum + r.productivityPct, 0) /
            matchedTodayReports.length
        )
      : null;

  const productivityDeltaPct =
    matchedTodayAvgProd !== null && avgProductivityYesterday !== null
      ? roundToOne(matchedTodayAvgProd - avgProductivityYesterday)
      : null;

  const activeDelayCount = dayReports.filter(
    (r) => r.delayDays > 0 || r.status === 'Delayed'
  ).length;
  const totalDelayDays = dayReports.reduce((sum, r) => sum + r.delayDays, 0);

  const subByKey = new Map(
    subcontractors.map((s) => [normalizeContractorKey(s.subcontractor), s])
  );

  const alerts: HighlightedAlert[] = [];

  for (const report of dayReports) {
    const subMetric = subByKey.get(normalizeContractorKey(report.subcontractor));
    const delta =
      subMetric && subMetric.yesterdayProductivityPct !== null
        ? roundToOne(report.productivityPct - subMetric.yesterdayProductivityPct)
        : null;

    if (report.delayDays > 0 || report.status === 'Delayed') {
      const deltaPart =
        delta !== null
          ? ` (${delta >= 0 ? '+' : ''}${delta}% vs yesterday)`
          : ' (same-day log)';
      alerts.push({
        id: `delay-${report.id}`,
        severity: report.delayDays >= 2 || report.productivityPct < 75 ? 'critical' : 'warning',
        category: 'Delay',
        title: `${report.building}: ${report.workPackage} delayed (${report.delayDays}d)`,
        detail:
          report.delayReason ||
          `${report.subcontractor} at ${report.productivityPct}% productivity${deltaPart}.`,
        building: report.building,
        subcontractor: report.subcontractor,
        deltaPct: delta,
        delayDays: report.delayDays,
      });
    } else if (report.productivityPct < 80 || (delta !== null && delta <= -10)) {
      const deltaPart = delta !== null ? ` (${delta}% vs yesterday)` : '';
      alerts.push({
        id: `prod-${report.id}`,
        severity:
          report.productivityPct < 70 || (delta !== null && delta <= -15)
            ? 'critical'
            : 'warning',
        category: 'Low Productivity',
        title: `${report.subcontractor} low productivity in ${report.building}`,
        detail: `${report.workPackage} output at ${report.productivityPct}%${deltaPart}.`,
        building: report.building,
        subcontractor: report.subcontractor,
        deltaPct: delta,
        delayDays: report.delayDays,
      });
    }
  }

  for (const b of buildings) {
    if (b.health === 'Struggling' && !alerts.some((a) => a.building === b.building)) {
      const deltaPart =
        b.productivityDeltaPct !== null ? ` (${b.productivityDeltaPct}% vs yesterday)` : '';
      alerts.push({
        id: `bldg-${b.building}`,
        severity: 'critical',
        category: 'Building Struggle',
        title: `${b.building} works struggling overall`,
        detail: `Average productivity ${b.todayProductivityPct}%${deltaPart}.`,
        building: b.building,
        subcontractor: b.weakestSubcontractor,
        deltaPct: b.productivityDeltaPct,
        delayDays: b.totalDelayDays,
      });
    }
  }

  alerts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
    if (b.delayDays !== a.delayDays) return b.delayDays - a.delayDays;
    return (a.deltaPct ?? 0) - (b.deltaPct ?? 0);
  });

  const topSubcontractor = subcontractors[0] ?? null;
  const lowestSubcontractor =
    subcontractors.length > 0 ? subcontractors[subcontractors.length - 1] : null;

  return {
    targetDate,
    totalReportsToday: dayReports.length,
    totalPlannedWorkers,
    totalActualWorkers,
    yesterdayActualWorkers,
    workerDeltaPct,
    avgProductivityToday,
    avgProductivityYesterday,
    productivityDeltaPct,
    hasComparison,
    matchedContractorsCount,
    activeDelayCount,
    totalDelayDays,
    strugglingBuildingCount: buildings.filter((b) => b.health !== 'On Track').length,
    lowProductivitySubcontractorCount: subcontractors.filter(
      (s) => s.performanceTier === 'Low Productivity'
    ).length,
    topSubcontractor,
    lowestSubcontractor,
    alerts,
  };
}
