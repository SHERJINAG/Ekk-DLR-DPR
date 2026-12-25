import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Database,
  FileImage,
  FileSpreadsheet,
  FileText,
  Loader2,
  Plus,
  ScanText,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  Zap,
  ZoomIn,
} from 'lucide-react';
import { ALLOWED_BUILDINGS, normalizeBuildingCode } from '../constants/buildings';
import { getAuthToken } from '../lib/authClient';
import type { OcrExtractedItem, ProgressPhotoEntry, ReportEntry } from '../types/reports';
import { calculateProductivityPct, computeReportStatus } from '../utils/analytics';
import { exportDprExcel } from '../utils/dprExcelExport';

interface OcrScannerViewProps {
  defaultDate: string;
  ownerId: string;
  isFirebaseConnected: boolean;
  reports?: ReportEntry[];
  photos?: ProgressPhotoEntry[];
  onSaveReports: (entries: ReportEntry[]) => Promise<void>;
  onDone: () => void;
}

interface QueuedScanFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
  isPdf: boolean;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Unable to read file "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export function OcrScannerView({
  defaultDate,
  ownerId,
  isFirebaseConnected,
  reports = [],
  photos = [],
  onSaveReports,
  onDone,
}: OcrScannerViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [queuedFiles, setQueuedFiles] = useState<QueuedScanFile[]>([]);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const [rawTextInput, setRawTextInput] = useState<string>('');
  const [accuracyMode, setAccuracyMode] = useState<'accurate' | 'fast'>('accurate');
  const [lastModeUsed, setLastModeUsed] = useState<'accurate' | 'fast' | null>(null);

  const [previewFile, setPreviewFile] = useState<QueuedScanFile | null>(null);
  const [previewZoomed, setPreviewZoomed] = useState<boolean>(false);

  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [lastExtractDuration, setLastExtractDuration] = useState<number | null>(null);
  const [skippedOtherCount, setSkippedOtherCount] = useState<number>(0);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  const [transcribedOcr, setTranscribedOcr] = useState<string>('');
  const [extractedItems, setExtractedItems] = useState<OcrExtractedItem[]>([]);

  useEffect(() => {
    if (!isExtracting) return;
    const start = Date.now();
    setElapsedSeconds(0);
    const interval = window.setInterval(() => {
      setElapsedSeconds((Date.now() - start) / 1000);
    }, 100);
    return () => window.clearInterval(interval);
  }, [isExtracting]);

  useEffect(() => {
    if (!previewFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewFile(null);
        setPreviewZoomed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewFile]);

  const clearAllFiles = () => {
    setQueuedFiles([]);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const removeQueuedFile = (id: string) => {
    setQueuedFiles((prev) => prev.filter((f) => f.id !== id));
  };

  const handleFilesAdded = async (fileList: FileList | File[] | null) => {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);

    const existingCount = queuedFiles.length;
    if (existingCount + incoming.length > 20) {
      setErrorMsg('You can upload up to 20 images or PDFs per OCR extraction batch.');
      return;
    }

    const validIncoming: File[] = [];
    for (const file of incoming) {
      const isPdf =
        file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      const isImage = file.type.startsWith('image/');
      if (!isPdf && !isImage) {
        setErrorMsg(
          `Unsupported file "${file.name}". Only JPG, PNG, WebP images and PDF documents are supported.`
        );
        return;
      }
      if (file.size > 30 * 1024 * 1024) {
        setErrorMsg(`"${file.name}" exceeds the 30 MB per-file limit.`);
        return;
      }
      validIncoming.push(file);
    }

    const existingBytes = queuedFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
    const addedBytes = validIncoming.reduce((sum, f) => sum + f.size, 0);
    if (existingBytes + addedBytes > 50 * 1024 * 1024) {
      setErrorMsg('Total batch size exceeds 50 MB. Please run OCR in smaller batches.');
      return;
    }

    setErrorMsg('');
    setSuccessMsg('');
    setLastExtractDuration(null);
    setSkippedOtherCount(0);

    try {
      const loaded = await Promise.all(
        validIncoming.map(async (file, idx) => {
          const isPdf =
            file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
          const dataUrl = await readFileAsDataUrl(file);
          return {
            id: `file_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            mimeType: isPdf ? 'application/pdf' : file.type || 'image/jpeg',
            sizeBytes: file.size,
            dataUrl,
            isPdf,
          } satisfies QueuedScanFile;
        })
      );

      setQueuedFiles((prev) => [...prev, ...loaded]);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to read selected files.');
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    void handleFilesAdded(e.dataTransfer.files);
  };

  const handleExtractOcr = async () => {
    if (queuedFiles.length === 0 && !rawTextInput.trim()) {
      setErrorMsg(
        'Upload one or more scanned DPR/DLR photos or PDFs, or paste field text before running OCR.'
      );
      return;
    }
    const token = getAuthToken();
    if (!token) {
      setErrorMsg('Your session has expired. Please sign out and sign back in to run OCR extraction.');
      return;
    }

    setErrorMsg('');
    setSuccessMsg('');
    setLastExtractDuration(null);
    setSkippedOtherCount(0);
    setIsExtracting(true);
    const startMs = performance.now();

    try {
      const response = await fetch('/api/ocr/extract', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          files:
            queuedFiles.length > 0
              ? queuedFiles.map((f) => ({
                  fileBase64: f.dataUrl,
                  mimeType: f.mimeType,
                  fileName: f.name,
                }))
              : undefined,
          rawText: rawTextInput.trim() || undefined,
          defaultDate,
          accuracyMode,
          fastMode: accuracyMode === 'fast',
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) {
          throw new Error(
            (data as { error?: string }).error ||
              'Session expired. Please sign out and sign in again to run OCR extraction.'
          );
        }
        throw new Error((data as { error?: string }).error || 'OCR extraction failed.');
      }

      setLastExtractDuration((performance.now() - startMs) / 1000);
      setLastModeUsed(data.modelUsed === 'fast' ? 'fast' : 'accurate');
      setTranscribedOcr(String(data.rawOcrText || rawTextInput.trim()));
      const skipped = Number(data.skippedOtherBuildingsCount || 0);
      setSkippedOtherCount(skipped);

      const rawItems = Array.isArray(data.items) ? (data.items as OcrExtractedItem[]) : [];
      const sanitizedItems: OcrExtractedItem[] = [];
      for (const item of rawItems) {
        const validBldg = normalizeBuildingCode(item.building);
        if (validBldg) {
          sanitizedItems.push({ ...item, building: validBldg });
        }
      }

      if (sanitizedItems.length === 0) {
        setErrorMsg(
          'OCR completed, but no rows matched allowed buildings (A01, A02, A04, A11, A13, C01–C09). You can add a row manually below.'
        );
      }
      setExtractedItems(sanitizedItems);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to extract OCR data.');
    } finally {
      setIsExtracting(false);
    }
  };

  const updateItem = (index: number, patch: Partial<OcrExtractedItem>) => {
    setExtractedItems((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item))
    );
  };

  const addEmptyItem = () => {
    setExtractedItems((prev) => [
      ...prev,
      {
        reportType: 'DLR',
        reportDate: defaultDate,
        inTime: '',
        outTime: '',
        building: 'A11',
        workPackage: '',
        subcontractor: '',
        trade: 'Civil',
        plannedWorkers: 10,
        actualWorkers: 10,
        plannedOutput: 100,
        actualOutput: 100,
        yesterdayOutput: 0,
        unit: 'units',
        delayDays: 0,
        delayReason: '',
        notes: '',
        confidence: 'high',
        reviewFlag: '',
      },
    ]);
  };

  const removeItem = (index: number) => {
    setExtractedItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSaveExtracted = async () => {
    if (extractedItems.length === 0) {
      setErrorMsg('Extract or add at least one report row before saving.');
      return;
    }

    for (const item of extractedItems) {
      const normalized = normalizeBuildingCode(item.building);
      if (!normalized || !item.subcontractor.trim() || !item.workPackage.trim()) {
        setErrorMsg(
          'Each row must have an allowed Building/Corridor (A01, A02, A04, A11, A13, C01–C09), Subcontractor, and Work Package.'
        );
        return;
      }
    }

    setErrorMsg('');
    setIsSaving(true);
    try {
      const nowIso = new Date().toISOString();
      // Never persist images or PDFs to database — store extracted text words and metrics only.
      const entries: ReportEntry[] = extractedItems.map((item, idx) => {
        const productivityPct = calculateProductivityPct(item.plannedOutput, item.actualOutput);
        const yesterdayProductivityPct =
          item.yesterdayOutput > 0
            ? calculateProductivityPct(item.plannedOutput, item.yesterdayOutput)
            : 0;
        const status = computeReportStatus(productivityPct, item.delayDays);
        const validBuilding = normalizeBuildingCode(item.building) ?? 'A11';

        return {
          id: `ocr_${Date.now()}_${idx}`,
          ownerId,
          reportType: item.reportType === 'DPR' ? 'DPR' : 'DLR',
          reportDate: /^\d{4}-\d{2}-\d{2}$/.test(item.reportDate) ? item.reportDate : defaultDate,
          inTime: (item.inTime || '').trim().slice(0, 16),
          outTime: (item.outTime || '').trim().slice(0, 16),
          building: validBuilding,
          workPackage: item.workPackage.trim(),
          subcontractor: item.subcontractor.trim(),
          trade: item.trade.trim() || 'Civil',
          plannedWorkers: Math.max(0, Math.round(item.plannedWorkers)),
          actualWorkers: Math.max(0, Math.round(item.actualWorkers)),
          plannedOutput: Math.max(0, Number(item.plannedOutput) || 0),
          actualOutput: Math.max(0, Number(item.actualOutput) || 0),
          yesterdayOutput: Math.max(0, Number(item.yesterdayOutput) || 0),
          unit: item.unit.trim() || 'units',
          productivityPct,
          yesterdayProductivityPct,
          delayDays: Math.max(0, Math.round(item.delayDays)),
          delayReason: item.delayReason.trim(),
          status,
          notes: item.notes.trim(),
          rawOcrText: transcribedOcr.slice(0, 7900),
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      });

      await onSaveReports(entries);
      setSuccessMsg(
        isFirebaseConnected
          ? `Saved ${entries.length} extracted text record(s) to Database & Cloud Sync (no images/PDFs stored).`
          : `Saved ${entries.length} extracted text record(s) to Server Database (no images/PDFs stored).`
      );
      setExtractedItems([]);
      setTranscribedOcr('');
      setRawTextInput('');
      setLastExtractDuration(null);
      setLastModeUsed(null);
      setSkippedOtherCount(0);
      clearAllFiles();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save extracted reports.');
    } finally {
      setIsSaving(false);
    }
  };

  const totalBatchBytes = queuedFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
  const flaggedCount = extractedItems.filter(
    (item) => item.confidence === 'low' || item.confidence === 'medium' || Boolean(item.reviewFlag?.trim())
  ).length;

  return (
    <div className="space-y-6" data-testid="ocr-scanner-view">
      <div className="pb-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
            OCR Document Scanner &amp; Multi-Image / PDF Extractor
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Extracts sheet Date, contractor name below PRW, Grano &amp; labours count across buildings A01, A02, A04, A11, A13 &amp; corridors C01–C09.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => exportDprExcel(reports, photos, { includeDlrReports: true })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export DPR Excel
          </button>
        </div>
      </div>

      <div className="bg-slate-100 border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-blue-700 shrink-0" />
          <span>
            <strong>Text-Only Database Storage:</strong> Photos and PDFs are discarded after OCR—only extracted words and building metrics (<span className="font-mono-tabular">A01, A02, A04, A11, A13, C01–C09</span>) are saved to the database and exported to the dedicated DPR Excel workbook.
          </span>
        </div>
        <span className={isFirebaseConnected ? 'text-emerald-700 font-semibold' : 'text-blue-700 font-medium'}>
          {isFirebaseConnected ? 'Database & Cloud Sync Active' : 'Server Database Connected'}
        </span>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm"
        >
          {errorMsg}
        </div>
      )}

      {skippedOtherCount > 0 && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 px-4 py-2.5 rounded-xl text-xs">
          Filtered out {skippedOtherCount} item(s) belonging to buildings outside the allowed list (A01, A02, A04, A11, A13, C01–C09).
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-3 rounded-xl text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => exportDprExcel(reports, photos, { includeDlrReports: true })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Download DPR Excel
            </button>
            <button
              type="button"
              onClick={onDone}
              className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              View Live Dashboard
            </button>
          </div>
        </div>
      )}

      {/* Dual Input Grid: Multiple Images / Scanned PDFs + Raw DLR/DPR Text */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {/* Multi-File Upload */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <FileImage className="w-4 h-4 text-slate-500" />
                1. Multiple DLR/DPR Photos or Scanned PDFs
              </h3>
              {queuedFiles.length > 0 && (
                <div className="flex items-center gap-3 text-xs shrink-0">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-blue-700 hover:text-blue-800 font-medium whitespace-nowrap"
                  >
                    + Add more
                  </button>
                  <button
                    type="button"
                    onClick={clearAllFiles}
                    className="text-slate-500 hover:text-red-700 font-medium whitespace-nowrap"
                  >
                    Clear all
                  </button>
                </div>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Select or drop multiple photos at the same time (up to 20 files) or 10–12 page scanned PDFs.
            </p>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,application/pdf,.pdf"
            aria-label="Upload multiple DPR or DLR photos or scanned PDFs"
            className="hidden"
            onChange={(e) => {
              void handleFilesAdded(e.target.files);
            }}
          />

          {queuedFiles.length > 0 ? (
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`space-y-3 rounded-xl border p-3 transition-colors ${
                isDragging ? 'border-blue-600 bg-blue-50/50' : 'border-slate-200 bg-slate-50/70'
              }`}
              data-testid="multi-file-queue"
            >
              <div className="flex items-center justify-between text-xs text-slate-600 px-1">
                <span className="font-medium text-slate-800 font-mono-tabular">
                  {queuedFiles.length} {queuedFiles.length === 1 ? 'file' : 'files'} queued ·{' '}
                  {formatFileSize(totalBatchBytes)}
                </span>
                <span>Drop more photos or PDFs here</span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-64 overflow-y-auto pr-0.5">
                {queuedFiles.map((file) => (
                  <div
                    key={file.id}
                    data-testid={file.isPdf ? 'pdf-file-preview' : 'image-file-preview'}
                    className="relative group bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col"
                  >
                    <button
                      type="button"
                      aria-label={`Remove ${file.name}`}
                      onClick={() => removeQueuedFile(file.id)}
                      className="absolute top-1.5 right-1.5 z-10 p-1 rounded-md bg-slate-900/75 hover:bg-red-700 text-white transition-colors"
                    >
                      <X className="w-3 h-3" />
                    </button>

                    {file.isPdf ? (
                      <div className="h-24 bg-slate-100 flex flex-col items-center justify-center p-2 text-center">
                        <div className="w-9 h-9 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center">
                          <FileText className="w-5 h-5" />
                        </div>
                        <span className="text-[11px] text-slate-500 mt-1 font-mono-tabular">
                          PDF Packet
                        </span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewZoomed(false);
                          setPreviewFile(file);
                        }}
                        aria-label={`Inspect ${file.name} full size`}
                        className="relative h-24 w-full bg-slate-100 overflow-hidden flex items-center justify-center group/zoom cursor-zoom-in"
                      >
                        <img
                          src={file.dataUrl}
                          alt={`Temporary preview of ${file.name}`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute inset-0 bg-slate-900/0 group-hover/zoom:bg-slate-900/35 transition-colors flex items-center justify-center">
                          <ZoomIn className="w-5 h-5 text-white opacity-0 group-hover/zoom:opacity-100 transition-opacity" />
                        </span>
                      </button>
                    )}

                    <div className="px-2 py-1.5 border-t border-slate-100 bg-white">
                      <div className="text-xs font-medium text-slate-800 truncate" title={file.name}>
                        {file.name}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-tabular">
                        {formatFileSize(file.sizeBytes)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`border-2 border-dashed rounded-xl p-8 text-center transition-colors flex flex-col items-center justify-center gap-2 min-h-[220px] ${
                isDragging
                  ? 'border-blue-600 bg-blue-50/60'
                  : 'border-slate-300 hover:border-blue-600 bg-slate-50 hover:bg-blue-50/30'
              }`}
            >
              <Upload className="w-6 h-6 text-slate-500" />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="text-sm font-medium text-slate-800 hover:text-blue-700"
              >
                Click or drop multiple photos or scanned PDFs
              </button>
              <span className="text-xs text-slate-500">
                Select multiple JPG, PNG, WebP photos at once or 10–12 page PDFs
              </span>
            </div>
          )}

          <div className="space-y-2 pt-1">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">Extraction Mode</span>
              <div
                role="group"
                aria-label="OCR extraction mode"
                className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 self-start sm:self-auto"
              >
                <button
                  type="button"
                  onClick={() => setAccuracyMode('accurate')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    accuracyMode === 'accurate'
                      ? 'bg-white text-blue-800 font-semibold border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  High Accuracy
                </button>
                <button
                  type="button"
                  onClick={() => setAccuracyMode('fast')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    accuracyMode === 'fast'
                      ? 'bg-white text-amber-800 font-semibold border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  Fast Batch
                </button>
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              {accuracyMode === 'accurate'
                ? 'Deep verification for handwritten DPR/DLR sheets, PRW contractor names, split labour sums, and date headers.'
                : 'Rapid summary pass ideal for large 10–12 page scanned PDF packets and quick previews.'}
            </p>
          </div>
        </section>

        {/* Raw DLR / DPR Text Paste */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FileText className="w-4 h-4 text-slate-500" />
              2. DLR / DPR Text Notes (Optional)
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Paste foreman updates or shift logs for buildings A01, A02, A04, A11, A13 &amp; corridors C01–C09.
            </p>
          </div>

          <textarea
            aria-label="Raw DLR or DPR text input"
            value={rawTextInput}
            onChange={(e) => setRawTextInput(e.target.value)}
            placeholder="Paste daily labor headcount, building/corridor output (A01, A02, A04, A11, A13, C01-C09), yesterday comparisons, or delay reasons..."
            rows={9}
            className="w-full flex-1 bg-slate-50 border border-slate-300 rounded-lg p-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 font-mono-tabular"
          />

          <div className="flex items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={addEmptyItem}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Manual Row
            </button>

            <button
              type="button"
              onClick={handleExtractOcr}
              disabled={isExtracting || (queuedFiles.length === 0 && !rawTextInput.trim())}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              {isExtracting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span className="font-mono-tabular">
                    Extracting OCR... ({elapsedSeconds.toFixed(1)}s)
                  </span>
                </>
              ) : (
                <>
                  <ScanText className="w-4 h-4" />
                  Extract{queuedFiles.length > 1 ? ` (${queuedFiles.length} files)` : ' with OCR'}
                </>
              )}
            </button>
          </div>
        </section>
      </div>

      {/* Transcribed OCR & Verification Table */}
      {(transcribedOcr || extractedItems.length > 0) && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden space-y-4 p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Extracted OCR Words — Verify Before Saving
                {lastExtractDuration !== null && (
                  <span className="ml-2 text-xs font-mono-tabular font-normal text-slate-500">
                    ({extractedItems.length} rows in {lastExtractDuration.toFixed(1)}s
                    {lastModeUsed ? ` · ${lastModeUsed === 'accurate' ? 'High Accuracy' : 'Fast Batch'}` : ''})
                  </span>
                )}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Verify extracted Date, In/Out Time, Building/Corridor, Contractor (below PRW), Trade/Grano &amp; Labours. Next-day comparison triggers automatically when the same contractor is uploaded on consecutive days.
                {flaggedCount > 0 && (
                  <span className="ml-1.5 font-semibold text-amber-800 inline-flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 inline" />
                    {flaggedCount} {flaggedCount === 1 ? 'row' : 'rows'} flagged for review
                  </span>
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={handleSaveExtracted}
              disabled={isSaving || extractedItems.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  Save {extractedItems.length} Report(s) to {isFirebaseConnected ? 'Database & Cloud' : 'Database'}
                </>
              )}
            </button>
          </div>

          {transcribedOcr && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div className="text-xs font-semibold text-slate-600 mb-1">Extracted OCR Words (Stored in DB)</div>
              <pre className="text-xs font-mono-tabular text-slate-700 whitespace-pre-wrap max-h-40 overflow-y-auto">
                {transcribedOcr}
              </pre>
            </div>
          )}

          {extractedItems.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                    <th className="py-2 px-2">Check</th>
                    <th className="py-2 px-2">Type</th>
                    <th className="py-2 px-2">Date</th>
                    <th className="py-2 px-2">In / Out Time</th>
                    <th className="py-2 px-2">Building / Corridor</th>
                    <th className="py-2 px-2">Work Package</th>
                    <th className="py-2 px-2">Contractor (PRW)</th>
                    <th className="py-2 px-2">Trade</th>
                    <th className="py-2 px-2">Plan/Act Labours</th>
                    <th className="py-2 px-2">Plan/Act Output</th>
                    <th className="py-2 px-2">Unit</th>
                    <th className="py-2 px-2">Delay (d)</th>
                    <th className="py-2 px-2">Delay Reason</th>
                    <th className="py-2 px-2 text-right">Remove</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {extractedItems.map((item, idx) => {
                    const conf = item.confidence ?? 'high';
                    const hasFlag = Boolean(item.reviewFlag?.trim()) || conf === 'low';
                    const isMedium = conf === 'medium' && !hasFlag;
                    return (
                    <tr
                      key={idx}
                      className={`align-top ${
                        hasFlag ? 'bg-red-50/40' : isMedium ? 'bg-amber-50/40' : ''
                      }`}
                    >
                      <td className="py-2 px-2 whitespace-nowrap min-w-[96px]">
                        <div
                          className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                            conf === 'low' || hasFlag
                              ? 'text-red-700'
                              : conf === 'medium'
                              ? 'text-amber-800'
                              : 'text-emerald-700'
                          }`}
                        >
                          {conf === 'low' || hasFlag ? (
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          ) : conf === 'medium' ? (
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>
                            {conf === 'low' ? 'Review' : conf === 'medium' ? 'Medium' : 'High'}
                          </span>
                        </div>
                        {item.reviewFlag?.trim() && (
                          <div className="text-[10px] text-amber-900 leading-tight mt-0.5 max-w-[130px] whitespace-normal">
                            {item.reviewFlag}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2">
                        <select
                          aria-label={`Row ${idx + 1} type`}
                          value={item.reportType}
                          onChange={(e) =>
                            updateItem(idx, { reportType: e.target.value as 'DPR' | 'DLR' })
                          }
                          className="border border-slate-300 rounded px-1.5 py-1 bg-white"
                        >
                          <option value="DLR">DLR</option>
                          <option value="DPR">DPR</option>
                        </select>
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="date"
                          aria-label={`Row ${idx + 1} date`}
                          value={item.reportDate}
                          onChange={(e) => updateItem(idx, { reportDate: e.target.value })}
                          className="border border-slate-300 rounded px-1.5 py-1 font-mono-tabular w-32"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <div className="flex items-center gap-1 font-mono-tabular">
                          <input
                            type="time"
                            aria-label={`Row ${idx + 1} in time`}
                            value={item.inTime ?? ''}
                            onChange={(e) => updateItem(idx, { inTime: e.target.value })}
                            className="border border-slate-300 rounded px-1 py-1 w-24"
                          />
                          <span className="text-slate-400">–</span>
                          <input
                            type="time"
                            aria-label={`Row ${idx + 1} out time`}
                            value={item.outTime ?? ''}
                            onChange={(e) => updateItem(idx, { outTime: e.target.value })}
                            className="border border-slate-300 rounded px-1 py-1 w-24"
                          />
                        </div>
                      </td>
                      <td className="py-2 px-2">
                        <select
                          aria-label={`Row ${idx + 1} building`}
                          value={normalizeBuildingCode(item.building) ?? 'A11'}
                          onChange={(e) => updateItem(idx, { building: e.target.value })}
                          className="border border-slate-300 rounded px-2 py-1 bg-white font-mono-tabular w-24"
                        >
                          {ALLOWED_BUILDINGS.map((code) => (
                            <option key={code} value={code}>
                              {code}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          aria-label={`Row ${idx + 1} work package`}
                          value={item.workPackage}
                          onChange={(e) => updateItem(idx, { workPackage: e.target.value })}
                          className="border border-slate-300 rounded px-2 py-1 w-36"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          aria-label={`Row ${idx + 1} subcontractor`}
                          value={item.subcontractor}
                          onChange={(e) => updateItem(idx, { subcontractor: e.target.value })}
                          className="border border-slate-300 rounded px-2 py-1 w-36"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          aria-label={`Row ${idx + 1} trade`}
                          value={item.trade}
                          onChange={(e) => updateItem(idx, { trade: e.target.value })}
                          className="border border-slate-300 rounded px-2 py-1 w-24"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <div className="flex items-center gap-1 font-mono-tabular">
                          <input
                            type="number"
                            min={0}
                            aria-label={`Row ${idx + 1} planned workers`}
                            value={item.plannedWorkers}
                            onChange={(e) =>
                              updateItem(idx, { plannedWorkers: Number(e.target.value) || 0 })
                            }
                            className="border border-slate-300 rounded px-1.5 py-1 w-14"
                          />
                          <span>/</span>
                          <input
                            type="number"
                            min={0}
                            aria-label={`Row ${idx + 1} actual workers`}
                            value={item.actualWorkers}
                            onChange={(e) =>
                              updateItem(idx, { actualWorkers: Number(e.target.value) || 0 })
                            }
                            className="border border-slate-300 rounded px-1.5 py-1 w-14"
                          />
                        </div>
                      </td>
                      <td className="py-2 px-2">
                        <div className="flex items-center gap-1 font-mono-tabular">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            aria-label={`Row ${idx + 1} planned output`}
                            value={item.plannedOutput}
                            onChange={(e) =>
                              updateItem(idx, { plannedOutput: Number(e.target.value) || 0 })
                            }
                            className="border border-slate-300 rounded px-1.5 py-1 w-14"
                          />
                          <span>/</span>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            aria-label={`Row ${idx + 1} actual output`}
                            value={item.actualOutput}
                            onChange={(e) =>
                              updateItem(idx, { actualOutput: Number(e.target.value) || 0 })
                            }
                            className="border border-slate-300 rounded px-1.5 py-1 w-14"
                          />
                        </div>
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          aria-label={`Row ${idx + 1} unit`}
                          value={item.unit}
                          onChange={(e) => updateItem(idx, { unit: e.target.value })}
                          className="border border-slate-300 rounded px-1.5 py-1 w-16"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min={0}
                          aria-label={`Row ${idx + 1} delay days`}
                          value={item.delayDays}
                          onChange={(e) =>
                            updateItem(idx, { delayDays: Number(e.target.value) || 0 })
                          }
                          className="border border-slate-300 rounded px-1.5 py-1 w-14 font-mono-tabular"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          aria-label={`Row ${idx + 1} delay reason`}
                          value={item.delayReason}
                          onChange={(e) => updateItem(idx, { delayReason: e.target.value })}
                          placeholder="Reason if delayed"
                          className="border border-slate-300 rounded px-2 py-1 w-40"
                        />
                      </td>
                      <td className="py-2 px-2 text-right">
                        <button
                          type="button"
                          aria-label={`Remove row ${idx + 1}`}
                          onClick={() => removeItem(idx)}
                          className="p-1.5 text-slate-400 hover:text-red-700 rounded transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Image Scan Zoom Lightbox */}
      {previewFile && !previewFile.isPdf && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Zoom preview of ${previewFile.name}`}
          className="fixed inset-0 z-50 bg-slate-950/85 flex flex-col p-4 sm:p-6"
          onClick={() => {
            setPreviewFile(null);
            setPreviewZoomed(false);
          }}
        >
          <div
            className="flex items-center justify-between gap-4 pb-3 text-white max-w-6xl w-full mx-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate">{previewFile.name}</div>
              <div className="text-xs text-slate-300 font-mono-tabular">
                {formatFileSize(previewFile.sizeBytes)} · Click image to {previewZoomed ? 'fit screen' : 'zoom in'}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPreviewZoomed((z) => !z)}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
              >
                {previewZoomed ? 'Fit to Screen' : 'Zoom 1.75x'}
              </button>
              <button
                type="button"
                aria-label="Close scan preview"
                onClick={() => {
                  setPreviewFile(null);
                  setPreviewZoomed(false);
                }}
                className="p-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            className="flex-1 overflow-auto flex items-center justify-center max-w-6xl w-full mx-auto rounded-xl bg-slate-900/60 border border-slate-700/60 p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={previewFile.dataUrl}
              alt={`Zoomed inspection of ${previewFile.name}`}
              referrerPolicy="no-referrer"
              onClick={() => setPreviewZoomed((z) => !z)}
              className={`rounded-lg transition-transform duration-150 ${
                previewZoomed
                  ? 'max-w-none w-[175%] cursor-zoom-out'
                  : 'max-w-full max-h-[80vh] object-contain cursor-zoom-in'
              }`}
            />
          </div>
        </div>
      )}
    </div>
  );
}
