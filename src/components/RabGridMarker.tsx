import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Grid,
  Lock,
  Minus,
  PenTool,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  GRID_COLUMNS,
  GRID_ROWS,
  type GridBounds,
  type MarkedGridRegion,
  type NormalizedRect,
  type WorkCategory,
} from '../types/rab';
import type { AllowedBuilding } from '../constants/buildings';
import {
  GRID_CANVAS_H,
  GRID_CANVAS_W,
  GRID_PLOT,
  findGridConflicts,
  getWorkCategoryMeta,
  gridBoundsToCode,
  gridBoundsToPixelRect,
  parseGridCodeToBounds,
  pixelRectToGridBounds,
} from '../utils/rab';
import { getDrawingBlob } from '../utils/drawingsStore';

interface RabGridMarkerProps {
  billId: string;
  billNumber: string;
  building: AllowedBuilding;
  floorLevel?: string;
  workType: WorkCategory;
  currentUserLabel: string;
  currentBillGrids: MarkedGridRegion[];
  lockedPriorGrids: MarkedGridRegion[];
  drawingImageKey?: string;
  drawingFileName?: string;
  drawingNotes: string;
  onChangeDrawingImage: (key: string | undefined, fileName: string | undefined) => void;
  onAddGrid: (region: MarkedGridRegion) => void;
  onRemoveGrid: (gridId: string) => void;
  onChangeNotes: (notes: string) => void;
}

