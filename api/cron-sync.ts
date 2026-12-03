import {
  runCronSyncPayload,
  verifyCronSecret,
} from '../src/lib/liveSignalServer.ts';

interface ApiRequest {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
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
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    return;
  }

  const authHeader = req.headers?.authorization ?? req.headers?.Authorization;
  const querySecret = readQueryParam(req, 'secret');

  if (!verifyCronSecret(authHeader, querySecret)) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized' });
    return;
  }

  try {
    const payload = await runCronSyncPayload();
    sendJson(res, payload.ok ? 200 : 503, payload);
  } catch {
    sendJson(res, 500, { ok: false, error: 'Cron sync failed' });
  }
}
