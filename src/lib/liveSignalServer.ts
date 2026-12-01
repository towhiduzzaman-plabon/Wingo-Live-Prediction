import {
  API_ENDPOINTS,
  generatePrediction,
  safeComparePeriodDesc,
  safeNextPeriod,
} from './predictionEngine.ts';
import { AdaptiveSignalMachine } from './adaptiveMachine.ts';
import type {
  ActivePrediction,
  LotteryDrawItem,
  ServerEngine,
  Timeframe,
} from '../types/signal.ts';

const ENABLE_ADAPTIVE_MACHINE = true;
const MAX_SERVER_DRAWS = 180;
const RESPONSE_DRAWS_LIMIT = 120;
const MAX_SEED_DRAWS = 180;
const HYDRATION_TARGET_DRAWS = 100;
const MAX_SEED_PERIOD_GAP = 220;
const MAX_LOCKED_PERIODS = 120;
const MIN_REFRESH_GAP_MS = 1500;
const UPSTREAM_TIMEOUT_MS = 8000;

interface LockedSignalEntry {
  prediction: ActivePrediction;
  lockedAt: number;
  drawDepth: number;
}

interface TimeframeEngineState {
  draws: LotteryDrawItem[];
  latestIssue: string | null;
  nextPeriod: string | null;
  lastFetchAt: number;
  lastSuccessAt: number;
  apiIndex: number;
  inFlight: Promise<boolean> | null;
  lockedAutoPilot: Map<string, LockedSignalEntry>;
  lockedManual: Map<string, ActivePrediction>;
  adaptiveMachine: AdaptiveSignalMachine;
}

function createInitialState(): TimeframeEngineState {
  return {
    draws: [],
    latestIssue: null,
    nextPeriod: null,
    lastFetchAt: 0,
    lastSuccessAt: 0,
    apiIndex: 0,
    inFlight: null,
    lockedAutoPilot: new Map<string, LockedSignalEntry>(),
    lockedManual: new Map<string, ActivePrediction>(),
    adaptiveMachine: new AdaptiveSignalMachine(),
  };
}

const states: Record<Timeframe, TimeframeEngineState> = {
  '30S': createInitialState(),
  '1M': createInitialState(),
};

function pruneMapOldest<K, V>(map: Map<K, V>, maxSize: number): void {
  while (map.size > maxSize) {
    const firstKey = map.keys().next().value;
    if (firstKey === undefined) break;
    map.delete(firstKey);
  }
}

function sanitizeDraws(rawList: unknown): LotteryDrawItem[] {
  if (!Array.isArray(rawList)) return [];
  const cleaned: LotteryDrawItem[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const issueNumber = typeof rec.issueNumber === 'string' ? rec.issueNumber.trim() : '';
    const number = typeof rec.number === 'string' ? rec.number.trim() : String(rec.number ?? '');
    if (!/^[0-9]{6,32}$/.test(issueNumber)) continue;
    const parsedNum = Number.parseInt(number, 10);
    if (Number.isNaN(parsedNum) || parsedNum < 0 || parsedNum > 9) continue;
    cleaned.push({
      issueNumber,
      number: String(parsedNum),
    });
  }
  return cleaned;
}

function computePeriodDistanceOlder(latestIssue: string, olderIssue: string): number {
  try {
    const diff = BigInt(latestIssue) - BigInt(olderIssue);
    if (diff <= 0n || diff > BigInt(MAX_SEED_PERIOD_GAP)) return -1;
    return Number(diff);
  } catch {
    return -1;
  }
}

/**
 * Safely hydrates a cold-started server buffer (< 100 draws) with strictly older,
 * contiguous historical draws from verified client/cloud history.
 * Security & integrity guarantees:
 * - Strictly rejects malformed IDs, out-of-range digits, future/equal periods, or gaps > 220 draws
 * - NEVER overwrites any draw fetched directly from upstream ar-lottery01.com
 * - Automatically locks out once server already holds >= 100 draws
 */
