import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  Grid,
  RefreshCw,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  summarizeOfflineQueue,
  type OfflineQueueItem,
} from '../utils/offlineQueue';

interface OfflineQueueDrawerProps {
  open: boolean;
  onClose: () => void;
  isOnline: boolean;
  isSyncing: boolean;
  items: OfflineQueueItem[];
  lastSyncMessage: string;
  onSyncNow: () => void;
  onRemoveItem: (id: string) => void;
  onRetryConflict?: (id: string) => void;
  onOpenRelated?: (item: OfflineQueueItem) => void;
  onClearSynced: () => void;
}

export function OfflineQueueDrawer({
  open,
  onClose,
  isOnline,
  isSyncing,
  items,
  lastSyncMessage,
  onSyncNow,
  onRemoveItem,
  onRetryConflict,
  onOpenRelated,
  onClearSynced,
}: OfflineQueueDrawerProps) {
  if (!open) return null;
  const summary = summarizeOfflineQueue(items);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
        onClick={onClose}
      />
      <aside
        aria-label="Offline Sync Queue"
        className="relative z-10 w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col"
      >
        {/* Header */}
        <div className="px-4 py-3.5 bg-[#0c1424] text-white flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {isOnline ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <CloudOff className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <h2 className="text-sm font-bold truncate">
                {isOnline ? 'Online · Offline Queue' : 'Offline Mode (Basement Queue)'}
              </h2>
            </div>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Stored in device IndexedDB · Auto-syncs when signal returns
            </p>
          </div>
          <button
            type="button"
            aria-label="Close sync queue"
            onClick={onClose}
            className="p-1.5 text-slate-300 hover:text-white rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary & Controls */}
        <div className="p-4 border-b border-slate-200 bg-slate-50 space-y-3 shrink-0">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="bg-white border border-slate-200 rounded-lg py-2 px-2">
              <div className="text-lg font-bold font-mono-tabular text-amber-700">
                {summary.pending + summary.failed}
              </div>
              <div className="text-[10px] font-semibold text-slate-500 uppercase">Queued</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg py-2 px-2">
              <div className="text-lg font-bold font-mono-tabular text-[#c81e1e]">
                {summary.conflict}
              </div>
              <div className="text-[10px] font-semibold text-slate-500 uppercase">Conflicts</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg py-2 px-2">
              <div className="text-lg font-bold font-mono-tabular text-emerald-700">
                {summary.synced}
              </div>
              <div className="text-[10px] font-semibold text-slate-500 uppercase">Synced</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!isOnline || isSyncing || summary.pending + summary.failed === 0}
              onClick={onSyncNow}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-[#0c1424] hover:bg-slate-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold rounded-lg transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Syncing...' : isOnline ? 'Sync Queue Now' : 'Waiting for Signal'}
            </button>
            {summary.synced > 0 && (
              <button
                type="button"
                onClick={onClearSynced}
                className="px-3 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg"
              >
                Clear Synced
              </button>
            )}
          </div>

          {lastSyncMessage && (
            <div className="text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-lg px-3 py-2">
              {lastSyncMessage}
            </div>
          )}
        </div>

        {/* Queue Items List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {items.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <CloudOff className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-bold text-slate-800">Queue is empty</div>
              <p className="text-xs text-slate-500 leading-relaxed">
                When engineers submit DLR attendance or mark Subcontractors Bills floor grids without cellular signal in basements, records are saved safely in IndexedDB here and synced automatically once online.
              </p>
            </div>
          ) : (
            items.map((item) => (
              <div key={item.id} className="p-4 space-y-1.5 hover:bg-slate-50/70">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {item.type === 'DLR_SUBMISSION' ? (
                      <UserCheck className="w-4 h-4 text-slate-600 shrink-0" />
                    ) : (
                      <Grid className="w-4 h-4 text-emerald-700 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {item.label}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {item.detail}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                      item.status === 'synced'
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : item.status === 'conflict'
                        ? 'bg-red-50 text-red-800 border border-red-200'
                        : item.status === 'failed'
                        ? 'bg-orange-50 text-orange-800 border border-orange-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {item.status === 'synced'
                      ? 'Synced'
                      : item.status === 'conflict'
                      ? 'Conflict'
                      : item.status === 'failed'
                      ? 'Retry'
                      : item.status === 'syncing'
                      ? 'Syncing'
                      : 'Queued'}
                  </span>
                </div>

                {item.lastError && (
                  <div className="space-y-2 text-[11px] text-red-800 bg-red-50 border border-red-200 rounded-lg px-2.5 py-2">
                    <div className="flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold">
                          {item.status === 'conflict' ? 'Sync conflict — action needed:' : 'Sync error:'}
                        </span>{' '}
                        {item.lastError}
                      </div>
                    </div>
                    {item.status === 'conflict' && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {onRetryConflict && (
                          <button
                            type="button"
                            onClick={() => onRetryConflict(item.id)}
                            className="px-2 py-1 rounded bg-[#0c1424] hover:bg-slate-800 text-white text-[10px] font-bold"
                          >
                            Keep Mine &amp; Retry
                          </button>
                        )}
                        {onOpenRelated && (
                          <button
                            type="button"
                            onClick={() => onOpenRelated(item)}
                            className="px-2 py-1 rounded bg-white border border-red-300 hover:bg-red-100 text-red-900 text-[10px] font-semibold"
                          >
                            Review Record
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onRemoveItem(item.id)}
                          className="px-2 py-1 rounded bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-[10px] font-semibold"
                        >
                          Discard Local Copy
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono-tabular pt-0.5">
                  <span>
                    Queued {item.queuedAt.slice(11, 19)}
                    {item.syncedAt ? ` · Synced ${item.syncedAt.slice(11, 19)}` : ''}
                  </span>
                  {item.status !== 'syncing' && (
                    <button
                      type="button"
                      aria-label={`Remove queued item ${item.label}`}
                      onClick={() => onRemoveItem(item.id)}
                      className="text-slate-400 hover:text-red-700 inline-flex items-center gap-0.5"
                    >
                      <Trash2 className="w-3 h-3" />
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
