import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { ALLOWED_BUILDINGS, normalizeBuildingCode } from '../constants/buildings';
import {
  calculateProductivityPct,
  computeBuildingAnalytics,
  computeDashboardSummary,
  computeReportStatus,
  computeSubcontractorAnalytics,
  computeTradeLaborSummaries,
} from './analytics';
import { buildReportsWorkbook, parseExcelWorkbook } from './excel';
import { getSampleDxfText } from '../data/seedDrawings';
import { parseDxfString, summarizeDxfForAi } from './dxfParser';
import type { ReportEntry } from '../types/reports';

const sampleReports: ReportEntry[] = [
  {
    id: 'r1',
    ownerId: 'demo',
    reportType: 'DLR',
    reportDate: '2026-12-17',
    inTime: '08:00',
    outTime: '17:30',
    building: 'A11',
    workPackage: 'Level 3 Slab Concrete',
    subcontractor: 'Apex Concrete',
    trade: 'Concrete',
    plannedWorkers: 20,
    actualWorkers: 20,
    plannedOutput: 100,
    actualOutput: 100,
    yesterdayOutput: 0,
    unit: 'm3',
    productivityPct: 100,
    yesterdayProductivityPct: 0,
    delayDays: 0,
    delayReason: '',
    status: 'On Track',
    notes: '',
    rawOcrText: '',
    createdAt: '2026-12-17T17:00:00Z',
    updatedAt: '2026-12-17T17:00:00Z',
  },
  {
    id: 'r2',
    ownerId: 'demo',
    reportDate: '2026-12-18',
    reportType: 'DLR',
    building: 'A11',
    workPackage: 'Level 4 Slab Concrete',
    subcontractor: 'Apex Concrete',
    trade: 'Concrete',
    plannedWorkers: 20,
    actualWorkers: 21,
    plannedOutput: 100,
    actualOutput: 108,
    yesterdayOutput: 0,
    unit: 'm3',
    productivityPct: 108,
    yesterdayProductivityPct: 0,
    delayDays: 0,
    delayReason: '',
    status: 'On Track',
    notes: 'Ahead of schedule',
    rawOcrText: '',
    createdAt: '2026-12-18T17:00:00Z',
    updatedAt: '2026-12-18T17:00:00Z',
  },
  {
    id: 'r3',
    ownerId: 'demo',
    reportType: 'DLR',
    reportDate: '2026-12-17',
    building: 'A02',
    workPackage: 'Column Rebar Tying',
    subcontractor: 'Vanguard Rebar',
    trade: 'Steel Fixing',
    plannedWorkers: 18,
    actualWorkers: 16,
    plannedOutput: 10,
    actualOutput: 9,
    yesterdayOutput: 0,
    unit: 'tons',
    productivityPct: 90,
    yesterdayProductivityPct: 0,
    delayDays: 0,
    delayReason: '',
    status: 'At Risk',
    notes: '',
    rawOcrText: '',
    createdAt: '2026-12-17T17:00:00Z',
    updatedAt: '2026-12-17T17:00:00Z',
  },
  {
    id: 'r4',
    ownerId: 'demo',
    reportType: 'DPR',
    reportDate: '2026-12-18',
    building: 'A02',
    workPackage: 'Column Rebar Tying',
    subcontractor: 'Vanguard Rebar',
    trade: 'Steel Fixing',
    plannedWorkers: 18,
    actualWorkers: 12,
    plannedOutput: 10,
    actualOutput: 6.5,
    yesterdayOutput: 0,
    unit: 'tons',
    productivityPct: 65,
    yesterdayProductivityPct: 0,
    delayDays: 2,
    delayReason: '6 steel fixers absent; crane hoisting congestion',
    status: 'Delayed',
    notes: '',
    rawOcrText: '',
    createdAt: '2026-12-18T17:00:00Z',
    updatedAt: '2026-12-18T17:00:00Z',
  },
  {
    id: 'r5',
    ownerId: 'demo',
    reportType: 'DPR',
    reportDate: '2026-12-18',
    inTime: '07:45',
    outTime: '17:15',
    building: 'C02',
    workPackage: 'Grano Flooring Corridor C02',
    subcontractor: 'Deccan Grano & Floorings',
    trade: 'Grano',
    plannedWorkers: 12,
    actualWorkers: 12,
    plannedOutput: 150,
    actualOutput: 156,
    yesterdayOutput: 0,
    unit: 'sq m',
    productivityPct: 104,
    yesterdayProductivityPct: 0,
    delayDays: 0,
    delayReason: '',
    status: 'On Track',
    notes: 'Grano finish approved',
    rawOcrText: '',
    createdAt: '2026-12-18T17:00:00Z',
    updatedAt: '2026-12-18T17:00:00Z',
  },
];

