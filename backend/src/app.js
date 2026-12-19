/**
 * src/app.js
 * Entry point for the MetaBot AI Platform backend.
 * Sets up Express, MongoDB connection, middleware, and routes.
 */

import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import morgan from 'morgan';
import mongoose from 'mongoose';

// Route imports
import authRoutes from './routes/auth.js';
import webhookRoutes from './routes/webhooks.js';
import commentsRoutes from './routes/comments.js';
import messagesRoutes from './routes/messages.js';
import catalogRoutes from './routes/catalog.js';
import configRoutes from './routes/config.js';
import automationsRoutes from './routes/automations.js';
import crmRoutes from './routes/crm.js';
import ordersRoutes from './routes/orders.js';
import deliveryZonesRoutes from './routes/deliveryZones.js';
import publicRoutes from './routes/public.js';
import providerWebhooksRoutes from './routes/providerWebhooks.js';
import integrationsRoutes from './routes/integrations.js';
import adminRoutes from './routes/admin.js';
import { requireAuth } from './middleware/requireAuth.js';
import { startRemarketingScheduler } from './services/remarketingService.js';
import Automation from './models/Automation.js';
import BotConfig from './models/BotConfig.js';
import { repairLegacyTenantIndexes } from './utils/legacyIndexes.js';
import {
  isMetaWebhookRequest,
  isProviderWebhookRequest,
  isUnthrottledWebhookRequest,
} from './utils/webhookRequest.js';

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;

// ─── MongoDB Connection ────────────────────────────────────────────────────────
const connectDB = async () => {
  try {
    const conn = await mongoose.connect(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 5000,
    });
    console.log(`✅ MongoDB connected: ${conn.connection.host}`);
  } catch (error) {
    console.error('❌ MongoDB connection error:', error.message);
    process.exit(1);
  }
};

// ─── Middleware ────────────────────────────────────────────────────────────────

// Security HTTP headers (HSTS, X-Frame-Options, X-Content-Type-Options, etc.)
app.use(helmet());

// Strip MongoDB operator keys ($gt, $ne, etc.) to prevent NoSQL injection
const sanitizeObject = (obj) => {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeObject);
  for (const key of Object.keys(obj)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete obj[key];
    } else {
      obj[key] = sanitizeObject(obj[key]);
    }
  }
  return obj;
};
// Log requests before rate limiting so a rejected request (including a 429)
// remains visible in Render Runtime Logs.
if (process.env.NODE_ENV !== 'test') {
  app.use(
    morgan((tokens, req, res) => {
      const safePath = String(req.originalUrl || req.url || '').split('?')[0];
      return [
        tokens.method(req, res),
        safePath,
        tokens.status(req, res),
        `${tokens['response-time'](req, res)} ms`,
        `- ${tokens.res(req, res, 'content-length') || '-'}`,
      ].join(' ');
    })
  );
}

// Rate limiting: protect against brute-force & DoS
const globalApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  // Webhooks (Meta and provider webhooks such as Drop Panas) must never be
  // throttled: a 429 makes the provider retry or disable the subscription and
  // real events would be lost during busy periods. Meta is protected by the
  // X-Hub-Signature-256 check; provider webhooks by their per-tenant secret URL.
  skip: isUnthrottledWebhookRequest,
  message: { success: false, error: 'Demasiadas peticiones. Intenta de nuevo en unos minutos.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Demasiados intentos de acceso. Espera 15 minutos.' },
});

app.use('/api/', globalApiLimiter);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);

