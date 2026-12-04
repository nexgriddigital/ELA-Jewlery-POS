import test from 'node:test';
import assert from 'node:assert/strict';
import {
  enqueueSyncBatch,
  enqueueSyncOperation,
  mergeCollectionWithPending,
  PendingSyncOp,
  removeSyncedKeys,
} from './autosync';

test('enqueueSyncOperation coalesces repeated edits and delete overrides upsert', () => {
  let queue: PendingSyncOp[] = [];
  queue = enqueueSyncOperation(queue, {
    collection: 'inventory',
    docId: 'inv_1',
    op: 'upsert',
    updatedAtMs: 100,
  });
  queue = enqueueSyncOperation(queue, {
    collection: 'inventory',
    docId: 'inv_1',
    op: 'upsert',
    updatedAtMs: 200,
  });
  assert.equal(queue.length, 1);
  assert.equal(queue[0].updatedAtMs, 200);

  queue = enqueueSyncOperation(queue, {
    collection: 'inventory',
    docId: 'inv_1',
    op: 'delete',
    updatedAtMs: 300,
  });
  assert.equal(queue.length, 1);
  assert.equal(queue[0].op, 'delete');
});

test('enqueueSyncBatch and removeSyncedKeys track flushed operations accurately', () => {
  const queue = enqueueSyncBatch([], [
    { collection: 'sales', docId: 'sale_1', op: 'upsert', updatedAtMs: 100 },
    { collection: 'inventory', docId: 'inv_1', op: 'upsert', updatedAtMs: 100 },
    { collection: 'debts', docId: 'debt_1', op: 'upsert', updatedAtMs: 100 },
  ]);
  assert.equal(queue.length, 3);

  const remaining = removeSyncedKeys(queue, new Set(['sales:sale_1', 'inventory:inv_1']));
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].docId, 'debt_1');
});

test('mergeCollectionWithPending preserves unsynced local creations, edits, and deletions', () => {
  const cloud = [
    { id: 'inv_1', name: 'Old Cloud Name', quantity: 5 },
    { id: 'inv_2', name: 'To Delete Locally', quantity: 2 },
    { id: 'inv_3', name: 'Unchanged Cloud Item', quantity: 8 },
  ];
  const local = [
    { id: 'inv_1', name: 'Updated Local Name', quantity: 4 },
    { id: 'inv_3', name: 'Unchanged Cloud Item', quantity: 8 },
    { id: 'inv_4', name: 'New Local Item', quantity: 10 },
  ];
  const queue: PendingSyncOp[] = [
    { key: 'inventory:inv_1', collection: 'inventory', docId: 'inv_1', op: 'upsert', updatedAtMs: 10 },
    { key: 'inventory:inv_2', collection: 'inventory', docId: 'inv_2', op: 'delete', updatedAtMs: 20 },
    { key: 'inventory:inv_4', collection: 'inventory', docId: 'inv_4', op: 'upsert', updatedAtMs: 30 },
  ];

  const merged = mergeCollectionWithPending(cloud, local, queue, 'inventory');
  assert.equal(merged.length, 3);
  assert.equal(merged.find((i) => i.id === 'inv_1')?.name, 'Updated Local Name');
  assert.equal(merged.find((i) => i.id === 'inv_2'), undefined);
  assert.equal(merged.find((i) => i.id === 'inv_3')?.name, 'Unchanged Cloud Item');
  assert.equal(merged.find((i) => i.id === 'inv_4')?.name, 'New Local Item');
});