test('normalizeBuildingCode allows only A01, A02, A04, A11, A13 and C01-C09', () => {
  assert.equal(ALLOWED_BUILDINGS.length, 14);
  assert.equal(normalizeBuildingCode('a11'), 'A11');
  assert.equal(normalizeBuildingCode('Building A-02'), 'A02');
  assert.equal(normalizeBuildingCode('A1'), 'A01');
  assert.equal(normalizeBuildingCode('A13'), 'A13');
  assert.equal(normalizeBuildingCode('Bldg A4'), 'A04');
  assert.equal(normalizeBuildingCode('corridor c01'), 'C01');
  assert.equal(normalizeBuildingCode('C9'), 'C09');
  assert.equal(normalizeBuildingCode('Corridor 5'), 'C05');
  assert.equal(normalizeBuildingCode('Tower A'), null);
  assert.equal(normalizeBuildingCode('A05'), null);
  assert.equal(normalizeBuildingCode('C10'), null);
});

test('normalizeBuildingCode fixes common OCR digit/letter confusions', () => {
  assert.equal(normalizeBuildingCode('AO2'), 'A02');
  assert.equal(normalizeBuildingCode('A1l'), 'A11');
  assert.equal(normalizeBuildingCode('C-O4'), 'C04');
  assert.equal(normalizeBuildingCode('Bldg A-01'), 'A01');
  assert.equal(normalizeBuildingCode('Corridor C0I'), 'C01');
  assert.equal(normalizeBuildingCode('AQ4'), 'A04');
  assert.equal(normalizeBuildingCode('COS'), 'C05');
});

test('calculateProductivityPct computes percentage accurately', () => {
  assert.equal(calculateProductivityPct(100, 108), 108);
  assert.equal(calculateProductivityPct(10, 6.5), 65);
  assert.equal(calculateProductivityPct(0, 5), 100);
  assert.equal(calculateProductivityPct(0, 0), 0);
});

test('computeReportStatus flags delays and struggling productivity', () => {
  assert.equal(computeReportStatus(105, 0), 'On Track');
  assert.equal(computeReportStatus(90, 0), 'At Risk');
  assert.equal(computeReportStatus(78, 0), 'Struggling');
  assert.equal(computeReportStatus(65, 2), 'Delayed');
});

test('computeBuildingAnalytics compares only matched prior-day contractors and leaves single-day buildings null', () => {
  const buildings = computeBuildingAnalytics(sampleReports, '2026-12-18');
  assert.equal(buildings.length, 3);

  const a02 = buildings.find((b) => b.building === 'A02');
  assert.ok(a02);
  assert.equal(a02.health, 'Struggling');
  assert.equal(a02.hasComparison, true);
  assert.equal(a02.todayProductivityPct, 65);
  assert.equal(a02.yesterdayProductivityPct, 90);
  assert.equal(a02.productivityDeltaPct, -25);
  assert.equal(a02.activeDelays, 1);

  const a11 = buildings.find((b) => b.building === 'A11');
  assert.ok(a11);
  assert.equal(a11.health, 'On Track');
  assert.equal(a11.hasComparison, true);
  assert.equal(a11.productivityDeltaPct, 8);

  // Deccan Grano & Floorings in C02 has NO prior-day upload -> no comparison!
  const c02 = buildings.find((b) => b.building === 'C02');
  assert.ok(c02);
  assert.equal(c02.hasComparison, false);
  assert.equal(c02.yesterdayProductivityPct, null);
  assert.equal(c02.productivityDeltaPct, null);
});

