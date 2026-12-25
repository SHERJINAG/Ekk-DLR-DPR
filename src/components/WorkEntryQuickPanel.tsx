import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BrickWall,
  ChevronDown,
  ChevronUp,
  DoorOpen,
  Droplets,
  Grid3X3,
  Hammer,
  HardHat,
  History,
  Layers,
  Mic,
  MicOff,
  Minus,
  PaintRoller,
  Pickaxe,
  Plus,
  Search,
  Shovel,
  Sparkles,
  SquareStack,
  Truck,
  Wrench,
  Zap,
  PackageCheck,
} from 'lucide-react';
import type { MaterialShiftDetails, MaterialShiftMethod } from '../types/attendance';
import { FLOOR_LEVELS } from '../types/rab';
import {
  MATERIAL_TILES,
  QTY_INCREMENT_PRESETS,
  SHIFT_METHODS,
  WORK_ACTIVITY_TILES,
  WORK_QTY_UNITS,
  WORK_STAGE_CATEGORIES,
  buildShiftLocationPresets,
  formatWorkSummary,
  isMaterialShiftingActivity,
  type RepeatJobTemplate,
  type WorkStageCategory,
  type WorkTileIconKey,
} from '../utils/workEntryHelpers';
import { MiniFloorTapGrid } from './MiniFloorTapGrid';

export interface WorkEntryFormValue {
  id?: string;
  floorLevel: string;
  gridRef: string;
  workBillingMode?: 'NMR' | 'RATE';
  workActivity: string;
  workOutputQty: string;
  workOutputUnit: string;
  workRemarks: string;
  materialShift: MaterialShiftDetails;
}

export const EMPTY_MATERIAL_SHIFT: MaterialShiftDetails = {
  fromLocation: '',
  toLocation: '',
  materialName: '',
  qty: 0,
  unit: 'bags',
  method: 'Headload',
};

interface WorkEntryQuickPanelProps {
  building: string;
  availableBuildings: string[];
  value: WorkEntryFormValue;
  onChange: (next: WorkEntryFormValue) => void;
  yesterdayJobs?: RepeatJobTemplate[];
  onApplyYesterdayJob?: (job: RepeatJobTemplate) => void;
  billedGridCodes?: string[];
  supportsSpeechDictation?: boolean;
  isDictating?: boolean;
  onToggleDictation?: () => void;
  compact?: boolean;
  heading?: string;
  hidePreview?: boolean;
}

const TILE_ICONS: Record<WorkTileIconKey, React.FC<{ className?: string }>> = {
  earthwork: Shovel,
  excavation: Pickaxe,
  pcc: Layers,
  barbending: Wrench,
  shuttering: Layers,
  deshuttering: Layers,
  concreting: BrickWall,
  chipping: Pickaxe,
  scaffolding: Hammer,
  waterproofing: Droplets,
  masonry: BrickWall,
  plastering: PaintRoller,
  flooring: SquareStack,
  tiles: Grid3X3,
  ceiling: Layers,
  doors: DoorOpen,
  painting: PaintRoller,
  mep: Zap,
  steel: HardHat,
  housekeeping: Sparkles,
  shifting: Truck,
};

const QUICK_FLOORS = FLOOR_LEVELS.slice(0, 7);

