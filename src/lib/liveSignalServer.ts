import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  API_ENDPOINTS,
  generatePrediction,
  isBigNum,
  safeComparePeriodDesc,
  safeNextPeriod,
} from './predictionEngine.ts';
import { AdaptiveSignalMachine } from './adaptiveMachine.ts';
import { getPeriodStartUtcMs } from './bdTime.ts';
import type {
  ActivePrediction,
  ColorPrediction,
  LotteryDrawItem,
  MarketHealthStatus,
  ServerEngine,
  ServerHistoryEntry,
  SizeSide,
  Timeframe,
} from '../types/signal.ts';

const ENABLE_ADAPTIVE_MACHINE = true;
const MAX_SERVER_DRAWS = 1000;
const RESPONSE_DRAWS_LIMIT = 400;
const MAX_SERVER_HISTORY = 600;
const RESPONSE_HISTORY_LIMIT = 400;
const MAX_SEED_DRAWS = 180;
const HYDRATION_TARGET_DRAWS = 100;
const MAX_SEED_PERIOD_GAP = 220;
const MAX_LOCKED_PERIODS = 240;
const MIN_REFRESH_GAP_MS = 1500;
const UPSTREAM_TIMEOUT_MS = 8000;
const DISK_PERSIST_DEBOUNCE_MS = 2000;
const REMOTE_PERSIST_MIN_GAP_MS = 15000;
const REMOTE_FETCH_TIMEOUT_MS = 3500;
const LEDGER_FILE_NAME = 'tz_plabon_live_ledger_v1.json';
const UPSTASH_LEDGER_KEY = 'tz_plabon_live_ledger_v1';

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
  serverHistory: Map<string, ServerHistoryEntry>;
  adaptiveMachine: AdaptiveSignalMachine;
}

interface PersistedTimeframeSnapshot {
  draws: LotteryDrawItem[];
  history: ServerHistoryEntry[];
  lastSuccessAt: number;
}

interface PersistedLedgerSnapshot {
  version: 1;
  savedAt: number;
  timeframes: Record<Timeframe, PersistedTimeframeSnapshot>;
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
    serverHistory: new Map<string, ServerHistoryEntry>(),
    adaptiveMachine: new AdaptiveSignalMachine(),
  };
}

const states: Record<Timeframe, TimeframeEngineState> = {
  '30S': createInitialState(),
  '1M': createInitialState(),
};

let persistenceLoaded = false;
let persistenceLoadPromise: Promise<void> | null = null;
let diskSaveTimer: ReturnType<typeof setTimeout> | null = null;
let lastRemotePersistAt = 0;
let remotePersistInFlight = false;

function getEnvVar(name: string): string {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const val = proc?.env?.[name];
  return typeof val === 'string' ? val.trim() : '';
}

function getSafeLedgerFilePath(): string | null {
  try {
    const baseDir = path.resolve(os.tmpdir());
    const target = path.resolve(baseDir, LEDGER_FILE_NAME);
    if (!target.startsWith(baseDir + path.sep)) return null;
    return target;
  } catch {
    return null;
  }
}

function isSafeRemoteHttpsUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host === '169.254.169.254' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function getUpstashConfig(): { baseUrl: string; token: string } | null {
  const rawUrl = getEnvVar('UPSTASH_REDIS_REST_URL');
  const token = getEnvVar('UPSTASH_REDIS_REST_TOKEN');
  if (!rawUrl || !token) return null;
  const parsed = isSafeRemoteHttpsUrl(rawUrl);
  if (!parsed) return null;
  return {
    baseUrl: parsed.origin + parsed.pathname.replace(/\/+$/, ''),
    token,
  };
}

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

