import * as XLSX from 'xlsx';
import type { ProgressPhotoEntry, ReportEntry } from '../types/reports';
import { roundToOne } from './analytics';

export interface DprExportOptions {
  /** Filter by specific report date (YYYY-MM-DD), or omit / 'ALL' for all dates */
  targetDate?: string;
  /** Filter by building code, or omit / 'ALL' for all buildings */
  building?: string;
  /** Include only DPR rows, or both DPR + OCR-extracted DLR rows (default: true, includes all extracted reports) */
  includeDlrReports?: boolean;
  /** Optional custom filename without needing caller to compute extension */
  filename?: string;
}

export interface DprSummaryRow {
  Building: string;
  'Contractor (PRW)': string;
  Trade: string;
  'Reports Count': number;
  'Latest Date': string;
  'Planned Labours': number;
  'Actual Labours': number;
  'Planned Output': number;
  'Actual Output': number;
  'Avg Productivity (%)': number;
  'Total Delay (Days)': number;
  'Grid Photos Count': number;
}

function formatPhotoRow(p: ProgressPhotoEntry) {
  const attached: string[] = [];
  if (p.hasLocalBeforeBlob || p.beforeSampleUrl) attached.push('Site/Grid Photo');
  if (p.hasLocalAfterBlob || p.afterSampleUrl) attached.push('After/Follow-up');

  return {
    'Photo Date': p.afterDate || p.beforeDate || '',
    Building: p.building,
    'Floor Level': p.floorLevel || '',
    'Grid / Zone Ref': p.zone || '',
    Title: p.title || '',
    Trade: p.trade || '',
    'Work Package': p.workPackage || '',
    Contractor: p.subcontractor || '',
    'Completion (%)': p.completionPct ?? 0,
    Notes: p.afterCaption || p.beforeCaption || '',
    'Photos Attached': attached.length > 0 ? attached.join(', ') : 'Metadata Only',
    'Has Primary Photo': p.hasLocalBeforeBlob || p.hasLocalAfterBlob || Boolean(p.beforeSampleUrl) || Boolean(p.afterSampleUrl) ? 'Yes' : 'No',
    'Updated At': p.updatedAt ? p.updatedAt.replace('T', ' ').slice(0, 19) : '',
  };
}

function formatExtractedDprRow(r: ReportEntry) {
  return {
    Date: r.reportDate,
    Type: r.reportType,
    Building: r.building,
    'Contractor (PRW)': r.subcontractor,
    Trade: r.trade,
    'Work Package': r.workPackage,
    'In Time': r.inTime ?? '',
    'Out Time': r.outTime ?? '',
    'Planned Labours': r.plannedWorkers,
    'Actual Labours': r.actualWorkers,
    'Planned Output': r.plannedOutput,
    'Actual Output': r.actualOutput,
    Unit: r.unit,
    'Productivity (%)': r.productivityPct,
    Status: r.status,
    'Delay (Days)': r.delayDays,
    'Delay Reason': r.delayReason,
    Notes: r.notes,
    'Raw OCR Text': r.rawOcrText,
    'Updated At': r.updatedAt ? r.updatedAt.replace('T', ' ').slice(0, 19) : '',
  };
}

