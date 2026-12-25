import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileCode2,
  FileImage,
  FileText,
  Layers,
  Loader2,
  Plus,
  ScanText,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ALLOWED_BUILDINGS, normalizeBuildingCode } from '../constants/buildings';
import { getSampleDxfText } from '../data/seedDrawings';
import type { DrawingDiscipline, DrawingEntry, DrawingFormat } from '../types/reports';
import { deleteDrawingBlob, getDrawingBlob, saveDrawingBlob } from '../utils/drawingsStore';
import { parseDxfString, summarizeDxfForAi } from '../utils/dxfParser';
import { DrawingCanvasViewer } from './DrawingCanvasViewer';

interface DrawingsViewProps {
  drawings: DrawingEntry[];
  ownerId: string;
  isFirebaseConnected: boolean;
  onSaveDrawing: (entry: DrawingEntry) => Promise<void>;
  onDeleteDrawing: (id: string) => Promise<void>;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function detectDrawingFormat(file: File): DrawingFormat | null {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.dxf')) return 'dxf';
  if (lower.endsWith('.dwg')) return 'dwg';
  if (lower.endsWith('.pdf') || file.type === 'application/pdf') return 'pdf';
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lower)) return 'image';
  return null;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Unable to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export function DrawingsView({
  drawings,
  ownerId,
  isFirebaseConnected,
  onSaveDrawing,
  onDeleteDrawing,
}: DrawingsViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [disciplineFilter, setDisciplineFilter] = useState<'ALL' | DrawingDiscipline>('ALL');
  const [buildingFilter, setBuildingFilter] = useState<string>('ALL');
  const [formatFilter, setFormatFilter] = useState<'ALL' | 'CAD' | 'pdf' | 'image'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [selectedId, setSelectedId] = useState<string>(() => drawings[0]?.id ?? '');
  const [selectedBlob, setSelectedBlob] = useState<Blob | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string>('');

  // Upload modal state
  const [showUploadModal, setShowUploadModal] = useState<boolean>(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingFormat, setPendingFormat] = useState<DrawingFormat>('pdf');
  const [drawingNumber, setDrawingNumber] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [discipline, setDiscipline] = useState<DrawingDiscipline>('Structural');
  const [building, setBuilding] = useState<string>('A11');
  const [revision, setRevision] = useState<string>('R0');
  const [sheetScale, setSheetScale] = useState<string>('1:100');
  const [extractedNotes, setExtractedNotes] = useState<string>('');
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string>('');

  const buildingCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const code of ALLOWED_BUILDINGS) map.set(code, 0);
    for (const d of drawings) {
      if (disciplineFilter !== 'ALL' && d.discipline !== disciplineFilter) continue;
      map.set(d.building, (map.get(d.building) ?? 0) + 1);
    }
    return map;
  }, [drawings, disciplineFilter]);

  const filteredDrawings = useMemo(() => {
    return [...drawings]
      .sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : a.uploadedAt > b.uploadedAt ? -1 : 0))
      .filter((d) => {
        if (disciplineFilter !== 'ALL' && d.discipline !== disciplineFilter) return false;
        if (buildingFilter !== 'ALL' && d.building !== buildingFilter) return false;
        if (formatFilter === 'CAD' && d.format !== 'dxf' && d.format !== 'dwg') return false;
        if (formatFilter === 'pdf' && d.format !== 'pdf') return false;
        if (formatFilter === 'image' && d.format !== 'image') return false;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const hit =
            d.drawingNumber.toLowerCase().includes(q) ||
            d.title.toLowerCase().includes(q) ||
            d.building.toLowerCase().includes(q) ||
            d.discipline.toLowerCase().includes(q) ||
            d.fileName.toLowerCase().includes(q) ||
            d.extractedNotes.toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      });
  }, [drawings, disciplineFilter, buildingFilter, formatFilter, searchQuery]);

  const activeDrawing = useMemo(
    () =>
      filteredDrawings.find((d) => d.id === selectedId) ?? filteredDrawings[0] ?? null,
    [filteredDrawings, selectedId]
  );

  useEffect(() => {
    if (!activeDrawing) {
      setSelectedBlob(null);
      return;
    }
    if (activeDrawing.isSample) {
      setSelectedBlob(null);
      return;
    }
    let cancelled = false;
    void getDrawingBlob(activeDrawing.id)
      .then((blob) => {
        if (!cancelled) setSelectedBlob(blob);
      })
      .catch(() => {
        if (!cancelled) setSelectedBlob(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeDrawing]);

  const resetModal = () => {
    setPendingFile(null);
    setPendingFormat('pdf');
    setDrawingNumber('');
    setTitle('');
    setDiscipline('Structural');
    setBuilding(buildingFilter !== 'ALL' ? buildingFilter : 'A11');
    setRevision('R0');
    setSheetScale('1:100');
    setExtractedNotes('');
    setModalError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFileChosen = (file: File | null) => {
    if (!file) return;
    const fmt = detectDrawingFormat(file);
    if (!fmt) {
      setModalError('Supported drawing formats: CAD (.dxf, .dwg), PDF (.pdf), and images (.png, .jpg, .webp).');
      return;
    }
    if (file.size > 40 * 1024 * 1024) {
      setModalError('Drawing exceeds the 40 MB per-file limit.');
      return;
    }
    setModalError('');
    setPendingFile(file);
    setPendingFormat(fmt);

    const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    if (!title) setTitle(baseName);
    if (!drawingNumber) {
      const codeMatch = file.name.match(/\b([SA]-?[AC]\d{2}-?\d{2,4})\b/i);
      setDrawingNumber(codeMatch ? codeMatch[1].toUpperCase() : `DWG-${Date.now().toString().slice(-4)}`);
    }
    // Guess discipline & building from filename
    const detectedBuilding = normalizeBuildingCode(file.name);
    if (detectedBuilding) setBuilding(detectedBuilding);
    if (/arch|^a[-_ ]|floor|finish|grano|door|facade/i.test(file.name)) {
      setDiscipline('Architectural');
    } else if (/struct|^s[-_ ]|rebar|beam|col|slab|shear|found/i.test(file.name)) {
      setDiscipline('Structural');
    }
  };

  const handleReadTitleBlock = async () => {
    if (!pendingFile) return;
    if (pendingFormat === 'dwg') {
      setModalError('Automatic title-block reading works on DXF, PDF, and image drawings.');
      return;
    }
    setModalError('');
    setIsAnalyzing(true);
    try {
      let body: Record<string, unknown> = { fileName: pendingFile.name };
      if (pendingFormat === 'dxf') {
        const text = await pendingFile.text();
        const doc = parseDxfString(text);
        body = {
          fileName: pendingFile.name,
          dxfTextSummary: summarizeDxfForAi(doc),
        };
      } else {
        const dataUrl = await readFileAsDataUrl(pendingFile);
        body = {
          fileName: pendingFile.name,
          fileBase64: dataUrl,
          mimeType: pendingFormat === 'pdf' ? 'application/pdf' : pendingFile.type || 'image/jpeg',
        };
      }

      const res = await fetch('/api/drawings/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Title-block reading failed.');

      if (data.drawingNumber) setDrawingNumber(String(data.drawingNumber));
      if (data.title) setTitle(String(data.title));
      if (data.discipline === 'Architectural' || data.discipline === 'Structural') {
        setDiscipline(data.discipline);
      }
      const b = normalizeBuildingCode(String(data.building ?? ''));
      if (b) setBuilding(b);
      if (data.revision) setRevision(String(data.revision));
      if (data.sheetScale) setSheetScale(String(data.sheetScale));
      if (data.extractedNotes) setExtractedNotes(String(data.extractedNotes));
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Unable to analyze title block.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSaveNewDrawing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingFile) {
      setModalError('Choose a CAD (.dxf/.dwg), PDF, or image drawing file first.');
      return;
    }
    const validBuilding = normalizeBuildingCode(building);
    if (!validBuilding || !title.trim() || !drawingNumber.trim()) {
      setModalError('Drawing number, title, and an allowed building/corridor (A01–A13, C01–C09) are required.');
      return;
    }

    setModalError('');
    setIsSaving(true);
    try {
      const id = `dwg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await saveDrawingBlob(id, pendingFile);

      const entry: DrawingEntry = {
        id,
        ownerId,
        drawingNumber: drawingNumber.trim(),
        title: title.trim(),
        discipline,
        building: validBuilding,
        revision: revision.trim() || 'R0',
        sheetScale: sheetScale.trim() || 'NTS',
        format: pendingFormat,
        fileName: pendingFile.name,
        mimeType: pendingFile.type || (pendingFormat === 'pdf' ? 'application/pdf' : 'application/dxf'),
        sizeBytes: pendingFile.size,
        extractedNotes: extractedNotes.trim(),
        uploadedAt: new Date().toISOString(),
      };

      await onSaveDrawing(entry);
      setSelectedId(id);
      setShowUploadModal(false);
      resetModal();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save drawing.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (entry: DrawingEntry) => {
    if (!entry.isSample) {
      await deleteDrawingBlob(entry.id).catch(() => {});
    }
    await onDeleteDrawing(entry.id);
    setConfirmDeleteId('');
  };

  const getFormatIcon = (format: DrawingFormat) => {
    if (format === 'dxf' || format === 'dwg') return FileCode2;
    if (format === 'image') return FileImage;
    return FileText;
  };

  return (
    <div className="space-y-6" data-testid="drawings-view">
      {/* Header */}
      <div className="pb-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
            CAD &amp; PDF Drawings Register
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Upload, organize, and inspect Structural &amp; Architectural CAD (<span className="font-mono-tabular">.dxf, .dwg</span>) and PDF drawings building-wise (<span className="font-mono-tabular">A01–A13, C01–C09</span>).
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            resetModal();
            setShowUploadModal(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-lg transition-colors self-start sm:self-auto whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Upload Drawing
        </button>
      </div>

      {/* Discipline, Format & Search Controls */}
      <div className="space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {/* Discipline Segmented Control */}
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              {(['ALL', 'Structural', 'Architectural'] as const).map((disc) => (
                <button
                  key={disc}
                  type="button"
                  onClick={() => setDisciplineFilter(disc)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    disciplineFilter === disc
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {disc === 'ALL' ? 'All Disciplines' : disc}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter drawings by format"
              value={formatFilter}
              onChange={(e) => setFormatFilter(e.target.value as 'ALL' | 'CAD' | 'pdf' | 'image')}
              className="bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="ALL">All Formats</option>
              <option value="CAD">CAD (.dxf / .dwg)</option>
              <option value="pdf">PDF Drawings</option>
              <option value="image">Image Drawings</option>
            </select>
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              aria-label="Search drawings"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search sheet no., title, notes..."
              className="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {/* Building-Wise Filter Bar */}
        <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setBuildingFilter('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              buildingFilter === 'ALL'
                ? 'bg-blue-700 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            All Buildings ({drawings.filter((d) => disciplineFilter === 'ALL' || d.discipline === disciplineFilter).length})
          </button>
          <span aria-hidden="true" className="text-slate-300 px-0.5">|</span>
          {ALLOWED_BUILDINGS.map((code) => {
            const count = buildingCounts.get(code) ?? 0;
            const active = buildingFilter === code;
            return (
              <button
                key={code}
                type="button"
                onClick={() => setBuildingFilter(code)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-mono-tabular font-medium transition-colors whitespace-nowrap ${
                  active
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
      </div>

      {/* Main Split Workspace: Register List + Interactive CAD/PDF Viewer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Drawing Register List */}
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-slate-500" />
              Drawing Sheets ({filteredDrawings.length})
            </span>
            <span className="text-slate-500">
              {disciplineFilter === 'ALL' ? 'Struct & Arch' : disciplineFilter}
            </span>
          </div>

          {filteredDrawings.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <FileCode2 className="w-7 h-7 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-900">No matching drawings</p>
              <p className="text-xs text-slate-500">
                Upload a CAD (.dxf/.dwg) or PDF drawing for {buildingFilter === 'ALL' ? 'this discipline' : buildingFilter}.
              </p>
              <button
                type="button"
                onClick={() => {
                  resetModal();
                  setShowUploadModal(true);
                }}
                className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium rounded-lg"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload Sheet
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 max-h-[580px] overflow-y-auto">
              {filteredDrawings.map((d) => {
                const Icon = getFormatIcon(d.format);
                const isActive = activeDrawing?.id === d.id;
                const discColor =
                  d.discipline === 'Structural' ? 'text-blue-700' : 'text-emerald-700';

                return (
                  <div
                    key={d.id}
                    className={`p-3.5 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-blue-50 ring-1 ring-inset ring-blue-200'
                        : 'hover:bg-slate-50'
                    }`}
                    onClick={() => setSelectedId(d.id)}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <Icon className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span className="font-mono-tabular font-semibold text-slate-900">
                            {d.drawingNumber}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className={`font-semibold ${discColor}`}>{d.discipline}</span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="font-mono-tabular font-semibold text-slate-800">
                            {d.building}
                          </span>
                        </div>
                        <div className="text-xs font-medium text-slate-900 line-clamp-2">
                          {d.title}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-tabular">
                          Rev {d.revision} · {d.sheetScale} · {d.format.toUpperCase()} · {formatFileSize(d.sizeBytes)}
                        </div>
                      </div>

                      {confirmDeleteId === d.id ? (
                        <div
                          className="flex flex-col items-end gap-1 shrink-0 text-[11px]"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => void handleDelete(d)}
                            className="font-semibold text-red-700 hover:underline"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId('')}
                            className="text-slate-500 hover:text-slate-800"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Delete drawing ${d.drawingNumber}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteId(d.id);
                          }}
                          className="p-1 text-slate-400 hover:text-red-700 rounded shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Active Drawing Viewer & Details */}
        <section className="lg:col-span-8 space-y-4">
          {activeDrawing ? (
            <>
              <DrawingCanvasViewer
                drawing={activeDrawing}
                fileBlob={selectedBlob}
                dxfTextOverride={activeDrawing.isSample ? getSampleDxfText(activeDrawing.id) : null}
              />

              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900">
                    Sheet Notes &amp; Extracted Title-Block Details
                  </span>
                  <span className="text-slate-500 font-mono-tabular">
                    File: {activeDrawing.fileName}
                  </span>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">
                  {activeDrawing.extractedNotes || 'No title-block notes recorded for this drawing yet.'}
                </p>
              </div>
            </>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-14 text-center space-y-2">
              <Layers className="w-8 h-8 text-slate-400 mx-auto" />
              <h3 className="text-sm font-semibold text-slate-900">Select or upload a drawing</h3>
              <p className="text-xs text-slate-500">
                Choose any Structural or Architectural sheet from the left list to pan, zoom, and inspect CAD layers.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* Upload Drawing Modal */}
      {showUploadModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Upload CAD or PDF Drawing"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">Upload CAD / PDF Drawing</h3>
              <button
                type="button"
                aria-label="Close upload drawing modal"
                onClick={() => setShowUploadModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalError && (
              <div role="alert" className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs">
                {modalError}
              </div>
            )}

            <form onSubmit={handleSaveNewDrawing} className="space-y-4 text-sm">
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".dxf,.dwg,.pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*"
                  aria-label="Select CAD or PDF drawing file"
                  className="hidden"
                  onChange={(e) => handleFileChosen(e.target.files?.[0] ?? null)}
                />
                <div className="border-2 border-dashed border-slate-300 hover:border-blue-600 rounded-xl p-5 text-center bg-slate-50 space-y-2">
                  <Upload className="w-5 h-5 text-slate-500 mx-auto" />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-800"
                  >
                    {pendingFile ? `Selected: ${pendingFile.name} (${formatFileSize(pendingFile.size)})` : 'Choose DXF, DWG, PDF, or Image drawing'}
                  </button>
                  <p className="text-[11px] text-slate-500">
                    {isFirebaseConnected
                      ? 'Files stay stored locally in your browser (IndexedDB); only text metadata syncs to Firestore.'
                      : 'Files stay stored locally in your browser so CAD/PDF viewing works immediately offline.'}
                  </p>
                </div>
              </div>

              {pendingFile && pendingFormat !== 'dwg' && (
                <button
                  type="button"
                  onClick={() => void handleReadTitleBlock()}
                  disabled={isAnalyzing}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 bg-slate-100 hover:bg-slate-200 disabled:bg-slate-100 text-slate-800 text-xs font-semibold rounded-lg transition-colors"
                >
                  {isAnalyzing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Reading title block &amp; classifying...
                    </>
                  ) : (
                    <>
                      <ScanText className="w-3.5 h-3.5 text-blue-700" />
                      Auto-Read Title Block (Building, Discipline &amp; Sheet No.)
                    </>
                  )}
                </button>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="dwg-no" className="block text-xs font-medium text-slate-700 mb-1">
                    Drawing Number *
                  </label>
                  <input
                    id="dwg-no"
                    type="text"
                    required
                    value={drawingNumber}
                    onChange={(e) => setDrawingNumber(e.target.value)}
                    placeholder="e.g. S-A11-102"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="dwg-disc" className="block text-xs font-medium text-slate-700 mb-1">
                    Discipline *
                  </label>
                  <select
                    id="dwg-disc"
                    value={discipline}
                    onChange={(e) => setDiscipline(e.target.value as DrawingDiscipline)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                  >
                    <option value="Structural">Structural</option>
                    <option value="Architectural">Architectural</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="dwg-title" className="block text-xs font-medium text-slate-700 mb-1">
                  Drawing Title *
                </label>
                <input
                  id="dwg-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Level 4 Beam & Slab Reinforcement Plan"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="dwg-bldg" className="block text-xs font-medium text-slate-700 mb-1">
                    Building / Corridor *
                  </label>
                  <select
                    id="dwg-bldg"
                    value={building}
                    onChange={(e) => setBuilding(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular bg-white"
                  >
                    {ALLOWED_BUILDINGS.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="dwg-rev" className="block text-xs font-medium text-slate-700 mb-1">
                    Revision
                  </label>
                  <input
                    id="dwg-rev"
                    type="text"
                    value={revision}
                    onChange={(e) => setRevision(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="dwg-scale" className="block text-xs font-medium text-slate-700 mb-1">
                    Scale
                  </label>
                  <input
                    id="dwg-scale"
                    type="text"
                    value={sheetScale}
                    onChange={(e) => setSheetScale(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="dwg-notes" className="block text-xs font-medium text-slate-700 mb-1">
                  Extracted Notes / Key Callouts
                </label>
                <textarea
                  id="dwg-notes"
                  rows={3}
                  value={extractedNotes}
                  onChange={(e) => setExtractedNotes(e.target.value)}
                  placeholder="Gridlines, concrete grade, grano specs, door schedules, revision summary..."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowUploadModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving || !pendingFile}
                  className="px-4 py-2 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 text-white text-sm font-medium rounded-lg transition-colors"
                >
                  {isSaving ? 'Saving...' : 'Save Drawing'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