function sanitizeHistoryEntries(rawList: unknown): ServerHistoryEntry[] {
  if (!Array.isArray(rawList)) return [];
  const cleaned: ServerHistoryEntry[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const period = typeof r.period === 'string' ? r.period.trim() : '';
    if (!/^[0-9]{6,32}$/.test(period)) continue;
    const drawNum = typeof r.drawNum === 'number' ? Math.round(r.drawNum) : -1;
    const mainNum = typeof r.mainNum === 'number' ? Math.round(r.mainNum) : -1;
    const oppNum = typeof r.oppNum === 'number' ? Math.round(r.oppNum) : -1;
    if (
      drawNum < 0 ||
      drawNum > 9 ||
      mainNum < 0 ||
      mainNum > 9 ||
      oppNum < 0 ||
      oppNum > 9
    ) {
      continue;
    }
    const bs: SizeSide = r.bs === 'BIG' ? 'BIG' : 'SMALL';
    const drawBS: SizeSide = isBigNum(drawNum) ? 'BIG' : 'SMALL';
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
    const marketStatus: MarketHealthStatus =
      r.marketStatus === 'GOOD' || r.marketStatus === 'CAUTION' || r.marketStatus === 'BAD'
        ? r.marketStatus
        : 'GOOD';
    const thirdNum =
      typeof r.thirdNum === 'number' && r.thirdNum >= 0 && r.thirdNum <= 9
        ? Math.round(r.thirdNum)
        : undefined;
    const confidence =
      typeof r.confidence === 'number' && Number.isFinite(r.confidence)
        ? Math.max(0, Math.min(100, Math.round(r.confidence)))
        : 55;
    const timestamp =
      typeof r.timestamp === 'number' && Number.isFinite(r.timestamp) && r.timestamp > 0
        ? Math.floor(r.timestamp)
        : getPeriodStartUtcMs(period) ?? Date.now();

    cleaned.push({
      period,
      shortP: typeof r.shortP === 'string' && r.shortP.length >= 2 ? r.shortP.slice(0, 16) : `#${period.slice(-5)}`,
      bs,
      color,
      violet: Boolean(r.violet),
      mainNum,
      oppNum,
      ...(thirdNum !== undefined ? { thirdNum } : {}),
      engineUsed,
      marketStatus,
      confidence,
      drawNum,
      drawBS,
      timestamp,
    });
  }
  return cleaned;
}

function mergePersistedSnapshot(snapshot: unknown): void {
  if (!snapshot || typeof snapshot !== 'object') return;
  const data = snapshot as Partial<PersistedLedgerSnapshot>;
  if (!data.timeframes || typeof data.timeframes !== 'object') return;

  for (const tf of ['30S', '1M'] as Timeframe[]) {
    const tfSnap = data.timeframes[tf];
    if (!tfSnap || typeof tfSnap !== 'object') continue;
    const st = states[tf];

    const snapDraws = sanitizeDraws(tfSnap.draws);
    if (snapDraws.length > 0) {
      const mergedMap = new Map<string, LotteryDrawItem>();
      for (const d of st.draws) mergedMap.set(d.issueNumber, d);
      for (const d of snapDraws) {
        if (!mergedMap.has(d.issueNumber)) {
          mergedMap.set(d.issueNumber, d);
        }
      }
      const merged = Array.from(mergedMap.values())
        .sort((a, b) => safeComparePeriodDesc(a.issueNumber, b.issueNumber))
        .slice(0, MAX_SERVER_DRAWS);
      st.draws = merged;
      st.latestIssue = merged[0]?.issueNumber ?? st.latestIssue;
      st.nextPeriod = st.latestIssue ? safeNextPeriod(st.latestIssue) : st.nextPeriod;
      if (ENABLE_ADAPTIVE_MACHINE && merged.length > st.adaptiveMachine.getHistoryCount()) {
        st.adaptiveMachine.hydrateFromDraws(merged);
      }
    }

    const snapHistory = sanitizeHistoryEntries(tfSnap.history);
    if (snapHistory.length > 0) {
      const combined = new Map<string, ServerHistoryEntry>();
      for (const entry of snapHistory) {
        combined.set(entry.period, entry);
      }
      for (const [k, entry] of st.serverHistory.entries()) {
        combined.set(k, entry);
      }
      const sortedDesc = Array.from(combined.values())
        .sort((a, b) => safeComparePeriodDesc(a.period, b.period))
        .slice(0, MAX_SERVER_HISTORY);
      st.serverHistory.clear();
      // Store oldest -> newest in Map so pruneMapOldest removes oldest cleanly
      for (let i = sortedDesc.length - 1; i >= 0; i--) {
        st.serverHistory.set(sortedDesc[i].period, sortedDesc[i]);
      }
    }

    if (typeof tfSnap.lastSuccessAt === 'number' && tfSnap.lastSuccessAt > st.lastSuccessAt) {
      st.lastSuccessAt = tfSnap.lastSuccessAt;
    }
  }
}

