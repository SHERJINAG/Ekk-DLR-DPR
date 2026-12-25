import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DlrSubmission } from '../types/attendance';
import type { MarkedGridRegion } from '../types/rab';
import {
  applySyncOutcomes,
  createDlrQueueItem,
  createGridQueueItem,
  getQueueItemsToSync,
  summarizeOfflineQueue,
  upsertQueueItem,
} from './offlineQueue';

const sampleDlr: DlrSubmission = {
  id: 'dlr_am_A01_100',
  attendanceDate: '2026-12-19',
  session: 'Morning',
  contractorId: 'con_1',
  building: 'A01',
  shiftId: 'shift_day_general',
  labourIds: ['l1', 'l2', 'l3'],
  marks: {},
  hasGroupPhoto: true,
  submittedBy: 'Site Eng',
  submittedByRole: 'Site Engineer',
  submittedAt: '2026-12-19T08:15:00.000Z',
  isLate: false,
  status: 'Submitted',
  verifiedBy: '',
  verifiedAt: '',
  engineerRemarks: '',
  hrApprovedBy: '',
  hrApprovedAt: '',
  hrRemarks: '',
  correctionReason: '',
  geofenceStatus: 'Inside',
};

const sampleGrid: MarkedGridRegion = {
  id: 'grid_100',
  rabBillId: 'rab_1',
  rabBillNumber: 'RAB-01',
  building: 'A01',
  workType: 'Plastering',
  gridCode: '5-7/D-F',
  bounds: { colStart: 5, colEnd: 7, rowStart: 3, rowEnd: 5 },
  pixelRect: { x: 309, y: 220, w: 176, h: 168 },
  notes: 'Basement column plastering',
  markedBy: 'Site Eng',
  markedAt: '2026-12-19T08:20:00.000Z',
};

describe('Offline IndexedDB Queue logic', () => {
  it('creates DLR and Grid queue items with deterministic idempotency keys', () => {
    const qDlr = createDlrQueueItem(sampleDlr, 'Eng A');
    const qGrid = createGridQueueItem(sampleGrid, 'Eng A');

    assert.equal(qDlr.type, 'DLR_SUBMISSION');
    assert.equal(qDlr.status, 'pending');
    assert.equal(qDlr.building, 'A01');
    assert.ok(qDlr.idempotencyKey.includes('dlr:2026-12-19:Morning:A01'));

    assert.equal(qGrid.type, 'RAB_GRID_MARK');
    assert.equal(qGrid.status, 'pending');
    assert.ok(qGrid.idempotencyKey.includes('grid:rab_1:A01:Plastering:5-7/D-F'));
  });

  it('prevents duplicate queue entries with the same idempotencyKey', () => {
    const first = createDlrQueueItem(sampleDlr, 'Eng A');
    const duplicate = createDlrQueueItem(sampleDlr, 'Eng A');
    const list1 = upsertQueueItem([], first);
    const list2 = upsertQueueItem(list1, duplicate);
    assert.equal(list2.length, 1);

    // Does not overwrite already-synced records on replay
    const syncedList = applySyncOutcomes(list2, [
      { idempotencyKey: first.idempotencyKey, status: 'synced', serverReceivedAt: '2026-12-19T09:00:00Z' },
    ]);
    const list3 = upsertQueueItem(syncedList, createDlrQueueItem(sampleDlr, 'Eng A'));
    assert.equal(list3.length, 1);
    assert.equal(list3[0].status, 'synced');
  });

  it('flushes pending and failed items in FIFO order while keeping conflicts for review', () => {
    const dlrItem = {
      ...createDlrQueueItem(sampleDlr, 'Eng A'),
      queuedAt: '2026-12-19T08:00:00Z',
    };
    const gridItem = {
      ...createGridQueueItem(sampleGrid, 'Eng A'),
      queuedAt: '2026-12-19T08:05:00Z',
    };
    const initial = [gridItem, dlrItem];
    const toSync = getQueueItemsToSync(initial);
    assert.equal(toSync[0].idempotencyKey, dlrItem.idempotencyKey);
    assert.equal(toSync[1].idempotencyKey, gridItem.idempotencyKey);

    const after = applySyncOutcomes(initial, [
      { idempotencyKey: dlrItem.idempotencyKey, status: 'duplicate', serverReceivedAt: '2026-12-19T09:00:00Z' },
      {
        idempotencyKey: gridItem.idempotencyKey,
        status: 'conflict',
        serverReceivedAt: '2026-12-19T09:00:00Z',
        error: 'Grid 5-7/D-F already billed in RAB-00.',
      },
    ]);

    const summary = summarizeOfflineQueue(after);
    assert.equal(summary.synced, 1);
    assert.equal(summary.conflict, 1);
    assert.equal(summary.unsyncedCount, 1);
    assert.equal(getQueueItemsToSync(after).length, 0);
  });
});