export function buildDprWorkbook(
  reports: ReportEntry[],
  photos: ProgressPhotoEntry[] = [],
  options: DprExportOptions = {}
): XLSX.WorkBook {
  const {
    targetDate,
    building,
    includeDlrReports = true,
  } = options;

  const filterDate = targetDate && targetDate !== 'ALL' ? targetDate.trim() : '';
  const filterBuilding = building && building !== 'ALL' ? building.trim().toUpperCase() : '';

  const filteredReports = reports
    .filter((r) => {
      if (!includeDlrReports && r.reportType !== 'DPR') return false;
      if (filterDate && r.reportDate !== filterDate) return false;
      if (filterBuilding && r.building.toUpperCase() !== filterBuilding) return false;
      return true;
    })
    .sort((a, b) => {
      if (a.reportDate !== b.reportDate) return a.reportDate < b.reportDate ? 1 : -1;
      if (a.building !== b.building) return a.building.localeCompare(b.building);
      return a.subcontractor.localeCompare(b.subcontractor);
    });

  const filteredPhotos = photos
    .filter((p) => {
      if (filterBuilding && p.building.toUpperCase() !== filterBuilding) return false;
      if (filterDate) {
        const photoDate = p.afterDate || p.beforeDate || '';
        if (photoDate !== filterDate) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.building !== b.building) return a.building.localeCompare(b.building);
      if ((a.floorLevel || '') !== (b.floorLevel || '')) {
        return (a.floorLevel || '').localeCompare(b.floorLevel || '');
      }
      return (a.zone || '').localeCompare(b.zone || '');
    });

  // Count photos by building for rollup sheet
  const photoCountByBuilding = new Map<string, number>();
  for (const p of filteredPhotos) {
    const key = p.building.toUpperCase();
    photoCountByBuilding.set(key, (photoCountByBuilding.get(key) ?? 0) + 1);
  }

  // Sheet 1: 01 - DPR Summary (Building x Contractor x Trade rollup)
  const rollupMap = new Map<
    string,
    {
      building: string;
      contractor: string;
      trade: string;
      count: number;
      latestDate: string;
      plannedWorkers: number;
      actualWorkers: number;
      plannedOutput: number;
      actualOutput: number;
      prodSum: number;
      delayDays: number;
    }
  >();

  for (const r of filteredReports) {
    const bKey = r.building.toUpperCase();
    const cKey = r.subcontractor.trim().toLowerCase();
    const tKey = (r.trade || 'General').trim().toLowerCase();
    const key = `${bKey}::${cKey}::${tKey}`;

    const existing = rollupMap.get(key);
    if (existing) {
      existing.count += 1;
      if (r.reportDate > existing.latestDate) existing.latestDate = r.reportDate;
      existing.plannedWorkers += Number(r.plannedWorkers) || 0;
      existing.actualWorkers += Number(r.actualWorkers) || 0;
      existing.plannedOutput += Number(r.plannedOutput) || 0;
      existing.actualOutput += Number(r.actualOutput) || 0;
      existing.prodSum += Number(r.productivityPct) || 0;
      existing.delayDays += Number(r.delayDays) || 0;
    } else {
      rollupMap.set(key, {
        building: r.building.toUpperCase(),
        contractor: r.subcontractor.trim(),
        trade: (r.trade || 'General').trim(),
        count: 1,
        latestDate: r.reportDate,
        plannedWorkers: Number(r.plannedWorkers) || 0,
        actualWorkers: Number(r.actualWorkers) || 0,
        plannedOutput: Number(r.plannedOutput) || 0,
        actualOutput: Number(r.actualOutput) || 0,
        prodSum: Number(r.productivityPct) || 0,
        delayDays: Number(r.delayDays) || 0,
      });
    }
  }

  const summaryRows: DprSummaryRow[] = Array.from(rollupMap.values())
    .sort((a, b) => {
      if (a.building !== b.building) return a.building.localeCompare(b.building);
      return a.contractor.localeCompare(b.contractor);
    })
    .map((g) => ({
      Building: g.building,
      'Contractor (PRW)': g.contractor,
      Trade: g.trade,
      'Reports Count': g.count,
      'Latest Date': g.latestDate,
      'Planned Labours': g.plannedWorkers,
      'Actual Labours': g.actualWorkers,
      'Planned Output': roundToOne(g.plannedOutput),
      'Actual Output': roundToOne(g.actualOutput),
      'Avg Productivity (%)': g.count > 0 ? roundToOne(g.prodSum / g.count) : 0,
      'Total Delay (Days)': g.delayDays,
      'Grid Photos Count': photoCountByBuilding.get(g.building) ?? 0,
    }));

  const wb = XLSX.utils.book_new();

  const summarySheet = XLSX.utils.json_to_sheet(
    summaryRows.length > 0
      ? summaryRows
      : [
          {
            Building: filterBuilding || 'ALL',
            'Contractor (PRW)': 'No extracted DPR rows match the current filter',
            Trade: '',
            'Reports Count': 0,
            'Latest Date': filterDate || '',
            'Planned Labours': 0,
            'Actual Labours': 0,
            'Planned Output': 0,
            'Actual Output': 0,
            'Avg Productivity (%)': 0,
            'Total Delay (Days)': 0,
            'Grid Photos Count': filteredPhotos.length,
          },
        ]
  );
  summarySheet['!cols'] = [
    { wch: 12 },
    { wch: 28 },
    { wch: 16 },
    { wch: 14 },
    { wch: 12 },
    { wch: 15 },
    { wch: 14 },
    { wch: 15 },
    { wch: 14 },
    { wch: 20 },
    { wch: 18 },
    { wch: 17 },
  ];
  XLSX.utils.book_append_sheet(wb, summarySheet, '01 - DPR Summary');

  // Sheet 2: 02 - DPR Extracted Rows
  const extractedRows = filteredReports.map(formatExtractedDprRow);
  const extractedSheet = XLSX.utils.json_to_sheet(
    extractedRows.length > 0
      ? extractedRows
      : [
          {
            Date: filterDate || '',
            Type: 'DPR',
            Building: filterBuilding || '',
            'Contractor (PRW)': '',
            Trade: '',
            'Work Package': 'No DPR records extracted yet',
            'In Time': '',
            'Out Time': '',
            'Planned Labours': 0,
            'Actual Labours': 0,
            'Planned Output': 0,
            'Actual Output': 0,
            Unit: '',
            'Productivity (%)': 0,
            Status: '',
            'Delay (Days)': 0,
            'Delay Reason': '',
            Notes: '',
            'Raw OCR Text': '',
            'Updated At': '',
          },
        ]
  );
  extractedSheet['!cols'] = [
    { wch: 12 },
    { wch: 7 },
    { wch: 10 },
    { wch: 26 },
    { wch: 14 },
    { wch: 28 },
    { wch: 9 },
    { wch: 9 },
    { wch: 14 },
    { wch: 13 },
    { wch: 14 },
    { wch: 13 },
    { wch: 9 },
    { wch: 16 },
    { wch: 12 },
    { wch: 12 },
    { wch: 24 },
    { wch: 28 },
    { wch: 46 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, extractedSheet, '02 - DPR Extracted Rows');

  // Sheet 3: 03 - Floor & Grid Photos
  const photoRows = filteredPhotos.map(formatPhotoRow);
  const photoSheet = XLSX.utils.json_to_sheet(
    photoRows.length > 0
      ? photoRows
      : [
          {
            'Photo Date': filterDate || '',
            Building: filterBuilding || '',
            'Floor Level': '',
            'Grid / Zone Ref': '',
            Title: 'No floor/grid photos uploaded yet',
            Trade: '',
            'Work Package': '',
            Contractor: '',
            'Completion (%)': 0,
            Notes: '',
            'Photos Attached': '',
            'Has Primary Photo': 'No',
            'Updated At': '',
          },
        ]
  );
  photoSheet['!cols'] = [
    { wch: 12 },
    { wch: 10 },
    { wch: 15 },
    { wch: 16 },
    { wch: 26 },
    { wch: 14 },
    { wch: 24 },
    { wch: 22 },
    { wch: 14 },
    { wch: 30 },
    { wch: 20 },
    { wch: 16 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, photoSheet, '03 - Floor & Grid Photos');

  return wb;
}

export function exportDprExcel(
  reports: ReportEntry[],
  photos: ProgressPhotoEntry[] = [],
  options: DprExportOptions = {}
): string {
  const wb = buildDprWorkbook(reports, photos, options);
  const datePart =
    options.targetDate && options.targetDate !== 'ALL'
      ? options.targetDate
      : new Date().toISOString().slice(0, 10);
  const bldgPart =
    options.building && options.building !== 'ALL' ? `_${options.building.toUpperCase()}` : '';
  const fileName = options.filename
    ? options.filename.endsWith('.xlsx')
      ? options.filename
      : `${options.filename}.xlsx`
    : `DPR_Report_Register${bldgPart}_${datePart}.xlsx`;
  XLSX.writeFile(wb, fileName);
  return fileName;
}