export const WorkEntryQuickPanel: React.FC<WorkEntryQuickPanelProps> = ({
  building,
  availableBuildings,
  value,
  onChange,
  yesterdayJobs = [],
  onApplyYesterdayJob,
  billedGridCodes = [],
  supportsSpeechDictation = false,
  isDictating = false,
  onToggleDictation,
  compact = false,
  heading = 'Tap-Only Work & Material Shifting Entry',
  hidePreview = false,
}) => {
  const [showTapGrid, setShowTapGrid] = useState<boolean>(!compact);
  const [showAllFloors, setShowAllFloors] = useState<boolean>(false);
  const [selectedCategory, setSelectedCategory] = useState<WorkStageCategory | 'All'>('All');
  const [workSearch, setWorkSearch] = useState<string>('');

  const isShifting = isMaterialShiftingActivity(value.workActivity);

  const visibleWorkTiles = useMemo(() => {
    const q = workSearch.trim().toLowerCase();
    return WORK_ACTIVITY_TILES.filter((t) => {
      if (selectedCategory !== 'All' && t.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.shortLabel.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
      );
    });
  }, [selectedCategory, workSearch]);

  const shiftLocationChips = useMemo(
    () => buildShiftLocationPresets(availableBuildings, building, value.floorLevel),
    [availableBuildings, building, value.floorLevel]
  );

  const liveSummary = useMemo(
    () =>
      formatWorkSummary({
        workActivity: value.workActivity,
        workOutputQty: Number(value.workOutputQty) || 0,
        workOutputUnit: value.workOutputUnit,
        building,
        floorLevel: value.floorLevel,
        gridRef: value.gridRef,
        materialShift: isShifting
          ? {
              ...value.materialShift,
              qty: Number(value.workOutputQty) || value.materialShift.qty || 0,
              unit: value.workOutputUnit || value.materialShift.unit || 'bags',
            }
          : null,
      }),
    [building, isShifting, value]
  );

  const updateField = <K extends keyof WorkEntryFormValue>(key: K, val: WorkEntryFormValue[K]) => {
    onChange({ ...value, [key]: val });
  };

  const updateShift = (patch: Partial<MaterialShiftDetails>) => {
    const nextShift: MaterialShiftDetails = {
      ...value.materialShift,
      ...patch,
    };
    onChange({
      ...value,
      materialShift: nextShift,
      ...(patch.unit ? { workOutputUnit: patch.unit } : {}),
      ...(patch.qty !== undefined ? { workOutputQty: patch.qty > 0 ? String(patch.qty) : '' } : {}),
    });
  };

  const adjustQty = (delta: number) => {
    const current = Math.max(0, Number(value.workOutputQty) || 0);
    const next = Math.max(0, Math.round((current + delta) * 100) / 100);
    onChange({
      ...value,
      workOutputQty: next > 0 ? String(next) : '',
      materialShift: {
        ...value.materialShift,
        qty: next,
      },
    });
  };

  const floorChoices = showAllFloors ? FLOOR_LEVELS : QUICK_FLOORS;

  return (
    <div
      data-testid="work-entry-quick-panel"
      className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 sm:p-4 space-y-3.5 text-xs"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-[#0c1424] text-white flex items-center justify-center shrink-0">
            <Hammer className="w-3.5 h-3.5" />
          </div>
          <div>
            <div className="font-bold text-slate-900 leading-tight">{heading}</div>
            <div className="text-[11px] text-slate-500">
              Earthworks to Painting, Flooring, Tiles, Material Shifting &amp; Housekeeping
            </div>
          </div>
        </div>
        <div className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-[10px] font-semibold text-slate-600 whitespace-nowrap">
          Billing (NMR / RATE): <span className="text-slate-900">Selected by HR</span>
        </div>
      </div>

      {/* Repeat Yesterday's Jobs */}
      {yesterdayJobs.length > 0 && onApplyYesterdayJob && (
        <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
              <History className="w-3.5 h-3.5 text-amber-600" />
              Repeat Yesterday&apos;s Jobs ({yesterdayJobs[0].sourceDate})
            </span>
            <span className="text-[10px] text-slate-500">1-tap load</span>
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {yesterdayJobs.map((job) => (
              <button
                key={`${job.sourceDlrId}_${job.workActivity}`}
                type="button"
                data-testid="repeat-yesterday-job-btn"
                onClick={() => onApplyYesterdayJob(job)}
                className="shrink-0 text-left px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 transition-colors"
              >
                <div className="text-[11px] font-bold leading-tight">
                  {job.workActivity}
                  {job.gridRef ? ` · ${job.gridRef}` : ''}
                </div>
                <div className="text-[10px] text-amber-800 leading-tight mt-0.5 max-w-[200px] truncate">
                  {job.building} {job.floorLevel ?? ''} · {job.labourIds.length} worker(s)
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Floor Chips */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-slate-700">Floor / Level</span>
          <button
            type="button"
            onClick={() => setShowAllFloors((prev) => !prev)}
            className="text-[10px] font-semibold text-blue-700 hover:underline"
          >
            {showAllFloors ? 'Show fewer' : 'All floors'}
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {floorChoices.map((fl) => (
            <button
              key={fl}
              type="button"
              onClick={() => updateField('floorLevel', fl)}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                value.floorLevel === fl
                  ? 'bg-[#0c1424] border-[#0c1424] text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {fl}
            </button>
          ))}
        </div>
      </div>

      {/* Stage Filter + Search + Full Work Type Icon Tiles */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-slate-700">
            Type of Work {value.workActivity ? `· Selected: ${value.workActivity}` : '(tap one)'}
          </span>
          <div className="relative min-w-[160px] flex-1 max-w-[240px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={workSearch}
              onChange={(e) => setWorkSearch(e.target.value)}
              placeholder="Search work (tiles, pcc, paint...)"
              className="w-full pl-7 pr-2 py-1 text-[11px] bg-white border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-1">
          {(['All', ...WORK_STAGE_CATEGORIES] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition-colors ${
                selectedCategory === cat
                  ? 'bg-sky-700 border-sky-700 text-white'
                  : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-7 gap-1.5 max-h-52 overflow-y-auto pr-0.5">
          {visibleWorkTiles.map((tile) => {
            const Icon = TILE_ICONS[tile.iconKey];
            const active = value.workActivity.toLowerCase() === tile.name.toLowerCase();
            return (
              <button
                key={tile.name}
                type="button"
                data-testid={`work-tile-${tile.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                aria-pressed={active}
                onClick={() => {
                  const nextIsShift = tile.iconKey === 'shifting';
                  onChange({
                    ...value,
                    workActivity: tile.name,
                    workOutputUnit: tile.defaultUnit,
                    materialShift: nextIsShift
                      ? {
                          ...value.materialShift,
                          toLocation:
                            value.materialShift.toLocation ||
                            `${building} ${value.floorLevel ? value.floorLevel.replace('Level ', 'L').replace('Ground Floor', 'GF') : 'GF'}`,
                          unit: value.materialShift.unit || tile.defaultUnit,
                        }
                      : value.materialShift,
                  });
                }}
                className={`flex flex-col items-center justify-center gap-1 rounded-lg border px-1.5 py-2 text-center transition-all active:scale-95 ${
                  active
                    ? tile.iconKey === 'shifting'
                      ? 'bg-amber-600 border-amber-700 text-white shadow-xs'
                      : 'bg-[#0c1424] border-[#0c1424] text-white shadow-xs'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100 hover:border-slate-300'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? 'text-white' : tile.iconKey === 'shifting' ? 'text-amber-600' : 'text-slate-600'
                  }`}
                />
                <span className="text-[10px] font-bold leading-tight">{tile.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Dedicated Material Shifting Quick-Card */}
      {isShifting && (
        <div
          data-testid="material-shifting-card"
          className="bg-amber-50/80 border-2 border-amber-300 rounded-xl p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
              <Truck className="w-4 h-4 text-amber-700" />
              Material Shifting (From → To)
            </div>
            {(value.materialShift.fromLocation || value.materialShift.toLocation) && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-amber-300 text-[11px] font-bold text-amber-950">
                {value.materialShift.fromLocation || '?'}
                <ArrowRight className="w-3 h-3 text-amber-600" />
                {value.materialShift.toLocation || '?'}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-amber-950">From Location</div>
              <div className="flex flex-wrap gap-1">
                {shiftLocationChips.map((loc) => (
                  <button
                    key={`from_${loc}`}
                    type="button"
                    onClick={() => updateShift({ fromLocation: loc })}
                    className={`px-2 py-1 rounded border text-[10px] font-semibold transition-colors ${
                      value.materialShift.fromLocation === loc
                        ? 'bg-amber-700 border-amber-800 text-white'
                        : 'bg-white border-amber-200 text-amber-950 hover:bg-amber-100'
                    }`}
                  >
                    {loc}
                  </button>
                ))}
              </div>
              <input
                type="text"
                aria-label="Material shift from location"
                value={value.materialShift.fromLocation}
                onChange={(e) => updateShift({ fromLocation: e.target.value })}
                placeholder="Or type custom origin"
                className="w-full px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-[11px]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-amber-950">To Location</div>
              <div className="flex flex-wrap gap-1">
                {shiftLocationChips.map((loc) => (
                  <button
                    key={`to_${loc}`}
                    type="button"
                    onClick={() => updateShift({ toLocation: loc })}
                    className={`px-2 py-1 rounded border text-[10px] font-semibold transition-colors ${
                      value.materialShift.toLocation === loc
                        ? 'bg-[#0c1424] border-[#0c1424] text-white'
                        : 'bg-white border-amber-200 text-amber-950 hover:bg-amber-100'
                    }`}
                  >
                    {loc}
                  </button>
                ))}
              </div>
              <input
                type="text"
                aria-label="Material shift to location"
                value={value.materialShift.toLocation}
                onChange={(e) => updateShift({ toLocation: e.target.value })}
                placeholder="Or type custom destination"
                className="w-full px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-[11px]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-950">
              <PackageCheck className="w-3.5 h-3.5 text-amber-700" />
              Material
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              {MATERIAL_TILES.map((mat) => {
                const active = value.materialShift.materialName === mat.name;
                return (
                  <button
                    key={mat.name}
                    type="button"
                    onClick={() =>
                      updateShift({
                        materialName: mat.name,
                        unit: mat.defaultUnit,
                      })
                    }
                    className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold text-center transition-colors ${
                      active
                        ? 'bg-amber-700 border-amber-800 text-white'
                        : 'bg-white border-amber-200 text-amber-950 hover:bg-amber-100'
                    }`}
                  >
                    {mat.shortLabel}
                    <span className={`ml-1 text-[9px] font-mono-tabular ${active ? 'text-amber-100' : 'text-amber-700'}`}>
                      ({mat.defaultUnit})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold text-amber-950">Method:</span>
            {SHIFT_METHODS.map((method: MaterialShiftMethod) => (
              <button
                key={method}
                type="button"
                onClick={() => updateShift({ method })}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                  value.materialShift.method === method
                    ? 'bg-[#0c1424] border-[#0c1424] text-white'
                    : 'bg-white border-amber-200 text-amber-950 hover:bg-amber-100'
                }`}
              >
                {method}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Quantity Stepper + Presets + Unit Chips */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-700 mr-1">Qty:</span>
            <button
              type="button"
              aria-label="Decrease quantity"
              onClick={() => adjustQty(-1)}
              className="w-8 h-8 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-800 active:scale-95"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <input
              type="number"
              min={0}
              step="any"
              aria-label="Work Output Qty"
              value={value.workOutputQty}
              onChange={(e) => {
                const raw = e.target.value;
                onChange({
                  ...value,
                  workOutputQty: raw,
                  materialShift: {
                    ...value.materialShift,
                    qty: Number(raw) || 0,
                  },
                });
              }}
              placeholder="0"
              className="w-20 h-8 px-2 text-center rounded-lg border border-slate-300 font-mono-tabular font-bold text-slate-900"
            />
            <button
              type="button"
              aria-label="Increase quantity"
              onClick={() => adjustQty(1)}
              className="w-8 h-8 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-800 active:scale-95"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <div className="flex items-center gap-1 pl-1">
              {QTY_INCREMENT_PRESETS.map((inc) => (
                <button
                  key={inc}
                  type="button"
                  onClick={() => adjustQty(inc)}
                  className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[10px] font-mono-tabular font-bold text-slate-700"
                >
                  +{inc}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {WORK_QTY_UNITS.map((unit) => (
              <button
                key={unit}
                type="button"
                onClick={() =>
                  onChange({
                    ...value,
                    workOutputUnit: unit,
                    materialShift: { ...value.materialShift, unit },
                  })
                }
                className={`px-2 py-1 rounded-md border text-[10px] font-mono-tabular font-semibold transition-colors ${
                  value.workOutputUnit === unit
                    ? 'bg-[#0c1424] border-[#0c1424] text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {unit}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Mini Floor Tap-Grid Toggle + Manual Grid Fallback */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <input
              type="text"
              aria-label="Grid Reference"
              value={value.gridRef}
              onChange={(e) => updateField('gridRef', e.target.value.toUpperCase())}
              placeholder="Grid (tap below or e.g. 5-6/F-G)"
              className="flex-1 min-w-0 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-tabular text-[11px]"
            />
            <button
              type="button"
              onClick={() => setShowTapGrid((prev) => !prev)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-800 whitespace-nowrap"
            >
              <Grid3X3 className="w-3.5 h-3.5" />
              {showTapGrid ? 'Hide Grid' : 'Tap Grid'}
              {showTapGrid ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          </div>
          <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
            <input
              type="text"
              aria-label="Work Remarks"
              value={value.workRemarks}
              onChange={(e) => updateField('workRemarks', e.target.value)}
              placeholder="Optional note / voice remark"
              className="flex-1 min-w-0 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-[11px]"
            />
            {supportsSpeechDictation && onToggleDictation && (
              <button
                type="button"
                aria-label={isDictating ? 'Stop voice dictation' : 'Dictate remarks by voice'}
                onClick={onToggleDictation}
                className={`px-2.5 py-1.5 rounded-lg border shrink-0 transition-colors ${
                  isDictating
                    ? 'bg-red-600 border-red-600 text-white animate-pulse'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {isDictating ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>
        </div>

        {showTapGrid && (
          <MiniFloorTapGrid
            value={value.gridRef}
            onChange={(nextGrid) => updateField('gridRef', nextGrid)}
            billedGridCodes={billedGridCodes}
          />
        )}
      </div>

      {/* Live DB Work Column Preview */}
      {!hidePreview && liveSummary && (
        <div
          data-testid="live-work-summary"
          className="flex items-start justify-between gap-2 bg-[#0c1424] text-white rounded-lg px-3 py-2 text-[11px]"
        >
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 mr-2">
              Work Log Preview
            </span>
            <span className="font-medium break-words">{liveSummary}</span>
          </div>
          <span className="shrink-0 px-1.5 py-0.5 rounded bg-white/15 font-mono-tabular text-[10px] font-bold">
            {value.workBillingMode || 'HR Basis'}
          </span>
        </div>
      )}
    </div>
  );
};
