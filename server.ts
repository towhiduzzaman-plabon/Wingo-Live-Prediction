import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  API_ENDPOINTS,
  generatePrediction,
  safeComparePeriodDesc,
  safeNextPeriod,
} from './src/lib/predictionEngine.ts';
import { AdaptiveSignalMachine } from './src/lib/adaptiveMachine.ts';
import type {
  ActivePrediction,
  LotteryDrawItem,
  ServerEngine,
  Timeframe,
} from './src/types/signal.ts';

const ENABLE_ADAPTIVE_MACHINE = true;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const MAX_SERVER_DRAWS = 180;
const RESPONSE_DRAWS_LIMIT = 100;
const MAX_LOCKED_PERIODS = 120;
const MIN_REFRESH_GAP_MS = 1500;
const UPSTREAM_TIMEOUT_MS = 5500;

interface LockedSignalEntry {
  prediction: ActivePrediction;
  lockedAt: number;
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
async function refreshTimeframeFromUpstream(tf: Timeframe, force = false): Promise<boolean> {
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

    for (let attempt = 0; attempt < sources.length; attempt++) {
      const idx = (st.apiIndex + attempt) % sources.length;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

      try {
        const res = await fetch(`${sources[idx]}${Date.now()}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) continue;

        const json = (await res.json()) as { data?: { list?: unknown } };
        const sanitized = sanitizeDraws(json?.data?.list);
        if (sanitized.length > 0) {
          st.apiIndex = idx;
          loadedList = sanitized;
          break;
        }
      } catch {
        clearTimeout(timer);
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

function parseTimeframeParam(raw: unknown): Timeframe | null {
  if (raw === '30S' || raw === '1M') return raw;
  return null;
}

function parseEngineParam(raw: unknown): ServerEngine {
  if (raw === 'S1' || raw === 'S2' || raw === 'S3') return raw;
  return 'S1';
}

function parseAutoPilotParam(raw: unknown): boolean {
  if (raw === '0' || raw === 'false') return false;
  return true;
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');

  // Kick off immediate warm-up & background server polling so the draw buffer builds continuously
  void refreshTimeframeFromUpstream('30S', true);
  void refreshTimeframeFromUpstream('1M', true);

  const poll30s = setInterval(() => {
    void refreshTimeframeFromUpstream('30S');
  }, 3000);
  poll30s.unref();

  const poll1m = setInterval(() => {
    void refreshTimeframeFromUpstream('1M');
  }, 5000);
  poll1m.unref();

  // Disable caching on all live API endpoints
  app.use('/api', (_req: Request, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Canonical Live Signal endpoint — Single Source of Truth for every device
  app.get('/api/live-signal', async (req: Request, res: Response) => {
    const tf = parseTimeframeParam(req.query.tf ?? '30S');
    if (!tf) {
      res.status(400).json({ ok: false, error: 'Invalid timeframe. Expected 30S or 1M.' });
      return;
    }

    const engine = parseEngineParam(req.query.engine);
    const autoPilot = parseAutoPilotParam(req.query.autoPilot);

    await refreshTimeframeFromUpstream(tf);
    const st = states[tf];

    if (!st.latestIssue || !st.nextPeriod || st.draws.length === 0) {
      res.status(503).json({
        ok: false,
        error: 'Live WinGo feed temporarily unavailable',
      });
      return;
    }

    const lockedAuto = ensureLockedAutoPilotPrediction(tf, st.nextPeriod, st.draws);
    const prediction = autoPilot
      ? lockedAuto.prediction
      : getOrComputeManualPrediction(tf, st.nextPeriod, engine, st.draws);

    res.json({
      ok: true,
      timeframe: tf,
      serverTime: Date.now(),
      latestIssue: st.latestIssue,
      nextPeriod: st.nextPeriod,
      drawCount: st.draws.length,
      draws: st.draws.slice(0, RESPONSE_DRAWS_LIMIT),
      prediction,
      lockedAt: lockedAuto.lockedAt,
    });
  });

  // Canonical 30S vs 1M Market Health Comparator endpoint
  app.get('/api/market-compare', async (_req: Request, res: Response) => {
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

    res.json({
      ok: true,
      serverTime: Date.now(),
      markets: {
        '30S': buildSummary('30S'),
        '1M': buildSummary('1M'),
      },
    });
  });

  // Lightweight health probe
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      uptimeSec: Math.floor(process.uptime()),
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
    });
  });

  // Unknown /api routes return clean JSON 404
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ ok: false, error: 'Not found' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');
  const distIndexPath = path.resolve(distDir, 'index.html');

  let mountedVite = false;
  if (!isProd) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
      mountedVite = true;
    } catch {
      mountedVite = false;
    }
  }

  if (!mountedVite) {
    if (fs.existsSync(distDir) && fs.existsSync(distIndexPath)) {
      app.use(express.static(distDir, { index: false }));
      app.get('*', (_req: Request, res: Response) => {
        if (!distIndexPath.startsWith(distDir + path.sep)) {
          res.status(403).end();
          return;
        }
        res.sendFile(distIndexPath);
      });
    } else {
      app.get('*', (_req: Request, res: Response) => {
        res.status(503).send('Application build not found. Run npm run build first.');
      });
    }
  }

  app.listen(PORT, HOST, () => {
    console.log(`Server running on http://${HOST}:${PORT}`);
  });
}

void startServer();
