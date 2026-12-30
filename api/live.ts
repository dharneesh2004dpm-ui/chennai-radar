import type { IncomingMessage, ServerResponse } from 'node:http';
import { getFilteredLiveFeed, parseLiveQuery } from './_lib/liveFeed';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
    return;
  }

  const parsedUrl = new URL(req.url ?? '/api/live', 'http://localhost');
  const parsed = parseLiveQuery(parsedUrl.searchParams);
  if (!parsed.ok) {
    res.statusCode = 400;
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ ok: false, error: parsed.error }));
    return;
  }

  try {
    const payload = await getFilteredLiveFeed(parsed.query);
    res.statusCode = payload.ok ? 200 : 503;
    res.setHeader(
      'Cache-Control',
      payload.source === 'live_proxy'
        ? 'public, s-maxage=20, stale-while-revalidate=10'
        : 'public, s-maxage=5, stale-while-revalidate=5',
    );
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(JSON.stringify(payload));
  } catch {
    res.statusCode = 502;
    res.setHeader('Cache-Control', 'no-store');
    res.end(
      JSON.stringify({
        ok: false,
        degraded: true,
        source: 'unavailable',
        error: 'Live proxy encountered an unexpected error',
        vehicles: [],
      }),
    );
  }
}