function buildLedgerSnapshot(): PersistedLedgerSnapshot {
  const buildTf = (tf: Timeframe): PersistedTimeframeSnapshot => {
    const st = states[tf];
    const historyDesc = Array.from(st.serverHistory.values())
      .sort((a, b) => safeComparePeriodDesc(a.period, b.period))
      .slice(0, MAX_SERVER_HISTORY);
    return {
      draws: st.draws.slice(0, MAX_SERVER_DRAWS),
      history: historyDesc,
      lastSuccessAt: st.lastSuccessAt,
    };
  };

  return {
    version: 1,
    savedAt: Date.now(),
    timeframes: {
      '30S': buildTf('30S'),
      '1M': buildTf('1M'),
    },
  };
}

function writeSnapshotToDiskSync(snapshot: PersistedLedgerSnapshot): void {
  const targetPath = getSafeLedgerFilePath();
  if (!targetPath) return;
  try {
    const tmpPath = `${targetPath}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot), 'utf8');
    fs.renameSync(tmpPath, targetPath);
  } catch {
    // Non-fatal on read-only environments
  }
}

async function readSnapshotFromUpstash(): Promise<unknown | null> {
  const cfg = getUpstashConfig();
  if (!cfg) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REMOTE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${cfg.baseUrl}/get/${encodeURIComponent(UPSTASH_LEDGER_KEY)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const json = (await res.json()) as { result?: unknown };
    if (typeof json?.result === 'string' && json.result.length > 2) {
      return JSON.parse(json.result) as unknown;
    }
    return null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function writeSnapshotToUpstash(snapshot: PersistedLedgerSnapshot): Promise<boolean> {
  const cfg = getUpstashConfig();
  if (!cfg) return false;
  if (remotePersistInFlight) return false;
  remotePersistInFlight = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REMOTE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${cfg.baseUrl}/set/${encodeURIComponent(UPSTASH_LEDGER_KEY)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(snapshot),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      lastRemotePersistAt = Date.now();
      return true;
    }
    return false;
  } catch {
    clearTimeout(timer);
    return false;
  } finally {
    remotePersistInFlight = false;
  }
}

async function ensurePersistenceLoaded(): Promise<void> {
  if (persistenceLoaded) return;
  if (persistenceLoadPromise) {
    await persistenceLoadPromise;
    return;
  }

  persistenceLoadPromise = (async () => {
    // 1. Fast local atomic disk restore (Node / AI Studio / Warm Vercel /tmp)
    const targetPath = getSafeLedgerFilePath();
    if (targetPath) {
      try {
        if (fs.existsSync(targetPath)) {
          const raw = fs.readFileSync(targetPath, 'utf8');
          if (raw && raw.length > 2) {
            mergePersistedSnapshot(JSON.parse(raw));
          }
        }
      } catch {
        // Ignore corrupt/partial local cache
      }
    }

    // 2. Optional durable Upstash Redis REST restore (survives Vercel serverless cold-starts)
    const remoteSnap = await readSnapshotFromUpstash();
    if (remoteSnap) {
      mergePersistedSnapshot(remoteSnap);
    }

    persistenceLoaded = true;
  })();

  try {
    await persistenceLoadPromise;
  } finally {
    persistenceLoadPromise = null;
  }
}

function scheduleLedgerPersist(): void {
  if (diskSaveTimer === null) {
    diskSaveTimer = setTimeout(() => {
      diskSaveTimer = null;
      const snap = buildLedgerSnapshot();
      writeSnapshotToDiskSync(snap);
      if (Date.now() - lastRemotePersistAt >= REMOTE_PERSIST_MIN_GAP_MS) {
        void writeSnapshotToUpstash(snap);
      }
    }, DISK_PERSIST_DEBOUNCE_MS);
    const maybeUnref = diskSaveTimer as unknown as { unref?: () => void };
    if (maybeUnref && typeof maybeUnref.unref === 'function') {
      maybeUnref.unref();
    }
  }
}

async function flushLedgerPersistNow(): Promise<boolean> {
  if (diskSaveTimer !== null) {
    clearTimeout(diskSaveTimer);
    diskSaveTimer = null;
  }
  const snap = buildLedgerSnapshot();
  writeSnapshotToDiskSync(snap);
  return await writeSnapshotToUpstash(snap);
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
 * Evaluates newly completed draws on the server against the server's real-time locked
 * Auto-Pilot prediction (or deterministic prior-draw replay when a draw arrived between ticks)
 * so every round is recorded continuously 24/7 even when all browsers are minimized or closed.
 */
function recordServerHistoryFromDraws(tf: Timeframe, drawsDesc: LotteryDrawItem[]): number {
  const st = states[tf];
  if (drawsDesc.length < 2) return 0;

  // Evaluate only up to the newest 120 draws to keep serverless execution super fast
  const maxInspect = Math.min(drawsDesc.length, 120);
  let recorded = 0;

  for (let i = maxInspect - 1; i >= 0; i--) {
    const draw = drawsDesc[i];
    if (!draw?.issueNumber) continue;
    if (st.serverHistory.has(draw.issueNumber)) continue;

    const actualNum = Number.parseInt(draw.number, 10);
    if (Number.isNaN(actualNum) || actualNum < 0 || actualNum > 9) continue;

    let pred: ActivePrediction | null = st.lockedAutoPilot.get(draw.issueNumber)?.prediction ?? null;
    if (!pred) {
      const priorDraws = drawsDesc.slice(i + 1, i + 1 + HYDRATION_TARGET_DRAWS);
      if (priorDraws.length < 10) continue;
      pred = generatePrediction(
        draw.issueNumber,
        priorDraws,
        'S1',
        true,
        { main: -1, opp: -1 },
        [],
        false,
        0
      );
    }

    const entry: ServerHistoryEntry = {
      period: draw.issueNumber,
      shortP: pred.shortP || `#${draw.issueNumber.slice(-5)}`,
      bs: pred.bs,
      color: pred.color,
      violet: pred.violet,
      mainNum: pred.mainNum,
      oppNum: pred.oppNum,
      thirdNum: pred.thirdNum,
      engineUsed: pred.engineUsed,
      marketStatus: pred.marketHealth.status,
      confidence: pred.confidence,
      drawNum: actualNum,
      drawBS: isBigNum(actualNum) ? 'BIG' : 'SMALL',
      timestamp: getPeriodStartUtcMs(draw.issueNumber) ?? Date.now(),
    };

    st.serverHistory.set(draw.issueNumber, entry);
    recorded++;
  }

  if (recorded > 0) {
    pruneMapOldest(st.serverHistory, MAX_SERVER_HISTORY);
  }
  return recorded;
}

