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
  type DocumentSnapshot,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  ActivePrediction,
  ColorPrediction,
  MarketHealthStatus,
  PredictionRecord,
  RecordStatus,
  ServerEngine,
  SizeSide,
  Timeframe,
  VioletSniperInfo,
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

// ============================================================================
// SHARED GLOBAL LIVE SIGNAL SYNC (First-Writer-Wins Canonical Live Prediction)
// Guarantees every device connected to Cloud Sync displays the exact same
// live prediction (BIG/SMALL, Color, 3 Numbers, Violet, Confidence, Market Health)
// even across slow API proxies or staggered refresh timings.
// ============================================================================

export interface SharedLiveSignal {
  timeframe: Timeframe;
  period: string;
  shortP: string;
  bs: SizeSide;
  confidence: number;
  color: ColorPrediction;
  colorSide: 'GREEN' | 'RED';
  colorConfidence: number;
  colorPatternLabel: string;
  colorRecentAcc: number;
  violet: boolean;
  violetTier: VioletSniperInfo['tier'];
  violetScore: number;
  violetDigit: 0 | 5;
  violetSummary: string;
  mainNum: number;
  oppNum: number;
  thirdNum: number;
  engineUsed: ServerEngine;
  agreementCount: number;
  s1Side: SizeSide;
  s2Side: SizeSide;
  s3Side: SizeSide;
  isStrongSignal: boolean;
  marketStatus: MarketHealthStatus;
  marketScore: number;
  marketLabel: string;
  marketReason: string;
  jackpotFocusActive: boolean;
  jackpotFocusLabel: string;
  jackpotFocusReason: string;
  khataPairKey: string;
  khataExactSide: SizeSide;
  khataCircled: boolean;
  patternCat: string;
  timestamp: number;
}

function getLiveSignalSubcollectionName(
  timeframe: Timeframe
): 'live_signals_30s' | 'live_signals_1m' {
  return timeframe === '30S' ? 'live_signals_30s' : 'live_signals_1m';
}

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

/**
 * Truncates a string so its UTF-8 byte length never exceeds Firestore Rules `.size()` byte limits
 * (symbols like ★, ·, →, ×, ৳ take 2-3 UTF-8 bytes per JS character).
 */
function truncateUtf8(value: string, maxBytes: number): string {
  if (!value || maxBytes <= 0) return '';
  if (!utf8Encoder) {
    return value.slice(0, Math.floor(maxBytes / 3));
  }
  if (utf8Encoder.encode(value).length <= maxBytes) return value;
  let out = '';
  let usedBytes = 0;
  for (const ch of value) {
    const chBytes = utf8Encoder.encode(ch).length;
    if (usedBytes + chBytes > maxBytes) break;
    out += ch;
    usedBytes += chBytes;
  }
  return out;
}

