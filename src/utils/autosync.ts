import {
  DebtRecord,
  InventoryItem,
  PosStoreState,
  PurchaseRecord,
  SaleRecord,
  StaffProfile,
} from '../types/pos';

export type PendingSyncCollection =
  | 'inventory'
  | 'sales'
  | 'purchases'
  | 'debts'
  | 'staff';

export interface PendingSyncOp {
  key: string;
  collection: PendingSyncCollection;
  docId: string;
  op: 'upsert' | 'delete';
  updatedAtMs: number;
}

export function makeSyncKey(collection: PendingSyncCollection, docId: string): string {
  return `${collection}:${docId}`;
}

/**
 * Coalesces a new sync operation into an existing queue so repeated offline edits
 * to the same document collapse into a single up-to-date operation.
 */
export function enqueueSyncOperation(
  queue: PendingSyncOp[],
  next: Omit<PendingSyncOp, 'key'>
): PendingSyncOp[] {
  const key = makeSyncKey(next.collection, next.docId);
  const filtered = queue.filter((entry) => entry.key !== key);
  return [...filtered, { ...next, key }];
}

export function enqueueSyncBatch(
  queue: PendingSyncOp[],
  ops: Array<Omit<PendingSyncOp, 'key'>>
): PendingSyncOp[] {
  let current = queue;
  for (const op of ops) {
    current = enqueueSyncOperation(current, op);
  }
  return current;
}

export function removeSyncedKeys(
  queue: PendingSyncOp[],
  completedKeys: Set<string>
): PendingSyncOp[] {
  if (completedKeys.size === 0) return queue;
  return queue.filter((entry) => !completedKeys.has(entry.key));
}

/**
 * Merges incoming cloud records with any unsynced local operations so
 * pending offline edits are never clobbered before autosync finishes flushing.
 */
export function mergeCollectionWithPending<T extends { id: string }>(
  cloudItems: T[],
  localItems: T[],
  queue: PendingSyncOp[],
  collection: PendingSyncCollection
): T[] {
  const pendingUpserts = new Set<string>();
  const pendingDeletes = new Set<string>();

  for (const entry of queue) {
    if (entry.collection !== collection) continue;
    if (entry.op === 'delete') {
      pendingDeletes.add(entry.docId);
      pendingUpserts.delete(entry.docId);
    } else {
      pendingUpserts.add(entry.docId);
      pendingDeletes.delete(entry.docId);
    }
  }

  const localMap = new Map(localItems.map((item) => [item.id, item]));
  const merged = new Map<string, T>();

  for (const item of cloudItems) {
    if (pendingDeletes.has(item.id)) continue;
    if (pendingUpserts.has(item.id)) {
      const localVersion = localMap.get(item.id);
      merged.set(item.id, localVersion || item);
    } else {
      merged.set(item.id, item);
    }
  }

  for (const docId of pendingUpserts) {
    if (!merged.has(docId)) {
      const localVersion = localMap.get(docId);
      if (localVersion) {
        merged.set(docId, localVersion);
      }
    }
  }

  return Array.from(merged.values());
}

export function applyPendingToStore(
  cloudState: PosStoreState,
  localState: PosStoreState,
  queue: PendingSyncOp[]
): PosStoreState {
  if (queue.length === 0) return cloudState;
  return {
    inventory: mergeCollectionWithPending<InventoryItem>(
      cloudState.inventory,
      localState.inventory,
      queue,
      'inventory'
    ),
    sales: mergeCollectionWithPending<SaleRecord>(
      cloudState.sales,
      localState.sales,
      queue,
      'sales'
    ),
    purchases: mergeCollectionWithPending<PurchaseRecord>(
      cloudState.purchases,
      localState.purchases,
      queue,
      'purchases'
    ),
    debts: mergeCollectionWithPending<DebtRecord>(
      cloudState.debts,
      localState.debts,
      queue,
      'debts'
    ),
    staff: mergeCollectionWithPending<StaffProfile>(
      cloudState.staff,
      localState.staff,
      queue,
      'staff'
    ),
  };
}
