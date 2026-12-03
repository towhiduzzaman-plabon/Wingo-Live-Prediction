import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getHealthPayload,
  getLiveSignalPayload,
  getMarketComparePayload,
  parseAutoPilotParam,
  parseEngineParam,
  parseTimeframeParam,
  refreshTimeframeFromUpstream,
  runCronSyncPayload,
  verifyCronSecret,
} from './src/lib/liveSignalServer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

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

    const result = await getLiveSignalPayload({ tf, engine, autoPilot });
    res.status(result.status).json(result.body);
  });

  // Cold-start deep history hydration endpoint (strictly validated contiguous older draws only)
  app.post(
    '/api/live-signal',
    express.json({ limit: '64kb' }),
    async (req: Request, res: Response) => {
      const body =
        req.body && typeof req.body === 'object' && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : {};
      const tf = parseTimeframeParam(body.tf ?? req.query.tf ?? '30S');
      if (!tf) {
        res.status(400).json({ ok: false, error: 'Invalid timeframe. Expected 30S or 1M.' });
        return;
      }

      const engine = parseEngineParam(body.engine ?? req.query.engine);
      const autoPilot = parseAutoPilotParam(body.autoPilot ?? req.query.autoPilot);

      const result = await getLiveSignalPayload({
        tf,
        engine,
        autoPilot,
        seedDraws: body.seedDraws,
      });
      res.status(result.status).json(result.body);
    }
  );

  // Canonical 30S vs 1M Market Health Comparator endpoint
  app.get('/api/market-compare', async (_req: Request, res: Response) => {
    const body = await getMarketComparePayload();
    res.json(body);
  });

  // 24/7 Keep-Alive & Server Catchup Sync endpoint (for external pingers or manual sync)
  app.get('/api/cron-sync', async (req: Request, res: Response) => {
    const querySecret =
      typeof req.query.secret === 'string'
        ? req.query.secret
        : Array.isArray(req.query.secret) && typeof req.query.secret[0] === 'string'
          ? req.query.secret[0]
          : undefined;
    if (!verifyCronSecret(req.headers.authorization, querySecret)) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }
    try {
      const payload = await runCronSyncPayload();
      res.status(payload.ok ? 200 : 503).json(payload);
    } catch {
      res.status(500).json({ ok: false, error: 'Cron sync failed' });
    }
  });

  // Lightweight health probe
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json(getHealthPayload());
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