function parseDocToSharedLiveSignal(
  docSnap: QueryDocumentSnapshot<DocumentData> | DocumentSnapshot<DocumentData>
): SharedLiveSignal | null {
  if (!docSnap.exists()) return null;
  const d = docSnap.data();
  if (!d || typeof d.period !== 'string' || !VALID_PERIOD_REGEX.test(d.period)) return null;

  const tf: Timeframe = d.timeframe === '1M' ? '1M' : '30S';
  const bs: SizeSide = d.bs === 'BIG' ? 'BIG' : 'SMALL';
  const color: ColorPrediction =
    d.color === 'GREEN' ||
    d.color === 'RED' ||
    d.color === 'VIOLET+GREEN' ||
    d.color === 'VIOLET+RED'
      ? d.color
      : 'GREEN';
  const colorSide: 'GREEN' | 'RED' = d.colorSide === 'RED' ? 'RED' : 'GREEN';
  const violetTier: VioletSniperInfo['tier'] =
    d.violetTier === 'LOCK' ||
    d.violetTier === 'SNIPER' ||
    d.violetTier === 'WATCH' ||
    d.violetTier === 'NONE'
      ? d.violetTier
      : 'NONE';
  const engineUsed: ServerEngine =
    d.engineUsed === 'S1' || d.engineUsed === 'S2' || d.engineUsed === 'S3'
      ? d.engineUsed
      : 'S1';
  const marketStatus: MarketHealthStatus =
    d.marketStatus === 'GOOD' || d.marketStatus === 'CAUTION' || d.marketStatus === 'BAD'
      ? d.marketStatus
      : 'CAUTION';

  return {
    timeframe: tf,
    period: d.period,
    shortP: typeof d.shortP === 'string' ? d.shortP : `#${d.period.slice(-5)}`,
    bs,
    confidence: typeof d.confidence === 'number' ? clampInt(d.confidence, 0, 100) : 55,
    color,
    colorSide,
    colorConfidence:
      typeof d.colorConfidence === 'number' ? clampInt(d.colorConfidence, 0, 100) : 55,
    colorPatternLabel:
      typeof d.colorPatternLabel === 'string' ? d.colorPatternLabel : 'Color AI',
    colorRecentAcc:
      typeof d.colorRecentAcc === 'number' ? clampInt(d.colorRecentAcc, 0, 100) : 50,
    violet: Boolean(d.violet),
    violetTier,
    violetScore: typeof d.violetScore === 'number' ? clampInt(d.violetScore, 0, 100) : 0,
    violetDigit: d.violetDigit === 5 ? 5 : 0,
    violetSummary: typeof d.violetSummary === 'string' ? d.violetSummary : '',
    mainNum: typeof d.mainNum === 'number' ? clampInt(d.mainNum, 0, 9) : 0,
    oppNum: typeof d.oppNum === 'number' ? clampInt(d.oppNum, 0, 9) : 1,
    thirdNum: typeof d.thirdNum === 'number' ? clampInt(d.thirdNum, 0, 9) : 2,
    engineUsed,
    agreementCount:
      typeof d.agreementCount === 'number' ? clampInt(d.agreementCount, 0, 3) : 2,
    s1Side: d.s1Side === 'BIG' ? 'BIG' : 'SMALL',
    s2Side: d.s2Side === 'BIG' ? 'BIG' : 'SMALL',
    s3Side: d.s3Side === 'BIG' ? 'BIG' : 'SMALL',
    isStrongSignal: Boolean(d.isStrongSignal),
    marketStatus,
    marketScore: typeof d.marketScore === 'number' ? clampInt(d.marketScore, 0, 100) : 50,
    marketLabel: typeof d.marketLabel === 'string' ? d.marketLabel : 'Market',
    marketReason: typeof d.marketReason === 'string' ? d.marketReason : '',
    jackpotFocusActive: Boolean(d.jackpotFocusActive),
    jackpotFocusLabel:
      typeof d.jackpotFocusLabel === 'string' ? d.jackpotFocusLabel : '',
    jackpotFocusReason:
      typeof d.jackpotFocusReason === 'string' ? d.jackpotFocusReason : '',
    khataPairKey: typeof d.khataPairKey === 'string' ? d.khataPairKey : '0/0',
    khataExactSide: d.khataExactSide === 'BIG' ? 'BIG' : 'SMALL',
    khataCircled: Boolean(d.khataCircled),
    patternCat: typeof d.patternCat === 'string' ? d.patternCat : 'Pattern',
    timestamp: typeof d.timestamp === 'number' ? d.timestamp : Date.now(),
  };
}

