import { getHealthPayload } from '../src/lib/liveSignalServer.ts';

interface ApiRequest {
  method?: string;
}

interface ApiResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

export default function handler(_req: ApiRequest, res: ApiResponse): void {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.end(JSON.stringify(getHealthPayload()));
}
