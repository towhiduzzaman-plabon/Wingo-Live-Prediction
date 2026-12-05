import {
  getLiveSignalPayload,
  parseAutoPilotParam,
  parseEngineParam,
  parseTimeframeParam,
} from '../src/lib/liveSignalServer.ts';

interface ApiRequest {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

const MAX_BODY_CHARS = 65536;
const DEFAULT_PRIMARY_SIGNAL_API_URL = 'https://wingo-prediction-pannel.ai.studio';
const PRIMARY_PROXY_TIMEOUT_MS = 4500;

function resolvePrimarySignalBase(req: ApiRequest): string | null {
  const hop = req.headers?.['x-signal-proxy-hop'] ?? req.headers?.['X-Signal-Proxy-Hop'];
  if (hop === '1' || (Array.isArray(hop) && hop.includes('1'))) {
    return null;
  }

  const configured = (process.env.PRIMARY_SIGNAL_API_URL ?? '').trim();
  if (configured.toLowerCase() === 'off' || configured.toLowerCase() === 'none') {
    return null;
  }
  const rawBase = configured || (process.env.VERCEL === '1' ? DEFAULT_PRIMARY_SIGNAL_API_URL : '');
  if (!rawBase) return null;

  try {
    const parsed = new URL(rawBase);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const reqHostHeader = req.headers?.host ?? req.headers?.Host;
    const reqHost = Array.isArray(reqHostHeader) ? reqHostHeader[0] : reqHostHeader;
    if (reqHost && reqHost.toLowerCase() === parsed.host.toLowerCase()) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

async function fetchFromPrimaryLiveSignal(
  primaryOrigin: string,
  tf: string,
  engine: string,
  autoPilot: boolean
): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PRIMARY_PROXY_TIMEOUT_MS);
  try {
    const params = new URLSearchParams({
      tf,
      engine,
      autoPilot: autoPilot ? '1' : '0',
      _: String(Date.now()),
    });
    const upstream = await fetch(`${primaryOrigin}/api/live-signal?${params.toString()}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'x-signal-proxy-hop': '1',
      },
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!upstream.ok) return null;
    const json = (await upstream.json()) as Record<string, unknown> | null;
    if (
      json &&
      json.ok === true &&
      Array.isArray(json.draws) &&
      json.draws.length > 0 &&
      json.prediction
    ) {
      return json;
    }
    return null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

function parseRequestBody(rawBody: unknown): Record<string, unknown> {
  if (!rawBody) return {};
  if (typeof rawBody === 'string') {
    if (rawBody.length > MAX_BODY_CHARS) return {};
    try {
      const parsed: unknown = JSON.parse(rawBody);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (typeof rawBody === 'object' && !Array.isArray(rawBody)) {
    return rawBody as Record<string, unknown>;
  }
  return {};
}

function readQueryParam(req: ApiRequest, key: string): string | string[] | undefined {
  if (req.query && key in req.query) {
    return req.query[key];
  }
  try {
    const parsed = new URL(req.url ?? '/', 'http://localhost');
    return parsed.searchParams.get(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function sendJson(res: ApiResponse, statusCode: number, body: Record<string, unknown>): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.end(JSON.stringify(body));
}

export default async function handler(req: ApiRequest, res: ResponseOrApi): Promise<void> {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    return;
  }

  const body = req.method === 'POST' ? parseRequestBody(req.body) : {};

  const tf = parseTimeframeParam(body.tf ?? readQueryParam(req, 'tf') ?? '30S');
  if (!tf) {
    sendJson(res, 400, { ok: false, error: 'Invalid timeframe. Expected 30S or 1M.' });
    return;
  }

  const engine = parseEngineParam(body.engine ?? readQueryParam(req, 'engine'));
  const autoPilot = parseAutoPilotParam(body.autoPilot ?? readQueryParam(req, 'autoPilot'));

  // On Vercel stateless serverless, forward to the always-on primary signal engine so every
  // device (Vercel & AI Studio, logged in or out, minimized or fresh) gets 100% identical
  // 24/7 live signals, draws, and continuous serverHistory. Falls back locally if unreachable.
  const primaryOrigin = resolvePrimarySignalBase(req);
  if (primaryOrigin) {
    const proxied = await fetchFromPrimaryLiveSignal(primaryOrigin, tf, engine, autoPilot);
    if (proxied) {
      sendJson(res, 200, proxied);
      return;
    }
  }

  const result = await getLiveSignalPayload({
    tf,
    engine,
    autoPilot,
    seedDraws: body.seedDraws,
  });
  sendJson(res, result.status, result.body);
}

type ResponseOrApi = ApiResponse;