/**
 * Safely hydrates a cold-started server buffer (< 100 draws) with strictly older,
 * contiguous historical draws from verified client/cloud history.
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

  recordServerHistoryFromDraws(tf, mergedDraws);

  // If the current upcoming period was locked on a thin cold-start (< 100 draws),
  // refresh it once with the deeply hydrated buffer so Vercel matches AI Studio's canonical 100-draw signal.
  if (st.nextPeriod) {
    const existingLock = st.lockedAutoPilot.get(st.nextPeriod);
    if (
      existingLock &&
      existingLock.drawDepth < HYDRATION_TARGET_DRAWS &&
      mergedDraws.length > existingLock.drawDepth
    ) {
      st.lockedAutoPilot.delete(st.nextPeriod);
    }
    ensureLockedAutoPilotPrediction(tf, st.nextPeriod, mergedDraws);
  }

  scheduleLedgerPersist();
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

  const canonicalDraws = draws.slice(0, HYDRATION_TARGET_DRAWS);
  const basePred = generatePrediction(
    nextPeriod,
    canonicalDraws,
    'S1',
    true,
    { main: -1, opp: -1 },
    [],
    false,
    0
  );

  const pred = ENABLE_ADAPTIVE_MACHINE
    ? st.adaptiveMachine.refineAutoPilotPrediction(basePred, canonicalDraws)
    : basePred;

  const entry: LockedSignalEntry = {
    prediction: pred,
    lockedAt: Date.now(),
    drawDepth: canonicalDraws.length,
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
    draws.slice(0, HYDRATION_TARGET_DRAWS),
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
 * continuous server-side draw buffer (up to 1,000 draws), evaluates completed rounds into
 * the 24/7 server history ledger, and locks the upcoming period signal.
 */
