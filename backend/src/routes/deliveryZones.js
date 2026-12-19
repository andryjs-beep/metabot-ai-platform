/**
 * src/routes/deliveryZones.js
 * Configurable delivery zones and rates per business.
 * Default zones (Maracaibo, San Francisco, Nacional) are created on demand with
 * fee 0 and needsConfig=true until the business sets its real rates.
 *
 * GET    /api/delivery-zones        → list zones (auto-creates defaults)
 * POST   /api/delivery-zones        → create custom zone
 * POST   /api/delivery-zones/quote  → delivery quote for a subtotal
 * GET    /api/delivery-zones/:id    → zone detail
 * PUT    /api/delivery-zones/:id    → update zone (rates, coverage, active...)
 * DELETE /api/delivery-zones/:id    → delete zone (only without open orders)
 */

import { Router } from 'express';
import {
  listZones,
  getZone,
  createZone,
  updateZone,
  deleteZone,
  quoteDeliveryFor,
} from '../services/deliveryService.js';

const router = Router();

const asString = (value) => (typeof value === 'string' ? value : '');

// ─── GET / ───────────────────────────────────────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const zones = await listZones({
      ownerId: req.user.id,
      includeInactive: req.query.includeInactive === 'true',
    });
    res.json({ success: true, data: zones });
  } catch (error) {
    next(error);
  }
});

// ─── POST /quote — must be defined before /:id routes ────────────────────────
router.post('/quote', async (req, res, next) => {
  try {
    const body = req.body || {};
    const quote = await quoteDeliveryFor({
      ownerId: req.user.id,
      zoneId: body.zoneId || null,
      zoneSlug: asString(body.zoneSlug),
      zoneName: asString(body.zoneName),
      subtotal: body.subtotal,
    });
    res.json({ success: true, data: quote });
  } catch (error) {
    next(error);
  }
});

// ─── GET /:id ────────────────────────────────────────────────────────────────
router.get('/:id', async (req, res, next) => {
  try {
    const zone = await getZone({ ownerId: req.user.id, zoneId: req.params.id });
    res.json({ success: true, data: zone });
  } catch (error) {
    next(error);
  }
});

// ─── POST / ──────────────────────────────────────────────────────────────────
router.post('/', async (req, res, next) => {
  try {
    const zone = await createZone({ ownerId: req.user.id, input: req.body || {} });
    res.status(201).json({ success: true, data: zone });
  } catch (error) {
    next(error);
  }
});

// ─── PUT /:id ────────────────────────────────────────────────────────────────
router.put('/:id', async (req, res, next) => {
  try {
    const zone = await updateZone({
      ownerId: req.user.id,
      zoneId: req.params.id,
      updates: req.body || {},
    });
    res.json({ success: true, data: zone });
  } catch (error) {
    next(error);
  }
});

// ─── DELETE /:id ─────────────────────────────────────────────────────────────
router.delete('/:id', async (req, res, next) => {
  try {
    const data = await deleteZone({ ownerId: req.user.id, zoneId: req.params.id });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

export default router;
