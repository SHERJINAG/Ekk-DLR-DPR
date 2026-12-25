import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Calendar,
  Camera,
  Columns2,
  ExternalLink,
  Image as ImageIcon,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ALLOWED_BUILDINGS } from '../constants/buildings';
import type { ProgressPhotoEntry, ReportEntry } from '../types/reports';
import { deletePhotoBlob, getPhotoBlob, savePhotoBlob } from '../utils/photosStore';

interface PhotoProgressViewProps {
  photos: ProgressPhotoEntry[];
  reports: ReportEntry[];
  ownerId: string;
  isFirebaseConnected: boolean;
  onSavePhoto: (entry: ProgressPhotoEntry) => Promise<void>;
  onDeletePhoto: (id: string) => Promise<void>;
  onJumpToBuildingReports: (building: string) => void;
}

const FLOOR_OPTIONS = ['Basement', 'Ground', 'Level 1', 'Level 2', 'Level 3', 'Level 4', 'Level 5', 'Terrace'];

function usePhotoUrl(entry: ProgressPhotoEntry | null, side: 'before' | 'after'): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!entry) {
      setUrl(null);
      return;
    }

    const sampleUrl = side === 'before' ? entry.beforeSampleUrl : entry.afterSampleUrl;
    const hasLocal = side === 'before' ? entry.hasLocalBeforeBlob : entry.hasLocalAfterBlob;

    if (sampleUrl) {
      setUrl(sampleUrl);
      return;
    }

    if (!hasLocal) {
      setUrl(null);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;
    getPhotoBlob(`${entry.id}_${side}`)
      .then((blob) => {
        if (cancelled) return;
        if (blob) {
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        } else {
          setUrl(null);
        }
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [entry?.id, entry?.beforeSampleUrl, entry?.afterSampleUrl, entry?.hasLocalBeforeBlob, entry?.hasLocalAfterBlob, side]);

  return url;
}

function PhotoFrameFallback({ label, date }: { label: string; date: string }) {
  return (
    <div className="w-full h-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-200 flex flex-col items-center justify-center p-6 text-center">
      <ImageIcon className="w-8 h-8 text-slate-400 mb-2" />
      <span className="text-xs font-semibold text-slate-700">{label}</span>
      <span className="text-[11px] font-mono-tabular text-slate-500 mt-1">{date || 'No photo attached'}</span>
    </div>
  );
}

function ThumbnailCardImage({ entry, side }: { entry: ProgressPhotoEntry; side: 'before' | 'after' }) {
  const url = usePhotoUrl(entry, side);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [url]);

  if (!url || failed) {
    return (
      <div className="w-full h-full bg-slate-100 flex items-center justify-center text-slate-400">
        <ImageIcon className="w-4 h-4" />
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={`${entry.title} — ${side}`}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-full h-full object-cover"
    />
  );
}

export function PhotoProgressView({
  photos,
  reports,
  ownerId,
  isFirebaseConnected,
  onSavePhoto,
  onDeletePhoto,
  onJumpToBuildingReports,
}: PhotoProgressViewProps) {
  const [buildingFilter, setBuildingFilter] = useState<string>('ALL');
  const [floorFilter, setFloorFilter] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [compareMode, setCompareMode] = useState<'slider' | 'sidebyside'>('slider');
  const [splitPct, setSplitPct] = useState<number>(50);
  const [selectedId, setSelectedId] = useState<string>(photos[0]?.id ?? '');
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [beforeImgFailed, setBeforeImgFailed] = useState(false);
  const [afterImgFailed, setAfterImgFailed] = useState(false);

  // Add modal form state
  const [title, setTitle] = useState('');
  const [building, setBuilding] = useState<string>('C02');
  const [floorLevel, setFloorLevel] = useState<string>('Level 2');
  const [zone, setZone] = useState<string>('');
  const [trade, setTrade] = useState<string>('Grano');
  const [subcontractor, setSubcontractor] = useState<string>('');
  const [workPackage, setWorkPackage] = useState<string>('');
  const [linkedReportId, setLinkedReportId] = useState<string>('');
  const [beforeDate, setBeforeDate] = useState<string>(
    new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10)
  );
  const [afterDate, setAfterDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [beforeCaption, setBeforeCaption] = useState<string>('');
  const [afterCaption, setAfterCaption] = useState<string>('');
  const [completionPct, setCompletionPct] = useState<number>(75);
  const [beforeFile, setBeforeFile] = useState<File | null>(null);
  const [afterFile, setAfterFile] = useState<File | null>(null);
  const [saveError, setSaveError] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const draggingSplitRef = useRef<boolean>(false);

  const floorLevels = useMemo(() => {
    const unique = [...new Set(photos.map((p) => p.floorLevel))].sort();
    return unique;
  }, [photos]);

  const countsByBuilding = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of photos) {
      map.set(p.building, (map.get(p.building) ?? 0) + 1);
    }
    return map;
  }, [photos]);

  const filteredPhotos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...photos]
      .filter((p) => {
        if (buildingFilter !== 'ALL' && p.building !== buildingFilter) return false;
        if (floorFilter !== 'ALL' && p.floorLevel !== floorFilter) return false;
        if (!q) return true;
        return (
          p.title.toLowerCase().includes(q) ||
          p.building.toLowerCase().includes(q) ||
          p.floorLevel.toLowerCase().includes(q) ||
          p.trade.toLowerCase().includes(q) ||
          p.subcontractor.toLowerCase().includes(q) ||
          p.workPackage.toLowerCase().includes(q) ||
          p.zone.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (a.afterDate < b.afterDate ? 1 : a.afterDate > b.afterDate ? -1 : 0));
  }, [photos, buildingFilter, floorFilter, search]);

  const activePhoto = useMemo(() => {
    return (
      filteredPhotos.find((p) => p.id === selectedId) ??
      filteredPhotos[0] ??
      null
    );
  }, [filteredPhotos, selectedId]);

  useEffect(() => {
    if (activePhoto && activePhoto.id !== selectedId) {
      setSelectedId(activePhoto.id);
    }
  }, [activePhoto, selectedId]);

  const beforeUrl = usePhotoUrl(activePhoto, 'before');
  const afterUrl = usePhotoUrl(activePhoto, 'after');

  useEffect(() => {
    setBeforeImgFailed(false);
    setAfterImgFailed(false);
    setSplitPct(50);
  }, [activePhoto?.id]);

  const updateSplitFromClientX = (clientX: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const raw = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(4, Math.min(96, Math.round(raw))));
  };

  const handleLinkDprChange = (reportId: string) => {
    setLinkedReportId(reportId);
    const match = reports.find((r) => r.id === reportId);
    if (match) {
      setBuilding(match.building);
      setTrade(match.trade);
      setSubcontractor(match.subcontractor);
      setWorkPackage(match.workPackage);
      setAfterDate(match.reportDate);
      if (!title.trim()) {
        setTitle(`${match.building} ${match.workPackage}`);
      }
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError('');
    if (!title.trim()) {
      setSaveError('Enter a milestone title for the progress photos.');
      return;
    }
    if (!beforeFile && !afterFile) {
      setSaveError('Upload at least one Before or After construction photo.');
      return;
    }

    setSaving(true);
    try {
      const id = `photo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      if (beforeFile) await savePhotoBlob(`${id}_before`, beforeFile);
      if (afterFile) await savePhotoBlob(`${id}_after`, afterFile);

      const nowIso = new Date().toISOString();
      const entry: ProgressPhotoEntry = {
        id,
        ownerId,
        title: title.trim(),
        building,
        floorLevel: floorLevel.trim() || 'Ground',
        zone: zone.trim(),
        trade: trade.trim() || 'Civil',
        subcontractor: subcontractor.trim() || 'Direct Crew',
        workPackage: workPackage.trim() || title.trim(),
        beforeDate,
        afterDate,
        linkedReportId,
        beforeCaption: beforeCaption.trim(),
        afterCaption: afterCaption.trim(),
        hasLocalBeforeBlob: Boolean(beforeFile),
        hasLocalAfterBlob: Boolean(afterFile),
        completionPct: Math.max(0, Math.min(100, Number(completionPct) || 0)),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await onSavePhoto(entry);
      setSelectedId(id);
      setShowAddModal(false);
      setTitle('');
      setZone('');
      setBeforeCaption('');
      setAfterCaption('');
      setBeforeFile(null);
      setAfterFile(null);
      setLinkedReportId('');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save progress photo entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (entry: ProgressPhotoEntry) => {
    await deletePhotoBlob(`${entry.id}_before`).catch(() => undefined);
    await deletePhotoBlob(`${entry.id}_after`).catch(() => undefined);
    await onDeletePhoto(entry.id);
  };

  const avgCompletion = useMemo(() => {
    if (photos.length === 0) return 0;
    return Math.round(photos.reduce((s, p) => s + p.completionPct, 0) / photos.length);
  }, [photos]);

  const coveredBuildingsCount = countsByBuilding.size;

  return (
    <div className="space-y-6" data-testid="photo-progress-view">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h2
            className="text-xl font-semibold text-slate-900 tracking-tight"
            style={{ textWrap: 'balance' }}
          >
            Photo Progress Timeline
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Building-wise before and after site milestones linked to DPR dates and floor levels.
            {isFirebaseConnected && ' Metadata syncs to Firestore while uploaded photos remain stored locally in this browser.'}
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden md:flex items-center gap-4 pr-4 border-r border-slate-200 text-xs text-slate-600 font-mono-tabular">
            <span>{photos.length} pairs</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span>{coveredBuildingsCount} zones</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="font-semibold text-slate-900">{avgCompletion}% avg progress</span>
          </div>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Before / After
          </button>
        </div>
      </div>

      {/* Filters & Building Selector */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setCompareMode('slider')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  compareMode === 'slider'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Split Slider
              </button>
              <button
                type="button"
                onClick={() => setCompareMode('sidebyside')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  compareMode === 'sidebyside'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                Side-by-Side
              </button>
            </div>

            <select
              aria-label="Filter photos by floor level"
              value={floorFilter}
              onChange={(e) => setFloorFilter(e.target.value)}
              className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="ALL">All Floor Levels</option>
              {floorLevels.map((fl) => (
                <option key={fl} value={fl}>
                  {fl}
                </option>
              ))}
            </select>
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search zone, trade, PRW..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setBuildingFilter('ALL')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              buildingFilter === 'ALL'
                ? 'bg-blue-700 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            All Buildings ({photos.length})
          </button>
          <span aria-hidden="true" className="text-slate-300 px-0.5">|</span>
          {ALLOWED_BUILDINGS.map((b) => {
            const c = countsByBuilding.get(b) ?? 0;
            return (
              <button
                key={b}
                type="button"
                onClick={() => setBuildingFilter(b)}
                className={`px-2.5 py-1 text-xs font-mono-tabular font-medium rounded-md transition-colors whitespace-nowrap ${
                  buildingFilter === b
                    ? 'bg-blue-700 text-white'
                    : c > 0
                    ? 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                    : 'bg-white border border-slate-200 text-slate-400 hover:text-slate-700'
                }`}
              >
                {b}{c > 0 ? ` (${c})` : ''}
              </button>
            );
          })}
        </div>
      </div>

      {/* Empty State */}
      {!activePhoto ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3">
          <Camera className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="text-base font-semibold text-slate-900">
            No progress photos match this filter
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Upload a before and after pair linked to a DPR date and floor level, or reset the building filter to review all site milestones.
          </p>
          <button
            type="button"
            onClick={() => {
              setBuildingFilter('ALL');
              setFloorFilter('ALL');
              setSearch('');
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white text-xs font-medium rounded-lg hover:bg-slate-800 transition-colors"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Primary Comparison Stage (8 cols) */}
          <section className="xl:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
            {/* Stage Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono-tabular">
                  <span className="font-semibold text-blue-700">{activePhoto.building}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activePhoto.floorLevel}</span>
                  {activePhoto.zone && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-sans">{activePhoto.zone}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="font-sans">{activePhoto.trade}</span>
                </div>
                <h3 className="text-base font-semibold text-slate-900 mt-1 truncate">
                  {activePhoto.title}
                </h3>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div className="text-right">
                  <div className="text-xs font-mono-tabular font-semibold text-slate-900">
                    {activePhoto.completionPct}% complete
                  </div>
                  <div className="text-[11px] text-slate-500 truncate max-w-[180px]">
                    {activePhoto.subcontractor}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onJumpToBuildingReports(activePhoto.building)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
                  DPR Logs
                </button>
              </div>
            </div>

            {/* Viewer Canvas */}
            {compareMode === 'slider' ? (
              <div className="relative bg-slate-950">
                <div
                  ref={stageRef}
                  onPointerDown={(e) => {
                    draggingSplitRef.current = true;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    updateSplitFromClientX(e.clientX);
                  }}
                  onPointerMove={(e) => {
                    if (!draggingSplitRef.current) return;
                    updateSplitFromClientX(e.clientX);
                  }}
                  onPointerUp={() => {
                    draggingSplitRef.current = false;
                  }}
                  onPointerCancel={() => {
                    draggingSplitRef.current = false;
                  }}
                  className="relative aspect-[16/9] w-full overflow-hidden select-none cursor-ew-resize touch-none"
                >
                  {/* Base Layer: AFTER */}
                  {afterUrl && !afterImgFailed ? (
                    <img
                      src={afterUrl}
                      alt={`${activePhoto.title} after`}
                      referrerPolicy="no-referrer"
                      onError={() => setAfterImgFailed(true)}
                      className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                    />
                  ) : (
                    <div className="absolute inset-0">
                      <PhotoFrameFallback label="After Photo" date={activePhoto.afterDate} />
                    </div>
                  )}

                  {/* Clipped Layer: BEFORE */}
                  <div
                    className="absolute inset-0 overflow-hidden pointer-events-none"
                    style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                  >
                    {beforeUrl && !beforeImgFailed ? (
                      <img
                        src={beforeUrl}
                        alt={`${activePhoto.title} before`}
                        referrerPolicy="no-referrer"
                        onError={() => setBeforeImgFailed(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <PhotoFrameFallback label="Before Photo" date={activePhoto.beforeDate} />
                    )}
                  </div>

                  {/* Measured Bottom Gradient Scrim + Date Labels */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-slate-950/80 via-slate-950/35 to-transparent flex items-end justify-between px-4 pb-3">
                    <div className="text-white">
                      <div className="text-[11px] font-medium text-slate-200">Before</div>
                      <div className="text-xs font-mono-tabular font-semibold">{activePhoto.beforeDate}</div>
                    </div>
                    <div className="text-white text-right">
                      <div className="text-[11px] font-medium text-slate-200">After (Linked DPR)</div>
                      <div className="text-xs font-mono-tabular font-semibold">{activePhoto.afterDate}</div>
                    </div>
                  </div>

                  {/* Split Handle */}
                  <div
                    className="pointer-events-none absolute top-0 bottom-0 w-px bg-white/95 shadow-[0_0_8px_rgba(0,0,0,0.45)]"
                    style={{ left: `${splitPct}%` }}
                  >
                    <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white text-slate-900 border border-slate-300 shadow-md flex items-center justify-center">
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                    </div>
                  </div>
                </div>

                {/* Accessible Keyboard Slider Control */}
                <div className="px-5 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-4">
                  <span className="text-[11px] font-mono-tabular text-slate-600 whitespace-nowrap">
                    Drag divider or slide ({splitPct}% Before / {100 - splitPct}% After)
                  </span>
                  <input
                    type="range"
                    min={4}
                    max={96}
                    value={splitPct}
                    onChange={(e) => setSplitPct(Number(e.target.value))}
                    aria-label="Compare before and after photo"
                    className="w-40 accent-blue-700 cursor-pointer"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200 bg-slate-50">
                <div className="flex flex-col">
                  <div className="aspect-[16/10] w-full overflow-hidden relative bg-slate-200">
                    {beforeUrl && !beforeImgFailed ? (
                      <img
                        src={beforeUrl}
                        alt={`${activePhoto.title} before`}
                        referrerPolicy="no-referrer"
                        onError={() => setBeforeImgFailed(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <PhotoFrameFallback label="Before Photo" date={activePhoto.beforeDate} />
                    )}
                    <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-slate-950/75 to-transparent flex items-end px-3.5 pb-2.5 text-white text-xs font-mono-tabular">
                      Before · {activePhoto.beforeDate}
                    </div>
                  </div>
                </div>
                <div className="flex flex-col">
                  <div className="aspect-[16/10] w-full overflow-hidden relative bg-slate-200">
                    {afterUrl && !afterImgFailed ? (
                      <img
                        src={afterUrl}
                        alt={`${activePhoto.title} after`}
                        referrerPolicy="no-referrer"
                        onError={() => setAfterImgFailed(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <PhotoFrameFallback label="After Photo" date={activePhoto.afterDate} />
                    )}
                    <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-slate-950/75 to-transparent flex items-end px-3.5 pb-2.5 text-white text-xs font-mono-tabular">
                      After · {activePhoto.afterDate}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Captions & Linked DPR Metadata Footer */}
            <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5 border-t border-slate-200">
              <div>
                <div className="text-xs font-semibold text-slate-900 flex items-center gap-2">
                  <span>Before Snapshot</span>
                  <span className="font-mono-tabular font-normal text-slate-500">
                    {activePhoto.beforeDate}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  {activePhoto.beforeCaption || 'Initial condition captured prior to milestone execution.'}
                </p>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-900 flex items-center gap-2">
                  <span>After Snapshot</span>
                  <span className="font-mono-tabular font-normal text-slate-500">
                    {activePhoto.afterDate}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  {activePhoto.afterCaption || 'Completed stage verified against daily DPR work package.'}
                </p>
              </div>
            </div>
          </section>

          {/* Right Rail: Chronological Building Timeline List (4 cols) */}
          <aside className="xl:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 flex items-center gap-2">
                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                Milestone Timeline ({filteredPhotos.length})
              </span>
              <span className="text-[11px] font-mono-tabular text-slate-500">Newest first</span>
            </div>

            <div className="divide-y divide-slate-200 max-h-[600px] overflow-y-auto">
              {filteredPhotos.map((item) => {
                const isSelected = activePhoto?.id === item.id;
                return (
                  <div
                    key={item.id}
                    onClick={() => setSelectedId(item.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(item.id);
                      }
                    }}
                    className={`p-3.5 cursor-pointer transition-colors ${
                      isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono-tabular text-slate-500">
                          <span className="font-semibold text-slate-900">{item.building}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.floorLevel}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.afterDate}</span>
                        </div>
                        <div className="text-xs font-semibold text-slate-900 mt-1 line-clamp-1">
                          {item.title}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Delete photo milestone ${item.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDelete(item);
                        }}
                        className="p-1 text-slate-400 hover:text-red-700 rounded transition-colors shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Paired Mini Thumbnails */}
                    <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                      <div className="relative aspect-[16/9] rounded-md overflow-hidden border border-slate-200">
                        <ThumbnailCardImage entry={item} side="before" />
                        <span className="absolute bottom-1 left-1 text-[10px] font-mono-tabular text-white bg-slate-950/70 px-1 rounded">
                          Before
                        </span>
                      </div>
                      <div className="relative aspect-[16/9] rounded-md overflow-hidden border border-slate-200">
                        <ThumbnailCardImage entry={item} side="after" />
                        <span className="absolute bottom-1 left-1 text-[10px] font-mono-tabular text-white bg-slate-950/70 px-1 rounded">
                          After
                        </span>
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-600 truncate">{item.subcontractor}</span>
                      <span className="font-mono-tabular font-semibold text-slate-800 shrink-0">
                        {item.completionPct}%
                      </span>
                    </div>
                    <div className="mt-1 h-1 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-200 ${
                          item.completionPct >= 95 ? 'bg-emerald-600' : 'bg-blue-700'
                        }`}
                        style={{ width: `${item.completionPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {/* Add Before/After Photo Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add before and after progress photos"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white z-10">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Add Progress Photo Pair
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Photos stay in local browser storage; metadata links directly to your DPR date and building.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="p-5 space-y-4">
              {saveError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {saveError}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Link Existing DPR / DLR Record (Optional)
                </label>
                <select
                  value={linkedReportId}
                  onChange={(e) => handleLinkDprChange(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="">Select DPR record to auto-fill details...</option>
                  {reports.slice(0, 40).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.reportDate} · {r.building} · {r.workPackage} ({r.subcontractor})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Milestone Title
                  </label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g., Corridor C04 Chilled Water Riser Rough-in"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Building / Corridor
                  </label>
                  <select
                    value={building}
                    onChange={(e) => setBuilding(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {ALLOWED_BUILDINGS.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Floor Level
                  </label>
                  <select
                    value={floorLevel}
                    onChange={(e) => setFloorLevel(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {FLOOR_OPTIONS.map((fl) => (
                      <option key={fl} value={fl}>{fl}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Zone / Grid Reference
                  </label>
                  <input
                    type="text"
                    value={zone}
                    onChange={(e) => setZone(e.target.value)}
                    placeholder="e.g., Bay 1–4 / Grid D4"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Trade
                  </label>
                  <input
                    type="text"
                    value={trade}
                    onChange={(e) => setTrade(e.target.value)}
                    placeholder="Grano, Concrete, MEP, Doors..."
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Contractor (PRW)
                  </label>
                  <input
                    type="text"
                    value={subcontractor}
                    onChange={(e) => setSubcontractor(e.target.value)}
                    placeholder="e.g., Deccan Grano & Floorings"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Completion (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={completionPct}
                    onChange={(e) => setCompletionPct(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-800">Before Photo &amp; Date</label>
                  <input
                    type="date"
                    value={beforeDate}
                    onChange={(e) => setBeforeDate(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                  />
                  <label className="flex flex-col items-center justify-center gap-1.5 p-3 border border-dashed border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50 text-xs text-slate-600">
                    <Upload className="w-4 h-4 text-slate-400" />
                    <span className="truncate max-w-full">
                      {beforeFile ? beforeFile.name : 'Choose Before Image'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => setBeforeFile(e.target.files?.[0] ?? null)}
                    />
                  </label>
                  <textarea
                    rows={2}
                    value={beforeCaption}
                    onChange={(e) => setBeforeCaption(e.target.value)}
                    placeholder="Initial site condition notes..."
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg resize-none"
                  />
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-800">After Photo &amp; Date</label>
                  <input
                    type="date"
                    value={afterDate}
                    onChange={(e) => setAfterDate(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                  />
                  <label className="flex flex-col items-center justify-center gap-1.5 p-3 border border-dashed border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50 text-xs text-slate-600">
                    <Upload className="w-4 h-4 text-slate-400" />
                    <span className="truncate max-w-full">
                      {afterFile ? afterFile.name : 'Choose After Image'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => setAfterFile(e.target.files?.[0] ?? null)}
                    />
                  </label>
                  <textarea
                    rows={2}
                    value={afterCaption}
                    onChange={(e) => setAfterCaption(e.target.value)}
                    placeholder="Completed progress / DPR notes..."
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg resize-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-lg"
                >
                  {saving ? 'Saving...' : 'Save Photo Pair'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