export async function refreshTimeframeFromUpstream(
  tf: Timeframe,
  force = false
): Promise<boolean> {
  await ensurePersistenceLoaded();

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
    const prevLatestIssue = st.latestIssue;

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

    const drawCountChanged = mergedDraws.length !== st.draws.length;
    st.draws = mergedDraws;
    st.latestIssue = mergedDraws[0].issueNumber;
    st.nextPeriod = safeNextPeriod(st.latestIssue);
    st.lastSuccessAt = Date.now();

    if (ENABLE_ADAPTIVE_MACHINE) {
      st.adaptiveMachine.observeCompletedDraws(mergedDraws);
    }

    const newlyRecorded = recordServerHistoryFromDraws(tf, mergedDraws);
    ensureLockedAutoPilotPrediction(tf, st.nextPeriod, mergedDraws);

    if (prevLatestIssue !== st.latestIssue || drawCountChanged || newlyRecorded > 0) {
      scheduleLedgerPersist();
    }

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

export function verifyCronSecret(authHeader?: string | string[], querySecret?: string | string[]): boolean {
  const expected = getEnvVar('CRON_SECRET');
  if (!expected) return true;

  const rawAuth = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  const rawQuery = Array.isArray(querySecret) ? querySecret[0] : querySecret;
  const candidate =
    typeof rawAuth === 'string' && rawAuth.startsWith('Bearer ')
      ? rawAuth.slice(7).trim()
      : typeof rawQuery === 'string'
        ? rawQuery.trim()
        : '';

  if (!candidate) return false;
  try {
    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(expected).digest();
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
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

  const serverHistory = Array.from(st.serverHistory.values())
    .sort((a, b) => safeComparePeriodDesc(a.period, b.period))
    .slice(0, RESPONSE_HISTORY_LIMIT);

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
      serverHistory,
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

/**
 * 24/7 Keep-Alive & Server Catchup Sync endpoint payload.
 * Refreshes both 30S and 1M from upstream, locks active predictions, records completed
 * rounds into the server history ledger, and flushes to disk + optional Upstash Redis.
 */
export async function runCronSyncPayload(): Promise<Record<string, unknown>> {
  await ensurePersistenceLoaded();
  const [ok30s, ok1m] = await Promise.all([
    refreshTimeframeFromUpstream('30S', true),
    refreshTimeframeFromUpstream('1M', true),
  ]);
  const remoteSaved = await flushLedgerPersistNow();

  return {
    ok: ok30s || ok1m,
    serverTime: Date.now(),
    storage: getUpstashConfig() ? (remoteSaved ? 'upstash+tmp' : 'tmp') : 'tmp',
    timeframes: {
      '30S': {
        ok: ok30s,
        latestIssue: states['30S'].latestIssue,
        nextPeriod: states['30S'].nextPeriod,
        draws: states['30S'].draws.length,
        historyCount: states['30S'].serverHistory.size,
      },
      '1M': {
        ok: ok1m,
        latestIssue: states['1M'].latestIssue,
        nextPeriod: states['1M'].nextPeriod,
        draws: states['1M'].draws.length,
        historyCount: states['1M'].serverHistory.size,
      },
    },
  };
}

export function getHealthPayload(): Record<string, unknown> {
  const proc = (globalThis as { process?: { uptime?: () => number } }).process;
  const uptimeSec = typeof proc?.uptime === 'function' ? Math.floor(proc.uptime()) : 0;
  return {
    ok: true,
    uptimeSec,
    durableKvConfigured: Boolean(getUpstashConfig()),
    timeframes: {
      '30S': {
        draws: states['30S'].draws.length,
        historyCount: states['30S'].serverHistory.size,
        nextPeriod: states['30S'].nextPeriod,
        adaptive: states['30S'].adaptiveMachine.getSummary(),
      },
      '1M': {
        draws: states['1M'].draws.length,
        historyCount: states['1M'].serverHistory.size,
        nextPeriod: states['1M'].nextPeriod,
        adaptive: states['1M'].adaptiveMachine.getSummary(),
      },
    },
  };
}
