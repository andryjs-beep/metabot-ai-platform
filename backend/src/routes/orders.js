/**
 * src/routes/orders.js
 * Tenant-scoped orders, status workflow, dispatch and shipment tracking.
 * Prices and totals are always resolved server-side (never trusted from client).
 *
 * GET  /api/orders                       → list orders (filters + pagination)
 * GET  /api/orders/stats                 → order counters and revenue
 * POST /api/orders                       → create order
 * GET  /api/orders/:id                   → order detail
 * PUT  /api/orders/:id                   → edit notes/payment/address only
 * POST /api/orders/:id/status            → change order status
 * POST /api/orders/:id/dispatch          → dispatch (motorizado or transportadora)
 * POST /api/orders/:id/shipment-events   → add shipment event (en_ruta, entregado...)
 */

import { Router } from 'express';
import {
  listOrders,
  getOrder,
  createOrder,
  updateOrder,
  transitionOrderStatus,
  dispatchOrder,
  addShipmentEvent,
  getOrderStats,
} from '../services/orderService.js';

const router = Router();

const asString = (value) => (typeof value === 'string' ? value : '');

// ─── GET /stats — must be defined before /:id ────────────────────────────────
router.get('/stats', async (req, res, next) => {
  try {
    const data = await getOrderStats({ ownerId: req.user.id });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

// ─── GET / ───────────────────────────────────────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const result = await listOrders({
      ownerId: req.user.id,
      status: asString(req.query.status),
      paymentStatus: asString(req.query.paymentStatus),
      zoneId: asString(req.query.zoneId),
      deliveryType: asString(req.query.deliveryType),
      channel: asString(req.query.channel),
      search: asString(req.query.search),
      from: asString(req.query.from),
      to: asString(req.query.to),
      page: req.query.page,
      limit: req.query.limit,
    });
    res.json({ success: true, data: result.data, pagination: result.pagination });
  } catch (error) {
    next(error);
  }
});

// ─── POST / ──────────────────────────────────────────────────────────────────
router.post('/', async (req, res, next) => {
  try {
    const { order, created } = await createOrder({
      ownerId: req.user.id,
      input: req.body || {},
      createdBy: 'human',
      // Authenticated humans may register custom items (always flagged customItem).
      // Bots/AI call the service directly with the default allowCustomItems=false.
      allowCustomItems: true,
    });
    res.status(created ? 201 : 200).json({ success: true, data: order, created });
  } catch (error) {
    next(error);
  }
});

// ─── GET /:id ────────────────────────────────────────────────────────────────
router.get('/:id', async (req, res, next) => {
  try {
    const order = await getOrder({ ownerId: req.user.id, orderId: req.params.id });
    res.json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
});

// ─── PUT /:id — notes, payment data and delivery address only ────────────────
router.put('/:id', async (req, res, next) => {
  try {
    const order = await updateOrder({
      ownerId: req.user.id,
      orderId: req.params.id,
      updates: req.body || {},
      actor: 'human',
    });
    res.json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
});

// ─── POST /:id/status ────────────────────────────────────────────────────────
router.post('/:id/status', async (req, res, next) => {
  try {
    const body = req.body || {};
    const order = await transitionOrderStatus({
      ownerId: req.user.id,
      orderId: req.params.id,
      status: asString(body.status),
      note: asString(body.note),
      paymentStatus: body.paymentStatus,
      by: 'human',
    });
    res.json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
});

// ─── POST /:id/dispatch ──────────────────────────────────────────────────────
router.post('/:id/dispatch', async (req, res, next) => {
  try {
    const body = req.body || {};
    const order = await dispatchOrder({
      ownerId: req.user.id,
      orderId: req.params.id,
      mode: asString(body.mode),
      carrier: asString(body.carrier),
      driver: body.driver && typeof body.driver === 'object' ? body.driver : null,
      trackingNumber: asString(body.trackingNumber),
      trackingUrl: asString(body.trackingUrl),
      note: asString(body.note),
      by: 'human',
    });
    res.json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
});

// ─── POST /:id/shipment-events ───────────────────────────────────────────────
router.post('/:id/shipment-events', async (req, res, next) => {
  try {
    const body = req.body || {};
    const order = await addShipmentEvent({
      ownerId: req.user.id,
      orderId: req.params.id,
      status: asString(body.status),
      note: asString(body.note),
      by: 'human',
      ...(body.carrier !== undefined ? { carrier: asString(body.carrier) } : {}),
      ...(body.trackingNumber !== undefined
        ? { trackingNumber: asString(body.trackingNumber) }
        : {}),
      ...(body.trackingUrl !== undefined ? { trackingUrl: asString(body.trackingUrl) } : {}),
    });
    res.json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
});

export default router;
