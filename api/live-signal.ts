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
}

interface ApiResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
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

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    return;
  }

  const tf = parseTimeframeParam(readQueryParam(req, 'tf') ?? '30S');
  if (!tf) {
    sendJson(res, 400, { ok: false, error: 'Invalid timeframe. Expected 30S or 1M.' });
    return;
  }

  const engine = parseEngineParam(readQueryParam(req, 'engine'));
  const autoPilot = parseAutoPilotParam(readQueryParam(req, 'autoPilot'));

  const result = await getLiveSignalPayload({ tf, engine, autoPilot });
  sendJson(res, result.status, result.body);
}
