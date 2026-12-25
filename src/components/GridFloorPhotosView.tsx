import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Camera,
  CheckCircle2,
  FileSpreadsheet,
  Grid3X3,
  Image as ImageIcon,
  Layers,
  Loader2,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ALLOWED_BUILDINGS } from '../constants/buildings';
import { getAuthToken } from '../lib/authClient';
import { dbUploadDlrPhoto } from '../lib/dbClient';
import type { ProgressPhotoEntry, ReportEntry } from '../types/reports';
import { exportDprExcel } from '../utils/dprExcelExport';
import { deletePhotoBlob, getPhotoBlob, savePhotoBlob } from '../utils/photosStore';
import { MiniFloorTapGrid } from './MiniFloorTapGrid';

interface GridFloorPhotosViewProps {
  photos: ProgressPhotoEntry[];
  reports: ReportEntry[];
  ownerId: string;
  defaultDate: string;
  isFirebaseConnected: boolean;
  canUploadServerCopy?: boolean;
  defaultContractorId?: string;
  defaultContractorName?: string;
  onSavePhoto: (entry: ProgressPhotoEntry) => Promise<void>;
  onDeletePhoto: (id: string) => Promise<void>;
}

const FLOOR_LEVEL_OPTIONS = [
  'Basement',
  'Ground Floor',
  'Level 1',
  'Level 2',
  'Level 3',
  'Level 4',
  'Level 5',
  'Terrace',
] as const;

const QUICK_TRADES = [
  'General',
  'Earthworks',
  'Concrete',
  'Shuttering',
  'Bar Bending',
  'Masonry',
  'Plastering',
  'Flooring',
  'Tiles',
  'Grano',
  'Painting',
  'Waterproofing',
  'MEP',
] as const;

interface StagedPhoto {
  id: string;
  name: string;
  blob: Blob;
  dataUrl: string;
  sizeBytes: number;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(blob);
  });
}

async function compressImageFile(file: File): Promise<{ blob: Blob; dataUrl: string }> {
  const rawUrl = await readBlobAsDataUrl(file);
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { blob: file, dataUrl: rawUrl };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const targetW = Math.max(1, Math.round((img.width || 1) * scale));
      const targetH = Math.max(1, Math.round((img.height || 1) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ blob: file, dataUrl: rawUrl });
        return;
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const jpegUrl = canvas.toDataURL('image/jpeg', 0.78);
      canvas.toBlob(
        (b) => {
          if (b) {
            resolve({ blob: b, dataUrl: jpegUrl });
          } else {
            resolve({ blob: file, dataUrl: rawUrl });
          }
        },
        'image/jpeg',
        0.78
      );
    };
    img.onerror = () => resolve({ blob: file, dataUrl: rawUrl });
    img.src = rawUrl;
  });
}

