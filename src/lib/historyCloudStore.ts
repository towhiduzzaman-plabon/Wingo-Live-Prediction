import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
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

/**
 * Ensures the parent UserWorkspace anchor document exists before writing subcollection records.
 */
export async function ensureUserWorkspace(uid: string): Promise<void> {
  if (!VALID_ID_REGEX.test(uid)) return;
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        ownerId: uid,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

/**
 * Persists newly completed PredictionRecords to Firestore as immutable append-only documents.
 * Skips any period already present in existingPeriods to avoid forbidden updates.
 */
export async function savePermanentHistoryRecords(
  uid: string,
  timeframe: Timeframe,
  records: PredictionRecord[],
  existingPeriods: Set<string>
): Promise<number> {
  if (!VALID_ID_REGEX.test(uid)) return 0;

  const subCol = getSubcollectionName(timeframe);
  const basePath = `users/${uid}/${subCol}`;

  const toWrite = records.filter(
    (r) =>
      r.status !== 'WAIT' &&
      r.drawNum !== null &&
      r.drawBS !== null &&
      VALID_PERIOD_REGEX.test(r.period) &&
      !existingPeriods.has(r.period)
  );

  if (toWrite.length === 0) return 0;

  // Ensure parent Master Gate document exists before subcollection create
  await ensureUserWorkspace(uid);

  let written = 0;
  const CHUNK_SIZE = 40;

  for (let i = 0; i < toWrite.length; i += CHUNK_SIZE) {
    const chunk = toWrite.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    const chunkPeriods: string[] = [];

    for (const r of chunk) {
      const recordId = makePermanentRecordId(timeframe, r.period);
      if (!recordId) continue;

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

      const docRef = doc(db, 'users', uid, subCol, recordId);
      batch.set(docRef, {
        ownerId: uid,
        timeframe,
        period: r.period.slice(0, 32),
        shortP: shortP.length >= 2 ? shortP : `#${r.period.slice(-5)}`,
        bs,
        isSkipped: Boolean(r.isSkipped),
        color,
        violet: Boolean(r.violet),
        mainNum: clampInt(r.mainNum, 0, 9),
        oppNum: clampInt(r.oppNum, 0, 9),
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
      });
      chunkPeriods.push(r.period);
    }

    if (chunkPeriods.length > 0) {
      try {
        await batch.commit();
        for (const p of chunkPeriods) {
          existingPeriods.add(p);
        }
        written += chunkPeriods.length;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, basePath);
      }
    }
  }

  return written;
}

/**
 * Subscribes in real time to the user's permanent immutable history for a given timeframe.
 * Uses single-field where('ownerId', '==', uid) + reverse-period doc IDs (zero composite index needed).
 */
export function subscribePermanentHistory(
  uid: string,
  timeframe: Timeframe,
  onRecords: (records: PredictionRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const subCol = getSubcollectionName(timeframe);
  const path = `users/${uid}/${subCol}`;
  const q = query(
    collection(db, 'users', uid, subCol),
    where('ownerId', '==', uid),
    limit(300)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: PredictionRecord[] = [];
      snapshot.forEach((docSnap) => {
        const d = docSnap.data();
        if (typeof d.period !== 'string') return;
        items.push({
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
        });
      });

      items.sort((a, b) => safeComparePeriodDesc(a.period, b.period));
      onRecords(items);
    },
    (error) => {
      if (onError) {
        onError(error);
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}