export function RabGridMarker({
  billId,
  billNumber,
  building,
  floorLevel = 'All / General',
  workType,
  currentUserLabel,
  currentBillGrids,
  lockedPriorGrids,
  drawingImageKey,
  drawingFileName,
  drawingNotes,
  onChangeDrawingImage: _onChangeDrawingImage,
  onAddGrid,
  onRemoveGrid,
  onChangeNotes,
}: RabGridMarkerProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [zoom, setZoom] = useState<number>(100);
  const [drawMode, setDrawMode] = useState<boolean>(true);
  const [selectedGridId, setSelectedGridId] = useState<string>('');
  const [bgImageUrl, setBgImageUrl] = useState<string>('');

  // Pointer drag state in SVG 1000x560 coordinates
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [draftRect, setDraftRect] = useState<NormalizedRect | null>(null);
  const [draftBounds, setDraftBounds] = useState<GridBounds | null>(null);
  const [manualGridCode, setManualGridCode] = useState<string>('');
  const [gridItemNote, setGridItemNote] = useState<string>('');
  const [saveMessage, setSaveMessage] = useState<string>('');

  const workMeta = getWorkCategoryMeta(workType);

  useEffect(() => {
    setDragStart(null);
    setDraftRect(null);
    setDraftBounds(null);
    setManualGridCode('');
    setGridItemNote('');
    setSaveMessage('');
    setSelectedGridId('');
  }, [billId, building, floorLevel, workType]);

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    if (!drawingImageKey) {
      setBgImageUrl('');
      return;
    }
    getDrawingBlob(drawingImageKey)
      .then((blob) => {
        if (!active || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setBgImageUrl(objectUrl);
      })
      .catch(() => {
        if (active) setBgImageUrl('');
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [drawingImageKey]);

  const toSvgCoords = (clientX: number, clientY: number): { x: number; y: number } => {
    const svg = svgRef.current;
    if (!svg) return { x: GRID_PLOT.x, y: GRID_PLOT.y };
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / Math.max(1, rect.width)) * GRID_CANVAS_W;
    const y = ((clientY - rect.top) / Math.max(1, rect.height)) * GRID_CANVAS_H;
    return {
      x: Math.max(GRID_PLOT.x, Math.min(GRID_PLOT.x + GRID_PLOT.w, x)),
      y: Math.max(GRID_PLOT.y, Math.min(GRID_PLOT.y + GRID_PLOT.h, y)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawMode) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toSvgCoords(e.clientX, e.clientY);
    setDragStart(pt);
    setSaveMessage('');
    const initRect = { x: pt.x, y: pt.y, w: 4, h: 4 };
    setDraftRect(initRect);
    const b = pixelRectToGridBounds(initRect);
    setDraftBounds(b);
    setManualGridCode(gridBoundsToCode(b));
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawMode || !dragStart) return;
    const pt = toSvgCoords(e.clientX, e.clientY);
    const rect: NormalizedRect = {
      x: Math.min(dragStart.x, pt.x),
      y: Math.min(dragStart.y, pt.y),
      w: Math.max(6, Math.abs(pt.x - dragStart.x)),
      h: Math.max(6, Math.abs(pt.y - dragStart.y)),
    };
    setDraftRect(rect);
    const b = pixelRectToGridBounds(rect);
    setDraftBounds(b);
    setManualGridCode(gridBoundsToCode(b));
  };

  const handlePointerUp = () => {
    if (!dragStart) return;
    setDragStart(null);
    if (draftBounds) {
      // Snap neatly to structural grid cell boundaries after release
      setDraftRect(gridBoundsToPixelRect(draftBounds));
    }
  };

  // Validate manual code edit or dragged bounds against locked prior-bill grids
  const resolvedBounds = useMemo(() => {
    const parsed = parseGridCodeToBounds(manualGridCode);
    return parsed ?? draftBounds;
  }, [manualGridCode, draftBounds]);

  const conflictResult = useMemo(() => {
    if (!resolvedBounds || !manualGridCode.trim()) {
      return { priorConflicts: [] as MarkedGridRegion[], selfConflicts: [] as MarkedGridRegion[] };
    }
    return findGridConflicts(
      { bounds: resolvedBounds, gridCode: manualGridCode },
      lockedPriorGrids,
      currentBillGrids
    );
  }, [resolvedBounds, manualGridCode, lockedPriorGrids, currentBillGrids]);

  const hasConflict =
    conflictResult.priorConflicts.length > 0 || conflictResult.selfConflicts.length > 0;

  const handleClearDraft = () => {
    setDragStart(null);
    setDraftRect(null);
    setDraftBounds(null);
    setManualGridCode('');
    setGridItemNote('');
    setSaveMessage('');
  };

  const handleSaveGrid = () => {
    if (!resolvedBounds || !manualGridCode.trim()) return;
    if (hasConflict) return;

    const cleanCode = gridBoundsToCode(resolvedBounds);
    const newRegion: MarkedGridRegion = {
      id: `grid_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      rabBillId: billId,
      rabBillNumber: billNumber,
      building,
      floorLevel,
      workType,
      gridCode: cleanCode,
      bounds: resolvedBounds,
      pixelRect: gridBoundsToPixelRect(resolvedBounds),
      notes: gridItemNote.trim(),
      markedBy: currentUserLabel,
      markedAt: new Date().toISOString(),
      offlineSyncStatus: 'queued',
    };
    onAddGrid(newRegion);
    setSelectedGridId(newRegion.id);
    const offline = typeof navigator !== 'undefined' && !navigator.onLine;
    setSaveMessage(
      offline
        ? `Grid ${cleanCode} (${floorLevel}) saved offline to IndexedDB queue — will sync automatically when signal returns.`
        : `Saved grid ${cleanCode} to ${billNumber} (${building} · ${floorLevel} · ${workType}).`
    );
    setDraftRect(null);
    setDraftBounds(null);
    setManualGridCode('');
    setGridItemNote('');
  };

  const colStep = GRID_PLOT.w / GRID_COLUMNS.length;
  const rowStep = GRID_PLOT.h / GRID_ROWS.length;
  const activeRegion =
    currentBillGrids.find((g) => g.id === selectedGridId) ??
    lockedPriorGrids.find((g) => g.id === selectedGridId) ??
    currentBillGrids[currentBillGrids.length - 1] ??
    null;

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
      {/* Work-wise Drawing Toolbar */}
      <div className="px-4 py-3 bg-[#0c1424] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-2.5 h-7 rounded-full shrink-0"
            style={{ backgroundColor: workMeta.accentColor }}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
                {building} · {floorLevel} · {workMeta.discipline}
              </span>
              <span className="text-xs text-slate-400">•</span>
              <span className="text-sm font-bold truncate">{workType} Billing Grid</span>
            </div>
            <p className="text-[11px] text-slate-300 truncate">
              {drawingFileName
                ? `Plan: ${drawingFileName}`
                : `Standard A–H × 1–15 Grid Plan (${lockedPriorGrids.length} locked from prior bills)`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          <div className="inline-flex items-center bg-slate-900 border border-slate-700 rounded-lg overflow-hidden text-xs">
            <button
              type="button"
              aria-label="Zoom out grid"
              onClick={() => setZoom((z) => Math.max(80, z - 20))}
              className="px-2 py-1.5 hover:bg-slate-800 text-slate-300"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 py-1.5 font-mono-tabular text-[11px] text-slate-200 border-x border-slate-700">
              {zoom}%
            </span>
            <button
              type="button"
              aria-label="Zoom in grid"
              onClick={() => setZoom((z) => Math.min(180, z + 20))}
              className="px-2 py-1.5 hover:bg-slate-800 text-slate-300"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setDrawMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
              drawMode
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-white text-slate-900 hover:bg-slate-100'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            {drawMode ? 'Draw Mode Active' : 'Enable Draw Mode'}
          </button>
        </div>
      </div>

      {/* Draw Mode Instruction Banner (matches reference video flow) */}
      {drawMode && (
        <div className="px-4 py-2.5 bg-emerald-50/90 border-b border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
          <div>
            <span className="font-bold text-emerald-900">Draw Grid Region on Floor Plan:</span>{' '}
            <span className="text-emerald-800">
              Click or touch &amp; drag across A–H × 1–15 below to mark your {workType} billing zone on <strong>{building} · {floorLevel}</strong>. Previously billed grids for <strong>{building} · {floorLevel} · {workType}</strong> are locked to prevent duplicate billing.
            </span>
          </div>
          <span className="font-semibold text-emerald-700 whitespace-nowrap shrink-0">
            Touch &amp; Mouse Ready
          </span>
        </div>
      )}

      {/* Detected Grid Confirmation Panel (appears when dragging/selected) */}
      {(draftRect || manualGridCode) && (
        <div
          className={`px-4 py-3.5 border-b space-y-3 ${
            hasConflict
              ? 'bg-red-50/90 border-red-200'
              : 'bg-emerald-50/70 border-emerald-200'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                Detected Grid No.
              </div>
              <div
                className={`font-display text-2xl font-bold font-mono-tabular leading-tight mt-0.5 ${
                  hasConflict ? 'text-[#c81e1e]' : 'text-emerald-800'
                }`}
              >
                Grid {manualGridCode || '—'}
              </div>
            </div>
            {draftRect && (
              <div className="text-[11px] font-mono-tabular text-slate-600">
                {Math.round(draftRect.w)}×{Math.round(draftRect.h)} @ ({Math.round(draftRect.x)},{' '}
                {Math.round(draftRect.y)})
              </div>
            )}
          </div>

          {conflictResult.priorConflicts.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg bg-red-100 border border-red-300 px-3 py-2 text-xs text-red-900">
              <Lock className="w-4 h-4 shrink-0 mt-0.5 text-[#c81e1e]" />
              <div>
                <strong>Duplicate Billing Blocked:</strong> Grid{' '}
                <span className="font-mono-tabular font-bold">{manualGridCode}</span> overlaps{' '}
                {conflictResult.priorConflicts
                  .map((c) => `${c.gridCode} (already billed in ${c.rabBillNumber})`)
                  .join(', ')}{' '}
                for <strong>{building} · {floorLevel} · {workType}</strong>. Select an unbilled grid region.
              </div>
            </div>
          )}

          {conflictResult.priorConflicts.length === 0 && conflictResult.selfConflicts.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg bg-amber-100 border border-amber-300 px-3 py-2 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <div>
                Already marked in this bill:{' '}
                <span className="font-mono-tabular font-bold">
                  {conflictResult.selfConflicts.map((c) => c.gridCode).join(', ')}
                </span>
                . Pick a different zone so you don&apos;t double-mark the same grid.
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700">
                Confirm / Adjust Grid No.
              </label>
              <input
                type="text"
                value={manualGridCode}
                onChange={(e) => {
                  const val = e.target.value.toUpperCase();
                  setManualGridCode(val);
                  const parsed = parseGridCodeToBounds(val);
                  if (parsed) {
                    setDraftBounds(parsed);
                    setDraftRect(gridBoundsToPixelRect(parsed));
                  }
                }}
                placeholder="e.g., 11-12/C-D"
                className="w-full px-3 py-2 text-sm font-mono-tabular font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700">
                Grid Measurement / Zone Note (Optional)
              </label>
              <input
                type="text"
                value={gridItemNote}
                onChange={(e) => setGridItemNote(e.target.value)}
                placeholder="e.g., East wall 12mm plaster, 2 openings deducted"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleClearDraft}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Clear &amp; Redraw
            </button>
            <button
              type="button"
              disabled={!resolvedBounds || hasConflict}
              onClick={handleSaveGrid}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold rounded-lg transition-colors"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Save Marked Grid {manualGridCode || ''}
            </button>
          </div>
        </div>
      )}

      {/* Interactive Blueprint Canvas */}
      <div className="bg-slate-100/80 p-3 sm:p-4 overflow-x-auto border-b border-slate-200">
        <div
          className="mx-auto bg-white border border-slate-300 rounded-lg shadow-xs overflow-hidden transition-all"
          style={{ width: `${Math.max(100, zoom)}%`, maxWidth: zoom > 100 ? 'none' : '100%' }}
        >
          <svg
            ref={svgRef}
            viewBox={`0 0 ${GRID_CANVAS_W} ${GRID_CANVAS_H}`}
            className={`w-full h-auto block select-none ${
              drawMode ? 'cursor-crosshair touch-none' : 'cursor-default'
            }`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            aria-label={`${building} ${floorLevel} ${workType} structural billing grid floor plan`}
          >
            <defs>
              <pattern
                id="ekk-locked-hatch"
                width="10"
                height="10"
                patternTransform="rotate(45 0 0)"
                patternUnits="userSpaceOnUse"
              >
                <line x1="0" y1="0" x2="0" y2="10" stroke="#c81e1e" strokeWidth="2.2" strokeOpacity="0.45" />
              </pattern>
            </defs>

            {/* White Drafting Sheet Background */}
            <rect x="0" y="0" width={GRID_CANVAS_W} height={GRID_CANVAS_H} fill="#ffffff" />

            {/* Outer Drawing Frame */}
            <rect
              x="16"
              y="12"
              width={GRID_CANVAS_W - 32}
              height={GRID_CANVAS_H - 24}
              fill="none"
              stroke="#94a3b8"
              strokeWidth="1.2"
            />

            {/* Uploaded Floor Plan Image (optional) */}
            {bgImageUrl && (
              <image
                href={bgImageUrl}
                x={GRID_PLOT.x}
                y={GRID_PLOT.y}
                width={GRID_PLOT.w}
                height={GRID_PLOT.h}
                preserveAspectRatio="xMidYMid slice"
                opacity="0.72"
              />
            )}

            {/* Vertical Grid Lines & Numbered Column Bubbles (1..15) */}
            {GRID_COLUMNS.map((col, idx) => {
              const x = GRID_PLOT.x + idx * colStep + colStep / 2;
              return (
                <g key={`col-${col}`}>
                  <line
                    x1={x}
                    y1={GRID_PLOT.y}
                    x2={x}
                    y2={GRID_PLOT.y + GRID_PLOT.h}
                    stroke="#cbd5e1"
                    strokeWidth="0.9"
                    strokeDasharray="4 4"
                  />
                  <circle cx={x} cy={32} r={11} fill="#f8fafc" stroke="#64748b" strokeWidth="1" />
                  <text
                    x={x}
                    y={36}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill="#0f172a"
                    fontFamily="monospace"
                  >
                    {col}
                  </text>
                </g>
              );
            })}

            {/* Horizontal Grid Lines & Lettered Row Bubbles (A..H) */}
            {GRID_ROWS.map((row, idx) => {
              const y = GRID_PLOT.y + idx * rowStep + rowStep / 2;
              return (
                <g key={`row-${row}`}>
                  <line
                    x1={GRID_PLOT.x}
                    y1={y}
                    x2={GRID_PLOT.x + GRID_PLOT.w}
                    y2={y}
                    stroke="#cbd5e1"
                    strokeWidth="0.9"
                    strokeDasharray="4 4"
                  />
                  <circle cx={44} cy={y} r={11} fill="#f8fafc" stroke="#64748b" strokeWidth="1" />
                  <text
                    x={44}
                    y={y + 3.5}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill="#0f172a"
                    fontFamily="monospace"
                  >
                    {row}
                  </text>
                </g>
              );
            })}

            {/* Structural Column Intersection Dots (matches engineering floor-plan look) */}
            {!bgImageUrl &&
              GRID_ROWS.map((row, rIdx) =>
                GRID_COLUMNS.map((col, cIdx) => {
                  const cx = GRID_PLOT.x + cIdx * colStep + colStep / 2;
                  const cy = GRID_PLOT.y + rIdx * rowStep + rowStep / 2;
                  return (
                    <rect
                      key={`dot-${row}-${col}`}
                      x={cx - 3.5}
                      y={cy - 3.5}
                      width="7"
                      height="7"
                      fill="#1e293b"
                      opacity="0.72"
                    />
                  );
                })
              )}

            {/* Plot Boundary */}
            <rect
              x={GRID_PLOT.x}
              y={GRID_PLOT.y}
              width={GRID_PLOT.w}
              height={GRID_PLOT.h}
              fill="none"
              stroke="#475569"
              strokeWidth="1.5"
            />

            {/* Previously Billed / LOCKED Grids (Anti-Duplicate Visual Lock) */}
            {lockedPriorGrids.map((g) => (
              <g
                key={`locked-${g.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedGridId(g.id);
                }}
                className="cursor-pointer"
              >
                <rect
                  x={g.pixelRect.x}
                  y={g.pixelRect.y}
                  width={g.pixelRect.w}
                  height={g.pixelRect.h}
                  fill="url(#ekk-locked-hatch)"
                  stroke="#c81e1e"
                  strokeWidth="2"
                  rx="2"
                />
                <rect
                  x={g.pixelRect.x + 2}
                  y={g.pixelRect.y + 2}
                  width={Math.min(g.pixelRect.w - 4, 108)}
                  height="18"
                  fill="#c81e1e"
                  rx="2"
                />
                <text
                  x={g.pixelRect.x + 6}
                  y={g.pixelRect.y + 14}
                  fontSize="9.5"
                  fontWeight="700"
                  fill="#ffffff"
                  fontFamily="monospace"
                >
                  LOCK · {g.rabBillNumber}
                </text>
                <text
                  x={g.pixelRect.x + g.pixelRect.w / 2}
                  y={g.pixelRect.y + g.pixelRect.h / 2 + 8}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="700"
                  fill="#7f1d1d"
                  fontFamily="monospace"
                >
                  {g.gridCode}
                </text>
              </g>
            ))}

            {/* Current Bill Saved Grids (Emerald — matches reference video) */}
            {currentBillGrids.map((g) => {
              const isSelected = selectedGridId === g.id;
              return (
                <g
                  key={`curr-${g.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedGridId(g.id);
                  }}
                  className="cursor-pointer"
                >
                  <rect
                    x={g.pixelRect.x}
                    y={g.pixelRect.y}
                    width={g.pixelRect.w}
                    height={g.pixelRect.h}
                    fill="#10b981"
                    fillOpacity={isSelected ? '0.32' : '0.2'}
                    stroke={isSelected ? '#047857' : '#059669'}
                    strokeWidth={isSelected ? '3' : '2'}
                    rx="2"
                  />
                  <rect
                    x={g.pixelRect.x + 2}
                    y={g.pixelRect.y + 2}
                    width={Math.max(46, Math.min(g.pixelRect.w - 4, g.gridCode.length * 7.2 + 12))}
                    height="18"
                    fill="#047857"
                    rx="2"
                  />
                  <text
                    x={g.pixelRect.x + 7}
                    y={g.pixelRect.y + 14}
                    fontSize="10"
                    fontWeight="700"
                    fill="#ffffff"
                    fontFamily="monospace"
                  >
                    {g.gridCode}
                  </text>
                </g>
              );
            })}

            {/* Live Draft Selection Box */}
            {draftRect && (
              <g>
                <rect
                  x={draftRect.x}
                  y={draftRect.y}
                  width={draftRect.w}
                  height={draftRect.h}
                  fill={hasConflict ? '#ef4444' : '#059669'}
                  fillOpacity="0.22"
                  stroke={hasConflict ? '#c81e1e' : '#047857'}
                  strokeWidth="2.5"
                  strokeDasharray="6 3"
                  rx="2"
                />
                {manualGridCode && (
                  <text
                    x={draftRect.x + draftRect.w / 2}
                    y={Math.max(GRID_PLOT.y + 16, draftRect.y - 6)}
                    textAnchor="middle"
                    fontSize="11.5"
                    fontWeight="800"
                    fill={hasConflict ? '#c81e1e' : '#047857'}
                    fontFamily="monospace"
                  >
                    {hasConflict ? `LOCKED: ${manualGridCode}` : manualGridCode}
                  </text>
                )}
              </g>
            )}

            {/* Engineering Title Block inside bottom-right */}
            <rect
              x={GRID_CANVAS_W - 292}
              y={GRID_CANVAS_H - 48}
              width="270"
              height="32"
              fill="#0c1424"
              rx="2"
            />
            <text
              x={GRID_CANVAS_W - 280}
              y={GRID_CANVAS_H - 34}
              fontSize="9.5"
              fontWeight="700"
              fill="#f59e0b"
            >
              EKK INFRA · {building} · {floorLevel.toUpperCase()} · {workType.toUpperCase()}
            </text>
            <text
              x={GRID_CANVAS_W - 280}
              y={GRID_CANVAS_H - 22}
              fontSize="8.5"
              fill="#e2e8f0"
              fontFamily="monospace"
            >
              {billNumber} · {workMeta.discipline.toUpperCase()} GRID MARKING
            </text>
          </svg>
        </div>

        {/* Legend */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 px-1">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-emerald-500/30 border-2 border-emerald-600" />
              This Bill ({billNumber})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-red-500/20 border-2 border-[#c81e1e]" />
              Previously Billed / Locked (No Duplicate)
            </span>
          </div>
          {saveMessage && (
            <span className="text-emerald-700 font-semibold">{saveMessage}</span>
          )}
        </div>
      </div>

      {/* Authorized / Marked Floor Grids Strip (directly below drawing) */}
      <div className="px-4 py-3.5 space-y-3 border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 mr-1">
            <Grid className="w-3.5 h-3.5 text-slate-500" />
            Marked Grids ({currentBillGrids.length}):
          </span>

          {currentBillGrids.length === 0 ? (
            <span className="text-xs text-slate-400">
              No grids marked yet for {billNumber}. Drag on the floor plan above.
            </span>
          ) : (
            currentBillGrids.map((g) => (
              <div
                key={g.id}
                onClick={() => setSelectedGridId(g.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono-tabular font-bold cursor-pointer border transition-colors ${
                  selectedGridId === g.id
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-emerald-50 text-emerald-900 border-emerald-300 hover:bg-emerald-100'
                }`}
              >
                <span>{g.gridCode}</span>
                <button
                  type="button"
                  aria-label={`Remove grid ${g.gridCode}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveGrid(g.id);
                  }}
                  className="hover:opacity-75"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))
          )}

          <button
            type="button"
            onClick={() => {
              setDrawMode(true);
              handleClearDraft();
            }}
            className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            Draw Another Grid
          </button>
        </div>

        {/* Prior Locked Grids Row */}
        {lockedPriorGrids.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-800">
              <Lock className="w-3 h-3" />
              Locked from Prior Bills ({lockedPriorGrids.length}):
            </span>
            {lockedPriorGrids.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setSelectedGridId(g.id)}
                className="px-2 py-0.5 rounded bg-red-50 border border-red-200 text-red-900 text-[11px] font-mono-tabular font-semibold"
              >
                {g.gridCode} · {g.rabBillNumber}
              </button>
            ))}
          </div>
        )}

        {/* Selected Grid Callout */}
        {activeRegion && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div>
              <span className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                {activeRegion.rabBillId === billId ? 'Selected Billing Grid' : `Locked Prior Grid (${activeRegion.rabBillNumber})`}
              </span>
              <div className="font-mono-tabular font-bold text-slate-900 text-sm">
                Grid {activeRegion.gridCode} · {activeRegion.building} · {activeRegion.floorLevel || floorLevel} ({activeRegion.workType})
              </div>
              {activeRegion.notes && (
                <p className="text-slate-600 mt-0.5">{activeRegion.notes}</p>
              )}
            </div>
            <div className="text-[11px] text-slate-500 font-mono-tabular shrink-0">
              Marked by {activeRegion.markedBy}
            </div>
          </div>
        )}
      </div>

      {/* Dedicated Notes Text Box Directly Below Drawing & Marked Grids */}
      <div className="p-4 bg-white space-y-1.5">
        <label
          htmlFor={`rab-notes-${billId}`}
          className="block text-xs font-bold text-slate-800 uppercase tracking-wide"
        >
          Drawing &amp; Measurement Notes ({building} · {floorLevel} · {workType})
        </label>
        <textarea
          id={`rab-notes-${billId}`}
          rows={3}
          value={drawingNotes}
          onChange={(e) => onChangeNotes(e.target.value)}
          placeholder={`Enter grid measurement remarks, deductions, wall/beam heights, bar-bending refs, or site engineer certification notes for ${building} · ${floorLevel} (${workType})...`}
          className="w-full px-3.5 py-2.5 text-sm bg-slate-50/70 focus:bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0c1424] focus:border-[#0c1424]"
        />
      </div>
    </div>
  );
}
