import dotenv from 'dotenv';
import express from 'express';
import { processFlutterwaveWebhook } from './flutterwave.ts';
import { adminRouter } from './routes/admin.ts';
import { customerRouter } from './routes/customer.ts';
import { publicRouter } from './routes/public.ts';

dotenv.config();

export function createApiApp() {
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

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  return app;
}
