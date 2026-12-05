import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createServer as createViteServer } from 'vite';
import authRoutes from './src/server/routes/auth.ts';
import profileRoutes from './src/server/routes/profiles.ts';
import discoveryRoutes from './src/server/routes/discovery.ts';
import matchRoutes from './src/server/routes/matches.ts';
import messageRoutes from './src/server/routes/messages.ts';
import paymentRoutes from './src/server/routes/payments.ts';
import safetyRoutes from './src/server/routes/safety.ts';
import adminRoutes from './src/server/routes/admin.ts';
import socialRoutes from './src/server/routes/social.ts';
import callRoutes from './src/server/routes/calls.ts';
import mediaRoutes from './src/server/routes/media.ts';
import { getPlatformSettings, logSystemEvent } from './src/server/platform.ts';
import { initWebSocketServer } from './src/server/ws.ts';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers compatible with AI Studio iframe and optional ALLOWED_ORIGIN frontend
  const allowedOrigin = process.env.ALLOWED_ORIGIN?.trim();
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (allowedOrigin && req.headers.origin === allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') {
        return res.sendStatus(204);
      }
    }
    next();
  });

  app.use(
    express.json({
      limit: '10mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(cookieParser());

  // API Routes
  app.get('/api/health', async (_req, res) => {
    const settings = await getPlatformSettings();
    res.json({
      ok: true,
      service: 'TTU Connect',
      discoveryEnabled: settings.discoveryEnabled,
      maintenanceBanner: settings.maintenanceBanner || '',
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/profiles', profileRoutes);
  app.use('/api/discovery', discoveryRoutes);
  app.use('/api/matches', matchRoutes);
  app.use('/api/conversations', messageRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/safety', safetyRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/social', socialRoutes);
  app.use('/api/calls', callRoutes);
  app.use('/api/media', mediaRoutes);

  // Fallback for unknown /api routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('Unhandled server error:', err);
    logSystemEvent({
      level: 'error',
      source: 'express',
      message: err?.message || 'Unhandled API error',
      details: { path: req.path, method: req.method },
    }).catch(() => {});
    if (!res.headersSent) {
      res.status(err?.status || 500).json({ error: 'Unexpected server error.' });
    }
  });

  const server = http.createServer(app);
  initWebSocketServer(server);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.ENABLE_HMR === 'true',
        ws: { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js') || filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
          if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`TTU Connect server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start TTU Connect server:', err);
  process.exit(1);
});
