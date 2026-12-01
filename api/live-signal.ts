import {
  getLiveSignalPayload,
  parseAutoPilotParam,
  parseEngineParam,
  parseTimeframeParam,
} from '../src/lib/liveSignalServer.ts';

interface ApiRequest {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

const MAX_BODY_CHARS = 65536;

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

  const result = await getLiveSignalPayload({
    tf,
    engine,
    autoPilot,
    seedDraws: body.seedDraws,
  });
  sendJson(res, result.status, result.body);
}

type ResponseOrApi = ApiResponse;
