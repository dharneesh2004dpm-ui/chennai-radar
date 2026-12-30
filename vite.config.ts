import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { Plugin } from 'vite';
import { getFilteredLiveFeed, parseLiveQuery } from './api/_lib/liveFeed';

function localLiveApiPlugin(): Plugin {
  return {
    name: 'chennai-radar-local-api-live',
    configureServer(server) {
      server.middlewares.use('/api/live', async (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.statusCode = 405;
          res.setHeader('Allow', 'GET, HEAD');
          res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
          return;
        }
        const reqUrl = new URL(req.url ?? '/', 'http://localhost');
        const parsed = parseLiveQuery(reqUrl.searchParams);
        if (!parsed.ok) {
          res.statusCode = 400;
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify({ ok: false, error: parsed.error }));
          return;
        }
        try {
          const payload = await getFilteredLiveFeed(parsed.query);
          res.statusCode = payload.ok ? 200 : 503;
          res.setHeader('Cache-Control', 'no-store');
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          res.end(JSON.stringify(payload));
        } catch {
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: 'Internal live proxy error' }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localLiveApiPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      output: {
        manualChunks: {
          maplibre: ['maplibre-gl'],
          react: ['react', 'react-dom'],
        },
      },
    },
  },
});
