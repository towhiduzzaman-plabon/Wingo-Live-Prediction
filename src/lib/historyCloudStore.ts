import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  where,
  writeBatch,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  ColorPrediction,
  PredictionRecord,
  RecordStatus,
  ServerEngine,
  SizeSide,
  Timeframe,
} from '../types/signal';
import { safeComparePeriodDesc } from './predictionEngine';
import { db, handleFirestoreError, OperationType } from './firebase';

const MAX_PERIOD_COMPLEMENT = 99999999999999999999n;
const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_PERIOD_REGEX = /^[0-9]{6,32}$/;

const GLOBAL_WORKSPACE_ID = 'global';
const SHARED_VISIBILITY = 'shared';
const LEGACY_MIGRATION_STORAGE_PREFIX = 'tz_plabon_migrated_global_v1_';

export const LIVE_CLOUD_PAGE_SIZE = 300;
export const OLDER_CLOUD_PAGE_SIZE = 300;
const EXPORT_PAGE_SIZE = 500;
const MAX_EXPORT_RECORDS = 15000;

export type HistoryCursorDoc = QueryDocumentSnapshot<DocumentData>;

const activeLegacyMigrations = new Set<string>();

function getSubcollectionName(timeframe: Timeframe): 'history_30s' | 'history_1m' {
  return timeframe === '30S' ? 'history_30s' : 'history_1m';
}

/**
 * Generates a deterministic reverse-chronological document ID so newest periods
 * naturally sort first by ascending __name__ without requiring composite indexes.
 */
export function makePermanentRecordId(timeframe: Timeframe, period: string): string | null {
  if (!VALID_PERIOD_REGEX.test(period)) return null;
  try {
    const rev = MAX_PERIOD_COMPLEMENT - BigInt(period);
    if (rev < 0n) return null;
    const revStr = rev.toString().padStart(20, '0');
    const id = `${timeframe}_${revStr}`;
    return VALID_ID_REGEX.test(id) ? id : null;
  } catch {
    return null;
  }
}

