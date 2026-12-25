import { ALLOWED_BUILDINGS, type AllowedBuilding } from '../src/constants/buildings.ts';
import type { PublicUserAccount } from './auth.ts';
import { getDb, stripDangerousKeys } from './db.ts';

export type SyncItemType = 'DLR_SUBMISSION' | 'RAB_GRID_MARK';

export interface SyncBatchItemInput {
  idempotencyKey: string;
  type: SyncItemType;
  building: string;
  queuedAt: string;
  payload: Record<string, unknown>;
}

export interface SyncItemOutcome {
  idempotencyKey: string;
  status: 'synced' | 'duplicate' | 'conflict' | 'rejected';
  serverReceivedAt: string;
  error?: string;
}

const ALLOWED_SET = new Set<string>(ALLOWED_BUILDINGS);

function boundsOverlap(
  a: { colStart: number; colEnd: number; rowStart: number; rowEnd: number },
  b: { colStart: number; colEnd: number; rowStart: number; rowEnd: number }
): boolean {
  const colOverlap = Math.max(a.colStart, b.colStart) <= Math.min(a.colEnd, b.colEnd);
  const rowOverlap = Math.max(a.rowStart, b.rowStart) <= Math.min(a.rowEnd, b.rowEnd);
  return colOverlap && rowOverlap;
}

function safeBounds(raw: unknown): { colStart: number; colEnd: number; rowStart: number; rowEnd: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const colStart = Number(o.colStart);
  const colEnd = Number(o.colEnd);
  const rowStart = Number(o.rowStart);
  const rowEnd = Number(o.rowEnd);
  if (![colStart, colEnd, rowStart, rowEnd].every(Number.isFinite)) return null;
  return {
    colStart: Math.max(1, Math.min(15, Math.min(colStart, colEnd))),
    colEnd: Math.max(1, Math.min(15, Math.max(colStart, colEnd))),
    rowStart: Math.max(0, Math.min(7, Math.min(rowStart, rowEnd))),
    rowEnd: Math.max(0, Math.min(7, Math.max(rowStart, rowEnd))),
  };
}