// CORS — allow requests from the configured frontend origin(s)
const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      const cleanOrigin = origin.replace(/\/+$/, '');
      if (allowedOrigins.includes(cleanOrigin) || cleanOrigin === 'http://localhost:5173') {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} not allowed by CORS`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

// Parse JSON bodies (capture rawBody for Meta webhook HMAC-SHA256 verification)
app.use(
  express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Sanitize parsed user input. Do not mutate webhook payloads: Meta's signed
// payload and dotted hub.* query params, or provider payloads stored raw.
app.use((req, _res, next) => {
  if (!isMetaWebhookRequest(req) && !isProviderWebhookRequest(req)) {
    if (req.body) sanitizeObject(req.body);
    if (req.query) sanitizeObject(req.query);
  }
  next();
});

// ─── Health Check ──────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    service: 'MetaBot AI Platform',
    dbState: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
  });
});

// ─── API Routes ────────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/webhook', webhookRoutes);
app.use('/api/comments', requireAuth, commentsRoutes);
app.use('/api/messages', requireAuth, messagesRoutes);
app.use('/api/catalog', requireAuth, catalogRoutes);
app.use('/api/config', requireAuth, configRoutes);
app.use('/api/automations', requireAuth, automationsRoutes);
app.use('/api/crm', requireAuth, crmRoutes);
app.use('/api/orders', requireAuth, ordersRoutes);
app.use('/api/delivery-zones', requireAuth, deliveryZonesRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/webhooks', providerWebhooksRoutes);
app.use('/api/integrations', requireAuth, integrationsRoutes);
app.use('/api/admin', requireAuth, adminRoutes);

// ─── 404 Handler ──────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ success: false, error: 'Route not found' });
});

// ─── Global Error Handler ─────────────────────────────────────────────────────
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error('🔥 Unhandled error:', err);

  const statusCode = err.statusCode || err.status || 500;
  const message =
    process.env.NODE_ENV === 'production' && statusCode === 500
      ? 'Internal server error'
      : err.message || 'Internal server error';

  res.status(statusCode).json({
    success: false,
    error: message,
    ...(process.env.NODE_ENV !== 'production' && { stack: err.stack }),
  });
});

// ─── Bootstrap ────────────────────────────────────────────────────────────────
const start = async () => {
  await connectDB();

  // Remove the old single-tenant unique index {platform, postId}. If it
  // survives, two platform accounts cannot save a flow for the same post.
  try {
    const indexes = await Automation.collection.indexes();
    for (const idx of indexes) {
      const keys = Object.keys(idx.key || {});
      const isLegacy =
        idx.unique &&
        keys.length === 2 &&
        keys.includes('platform') &&
        keys.includes('postId') &&
        !keys.includes('ownerId');
      if (isLegacy) {
        await Automation.collection.dropIndex(idx.name);
        console.log(`🧹 Índice legacy eliminado: ${idx.name}`);
      }
    }
  } catch (error) {
    console.warn('⚠️ No se pudo revisar el índice legacy:', error.message);
  }

  // Sync indexes on startup: removes legacy single-tenant indexes (for example
  // the old unique {platform, postId} index) that would block two accounts from
  // saving automations for the same post, and guarantees per-tenant uniqueness.
  try {
    await Automation.syncIndexes();
    console.log('✅ Índices de Automation sincronizados');
  } catch (error) {
    console.error('⚠️ No se pudieron sincronizar los índices de Automation:', error.message);
  }

  try {
    await BotConfig.syncIndexes();
    console.log('✅ Índices de BotConfig sincronizados');
  } catch (error) {
    console.error('⚠️ No se pudieron sincronizar los índices de BotConfig:', error.message);
  }

  // Drop legacy single-tenant unique indexes from Conversation and Message
  // ({platform, userId} and {messageId}) and recreate the per-tenant indexes.
  // If the old {platform, userId} index stays in Atlas, a sender who already
  // chats with one business cannot be saved under another business (E11000),
  // so their DMs arrive at the webhook but never appear in Messages.
  try {
    const repaired = await repairLegacyTenantIndexes();
    if (repaired) {
      console.log('✅ Índices de Conversation/Message reparados para multi-negocio');
    }
  } catch (error) {
    console.error('⚠️ No se pudieron reparar los índices legacy:', error.message);
  }

  startRemarketingScheduler();
  app.listen(PORT, () => {
    console.log(`🚀 MetaBot server running on http://localhost:${PORT}`);
    console.log(`📡 Webhook endpoint: http://localhost:${PORT}/api/webhook`);
    console.log(`🌍 Environment: ${process.env.NODE_ENV || 'development'}`);
  });
};

start();

export default app;
