import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  User,
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  onSnapshotsInSync,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  WriteBatch,
} from 'firebase/firestore';
import {
  auth,
  checkCloudConnection,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  provisionStaffAuthAccount,
} from '../lib/firebase';
import {
  AccessStatus,
  AutoSyncStatus,
  DebtRecord,
  InventoryItem,
  OWNER_ADMIN_EMAIL,
  PaymentMethod,
  PosStoreState,
  ProductCategory,
  PurchaseLineItem,
  PurchasePaymentMethod,
  PurchaseRecord,
  SaleLineItem,
  SaleRecord,
  StaffProfile,
  StaffRole,
  STORE_ID,
  StoreAccessConfig,
  SyncMode,
} from '../types/pos';
import {
  applyDebtRepayment,
  applyFullReset,
  applyPurchaseToInventory,
  applySaleToInventory,
  applyYearlyReset,
  authenticateLocalStaff,
  buildStoreMembership,
  canPerformRoleAction,
  generateId,
  getTodayDateString,
  normalizeEmail,
  resolveUserRole,
  RoleCapability,
  roundMoney,
  sanitizeText,
  toFirebaseAuthPassword,
  validateTerminalSecret,
} from '../utils/posLogic';
import {
  enqueueSyncBatch,
  mergeCollectionWithPending,
  PendingSyncOp,
  removeSyncedKeys,
} from '../utils/autosync';
import { createSeedData } from '../data/seedData';

const LOCAL_STORAGE_KEY = 'ela_jewelry_pos_store_v1';
const STORE_CONFIG_CACHE_KEY = 'ela_jewelry_store_config_v1';
const LOCAL_SESSION_STAFF_KEY = 'ela_jewelry_terminal_staff_id_v1';
const AUTOSYNC_QUEUE_KEY = 'ela_jewelry_autosync_queue_v1';
const CHANNEL_NAME = 'ela_jewelry_pos_sync_channel';

export interface ToastNotice {
  id: string;
  kind: 'success' | 'error' | 'info';
  text: string;
}

interface NewItemInput {
  sku: string;
  barcode: string;
  name: string;
  category: ProductCategory;
  costPrice: number;
  retailPrice: number;
  quantity: number;
  reorderLevel: number;
  supplier: string;
  notes: string;
}

interface RecordSaleInput {
  items: SaleLineItem[];
  subtotal: number;
  discount: number;
  total: number;
  totalCost: number;
  paymentMethod: PaymentMethod;
  customerName: string;
  customerPhone: string;
  dueDate?: string;
  initialCreditDeposit?: number;
}

interface RecordPurchaseInput {
  invoiceNumber: string;
  supplierName: string;
  items: PurchaseLineItem[];
  paymentStatus: 'Paid' | 'Supplier Credit';
  paymentMethod: PurchasePaymentMethod;
  notes: string;
  purchaseDate: string;
}

interface NewDebtInput {
  customerName: string;
  customerPhone: string;
  description: string;
  totalAmount: number;
  paidAmount: number;
  dueDate: string;
}

interface NewStaffInput {
  name: string;
  role: StaffRole;
  email: string;
  phone: string;
  pinCode: string;
}

interface PosContextValue {
  user: User | null;
  authReady: boolean;
  accessStatus: AccessStatus;
  currentUserRole: StaffRole;
  can: (capability: RoleCapability) => boolean;
  storeConfig: StoreAccessConfig | null;
  authorizedMemberCount: number;
  syncMode: SyncMode;
  autoSyncStatus: AutoSyncStatus;
  pendingSyncCount: number;
  enteredApp: boolean;
  loadingData: boolean;
  lastSyncedAt: string;
  inventory: InventoryItem[];
  sales: SaleRecord[];
  purchases: PurchaseRecord[];
  debts: DebtRecord[];
  staff: StaffProfile[];
  activeCashierName: string;
  toast: ToastNotice | null;
  dismissToast: () => void;
  notify: (kind: ToastNotice['kind'], text: string) => void;
  signInToTerminal: (
    email: string,
    secret: string,
    keepSignedIn: boolean
  ) => Promise<{
    ok: boolean;
    mode?: 'cloud' | 'local';
    needsEmailPasswordConsoleSetup?: boolean;
    error?: string;
  }>;
  completeFirstTimeStoreSetup: (input: {
    ownerName: string;
    email: string;
    phone: string;
    secret: string;
    keepSignedIn: boolean;
  }) => Promise<{
    ok: boolean;
    mode?: 'cloud' | 'local';
    needsEmailPasswordConsoleSetup?: boolean;
    error?: string;
  }>;
  refreshCloudConnection: () => Promise<{ reachable: boolean; detail: string }>;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  recheckStoreAccess: () => Promise<void>;
  enterDemoWorkspace: () => void;
  seedCloudCatalog: () => Promise<void>;
  addInventoryItem: (input: NewItemInput) => Promise<InventoryItem>;
  bulkImportInventoryItems: (
    inputs: NewItemInput[],
    duplicatePolicy: 'skip' | 'restock'
  ) => Promise<{ added: number; updated: number; skipped: number }>;
  updateInventoryItem: (id: string, input: Partial<NewItemInput>) => Promise<void>;
  adjustInventoryQuantity: (id: string, delta: number) => Promise<void>;
  deleteInventoryItem: (id: string) => Promise<void>;
  recordSale: (input: RecordSaleInput) => Promise<SaleRecord>;
  voidSale: (saleId: string) => Promise<void>;
  recordPurchase: (input: RecordPurchaseInput) => Promise<PurchaseRecord>;
  settleSupplierPurchase: (
    purchaseId: string,
    method: Exclude<PurchasePaymentMethod, 'Supplier Credit'>
  ) => Promise<void>;
  addDebtRecord: (input: NewDebtInput) => Promise<DebtRecord>;
  recordDebtPayment: (
    debtId: string,
    amount: number,
    method: Exclude<PaymentMethod, 'Credit / Tab'>,
    note: string
  ) => Promise<void>;
  createStaffMember: (input: NewStaffInput) => Promise<StaffProfile>;
  updateStaffMember: (
    staffId: string,
    updates: { name: string; phone: string; email: string; role: StaffRole }
  ) => Promise<void>;
  resetStaffPassword: (staffId: string, newPinCode: string) => Promise<void>;
  deleteStaffMember: (staffId: string) => Promise<void>;
  removeAllOtherUsers: () => Promise<number>;
  performYearlyReset: () => Promise<{
    clearedSales: number;
    clearedPurchases: number;
    clearedSettledDebts: number;
  }>;
  performFullReset: (includeStaff: boolean) => Promise<void>;
}

const PosContext = createContext<PosContextValue | null>(null);

function loadLocalStore(): PosStoreState {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PosStoreState;
      if (parsed && Array.isArray(parsed.inventory)) {
        return parsed;
      }
    }
  } catch {
    // Fall back to deterministic seed
  }
  const seeded = createSeedData('demo-ela-owner');
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(seeded));
  } catch {
    // Ignore storage quota errors
  }
  return seeded;
}

