import React, { useMemo } from 'react';
import { Copy, Plus, Trash2 } from 'lucide-react';
import type { DlrSubmission, DlrWorkItem, MaterialShiftDetails } from '../types/attendance';
import {
  formatMultiWorkSummary,
  isMaterialShiftingActivity,
  type RepeatJobTemplate,
} from '../utils/workEntryHelpers';
import {
  EMPTY_MATERIAL_SHIFT,
  WorkEntryQuickPanel,
  type WorkEntryFormValue,
} from './WorkEntryQuickPanel';

export function createEmptyWorkDraft(floorLevel = 'Ground Floor'): WorkEntryFormValue {
  return {
    id: `wi_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    floorLevel,
    gridRef: '',
    workBillingMode: undefined,
    workActivity: '',
    workOutputQty: '',
    workOutputUnit: 'sqm',
    workRemarks: '',
    materialShift: { ...EMPTY_MATERIAL_SHIFT },
  };
}

export function draftsToWorkItems(drafts: WorkEntryFormValue[]): DlrWorkItem[] {
  return drafts
    .filter((d) => Boolean(d.workActivity.trim() || d.gridRef.trim() || d.materialShift.materialName.trim()))
    .map((d, idx) => {
      const qtyNum = Number(d.workOutputQty);
      const isShift = isMaterialShiftingActivity(d.workActivity);
      const materialShift: MaterialShiftDetails | undefined = isShift
        ? {
            ...d.materialShift,
            qty: Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : d.materialShift.qty,
            unit: d.workOutputUnit || d.materialShift.unit || 'bags',
          }
        : undefined;
      return {
        id: d.id || `wi_${idx + 1}`,
        floorLevel: d.floorLevel || undefined,
        gridRef: d.gridRef.trim().toUpperCase() || undefined,
        workBillingMode: d.workBillingMode,
        workActivity: d.workActivity.trim() || (isShift ? 'Material Shifting' : 'General Work'),
        workOutputQty: Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : undefined,
        workOutputUnit: d.workOutputUnit || undefined,
        workRemarks: d.workRemarks.trim() || undefined,
        materialShift,
      };
    });
}

export function submissionToWorkDrafts(sub?: DlrSubmission | null): WorkEntryFormValue[] {
  if (!sub) return [createEmptyWorkDraft()];
  if (sub.workItems && sub.workItems.length > 0) {
    return sub.workItems.map((item, idx) => ({
      id: item.id || `wi_${idx + 1}`,
      floorLevel: item.floorLevel || sub.floorLevel || 'Ground Floor',
      gridRef: item.gridRef || '',
      workBillingMode: item.workBillingMode,
      workActivity: item.workActivity || (item.materialShift ? 'Material Shifting' : ''),
      workOutputQty: item.workOutputQty
        ? String(item.workOutputQty)
        : item.materialShift?.qty
          ? String(item.materialShift.qty)
          : '',
      workOutputUnit: item.workOutputUnit || item.materialShift?.unit || 'sqm',
      workRemarks: item.workRemarks || '',
      materialShift: item.materialShift ? { ...item.materialShift } : { ...EMPTY_MATERIAL_SHIFT },
    }));
  }
  return [
    {
      id: `wi_1`,
      floorLevel: sub.floorLevel || 'Ground Floor',
      gridRef: sub.gridRef || '',
      workBillingMode: sub.workBillingMode,
      workActivity: sub.workActivity || (sub.materialShift ? 'Material Shifting' : ''),
      workOutputQty: sub.workOutputQty
        ? String(sub.workOutputQty)
        : sub.materialShift?.qty
          ? String(sub.materialShift.qty)
          : '',
      workOutputUnit: sub.workOutputUnit || sub.materialShift?.unit || 'sqm',
      workRemarks: sub.workRemarks || '',
      materialShift: sub.materialShift ? { ...sub.materialShift } : { ...EMPTY_MATERIAL_SHIFT },
    },
  ];
}

interface MultiWorkEntryPanelProps {
  building: string;
  availableBuildings: string[];
  items: WorkEntryFormValue[];
  onChange: (next: WorkEntryFormValue[]) => void;
  yesterdayJobs?: RepeatJobTemplate[];
  onApplyYesterdayJob?: (job: RepeatJobTemplate) => void;
  billedGridCodesForFloor?: (floor: string) => string[];
  supportsSpeechDictation?: boolean;
  isDictating?: boolean;
  onToggleDictation?: () => void;
  compact?: boolean;
  headingPrefix?: string;
}

export const MultiWorkEntryPanel: React.FC<MultiWorkEntryPanelProps> = ({
  building,
  availableBuildings,
  items,
  onChange,
  yesterdayJobs = [],
  onApplyYesterdayJob,
  billedGridCodesForFloor,
  supportsSpeechDictation = false,
  isDictating = false,
  onToggleDictation,
  compact = false,
  headingPrefix = 'Check-Out Work Entry',
}) => {
  const safeItems = items.length > 0 ? items : [createEmptyWorkDraft()];

  const combinedPreview = useMemo(
    () => formatMultiWorkSummary(draftsToWorkItems(safeItems), building),
    [safeItems, building]
  );

  const updateItem = (idx: number, next: WorkEntryFormValue) => {
    onChange(safeItems.map((it, i) => (i === idx ? next : it)));
  };

  const addAnotherWork = () => {
    const lastFloor = safeItems[safeItems.length - 1]?.floorLevel || 'Ground Floor';
    onChange([...safeItems, createEmptyWorkDraft(lastFloor)]);
  };

  const duplicateItem = (idx: number) => {
    const src = safeItems[idx];
    const copy: WorkEntryFormValue = {
      ...src,
      id: `wi_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      materialShift: { ...src.materialShift },
    };
    const next = [...safeItems];
    next.splice(idx + 1, 0, copy);
    onChange(next);
  };

  const removeItem = (idx: number) => {
    if (safeItems.length <= 1) {
      onChange([createEmptyWorkDraft(safeItems[0]?.floorLevel || 'Ground Floor')]);
      return;
    }
    onChange(safeItems.filter((_, i) => i !== idx));
  };

  return (
    <div data-testid="multi-work-entry-panel" className="space-y-3">
      {safeItems.map((item, idx) => (
        <div key={item.id || idx} className="relative space-y-1.5">
          {safeItems.length > 1 && (
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-bold text-slate-800">
                Work Item #{idx + 1} of {safeItems.length}
                {item.workActivity ? ` — ${item.workActivity}` : ''}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => duplicateItem(idx)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[10px] font-semibold text-slate-700"
                >
                  <Copy className="w-3 h-3" />
                  Duplicate
                </button>
                <button
                  type="button"
                  onClick={() => removeItem(idx)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-[10px] font-semibold text-red-700"
                >
                  <Trash2 className="w-3 h-3" />
                  Remove
                </button>
              </div>
            </div>
          )}

          <WorkEntryQuickPanel
            building={building}
            availableBuildings={availableBuildings}
            value={item}
            onChange={(next) => updateItem(idx, next)}
            yesterdayJobs={idx === 0 ? yesterdayJobs : []}
            onApplyYesterdayJob={idx === 0 ? onApplyYesterdayJob : undefined}
            billedGridCodes={billedGridCodesForFloor ? billedGridCodesForFloor(item.floorLevel) : []}
            supportsSpeechDictation={idx === 0 && supportsSpeechDictation}
            isDictating={idx === 0 && isDictating}
            onToggleDictation={idx === 0 ? onToggleDictation : undefined}
            compact={compact || idx > 0}
            hidePreview
            heading={
              safeItems.length > 1
                ? `${headingPrefix} #${idx + 1}`
                : `${headingPrefix} (same crew can do multiple works)`
            }
          />
        </div>
      ))}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          data-testid="add-another-work-btn"
          onClick={addAnotherWork}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border-2 border-dashed border-sky-400 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-bold transition-colors"
        >
          <Plus className="w-4 h-4" />
          Add Another Work (Work #{safeItems.length + 1})
        </button>
        <span className="text-[11px] text-slate-500">
          {safeItems.length} work item{safeItems.length > 1 ? 's' : ''} — all saved together in DB &amp; NMR Excel Work column
        </span>
      </div>

      {combinedPreview && (
        <div
          data-testid="combined-work-summary-preview"
          className="bg-[#0c1424] text-white rounded-lg px-3.5 py-2.5 text-[11px] space-y-0.5"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
            Combined DB &amp; Excel Work Column ({draftsToWorkItems(safeItems).length} work{draftsToWorkItems(safeItems).length > 1 ? 's' : ''})
          </div>
          <div className="font-medium break-words">{combinedPreview}</div>
        </div>
      )}
    </div>
  );
};
