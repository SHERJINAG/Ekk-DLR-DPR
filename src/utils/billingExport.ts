import * as XLSX from 'xlsx';
import type { AttendanceWorkspaceState, NmrRateEntry } from '../types/attendance';
import type { RabBill } from '../types/rab';
import { round2 } from './attendance';
import { computeMeasurementRowNetQty, computeRabFinancialSummary } from './rab';
import { formatMultiWorkSummary, formatWorkSummary } from './workEntryHelpers';

export interface BillingExportOptions {
  /** Strictly limits every sheet to this contractor ID when provided (e.g., Subcontractor role). */
  contractorId?: string;
  /** Optional report label suffix used in exported filenames (defaults to today's YYYY-MM-DD). */
  dateLabel?: string;
}

function resolveHourlyRate(
  rates: NmrRateEntry[],
  contractorId: string,
  designation: string,
  attendanceDate: string
): number {
  const normDesig = (designation || '').trim().toLowerCase();
  const candidates = rates
    .filter(
      (r) =>
        r.active &&
        r.contractorId === contractorId &&
        r.designation.trim().toLowerCase() === normDesig &&
        (!r.effectiveFrom || r.effectiveFrom <= attendanceDate)
    )
    .sort((a, b) => (b.effectiveFrom || '').localeCompare(a.effectiveFrom || ''));
  return candidates[0]?.hourlyRate ?? 0;
}

function filterBillsByScope(bills: RabBill[], contractorId?: string): RabBill[] {
  if (!contractorId) return bills;
  return bills.filter((b) => b.contractorId === contractorId);
}

/**
 * Builds a dedicated Subcontractor NMR Bills & Labour Wage Log Excel workbook.
 * Strictly excludes RATE contract bills and NEVER includes internal employee records.
 */