function saveLocalStore(state: PosStoreState) {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

function loadPendingSyncQueue(): PendingSyncOp[] {
  try {
    const raw = window.localStorage.getItem(AUTOSYNC_QUEUE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as PendingSyncOp[];
    }
  } catch {
    // Ignore malformed queue
  }
  return [];
}

function savePendingSyncQueue(queue: PendingSyncOp[]) {
  try {
    if (queue.length === 0) {
      window.localStorage.removeItem(AUTOSYNC_QUEUE_KEY);
    } else {
      window.localStorage.setItem(AUTOSYNC_QUEUE_KEY, JSON.stringify(queue));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function loadCachedStoreConfig(): StoreAccessConfig | null {
  try {
    const raw = window.localStorage.getItem(STORE_CONFIG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoreAccessConfig;
    if (parsed && Array.isArray(parsed.memberEmails)) {
      return parsed;
    }
  } catch {
    // Ignore malformed config cache
  }
  return null;
}

function saveCachedStoreConfig(cfg: StoreAccessConfig | null) {
  try {
    if (!cfg) {
      window.localStorage.removeItem(STORE_CONFIG_CACHE_KEY);
    } else {
      window.localStorage.setItem(STORE_CONFIG_CACHE_KEY, JSON.stringify(cfg));
    }
  } catch {
    // Ignore storage quota errors
  }
}

async function commitChunked(ops: Array<(batch: WriteBatch) => void>) {
  const CHUNK_SIZE = 380;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + CHUNK_SIZE);
    for (const apply of slice) {
      apply(batch);
    }
    await batch.commit();
  }
}

export const PosProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const autostart =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('autostart') === '1';

  const rememberedStaffId =
    typeof window !== 'undefined'
      ? window.localStorage.getItem(LOCAL_SESSION_STAFF_KEY) || ''
      : '';

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [accessStatus, setAccessStatus] = useState<AccessStatus>('authorized');
  const [accessRecheckCounter, setAccessRecheckCounter] = useState(0);
  const [storeConfig, setStoreConfig] = useState<StoreAccessConfig | null>(null);
  const [enteredApp, setEnteredApp] = useState<boolean>(autostart || Boolean(rememberedStaffId));
  const [loadingData, setLoadingData] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );
  const [toast, setToast] = useState<ToastNotice | null>(null);

  const [store, setStore] = useState<PosStoreState>(() => loadLocalStore());
  const [pendingSyncQueue, setPendingSyncQueue] = useState<PendingSyncOp[]>(() =>
    loadPendingSyncQueue()
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isCloudSyncing, setIsCloudSyncing] = useState(false);
  const [activeLocalStaffId, setActiveLocalStaffId] = useState<string>(
    rememberedStaffId || 'staff_owner'
  );
  const channelRef = useRef<BroadcastChannel | null>(null);
  const flushingQueueRef = useRef(false);
  const storeRef = useRef(store);
  storeRef.current = store;
  const pendingQueueRef = useRef(pendingSyncQueue);
  pendingQueueRef.current = pendingSyncQueue;

  const syncMode: SyncMode = user ? 'cloud' : 'local';
  const pendingSyncCount = pendingSyncQueue.length;
  const autoSyncStatus: AutoSyncStatus = useMemo(() => {
    if (!isOnline) return 'offline';
    if (isCloudSyncing || loadingData) return 'syncing';
    if (pendingSyncCount > 0) return 'pending';
    return 'synced';
  }, [isCloudSyncing, isOnline, loadingData, pendingSyncCount]);
  const signedInEmail = normalizeEmail(user?.email || '');

  const localActiveStaff = useMemo(() => {
    return store.staff.find((s) => s.id === activeLocalStaffId) || store.staff[0] || null;
  }, [activeLocalStaffId, store.staff]);

  const currentUserRole: StaffRole = useMemo(() => {
    if (!user) {
      return localActiveStaff?.role || 'Admin';
    }
    if (signedInEmail === OWNER_ADMIN_EMAIL) return 'Admin';
    if (storeConfig) {
      const resolved = resolveUserRole(signedInEmail, storeConfig, OWNER_ADMIN_EMAIL);
      if (resolved) return resolved;
    }
    return 'Cashier';
  }, [localActiveStaff?.role, signedInEmail, storeConfig, user]);

  const activeCashierName = useMemo(() => {
    if (!user) {
      return localActiveStaff?.name || 'Amanuel Hailu';
    }
    const matchingStaff = store.staff.find(
      (m) => normalizeEmail(m.email) === signedInEmail
    );
    return matchingStaff?.name || user.displayName || signedInEmail.split('@')[0] || 'Staff';
  }, [localActiveStaff?.name, signedInEmail, store.staff, user]);

  const authorizedMemberCount = useMemo(() => {
    if (user && storeConfig) {
      return storeConfig.memberEmails.length;
    }
    return store.staff.filter((s) => s.status !== 'revoked').length;
  }, [store.staff, storeConfig, user]);

  const currentMemberEmails = useMemo(() => {
    if (storeConfig && storeConfig.memberEmails.length > 0) {
      return storeConfig.memberEmails;
    }
    return buildStoreMembership(store.staff, OWNER_ADMIN_EMAIL).memberEmails;
  }, [store.staff, storeConfig]);

  const currentAdminEmails = useMemo(() => {
    if (storeConfig && storeConfig.adminEmails.length > 0) {
      return storeConfig.adminEmails;
    }
    return buildStoreMembership(store.staff, OWNER_ADMIN_EMAIL).adminEmails;
  }, [store.staff, storeConfig]);

  const can = useCallback(
    (capability: RoleCapability) => canPerformRoleAction(currentUserRole, capability),
    [currentUserRole]
  );

  const notify = useCallback((kind: ToastNotice['kind'], text: string) => {
    const id = generateId('toast');
    setToast({ id, kind, text });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Network online/offline listeners for Autosync
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      setIsOnline(true);
      setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Cross-tab instant Autosync channel
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(CHANNEL_NAME);
    channelRef.current = channel;
    channel.onmessage = (event) => {
      if (event.data?.type === 'LOCAL_STATE_SYNC' && event.data.payload) {
        if (!user) {
          setStore(event.data.payload as PosStoreState);
        }
        if (Array.isArray(event.data.queue)) {
          setPendingSyncQueue(event.data.queue as PendingSyncOp[]);
        }
        setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      }
    };
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, [user]);

  const commitLocalStore = useCallback(
    (
      updater: (prev: PosStoreState) => PosStoreState,
      syncOps: Array<Omit<PendingSyncOp, 'key'>> = []
    ) => {
      let nextQueue = pendingQueueRef.current;
      if (syncOps.length > 0) {
        nextQueue = enqueueSyncBatch(nextQueue, syncOps);
        savePendingSyncQueue(nextQueue);
        setPendingSyncQueue(nextQueue);
      }
      setStore((prev) => {
        const next = updater(prev);
        saveLocalStore(next);
        channelRef.current?.postMessage({
          type: 'LOCAL_STATE_SYNC',
          payload: next,
          queue: nextQueue,
        });
        setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
        return next;
      });
    },
    []
  );

  // Firebase Auth state listener with fast cache-first access & 1.2s safety fallback
  useEffect(() => {
    let resolved = false;
    const fallbackTimer = window.setTimeout(() => {
      if (!resolved) {
        setAuthReady(true);
      }
    }, 1200);

    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      resolved = true;
      window.clearTimeout(fallbackTimer);
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        setEnteredApp(true);
        const email = normalizeEmail(firebaseUser.email || '');
        const cachedCfg = loadCachedStoreConfig();
        if (cachedCfg && resolveUserRole(email, cachedCfg, OWNER_ADMIN_EMAIL)) {
          setStoreConfig(cachedCfg);
          setAccessStatus('authorized');
        } else if (email === OWNER_ADMIN_EMAIL) {
          setStoreConfig({
            id: STORE_ID,
            storeName: 'ELA Jewelry',
            adminEmails: [OWNER_ADMIN_EMAIL],
            managerEmails: [],
            cashierEmails: [],
            memberEmails: [OWNER_ADMIN_EMAIL],
          });
          setAccessStatus('authorized');
        } else {
          setAccessStatus('checking');
        }
      } else {
        saveCachedStoreConfig(null);
        setStoreConfig(null);
        setAccessStatus('authorized');
      }
    });
    return () => {
      window.clearTimeout(fallbackTimer);
      unsub();
    };
  }, []);

  // Step 1: Verify / Bootstrap Shared Store Access Config (/store_config/ela_jewelry_main)
  useEffect(() => {
    if (!authReady || !user) return;
    let cancelled = false;
    let bootstrapStarted = false;
    const configRef = doc(db, 'store_config', STORE_ID);

    // Optimistically check cache before attaching single direct onSnapshot listener
    const cachedCfg = loadCachedStoreConfig();
    const hasOptimisticAccess =
      (cachedCfg && Boolean(resolveUserRole(signedInEmail, cachedCfg, OWNER_ADMIN_EMAIL))) ||
      signedInEmail === OWNER_ADMIN_EMAIL;
    if (!hasOptimisticAccess) {
      setAccessStatus('checking');
    }

    const bootstrapOwnerStore = async () => {
      if (bootstrapStarted || cancelled) return;
      bootstrapStarted = true;
      const initialConfig: StoreAccessConfig = {
        id: STORE_ID,
        storeName: 'ELA Jewelry',
        adminEmails: [OWNER_ADMIN_EMAIL],
        managerEmails: [],
        cashierEmails: [],
        memberEmails: [OWNER_ADMIN_EMAIL],
      };
      try {
        const batch = writeBatch(db);
        batch.set(configRef, {
          ...initialConfig,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'staff_members', 'staff_owner'), {
          id: 'staff_owner',
          storeId: STORE_ID,
          name: sanitizeText(user.displayName || 'Amanuel Hailu', 100),
          role: 'Admin',
          status: 'active',
          memberEmails: [OWNER_ADMIN_EMAIL],
          createdByUid: user.uid,
          createdByEmail: signedInEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'staff_private', 'staff_owner'), {
          staffId: 'staff_owner',
          storeId: STORE_ID,
          email: OWNER_ADMIN_EMAIL,
          phone: '',
          pinCode: '8800',
          lastPasswordReset: '',
          adminEmails: [OWNER_ADMIN_EMAIL],
          createdByUid: user.uid,
          createdByEmail: signedInEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        if (!cancelled) {
          saveCachedStoreConfig(initialConfig);
          setStoreConfig(initialConfig);
          setAccessStatus('authorized');
        }
      } catch {
        // Ignore transient offline error; live listener or retry handles sync
      }
    };

    const unsubConfig = onSnapshot(
      configRef,
      (liveSnap) => {
        if (cancelled) return;
        if (!liveSnap.exists()) {
          if (liveSnap.metadata.fromCache) {
            return;
          }
          if (signedInEmail === OWNER_ADMIN_EMAIL) {
            void bootstrapOwnerStore();
          } else {
            saveCachedStoreConfig(null);
            setStoreConfig(null);
            setAccessStatus('unauthorized');
          }
          return;
        }
        const data = liveSnap.data();
        const cfg: StoreAccessConfig = {
          id: liveSnap.id,
          storeName: data.storeName || 'ELA Jewelry',
          adminEmails: Array.isArray(data.adminEmails) ? data.adminEmails : [OWNER_ADMIN_EMAIL],
          managerEmails: Array.isArray(data.managerEmails) ? data.managerEmails : [],
          cashierEmails: Array.isArray(data.cashierEmails) ? data.cashierEmails : [],
          memberEmails: Array.isArray(data.memberEmails) ? data.memberEmails : [OWNER_ADMIN_EMAIL],
        };
        saveCachedStoreConfig(cfg);
        setStoreConfig(cfg);
        const role = resolveUserRole(signedInEmail, cfg, OWNER_ADMIN_EMAIL);
        setAccessStatus(role ? 'authorized' : 'unauthorized');
      },
      () => {
        if (!cancelled) {
          saveCachedStoreConfig(null);
          setStoreConfig(null);
          setAccessStatus('unauthorized');
        }
      }
    );

    return () => {
      cancelled = true;
      unsubConfig();
    };
  }, [authReady, user, signedInEmail, accessRecheckCounter]);

  // Step 2: Shared Store Real-Time Collection Listeners (Multiple Users = One Database)
  useEffect(() => {
    if (!authReady || !user) {
      if (authReady && !user) {
        setStore(loadLocalStore());
      }
      return;
    }

    if (accessStatus !== 'authorized' || !storeConfig) {
      return;
    }

    setLoadingData(true);
    const isOwner = signedInEmail === OWNER_ADMIN_EMAIL;
    const isAdmin = currentUserRole === 'Admin';

    // Single-field queries guarantee ZERO composite index errors
    const makeSharedQuery = (colName: string) =>
      isOwner
        ? query(collection(db, colName), where('storeId', '==', STORE_ID))
        : query(collection(db, colName), where('memberEmails', 'array-contains', signedInEmail));

    let staffPublicDocs: Array<{
      id: string;
      name: string;
      role: StaffRole;
      status: StaffProfile['status'];
    }> = [];
    let staffPrivateMap = new Map<
      string,
      { email: string; phone: string; pinCode: string; lastPasswordReset: string }
    >();

    const mergeStaff = () => {
      const merged: StaffProfile[] = staffPublicDocs.map((pub) => {
        const priv = staffPrivateMap.get(pub.id);
        return {
          id: pub.id,
          storeId: STORE_ID,
          name: pub.name,
          role: pub.role,
          status: pub.status,
          email: priv?.email ?? '',
          phone: priv?.phone ?? '',
          pinCode: priv?.pinCode ?? '••••',
          lastPasswordReset: priv?.lastPasswordReset ?? '',
        };
      });
      setStore((prev) => ({ ...prev, staff: merged }));
      setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    };

    const syncLocalMirror = (nextState: PosStoreState) => {
      saveLocalStore(nextState);
      channelRef.current?.postMessage({
        type: 'LOCAL_STATE_SYNC',
        payload: nextState,
        queue: pendingQueueRef.current,
      });
    };

    const unsubInv = onSnapshot(
      makeSharedQuery('inventory'),
      (snap) => {
        const cloudItems = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            storeId: data.storeId,
            sku: data.sku,
            barcode: data.barcode,
            name: data.name,
            category: data.category,
            costPrice: Number(data.costPrice) || 0,
            retailPrice: Number(data.retailPrice) || 0,
            quantity: Number(data.quantity) || 0,
            reorderLevel: Number(data.reorderLevel) || 0,
            supplier: data.supplier || '',
            notes: data.notes || '',
          } as InventoryItem;
        });
        setStore((prev) => {
          const items = mergeCollectionWithPending(
            cloudItems,
            prev.inventory,
            pendingQueueRef.current,
            'inventory'
          );
          const next = { ...prev, inventory: items };
          syncLocalMirror(next);
          return next;
        });
        setLoadingData(false);
        setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'inventory')
    );

    const unsubSales = onSnapshot(
      makeSharedQuery('sales'),
      (snap) => {
        const cloudItems = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            storeId: data.storeId,
            receiptNumber: data.receiptNumber,
            items: data.items || [],
            subtotal: Number(data.subtotal) || 0,
            discount: Number(data.discount) || 0,
            total: Number(data.total) || 0,
            totalCost: Number(data.totalCost) || 0,
            paymentMethod: data.paymentMethod,
            status: data.status,
            customerName: data.customerName || '',
            customerPhone: data.customerPhone || '',
            cashierName: data.cashierName || '',
            saleDate: data.saleDate || '',
            createdByEmail: data.createdByEmail || '',
          } as SaleRecord;
        });
        setStore((prev) => {
          const items = mergeCollectionWithPending(
            cloudItems,
            prev.sales,
            pendingQueueRef.current,
            'sales'
          ).sort((a, b) => (b.saleDate > a.saleDate ? 1 : -1));
          const next = { ...prev, sales: items };
          syncLocalMirror(next);
          return next;
        });
        setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'sales')
    );

    const unsubPurchases = onSnapshot(
      makeSharedQuery('purchases'),
      (snap) => {
        const cloudItems = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            storeId: data.storeId,
            invoiceNumber: data.invoiceNumber,
            supplierName: data.supplierName,
            items: data.items || [],
            totalCost: Number(data.totalCost) || 0,
            paymentStatus: data.paymentStatus,
            paymentMethod: data.paymentMethod,
            notes: data.notes || '',
            purchaseDate: data.purchaseDate || '',
            recordedBy: data.recordedBy || '',
          } as PurchaseRecord;
        });
        setStore((prev) => {
          const items = mergeCollectionWithPending(
            cloudItems,
            prev.purchases,
            pendingQueueRef.current,
            'purchases'
          ).sort((a, b) => (b.purchaseDate > a.purchaseDate ? 1 : -1));
          const next = { ...prev, purchases: items };
          syncLocalMirror(next);
          return next;
        });
        setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'purchases')
    );

    const unsubDebts = onSnapshot(
      makeSharedQuery('debts'),
      (snap) => {
        const cloudItems = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            storeId: data.storeId,
            customerName: data.customerName,
            customerPhone: data.customerPhone || '',
            saleId: data.saleId || '',
            description: data.description || '',
            totalAmount: Number(data.totalAmount) || 0,
            paidAmount: Number(data.paidAmount) || 0,
            balance: Number(data.balance) || 0,
            status: data.status,
            dueDate: data.dueDate || '',
            issuedDate: data.issuedDate || '',
            payments: data.payments || [],
          } as DebtRecord;
        });
        setStore((prev) => {
          const items = mergeCollectionWithPending(
            cloudItems,
            prev.debts,
            pendingQueueRef.current,
            'debts'
          ).sort((a, b) =>
            a.status === b.status ? (b.issuedDate > a.issuedDate ? 1 : -1) : a.status === 'open' ? -1 : 1
          );
          const next = { ...prev, debts: items };
          syncLocalMirror(next);
          return next;
        });
        setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'debts')
    );

    const unsubStaffPub = onSnapshot(
      makeSharedQuery('staff_members'),
      (snap) => {
        staffPublicDocs = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            name: data.name,
            role: data.role,
            status: data.status,
          };
        });
        mergeStaff();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'staff_members')
    );

    let unsubStaffPriv: (() => void) | null = null;
    if (isAdmin) {
      const qStaffPriv = isOwner
        ? query(collection(db, 'staff_private'), where('storeId', '==', STORE_ID))
        : query(
            collection(db, 'staff_private'),
            where('adminEmails', 'array-contains', signedInEmail)
          );
      unsubStaffPriv = onSnapshot(
        qStaffPriv,
        (snap) => {
          staffPrivateMap = new Map();
          snap.docs.forEach((d) => {
            const data = d.data();
            staffPrivateMap.set(d.id, {
              email: data.email || '',
              phone: data.phone || '',
              pinCode: data.pinCode || '••••',
              lastPasswordReset: data.lastPasswordReset || '',
            });
          });
          mergeStaff();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'staff_private')
      );
    }

    const unsubInSync = onSnapshotsInSync(db, () => {
      setIsCloudSyncing(false);
      setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    });

    return () => {
      unsubInv();
      unsubSales();
      unsubPurchases();
      unsubDebts();
      unsubStaffPub();
      unsubInSync();
      if (unsubStaffPriv) unsubStaffPriv();
    };
  }, [authReady, user, accessStatus, storeConfig?.id, signedInEmail, currentUserRole]);

  // Step 3: Automatic Background Autosync (flushes offline/pre-auth mutations & keeps timestamps fresh)
  const flushPendingSyncQueue = useCallback(async () => {
    if (!authReady || !user || accessStatus !== 'authorized' || !storeConfig || !isOnline) {
      return;
    }
    const queue = pendingQueueRef.current;
    if (queue.length === 0 || flushingQueueRef.current) return;

    flushingQueueRef.current = true;
    setIsCloudSyncing(true);
    const completedKeys = new Set<string>();
    const currentStore = storeRef.current;

    try {
      for (const entry of queue) {
        try {
          if (entry.collection === 'inventory') {
            const ref = doc(db, 'inventory', entry.docId);
            if (entry.op === 'delete') {
              if (currentUserRole === 'Admin') {
                await deleteDoc(ref);
              }
              completedKeys.add(entry.key);
            } else {
              const item = currentStore.inventory.find((i) => i.id === entry.docId);
              if (!item) {
                completedKeys.add(entry.key);
                continue;
              }
              const existingSnap = await getDoc(ref);
              if (existingSnap.exists()) {
                if (canPerformRoleAction(currentUserRole, 'inventory_edit')) {
                  await updateDoc(ref, {
                    sku: item.sku,
                    barcode: item.barcode,
                    name: item.name,
                    category: item.category,
                    costPrice: item.costPrice,
                    retailPrice: item.retailPrice,
                    quantity: item.quantity,
                    reorderLevel: item.reorderLevel,
                    supplier: item.supplier,
                    notes: item.notes,
                    updatedAt: serverTimestamp(),
                  });
                } else {
                  await updateDoc(ref, {
                    quantity: item.quantity,
                    updatedAt: serverTimestamp(),
                  });
                }
              } else if (canPerformRoleAction(currentUserRole, 'inventory_edit')) {
                await setDoc(ref, {
                  ...item,
                  storeId: STORE_ID,
                  memberEmails: currentMemberEmails,
                  createdByUid: user.uid,
                  createdByEmail: signedInEmail,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
              completedKeys.add(entry.key);
            }
          } else if (entry.collection === 'sales') {
            const ref = doc(db, 'sales', entry.docId);
            if (entry.op === 'delete') {
              if (currentUserRole === 'Admin') {
                await deleteDoc(ref);
              }
              completedKeys.add(entry.key);
            } else {
              const sale = currentStore.sales.find((s) => s.id === entry.docId);
              if (!sale) {
                completedKeys.add(entry.key);
                continue;
              }
              const existingSnap = await getDoc(ref);
              if (!existingSnap.exists()) {
                await setDoc(ref, {
                  ...sale,
                  storeId: STORE_ID,
                  status: 'completed',
                  memberEmails: currentMemberEmails,
                  createdByUid: user.uid,
                  createdByEmail: signedInEmail,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
                if (sale.status === 'voided' && canPerformRoleAction(currentUserRole, 'void_sale')) {
                  await updateDoc(ref, {
                    status: 'voided',
                    updatedAt: serverTimestamp(),
                  });
                }
              } else if (
                sale.status === 'voided' &&
                existingSnap.data()?.status === 'completed' &&
                canPerformRoleAction(currentUserRole, 'void_sale')
              ) {
                await updateDoc(ref, {
                  status: 'voided',
                  updatedAt: serverTimestamp(),
                });
              }
              completedKeys.add(entry.key);
            }
          } else if (entry.collection === 'purchases') {
            const ref = doc(db, 'purchases', entry.docId);
            if (entry.op === 'delete') {
              if (currentUserRole === 'Admin') {
                await deleteDoc(ref);
              }
              completedKeys.add(entry.key);
            } else {
              const po = currentStore.purchases.find((p) => p.id === entry.docId);
              if (!po) {
                completedKeys.add(entry.key);
                continue;
              }
              if (canPerformRoleAction(currentUserRole, 'purchases')) {
                const existingSnap = await getDoc(ref);
                if (existingSnap.exists()) {
                  if (
                    existingSnap.data()?.paymentStatus === 'Supplier Credit' &&
                    po.paymentStatus === 'Paid'
                  ) {
                    await updateDoc(ref, {
                      paymentStatus: po.paymentStatus,
                      paymentMethod: po.paymentMethod,
                      notes: po.notes,
                      updatedAt: serverTimestamp(),
                    });
                  }
                } else {
                  await setDoc(ref, {
                    ...po,
                    storeId: STORE_ID,
                    memberEmails: currentMemberEmails,
                    createdByUid: user.uid,
                    createdByEmail: signedInEmail,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                }
              }
              completedKeys.add(entry.key);
            }
          } else if (entry.collection === 'debts') {
            const ref = doc(db, 'debts', entry.docId);
            if (entry.op === 'delete') {
              if (currentUserRole === 'Admin') {
                await deleteDoc(ref);
              }
              completedKeys.add(entry.key);
            } else {
              const debt = currentStore.debts.find((d) => d.id === entry.docId);
              if (!debt) {
                completedKeys.add(entry.key);
                continue;
              }
              const existingSnap = await getDoc(ref);
              if (existingSnap.exists()) {
                if (existingSnap.data()?.status === 'open') {
                  await updateDoc(ref, {
                    paidAmount: debt.paidAmount,
                    balance: debt.balance,
                    status: debt.status,
                    payments: debt.payments,
                    updatedAt: serverTimestamp(),
                  });
                }
              } else {
                await setDoc(ref, {
                  ...debt,
                  storeId: STORE_ID,
                  memberEmails: currentMemberEmails,
                  createdByUid: user.uid,
                  createdByEmail: signedInEmail,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
              completedKeys.add(entry.key);
            }
          } else if (entry.collection === 'staff') {
            completedKeys.add(entry.key);
          }
        } catch {
          // Leave entry queued so the next autosync cycle retries cleanly
        }
      }

      if (completedKeys.size > 0) {
        const nextQueue = removeSyncedKeys(pendingQueueRef.current, completedKeys);
        savePendingSyncQueue(nextQueue);
        setPendingSyncQueue(nextQueue);
        setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
        if (nextQueue.length === 0) {
          notify('success', `Auto-synced ${completedKeys.size} local change(s) to shared database.`);
        }
      }
    } finally {
      flushingQueueRef.current = false;
      setIsCloudSyncing(false);
    }
  }, [
    accessStatus,
    authReady,
    currentMemberEmails,
    currentUserRole,
    isOnline,
    notify,
    signedInEmail,
    storeConfig,
    user,
  ]);

  useEffect(() => {
    void flushPendingSyncQueue();
  }, [flushPendingSyncQueue, pendingSyncQueue.length]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void flushPendingSyncQueue();
        if (user && isOnline) {
          setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
        }
      }
    };
    const interval = window.setInterval(() => {
      void flushPendingSyncQueue();
      if (user && isOnline) {
        setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      }
    }, 25000);

    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    };
  }, [flushPendingSyncQueue, isOnline, user]);

  // Propagates updated memberEmails & adminEmails across all shared store documents
  const propagateMembershipCloud = useCallback(
    async (
      nextStaffList: StaffProfile[],
      extraOps: Array<(batch: WriteBatch) => void> = [],
      skipStaffIds: Set<string> = new Set()
    ) => {
      const membership = buildStoreMembership(nextStaffList, OWNER_ADMIN_EMAIL);
      const ops: Array<(batch: WriteBatch) => void> = [
        (batch) =>
          batch.update(doc(db, 'store_config', STORE_ID), {
            storeName: 'ELA Jewelry',
            adminEmails: membership.adminEmails,
            managerEmails: membership.managerEmails,
            cashierEmails: membership.cashierEmails,
            memberEmails: membership.memberEmails,
            updatedAt: serverTimestamp(),
          }),
        ...extraOps,
      ];

      for (const item of store.inventory) {
        ops.push((batch) =>
          batch.update(doc(db, 'inventory', item.id), {
            memberEmails: membership.memberEmails,
            updatedAt: serverTimestamp(),
          })
        );
      }
      for (const sale of store.sales) {
        ops.push((batch) =>
          batch.update(doc(db, 'sales', sale.id), {
            memberEmails: membership.memberEmails,
            updatedAt: serverTimestamp(),
          })
        );
      }
      for (const po of store.purchases) {
        ops.push((batch) =>
          batch.update(doc(db, 'purchases', po.id), {
            memberEmails: membership.memberEmails,
            updatedAt: serverTimestamp(),
          })
        );
      }
      for (const debt of store.debts) {
        ops.push((batch) =>
          batch.update(doc(db, 'debts', debt.id), {
            memberEmails: membership.memberEmails,
            updatedAt: serverTimestamp(),
          })
        );
      }
      for (const member of store.staff) {
        if (skipStaffIds.has(member.id)) continue;
        ops.push((batch) =>
          batch.update(doc(db, 'staff_members', member.id), {
            memberEmails: membership.memberEmails,
            updatedAt: serverTimestamp(),
          })
        );
        ops.push((batch) =>
          batch.update(doc(db, 'staff_private', member.id), {
            adminEmails: membership.adminEmails,
            updatedAt: serverTimestamp(),
          })
        );
      }

      await commitChunked(ops);
    },
    [store.debts, store.inventory, store.purchases, store.sales, store.staff]
  );

  const signInToTerminal = useCallback(
    async (
      email: string,
      secret: string,
      keepSignedIn: boolean
    ): Promise<{
      ok: boolean;
      mode?: 'cloud' | 'local';
      needsEmailPasswordConsoleSetup?: boolean;
      error?: string;
    }> => {
      const normalized = normalizeEmail(email);
      if (!normalized || !normalized.includes('@')) {
        return { ok: false, error: 'Please enter a valid staff email address.' };
      }

      const secretCheck = validateTerminalSecret(secret);
      if (!secretCheck.valid) {
        return { ok: false, error: secretCheck.error };
      }

      const authPassword = toFirebaseAuthPassword(secret);

      try {
        await setPersistence(
          auth,
          keepSignedIn ? browserLocalPersistence : browserSessionPersistence
        );
        await signInWithEmailAndPassword(auth, normalized, authPassword);
        setEnteredApp(true);
        notify('success', 'Signed in — connected to shared ELA Jewelry cloud database.');
        return { ok: true, mode: 'cloud' };
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';

        const providerDisabled =
          code === 'auth/operation-not-allowed' ||
          code === 'auth/admin-restricted-operation' ||
          code === 'auth/network-request-failed';

        // Check local shared terminal staff directory if Email/Password provider is not yet enabled in Firebase Console
        // or if this terminal is operating in local shared workspace mode
        const localMatch = authenticateLocalStaff(store.staff, normalized, secret);
        if (localMatch.ok) {
          setActiveLocalStaffId(localMatch.staff.id);
          try {
            if (keepSignedIn) {
              window.localStorage.setItem(LOCAL_SESSION_STAFF_KEY, localMatch.staff.id);
            } else {
              window.localStorage.removeItem(LOCAL_SESSION_STAFF_KEY);
            }
          } catch {
            // Ignore storage errors
          }
          setEnteredApp(true);
          notify(
            'success',
            `Signed in as ${localMatch.staff.name} (${localMatch.staff.role}) on ELA Jewelry Terminal.`
          );
          return {
            ok: true,
            mode: 'local',
            needsEmailPasswordConsoleSetup: providerDisabled,
          };
        }

        if (providerDisabled) {
          return {
            ok: false,
            needsEmailPasswordConsoleSetup: true,
            error:
              'Invalid staff email or 4-digit PIN/password. (To enable Cloud Email/Password login, turn on Email/Password in Firebase Console or use Google Sign-In below.)',
          };
        }

        return {
          ok: false,
          error: 'Invalid staff email or password / 4-digit PIN.',
        };
      }
    },
    [notify, store.staff]
  );

  const completeFirstTimeStoreSetup = useCallback(
    async (input: {
      ownerName: string;
      email: string;
      phone: string;
      secret: string;
      keepSignedIn: boolean;
    }): Promise<{
      ok: boolean;
      mode?: 'cloud' | 'local';
      needsEmailPasswordConsoleSetup?: boolean;
      error?: string;
    }> => {
      const cleanName = sanitizeText(input.ownerName, 100);
      const normalized = normalizeEmail(input.email);
      const cleanPhone = sanitizeText(input.phone, 40);

      if (!cleanName) {
        return { ok: false, error: 'Enter the store owner full name.' };
      }
      if (!normalized || !normalized.includes('@')) {
        return { ok: false, error: 'Enter a valid owner email address.' };
      }
      const secretCheck = validateTerminalSecret(input.secret);
      if (!secretCheck.valid) {
        return { ok: false, error: secretCheck.error };
      }

      const authPassword = toFirebaseAuthPassword(input.secret);

      try {
        await setPersistence(
          auth,
          input.keepSignedIn ? browserLocalPersistence : browserSessionPersistence
        );
        const cred = await createUserWithEmailAndPassword(auth, normalized, authPassword);
        await updateProfile(cred.user, { displayName: cleanName });
        setEnteredApp(true);
        notify('success', `Store terminal initialized for ${cleanName}.`);
        return { ok: true, mode: 'cloud' };
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';

        if (code === 'auth/email-already-in-use') {
          return {
            ok: false,
            error: 'An account with this email already exists. Return to Terminal Sign In.',
          };
        }

        const providerDisabled =
          code === 'auth/operation-not-allowed' ||
          code === 'auth/admin-restricted-operation' ||
          code === 'auth/network-request-failed';

        if (providerDisabled) {
          // Configure primary owner profile in local shared terminal store so the user can operate immediately
          const cleanPin = sanitizeText(input.secret, 20);
          commitLocalStore((prev) => {
            const existingIdx = prev.staff.findIndex(
              (m) => m.id === 'staff_owner' || normalizeEmail(m.email) === normalized
            );
            const ownerProfile: StaffProfile = {
              id: existingIdx >= 0 ? prev.staff[existingIdx].id : 'staff_owner',
              storeId: STORE_ID,
              name: cleanName,
              role: 'Admin',
              status: 'active',
              email: normalized,
              phone: cleanPhone,
              pinCode: cleanPin,
              lastPasswordReset: '',
            };
            const nextStaff =
              existingIdx >= 0
                ? prev.staff.map((m, idx) => (idx === existingIdx ? ownerProfile : m))
                : [ownerProfile, ...prev.staff];
            return { ...prev, staff: nextStaff };
          });
          setActiveLocalStaffId('staff_owner');
          try {
            if (input.keepSignedIn) {
              window.localStorage.setItem(LOCAL_SESSION_STAFF_KEY, 'staff_owner');
            } else {
              window.localStorage.removeItem(LOCAL_SESSION_STAFF_KEY);
            }
          } catch {
            // Ignore storage errors
          }
          setEnteredApp(true);
          notify('success', `ELA Jewelry terminal set up for ${cleanName} (Admin).`);
          return { ok: true, mode: 'local', needsEmailPasswordConsoleSetup: true };
        }

        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to complete store setup.',
        };
      }
    },
    [commitLocalStore, notify]
  );

  const refreshCloudConnection = useCallback(async () => {
    const result = await checkCloudConnection();
    setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    if (user) {
      setAccessRecheckCounter((c) => c + 1);
    }
    notify(result.reachable ? 'success' : 'info', result.detail);
    return result;
  }, [notify, user]);

  const signInWithGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      notify('success', 'Signed in — connected to shared ELA Jewelry database.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete Google sign-in.';
      notify('error', msg);
    }
  }, [notify]);

  const signOutUser = useCallback(async () => {
    try {
      if (user) {
        await firebaseSignOut(auth);
      }
      saveCachedStoreConfig(null);
      try {
        window.localStorage.removeItem(LOCAL_SESSION_STAFF_KEY);
      } catch {
        // Ignore storage errors
      }
      setStore(loadLocalStore());
      setEnteredApp(false);
      notify('info', 'Signed out of terminal.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Sign-out failed.');
    }
  }, [notify, user]);

  const recheckStoreAccess = useCallback(async () => {
    setAccessRecheckCounter((c) => c + 1);
  }, []);

  const enterDemoWorkspace = useCallback(() => {
    setEnteredApp(true);
  }, []);

  const seedCloudCatalog = useCallback(async () => {
    const seed = createSeedData(user?.uid || 'demo-ela-owner');
    if (!user) {
      const now = Date.now();
      commitLocalStore(
        () => seed,
        seed.inventory.map((item) => ({
          collection: 'inventory',
          docId: item.id,
          op: 'upsert',
          updatedAtMs: now,
        }))
      );
      notify('success', 'ELA Jewelry boutique catalog restored.');
      return;
    }

    try {
      const ops: Array<(batch: WriteBatch) => void> = [];
      for (const item of seed.inventory) {
        ops.push((batch) =>
          batch.set(doc(db, 'inventory', item.id), {
            id: item.id,
            storeId: STORE_ID,
            sku: item.sku,
            barcode: item.barcode,
            name: item.name,
            category: item.category,
            costPrice: item.costPrice,
            retailPrice: item.retailPrice,
            quantity: item.quantity,
            reorderLevel: item.reorderLevel,
            supplier: item.supplier,
            notes: item.notes,
            memberEmails: currentMemberEmails,
            createdByUid: user.uid,
            createdByEmail: signedInEmail,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }
      await commitChunked(ops);
      notify('success', 'Loaded starter ELA Jewelry catalog into the shared store database.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'inventory');
    }
  }, [commitLocalStore, currentMemberEmails, notify, signedInEmail, user]);

  // 1. Inventory CRUD
  const addInventoryItem = useCallback(
    async (input: NewItemInput): Promise<InventoryItem> => {
      const id = generateId('inv');
      const item: InventoryItem = {
        id,
        storeId: STORE_ID,
        sku: sanitizeText(input.sku, 40),
        barcode: sanitizeText(input.barcode || input.sku, 40),
        name: sanitizeText(input.name, 120),
        category: input.category,
        costPrice: roundMoney(Math.max(0, Number(input.costPrice) || 0)),
        retailPrice: roundMoney(Math.max(0, Number(input.retailPrice) || 0)),
        quantity: Math.max(0, Math.floor(Number(input.quantity) || 0)),
        reorderLevel: Math.max(0, Math.floor(Number(input.reorderLevel) || 0)),
        supplier: sanitizeText(input.supplier, 100),
        notes: sanitizeText(input.notes, 300),
      };

      if (!user) {
        commitLocalStore(
          (prev) => ({
            ...prev,
            inventory: [item, ...prev.inventory],
          }),
          [{ collection: 'inventory', docId: id, op: 'upsert', updatedAtMs: Date.now() }]
        );
        notify('success', `Recorded "${item.name}" in shared inventory.`);
        return item;
      }

      try {
        await setDoc(doc(db, 'inventory', id), {
          ...item,
          memberEmails: currentMemberEmails,
          createdByUid: user.uid,
          createdByEmail: signedInEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        notify('success', `Synced "${item.name}" across all store users & devices.`);
        return item;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `inventory/${id}`);
      }
    },
    [commitLocalStore, currentMemberEmails, notify, signedInEmail, user]
  );

  const updateInventoryItem = useCallback(
    async (id: string, input: Partial<NewItemInput>) => {
      const cleaned: Record<string, unknown> = {};
      if (input.sku !== undefined) cleaned.sku = sanitizeText(input.sku, 40);
      if (input.barcode !== undefined) cleaned.barcode = sanitizeText(input.barcode, 40);
      if (input.name !== undefined) cleaned.name = sanitizeText(input.name, 120);
      if (input.category !== undefined) cleaned.category = input.category;
      if (input.costPrice !== undefined)
        cleaned.costPrice = roundMoney(Math.max(0, Number(input.costPrice) || 0));
      if (input.retailPrice !== undefined)
        cleaned.retailPrice = roundMoney(Math.max(0, Number(input.retailPrice) || 0));
      if (input.quantity !== undefined)
        cleaned.quantity = Math.max(0, Math.floor(Number(input.quantity) || 0));
      if (input.reorderLevel !== undefined)
        cleaned.reorderLevel = Math.max(0, Math.floor(Number(input.reorderLevel) || 0));
      if (input.supplier !== undefined) cleaned.supplier = sanitizeText(input.supplier, 100);
      if (input.notes !== undefined) cleaned.notes = sanitizeText(input.notes, 300);

      if (!user) {
        commitLocalStore(
          (prev) => ({
            ...prev,
            inventory: prev.inventory.map((it) => (it.id === id ? { ...it, ...cleaned } : it)),
          }),
          [{ collection: 'inventory', docId: id, op: 'upsert', updatedAtMs: Date.now() }]
        );
        notify('success', 'Inventory item updated.');
        return;
      }

      try {
        await updateDoc(doc(db, 'inventory', id), {
          ...cleaned,
          updatedAt: serverTimestamp(),
        });
        notify('success', 'Inventory item synced across all users.');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `inventory/${id}`);
      }
    },
    [commitLocalStore, notify, user]
  );

  const adjustInventoryQuantity = useCallback(
    async (id: string, delta: number) => {
      const target = store.inventory.find((i) => i.id === id);
      if (!target) return;
      const nextQty = Math.max(0, target.quantity + delta);

      if (!user) {
        commitLocalStore(
          (prev) => ({
            ...prev,
            inventory: prev.inventory.map((it) =>
              it.id === id ? { ...it, quantity: nextQty } : it
            ),
          }),
          [{ collection: 'inventory', docId: id, op: 'upsert', updatedAtMs: Date.now() }]
        );
        notify('success', `Adjusted "${target.name}" stock to ${nextQty}.`);
        return;
      }

      try {
        await updateDoc(doc(db, 'inventory', id), {
          quantity: nextQty,
          updatedAt: serverTimestamp(),
        });
        notify('success', `Adjusted "${target.name}" stock to ${nextQty}.`);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `inventory/${id}`);
      }
    },
    [commitLocalStore, notify, store.inventory, user]
  );

  const deleteInventoryItem = useCallback(
    async (id: string) => {
      if (!user) {
        commitLocalStore(
          (prev) => ({
            ...prev,
            inventory: prev.inventory.filter((it) => it.id !== id),
          }),
          [{ collection: 'inventory', docId: id, op: 'delete', updatedAtMs: Date.now() }]
        );
        notify('info', 'Item removed from inventory.');
        return;
      }

      try {
        await deleteDoc(doc(db, 'inventory', id));
        notify('info', 'Item removed from shared inventory.');
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `inventory/${id}`);
      }
    },
    [commitLocalStore, notify, user]
  );

  const bulkImportInventoryItems = useCallback(
    async (
      inputs: NewItemInput[],
      duplicatePolicy: 'skip' | 'restock'
    ): Promise<{ added: number; updated: number; skipped: number }> => {
      const existingBySku = new Map<string, InventoryItem>();
      for (const item of store.inventory) {
        existingBySku.set(item.sku.trim().toLowerCase(), item);
      }

      const toCreate: InventoryItem[] = [];
      const toUpdate: InventoryItem[] = [];
      let skipped = 0;

      for (const raw of inputs) {
        const cleanSku = sanitizeText(raw.sku, 40);
        const cleanName = sanitizeText(raw.name, 120);
        if (!cleanSku || !cleanName) {
          skipped += 1;
          continue;
        }

        const key = cleanSku.toLowerCase();
        const existing = existingBySku.get(key);
        const costPrice = roundMoney(Math.max(0, Number(raw.costPrice) || 0));
        const retailPrice = roundMoney(Math.max(0, Number(raw.retailPrice) || 0));
        const qty = Math.max(0, Math.floor(Number(raw.quantity) || 0));
        const reorderLevel = Math.max(0, Math.floor(Number(raw.reorderLevel) || 0));

        if (existing) {
          if (duplicatePolicy === 'skip') {
            skipped += 1;
            continue;
          }
          const updatedItem: InventoryItem = {
            ...existing,
            sku: cleanSku,
            barcode: sanitizeText(raw.barcode || existing.barcode || cleanSku, 40),
            name: cleanName,
            category: raw.category,
            costPrice,
            retailPrice,
            quantity: existing.quantity + qty,
            reorderLevel,
            supplier: sanitizeText(raw.supplier || existing.supplier, 100),
            notes: sanitizeText(raw.notes || existing.notes, 300),
          };
          existingBySku.set(key, updatedItem);
          toUpdate.push(updatedItem);
        } else {
          const id = generateId('inv');
          const created: InventoryItem = {
            id,
            storeId: STORE_ID,
            sku: cleanSku,
            barcode: sanitizeText(raw.barcode || cleanSku, 40),
            name: cleanName,
            category: raw.category,
            costPrice,
            retailPrice,
            quantity: qty,
            reorderLevel,
            supplier: sanitizeText(raw.supplier, 100),
            notes: sanitizeText(raw.notes, 300),
          };
          existingBySku.set(key, created);
          toCreate.push(created);
        }
      }

      if (toCreate.length === 0 && toUpdate.length === 0) {
        notify('info', `No new items imported (${skipped} skipped).`);
        return { added: 0, updated: 0, skipped };
      }

      const updateMap = new Map(toUpdate.map((u) => [u.id, u]));

      if (!user) {
        const now = Date.now();
        commitLocalStore(
          (prev) => ({
            ...prev,
            inventory: [
              ...toCreate,
              ...prev.inventory.map((it) => updateMap.get(it.id) || it),
            ],
          }),
          [
            ...toCreate.map((it) => ({
              collection: 'inventory' as const,
              docId: it.id,
              op: 'upsert' as const,
              updatedAtMs: now,
            })),
            ...toUpdate.map((it) => ({
              collection: 'inventory' as const,
              docId: it.id,
              op: 'upsert' as const,
              updatedAtMs: now,
            })),
          ]
        );
        notify(
          'success',
          `Bulk import complete: ${toCreate.length} added, ${toUpdate.length} restocked${skipped ? `, ${skipped} skipped` : ''}.`
        );
        return { added: toCreate.length, updated: toUpdate.length, skipped };
      }

      try {
        const ops: Array<(batch: WriteBatch) => void> = [
          ...toCreate.map((item) => (batch: WriteBatch) =>
            batch.set(doc(db, 'inventory', item.id), {
              ...item,
              memberEmails: currentMemberEmails,
              createdByUid: user.uid,
              createdByEmail: signedInEmail,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          ),
          ...toUpdate.map((item) => (batch: WriteBatch) =>
            batch.update(doc(db, 'inventory', item.id), {
              sku: item.sku,
              barcode: item.barcode,
              name: item.name,
              category: item.category,
              costPrice: item.costPrice,
              retailPrice: item.retailPrice,
              quantity: item.quantity,
              reorderLevel: item.reorderLevel,
              supplier: item.supplier,
              notes: item.notes,
              updatedAt: serverTimestamp(),
            })
          ),
        ];
        await commitChunked(ops);
        notify(
          'success',
          `Synced bulk import: ${toCreate.length} added, ${toUpdate.length} updated${skipped ? `, ${skipped} skipped` : ''}.`
        );
        return { added: toCreate.length, updated: toUpdate.length, skipped };
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'inventory');
      }
    },
    [commitLocalStore, currentMemberEmails, notify, signedInEmail, store.inventory, user]
  );

  // 2 & 5. Record Sale + Atomic Inventory Deduction (+ Optional Credit Tab)
  const recordSale = useCallback(
    async (input: RecordSaleInput): Promise<SaleRecord> => {
      const { updatedInventory, error } = applySaleToInventory(store.inventory, input.items);
      if (error) {
        notify('error', error);
        throw new Error(error);
      }

      const saleId = generateId('sale');
      const today = getTodayDateString();
      const receiptNumber = `ELA-${Date.now().toString().slice(-6)}`;

      const sale: SaleRecord = {
        id: saleId,
        storeId: STORE_ID,
        receiptNumber,
        items: input.items,
        subtotal: roundMoney(input.subtotal),
        discount: roundMoney(input.discount),
        total: roundMoney(input.total),
        totalCost: roundMoney(input.totalCost),
        paymentMethod: input.paymentMethod,
        status: 'completed',
        customerName: sanitizeText(input.customerName || 'Walk-in Client', 100),
        customerPhone: sanitizeText(input.customerPhone || '', 40),
        cashierName: sanitizeText(activeCashierName, 100),
        saleDate: today,
      };

      let createdDebt: DebtRecord | null = null;
      if (input.paymentMethod === 'Credit / Tab') {
        const deposit = roundMoney(
          Math.max(0, Math.min(input.initialCreditDeposit || 0, sale.total))
        );
        const balance = roundMoney(sale.total - deposit);
        const debtId = generateId('debt');
        createdDebt = {
          id: debtId,
          storeId: STORE_ID,
          customerName: sanitizeText(input.customerName || 'Credit Customer', 100),
          customerPhone: sanitizeText(input.customerPhone || '', 40),
          saleId,
          description: `Receipt ${receiptNumber}: ${input.items
            .map((i) => `${i.name} ×${i.quantity}`)
            .join(', ')}`.slice(0, 240),
          totalAmount: sale.total,
          paidAmount: deposit,
          balance,
          status: balance <= 0.009 ? 'settled' : 'open',
          dueDate: sanitizeText(input.dueDate || '', 40),
          issuedDate: today,
          payments:
            deposit > 0
              ? [
                  {
                    id: generateId('pay'),
                    amount: deposit,
                    method: 'Cash',
                    paidAt: today,
                    note: 'Initial POS deposit',
                    recordedBy: activeCashierName,
                  },
                ]
              : [],
        };
      }

      if (!user) {
        const now = Date.now();
        const syncOps = [
          { collection: 'sales' as const, docId: saleId, op: 'upsert' as const, updatedAtMs: now },
          ...sale.items.map((line) => ({
            collection: 'inventory' as const,
            docId: line.itemId,
            op: 'upsert' as const,
            updatedAtMs: now,
          })),
          ...(createdDebt
            ? [
                {
                  collection: 'debts' as const,
                  docId: createdDebt.id,
                  op: 'upsert' as const,
                  updatedAtMs: now,
                },
              ]
            : []),
        ];
        commitLocalStore(
          (prev) => ({
            ...prev,
            inventory: updatedInventory,
            sales: [sale, ...prev.sales],
            debts: createdDebt ? [createdDebt, ...prev.debts] : prev.debts,
          }),
          syncOps
        );
        notify('success', `Sale ${receiptNumber} completed — inventory updated.`);
        return sale;
      }

      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'sales', saleId), {
          ...sale,
          memberEmails: currentMemberEmails,
          createdByUid: user.uid,
          createdByEmail: signedInEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        for (const line of sale.items) {
          const updatedItem = updatedInventory.find((it) => it.id === line.itemId);
          if (updatedItem) {
            batch.update(doc(db, 'inventory', updatedItem.id), {
              quantity: updatedItem.quantity,
              updatedAt: serverTimestamp(),
            });
          }
        }

        if (createdDebt) {
          batch.set(doc(db, 'debts', createdDebt.id), {
            ...createdDebt,
            memberEmails: currentMemberEmails,
            createdByUid: user.uid,
            createdByEmail: signedInEmail,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        await batch.commit();
        notify('success', `Sale ${receiptNumber} synced to shared database.`);
        return sale;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `sales/${saleId}`);
      }
    },
    [activeCashierName, commitLocalStore, currentMemberEmails, notify, signedInEmail, store.inventory, user]
  );

  const voidSale = useCallback(
    async (saleId: string) => {
      const target = store.sales.find((s) => s.id === saleId);
      if (!target || target.status === 'voided') return;

      if (!user) {
        const now = Date.now();
        commitLocalStore(
          (prev) => ({
            ...prev,
            sales: prev.sales.map((s) => (s.id === saleId ? { ...s, status: 'voided' } : s)),
            inventory: prev.inventory.map((it) => {
              const returnedQty = target.items
                .filter((li) => li.itemId === it.id)
                .reduce((sum, li) => sum + li.quantity, 0);
              return returnedQty > 0 ? { ...it, quantity: it.quantity + returnedQty } : it;
            }),
          }),
          [
            { collection: 'sales', docId: saleId, op: 'upsert', updatedAtMs: now },
            ...target.items.map((line) => ({
              collection: 'inventory' as const,
              docId: line.itemId,
              op: 'upsert' as const,
              updatedAtMs: now,
            })),
          ]
        );
        notify('info', `Sale ${target.receiptNumber} voided and stock restored.`);
        return;
      }

      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'sales', saleId), {
          status: 'voided',
          updatedAt: serverTimestamp(),
        });
        for (const line of target.items) {
          const item = store.inventory.find((it) => it.id === line.itemId);
          if (item) {
            batch.update(doc(db, 'inventory', item.id), {
              quantity: item.quantity + line.quantity,
              updatedAt: serverTimestamp(),
            });
          }
        }
        await batch.commit();
        notify('info', `Sale ${target.receiptNumber} voided and stock restored.`);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `sales/${saleId}`);
      }
    },
    [commitLocalStore, notify, store.inventory, store.sales, user]
  );

  // 3 & 5. Record Purchase + Atomic Inventory Increment & Weighted Cost Update
  const recordPurchase = useCallback(
    async (input: RecordPurchaseInput): Promise<PurchaseRecord> => {
      const { updatedInventory, error } = applyPurchaseToInventory(store.inventory, input.items);
      if (error) {
        notify('error', error);
        throw new Error(error);
      }

      const purchaseId = generateId('po');
      const totalCost = roundMoney(input.items.reduce((sum, li) => sum + li.lineTotal, 0));

      const purchase: PurchaseRecord = {
        id: purchaseId,
        storeId: STORE_ID,
        invoiceNumber: sanitizeText(
          input.invoiceNumber || `PO-${Date.now().toString().slice(-5)}`,
          40
        ),
        supplierName: sanitizeText(input.supplierName, 100),
        items: input.items,
        totalCost,
        paymentStatus: input.paymentStatus,
        paymentMethod: input.paymentMethod,
        notes: sanitizeText(input.notes, 300),
        purchaseDate: sanitizeText(input.purchaseDate || getTodayDateString(), 40),
        recordedBy: sanitizeText(activeCashierName, 100),
      };

      if (!user) {
        const now = Date.now();
        commitLocalStore(
          (prev) => ({
            ...prev,
            inventory: updatedInventory,
            purchases: [purchase, ...prev.purchases],
          }),
          [
            { collection: 'purchases', docId: purchaseId, op: 'upsert', updatedAtMs: now },
            ...purchase.items.map((line) => ({
              collection: 'inventory' as const,
              docId: line.itemId,
              op: 'upsert' as const,
              updatedAtMs: now,
            })),
          ]
        );
        notify('success', `Purchase ${purchase.invoiceNumber} recorded — stock incremented.`);
        return purchase;
      }

      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'purchases', purchaseId), {
          ...purchase,
          memberEmails: currentMemberEmails,
          createdByUid: user.uid,
          createdByEmail: signedInEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        for (const line of purchase.items) {
          const updatedItem = updatedInventory.find((it) => it.id === line.itemId);
          if (updatedItem) {
            batch.update(doc(db, 'inventory', updatedItem.id), {
              quantity: updatedItem.quantity,
              costPrice: updatedItem.costPrice,
              updatedAt: serverTimestamp(),
            });
          }
        }

        await batch.commit();
        notify('success', `Purchase ${purchase.invoiceNumber} synced to shared database.`);
        return purchase;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `purchases/${purchaseId}`);
      }
    },
    [activeCashierName, commitLocalStore, currentMemberEmails, notify, signedInEmail, store.inventory, user]
  );

  const settleSupplierPurchase = useCallback(
    async (
      purchaseId: string,
      method: Exclude<PurchasePaymentMethod, 'Supplier Credit'>
    ) => {
      if (!user) {
        commitLocalStore(
          (prev) => ({
            ...prev,
            purchases: prev.purchases.map((p) =>
              p.id === purchaseId ? { ...p, paymentStatus: 'Paid', paymentMethod: method } : p
            ),
          }),
          [{ collection: 'purchases', docId: purchaseId, op: 'upsert', updatedAtMs: Date.now() }]
        );
        notify('success', 'Supplier invoice marked as Paid.');
        return;
      }

      try {
        await updateDoc(doc(db, 'purchases', purchaseId), {
          paymentStatus: 'Paid',
          paymentMethod: method,
          updatedAt: serverTimestamp(),
        });
        notify('success', 'Supplier invoice marked as Paid.');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `purchases/${purchaseId}`);
      }
    },
    [commitLocalStore, notify, user]
  );

  // 7. Debt / Credit Recording & Repayments
  const addDebtRecord = useCallback(
    async (input: NewDebtInput): Promise<DebtRecord> => {
      const id = generateId('debt');
      const today = getTodayDateString();
      const totalAmount = roundMoney(Math.max(0.01, Number(input.totalAmount) || 0));
      const paidAmount = roundMoney(
        Math.max(0, Math.min(Number(input.paidAmount) || 0, totalAmount))
      );
      const balance = roundMoney(totalAmount - paidAmount);

      const record: DebtRecord = {
        id,
        storeId: STORE_ID,
        customerName: sanitizeText(input.customerName, 100),
        customerPhone: sanitizeText(input.customerPhone, 40),
        saleId: '',
        description: sanitizeText(input.description, 240),
        totalAmount,
        paidAmount,
        balance,
        status: balance <= 0.009 ? 'settled' : 'open',
        dueDate: sanitizeText(input.dueDate, 40),
        issuedDate: today,
        payments:
          paidAmount > 0
            ? [
                {
                  id: generateId('pay'),
                  amount: paidAmount,
                  method: 'Cash',
                  paidAt: today,
                  note: 'Initial payment',
                  recordedBy: activeCashierName,
                },
              ]
            : [],
      };

      if (!user) {
        commitLocalStore(
          (prev) => ({ ...prev, debts: [record, ...prev.debts] }),
          [{ collection: 'debts', docId: id, op: 'upsert', updatedAtMs: Date.now() }]
        );
        notify('success', `Opened credit tab for ${record.customerName}.`);
        return record;
      }

      try {
        await setDoc(doc(db, 'debts', id), {
          ...record,
          memberEmails: currentMemberEmails,
          createdByUid: user.uid,
          createdByEmail: signedInEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        notify('success', `Synced credit tab for ${record.customerName}.`);
        return record;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `debts/${id}`);
      }
    },
    [activeCashierName, commitLocalStore, currentMemberEmails, notify, signedInEmail, user]
  );

  const recordDebtPayment = useCallback(
    async (
      debtId: string,
      amount: number,
      method: Exclude<PaymentMethod, 'Credit / Tab'>,
      note: string
    ) => {
      const target = store.debts.find((d) => d.id === debtId);
      if (!target) return;

      const { updatedDebt, error } = applyDebtRepayment(
        target,
        amount,
        method,
        note,
        activeCashierName,
        getTodayDateString()
      );
      if (error) {
        notify('error', error);
        throw new Error(error);
      }

      if (!user) {
        commitLocalStore(
          (prev) => ({
            ...prev,
            debts: prev.debts.map((d) => (d.id === debtId ? updatedDebt : d)),
          }),
          [{ collection: 'debts', docId: debtId, op: 'upsert', updatedAtMs: Date.now() }]
        );
        notify(
          'success',
          updatedDebt.status === 'settled'
            ? `${target.customerName}'s tab is now fully settled.`
            : `Recorded repayment for ${target.customerName}.`
        );
        return;
      }

      try {
        await updateDoc(doc(db, 'debts', debtId), {
          paidAmount: updatedDebt.paidAmount,
          balance: updatedDebt.balance,
          status: updatedDebt.status,
          payments: updatedDebt.payments,
          updatedAt: serverTimestamp(),
        });
        notify(
          'success',
          updatedDebt.status === 'settled'
            ? `${target.customerName}'s tab is now fully settled.`
            : `Recorded repayment for ${target.customerName}.`
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `debts/${debtId}`);
      }
    },
    [activeCashierName, commitLocalStore, notify, store.debts, user]
  );

  // 8. Users & Staff Management (Syncs Shared DB Access & RBAC Across All Store Collections)
  const createStaffMember = useCallback(
    async (input: NewStaffInput): Promise<StaffProfile> => {
      const id = generateId('staff');
      const normalizedEmail = normalizeEmail(input.email);
      const profile: StaffProfile = {
        id,
        storeId: STORE_ID,
        name: sanitizeText(input.name, 100),
        role: input.role,
        status: 'active',
        email: normalizedEmail,
        phone: sanitizeText(input.phone, 40),
        pinCode: sanitizeText(input.pinCode, 20),
        lastPasswordReset: '',
      };

      if (!user) {
        commitLocalStore((prev) => ({ ...prev, staff: [...prev.staff, profile] }));
        notify('success', `Staff account created for ${profile.name}.`);
        return profile;
      }

      const nextStaff = [...store.staff, profile];
      const nextMembership = buildStoreMembership(nextStaff, OWNER_ADMIN_EMAIL);

      try {
        await propagateMembershipCloud(nextStaff, [
          (batch) =>
            batch.set(doc(db, 'staff_members', id), {
              id,
              storeId: STORE_ID,
              name: profile.name,
              role: profile.role,
              status: profile.status,
              memberEmails: nextMembership.memberEmails,
              createdByUid: user.uid,
              createdByEmail: signedInEmail,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
          (batch) =>
            batch.set(doc(db, 'staff_private', id), {
              staffId: id,
              storeId: STORE_ID,
              email: profile.email,
              phone: profile.phone,
              pinCode: profile.pinCode,
              lastPasswordReset: '',
              adminEmails: nextMembership.adminEmails,
              createdByUid: user.uid,
              createdByEmail: signedInEmail,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
        ]);
        let provisionNote = '';
        if (profile.email && profile.pinCode) {
          const prov = await provisionStaffAuthAccount(
            profile.email,
            toFirebaseAuthPassword(profile.pinCode),
            profile.name
          );
          if (prov.status === 'created') {
            provisionNote = ' Terminal email/PIN login activated.';
          }
        }
        notify(
          'success',
          `${profile.name} (${profile.role}) granted shared database access via ${profile.email || 'staff profile'}.${provisionNote}`
        );
        return profile;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `staff_members/${id}`);
      }
    },
    [commitLocalStore, notify, propagateMembershipCloud, signedInEmail, store.staff, user]
  );

  const updateStaffMember = useCallback(
    async (
      staffId: string,
      updates: { name: string; phone: string; email: string; role: StaffRole }
    ) => {
      const name = sanitizeText(updates.name, 100);
      const phone = sanitizeText(updates.phone, 40);
      const email = normalizeEmail(updates.email);

      if (!user) {
        commitLocalStore((prev) => ({
          ...prev,
          staff: prev.staff.map((m) =>
            m.id === staffId ? { ...m, name, phone, email, role: updates.role } : m
          ),
        }));
        notify('success', `Updated profile for ${name}.`);
        return;
      }

      const nextStaff = store.staff.map((m) =>
        m.id === staffId ? { ...m, name, phone, email, role: updates.role } : m
      );

      try {
        await propagateMembershipCloud(nextStaff, [
          (batch) =>
            batch.update(doc(db, 'staff_members', staffId), {
              name,
              role: updates.role,
              updatedAt: serverTimestamp(),
            }),
          (batch) =>
            batch.update(doc(db, 'staff_private', staffId), {
              phone,
              email,
              updatedAt: serverTimestamp(),
            }),
        ]);
        notify('success', `Updated profile & store permissions for ${name}.`);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `staff_members/${staffId}`);
      }
    },
    [commitLocalStore, notify, propagateMembershipCloud, store.staff, user]
  );

  const resetStaffPassword = useCallback(
    async (staffId: string, newPinCode: string) => {
      const cleanPin = sanitizeText(newPinCode, 20);
      const resetStamp = getTodayDateString();

      if (!user) {
        commitLocalStore((prev) => ({
          ...prev,
          staff: prev.staff.map((m) =>
            m.id === staffId
              ? {
                  ...m,
                  pinCode: cleanPin,
                  status: 'password_reset_required',
                  lastPasswordReset: resetStamp,
                }
              : m
          ),
        }));
        notify('success', 'Password/PIN reset issued successfully.');
        return;
      }

      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'staff_members', staffId), {
          status: 'password_reset_required',
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'staff_private', staffId), {
          pinCode: cleanPin,
          lastPasswordReset: resetStamp,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        notify('success', 'Password/PIN reset synced across all terminals.');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `staff_private/${staffId}`);
      }
    },
    [commitLocalStore, notify, user]
  );

  const deleteStaffMember = useCallback(
    async (staffId: string) => {
      const target = store.staff.find((m) => m.id === staffId);
      if (target && normalizeEmail(target.email) === OWNER_ADMIN_EMAIL) {
        notify('error', 'The primary store owner account cannot be deleted.');
        return;
      }

      if (!user) {
        commitLocalStore((prev) => ({
          ...prev,
          staff: prev.staff.filter((m) => m.id !== staffId),
        }));
        notify('info', 'Staff user deleted.');
        return;
      }

      const nextStaff = store.staff.filter((m) => m.id !== staffId);

      try {
        await propagateMembershipCloud(
          nextStaff,
          [
            (batch) => batch.delete(doc(db, 'staff_private', staffId)),
            (batch) => batch.delete(doc(db, 'staff_members', staffId)),
          ],
          new Set([staffId])
        );
        notify('info', 'Staff user deleted and revoked from shared store database.');
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `staff_members/${staffId}`);
      }
    },
    [commitLocalStore, notify, propagateMembershipCloud, store.staff, user]
  );

  const removeAllOtherUsers = useCallback(async (): Promise<number> => {
    const primaryAdmin =
      store.staff.find((m) => normalizeEmail(m.email) === OWNER_ADMIN_EMAIL) ||
      store.staff.find((m) => m.role === 'Admin') ||
      store.staff[0] ||
      null;
    const toRemove = store.staff.filter((m) => m.id !== primaryAdmin?.id);

    if (toRemove.length === 0) {
      notify('info', 'No additional staff users to remove.');
      return 0;
    }

    if (!user) {
      commitLocalStore((prev) => ({
        ...prev,
        staff: primaryAdmin ? [primaryAdmin] : [],
      }));
      notify('success', `Removed ${toRemove.length} staff user(s) from all registers.`);
      return toRemove.length;
    }

    const nextStaff = primaryAdmin ? [primaryAdmin] : [];
    const skipIds = new Set(toRemove.map((m) => m.id));

    try {
      await propagateMembershipCloud(
        nextStaff,
        toRemove.flatMap((member) => [
          (batch: WriteBatch) => batch.delete(doc(db, 'staff_private', member.id)),
          (batch: WriteBatch) => batch.delete(doc(db, 'staff_members', member.id)),
        ]),
        skipIds
      );
      notify(
        'success',
        `Removed ${toRemove.length} user(s) and revoked their access to the shared database.`
      );
      return toRemove.length;
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'staff_members');
    }
  }, [commitLocalStore, notify, propagateMembershipCloud, store.staff, user]);

  // 9.2 Yearly Reset (Preserves Open Tabs & Current Inventory)
  const performYearlyReset = useCallback(async () => {
    const clearedSales = store.sales.length;
    const clearedPurchases = store.purchases.length;
    const settledDebts = store.debts.filter((d) => d.status === 'settled' || d.balance <= 0);
    const clearedSettledDebts = settledDebts.length;

    if (!user) {
      const now = Date.now();
      commitLocalStore(
        (prev) => applyYearlyReset(prev),
        [
          ...store.sales.map((s) => ({
            collection: 'sales' as const,
            docId: s.id,
            op: 'delete' as const,
            updatedAtMs: now,
          })),
          ...store.purchases.map((p) => ({
            collection: 'purchases' as const,
            docId: p.id,
            op: 'delete' as const,
            updatedAtMs: now,
          })),
          ...settledDebts.map((d) => ({
            collection: 'debts' as const,
            docId: d.id,
            op: 'delete' as const,
            updatedAtMs: now,
          })),
        ]
      );
      notify(
        'success',
        `Yearly Reset complete. Cleared ${clearedSales} sales, ${clearedPurchases} purchases & ${clearedSettledDebts} settled tabs. Current inventory & open tabs preserved.`
      );
      return { clearedSales, clearedPurchases, clearedSettledDebts };
    }

    try {
      const ops: Array<(batch: WriteBatch) => void> = [
        ...store.sales.map((s) => (batch: WriteBatch) => batch.delete(doc(db, 'sales', s.id))),
        ...store.purchases.map(
          (p) => (batch: WriteBatch) => batch.delete(doc(db, 'purchases', p.id))
        ),
        ...settledDebts.map((d) => (batch: WriteBatch) => batch.delete(doc(db, 'debts', d.id))),
      ];
      await commitChunked(ops);
      notify(
        'success',
        `Yearly Reset synced for all users. Cleared ${clearedSales} sales, ${clearedPurchases} purchases & ${clearedSettledDebts} settled tabs. Inventory & open tabs preserved.`
      );
      return { clearedSales, clearedPurchases, clearedSettledDebts };
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'yearly_reset');
    }
  }, [commitLocalStore, notify, store.debts, store.purchases, store.sales, user]);

  // 9.1 Reset Everything
  const performFullReset = useCallback(
    async (includeStaff: boolean) => {
      const primaryAdmin =
        store.staff.find((m) => normalizeEmail(m.email) === OWNER_ADMIN_EMAIL) ||
        store.staff.find((m) => m.role === 'Admin') ||
        store.staff[0] ||
        null;

      if (!user) {
        const now = Date.now();
        commitLocalStore(
          (prev) => applyFullReset(prev, includeStaff ? undefined : primaryAdmin?.id),
          [
            ...store.inventory.map((item) => ({
              collection: 'inventory' as const,
              docId: item.id,
              op: 'delete' as const,
              updatedAtMs: now,
            })),
            ...store.sales.map((s) => ({
              collection: 'sales' as const,
              docId: s.id,
              op: 'delete' as const,
              updatedAtMs: now,
            })),
            ...store.purchases.map((p) => ({
              collection: 'purchases' as const,
              docId: p.id,
              op: 'delete' as const,
              updatedAtMs: now,
            })),
            ...store.debts.map((d) => ({
              collection: 'debts' as const,
              docId: d.id,
              op: 'delete' as const,
              updatedAtMs: now,
            })),
          ]
        );
        notify('info', 'Full system reset completed. All shared POS ledgers cleared.');
        return;
      }

      try {
        const ops: Array<(batch: WriteBatch) => void> = [
          ...store.inventory.map(
            (item) => (batch: WriteBatch) => batch.delete(doc(db, 'inventory', item.id))
          ),
          ...store.sales.map((s) => (batch: WriteBatch) => batch.delete(doc(db, 'sales', s.id))),
          ...store.purchases.map(
            (p) => (batch: WriteBatch) => batch.delete(doc(db, 'purchases', p.id))
          ),
          ...store.debts.map((d) => (batch: WriteBatch) => batch.delete(doc(db, 'debts', d.id))),
        ];
        if (includeStaff) {
          for (const m of store.staff) {
            if (normalizeEmail(m.email) === OWNER_ADMIN_EMAIL) continue;
            ops.push((batch) => batch.delete(doc(db, 'staff_private', m.id)));
            ops.push((batch) => batch.delete(doc(db, 'staff_members', m.id)));
          }
          ops.push((batch) =>
            batch.update(doc(db, 'store_config', STORE_ID), {
              storeName: 'ELA Jewelry',
              adminEmails: [OWNER_ADMIN_EMAIL],
              managerEmails: [],
              cashierEmails: [],
              memberEmails: [OWNER_ADMIN_EMAIL],
              updatedAt: serverTimestamp(),
            })
          );
        }
        await commitChunked(ops);
        notify('info', 'Full system reset completed across all synced users & devices.');
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, 'full_reset');
      }
    },
    [
      commitLocalStore,
      notify,
      store.debts,
      store.inventory,
      store.purchases,
      store.sales,
      store.staff,
      user,
    ]
  );

  const value = useMemo<PosContextValue>(
    () => ({
      user,
      authReady,
      accessStatus,
      currentUserRole,
      can,
      storeConfig,
      authorizedMemberCount,
      syncMode,
      autoSyncStatus,
      pendingSyncCount,
      enteredApp,
      loadingData,
      lastSyncedAt,
      inventory: store.inventory,
      sales: store.sales,
      purchases: store.purchases,
      debts: store.debts,
      staff: store.staff,
      activeCashierName,
      toast,
      dismissToast,
      notify,
      signInToTerminal,
      completeFirstTimeStoreSetup,
      refreshCloudConnection,
      signInWithGoogle,
      signOutUser,
      recheckStoreAccess,
      enterDemoWorkspace,
      seedCloudCatalog,
      addInventoryItem,
      bulkImportInventoryItems,
      updateInventoryItem,
      adjustInventoryQuantity,
      deleteInventoryItem,
      recordSale,
      voidSale,
      recordPurchase,
      settleSupplierPurchase,
      addDebtRecord,
      recordDebtPayment,
      createStaffMember,
      updateStaffMember,
      resetStaffPassword,
      deleteStaffMember,
      removeAllOtherUsers,
      performYearlyReset,
      performFullReset,
    }),
    [
      user,
      authReady,
      accessStatus,
      currentUserRole,
      can,
      storeConfig,
      authorizedMemberCount,
      syncMode,
      autoSyncStatus,
      pendingSyncCount,
      enteredApp,
      loadingData,
      lastSyncedAt,
      store,
      activeCashierName,
      toast,
      dismissToast,
      notify,
      signInToTerminal,
      completeFirstTimeStoreSetup,
      refreshCloudConnection,
      signInWithGoogle,
      signOutUser,
      recheckStoreAccess,
      enterDemoWorkspace,
      seedCloudCatalog,
      addInventoryItem,
      bulkImportInventoryItems,
      updateInventoryItem,
      adjustInventoryQuantity,
      deleteInventoryItem,
      recordSale,
      voidSale,
      recordPurchase,
      settleSupplierPurchase,
      addDebtRecord,
      recordDebtPayment,
      createStaffMember,
      updateStaffMember,
      resetStaffPassword,
      deleteStaffMember,
      removeAllOtherUsers,
      performYearlyReset,
      performFullReset,
    ]
  );

  return <PosContext.Provider value={value}>{children}</PosContext.Provider>;
};

export function usePos(): PosContextValue {
  const ctx = useContext(PosContext);
  if (!ctx) throw new Error('usePos must be used within a PosProvider');
  return ctx;
}
