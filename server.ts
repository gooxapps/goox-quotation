import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import { processFlutterwaveWebhook } from './src/server/flutterwave.ts';
import { adminRouter } from './src/server/routes/admin.ts';
import { customerRouter } from './src/server/routes/customer.ts';
import { publicRouter } from './src/server/routes/public.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  // Health probe
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Flutterwave Webhook (verified by verif-hash header & idempotent event_id)
  app.post('/api/webhooks/flutterwave', async (req, res) => {
    try {
      const sigHeader = req.headers['verif-hash'];
      const signature = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
      const result = await processFlutterwaveWebhook({
        signatureHeader: signature,
        payload: (req.body || {}) as Record<string, unknown>,
      });
      res.json({ status: 'ok', ...result });
    } catch (err) {
      console.error('Webhook processing error:', err);
      res.status(401).json({ error: 'Webhook rejected' });
    }
  });

  // API Routes
  app.use('/api/public', publicRouter);
  app.use('/api', customerRouter);
  app.use('/api/admin', adminRouter);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