export function processSyncBatch(
  actor: PublicUserAccount,
  items: unknown
): { outcomes: SyncItemOutcome[]; totalDlr: number; totalGrids: number } {
  const receivedAt = new Date().toISOString();
  if (!Array.isArray(items)) {
    return { outcomes: [], totalDlr: 0, totalGrids: 0 };
  }

  const db = getDb();
  const outcomes: SyncItemOutcome[] = [];

  const findDlr = db.prepare('SELECT 1 FROM sync_ledger_dlr WHERE idempotency_key = ?');
  const insDlr = db.prepare(
    `INSERT INTO sync_ledger_dlr
      (idempotency_key, submission_id, attendance_date, session, building, contractor_id, labour_count, geofence_status, queued_at, received_at, synced_by, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const findGrid = db.prepare('SELECT 1 FROM sync_ledger_grids WHERE idempotency_key = ?');
  const findScopeGrids = db.prepare(
    'SELECT rab_bill_id, rab_bill_number, floor_level, grid_code, col_start, col_end, row_start, row_end FROM sync_ledger_grids WHERE building = ? AND work_type = ? AND rab_bill_id != ?'
  );
  const insGrid = db.prepare(
    `INSERT INTO sync_ledger_grids
      (idempotency_key, grid_id, rab_bill_id, rab_bill_number, building, floor_level, work_type, grid_code, col_start, col_end, row_start, row_end, queued_at, received_at, synced_by, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const rawItem of items.slice(0, 100)) {
    const item = stripDangerousKeys(rawItem) as Partial<SyncBatchItemInput>;
    const key = String(item?.idempotencyKey ?? '').trim().slice(0, 160);
    const type = item?.type;
    const rawBuilding = String(item?.building ?? '').trim().toUpperCase();
    const payload = item?.payload && typeof item.payload === 'object' ? item.payload : null;

    if (!key || !payload || (type !== 'DLR_SUBMISSION' && type !== 'RAB_GRID_MARK')) {
      outcomes.push({
        idempotencyKey: key || 'invalid',
        status: 'rejected',
        serverReceivedAt: receivedAt,
        error: 'Malformed sync payload.',
      });
      continue;
    }

    if (!ALLOWED_SET.has(rawBuilding)) {
      outcomes.push({
        idempotencyKey: key,
        status: 'rejected',
        serverReceivedAt: receivedAt,
        error: `Building "${rawBuilding}" is outside approved zones (A01–C09).`,
      });
      continue;
    }
    const building = rawBuilding as AllowedBuilding;

    if (type === 'DLR_SUBMISSION') {
      if (findDlr.get(key)) {
        outcomes.push({ idempotencyKey: key, status: 'duplicate', serverReceivedAt: receivedAt });
        continue;
      }
      const submissionId = String(payload.id ?? key).slice(0, 128);
      const attendanceDate = String(payload.attendanceDate ?? '').slice(0, 10);
      const session = String(payload.session ?? 'Morning') === 'Evening' ? 'Evening' : 'Morning';
      const contractorId = String(payload.contractorId ?? '').slice(0, 128);
      const labourIds = Array.isArray(payload.labourIds) ? payload.labourIds : [];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(attendanceDate) || labourIds.length === 0) {
        outcomes.push({
          idempotencyKey: key,
          status: 'rejected',
          serverReceivedAt: receivedAt,
          error: 'DLR record must include attendance date and at least one labourer.',
        });
        continue;
      }
      insDlr.run(
        key,
        submissionId,
        attendanceDate,
        session,
        building,
        contractorId,
        labourIds.length,
        typeof payload.geofenceStatus === 'string' ? payload.geofenceStatus.slice(0, 32) : null,
        String(item.queuedAt ?? receivedAt).slice(0, 40),
        receivedAt,
        actor.loginId,
        JSON.stringify(payload)
      );
      outcomes.push({ idempotencyKey: key, status: 'synced', serverReceivedAt: receivedAt });
      continue;
    }

    // RAB_GRID_MARK
    if (findGrid.get(key)) {
      outcomes.push({ idempotencyKey: key, status: 'duplicate', serverReceivedAt: receivedAt });
      continue;
    }
    const region = (payload.region && typeof payload.region === 'object'
      ? (payload.region as Record<string, unknown>)
      : payload) as Record<string, unknown>;
    const rabBillId = String(region.rabBillId ?? payload.billId ?? '').trim().slice(0, 128);
    const rabBillNumber = String(region.rabBillNumber ?? payload.billNumber ?? '').trim().slice(0, 64);
    const workType = String(region.workType ?? '').trim().slice(0, 64);
    const gridCode = String(region.gridCode ?? '').trim().toUpperCase().slice(0, 32);
    const bounds = safeBounds(region.bounds);

    if (!rabBillId || !workType || !gridCode || !bounds) {
      outcomes.push({
        idempotencyKey: key,
        status: 'rejected',
        serverReceivedAt: receivedAt,
        error: 'Grid record is missing bill ID, work type, code, or bounds.',
      });
      continue;
    }

    const floorLevel = String(region.floorLevel ?? 'All / General').trim().slice(0, 48) || 'All / General';

    const candidates = findScopeGrids.all(building, workType, rabBillId) as Array<{
      rab_bill_id: string;
      rab_bill_number: string;
      floor_level: string | null;
      grid_code: string;
      col_start: number;
      col_end: number;
      row_start: number;
      row_end: number;
    }>;

    const conflict = candidates.find((existing) => {
      const exFloor = (existing.floor_level || 'All / General').trim();
      if (floorLevel !== 'All / General' && exFloor !== 'All / General' && floorLevel !== exFloor) {
        return false;
      }
      return (
        existing.grid_code === gridCode ||
        boundsOverlap(
          {
            colStart: existing.col_start,
            colEnd: existing.col_end,
            rowStart: existing.row_start,
            rowEnd: existing.row_end,
          },
          bounds
        )
      );
    });

    if (conflict) {
      outcomes.push({
        idempotencyKey: key,
        status: 'conflict',
        serverReceivedAt: receivedAt,
        error: `Grid ${gridCode} overlaps ${conflict.grid_code} already synced in ${conflict.rab_bill_number} (${building} · ${floorLevel} · ${workType}).`,
      });
      continue;
    }

    insGrid.run(
      key,
      String(region.id ?? key).slice(0, 128),
      rabBillId,
      rabBillNumber,
      building,
      floorLevel,
      workType,
      gridCode,
      bounds.colStart,
      bounds.colEnd,
      bounds.rowStart,
      bounds.rowEnd,
      String(item.queuedAt ?? receivedAt).slice(0, 40),
      receivedAt,
      actor.loginId,
      JSON.stringify(payload)
    );
    outcomes.push({ idempotencyKey: key, status: 'synced', serverReceivedAt: receivedAt });
  }

  const counts = getSyncLedgerCounts();
  return {
    outcomes,
    totalDlr: counts.dlrCount,
    totalGrids: counts.gridCount,
  };
}

export function getSyncLedgerCounts(): { dlrCount: number; gridCount: number } {
  const db = getDb();
  const dlrRow = db.prepare('SELECT COUNT(*) as cnt FROM sync_ledger_dlr').get() as { cnt: number };
  const gridRow = db.prepare('SELECT COUNT(*) as cnt FROM sync_ledger_grids').get() as { cnt: number };
  return {
    dlrCount: dlrRow.cnt,
    gridCount: gridRow.cnt,
  };
}