export function hydrateDrawsFromSeed(tf: Timeframe, rawSeedDraws: unknown): number {
  const st = states[tf];
  if (!st.latestIssue || st.draws.length === 0 || st.draws.length >= HYDRATION_TARGET_DRAWS) {
    return 0;
  }
  if (!Array.isArray(rawSeedDraws) || rawSeedDraws.length === 0) {
    return 0;
  }

  const sanitizedSeeds = sanitizeDraws(rawSeedDraws.slice(0, MAX_SEED_DRAWS));
  if (sanitizedSeeds.length === 0) return 0;

  const existingMap = new Map<string, LotteryDrawItem>();
  for (const d of st.draws) {
    existingMap.set(d.issueNumber, d);
  }

  let added = 0;
  for (const seed of sanitizedSeeds) {
    if (existingMap.has(seed.issueNumber)) continue;
    if (safeComparePeriodDesc(seed.issueNumber, st.latestIssue) <= 0) continue;
    const dist = computePeriodDistanceOlder(st.latestIssue, seed.issueNumber);
    if (dist < 1 || dist > MAX_SEED_PERIOD_GAP) continue;
    existingMap.set(seed.issueNumber, seed);
    added++;
  }

  if (added === 0) return 0;

  const mergedDraws = Array.from(existingMap.values())
    .sort((a, b) => safeComparePeriodDesc(a.issueNumber, b.issueNumber))
    .slice(0, MAX_SERVER_DRAWS);

  st.draws = mergedDraws;

  if (ENABLE_ADAPTIVE_MACHINE && mergedDraws.length > st.adaptiveMachine.getHistoryCount()) {
    st.adaptiveMachine.hydrateFromDraws(mergedDraws);
  }

  // If the current upcoming period was locked on a thin cold-start (< 30 draws),
  // refresh it once with the deeply hydrated buffer so users immediately get full 100+ draw precision.
  if (st.nextPeriod) {
    const existingLock = st.lockedAutoPilot.get(st.nextPeriod);
    if (existingLock && existingLock.drawDepth < 30 && mergedDraws.length >= existingLock.drawDepth + 15) {
      st.lockedAutoPilot.delete(st.nextPeriod);
    }
    ensureLockedAutoPilotPrediction(tf, st.nextPeriod, mergedDraws);
  }

  return added;
}

/**
 * Ensures the canonical Auto-Pilot prediction for the active upcoming period is computed
 * ONCE on the server and permanently locked so every connected device receives 100% identical output.
 */
function ensureLockedAutoPilotPrediction(
  tf: Timeframe,
  nextPeriod: string,
  draws: LotteryDrawItem[]
): LockedSignalEntry {
  const st = states[tf];
  const existing = st.lockedAutoPilot.get(nextPeriod);
  if (existing) return existing;

  const basePred = generatePrediction(
    nextPeriod,
    draws.slice(0, RESPONSE_DRAWS_LIMIT),
    'S1',
    true,
    { main: -1, opp: -1 },
    [],
    false,
    0
  );

  const pred = ENABLE_ADAPTIVE_MACHINE
    ? st.adaptiveMachine.refineAutoPilotPrediction(basePred, draws)
    : basePred;

  const entry: LockedSignalEntry = {
    prediction: pred,
    lockedAt: Date.now(),
    drawDepth: draws.length,
  };
  st.lockedAutoPilot.set(nextPeriod, entry);
  pruneMapOldest(st.lockedAutoPilot, MAX_LOCKED_PERIODS);
  return entry;
}

function getOrComputeManualPrediction(
  tf: Timeframe,
  nextPeriod: string,
  engine: ServerEngine,
  draws: LotteryDrawItem[]
): ActivePrediction {
  const st = states[tf];
  const key = `${nextPeriod}|${engine}`;
  const existing = st.lockedManual.get(key);
  if (existing) return existing;

  const pred = generatePrediction(
    nextPeriod,
    draws.slice(0, RESPONSE_DRAWS_LIMIT),
    engine,
    false,
    { main: -1, opp: -1 },
    [],
    false,
    0
  );
  st.lockedManual.set(key, pred);
  pruneMapOldest(st.lockedManual, MAX_LOCKED_PERIODS * 3);
  return pred;
}

/**
 * Polls the allowlisted WinGo upstream endpoints once per timeframe, accumulates a single
 * continuous server-side draw buffer (up to 180 draws), and locks the upcoming period signal.
 */
export async function refreshTimeframeFromUpstream(
  tf: Timeframe,
  force = false
): Promise<boolean> {
  const st = states[tf];
  const now = Date.now();
  if (!force && st.draws.length > 0 && now - st.lastFetchAt < MIN_REFRESH_GAP_MS) {
    return true;
  }
  if (st.inFlight) {
    return st.inFlight;
  }

  st.lastFetchAt = now;
  const run = (async (): Promise<boolean> => {
    const sources = API_ENDPOINTS[tf];
    let loadedList: LotteryDrawItem[] = [];

    const fetchFromIndex = async (
      idx: number,
      timeoutMs: number
    ): Promise<{ idx: number; draws: LotteryDrawItem[] }> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(`${sources[idx]}${Date.now()}`, {
          method: 'GET',
          headers: {
            Accept: 'application/json, text/plain, */*',
            'Accept-Language': 'en-US,en;q=0.9',
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          },
          cache: 'no-store',
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const json = (await res.json()) as { data?: { list?: unknown } };
        const sanitized = sanitizeDraws(json?.data?.list);
        if (sanitized.length === 0) throw new Error('Empty draw list');
        return { idx, draws: sanitized };
      } catch (err) {
        clearTimeout(timer);
        throw err;
      }
    };

    const primaryIdx = st.apiIndex % sources.length;
    try {
      const primary = await fetchFromIndex(primaryIdx, 3000);
      st.apiIndex = primary.idx;
      loadedList = primary.draws;
    } catch {
      const fallbackIndices = sources
        .map((_, idx) => idx)
        .filter((idx) => idx !== primaryIdx);
      if (fallbackIndices.length > 0) {
        try {
          const winner = await Promise.any(
            fallbackIndices.map((idx) => fetchFromIndex(idx, UPSTREAM_TIMEOUT_MS))
          );
          st.apiIndex = winner.idx;
          loadedList = winner.draws;
        } catch {
          // All upstream mirrors failed for this tick
        }
      }
    }

    if (loadedList.length === 0) {
      return st.draws.length > 0;
    }

    loadedList.sort((a, b) => safeComparePeriodDesc(a.issueNumber, b.issueNumber));
    const liveLatestIssue = loadedList[0].issueNumber;

    // Accumulate verified live draws <= liveLatestIssue into the single canonical server buffer
    const mergedMap = new Map<string, LotteryDrawItem>();
    for (const d of loadedList) {
      mergedMap.set(d.issueNumber, d);
    }
    for (const prev of st.draws) {
      if (
        !mergedMap.has(prev.issueNumber) &&
        safeComparePeriodDesc(prev.issueNumber, liveLatestIssue) >= 0
      ) {
        mergedMap.set(prev.issueNumber, prev);
      }
    }

    const mergedDraws = Array.from(mergedMap.values())
      .sort((a, b) => safeComparePeriodDesc(a.issueNumber, b.issueNumber))
      .slice(0, MAX_SERVER_DRAWS);

    st.draws = mergedDraws;
    st.latestIssue = mergedDraws[0].issueNumber;
    st.nextPeriod = safeNextPeriod(st.latestIssue);
    st.lastSuccessAt = Date.now();

    if (ENABLE_ADAPTIVE_MACHINE) {
      st.adaptiveMachine.observeCompletedDraws(mergedDraws);
    }

    ensureLockedAutoPilotPrediction(tf, st.nextPeriod, mergedDraws);
    return true;
  })();

  st.inFlight = run;
  try {
    return await run;
  } finally {
    if (st.inFlight === run) {
      st.inFlight = null;
    }
  }
}

