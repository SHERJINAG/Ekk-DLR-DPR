import { jsPDF } from 'jspdf';
import autoTablePkg from 'jspdf-autotable';
const autoTable =
  typeof autoTablePkg === 'function'
    ? autoTablePkg
    : ((autoTablePkg as unknown as { default?: typeof autoTablePkg }).default ?? autoTablePkg);
import type { AllowedBuilding } from '../constants/buildings';
import type { AttendanceWorkspaceState, DlrSubmission } from '../types/attendance';
import {
  computeNmrRows,
  getSubmissionFloorGridText,
  getSubmissionWorkText,
  resolveEffectiveBillingMode,
  round2,
} from './attendance';
import { formatLocalDateTimeFromIso } from './shiftPhotoTime';

export interface DlrPdfExportOptions {
  contractorId?: string;
  allowedBuildings?: AllowedBuilding[];
  generatedBy?: string;
  title?: string;
}

/**
 * Generates a formatted jsPDF document summarizing the Daily Labour Report (DLR)
 * for a given attendance date, including KPI strip, contractor/building rollup,
 * labourer attendance detail table, and approval signature blocks.
 */
export function buildDlrSummaryPdf(
  state: AttendanceWorkspaceState,
  targetDate: string,
  options: DlrPdfExportOptions = {}
): jsPDF {
  const { contractorId, allowedBuildings, generatedBy } = options;
  const buildingSet =
    allowedBuildings && allowedBuildings.length > 0 ? new Set(allowedBuildings) : null;

  const scopedSubs = state.dlrSubmissions.filter((s) => {
    if (s.attendanceDate !== targetDate || s.status === 'Rejected') return false;
    if (contractorId && s.contractorId !== contractorId) return false;
    if (buildingSet && !buildingSet.has(s.building)) return false;
    return true;
  });
  const scopedContractors = state.contractors.filter(
    (c) => !contractorId || c.id === contractorId
  );
  const scopedLabourers = state.labourers.filter(
    (l) => !contractorId || l.contractorId === contractorId
  );
  const scopedState: AttendanceWorkspaceState = {
    ...state,
    contractors: scopedContractors,
    labourers: scopedLabourers,
    dlrSubmissions: scopedSubs,
  };

  const rows = computeNmrRows(scopedState, targetDate);
  const contractorMap = new Map(state.contractors.map((c) => [c.id, c.name]));
  const shiftMap = new Map(state.shifts.map((s) => [s.id, s.name]));
  const labourMap = new Map(state.labourers.map((l) => [l.id, l]));

  const skilled = rows.filter((r) => r.category === 'Skilled').length;
  const semiSkilled = rows.filter((r) => r.category === 'Semi-skilled').length;
  const unskilled = rows.filter((r) => r.category === 'Unskilled').length;
  const totalPresent = rows.length;
  const totalHours = round2(rows.reduce((sum, r) => sum + r.approvedHours, 0));
  const nmrCount = rows.filter((r) => r.billingType === 'NMR').length;
  const rateCount = rows.filter((r) => r.billingType === 'RATE').length;
  const hrApprovedSubs = scopedSubs.filter((s) => s.status === 'HR Approved').length;
  const verifiedSubs = scopedSubs.filter((s) => s.status === 'Verified').length;
  const pendingSubs = scopedSubs.filter((s) => s.status === 'Submitted').length;

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;

  // Header Banner
  doc.setFillColor(11, 18, 32); // #0b1220
  doc.rect(0, 0, pageW, 24, 'F');
  doc.setFillColor(200, 30, 30); // #c81e1e accent bar
  doc.rect(0, 24, pageW, 1.5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(options.title || 'DAILY LABOUR REPORT (DLR) SUMMARY', margin, 10);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  const projectLabel = state.geofence.projectName || 'Construction Site';
  const scopeLabel = contractorId
    ? `Contractor: ${contractorMap.get(contractorId) ?? contractorId}`
    : 'Scope: All Contractors';
  const bldgLabel = buildingSet
    ? `Buildings: ${Array.from(buildingSet).join(', ')}`
    : 'Buildings: All Active';
  doc.text(`${projectLabel}  |  ${scopeLabel}  |  ${bldgLabel}`, margin, 16);
  doc.text(
    `Generated: ${formatLocalDateTimeFromIso(new Date().toISOString())}${generatedBy ? `  |  By: ${generatedBy}` : ''}`,
    margin,
    21
  );

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`DATE: ${targetDate}`, pageW - margin, 11, { align: 'right' });
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(148, 163, 184);
  doc.text(
    `HR Approved: ${hrApprovedSubs}  |  Verified: ${verifiedSubs}  |  Submitted: ${pendingSubs}`,
    pageW - margin,
    18,
    { align: 'right' }
  );

  // KPI Strip
  const kpis = [
    { label: 'TOTAL PRESENT', value: String(totalPresent), accent: [15, 23, 42] as [number, number, number] },
    { label: 'SKILLED', value: String(skilled), accent: [29, 78, 216] as [number, number, number] },
    { label: 'SEMI-SKILLED', value: String(semiSkilled), accent: [109, 40, 217] as [number, number, number] },
    { label: 'UNSKILLED', value: String(unskilled), accent: [180, 83, 9] as [number, number, number] },
    { label: 'TOTAL HOURS', value: `${totalHours}h`, accent: [5, 150, 105] as [number, number, number] },
    { label: 'NMR / RATE', value: `${nmrCount} / ${rateCount}`, accent: [15, 118, 110] as [number, number, number] },
  ];
  const kpiGap = 3;
  const kpiW = (pageW - margin * 2 - kpiGap * (kpis.length - 1)) / kpis.length;
  const kpiY = 29;
  kpis.forEach((k, idx) => {
    const x = margin + idx * (kpiW + kpiGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, kpiY, kpiW, 14, 1.5, 1.5, 'FD');
    doc.setFillColor(k.accent[0], k.accent[1], k.accent[2]);
    doc.rect(x, kpiY, 1.4, 14, 'F');
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.text(k.label, x + 3.5, kpiY + 5);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(12);
    doc.text(k.value, x + 3.5, kpiY + 11.2);
  });

  // Section 1: Contractor & Building Summary Table
  let currentY = 49;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('1. Contractor & Building Deployment Summary', margin, currentY);

  const summaryBuckets = new Map<
    string,
    {
      contractorName: string;
      building: string;
      shiftName: string;
      skilled: number;
      semi: number;
      unskilled: number;
      hours: number;
      inTimes: Set<string>;
      outTimes: Set<string>;
      works: Set<string>;
      billingModes: Set<string>;
      statuses: Set<string>;
    }
  >();

  for (const r of rows) {
    const key = `${r.contractorId}__${r.building}`;
    const matchedSubs = scopedSubs.filter(
      (s) => s.contractorId === r.contractorId && s.building === r.building && s.labourIds.includes(r.labourId)
    );
    const outSub = matchedSubs.find((s) => s.attendancePhase === 'Check-Out' || s.session === 'Evening');
    const primarySub = outSub ?? matchedSubs[0];
    const b = summaryBuckets.get(key) ?? {
      contractorName: r.contractorName,
      building: r.building,
      shiftName: primarySub ? (shiftMap.get(primarySub.shiftId) ?? primarySub.shiftId) : 'Day Shift',
      skilled: 0,
      semi: 0,
      unskilled: 0,
      hours: 0,
      inTimes: new Set<string>(),
      outTimes: new Set<string>(),
      works: new Set<string>(),
      billingModes: new Set<string>(),
      statuses: new Set<string>(),
    };
    if (r.category === 'Skilled') b.skilled += 1;
    else if (r.category === 'Semi-skilled') b.semi += 1;
    else b.unskilled += 1;
    b.hours = round2(b.hours + r.approvedHours);
    if (r.inTime) b.inTimes.add(r.inTime);
    if (r.outTime) b.outTimes.add(r.outTime);
    if (r.billingType) b.billingModes.add(r.billingType);
    b.statuses.add(r.hrStatus);
    for (const ms of matchedSubs) {
      const wt = getSubmissionWorkText(ms);
      if (wt) b.works.add(wt);
    }
    summaryBuckets.set(key, b);
  }

  const summaryBody = Array.from(summaryBuckets.values()).map((b) => [
    b.contractorName,
    b.building,
    b.shiftName,
    b.skilled,
    b.semi,
    b.unskilled,
    b.skilled + b.semi + b.unskilled,
    Array.from(b.inTimes).sort()[0] || '—',
    Array.from(b.outTimes).sort().slice(-1)[0] || '—',
    round2(b.hours),
    Array.from(b.billingModes).join('/') || 'Pending HR',
    Array.from(b.works).join(' | ').slice(0, 90) || '—',
    Array.from(b.statuses).join(', '),
  ]);

  if (summaryBody.length === 0) {
    summaryBody.push(['No labour attendance recorded for this date.', '', '', 0, 0, 0, 0, '—', '—', 0, '—', '—', '—']);
  }

  autoTable(doc, {
    startY: currentY + 2.5,
    margin: { left: margin, right: margin },
    head: [[
      'Contractor',
      'Bldg',
      'Shift',
      'Skilled',
      'Semi',
      'Unskilled',
      'Total',
      'In Time',
      'Out Time',
      'Hours',
      'Basis (HR)',
      'Works Executed (Check-Out)',
      'Status',
    ]],
    body: summaryBody,
    styles: { fontSize: 7.2, cellPadding: 2, overflow: 'linebreak', lineColor: [226, 232, 240], lineWidth: 0.15 },
    headStyles: { fillColor: [11, 18, 32], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      3: { halign: 'center' },
      4: { halign: 'center' },
      5: { halign: 'center' },
      6: { halign: 'center', fontStyle: 'bold' },
      7: { halign: 'center' },
      8: { halign: 'center' },
      9: { halign: 'right' },
      11: { cellWidth: 62 },
    },
  });

  // Section 2: Detailed Labour Attendance Register
  const lastY = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? currentY + 30;
  currentY = lastY + 7;
  if (currentY > pageH - 42) {
    doc.addPage();
    currentY = 16;
  }
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`2. Detailed Labour Attendance Register (${rows.length} Worker${rows.length === 1 ? '' : 's'})`, margin, currentY);

  const findWorkSubForRow = (building: string, cId: string, lId: string): DlrSubmission | null => {
    const ms = scopedSubs.filter(
      (s) => s.building === building && s.contractorId === cId && s.labourIds.includes(lId)
    );
    const withWork = ms.filter((s) => Boolean(getSubmissionWorkText(s)));
    const outFirst = withWork.sort((a, b) => {
      const ao = a.attendancePhase === 'Check-Out' || a.session === 'Evening' ? 1 : 0;
      const bo = b.attendancePhase === 'Check-Out' || b.session === 'Evening' ? 1 : 0;
      return bo - ao;
    });
    return outFirst[0] ?? ms[0] ?? null;
  };

  const detailBody = rows.map((r, i) => {
    const wSub = findWorkSubForRow(r.building, r.contractorId, r.labourId);
    const lb = labourMap.get(r.labourId);
    const basis = r.billingType ?? resolveEffectiveBillingMode(wSub, lb);
    return [
      i + 1,
      r.labourCode,
      r.labourName,
      r.contractorName,
      r.building,
      r.category,
      r.designation,
      basis,
      r.inTime || '—',
      r.outTime || '—',
      r.approvedHours,
      getSubmissionFloorGridText(wSub) || '—',
      (getSubmissionWorkText(wSub) || '—').slice(0, 75),
      r.hrStatus,
    ];
  });

  if (detailBody.length === 0) {
    detailBody.push(['—', '—', 'No present workers recorded.', '', '', '', '', '', '—', '—', 0, '—', '—', '—']);
  }

  autoTable(doc, {
    startY: currentY + 2.5,
    margin: { left: margin, right: margin, bottom: 32 },
    head: [[
      '#',
      'Labour ID',
      'Name',
      'Contractor',
      'Bldg',
      'Category',
      'Trade',
      'Basis',
      'In Time',
      'Out Time',
      'Hrs',
      'Floor / Grid',
      'Work & Qty',
      'HR Status',
    ]],
    body: detailBody,
    styles: { fontSize: 6.8, cellPadding: 1.8, overflow: 'linebreak', lineColor: [226, 232, 240], lineWidth: 0.15 },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 6.8 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { halign: 'center', cellWidth: 7 },
      7: { halign: 'center', cellWidth: 14 },
      8: { halign: 'center', cellWidth: 13 },
      9: { halign: 'center', cellWidth: 13 },
      10: { halign: 'right', cellWidth: 10 },
      12: { cellWidth: 50 },
    },
  });

  // Signature Blocks & Page Footers
  const finalY = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? currentY + 20;
  let sigY = finalY + 10;
  if (sigY > pageH - 26) {
    doc.addPage();
    sigY = 24;
  }

  const sigLabels = [
    'Prepared By (Site Engineer)',
    'Acknowledged By (Subcontractor)',
    'Verified & Approved By (HR)',
  ];
  const sigW = (pageW - margin * 2 - 20) / 3;
  sigLabels.forEach((lbl, idx) => {
    const sx = margin + idx * (sigW + 10);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.3);
    doc.line(sx, sigY + 12, sx + sigW, sigY + 12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(30, 41, 59);
    doc.text(lbl, sx, sigY + 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text('Name / Signature / Date', sx, sigY + 19.5);
  });

  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `EKK Site Attendance & DLR Control · Date ${targetDate} · Confidential Project Record`,
      margin,
      pageH - 6
    );
    doc.text(`Page ${p} of ${pageCount}`, pageW - margin, pageH - 6, { align: 'right' });
  }

  return doc;
}

export function exportDlrSummaryPdf(
  state: AttendanceWorkspaceState,
  targetDate: string,
  options: DlrPdfExportOptions = {}
): void {
  const doc = buildDlrSummaryPdf(state, targetDate, options);
  const scopeSlug = options.contractorId ? `_${options.contractorId}` : '';
  doc.save(`EKK_DLR_Summary_${targetDate}${scopeSlug}.pdf`);
}