function buildSharedLiveSignalPayload(
  uid: string,
  timeframe: Timeframe,
  pred: ActivePrediction
): Record<string, unknown> {
  const shortP = truncateUtf8(pred.shortP || `#${pred.period.slice(-5)}`, 16);
  const color: ColorPrediction =
    pred.color === 'GREEN' ||
    pred.color === 'RED' ||
    pred.color === 'VIOLET+GREEN' ||
    pred.color === 'VIOLET+RED'
      ? pred.color
      : 'GREEN';
  const colorSide: 'GREEN' | 'RED' = pred.colorEngine.side === 'RED' ? 'RED' : 'GREEN';
  const violetTier: VioletSniperInfo['tier'] =
    pred.violetSniper.tier === 'LOCK' ||
    pred.violetSniper.tier === 'SNIPER' ||
    pred.violetSniper.tier === 'WATCH'
      ? pred.violetSniper.tier
      : 'NONE';
  const engineUsed: ServerEngine =
    pred.engineUsed === 'S1' || pred.engineUsed === 'S2' || pred.engineUsed === 'S3'
      ? pred.engineUsed
      : 'S1';
  const marketStatus: MarketHealthStatus =
    pred.marketHealth.status === 'GOOD' ||
    pred.marketHealth.status === 'CAUTION' ||
    pred.marketHealth.status === 'BAD'
      ? pred.marketHealth.status
      : 'CAUTION';

  return {
    workspaceId: GLOBAL_WORKSPACE_ID,
    visibility: SHARED_VISIBILITY,
    createdBy: uid,
    timeframe,
    period: pred.period.slice(0, 32),
    shortP: shortP.length >= 2 ? shortP : `#${pred.period.slice(-5)}`,
    bs: pred.bs === 'BIG' ? 'BIG' : 'SMALL',
    confidence: clampInt(pred.confidence, 0, 100),
    color,
    colorSide,
    colorConfidence: clampInt(pred.colorEngine.confidence, 0, 100),
    colorPatternLabel: truncateUtf8(pred.colorEngine.patternLabel || 'Color AI', 48),
    colorRecentAcc: clampInt(pred.colorEngine.recentAccuracy, 0, 100),
    violet: Boolean(pred.violetSniper.active),
    violetTier,
    violetScore: clampInt(pred.violetSniper.score, 0, 100),
    violetDigit: pred.violetSniper.targetDigit === 5 ? 5 : 0,
    violetSummary: truncateUtf8(pred.violetSniper.summary || '', 64),
    mainNum: clampInt(pred.mainNum, 0, 9),
    oppNum: clampInt(pred.oppNum, 0, 9),
    thirdNum: clampInt(pred.thirdNum, 0, 9),
    engineUsed,
    agreementCount: clampInt(pred.agreementCount, 0, 3),
    s1Side: pred.fusion.s1Side === 'BIG' ? 'BIG' : 'SMALL',
    s2Side: pred.fusion.s2Side === 'BIG' ? 'BIG' : 'SMALL',
    s3Side: pred.fusion.s3Side === 'BIG' ? 'BIG' : 'SMALL',
    isStrongSignal: Boolean(pred.isStrongSignal),
    marketStatus,
    marketScore: clampInt(pred.marketHealth.score, 0, 100),
    marketLabel: truncateUtf8(pred.marketHealth.label || 'Market', 32),
    marketReason: truncateUtf8(pred.marketHealth.reason || '', 80),
    jackpotFocusActive: Boolean(pred.jackpotFocus.active),
    jackpotFocusLabel: truncateUtf8(pred.jackpotFocus.label || '', 48),
    jackpotFocusReason: truncateUtf8(pred.jackpotFocus.reason || '', 120),
    khataPairKey: truncateUtf8(pred.notebook.pairKey || '0/0', 8),
    khataExactSide: pred.notebook.exactSide === 'BIG' ? 'BIG' : 'SMALL',
    khataCircled: Boolean(pred.notebook.isCircledAnchor),
    patternCat: truncateUtf8(pred.pattern.patCat || 'Pattern', 32),
    timestamp: Math.max(0, Math.floor(Date.now())),
    createdAt: serverTimestamp(),
  };
}

export interface PublishSharedLiveSignalResult {
  published: boolean;
  canonical: SharedLiveSignal | null;
}

/**
 * Publishes the canonical Auto-Pilot live prediction for a new period using first-writer-wins
 * immutable creation. If another device already locked this period, immediately returns that
 * winning SharedLiveSignal so the caller converges in 0ms without waiting for collection polling.
 */
