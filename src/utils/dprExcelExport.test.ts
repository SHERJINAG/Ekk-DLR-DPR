import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import type { ProgressPhotoEntry, ReportEntry } from '../types/reports';
import { buildDprWorkbook } from './dprExcelExport';

const sampleReports: ReportEntry[] = [
  {
    id: 'r1',
    ownerId: 'u1',
    reportType: 'DPR',
    reportDate: '2026-12-20',
    inTime: '08:00',
    outTime: '17:30',
    building: 'A11',
    workPackage: 'Level 2 Slab Concrete',
    subcontractor: 'Apex Concrete',
    trade: 'Concrete',
    plannedWorkers: 20,
    actualWorkers: 18,
    plannedOutput: 100,
    actualOutput: 95,
    yesterdayOutput: 80,
    unit: 'cum',
    productivityPct: 95,
    yesterdayProductivityPct: 80,
    delayDays: 0,
    delayReason: '',
    status: 'On Track',
    notes: 'Pour completed before dusk',
    rawOcrText: 'DPR 20/12/2026 A11 Apex Concrete 18/20 labours 95 cum',
    createdAt: '2026-12-20T18:00:00.000Z',
    updatedAt: '2026-12-20T18:00:00.000Z',
  },
  {
    id: 'r2',
    ownerId: 'u1',
    reportType: 'DPR',
    reportDate: '2026-12-20',
    inTime: '08:00',
    outTime: '18:00',
    building: 'A11',
    workPackage: 'Level 3 Column Shuttering',
    subcontractor: 'Apex Concrete',
    trade: 'Concrete',
    plannedWorkers: 10,
    actualWorkers: 10,
    plannedOutput: 50,
    actualOutput: 45,
    yesterdayOutput: 0,
    unit: 'sqm',
    productivityPct: 90,
    yesterdayProductivityPct: 0,
    delayDays: 1,
    delayReason: 'Crane delay',
    status: 'Delayed',
    notes: 'Shifted shuttering material',
    rawOcrText: 'DPR 20/12/2026 A11 Apex Concrete Column Shuttering 45 sqm',
    createdAt: '2026-12-20T18:10:00.000Z',
    updatedAt: '2026-12-20T18:10:00.000Z',
  },
  {
    id: 'r3',
    ownerId: 'u1',
    reportType: 'DLR',
    reportDate: '2026-12-19',
    inTime: '08:30',
    outTime: '17:00',
    building: 'C02',
    workPackage: 'Grano Screeding',
    subcontractor: 'Deccan Grano',
    trade: 'Grano',
    plannedWorkers: 12,
    actualWorkers: 11,
    plannedOutput: 120,
    actualOutput: 108,
    yesterdayOutput: 0,
    unit: 'sqm',
    productivityPct: 90,
    yesterdayProductivityPct: 0,
    delayDays: 0,
    delayReason: '',
    status: 'On Track',
    notes: 'Bay 1-3',
    rawOcrText: 'DLR 19/12/2026 C02 Deccan Grano 108 sqm',
    createdAt: '2026-12-19T18:00:00.000Z',
    updatedAt: '2026-12-19T18:00:00.000Z',
  },
];

const samplePhotos: ProgressPhotoEntry[] = [
  {
    id: 'gp1',
    ownerId: 'u1',
    title: 'A11 · Level 2 · Grid 3-4/B-C',
    building: 'A11',
    floorLevel: 'Level 2',
    zone: '3-4/B-C',
    trade: 'Concrete',
    subcontractor: 'Apex Concrete',
    workPackage: 'Slab Concrete',
    beforeDate: '2026-12-20',
    afterDate: '2026-12-20',
    beforeCaption: 'Reinforcement & shuttering verified',
    afterCaption: 'Reinforcement & shuttering verified',
    hasLocalBeforeBlob: true,
    hasLocalAfterBlob: false,
    completionPct: 100,
    createdAt: '2026-12-20T12:00:00.000Z',
    updatedAt: '2026-12-20T12:00:00.000Z',
  },
  {
    id: 'gp2',
    ownerId: 'u1',
    title: 'C02 · Ground Floor · Grid 1/A',
    building: 'C02',
    floorLevel: 'Ground Floor',
    zone: '1/A',
    trade: 'Grano',
    subcontractor: 'Deccan Grano',
    workPackage: 'Grano Screeding',
    beforeDate: '2026-12-19',
    afterDate: '2026-12-19',
    beforeCaption: 'Curing started',
    afterCaption: 'Curing started',
    hasLocalBeforeBlob: true,
    hasLocalAfterBlob: false,
    completionPct: 80,
    createdAt: '2026-12-19T15:00:00.000Z',
    updatedAt: '2026-12-19T15:00:00.000Z',
  },
];

test('buildDprWorkbook generates all three dedicated DPR sheets with accurate rollups and photos', () => {
  const wb = buildDprWorkbook(sampleReports, samplePhotos);
  assert.deepEqual(wb.SheetNames, [
    '01 - DPR Summary',
    '02 - DPR Extracted Rows',
    '03 - Floor & Grid Photos',
  ]);

  const summary = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['01 - DPR Summary']);
  assert.equal(summary.length, 2);

  const a11 = summary.find((row) => row.Building === 'A11');
  assert.ok(a11);
  assert.equal(a11['Contractor (PRW)'], 'Apex Concrete');
  assert.equal(a11['Reports Count'], 2);
  assert.equal(a11['Planned Labours'], 30);
  assert.equal(a11['Actual Labours'], 28);
  assert.equal(a11['Planned Output'], 150);
  assert.equal(a11['Actual Output'], 140);
  assert.equal(a11['Avg Productivity (%)'], 92.5);
  assert.equal(a11['Total Delay (Days)'], 1);
  assert.equal(a11['Grid Photos Count'], 1);

  const extracted = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['02 - DPR Extracted Rows']);
  assert.equal(extracted.length, 3);
  assert.equal(extracted[0]['In Time'], '08:00');
  assert.equal(extracted[0]['Out Time'], '17:30');
  assert.ok(String(extracted[0]['Raw OCR Text']).includes('Apex Concrete'));

  const photosSheet = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['03 - Floor & Grid Photos']);
  assert.equal(photosSheet.length, 2);
  assert.equal(photosSheet[0].Building, 'A11');
  assert.equal(photosSheet[0]['Floor Level'], 'Level 2');
  assert.equal(photosSheet[0]['Grid / Zone Ref'], '3-4/B-C');
  assert.equal(photosSheet[0]['Has Primary Photo'], 'Yes');
});

test('buildDprWorkbook filters by building, date, and DPR-only flag', () => {
  const wb = buildDprWorkbook(sampleReports, samplePhotos, {
    building: 'A11',
    targetDate: '2026-12-20',
    includeDlrReports: false,
  });

  const extracted = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['02 - DPR Extracted Rows']);
  assert.equal(extracted.length, 2);
  assert.ok(extracted.every((r) => r.Building === 'A11' && r.Type === 'DPR'));

  const photosSheet = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['03 - Floor & Grid Photos']);
  assert.equal(photosSheet.length, 1);
  assert.equal(photosSheet[0].Building, 'A11');
});

test('buildDprWorkbook gracefully emits empty placeholder rows when no data exists', () => {
  const wb = buildDprWorkbook([], []);
  assert.deepEqual(wb.SheetNames, [
    '01 - DPR Summary',
    '02 - DPR Extracted Rows',
    '03 - Floor & Grid Photos',
  ]);
  const summary = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['01 - DPR Summary']);
  assert.equal(summary.length, 1);
  assert.equal(summary[0]['Reports Count'], 0);
});