function clampInt(val: number, min: number, max: number): number {
  const n = Math.round(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function clampNumber(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return 0;
  const rounded = Math.round(val * 100) / 100;
  return Math.max(min, Math.min(max, rounded));
}

function parseDocToRecord(docSnap: QueryDocumentSnapshot<DocumentData>): PredictionRecord | null {
  const d = docSnap.data();
  if (typeof d.period !== 'string') return null;

  return {
    period: d.period,
    shortP: typeof d.shortP === 'string' ? d.shortP : `#${d.period.slice(-5)}`,
    bs: d.bs === 'BIG' ? 'BIG' : 'SMALL',
    isSkipped: Boolean(d.isSkipped),
    color:
      d.color === 'GREEN' ||
      d.color === 'RED' ||
      d.color === 'VIOLET+GREEN' ||
      d.color === 'VIOLET+RED'
        ? d.color
        : 'GREEN',
    violet: Boolean(d.violet),
    mainNum: typeof d.mainNum === 'number' ? d.mainNum : 0,
    oppNum: typeof d.oppNum === 'number' ? d.oppNum : 0,
    thirdNum: typeof d.thirdNum === 'number' ? d.thirdNum : undefined,
    engineUsed:
      d.engineUsed === 'S1' || d.engineUsed === 'S2' || d.engineUsed === 'S3'
        ? d.engineUsed
        : 'S1',
    stepNum: typeof d.stepNum === 'number' ? d.stepNum : 1,
    betAmt: typeof d.betAmt === 'number' ? d.betAmt : 10,
    drawNum: typeof d.drawNum === 'number' ? d.drawNum : 0,
    drawBS: d.drawBS === 'BIG' ? 'BIG' : 'SMALL',
    isJackpot: Boolean(d.isJackpot),
    pnlDelta: typeof d.pnlDelta === 'number' ? d.pnlDelta : 0,
    status:
      d.status === 'WIN' ||
      d.status === 'WIN_JACK' ||
      d.status === 'LOSS' ||
      d.status === 'LOSS_JACK' ||
      d.status === 'SKIP'
        ? d.status
        : 'LOSS',
    timestamp: typeof d.timestamp === 'number' ? d.timestamp : Date.now(),
  };
}

function buildSharedFirestorePayload(
  uid: string,
  timeframe: Timeframe,
  r: PredictionRecord
): Record<string, unknown> {
  const shortP = (r.shortP || `#${r.period.slice(-5)}`).slice(0, 16);
  const bs: SizeSide = r.bs === 'BIG' ? 'BIG' : 'SMALL';
  const drawBS: SizeSide = r.drawBS === 'BIG' ? 'BIG' : 'SMALL';
  const color: ColorPrediction =
    r.color === 'GREEN' ||
    r.color === 'RED' ||
    r.color === 'VIOLET+GREEN' ||
    r.color === 'VIOLET+RED'
      ? r.color
      : 'GREEN';
  const engineUsed: ServerEngine =
    r.engineUsed === 'S1' || r.engineUsed === 'S2' || r.engineUsed === 'S3'
      ? r.engineUsed
      : 'S1';
  const status: Exclude<RecordStatus, 'WAIT'> =
    r.status === 'WIN' ||
    r.status === 'WIN_JACK' ||
    r.status === 'LOSS' ||
    r.status === 'LOSS_JACK' ||
    r.status === 'SKIP'
      ? r.status
      : 'LOSS';

  return {
    workspaceId: GLOBAL_WORKSPACE_ID,
    visibility: SHARED_VISIBILITY,
    createdBy: uid,
    timeframe,
    period: r.period.slice(0, 32),
    shortP: shortP.length >= 2 ? shortP : `#${r.period.slice(-5)}`,
    bs,
    isSkipped: Boolean(r.isSkipped),
    color,
    violet: Boolean(r.violet),
    mainNum: clampInt(r.mainNum, 0, 9),
    oppNum: clampInt(r.oppNum, 0, 9),
    ...(typeof r.thirdNum === 'number' ? { thirdNum: clampInt(r.thirdNum, 0, 9) } : {}),
    engineUsed,
    stepNum: clampInt(r.stepNum ?? 1, 1, 15),
    betAmt: clampNumber(r.betAmt, 0, 10000000),
    drawNum: clampInt(r.drawNum ?? 0, 0, 9),
    drawBS,
    isJackpot: Boolean(r.isJackpot),
    pnlDelta: clampNumber(r.pnlDelta, -10000000, 10000000),
    status,
    timestamp: Math.max(0, Math.floor(Number.isFinite(r.timestamp) ? r.timestamp : Date.now())),
    createdAt: serverTimestamp(),
  };
}

/**
 * Ensures the shared global Master Gate anchor document exists before writing shared history records.
 */
export async function ensureSharedWorkspace(uid: string): Promise<void> {
  if (!VALID_ID_REGEX.test(uid)) return;
  const wsPath = `shared_workspaces/${GLOBAL_WORKSPACE_ID}`;
  const wsRef = doc(db, 'shared_workspaces', GLOBAL_WORKSPACE_ID);

  try {
    const snap = await getDoc(wsRef);
    if (!snap.exists()) {
      await setDoc(wsRef, {
        workspaceId: GLOBAL_WORKSPACE_ID,
        visibility: SHARED_VISIBILITY,
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    // Re-check in case another verified user initialized the global anchor concurrently
    try {
      const retrySnap = await getDoc(wsRef);
      if (retrySnap.exists()) return;
    } catch {
      // Fall through to structured error reporting
    }
    handleFirestoreError(error, OperationType.WRITE, wsPath);
  }
}

/**
 * Persists newly completed PredictionRecords to the unified Shared Global Permanent History
 * as immutable append-only documents visible to every verified Google account.
 */
export async function savePermanentHistoryRecords(
  uid: string,
  timeframe: Timeframe,
  records: PredictionRecord[],
  existingPeriods: Set<string>
): Promise<number> {
  if (!VALID_ID_REGEX.test(uid)) return 0;

  const subCol = getSubcollectionName(timeframe);
  const basePath = `shared_workspaces/${GLOBAL_WORKSPACE_ID}/${subCol}`;

  // Deduplicate candidates by period
  const dedupedMap = new Map<string, PredictionRecord>();
  for (const r of records) {
    if (
      r.status !== 'WAIT' &&
      r.drawNum !== null &&
      r.drawBS !== null &&
      VALID_PERIOD_REGEX.test(r.period) &&
      !existingPeriods.has(r.period) &&
      !dedupedMap.has(r.period)
    ) {
      dedupedMap.set(r.period, r);
    }
  }

  const candidates = Array.from(dedupedMap.values());
  if (candidates.length === 0) return 0;

  // Ensure parent Shared Global Master Gate document exists before subcollection create
  await ensureSharedWorkspace(uid);

  let written = 0;
  const CHUNK_SIZE = 20;

  for (let i = 0; i < candidates.length; i += CHUNK_SIZE) {
    const chunk = candidates.slice(i, i + CHUNK_SIZE);

    // Pre-check existence in parallel so concurrent accounts never trigger a forbidden update
    const verifiedNew: { record: PredictionRecord; recordId: string }[] = [];
    await Promise.all(
      chunk.map(async (r) => {
        const recordId = makePermanentRecordId(timeframe, r.period);
        if (!recordId) return;
        const docRef = doc(db, 'shared_workspaces', GLOBAL_WORKSPACE_ID, subCol, recordId);
        try {
          const snap = await getDoc(docRef);
          if (snap.exists()) {
            existingPeriods.add(r.period);
          } else {
            verifiedNew.push({ record: r, recordId });
          }
        } catch {
          verifiedNew.push({ record: r, recordId });
        }
      })
    );

    if (verifiedNew.length === 0) continue;

    if (verifiedNew.length === 1) {
      const { record, recordId } = verifiedNew[0];
      const docRef = doc(db, 'shared_workspaces', GLOBAL_WORKSPACE_ID, subCol, recordId);
      try {
        await setDoc(docRef, buildSharedFirestorePayload(uid, timeframe, record));
        existingPeriods.add(record.period);
        written += 1;
      } catch (error) {
        try {
          const checkSnap = await getDoc(docRef);
          if (checkSnap.exists()) {
            existingPeriods.add(record.period);
            continue;
          }
        } catch {
          // Fall through to structured error reporting
        }
        handleFirestoreError(error, OperationType.CREATE, `${basePath}/${recordId}`);
      }
      continue;
    }

    const batch = writeBatch(db);
    for (const { record, recordId } of verifiedNew) {
      const docRef = doc(db, 'shared_workspaces', GLOBAL_WORKSPACE_ID, subCol, recordId);
      batch.set(docRef, buildSharedFirestorePayload(uid, timeframe, record));
    }

    try {
      await batch.commit();
      for (const { record } of verifiedNew) {
        existingPeriods.add(record.period);
      }
      written += verifiedNew.length;
    } catch {
      // Safe per-record fallback ensures 1 concurrent cross-account collision never drops other new rounds
      for (const { record, recordId } of verifiedNew) {
        const docRef = doc(db, 'shared_workspaces', GLOBAL_WORKSPACE_ID, subCol, recordId);
        try {
          const snap = await getDoc(docRef);
          if (snap.exists()) {
            existingPeriods.add(record.period);
            continue;
          }
          await setDoc(docRef, buildSharedFirestorePayload(uid, timeframe, record));
          existingPeriods.add(record.period);
          written += 1;
        } catch (innerErr) {
          try {
            const recheck = await getDoc(docRef);
            if (recheck.exists()) {
              existingPeriods.add(record.period);
              continue;
            }
          } catch {
            // Fall through
          }
          handleFirestoreError(innerErr, OperationType.CREATE, `${basePath}/${recordId}`);
        }
      }
    }
  }

  return written;
}

/**
 * One-time zero-loss background migration: copies any existing legacy per-user records
 * from users/{uid}/history_* into shared_workspaces/global/history_* so zero prior history is lost.
 */
async function migrateLegacyUserHistoryToShared(
  uid: string,
  timeframe: Timeframe
): Promise<number> {
  if (!VALID_ID_REGEX.test(uid)) return 0;

  const migrationKey = `${uid}_${timeframe}`;
  const storageKey = `${LEGACY_MIGRATION_STORAGE_PREFIX}${migrationKey}`;

  if (activeLegacyMigrations.has(migrationKey)) return 0;
  try {
    if (localStorage.getItem(storageKey) === '1') return 0;
  } catch {
    // Proceed without localStorage gate if unavailable
  }

  activeLegacyMigrations.add(migrationKey);
  const subCol = getSubcollectionName(timeframe);

  try {
    const legacyRecords: PredictionRecord[] = [];
    let cursor: HistoryCursorDoc | null = null;

    while (legacyRecords.length < MAX_EXPORT_RECORDS) {
      const q: Query<DocumentData> = cursor
        ? query(
            collection(db, 'users', uid, subCol),
            where('ownerId', '==', uid),
            startAfter(cursor),
            limit(EXPORT_PAGE_SIZE)
          )
        : query(
            collection(db, 'users', uid, subCol),
            where('ownerId', '==', uid),
            limit(EXPORT_PAGE_SIZE)
          );

      const snapshot: QuerySnapshot<DocumentData> = await getDocs(q);
      if (snapshot.empty) break;

      snapshot.forEach((docSnap) => {
        const parsed = parseDocToRecord(docSnap);
        if (parsed) legacyRecords.push(parsed);
      });

      if (snapshot.docs.length < EXPORT_PAGE_SIZE) break;
      cursor = snapshot.docs[snapshot.docs.length - 1];
    }

    let migrated = 0;
    if (legacyRecords.length > 0) {
      const seenPeriods = new Set<string>();
      migrated = await savePermanentHistoryRecords(uid, timeframe, legacyRecords, seenPeriods);
    }

    try {
      localStorage.setItem(storageKey, '1');
    } catch {
      // Ignore storage quota errors
    }

    return migrated;
  } catch {
    // Non-fatal: legacy collection may not exist for new accounts; retry on next session if transient
    return 0;
  } finally {
    activeLegacyMigrations.delete(migrationKey);
  }
}

/**
 * Subscribes in real time to the newest page of unified Shared Global permanent history.
 * Uses single-field where('visibility', '==', 'shared') + reverse-period doc IDs (zero composite index needed).
 */
export function subscribePermanentHistory(
  uid: string,
  timeframe: Timeframe,
  onRecords: (
    records: PredictionRecord[],
    lastDoc: HistoryCursorDoc | null,
    hasMore: boolean
  ) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const subCol = getSubcollectionName(timeframe);
  const path = `shared_workspaces/${GLOBAL_WORKSPACE_ID}/${subCol}`;

  // Silently migrate any pre-existing per-user cloud history into the shared global workspace once
  void migrateLegacyUserHistoryToShared(uid, timeframe);

  const q = query(
    collection(db, 'shared_workspaces', GLOBAL_WORKSPACE_ID, subCol),
    where('visibility', '==', SHARED_VISIBILITY),
    limit(LIVE_CLOUD_PAGE_SIZE)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: PredictionRecord[] = [];
      snapshot.forEach((docSnap) => {
        const parsed = parseDocToRecord(docSnap);
        if (parsed) items.push(parsed);
      });

      items.sort((a, b) => safeComparePeriodDesc(a.period, b.period));
      const lastDoc = snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null;
      const hasMore = snapshot.docs.length >= LIVE_CLOUD_PAGE_SIZE;
      onRecords(items, lastDoc, hasMore);
    },
    (error) => {
      if (onError) {
        onError(error);
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

/**
 * Loads the next page of older unified Shared Global permanent history via Firestore cursor pagination.
 */
export async function loadOlderPermanentHistory(
  uid: string,
  timeframe: Timeframe,
  cursorDoc: HistoryCursorDoc,
  pageSize: number = OLDER_CLOUD_PAGE_SIZE
): Promise<{
  records: PredictionRecord[];
  lastDoc: HistoryCursorDoc | null;
  hasMore: boolean;
}> {
  if (!VALID_ID_REGEX.test(uid)) {
    return { records: [], lastDoc: null, hasMore: false };
  }

  const subCol = getSubcollectionName(timeframe);
  const path = `shared_workspaces/${GLOBAL_WORKSPACE_ID}/${subCol}`;
  const q = query(
    collection(db, 'shared_workspaces', GLOBAL_WORKSPACE_ID, subCol),
    where('visibility', '==', SHARED_VISIBILITY),
    startAfter(cursorDoc),
    limit(pageSize)
  );

  try {
    const snapshot = await getDocs(q);
    const items: PredictionRecord[] = [];
    snapshot.forEach((docSnap) => {
      const parsed = parseDocToRecord(docSnap);
      if (parsed) items.push(parsed);
    });
    items.sort((a, b) => safeComparePeriodDesc(a.period, b.period));
    const lastDoc = snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null;
    const hasMore = snapshot.docs.length >= pageSize;
    return { records: items, lastDoc, hasMore };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Fetches exact server-side count of all permanent rounds stored in the Shared Global History.
 */
export async function fetchPermanentHistoryCount(
  uid: string,
  timeframe: Timeframe
): Promise<number | null> {
  if (!VALID_ID_REGEX.test(uid)) return null;
  const subCol = getSubcollectionName(timeframe);
  const q = query(
    collection(db, 'shared_workspaces', GLOBAL_WORKSPACE_ID, subCol),
    where('visibility', '==', SHARED_VISIBILITY)
  );
  try {
    const agg = await getCountFromServer(q);
    return agg.data().count;
  } catch {
    return null;
  }
}

/**
 * Walks all Shared Global permanent cloud pages via cursor pagination for complete unified CSV export.
 */
export async function fetchAllPermanentHistoryForExport(
  uid: string,
  timeframe: Timeframe
): Promise<PredictionRecord[]> {
  if (!VALID_ID_REGEX.test(uid)) return [];
  const subCol = getSubcollectionName(timeframe);
  const path = `shared_workspaces/${GLOBAL_WORKSPACE_ID}/${subCol}`;

  const allRecords: PredictionRecord[] = [];
  let cursor: HistoryCursorDoc | null = null;

  try {
    while (allRecords.length < MAX_EXPORT_RECORDS) {
      const q: Query<DocumentData> = cursor
        ? query(
            collection(db, 'shared_workspaces', GLOBAL_WORKSPACE_ID, subCol),
            where('visibility', '==', SHARED_VISIBILITY),
            startAfter(cursor),
            limit(EXPORT_PAGE_SIZE)
          )
        : query(
            collection(db, 'shared_workspaces', GLOBAL_WORKSPACE_ID, subCol),
            where('visibility', '==', SHARED_VISIBILITY),
            limit(EXPORT_PAGE_SIZE)
          );

      const snapshot: QuerySnapshot<DocumentData> = await getDocs(q);
      if (snapshot.empty) break;

      snapshot.forEach((docSnap) => {
        const parsed = parseDocToRecord(docSnap);
        if (parsed) allRecords.push(parsed);
      });

      if (snapshot.docs.length < EXPORT_PAGE_SIZE) break;
      cursor = snapshot.docs[snapshot.docs.length - 1];
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }

  allRecords.sort((a, b) => safeComparePeriodDesc(a.period, b.period));
  return allRecords;
}

/**
 * Computes exact all-time Win, Jackpot, and Lose counts across the entire Shared Global Cloud history.
 */
export async function fetchPermanentHistoryTotals(
  uid: string,
  timeframe: Timeframe
): Promise<{ win: number; jack: number; loss: number } | null> {
  if (!VALID_ID_REGEX.test(uid)) return null;
  try {
    const allRecords = await fetchAllPermanentHistoryForExport(uid, timeframe);
    let win = 0;
    let jack = 0;
    let loss = 0;
    for (const r of allRecords) {
      if (r.status === 'WIN') {
        win += 1;
      } else if (r.status === 'WIN_JACK') {
        win += 1;
        jack += 1;
      } else if (r.status === 'LOSS') {
        loss += 1;
      } else if (r.status === 'LOSS_JACK') {
        loss += 1;
        jack += 1;
      }
    }
    return { win, jack, loss };
  } catch {
    return null;
  }
}