export async function publishSharedLiveSignal(
  uid: string,
  timeframe: Timeframe,
  pred: ActivePrediction,
  publishedPeriods: Set<string>
): Promise<PublishSharedLiveSignalResult> {
  if (!VALID_ID_REGEX.test(uid) || !VALID_PERIOD_REGEX.test(pred.period)) {
    return { published: false, canonical: null };
  }
  if (publishedPeriods.has(pred.period)) {
    return { published: false, canonical: null };
  }

  const signalId = makePermanentRecordId(timeframe, pred.period);
  if (!signalId) return { published: false, canonical: null };

  const subCol = getLiveSignalSubcollectionName(timeframe);
  const path = `shared_workspaces/${GLOBAL_WORKSPACE_ID}/${subCol}/${signalId}`;
  const docRef = doc(db, 'shared_workspaces', GLOBAL_WORKSPACE_ID, subCol, signalId);

  try {
    await ensureSharedWorkspace(uid);
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      publishedPeriods.add(pred.period);
      return { published: false, canonical: parseDocToSharedLiveSignal(existingSnap) };
    }

    await setDoc(docRef, buildSharedLiveSignalPayload(uid, timeframe, pred));
    publishedPeriods.add(pred.period);
    return { published: true, canonical: null };
  } catch (error) {
    // Another device may have won the first-writer race milliseconds earlier — fetch and return it immediately
    try {
      const recheck = await getDoc(docRef);
      if (recheck.exists()) {
        publishedPeriods.add(pred.period);
        return { published: false, canonical: parseDocToSharedLiveSignal(recheck) };
      }
    } catch {
      // Fall through to structured error handler
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Direct real-time document listener for a specific active period's canonical live signal.
 * Zero query/index overhead: fires immediately when the period doc exists or is created by any device.
 */
export function subscribeSharedLiveSignalForPeriod(
  timeframe: Timeframe,
  period: string,
  onSignal: (signal: SharedLiveSignal | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const signalId = makePermanentRecordId(timeframe, period);
  if (!signalId) {
    onSignal(null);
    return () => {};
  }

  const subCol = getLiveSignalSubcollectionName(timeframe);
  const path = `shared_workspaces/${GLOBAL_WORKSPACE_ID}/${subCol}/${signalId}`;
  const docRef = doc(db, 'shared_workspaces', GLOBAL_WORKSPACE_ID, subCol, signalId);

  return onSnapshot(
    docRef,
    (snap) => {
      if (!snap.exists()) {
        onSignal(null);
        return;
      }
      onSignal(parseDocToSharedLiveSignal(snap));
    },
    (error) => {
      if (onError) {
        onError(error);
      }
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

/**
 * Real-time subscription to the newest canonical live signal for a timeframe.
 * Reads up to 5 top reverse-chronological docs and selects the strict max period in JS
 * so even staggered API devices receive newly published next-period signals instantaneously.
 */
export function subscribeSharedLiveSignal(
  timeframe: Timeframe,
  onSignal: (signal: SharedLiveSignal | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const subCol = getLiveSignalSubcollectionName(timeframe);
  const path = `shared_workspaces/${GLOBAL_WORKSPACE_ID}/${subCol}`;

  const q = query(
    collection(db, 'shared_workspaces', GLOBAL_WORKSPACE_ID, subCol),
    where('visibility', '==', SHARED_VISIBILITY),
    limit(5)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      if (snapshot.empty) {
        onSignal(null);
        return;
      }
      const parsedList: SharedLiveSignal[] = [];
      snapshot.forEach((docSnap) => {
        const parsed = parseDocToSharedLiveSignal(docSnap);
        if (parsed) parsedList.push(parsed);
      });
      if (parsedList.length === 0) {
        onSignal(null);
        return;
      }
      parsedList.sort((a, b) => safeComparePeriodDesc(a.period, b.period));
      onSignal(parsedList[0]);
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
 * Hydrates a full ActivePrediction locked to the canonical Firestore SharedLiveSignal,
 * guaranteeing 100% identical BIG/SMALL, Color, 3 Numbers, Violet, Confidence, Market Health,
 * and Jackpot Focus across every synced device.
 */
export function applySharedLiveSignalToPrediction(
  shared: SharedLiveSignal,
  basePred: ActivePrediction | null
): ActivePrediction {
  const resolvedColorLabel =
    shared.color === 'VIOLET+GREEN'
      ? 'Green + Violet'
      : shared.color === 'VIOLET+RED'
        ? 'Red + Violet'
        : shared.color === 'GREEN'
          ? 'Green'
          : 'Red';

  const alignedEngineScores: ActivePrediction['engineScores'] = basePred?.engineScores
    ? basePred.engineScores.map((s) => ({
        ...s,
        effectiveSide:
          s.engine === 'S1'
            ? shared.s1Side
            : s.engine === 'S2'
              ? shared.s2Side
              : shared.s3Side,
      }))
    : [
        {
          engine: 'S1',
          name: 'Plabon S1',
          hits: 0,
          total: 0,
          accuracy: 50,
          recentAccuracy: 50,
          alignedAccuracy: 50,
          inverted: false,
          effectiveSide: shared.s1Side,
          weight: 1,
        },
        {
          engine: 'S2',
          name: 'Dragon S2',
          hits: 0,
          total: 0,
          accuracy: 50,
          recentAccuracy: 50,
          alignedAccuracy: 50,
          inverted: false,
          effectiveSide: shared.s2Side,
          weight: 1,
        },
        {
          engine: 'S3',
          name: 'Sniper S3',
          hits: 0,
          total: 0,
          accuracy: 50,
          recentAccuracy: 50,
          alignedAccuracy: 50,
          inverted: false,
          effectiveSide: shared.s3Side,
          weight: 1,
        },
      ];

  const syncedVioletRadar: ActivePrediction['violetRadar'] =
    shared.violetTier === 'NONE'
      ? {
          active: false,
          level: 'NONE',
          targetDigit: null,
          label: '',
          lockedInSlot2: false,
          violetGap: basePred?.violetRadar.violetGap ?? 0,
        }
      : {
          active: true,
          level: shared.violetTier === 'WATCH' ? 'WATCH' : 'SURGE',
          targetDigit: shared.violetDigit,
          label:
            shared.violetTier === 'LOCK'
              ? 'Violet Lock'
              : shared.violetTier === 'SNIPER'
                ? 'Violet Sniper'
                : 'Violet Watch',
          lockedInSlot2:
            shared.oppNum === shared.violetDigit || shared.thirdNum === shared.violetDigit,
          violetGap: basePred?.violetRadar.violetGap ?? 0,
        };

  return {
    period: shared.period,
    shortP: shared.shortP,
    bs: shared.bs,
    shouldSkip: false,
    skipReason: null,
    isRecoveryShot: basePred?.isRecoveryShot ?? false,
    isStrongSignal: shared.isStrongSignal,
    violetRadar: syncedVioletRadar,
    violetSniper: {
      active: shared.violet,
      tier: shared.violetTier,
      score: shared.violetScore,
      targetDigit: shared.violetDigit,
      altDigit: shared.violetDigit === 0 ? 5 : 0,
      targetColor: shared.violetDigit === 0 ? 'VIOLET+RED' : 'VIOLET+GREEN',
      reasons: shared.violetSummary ? shared.violetSummary.split(' · ') : [],
      summary: shared.violetSummary,
      violetGap: basePred?.violetSniper.violetGap ?? 0,
    },
    marketHealth: {
      status: shared.marketStatus,
      score: shared.marketScore,
      label: shared.marketLabel,
      reason: shared.marketReason,
    },
    jackpotFocus: {
      active: shared.jackpotFocusActive,
      label: shared.jackpotFocusLabel,
      reason: shared.jackpotFocusReason,
      dominantColor: basePred?.jackpotFocus.dominantColor ?? null,
      dominancePct: basePred?.jackpotFocus.dominancePct ?? 50,
    },
    numberPlayAdvice: basePred?.numberPlayAdvice ?? {
      action: 'PLAY',
      label: '★ PLAY NUMBERS',
      reason: '',
    },
    colorEngine: {
      side: shared.colorSide,
      confidence: shared.colorConfidence,
      patternLabel: shared.colorPatternLabel,
      recentAccuracy: shared.colorRecentAcc,
      inverted: basePred?.colorEngine.inverted ?? false,
      streakLength: basePred?.colorEngine.streakLength ?? 1,
      comboLock: basePred?.colorEngine.comboLock ?? {
        active: false,
        label: '',
        targetDigits: [],
      },
    },
    color: shared.color,
    colorLabel: resolvedColorLabel,
    violet: shared.violet,
    mainNum: shared.mainNum,
    oppNum: shared.oppNum,
    thirdNum: shared.thirdNum,
    confidence: shared.confidence,
    agreementCount: shared.agreementCount,
    engineUsed: shared.engineUsed,
    notebook: {
      topNum: basePred?.notebook.topNum ?? 0,
      bottomNum: basePred?.notebook.bottomNum ?? 0,
      pairKey: shared.khataPairKey,
      exactLetter: shared.khataExactSide === 'BIG' ? 'B' : 'S',
      exactSide: shared.khataExactSide,
      isCircledAnchor: shared.khataCircled,
    },
    pattern: {
      patId: basePred?.pattern.patId ?? 1,
      patCat: shared.patternCat,
      matchLength: basePred?.pattern.matchLength ?? 3,
      predBS: basePred?.pattern.predBS ?? shared.bs,
      voteRatio: basePred?.pattern.voteRatio ?? 0.65,
    },
    engineScores: alignedEngineScores,
    fusion: {
      mode: 'FUSION',
      khataSide: shared.khataExactSide,
      s1Side: shared.s1Side,
      s2Side: shared.s2Side,
      s3Side: shared.s3Side,
      patternSide: basePred?.fusion.patternSide ?? shared.bs,
      bigScore: basePred?.fusion.bigScore ?? (shared.bs === 'BIG' ? 2 : 1),
      smallScore: basePred?.fusion.smallScore ?? (shared.bs === 'SMALL' ? 2 : 1),
      marginPct: basePred?.fusion.marginPct ?? 33,
      analyzedDraws: basePred?.fusion.analyzedDraws ?? 20,
      panelRoundsUsed: basePred?.fusion.panelRoundsUsed ?? 16,
    },
  };
}