test('same-day upload only produces zero comparison across summary, buildings, and contractors', () => {
  const singleDayOnly = sampleReports.filter((r) => r.reportDate === '2026-12-18');
  const summary = computeDashboardSummary(singleDayOnly, '2026-12-18');
  const subs = computeSubcontractorAnalytics(singleDayOnly, '2026-12-18');
  const bldgs = computeBuildingAnalytics(singleDayOnly, '2026-12-18');

  assert.equal(summary.hasComparison, false);
  assert.equal(summary.matchedContractorsCount, 0);
  assert.equal(summary.avgProductivityYesterday, null);
  assert.equal(summary.productivityDeltaPct, null);
  assert.equal(summary.yesterdayActualWorkers, null);
  assert.equal(summary.workerDeltaPct, null);

  for (const s of subs) {
    assert.equal(s.hasComparison, false);
    assert.equal(s.yesterdayProductivityPct, null);
    assert.equal(s.productivityDeltaPct, null);
  }
  for (const b of bldgs) {
    assert.equal(b.hasComparison, false);
    assert.equal(b.yesterdayProductivityPct, null);
    assert.equal(b.productivityDeltaPct, null);
  }
});

test('computeSubcontractorAnalytics ranks best and lowest productivity teams with strict prior-day match', () => {
  const subs = computeSubcontractorAnalytics(sampleReports, '2026-12-18');
  assert.equal(subs[0].subcontractor, 'Apex Concrete');
  assert.equal(subs[0].performanceTier, 'Top Performing');
  assert.equal(subs[0].hasComparison, true);
  assert.equal(subs[2].subcontractor, 'Vanguard Rebar');
  assert.equal(subs[2].performanceTier, 'Low Productivity');
  assert.equal(subs[2].productivityDeltaPct, -25);
});

test('computeTradeLaborSummaries highlights Grano and sums labours', () => {
  const trades = computeTradeLaborSummaries(sampleReports, '2026-12-18');
  assert.equal(trades[0].trade, 'Grano');
  assert.equal(trades[0].actualWorkers, 12);
  assert.equal(trades[0].plannedWorkers, 12);
  assert.deepEqual(trades[0].buildings, ['C02']);
});

test('computeDashboardSummary highlights delays and matched comparison metrics', () => {
  const summary = computeDashboardSummary(sampleReports, '2026-12-18');
  assert.equal(summary.totalActualWorkers, 45);
  assert.equal(summary.yesterdayActualWorkers, 36); // only Apex (20) + Vanguard (16) matched on 17th
  assert.equal(summary.matchedContractorsCount, 2);
  assert.equal(summary.hasComparison, true);
  assert.equal(summary.activeDelayCount, 1);
  assert.equal(summary.strugglingBuildingCount, 1);
  assert.equal(summary.lowProductivitySubcontractorCount, 1);
  assert.equal(summary.topSubcontractor?.subcontractor, 'Apex Concrete');
  assert.equal(summary.lowestSubcontractor?.subcontractor, 'Vanguard Rebar');
  assert.ok(summary.alerts.length >= 1);
  assert.equal(summary.alerts[0].severity, 'critical');
});