function useGridPhotoUrl(entry: ProgressPhotoEntry | null): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!entry) {
      setUrl(null);
      return;
    }

    if (entry.beforeSampleUrl) {
      setUrl(entry.beforeSampleUrl);
      return;
    }

    if (entry.afterSampleUrl) {
      setUrl(entry.afterSampleUrl);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;

    const load = async () => {
      try {
        const localBefore = await getPhotoBlob(`${entry.id}_before`);
        if (localBefore && !cancelled) {
          objectUrl = URL.createObjectURL(localBefore);
          setUrl(objectUrl);
          return;
        }
        const localAfter = await getPhotoBlob(`${entry.id}_after`);
        if (localAfter && !cancelled) {
          objectUrl = URL.createObjectURL(localAfter);
          setUrl(objectUrl);
          return;
        }
      } catch {
        /* try server copy next */
      }

      // Fallback: fetch shared copy from backend photo endpoint (authenticated)
      const token = getAuthToken();
      if (!token) {
        if (!cancelled) setUrl(null);
        return;
      }
      try {
        const res = await fetch(`/api/db/dlr-photos/${encodeURIComponent(`grid_${entry.id}`)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          if (!cancelled) setUrl(null);
          return;
        }
        const payload = (await res.json()) as { photo?: { dataUrl?: string } };
        const dataUrl = payload.photo?.dataUrl;
        if (dataUrl && !cancelled) {
          setUrl(dataUrl);
          // Warm IndexedDB cache best-effort
          try {
            const blob = await (await fetch(dataUrl)).blob();
            await savePhotoBlob(`${entry.id}_before`, blob);
          } catch {
            /* ignore cache error */
          }
          return;
        }
      } catch {
        /* unavailable */
      }
      if (!cancelled) setUrl(null);
    };

    void load();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [entry?.id, entry?.beforeSampleUrl, entry?.afterSampleUrl, entry?.hasLocalBeforeBlob, entry?.hasLocalAfterBlob]);

  return url;
}

function GridPhotoThumb({
  entry,
  onClick,
}: {
  entry: ProgressPhotoEntry;
  onClick: () => void;
}) {
  const url = useGridPhotoUrl(entry);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [url]);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Preview photo for ${entry.building} ${entry.floorLevel} Grid ${entry.zone}`}
      className="relative w-full h-44 bg-slate-100 overflow-hidden flex items-center justify-center group cursor-zoom-in"
    >
      {url && !failed ? (
        <img
          src={url}
          alt={`${entry.building} ${entry.floorLevel} Grid ${entry.zone}`}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
        />
      ) : (
        <div className="flex flex-col items-center justify-center text-slate-400 p-4 text-center">
          <ImageIcon className="w-7 h-7 mb-1.5" />
          <span className="text-[11px] font-medium">Photo on another device</span>
        </div>
      )}
      <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-[#0c1424]/90 text-white text-[10px] font-mono-tabular font-bold">
        {entry.building} · {entry.floorLevel}
      </span>
      <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-emerald-700/95 text-white text-[10px] font-mono-tabular font-bold">
        Grid {entry.zone || 'General'}
      </span>
    </button>
  );
}

export function GridFloorPhotosView({
  photos,
  reports,
  ownerId,
  defaultDate,
  isFirebaseConnected,
  canUploadServerCopy = true,
  defaultContractorId = 'site_grid_photo',
  defaultContractorName = '',
  onSavePhoto,
  onDeletePhoto,
}: GridFloorPhotosViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Step 1: Building & Floor selection
  const [selectedBuilding, setSelectedBuilding] = useState<string>(ALLOWED_BUILDINGS[0]);
  const [selectedFloor, setSelectedFloor] = useState<string>('Ground Floor');

  // Step 2: Marked Grid
  const [selectedGrid, setSelectedGrid] = useState<string>('');

  // Step 3: Photo metadata + staged files
  const [photoDate, setPhotoDate] = useState<string>(defaultDate);
  const [trade, setTrade] = useState<string>('General');
  const [workPackage, setWorkPackage] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [stagedPhotos, setStagedPhotos] = useState<StagedPhoto[]>([]);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  // Gallery filters & lightbox
  const [filterBuilding, setFilterBuilding] = useState<string>('ALL');
  const [filterFloor, setFilterFloor] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string>('');
  const [lightboxEntry, setLightboxEntry] = useState<ProgressPhotoEntry | null>(null);
  const lightboxUrl = useGridPhotoUrl(lightboxEntry);

  useEffect(() => {
    if (!lightboxEntry) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxEntry(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxEntry]);

  // Existing photographed grids for currently chosen Building + Floor
  const photographedGridsForFloor = useMemo(() => {
    const codes = new Set<string>();
    for (const p of photos) {
      if (
        p.building.toUpperCase() === selectedBuilding.toUpperCase() &&
        (p.floorLevel || '').toLowerCase() === selectedFloor.toLowerCase() &&
        p.zone?.trim()
      ) {
        codes.add(p.zone.trim().toUpperCase());
      }
    }
    return Array.from(codes);
  }, [photos, selectedBuilding, selectedFloor]);

  const photoCountByBuilding = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of photos) {
      const b = p.building.toUpperCase();
      map.set(b, (map.get(b) ?? 0) + 1);
    }
    return map;
  }, [photos]);

  const filteredGallery = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...photos]
      .filter((p) => {
        if (filterBuilding !== 'ALL' && p.building.toUpperCase() !== filterBuilding) return false;
        if (filterFloor !== 'ALL' && (p.floorLevel || '') !== filterFloor) return false;
        if (!q) return true;
        return (
          p.building.toLowerCase().includes(q) ||
          (p.floorLevel || '').toLowerCase().includes(q) ||
          (p.zone || '').toLowerCase().includes(q) ||
          (p.title || '').toLowerCase().includes(q) ||
          (p.trade || '').toLowerCase().includes(q) ||
          (p.beforeCaption || '').toLowerCase().includes(q) ||
          (p.afterCaption || '').toLowerCase().includes(q) ||
          (p.workPackage || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  }, [photos, filterBuilding, filterFloor, searchQuery]);

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg('');
    setSuccessMsg('');
    const incoming = Array.from(fileList);
    if (stagedPhotos.length + incoming.length > 20) {
      setErrorMsg('You can upload up to 20 photos at once for a grid zone.');
      return;
    }

    const next: StagedPhoto[] = [];
    for (const file of incoming) {
      if (!file.type.startsWith('image/')) {
        setErrorMsg(`"${file.name}" is not an image. Please pick JPG, PNG, or WebP photos.`);
        continue;
      }
      try {
        const compressed = await compressImageFile(file);
        next.push({
          id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          blob: compressed.blob,
          dataUrl: compressed.dataUrl,
          sizeBytes: compressed.blob.size,
        });
      } catch {
        setErrorMsg(`Could not process "${file.name}".`);
      }
    }

    if (next.length > 0) {
      setStagedPhotos((prev) => [...prev, ...next]);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSaveGridPhotos = async () => {
    if (!selectedGrid.trim()) {
      setErrorMsg('Tap a grid cell on the floor grid before uploading photos.');
      return;
    }
    if (stagedPhotos.length === 0) {
      setErrorMsg('Select or capture at least one photo to attach to this grid.');
      return;
    }

    setErrorMsg('');
    setSuccessMsg('');
    setIsSaving(true);
    const cleanGrid = selectedGrid.trim().toUpperCase();
    const nowIso = new Date().toISOString();

    try {
      let savedCount = 0;
      for (const staged of stagedPhotos) {
        const id = `gphoto_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        // Primary instant local blob cache (never puts base64 into Firestore)
        await savePhotoBlob(`${id}_before`, staged.blob);

        const entry: ProgressPhotoEntry = {
          id,
          ownerId,
          title: `${selectedBuilding} · ${selectedFloor} · Grid ${cleanGrid}`,
          building: selectedBuilding,
          floorLevel: selectedFloor,
          zone: cleanGrid,
          trade: trade.trim() || 'General',
          subcontractor: defaultContractorName,
          workPackage: workPackage.trim() || `${selectedFloor} Grid ${cleanGrid}`,
          beforeDate: photoDate,
          afterDate: photoDate,
          beforeCaption: notes.trim() || staged.name,
          afterCaption: notes.trim() || staged.name,
          hasLocalBeforeBlob: true,
          hasLocalAfterBlob: false,
          completionPct: 100,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        await onSavePhoto(entry);

        // Best-effort server-side photo copy for cross-device viewing
        if (canUploadServerCopy) {
          void dbUploadDlrPhoto({
            photoKey: `grid_${id}`,
            dlrId: `grid_${id}`,
            building: selectedBuilding,
            contractorId: defaultContractorId || 'site_grid_photo',
            session: 'Morning',
            dataUrl: staged.dataUrl,
            capturedAt: nowIso,
          }).catch(() => {
            /* local copy and metadata still saved cleanly */
          });
        }
        savedCount += 1;
      }

      setSuccessMsg(
        `Saved ${savedCount} photo${savedCount === 1 ? '' : 's'} to ${selectedBuilding} · ${selectedFloor} · Grid ${cleanGrid}.`
      );
      setStagedPhotos([]);
      setNotes('');
      setWorkPackage('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save grid photos.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await onDeletePhoto(id);
    void deletePhotoBlob(`${id}_before`).catch(() => {});
    void deletePhotoBlob(`${id}_after`).catch(() => {});
    setConfirmDeleteId('');
    if (lightboxEntry?.id === id) setLightboxEntry(null);
  };

  const canSubmit = Boolean(selectedGrid.trim()) && stagedPhotos.length > 0 && !isSaving;

  return (
    <div className="space-y-6" data-testid="grid-floor-photos-view">
      {/* Header */}
      <div className="pb-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight flex items-center gap-2">
            <Grid3X3 className="w-5 h-5 text-[#c81e1e]" />
            Grid &amp; Floor Photo Log
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Pick Building &amp; Floor, tap the Grid cell(s), and upload site photos directly—no drawing uploads needed.
          </p>
        </div>

        <button
          type="button"
          onClick={() => exportDprExcel(reports, photos, { includeDlrReports: true })}
          className="inline-flex items-center gap-2 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap self-start sm:self-auto"
        >
          <FileSpreadsheet className="w-4 h-4" />
          Export DPR Excel
        </button>
      </div>

      {/* Feedback banners */}
      {errorMsg && (
        <div role="alert" className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm">
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-3 rounded-xl text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* 3-Step Grid-Wise Floor-Wise Uploader */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3 bg-[#0c1424] text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
            <Camera className="w-4 h-4 text-amber-400" />
            Quick Grid Photo Upload
          </div>
          <span className="text-[11px] font-mono-tabular text-slate-300">
            {selectedBuilding} · {selectedFloor} ·{' '}
            {selectedGrid ? `Grid ${selectedGrid}` : 'Tap a Grid'}
          </span>
        </div>

        <div className="p-5 space-y-5">
          {/* Step 1: Building + Floor */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-slate-500" />
                1. Building / Corridor
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ALLOWED_BUILDINGS.map((b) => {
                  const active = selectedBuilding === b;
                  const count = photoCountByBuilding.get(b) ?? 0;
                  return (
                    <button
                      key={b}
                      type="button"
                      onClick={() => {
                        setSelectedBuilding(b);
                        setSelectedGrid('');
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-mono-tabular font-bold border transition-colors ${
                        active
                          ? 'bg-[#0c1424] border-[#0c1424] text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {b}
                      {count > 0 && (
                        <span className={`ml-1 text-[10px] ${active ? 'text-amber-300' : 'text-emerald-700'}`}>
                          ({count})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-slate-500" />
                2. Floor Level
              </div>
              <div className="flex flex-wrap gap-1.5">
                {FLOOR_LEVEL_OPTIONS.map((fl) => {
                  const active = selectedFloor === fl;
                  return (
                    <button
                      key={fl}
                      type="button"
                      onClick={() => {
                        setSelectedFloor(fl);
                        setSelectedGrid('');
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        active
                          ? 'bg-[#c81e1e] border-[#c81e1e] text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {fl}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Step 2: Tap Grid */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Grid3X3 className="w-3.5 h-3.5 text-slate-500" />
              3. Mark Grid Cell or Range ({selectedBuilding} · {selectedFloor})
            </div>
            <MiniFloorTapGrid
              value={selectedGrid}
              onChange={setSelectedGrid}
              billedGridCodes={photographedGridsForFloor}
              label={`${selectedBuilding} · ${selectedFloor} Grid`}
              highlightLegendLabel="Has photos"
            />
            {photographedGridsForFloor.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                <span className="font-semibold">Already photographed on {selectedFloor}:</span>
                {photographedGridsForFloor.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setSelectedGrid(g)}
                    className="px-2 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-900 font-mono-tabular font-semibold hover:bg-amber-100"
                  >
                    Grid {g}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Step 3: Photo Details & Multi-Photo Upload */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <div className="space-y-3">
              <div className="text-xs font-bold text-slate-800">
                4. Upload / Capture Photos for{' '}
                <span className="font-mono-tabular text-[#c81e1e]">
                  {selectedBuilding} · {selectedFloor} · {selectedGrid ? `Grid ${selectedGrid}` : '(Select Grid)'}
                </span>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                multiple
                aria-label="Upload grid photos"
                className="hidden"
                onChange={(e) => {
                  void handleFilesSelected(e.target.files);
                }}
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full border-2 border-dashed border-slate-300 hover:border-[#0c1424] bg-slate-50 hover:bg-slate-100/70 rounded-xl p-6 flex flex-col items-center justify-center gap-2 transition-colors"
              >
                <Upload className="w-6 h-6 text-slate-500" />
                <span className="text-sm font-semibold text-slate-800">
                  Tap to Capture or Upload Photos
                </span>
                <span className="text-xs text-slate-500">
                  Select 1 or multiple JPG / PNG / WebP photos (auto-compressed)
                </span>
              </button>

              {stagedPhotos.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {stagedPhotos.map((sp) => (
                    <div
                      key={sp.id}
                      className="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-100"
                    >
                      <button
                        type="button"
                        aria-label={`Remove ${sp.name}`}
                        onClick={() => setStagedPhotos((prev) => prev.filter((item) => item.id !== sp.id))}
                        className="absolute top-1 right-1 z-10 p-0.5 rounded bg-slate-900/80 text-white hover:bg-red-700"
                      >
                        <X className="w-3 h-3" />
                      </button>
                      <img
                        src={sp.dataUrl}
                        alt={sp.name}
                        className="w-full h-20 object-cover"
                      />
                      <div className="px-1.5 py-0.5 text-[9px] font-mono-tabular text-slate-600 bg-white truncate">
                        {formatBytes(sp.sizeBytes)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="gphoto-date" className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Photo Date
                  </label>
                  <input
                    id="gphoto-date"
                    type="date"
                    value={photoDate}
                    onChange={(e) => setPhotoDate(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-2 text-xs font-mono-tabular bg-white"
                  />
                </div>
                <div>
                  <label htmlFor="gphoto-trade" className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Trade / Work Type
                  </label>
                  <select
                    id="gphoto-trade"
                    value={trade}
                    onChange={(e) => setTrade(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-2 text-xs bg-white"
                  >
                    {QUICK_TRADES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="gphoto-wp" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Work Package / Activity (Optional)
                </label>
                <input
                  id="gphoto-wp"
                  type="text"
                  value={workPackage}
                  onChange={(e) => setWorkPackage(e.target.value)}
                  placeholder="e.g., Slab shuttering, Internal plastering, Tile laying"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white"
                />
              </div>

              <div>
                <label htmlFor="gphoto-notes" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Remarks / Inspection Note (Optional)
                </label>
                <textarea
                  id="gphoto-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Add short note for this grid..."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white"
                />
              </div>

              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => void handleSaveGridPhotos()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-bold rounded-lg transition-colors"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Saving Grid Photos...
                  </>
                ) : (
                  <>
                    <Camera className="w-4 h-4" />
                    Save {stagedPhotos.length > 0 ? stagedPhotos.length : ''} Photo
                    {stagedPhotos.length === 1 ? '' : 's'} to{' '}
                    {selectedGrid ? `Grid ${selectedGrid}` : 'Selected Grid'}
                  </>
                )}
              </button>
              <p className="text-[11px] text-slate-500">
                {isFirebaseConnected
                  ? 'Metadata syncs to database & cloud instantly and exports into the DPR Excel "03 - Floor & Grid Photos" sheet.'
                  : 'Metadata saves to the database and exports into the DPR Excel "03 - Floor & Grid Photos" sheet.'}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Saved Floor & Grid Photo Gallery */}
      <section className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Saved Building / Floor / Grid Photos ({filteredGallery.length})
            </h3>
            <p className="text-xs text-slate-500">
              Click any photo to inspect full screen. All rows are included in DPR Excel export.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter gallery by building"
              value={filterBuilding}
              onChange={(e) => setFilterBuilding(e.target.value)}
              className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono-tabular"
            >
              <option value="ALL">All Buildings</option>
              {ALLOWED_BUILDINGS.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter gallery by floor"
              value={filterFloor}
              onChange={(e) => setFilterFloor(e.target.value)}
              className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">All Floors</option>
              {FLOOR_LEVEL_OPTIONS.map((fl) => (
                <option key={fl} value={fl}>
                  {fl}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                aria-label="Search grid photos"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Grid, trade, note..."
                className="bg-white border border-slate-300 rounded-lg pl-8 pr-3 py-1.5 text-xs w-44"
              />
            </div>
          </div>
        </div>

        {filteredGallery.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
            <ImageIcon className="w-7 h-7 text-slate-400 mx-auto" />
            <h4 className="text-sm font-semibold text-slate-800">No grid photos uploaded yet</h4>
            <p className="text-xs text-slate-500">
              Select a building, floor, and grid cell above to upload your first site photo.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredGallery.map((entry) => (
              <article
                key={entry.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
              >
                <GridPhotoThumb entry={entry} onClick={() => setLightboxEntry(entry)} />
                <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 truncate">
                        {entry.workPackage || entry.title}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-slate-500 shrink-0">
                        {entry.afterDate || entry.beforeDate}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 flex items-center gap-1.5 flex-wrap">
                      <span>{entry.trade || 'General'}</span>
                      {entry.subcontractor && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{entry.subcontractor}</span>
                        </>
                      )}
                    </div>
                    {(entry.beforeCaption || entry.afterCaption) && (
                      <p className="text-xs text-slate-600 line-clamp-2">
                        {entry.afterCaption || entry.beforeCaption}
                      </p>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                    <span className="font-mono-tabular text-[11px] text-slate-500">
                      {entry.building} / {entry.floorLevel} / {entry.zone || '—'}
                    </span>

                    {confirmDeleteId === entry.id ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleDelete(entry.id)}
                          className="text-red-700 font-semibold hover:underline"
                        >
                          Delete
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
                        aria-label={`Delete photo ${entry.building} ${entry.floorLevel} Grid ${entry.zone}`}
                        onClick={() => setConfirmDeleteId(entry.id)}
                        className="inline-flex items-center gap-1 text-slate-400 hover:text-red-700 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Fullscreen Lightbox */}
      {lightboxEntry && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Photo preview for ${lightboxEntry.building} ${lightboxEntry.floorLevel} Grid ${lightboxEntry.zone}`}
          className="fixed inset-0 z-50 bg-slate-950/90 flex flex-col p-4 sm:p-6"
          onClick={() => setLightboxEntry(null)}
        >
          <div
            className="max-w-5xl w-full mx-auto flex items-center justify-between text-white pb-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="text-sm font-bold">
                {lightboxEntry.building} · {lightboxEntry.floorLevel} · Grid {lightboxEntry.zone || '—'}
              </div>
              <div className="text-xs text-slate-300 font-mono-tabular">
                {lightboxEntry.afterDate || lightboxEntry.beforeDate} · {lightboxEntry.trade || 'General'}
              </div>
            </div>
            <button
              type="button"
              aria-label="Close photo preview"
              onClick={() => setLightboxEntry(null)}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div
            className="flex-1 max-w-5xl w-full mx-auto flex items-center justify-center overflow-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {lightboxUrl ? (
              <img
                src={lightboxUrl}
                alt={`${lightboxEntry.building} ${lightboxEntry.floorLevel} Grid ${lightboxEntry.zone}`}
                className="max-w-full max-h-[80vh] rounded-lg object-contain"
              />
            ) : (
              <div className="text-slate-300 text-sm">Image preview unavailable on this device.</div>
            )}
          </div>
          {(lightboxEntry.afterCaption || lightboxEntry.beforeCaption) && (
            <div
              className="max-w-5xl w-full mx-auto pt-3 text-center text-xs text-slate-300"
              onClick={(e) => e.stopPropagation()}
            >
              {lightboxEntry.afterCaption || lightboxEntry.beforeCaption}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
