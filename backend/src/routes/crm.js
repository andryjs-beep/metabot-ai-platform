/**
 * src/routes/crm.js
 * Tenant-scoped CRM: customers, notes, orders per customer and pipeline stats.
 * All handlers use req.user.id as ownerId; services filter every query by tenant.
 *
 * GET    /api/crm/customers            → list customers (search/filter/pagination)
 * POST   /api/crm/customers            → create customer
 * GET    /api/crm/customers/:id        → customer detail + recent orders
 * PUT    /api/crm/customers/:id        → update customer
 * DELETE /api/crm/customers/:id        → delete customer (only without orders)
 * POST   /api/crm/customers/:id/notes  → add a note to the timeline
 * GET    /api/crm/customers/:id/orders → orders of a customer
 * GET    /api/crm/stats                → pipeline counters and conversion
 */

import { Router } from 'express';
import {
  listCustomers,
  getCustomer,
  createCustomer,
  updateCustomer,
  deleteCustomer,
  addCustomerNote,
  getCustomerOrders,
  getCrmStats,
} from '../services/crmService.js';

const router = Router();

const asString = (value) => (typeof value === 'string' ? value : '');

// ─── GET /stats ──────────────────────────────────────────────────────────────
router.get('/stats', async (req, res, next) => {
  try {
    const data = await getCrmStats({ ownerId: req.user.id });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

// ─── GET /customers ──────────────────────────────────────────────────────────
router.get('/customers', async (req, res, next) => {
  try {
    const result = await listCustomers({
      ownerId: req.user.id,
      search: asString(req.query.search),
      leadStage: asString(req.query.leadStage),
      channel: asString(req.query.channel),
      tag: asString(req.query.tag),
      page: req.query.page,
      limit: req.query.limit,
    });
    res.json({ success: true, data: result.data, pagination: result.pagination });
  } catch (error) {
    next(error);
  }
});

// ─── POST /customers ─────────────────────────────────────────────────────────
router.post('/customers', async (req, res, next) => {
  try {
    const customer = await createCustomer({
      ownerId: req.user.id,
      input: req.body || {},
      actor: 'human',
    });
    res.status(201).json({ success: true, data: customer });
  } catch (error) {
    next(error);
  }
});

// ─── GET /customers/:id ──────────────────────────────────────────────────────
router.get('/customers/:id', async (req, res, next) => {
  try {
    const customer = await getCustomer({ ownerId: req.user.id, customerId: req.params.id });
    const orders = await getCustomerOrders({
      ownerId: req.user.id,
      customerId: req.params.id,
      limit: 20,
    });
    res.json({
      success: true,
      data: { ...customer.toObject(), recentOrders: orders },
    });
  } catch (error) {
    next(error);
  }
});

// ─── PUT /customers/:id ──────────────────────────────────────────────────────
router.put('/customers/:id', async (req, res, next) => {
  try {
    const customer = await updateCustomer({
      ownerId: req.user.id,
      customerId: req.params.id,
      updates: req.body || {},
      actor: 'human',
    });
    res.json({ success: true, data: customer });
  } catch (error) {
    next(error);
  }
});

// ─── DELETE /customers/:id ───────────────────────────────────────────────────
router.delete('/customers/:id', async (req, res, next) => {
  try {
    const data = await deleteCustomer({ ownerId: req.user.id, customerId: req.params.id });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

// ─── POST /customers/:id/notes ───────────────────────────────────────────────
router.post('/customers/:id/notes', async (req, res, next) => {
  try {
    const customer = await addCustomerNote({
      ownerId: req.user.id,
      customerId: req.params.id,
      text: req.body?.text,
      by: 'human',
    });
    res.status(201).json({ success: true, data: customer });
  } catch (error) {
    next(error);
  }
});

// ─── GET /customers/:id/orders ───────────────────────────────────────────────
router.get('/customers/:id/orders', async (req, res, next) => {
  try {
    const orders = await getCustomerOrders({
      ownerId: req.user.id,
      customerId: req.params.id,
      limit: req.query.limit,
    });
    res.json({ success: true, data: orders });
  } catch (error) {
    next(error);
  }
});

export default router;
