import { getMarketComparePayload } from '../src/lib/liveSignalServer.ts';

interface ApiRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
}

interface ApiResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

const DEFAULT_PRIMARY_SIGNAL_API_URL = 'https://wingo-prediction-pannel.ai.studio';
const PRIMARY_PROXY_TIMEOUT_MS = 3500;

function resolvePrimaryOrigin(req: ApiRequest): string | null {
  const hop = req.headers?.['x-signal-proxy-hop'] ?? req.headers?.['X-Signal-Proxy-Hop'];
  if (hop === '1' || (Array.isArray(hop) && hop.includes('1'))) return null;

  const configured = (process.env.PRIMARY_SIGNAL_API_URL ?? '').trim();
  if (configured.toLowerCase() === 'off' || configured.toLowerCase() === 'none') return null;
  const rawBase = configured || (process.env.VERCEL === '1' ? DEFAULT_PRIMARY_SIGNAL_API_URL : '');
  if (!rawBase) return null;

  try {
    const parsed = new URL(rawBase);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const reqHostHeader = req.headers?.host ?? req.headers?.Host;
    const reqHost = Array.isArray(reqHostHeader) ? reqHostHeader[0] : reqHostHeader;
    if (reqHost && reqHost.toLowerCase() === parsed.host.toLowerCase()) return null;
    return parsed.origin;
  } catch {
    return null;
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

  const primaryOrigin = resolvePrimaryOrigin(req);
  if (primaryOrigin) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PRIMARY_PROXY_TIMEOUT_MS);
    try {
      const upstream = await fetch(`${primaryOrigin}/api/market-compare?_=${Date.now()}`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'x-signal-proxy-hop': '1',
        },
        cache: 'no-store',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (upstream.ok) {
        const json = (await upstream.json()) as Record<string, unknown> | null;
        if (json && json.ok === true && json.markets) {
          sendJson(res, 200, json);
          return;
        }
      }
    } catch {
      clearTimeout(timer);
    }
  }

  const body = await getMarketComparePayload();
  sendJson(res, 200, body);
}
