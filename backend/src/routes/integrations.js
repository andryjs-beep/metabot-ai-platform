/**
 * src/routes/integrations.js
 * Tenant-scoped integration settings (requires JWT). The dashboard calls these
 * endpoints to display the Drop Panas webhook URL and to rotate its secret.
 *
 * GET  /api/integrations/dropanas          → current webhook URL + supported events
 * POST /api/integrations/dropanas/rotate   → generate a new secret URL
 * PUT  /api/integrations/dropanas/secret   → save the HMAC secret shown by Drop Panas
 * GET  /api/integrations/dropanas/events   → recent raw events received
 */

import { Router } from 'express';
import {
  DROPANAS_WEBHOOK_EVENTS,
  getOrCreateDropanasWebhookToken,
  rotateDropanasWebhookToken,
  setDropanasWebhookSecret,
  isDropanasWebhookSecretConfigured,
  buildDropanasWebhookUrl,
  listDropanasEvents,
} from '../services/integrationsService.js';

const router = Router();

/** Public base URL of this backend (Render exposes RENDER_EXTERNAL_URL). */
const resolvePublicBaseUrl = (req) => {
  const configured =
    process.env.PUBLIC_BACKEND_URL ||
    process.env.BACKEND_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    '';
  if (configured) return configured;
  return `${req.protocol}://${req.get('host')}`;
};

const buildResponse = (req, token, secretConfigured) => ({
  provider: 'dropanas',
  webhookUrl: buildDropanasWebhookUrl({
    baseUrl: resolvePublicBaseUrl(req),
    token,
  }),
  events: DROPANAS_WEBHOOK_EVENTS,
  secretConfigured: Boolean(secretConfigured),
});

// ─── GET /dropanas ───────────────────────────────────────────────────────────
router.get('/dropanas', async (req, res, next) => {
  try {
    const token = await getOrCreateDropanasWebhookToken({ ownerId: req.user.id });
    const secretConfigured = await isDropanasWebhookSecretConfigured({
      ownerId: req.user.id,
    });
    res.json({ success: true, data: buildResponse(req, token, secretConfigured) });
  } catch (error) {
    next(error);
  }
});

// ─── POST /dropanas/rotate ───────────────────────────────────────────────────
router.post('/dropanas/rotate', async (req, res, next) => {
  try {
    const token = await rotateDropanasWebhookToken({ ownerId: req.user.id });
    const secretConfigured = await isDropanasWebhookSecretConfigured({
      ownerId: req.user.id,
    });
    res.json({ success: true, data: buildResponse(req, token, secretConfigured) });
  } catch (error) {
    next(error);
  }
});

// ─── PUT /dropanas/secret ────────────────────────────────────────────────────
// Saves the "Webhook Secret" shown once by Drop Panas so incoming deliveries
// can be verified with X-DroPanas-Signature. The secret is never echoed back.
router.put('/dropanas/secret', async (req, res, next) => {
  try {
    const data = await setDropanasWebhookSecret({
      ownerId: req.user.id,
      secret: req.body?.secret,
    });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

// ─── GET /dropanas/events ────────────────────────────────────────────────────
router.get('/dropanas/events', async (req, res, next) => {
  try {
    const events = await listDropanasEvents({
      ownerId: req.user.id,
      limit: req.query.limit,
    });
    res.json({ success: true, data: events });
  } catch (error) {
    next(error);
  }
});

export default router;
