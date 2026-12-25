import type { DlrSubmission } from '../types/attendance';
import type { MarkedGridRegion } from '../types/rab';

export type OfflineQueueItemType = 'DLR_SUBMISSION' | 'RAB_GRID_MARK';

export type OfflineQueueItemStatus =
  | 'pending'
  | 'syncing'
  | 'synced'
  | 'conflict'
  | 'failed';

export interface OfflineQueueItem {
  id: string;
  idempotencyKey: string;
  type: OfflineQueueItemType;
  status: OfflineQueueItemStatus;
  building: string;
  label: string;
  detail: string;
  queuedBy: string;
  queuedAt: string; // ISO device timestamp
  syncedAt?: string; // ISO server-acknowledged timestamp
  attempts: number;
  lastError?: string;
  payload: Record<string, unknown>;
}

export interface OfflineQueueSummary {
  total: number;
  pending: number;
  syncing: number;
  synced: number;
  conflict: number;
  failed: number;
  unsyncedCount: number; // pending + failed + conflict
}

const DB_NAME = 'ekk_offline_queue_v1';
const STORE_NAME = 'queue_items';
const DB_VERSION = 1;

/**
 * Generates a deterministic idempotency key so offline retries never create duplicate records.
 */
export function buildDlrIdempotencyKey(sub: DlrSubmission): string {
  return `dlr:${sub.attendanceDate}:${sub.session}:${sub.building}:${sub.contractorId}:${sub.id}`;
}

export function buildGridIdempotencyKey(region: MarkedGridRegion): string {
  return `grid:${region.rabBillId}:${region.building}:${region.workType}:${region.gridCode}:${region.id}`;
}

/**
 * Pure helper: creates a well-formed OfflineQueueItem for a DLR submission.
 */
export function createDlrQueueItem(sub: DlrSubmission, queuedBy: string): OfflineQueueItem {
  const key = buildDlrIdempotencyKey(sub);
  return {
    id: `q_${sub.id}`,
    idempotencyKey: key,
    type: 'DLR_SUBMISSION',
    status: 'pending',
    building: sub.building,
    label: `${sub.session} DLR · ${sub.building}`,
    detail: `${sub.labourIds.length} worker(s) · ${sub.attendanceDate}${
      sub.geofenceStatus ? ` · GPS: ${sub.geofenceStatus}` : ''
    }`,
    queuedBy,
    queuedAt: new Date().toISOString(),
    attempts: 0,
    payload: sub as unknown as Record<string, unknown>,
  };
}

/**
 * Pure helper: creates a well-formed OfflineQueueItem for a marked RAB drawing grid.
 */
export function createGridQueueItem(
  region: MarkedGridRegion,
  queuedBy: string
): OfflineQueueItem {
  const key = buildGridIdempotencyKey(region);
  return {
    id: `q_${region.id}`,
    idempotencyKey: key,
    type: 'RAB_GRID_MARK',
    status: 'pending',
    building: region.building,
    label: `Grid ${region.gridCode} · ${region.building}`,
    detail: `${region.rabBillNumber} · ${region.workType}${
      region.notes ? ` · ${region.notes.slice(0, 60)}` : ''
    }`,
    queuedBy,
    queuedAt: new Date().toISOString(),
    attempts: 0,
    payload: {
      billId: region.rabBillId,
      billNumber: region.rabBillNumber,
      region,
    },
  };
}

/**
 * Pure helper: inserts a queue item while guaranteeing idempotencyKey uniqueness.
 */
export function upsertQueueItem(
  items: OfflineQueueItem[],
  incoming: OfflineQueueItem
): OfflineQueueItem[] {
  const existingIdx = items.findIndex((i) => i.idempotencyKey === incoming.idempotencyKey);
  if (existingIdx !== -1) {
    // Keep already-synced records untouched; update pending/failed records safely
    const current = items[existingIdx];
    if (current.status === 'synced') return items;
    const next = [...items];
    next[existingIdx] = { ...current, ...incoming, attempts: current.attempts };
    return next;
  }
  return [incoming, ...items];
}

/**
 * Pure helper: applies server batch sync outcomes back onto queue items.
 */
export function applySyncOutcomes(
  items: OfflineQueueItem[],
  outcomes: Array<{
    idempotencyKey: string;
    status: 'synced' | 'duplicate' | 'conflict' | 'rejected';
    serverReceivedAt: string;
    error?: string;
  }>
): OfflineQueueItem[] {
  const outcomeMap = new Map(outcomes.map((o) => [o.idempotencyKey, o]));
  return items.map((item) => {
    const out = outcomeMap.get(item.idempotencyKey);
    if (!out) return item;
    if (out.status === 'synced' || out.status === 'duplicate') {
      return {
        ...item,
        status: 'synced',
        syncedAt: out.serverReceivedAt,
        lastError: undefined,
      };
    }
    if (out.status === 'conflict') {
      return {
        ...item,
        status: 'conflict',
        attempts: item.attempts + 1,
        lastError: out.error || 'Duplicate grid conflict detected on server.',
      };
    }
    return {
      ...item,
      status: 'failed',
      attempts: item.attempts + 1,
      lastError: out.error || 'Server rejected record.',
    };
  });
}

/**
 * Pure helper: summarizes queue item counts for badges & header controls.
 */
export function summarizeOfflineQueue(items: OfflineQueueItem[]): OfflineQueueSummary {
  let pending = 0;
  let syncing = 0;
  let synced = 0;
  let conflict = 0;
  let failed = 0;
  for (const item of items) {
    if (item.status === 'pending') pending++;
    else if (item.status === 'syncing') syncing++;
    else if (item.status === 'synced') synced++;
    else if (item.status === 'conflict') conflict++;
    else if (item.status === 'failed') failed++;
  }
  return {
    total: items.length,
    pending,
    syncing,
    synced,
    conflict,
    failed,
    unsyncedCount: pending + failed + conflict,
  };
}

/**
 * Pure helper: returns items eligible to transmit on sync (pending or retryable failed).
 */
export function getQueueItemsToSync(items: OfflineQueueItem[]): OfflineQueueItem[] {
  return [...items]
    .filter((i) => i.status === 'pending' || i.status === 'failed')
    .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt)); // FIFO order
}

// =========================================================================
// IndexedDB Storage Layer (resilient across reloads in basement offline mode)
// =========================================================================

function openQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('idempotencyKey', 'idempotencyKey', { unique: true });
        store.createIndex('status', 'status', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open offline queue database.'));
  });
}

export async function loadOfflineQueue(): Promise<OfflineQueueItem[]> {
  try {
    const db = await openQueueDb();
    return await new Promise<OfflineQueueItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        db.close();
        const rows = Array.isArray(req.result) ? (req.result as OfflineQueueItem[]) : [];
        rows.sort((a, b) => b.queuedAt.localeCompare(a.queuedAt));
        resolve(rows);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Failed to read offline queue.'));
      };
    });
  } catch {
    return [];
  }
}

export async function persistOfflineQueueItem(item: OfflineQueueItem): Promise<void> {
  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to save offline queue item.'));
      };
    });
  } catch {
    /* fail gracefully in restricted environments */
  }
}

export async function replaceOfflineQueueItems(items: OfflineQueueItem[]): Promise<void> {
  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to update offline queue.'));
      };
    });
  } catch {
    /* ignore */
  }
}

export async function deleteOfflineQueueItem(id: string): Promise<void> {
  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to delete offline queue item.'));
      };
    });
  } catch {
    /* ignore */
  }
}