test('buildReportsWorkbook exports Dashboard, Grano_&_Labours, Master, Ranking, Watchlist, and all 14 building sheets', () => {
  const targetDate = '2026-12-18';
  const summary = computeDashboardSummary(sampleReports, targetDate);
  const bldgs = computeBuildingAnalytics(sampleReports, targetDate);
  const subs = computeSubcontractorAnalytics(sampleReports, targetDate);
  const trades = computeTradeLaborSummaries(sampleReports, targetDate);

  const wb = buildReportsWorkbook(sampleReports, summary, bldgs, subs, trades, targetDate);

  assert.ok(wb.SheetNames.includes('Dashboard'));
  assert.ok(wb.SheetNames.includes('Grano_&_Labours'));
  assert.ok(wb.SheetNames.includes('DPR_DLR_Master'));
  assert.ok(wb.SheetNames.includes('Subcontractor_Ranking'));
  assert.ok(wb.SheetNames.includes('Delays_Watchlist'));

  for (const code of ALLOWED_BUILDINGS) {
    assert.ok(wb.SheetNames.includes(code), `Missing building sheet ${code}`);
  }

  // Round-trip Excel write -> parse preserves dates, PRW contractor, Grano, and building
  const outBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const imported = parseExcelWorkbook(outBuf, 'demo');
  assert.equal(imported.length, sampleReports.length);
  const granoImported = imported.find((r) => r.trade === 'Grano');
  assert.ok(granoImported);
  assert.equal(granoImported.subcontractor, 'Deccan Grano & Floorings');
  assert.equal(granoImported.reportDate, '2026-12-18');
  assert.equal(granoImported.inTime, '07:45');
  assert.equal(granoImported.outTime, '17:15');
  assert.equal(granoImported.building, 'C02');
});

test('parseDxfString extracts layers, vector entities, bounds, and AI summary from sample CAD drawings', () => {
  const s1Text = getSampleDxfText('sample_dwg_a11_s1');
  assert.ok(s1Text, 'Missing sample structural DXF');
  const parsedS1 = parseDxfString(s1Text);
  assert.ok(parsedS1.layers.length >= 3, 'Expected multiple CAD layers');
  assert.ok(parsedS1.entities.length >= 10, 'Expected multiple vector entities');
  assert.ok(parsedS1.bounds.maxX > parsedS1.bounds.minX, 'Expected valid X bounds');
  assert.ok(parsedS1.bounds.maxY > parsedS1.bounds.minY, 'Expected valid Y bounds');
  assert.ok(parsedS1.entities.some((e) => e.type === 'TEXT'), 'Expected TEXT entities');
  assert.ok(parsedS1.entities.some((e) => e.type === 'LINE'), 'Expected LINE entities');
  assert.ok(parsedS1.entities.some((e) => e.type === 'POLYLINE'), 'Expected POLYLINE entities');

  const summary = summarizeDxfForAi(parsedS1);
  assert.ok(summary.includes('S-A11-101') || summary.includes('Layers'), 'Expected readable DXF AI summary');

  const a1Text = getSampleDxfText('sample_dwg_c02_a1');
  assert.ok(a1Text, 'Missing sample architectural DXF');
  const parsedA1 = parseDxfString(a1Text);
  assert.ok(parsedA1.layers.length >= 3);
  assert.ok(parsedA1.entities.some((e) => e.type === 'SOLID' || e.type === 'POLYLINE'));
  assert.ok(Object.keys(parsedA1.entityCountsByLayer).length >= 3);
});

test('parseDxfString parses large DXF quickly and trims stray outlier coordinates', () => {
  const chunks: string[] = ['0\nSECTION\n2\nENTITIES\n'];
  for (let i = 0; i < 4000; i++) {
    const x = (i % 100) * 10;
    const y = Math.floor(i / 100) * 10;
    chunks.push(`0\nLINE\n8\nS-GRID\n10\n${x}\n20\n${y}\n11\n${x + 10}\n21\n${y}\n`);
  }
  // Add one stray far-away marker that would normally ruin auto-fit framing
  chunks.push('0\nLINE\n8\nOUTLIER\n10\n500000\n20\n500000\n11\n500010\n21\n500010\n');
  chunks.push('0\nENDSEC\n0\nEOF\n');
  const dxfText = chunks.join('');

  const t0 = Date.now();
  const parsed = parseDxfString(dxfText);
  const elapsedMs = Date.now() - t0;

  assert.equal(parsed.entities.length, 4001);
  assert.ok(elapsedMs < 1500, `Expected fast parse under 1500ms, got ${elapsedMs}ms`);
  assert.ok(parsed.bounds.maxX < 5000, `Expected outlier trimmed from bounds, got maxX=${parsed.bounds.maxX}`);
  assert.ok(parsed.bounds.maxY < 5000, `Expected outlier trimmed from bounds, got maxY=${parsed.bounds.maxY}`);
});
