import React, { useMemo, useState } from 'react';
import { Grid3X3, RotateCcw } from 'lucide-react';
import {
  TAP_GRID_COLS,
  TAP_GRID_ROWS,
  formatTapGridCode,
  isCellInGridBounds,
  parseTapGridCode,
  type TapGridCell,
} from '../utils/workEntryHelpers';

interface MiniFloorTapGridProps {
  value: string;
  onChange: (gridCode: string) => void;
  billedGridCodes?: string[];
  label?: string;
  highlightLegendLabel?: string;
}

export const MiniFloorTapGrid: React.FC<MiniFloorTapGridProps> = ({
  value,
  onChange,
  billedGridCodes = [],
  label = 'Mini Floor Tap-Grid',
  highlightLegendLabel = 'RATE-billed zone',
}) => {
  const [anchorCell, setAnchorCell] = useState<TapGridCell | null>(null);

  const selectedBounds = useMemo(() => parseTapGridCode(value), [value]);
  const billedBoundsList = useMemo(
    () => billedGridCodes.map((g) => parseTapGridCode(g)).filter((b): b is NonNullable<typeof b> => Boolean(b)),
    [billedGridCodes]
  );

  const handleCellTap = (col: number, row: number) => {
    if (!anchorCell) {
      setAnchorCell({ col, row });
      onChange(formatTapGridCode([{ col, row }]));
      return;
    }
    if (anchorCell.col === col && anchorCell.row === row) {
      setAnchorCell(null);
      return;
    }
    onChange(formatTapGridCode([anchorCell, { col, row }]));
    setAnchorCell(null);
  };

  const handleClear = () => {
    setAnchorCell(null);
    onChange('');
  };

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
          <Grid3X3 className="w-3.5 h-3.5 text-[#0c1424]" />
          <span>{label}</span>
          <span className="text-[10px] font-normal text-slate-500">
            (Tap 1 cell or 2 corners for a range)
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span
            data-testid="tap-grid-readout"
            className={`px-2 py-0.5 rounded font-mono-tabular text-[11px] font-bold border ${
              value
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : 'bg-slate-50 border-slate-200 text-slate-400'
            }`}
          >
            {value ? `Grid ${value}` : 'No grid'}
          </span>
          {(value || anchorCell) && (
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[10px] font-semibold text-slate-600"
            >
              <RotateCcw className="w-3 h-3" />
              Clear
            </button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto pb-1">
        <div className="inline-block min-w-[340px] w-full">
          {/* Column headers */}
          <div className="grid grid-cols-11 gap-1 mb-1">
            <div className="text-[10px] font-bold text-slate-400 flex items-center justify-center">
              #
            </div>
            {TAP_GRID_COLS.map((col) => (
              <div
                key={`hdr_${col}`}
                className="text-[10px] font-mono-tabular font-bold text-slate-500 text-center"
              >
                {col}
              </div>
            ))}
          </div>

          {/* Row cells */}
          <div className="space-y-1">
            {TAP_GRID_ROWS.map((rowLabel, rowIdx) => (
              <div key={rowLabel} className="grid grid-cols-11 gap-1">
                <div className="text-[10px] font-mono-tabular font-bold text-slate-500 flex items-center justify-center">
                  {rowLabel}
                </div>
                {TAP_GRID_COLS.map((col) => {
                  const isSelected = isCellInGridBounds(col, rowIdx, selectedBounds);
                  const isAnchor = anchorCell?.col === col && anchorCell?.row === rowIdx;
                  const isBilled = billedBoundsList.some((b) => isCellInGridBounds(col, rowIdx, b));
                  return (
                    <button
                      key={`${col}_${rowLabel}`}
                      type="button"
                      aria-label={`Grid cell ${col}/${rowLabel}${isSelected ? ' selected' : ''}${isBilled ? ` (${highlightLegendLabel})` : ''}`}
                      aria-pressed={isSelected}
                      onClick={() => handleCellTap(col, rowIdx)}
                      className={`h-7 sm:h-8 rounded border text-[9px] font-mono-tabular font-semibold transition-all active:scale-95 ${
                        isSelected
                          ? isAnchor
                            ? 'bg-[#c81e1e] border-[#c81e1e] text-white shadow-xs'
                            : 'bg-[#0c1424] border-[#0c1424] text-white'
                          : isBilled
                            ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                            : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100 hover:border-slate-300'
                      }`}
                    >
                      {col}{rowLabel}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#0c1424] inline-block" /> Selected zone
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#c81e1e] inline-block" /> Start corner
          </span>
          {billedBoundsList.length > 0 && (
            <span className="inline-flex items-center gap-1 text-amber-800 font-medium">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-100 border border-amber-400 inline-block" />
              {highlightLegendLabel}
            </span>
          )}
        </div>
        {anchorCell && (
          <span className="font-semibold text-[#c81e1e]">
            Tap opposite corner to expand from {anchorCell.col}/{TAP_GRID_ROWS[anchorCell.row]}
          </span>
        )}
      </div>
    </div>
  );
};