export function buildNmrAndLabourWageWorkbook(
  bills: RabBill[],
  attendanceState: AttendanceWorkspaceState,
  options: BillingExportOptions = {}
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const scopeId = options.contractorId?.trim() || undefined;

  const nmrBills = filterBillsByScope(bills, scopeId).filter((b) => (b.billType ?? 'RATE') === 'NMR');
  const contractorMap = new Map(attendanceState.contractors.map((c) => [c.id, c]));
  const labourMap = new Map(attendanceState.labourers.map((l) => [l.id, l]));

  // Sheet 1: NMR Bills Summary
  const summaryRows: Array<Array<string | number>> = [
    ['EKK INFRASTRUCTURE LIMITED — SUBCONTRACTOR NMR BILLS SUMMARY'],
    ['Generated On', options.dateLabel ?? new Date().toISOString().slice(0, 10), 'Scope', scopeId ? contractorMap.get(scopeId)?.name || scopeId : 'All Subcontractors'],
    [],
    [
      'Bill No.',
      'Subcontractor',
      'Building',
      'Floor Level',
      'Work Category',
      'Work Details',
      'Period From',
      'Period To',
      'Approved NMR (INR)',
      'Gross Current (INR)',
      'Retention %',
      'Retention (INR)',
      'GST %',
      'GST (INR)',
      'Advance Recovery',
      'Other Deductions',
      'Net Payable (INR)',
      'Status',
      'Engineer Signed By',
      'Billing Verified By',
    ],
  ];

  const scopedDlrsForSummary = attendanceState.dlrSubmissions.filter(
    (sub) => !scopeId || sub.contractorId === scopeId
  );

  let totalNmrNet = 0;
  for (const bill of nmrBills) {
    const s = computeRabFinancialSummary(bill);
    totalNmrNet = round2(totalNmrNet + s.netPayable);
    const matchingWorks = Array.from(
      new Set(
        scopedDlrsForSummary
          .filter(
            (d) =>
              d.contractorId === bill.contractorId &&
              (!bill.building || d.building === bill.building) &&
              d.attendanceDate >= bill.periodFrom &&
              d.attendanceDate <= bill.periodTo
          )
          .map((d) =>
            d.workSummary ||
            (d.workItems?.length ? formatMultiWorkSummary(d.workItems, d.building) : '') ||
            formatWorkSummary({
              workActivity: d.workActivity,
              workOutputQty: d.workOutputQty,
              workOutputUnit: d.workOutputUnit,
              building: d.building,
              floorLevel: d.floorLevel,
              gridRef: d.gridRef,
              materialShift: d.materialShift,
            })
          )
          .filter(Boolean)
      )
    ).join(' || ');
    summaryRows.push([
      bill.billNumber,
      bill.contractorName,
      bill.building,
      bill.floorLevel || 'All / General',
      bill.workType,
      matchingWorks || '—',
      bill.periodFrom,
      bill.periodTo,
      s.currentDlrAmount,
      s.currentGrossAmount,
      bill.retentionPct,
      s.retentionAmount,
      bill.gstPct,
      s.gstAmount,
      bill.advanceRecovery,
      bill.otherDeductions,
      s.netPayable,
      bill.status,
      bill.engineerSignature ? `${bill.engineerSignature.signedBy} (${bill.engineerSignature.signedAt.slice(0, 10)})` : 'Pending',
      bill.billingVerification ? `${bill.billingVerification.reviewedBy} — ${bill.billingVerification.quantityCheck}` : 'Pending',
    ]);
  }
  if (nmrBills.length === 0) {
    summaryRows.push(['No NMR bills available in this scope.']);
  } else {
    summaryRows.push([]);
    summaryRows.push(['TOTAL NMR BILLS NET PAYABLE (INR)', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', totalNmrNet]);
  }

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [
    { wch: 12 }, { wch: 24 }, { wch: 10 }, { wch: 15 }, { wch: 16 }, { wch: 36 },
    { wch: 12 }, { wch: 12 }, { wch: 18 }, { wch: 18 }, { wch: 12 },
    { wch: 15 }, { wch: 8 }, { wch: 14 }, { wch: 16 }, { wch: 16 },
    { wch: 18 }, { wch: 18 }, { wch: 24 }, { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, '01_NMR_Bills_Summary');

  // Sheet 2: NMR Line Items
  const itemRows: Array<Array<string | number>> = [
    [
      'Bill No.',
      'Subcontractor',
      'Source',
      'Building',
      'Work Type',
      'Description',
      'Unit',
      'Prev Qty',
      'Current Qty',
      'Rate (INR)',
      'Current Amount (INR)',
      'Notes',
    ],
  ];
  for (const bill of nmrBills) {
    for (const it of bill.lineItems ?? []) {
      itemRows.push([
        bill.billNumber,
        bill.contractorName,
        it.sourceType,
        it.building,
        it.workType,
        it.description,
        it.unit,
        it.previousQty,
        it.currentQty,
        it.rate,
        round2(it.currentQty * it.rate),
        it.notes || '',
      ]);
    }
  }
  const wsItems = XLSX.utils.aoa_to_sheet(
    itemRows.length > 1 ? itemRows : [...itemRows, ['No NMR bill line items in this scope.']]
  );
  wsItems['!cols'] = [
    { wch: 12 }, { wch: 22 }, { wch: 12 }, { wch: 10 }, { wch: 15 },
    { wch: 36 }, { wch: 8 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 18 }, { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsItems, '02_NMR_Line_Items');

  // Sheet 3: Separated Labour Wage Log (Strictly Labours — Zero Employees)
  const wageRows: Array<Array<string | number>> = [
    [
      'Date',
      'Session',
      'Building',
      'Floor / Grid',
      'Subcontractor',
      'Labour ID',
      'Labour Name',
      'Trade / Designation',
      'Labour Type',
      'Work Mode',
      'Work Activity',
      'Work (All Details)',
      'In Time',
      'Out Time',
      'Verification Status',
      'DLR Status',
      'Approved Hours',
      'Hourly Rate (INR)',
      'Calculated Wage (INR)',
      'Geofence',
    ],
  ];

  const scopedDlrs = attendanceState.dlrSubmissions.filter(
    (sub) => !scopeId || sub.contractorId === scopeId
  );

  let totalHours = 0;
  let totalWages = 0;

  for (const sub of scopedDlrs) {
    const contractorName = contractorMap.get(sub.contractorId)?.name || sub.contractorId;
    const floorGrid = [sub.floorLevel, sub.gridRef].filter(Boolean).join(' · ') || '—';
    const fullWorkText =
      sub.workSummary ||
      (sub.workItems?.length ? formatMultiWorkSummary(sub.workItems, sub.building) : '') ||
      formatWorkSummary({
        workActivity: sub.workActivity,
        workOutputQty: sub.workOutputQty,
        workOutputUnit: sub.workOutputUnit,
        building: sub.building,
        floorLevel: sub.floorLevel,
        gridRef: sub.gridRef,
        materialShift: sub.materialShift,
      }) ||
      '—';

    for (const labourId of sub.labourIds) {
      const labour = labourMap.get(labourId);
      const effectiveBasis =
        sub.workBillingMode === 'NMR' || sub.workBillingMode === 'RATE'
          ? sub.workBillingMode
          : labour?.billingType === 'NMR' || labour?.billingType === 'RATE'
            ? labour.billingType
            : 'Unassigned';
      // Strictly NMR labours only in NMR workbook
      if (effectiveBasis !== 'NMR') continue;

      const mark = sub.marks?.[labourId];
      const desig = mark?.actualDesignation || labour?.designation || 'General Labour';
      const approvedHours = round2(Math.min(15, mark?.approvedHours ?? 0));
      const hourlyRate = resolveHourlyRate(
        attendanceState.nmrRates,
        sub.contractorId,
        desig,
        sub.attendanceDate
      );
      const wage = round2(approvedHours * hourlyRate);
      totalHours = round2(totalHours + approvedHours);
      totalWages = round2(totalWages + wage);

      wageRows.push([
        sub.attendanceDate,
        sub.session,
        sub.building,
        floorGrid,
        contractorName,
        labour?.labourCode || labourId,
        labour?.name || labourId,
        desig,
        labour?.billingType ?? 'Unassigned',
        sub.workBillingMode ?? 'HR Pending',
        sub.workItems?.length
          ? sub.workItems.map((w) => w.workActivity).filter(Boolean).join(', ')
          : sub.workActivity || '—',
        fullWorkText,
        mark?.inTime || '—',
        mark?.outTime || '—',
        mark?.verificationStatus || 'Pending',
        sub.status,
        approvedHours,
        hourlyRate,
        wage,
        sub.geofenceStatus || '—',
      ]);
    }
  }

  if (wageRows.length === 1) {
    wageRows.push(['No labour attendance or wage records in this scope.']);
  } else {
    wageRows.push([]);
    wageRows.push([
      'TOTAL LABOUR HOURS & CALCULATED WAGES',
      '', '', '', '', '', '', '', '', '', '', '', '', '', '', '',
      totalHours,
      '',
      totalWages,
      '',
    ]);
  }

  const wsWages = XLSX.utils.aoa_to_sheet(wageRows);
  wsWages['!cols'] = [
    { wch: 12 }, { wch: 10 }, { wch: 10 }, { wch: 18 }, { wch: 24 },
    { wch: 12 }, { wch: 22 }, { wch: 20 }, { wch: 11 }, { wch: 10 },
    { wch: 24 }, { wch: 42 }, { wch: 9 }, { wch: 9 }, { wch: 18 }, { wch: 16 },
    { wch: 14 }, { wch: 15 }, { wch: 18 }, { wch: 11 },
  ];
  XLSX.utils.book_append_sheet(wb, wsWages, '03_Labour_Wage_Log');

  return wb;
}

/**
 * Builds a dedicated Subcontractor Rate Sheet Excel workbook.
 * Contains Summary, BOQ/Qty line items, Measurement Sheet (L×B×H − Deductions), and Marked Grids.
 */
export function buildRateSheetWorkbook(
  bills: RabBill[],
  options: BillingExportOptions = {}
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const scopeId = options.contractorId?.trim() || undefined;
  const rateBills = filterBillsByScope(bills, scopeId).filter((b) => (b.billType ?? 'RATE') !== 'NMR');

  // Sheet 1: Rate Sheet Summary
  const summaryRows: Array<Array<string | number>> = [
    ['EKK INFRASTRUCTURE LIMITED — SUBCONTRACTOR RATE SHEETS SUMMARY'],
    ['Generated On', options.dateLabel ?? new Date().toISOString().slice(0, 10), 'Bill Count', rateBills.length],
    [],
    [
      'Bill No.',
      'Subcontractor',
      'Building',
      'Floor Level',
      'Work Category',
      'Period From',
      'Period To',
      'Marked Grids',
      'Gross Current (INR)',
      'Retention (INR)',
      'GST (INR)',
      'Advance Recovery',
      'Other Deductions',
      'Net Payable (INR)',
      'Status',
      'Engineer Digital Sign',
      'Billing Engineer Check',
    ],
  ];

  let totalNet = 0;
  for (const bill of rateBills) {
    const s = computeRabFinancialSummary(bill);
    totalNet = round2(totalNet + s.netPayable);
    summaryRows.push([
      bill.billNumber,
      bill.contractorName,
      bill.building,
      bill.floorLevel || 'All / General',
      bill.workType,
      bill.periodFrom,
      bill.periodTo,
      (bill.markedGrids ?? []).map((g) => g.gridCode).join(', ') || 'None',
      s.currentGrossAmount,
      s.retentionAmount,
      s.gstAmount,
      bill.advanceRecovery,
      bill.otherDeductions,
      s.netPayable,
      bill.status,
      bill.engineerSignature ? `${bill.engineerSignature.signedBy} · ${bill.engineerSignature.signatureHash}` : 'Pending',
      bill.billingVerification ? `${bill.billingVerification.reviewedBy} · ${bill.billingVerification.quantityCheck}` : 'Pending',
    ]);
  }
  if (rateBills.length === 0) {
    summaryRows.push(['No Rate Sheet bills available in this scope.']);
  } else {
    summaryRows.push([]);
    summaryRows.push(['TOTAL RATE SHEETS NET PAYABLE (INR)', '', '', '', '', '', '', '', '', '', '', '', '', totalNet]);
  }

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [
    { wch: 12 }, { wch: 24 }, { wch: 10 }, { wch: 16 }, { wch: 16 },
    { wch: 12 }, { wch: 12 }, { wch: 20 }, { wch: 18 }, { wch: 15 },
    { wch: 14 }, { wch: 16 }, { wch: 16 }, { wch: 18 }, { wch: 18 },
    { wch: 28 }, { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, '01_Rate_Bills_Summary');

  // Sheet 2: BOQ / DPR / Rate Line Items
  const boqRows: Array<Array<string | number>> = [
    [
      'Bill No.',
      'Subcontractor',
      'Source',
      'Building',
      'Work Type',
      'Description',
      'Unit',
      'Prev Qty',
      'Current Qty',
      'Cumulative Qty',
      'Rate (INR)',
      'Current Amount (INR)',
      'Notes',
    ],
  ];
  for (const bill of rateBills) {
    for (const it of bill.lineItems ?? []) {
      boqRows.push([
        bill.billNumber,
        bill.contractorName,
        it.sourceType,
        it.building,
        it.workType,
        it.description,
        it.unit,
        it.previousQty,
        it.currentQty,
        round2(it.previousQty + it.currentQty),
        it.rate,
        round2(it.currentQty * it.rate),
        it.notes || '',
      ]);
    }
  }
  const wsBoq = XLSX.utils.aoa_to_sheet(
    boqRows.length > 1 ? boqRows : [...boqRows, ['No Rate BOQ items in this scope.']]
  );
  wsBoq['!cols'] = [
    { wch: 12 }, { wch: 22 }, { wch: 12 }, { wch: 10 }, { wch: 15 },
    { wch: 36 }, { wch: 8 }, { wch: 10 }, { wch: 12 }, { wch: 14 },
    { wch: 12 }, { wch: 18 }, { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsBoq, '02_Rate_BOQ_Line_Items');

  // Sheet 3: Measurement Sheet
  const msRows: Array<Array<string | number>> = [
    [
      'Bill No.',
      'Subcontractor',
      'Building',
      'Floor Level',
      'Grid Ref',
      'Location / Member',
      'Unit',
      'Nos',
      'Length',
      'Breadth',
      'Height',
      'Deductions',
      'Net Qty',
      'Remarks',
    ],
  ];
  for (const bill of rateBills) {
    for (const m of bill.measurementSheet ?? []) {
      msRows.push([
        bill.billNumber,
        bill.contractorName,
        bill.building,
        m.floorLevel,
        m.gridRef,
        m.locationDesc,
        m.unit,
        m.nos,
        m.length,
        m.breadth,
        m.height,
        m.deductions,
        computeMeasurementRowNetQty(m),
        m.remarks || '',
      ]);
    }
  }
  const wsMs = XLSX.utils.aoa_to_sheet(
    msRows.length > 1 ? msRows : [...msRows, ['No measurement sheet rows in this scope.']]
  );
  wsMs['!cols'] = [
    { wch: 12 }, { wch: 22 }, { wch: 10 }, { wch: 16 }, { wch: 14 },
    { wch: 28 }, { wch: 8 }, { wch: 8 }, { wch: 10 }, { wch: 10 },
    { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 26 },
  ];
  XLSX.utils.book_append_sheet(wb, wsMs, '03_Measurement_Sheet');

  // Sheet 4: Marked Floor Grids
  const gridRows: Array<Array<string>> = [
    ['Bill No.', 'Subcontractor', 'Building', 'Floor Level', 'Work Type', 'Grid Code', 'Notes', 'Marked By', 'Marked At'],
  ];
  for (const bill of rateBills) {
    for (const g of bill.markedGrids ?? []) {
      gridRows.push([
        bill.billNumber,
        bill.contractorName,
        g.building,
        g.floorLevel || bill.floorLevel || 'All / General',
        g.workType,
        g.gridCode,
        g.notes || '',
        g.markedBy,
        g.markedAt,
      ]);
    }
  }
  const wsGrids = XLSX.utils.aoa_to_sheet(
    gridRows.length > 1 ? gridRows : [...gridRows, ['No marked floor grids in this scope.']]
  );
  wsGrids['!cols'] = [
    { wch: 12 }, { wch: 22 }, { wch: 10 }, { wch: 16 }, { wch: 16 },
    { wch: 14 }, { wch: 30 }, { wch: 18 }, { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, wsGrids, '04_Marked_Floor_Grids');

  return wb;
}

export function exportNmrAndLabourWageExcel(
  bills: RabBill[],
  attendanceState: AttendanceWorkspaceState,
  options: BillingExportOptions = {}
): void {
  const dateLabel = options.dateLabel ?? new Date().toISOString().slice(0, 10);
  const wb = buildNmrAndLabourWageWorkbook(bills, attendanceState, { ...options, dateLabel });
  XLSX.writeFile(wb, `EKK_Subcontractor_NMR_Labour_Wages_${dateLabel}.xlsx`);
}

export function exportRateSheetExcel(
  bills: RabBill[],
  options: BillingExportOptions = {}
): void {
  const dateLabel = options.dateLabel ?? new Date().toISOString().slice(0, 10);
  const wb = buildRateSheetWorkbook(bills, { ...options, dateLabel });
  XLSX.writeFile(wb, `EKK_Subcontractor_Rate_Sheets_${dateLabel}.xlsx`);
}

/**
 * Parses latitude and longitude from either a plain "lat, lng" string or a pasted Google Maps URL.
 * Returns null if coordinates cannot be parsed or are outside valid geographic ranges.
 */
export function parseCoordinatesInput(raw: string): { lat: number; lng: number } | null {
  const text = (raw || '').trim();
  if (!text) return null;

  const isValid = (lat: number, lng: number) =>
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180;

  // 1) Google Maps "!3dLAT!4dLNG" exact pin coordinates
  const pinMatch = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(text);
  if (pinMatch) {
    const lat = Number(pinMatch[1]);
    const lng = Number(pinMatch[2]);
    if (isValid(lat, lng)) return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
  }

  // 2) Google Maps "@LAT,LNG" viewport coordinates
  const atMatch = /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/.exec(text);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (isValid(lat, lng)) return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
  }

  // 3) Query params q=LAT,LNG | query=LAT,LNG | ll=LAT,LNG | center=LAT,LNG
  const qMatch = /[?&](?:q|query|ll|center)=(-?\d+(?:\.\d+)?)(?:%2C|,)\s*(-?\d+(?:\.\d+)?)/i.exec(text);
  if (qMatch) {
    const lat = Number(qMatch[1]);
    const lng = Number(qMatch[2]);
    if (isValid(lat, lng)) return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
  }

  // 4) Plain "LAT, LNG" or "LAT LNG"
  const plainMatch = /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/.exec(text);
  if (plainMatch) {
    const lat = Number(plainMatch[1]);
    const lng = Number(plainMatch[2]);
    if (isValid(lat, lng)) return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
  }

  return null;
}
