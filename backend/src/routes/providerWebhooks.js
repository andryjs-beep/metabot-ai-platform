/**
 * src/routes/providerWebhooks.js
 * Public webhook receiver for external providers (no JWT available).
 * The last URL segment is a per-tenant secret token that resolves the business
 * and authenticates the call.
 *
 * POST /api/webhooks/dropanas/:token → receive a Drop Panas event
 *
 * The event is stored raw (WebhookEvent) and acknowledged with 200 so the
 * provider does not keep retrying. Business processing (mapping Drop Panas
 * events to orders/products) is done separately once the payload format is
 * confirmed against their API documentation.
 */

import { Router } from 'express';
import { receiveDropanasEvent } from '../services/integrationsService.js';

const router = Router();

// ─── POST /api/webhooks/dropanas/:token ──────────────────────────────────────
router.post('/dropanas/:token', async (req, res, next) => {
  try {
    const data = await receiveDropanasEvent({
      token: req.params.token,
      body: req.body,
      rawBody: req.rawBody,
      headers: req.headers,
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

// Any other provider is not supported yet. Answer with the same generic 404
// so unknown/expired tokens and unknown providers are indistinguishable.
router.post('/:provider/:token', (_req, res) => {
  res.status(404).json({ success: false, error: 'Webhook no encontrado.' });
});

export default router;
