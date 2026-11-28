import type { IncomingMessage, ServerResponse } from 'node:http';
import { getHealthPayload } from '../src/lib/liveSignalServer.ts';

export default function handler(_req: IncomingMessage, res: ServerResponse): void {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.end(JSON.stringify(getHealthPayload()));
}