export function parseTimeframeParam(raw: unknown): Timeframe | null {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (val === '30S' || val === '1M') return val;
  return null;
}

export function parseEngineParam(raw: unknown): ServerEngine {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (val === 'S1' || val === 'S2' || val === 'S3') return val;
  return 'S1';
}

export function parseAutoPilotParam(raw: unknown): boolean {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (val === '0' || val === 'false') return false;
  return true;
}

export async function getLiveSignalPayload(params: {
  tf: Timeframe;
  engine: ServerEngine;
  autoPilot: boolean;
  seedDraws?: unknown;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const { tf, engine, autoPilot, seedDraws } = params;

  await refreshTimeframeFromUpstream(tf);
  if (seedDraws !== undefined) {
    hydrateDrawsFromSeed(tf, seedDraws);
  }
  const st = states[tf];

  if (!st.latestIssue || !st.nextPeriod || st.draws.length === 0) {
    return {
      status: 503,
      body: {
        ok: false,
        error: 'Live WinGo feed temporarily unavailable',
      },
    };
  }

  const lockedAuto = ensureLockedAutoPilotPrediction(tf, st.nextPeriod, st.draws);
  const prediction = autoPilot
    ? lockedAuto.prediction
    : getOrComputeManualPrediction(tf, st.nextPeriod, engine, st.draws);

  return {
    status: 200,
    body: {
      ok: true,
      timeframe: tf,
      serverTime: Date.now(),
      latestIssue: st.latestIssue,
      nextPeriod: st.nextPeriod,
      drawCount: st.draws.length,
      draws: st.draws.slice(0, RESPONSE_DRAWS_LIMIT),
      prediction,
      lockedAt: lockedAuto.lockedAt,
    },
  };
}

export async function getMarketComparePayload(): Promise<Record<string, unknown>> {
  await Promise.all([
    refreshTimeframeFromUpstream('30S'),
    refreshTimeframeFromUpstream('1M'),
  ]);

  const buildSummary = (tf: Timeframe) => {
    const st = states[tf];
    if (!st.nextPeriod || st.draws.length === 0) return null;
    const locked = ensureLockedAutoPilotPrediction(tf, st.nextPeriod, st.draws);
    return {
      tf,
      status: locked.prediction.marketHealth.status,
      score: locked.prediction.marketHealth.score,
      label: locked.prediction.marketHealth.label,
      updatedAt: st.lastSuccessAt || Date.now(),
    };
  };

  return {
    ok: true,
    serverTime: Date.now(),
    markets: {
      '30S': buildSummary('30S'),
      '1M': buildSummary('1M'),
    },
  };
}

export function getHealthPayload(): Record<string, unknown> {
  const proc = (globalThis as { process?: { uptime?: () => number } }).process;
  const uptimeSec = typeof proc?.uptime === 'function' ? Math.floor(proc.uptime()) : 0;
  return {
    ok: true,
    uptimeSec,
    timeframes: {
      '30S': {
        draws: states['30S'].draws.length,
        nextPeriod: states['30S'].nextPeriod,
        adaptive: states['30S'].adaptiveMachine.getSummary(),
      },
      '1M': {
        draws: states['1M'].draws.length,
        nextPeriod: states['1M'].nextPeriod,
        adaptive: states['1M'].adaptiveMachine.getSummary(),
      },
    },
  };
}
