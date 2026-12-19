/**
 * src/services/orderService.js
 * Tenant-scoped orders: server-side pricing, delivery quote, customer upsert,
 * status workflow, dispatch and shipment tracking.
 */

import crypto from 'crypto';
import Order from '../models/Order.js';
import Product from '../models/Product.js';
import Counter from '../models/Counter.js';
import { httpError, escapeRegex, isObjectIdString } from '../utils/serviceErrors.js';
import {
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  SHIPMENT_STATUSES,
  DELIVERY_TYPES,
  ORDER_CHANNELS,
  EXCLUDED_FROM_STATS_STATUSES,
  canTransitionOrderStatus,
  canTransitionShipmentStatus,
  computeOrderTotals,
  computeLineTotal,
  formatOrderNumber,
  buildTrackingView,
  isHttpUrl,
  roundMoney,
} from '../utils/orderRules.js';
import {
  normalizePhone,
  isValidPhone,
  normalizeEmail,
  isValidEmail,
  normalizeDocType,
} from '../utils/crmRules.js';
import { resolveZone } from './deliveryService.js';
import { upsertCustomer, addTimelineEvent, recomputeCustomerStats } from './crmService.js';

const requireOwner = (ownerId) => {
  if (!ownerId) throw httpError(400, 'Se requiere el negocio (ownerId) para operar pedidos.');
};

const cleanText = (value, max = 500) => String(value ?? '').trim().slice(0, max);

const normalizeActor = (value) => (['bot', 'human', 'api'].includes(value) ? value : 'human');

const normalizeCurrency = (value, fallback = 'USD') => {
  const currency = String(value || fallback).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw httpError(422, 'La moneda debe tener 3 letras, por ejemplo USD.');
  }
  return currency;
};

const normalizePaymentStatus = (value) => {
  if (!PAYMENT_STATUSES.includes(value)) {
    throw httpError(422, `Estado de pago inválido. Usa uno de: ${PAYMENT_STATUSES.join(', ')}.`);
  }
  return value;
};

const ADDRESS_FIELDS = {
  state: 120,
  city: 120,
  municipality: 120,
  parish: 120,
  sector: 160,
  street: 240,
  reference: 300,
  agency: 160,
};

/** Builds a delivery address snapshot, optionally merged over a previous one. */
export const buildDeliveryAddress = (input = {}, existing = null) => {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw httpError(422, 'La dirección de entrega debe ser un objeto.');
  }
  const base = existing && typeof existing.toObject === 'function' ? existing.toObject() : existing || {};
  const address = {
    state: base.state || '',
    city: base.city || '',
    municipality: base.municipality || '',
    parish: base.parish || '',
    sector: base.sector || '',
    street: base.street || '',
    reference: base.reference || '',
    agency: base.agency || '',
    coordinates: {
      lat: base.coordinates?.lat ?? null,
      lng: base.coordinates?.lng ?? null,
    },
  };
  for (const [field, max] of Object.entries(ADDRESS_FIELDS)) {
    if (input[field] !== undefined) address[field] = cleanText(input[field], max);
  }
  if (input.coordinates !== undefined) {
    if (input.coordinates === null) {
      address.coordinates = { lat: null, lng: null };
    } else if (typeof input.coordinates !== 'object' || Array.isArray(input.coordinates)) {
      throw httpError(422, 'Las coordenadas deben ser un objeto { lat, lng }.');
    } else {
      const lat = input.coordinates.lat === null || input.coordinates.lat === '' || input.coordinates.lat === undefined
        ? null
        : Number(input.coordinates.lat);
      const lng = input.coordinates.lng === null || input.coordinates.lng === '' || input.coordinates.lng === undefined
        ? null
        : Number(input.coordinates.lng);
      if (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) {
        throw httpError(422, 'La latitud debe estar entre -90 y 90.');
      }
      if (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) {
        throw httpError(422, 'La longitud debe estar entre -180 y 180.');
      }
      address.coordinates = { lat, lng };
    }
  }
  return address;
};

/**
 * Resolves catalog prices server-side. Never trusts a price sent by the client
 * for catalog products. Free-price items require allowCustomItems=true and
 * customItem=true (only manual/human routes enable this).
 */
export const resolveOrderItems = async ({ ownerId, items, allowCustomItems = false } = {}) => {
  if (!Array.isArray(items) || items.length === 0) {
    throw httpError(422, 'El pedido debe incluir al menos un producto.');
  }
  if (items.length > 100) throw httpError(422, 'El pedido no puede tener más de 100 ítems.');

  const resolved = [];
  let orderCurrency = null;

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') throw httpError(422, 'Cada ítem del pedido debe ser un objeto.');
    const quantity = Number(raw.quantity);
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 100000) {
      throw httpError(422, 'Cada ítem debe tener una cantidad entera mayor a 0.');
    }

    let item;
    if (raw.productId) {
      if (!isObjectIdString(String(raw.productId))) {
        throw httpError(422, 'El identificador de producto no es válido.');
      }
      const product = await Product.findOne({ _id: raw.productId, ownerId, isActive: true });
      if (!product) throw httpError(422, 'Uno de los productos no existe o está inactivo en tu catálogo.');
      const unitPrice = Number(product.price);
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw httpError(422, `El producto "${product.name}" no tiene un precio válido.`);
      }
      const currency = normalizeCurrency(product.currency || 'USD');
      item = {
        productId: product._id || product.id,
        name: product.name,
        quantity,
        unitPrice: roundMoney(unitPrice),
        currency,
        lineTotal: computeLineTotal(quantity, unitPrice),
        customItem: false,
        notes: cleanText(raw.notes, 500),
      };
    } else {
      if (!allowCustomItems || raw.customItem !== true) {
        throw httpError(
          422,
          'Cada ítem debe tener un productId del catálogo. Los ítems libres solo se permiten marcados como customItem por un humano.'
        );
      }
      const name = cleanText(raw.name, 200);
      if (!name) throw httpError(422, 'Los ítems libres necesitan un nombre.');
      const unitPrice = Number(raw.unitPrice);
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw httpError(422, 'Los ítems libres necesitan un precio unitario válido.');
      }
      const currency = normalizeCurrency(raw.currency || 'USD');
      item = {
        productId: null,
        name,
        quantity,
        unitPrice: roundMoney(unitPrice),
        currency,
        lineTotal: computeLineTotal(quantity, unitPrice),
        customItem: true,
        notes: cleanText(raw.notes, 500),
      };
    }

    if (!orderCurrency) orderCurrency = item.currency;
    if (item.currency !== orderCurrency) {
      throw httpError(422, `Todos los ítems del pedido deben usar la misma moneda (${orderCurrency}).`);
    }
    resolved.push(item);
  }

  return { items: resolved, currency: orderCurrency || 'USD' };
};

const findOrder = async (ownerId, orderId) => {
  requireOwner(ownerId);
  if (!isObjectIdString(String(orderId || ''))) throw httpError(404, 'Pedido no encontrado.');
  const order = await Order.findOne({ _id: orderId, ownerId });
  if (!order) throw httpError(404, 'Pedido no encontrado.');
  return order;
};

const pushTimelineForOrder = async ({ ownerId, order, text, by, type = 'pedido' }) => {
  try {
    await addTimelineEvent({
      ownerId,
      customerId: order.customerId,
      type,
      text,
      by,
      refId: order._id || null,
    });
  } catch (error) {
    console.warn('⚠️ [Orders] No se pudo agregar el evento al cliente:', error.message);
  }
};

const refreshCustomerStats = async ({ ownerId, order }) => {
  try {
    await recomputeCustomerStats({ ownerId, customerId: order.customerId });
  } catch (error) {
    console.warn('⚠️ [Orders] No se pudieron recalcular las métricas del cliente:', error.message);
  }
};

// ─── Create ──────────────────────────────────────────────────────────────────

export const createOrder = async ({
  ownerId,
  input = {},
  createdBy = 'human',
  allowCustomItems = false,
  idempotencyKey = '',
} = {}) => {
  requireOwner(ownerId);
  const actor = normalizeActor(createdBy);
  const idem = cleanText(idempotencyKey || input.idempotencyKey, 160);

  if (idem) {
    const existing = await Order.findOne({ ownerId, idempotencyKey: idem });
    if (existing) return { order: existing, created: false };
  }

  const { items, currency } = await resolveOrderItems({
    ownerId,
    items: input.items,
    allowCustomItems,
  });

  const zone = await resolveZone({
    ownerId,
    zoneId: input.zoneId || null,
    zoneSlug: input.zoneSlug || '',
    zoneName: input.zoneName || '',
  });

  if (zone.needsConfig) {
    throw httpError(
      422,
      `La zona "${zone.name}" aún no tiene tarifa configurada. Configura su tarifa en Zonas de entrega antes de crear pedidos.`
    );
  }

  const zoneCurrency = normalizeCurrency(zone.currency || 'USD');
  if (zoneCurrency !== currency) {
    throw httpError(
      422,
      `La zona "${zone.name}" cobra en ${zoneCurrency} y el pedido está en ${currency}. Usa la misma moneda.`
    );
  }

  const totals = computeOrderTotals({
    items,
    deliveryFee: zone.fee,
    freeFromAmount: zone.freeFromAmount,
  });

  const channel = input.channel === undefined ? 'manual' : String(input.channel).trim().toLowerCase();
  if (!ORDER_CHANNELS.includes(channel)) {
    throw httpError(422, `Canal de pedido inválido. Usa uno de: ${ORDER_CHANNELS.join(', ')}.`);
  }
  const channelUserId = cleanText(input.channelUserId, 160);

  const customerInput = input.customer && typeof input.customer === 'object' ? { ...input.customer } : {};
  if (!input.customerId) {
    if (!cleanText(customerInput.name, 160)) {
      throw httpError(422, 'El nombre del cliente es obligatorio.');
    }
    const phone = normalizePhone(customerInput.phone);
    if (!phone) throw httpError(422, 'El teléfono del cliente es obligatorio.');
    if (!isValidPhone(phone)) throw httpError(422, 'El teléfono del cliente no es válido.');
  } else {
    if (!isObjectIdString(String(input.customerId))) {
      throw httpError(422, 'El identificador de cliente no es válido.');
    }
    if (customerInput.phone !== undefined && cleanText(customerInput.phone) !== '') {
      const phone = normalizePhone(customerInput.phone);
      if (!isValidPhone(phone)) throw httpError(422, 'El teléfono del cliente no es válido.');
    }
  }
  if (customerInput.email !== undefined && normalizeEmail(customerInput.email) && !isValidEmail(customerInput.email)) {
    throw httpError(422, 'El correo del cliente no es válido.');
  }

  // Validate everything we can BEFORE touching the database (customer upsert,
  // counter, order insert) so a bad request never leaves partial records.
  const paymentStatus = input.paymentStatus === undefined
    ? 'pendiente'
    : normalizePaymentStatus(input.paymentStatus);
  const deliveryAddress = buildDeliveryAddress(input.deliveryAddress || input.address || {});

  const channelIdentity =
    channelUserId
      ? { platform: channel, userId: channelUserId, username: cleanText(customerInput.name, 160) }
      : null;

  const customer = await upsertCustomer({
    ownerId,
    customerId: input.customerId || null,
    input: {
      ...customerInput,
      source: customerInput.source || channel,
    },
    channel: channelIdentity,
    actor,
  });

  const customerSnapshot = {
    name: customer.name || cleanText(customerInput.name, 160),
    phone: customer.phone || normalizePhone(customerInput.phone),
    email: customer.email || normalizeEmail(customerInput.email),
    docType: customer.docType || normalizeDocType(customerInput.docType),
    docId: customer.docId || cleanText(customerInput.docId, 40),
  };
  if (!customerSnapshot.name) throw httpError(422, 'El nombre del cliente es obligatorio.');
  if (!customerSnapshot.phone || !isValidPhone(customerSnapshot.phone)) {
    throw httpError(422, 'El teléfono del cliente es obligatorio y debe ser válido.');
  }

  const sequence = await Counter.next(ownerId, 'order');
  const orderNumber = formatOrderNumber(sequence);
  const conversationId = input.conversationId && isObjectIdString(String(input.conversationId))
    ? input.conversationId
    : null;
  const trackingToken = crypto.randomBytes(18).toString('hex');
  const now = new Date();

  const orderDoc = {
    ownerId,
    orderNumber,
    customerId: customer._id || customer.id || null,
    conversationId,
    customer: customerSnapshot,
    channel,
    channelUserId,
    deliveryType: zone.type,
    zoneId: zone._id || zone.id || null,
    zoneName: zone.name,
    deliveryAddress,
    items,
    subtotal: totals.subtotal,
    deliveryFee: totals.deliveryFee,
    total: totals.total,
    currency,
    paymentMethod: cleanText(input.paymentMethod, 120),
    paymentStatus,
    paymentReference: cleanText(input.paymentReference, 160),
    status: 'nuevo',
    statusHistory: [{ status: 'nuevo', at: now, by: actor, note: 'Pedido creado.' }],
    shipment: {
      mode: zone.type,
      carrier: '',
      driver: { name: '', phone: '', vehicle: '' },
      trackingNumber: '',
      trackingUrl: '',
      status: 'pendiente',
      assignedAt: null,
      pickedUpAt: null,
      deliveredAt: null,
      events: [],
      notes: '',
    },
    notes: cleanText(input.notes, 2000),
    createdBy: actor,
    idempotencyKey: idem,
    trackingToken,
    confirmedAt: null,
    dispatchedAt: null,
    deliveredAt: null,
    cancelledAt: null,
  };

  let order;
  try {
    order = await Order.create(orderDoc);
  } catch (error) {
    if (error?.code === 11000 && idem) {
      const existing = await Order.findOne({ ownerId, idempotencyKey: idem });
      if (existing) return { order: existing, created: false };
    }
    throw error;
  }

  await pushTimelineForOrder({
    ownerId,
    order,
    text: `Pedido ${orderNumber} creado por ${order.total} ${order.currency}.`,
    by: actor,
  });
  await refreshCustomerStats({ ownerId, order });

  return { order, created: true };
};

// ─── Read / update ───────────────────────────────────────────────────────────

export const getOrder = async ({ ownerId, orderId } = {}) => findOrder(ownerId, orderId);

export const listOrders = async ({
  ownerId,
  status = '',
  paymentStatus = '',
  zoneId = '',
  deliveryType = '',
  channel = '',
  search = '',
  from = '',
  to = '',
  page = 1,
  limit = 20,
} = {}) => {
  requireOwner(ownerId);
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20));
  const filter = { ownerId };

  if (status) {
    if (!ORDER_STATUSES.includes(status)) {
      throw httpError(422, `Estado de pedido inválido. Usa uno de: ${ORDER_STATUSES.join(', ')}.`);
    }
    filter.status = status;
  }
  if (paymentStatus) filter.paymentStatus = normalizePaymentStatus(paymentStatus);
  if (deliveryType) {
    if (!DELIVERY_TYPES.includes(deliveryType)) throw httpError(422, 'deliveryType debe ser local o nacional.');
    filter.deliveryType = deliveryType;
  }
  if (channel) {
    if (!ORDER_CHANNELS.includes(channel)) throw httpError(422, 'Canal de pedido inválido.');
    filter.channel = channel;
  }
  if (zoneId) {
    if (!isObjectIdString(String(zoneId))) throw httpError(422, 'zoneId no es válido.');
    filter.zoneId = zoneId;
  }

  const term = cleanText(search, 120);
  if (term) {
    const rx = new RegExp(escapeRegex(term), 'i');
    const phone = normalizePhone(term);
    const or = [
      { orderNumber: rx },
      { 'customer.name': rx },
      { 'customer.email': rx },
      { 'shipment.trackingNumber': rx },
      { 'shipment.carrier': rx },
    ];
    if (phone) or.push({ 'customer.phone': new RegExp(escapeRegex(phone), 'i') });
    filter.$or = or;
  }

  const parseBound = (value, endOfDay) => {
    if (!value) return null;
    const raw = String(value).trim();
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) throw httpError(422, 'La fecha del filtro no es válida.');
    if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(raw)) date.setUTCHours(23, 59, 59, 999);
    return date;
  };
  const fromDate = parseBound(from, false);
  const toDate = parseBound(to, true);
  if (fromDate || toDate) {
    filter.createdAt = {};
    if (fromDate) filter.createdAt.$gte = fromDate;
    if (toDate) filter.createdAt.$lte = toDate;
  }

  const [orders, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip((safePage - 1) * safeLimit).limit(safeLimit).lean(),
    Order.countDocuments(filter),
  ]);

  return {
    data: orders,
    pagination: { page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) },
  };
};

/** Manual edits: notes, payment data and delivery address only. */
export const updateOrder = async ({ ownerId, orderId, updates: input = {}, actor = 'human' } = {}) => {
  const order = await findOrder(ownerId, orderId);
  const forbidden = [
    'items',
    'subtotal',
    'deliveryFee',
    'total',
    'currency',
    'status',
    'orderNumber',
    'customer',
    'customerId',
    'zoneId',
    'zoneSlug',
    'zoneName',
    'deliveryType',
    'shipment',
  ];
  const blocked = forbidden.filter((field) => input[field] !== undefined);
  if (blocked.length) {
    throw httpError(
      422,
      `No se pueden modificar ítems, totales, estado, cliente ni zona desde esta ruta (${blocked.join(', ')}).`
    );
  }

  if (input.notes !== undefined) order.notes = cleanText(input.notes, 2000);
  if (input.paymentMethod !== undefined) order.paymentMethod = cleanText(input.paymentMethod, 120);
  if (input.paymentReference !== undefined) order.paymentReference = cleanText(input.paymentReference, 160);
  if (input.paymentStatus !== undefined) order.paymentStatus = normalizePaymentStatus(input.paymentStatus);
  if (input.deliveryAddress !== undefined) {
    order.deliveryAddress = buildDeliveryAddress(input.deliveryAddress, order.deliveryAddress);
  }

  await order.save();
  return order;
};

// ─── Status workflow ─────────────────────────────────────────────────────────

export const transitionOrderStatus = async ({
  ownerId,
  orderId,
  status,
  note = '',
  paymentStatus,
  by = 'human',
} = {}) => {
  const order = await findOrder(ownerId, orderId);
  const target = String(status || '').trim();
  if (!ORDER_STATUSES.includes(target)) {
    throw httpError(422, `Estado de pedido inválido. Usa uno de: ${ORDER_STATUSES.join(', ')}.`);
  }
  if (target === 'despachado') {
    throw httpError(
      422,
      'Para despachar un pedido usa POST /api/orders/:id/dispatch e indica transportista o motorizado y guía.'
    );
  }
  if (order.status === target) {
    throw httpError(409, `El pedido ya está en estado "${target}".`);
  }
  if (!canTransitionOrderStatus(order.status, target)) {
    const allowed = ORDER_STATUSES.filter((s) => canTransitionOrderStatus(order.status, s));
    throw httpError(
      409,
      `No se puede cambiar el pedido de "${order.status}" a "${target}". Estados permitidos: ${allowed.join(', ') || 'ninguno'}.`
    );
  }

  if (paymentStatus !== undefined) order.paymentStatus = normalizePaymentStatus(paymentStatus);
  const now = new Date();
  const actor = cleanText(by, 60) || 'human';
  const cleanNote = cleanText(note, 500);

  order.status = target;
  if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
  order.statusHistory.push({ status: target, at: now, by: actor, note: cleanNote });
  if (target === 'confirmado' && !order.confirmedAt) order.confirmedAt = now;
  if (target === 'entregado') order.deliveredAt = now;
  if (target === 'cancelado') order.cancelledAt = now;

  // Keep the embedded shipment coherent for already-dispatched orders.
  if (order.shipment && order.dispatchedAt) {
    const shipmentSync = ['en_ruta', 'en_transito', 'entregado', 'devuelto', 'cancelado'];
    if (shipmentSync.includes(target) && order.shipment.status !== target) {
      order.shipment.status = target;
      if (!Array.isArray(order.shipment.events)) order.shipment.events = [];
      order.shipment.events.push({ status: target, at: now, by: actor, note: cleanNote || 'Cambio de estado del pedido.' });
      if (target === 'entregado') order.shipment.deliveredAt = now;
    }
  }

  await order.save();
  await pushTimelineForOrder({
    ownerId,
    order,
    text: `Pedido ${order.orderNumber}: estado "${target}".`,
    by: actor,
  });
  if (['entregado', 'cancelado', 'devuelto'].includes(target)) {
    await refreshCustomerStats({ ownerId, order });
  }
  return order;
};

const normalizeTrackingUrl = (value) => {
  const url = cleanText(value, 500);
  if (url && !isHttpUrl(url)) throw httpError(422, 'trackingUrl debe ser una URL http(s) válida.');
  return url;
};

export const dispatchOrder = async ({
  ownerId,
  orderId,
  mode,
  carrier = '',
  driver = null,
  trackingNumber = '',
  trackingUrl = '',
  note = '',
  by = 'human',
} = {}) => {
  const order = await findOrder(ownerId, orderId);

  if (order.status === 'despachado' || order.dispatchedAt) {
    throw httpError(409, 'El pedido ya fue despachado.');
  }
  if (order.status !== 'listo') {
    throw httpError(
      409,
      `El pedido debe estar en estado "listo" antes de despacharse (estado actual: "${order.status}").`
    );
  }

  const deliveryMode = String(mode || order.deliveryType || 'local').trim().toLowerCase();
  if (!DELIVERY_TYPES.includes(deliveryMode)) {
    throw httpError(422, 'El modo de despacho debe ser "local" o "nacional".');
  }
  if (deliveryMode !== order.deliveryType) {
    throw httpError(
      422,
      `El pedido es de entrega "${order.deliveryType}" y no puede despacharse como "${deliveryMode}".`
    );
  }

  const driverInput = driver && typeof driver === 'object' ? driver : {};
  const driverName = cleanText(driverInput.name, 160);
  const driverPhoneRaw = cleanText(driverInput.phone, 30);
  const driverPhone = driverPhoneRaw ? normalizePhone(driverPhoneRaw) : '';
  const vehicle = cleanText(driverInput.vehicle, 120);
  const cleanCarrier = cleanText(carrier, 120);
  const cleanTracking = cleanText(trackingNumber, 120);
  const cleanTrackingUrl = normalizeTrackingUrl(trackingUrl);

  if (deliveryMode === 'local') {
    if (!driverName) throw httpError(422, 'Para un despacho local indica el nombre del motorizado.');
    if (!driverPhone || !isValidPhone(driverPhone)) {
      throw httpError(422, 'Para un despacho local indica un teléfono válido del motorizado.');
    }
  } else {
    if (!cleanCarrier) throw httpError(422, 'Para un despacho nacional indica la transportadora (Zoom, MRW, Tealca...).');
    if (!cleanTracking) throw httpError(422, 'Para un despacho nacional indica el número de guía.');
  }

  const actor = cleanText(by, 60) || 'human';
  const now = new Date();
  const dispatchNote = cleanText(note, 500) || 'Pedido despachado.';

  order.status = 'despachado';
  order.dispatchedAt = now;
  if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
  order.statusHistory.push({ status: 'despachado', at: now, by: actor, note: dispatchNote });

  order.shipment = {
    mode: deliveryMode,
    carrier: deliveryMode === 'local' ? cleanCarrier || 'Motorizado local' : cleanCarrier,
    driver: { name: driverName, phone: driverPhone, vehicle },
    trackingNumber: cleanTracking,
    trackingUrl: cleanTrackingUrl,
    status: 'asignado',
    assignedAt: now,
    pickedUpAt: null,
    deliveredAt: null,
    events: [{ status: 'asignado', at: now, by: actor, note: dispatchNote }],
    notes: cleanText(note, 1000),
  };

  await order.save();
  await pushTimelineForOrder({
    ownerId,
    order,
    text: `Pedido ${order.orderNumber} despachado (${order.shipment.carrier}).`,
    by: actor,
  });
  return order;
};

const orderTargetForShipment = {
  en_ruta: 'en_ruta',
  en_transito: 'en_transito',
  entregado: 'entregado',
  devuelto: 'devuelto',
  cancelado: 'cancelado',
};

export const addShipmentEvent = async ({
  ownerId,
  orderId,
  status,
  note = '',
  by = 'human',
  carrier,
  trackingNumber,
  trackingUrl,
} = {}) => {
  const order = await findOrder(ownerId, orderId);
  if (!order.dispatchedAt || !order.shipment) {
    throw httpError(409, 'El pedido aún no ha sido despachado.');
  }

  const target = String(status || '').trim();
  if (!SHIPMENT_STATUSES.includes(target)) {
    throw httpError(422, `Estado de envío inválido. Usa uno de: ${SHIPMENT_STATUSES.join(', ')}.`);
  }
  const current = order.shipment.status || 'pendiente';
  if (current === target) {
    throw httpError(409, `El envío ya está en estado "${target}".`);
  }
  if (!canTransitionShipmentStatus(current, target)) {
    const allowed = SHIPMENT_STATUSES.filter((s) => canTransitionShipmentStatus(current, s));
    throw httpError(
      409,
      `No se puede cambiar el envío de "${current}" a "${target}". Estados permitidos: ${allowed.join(', ') || 'ninguno'}.`
    );
  }

  if (carrier !== undefined) order.shipment.carrier = cleanText(carrier, 120);
  if (trackingNumber !== undefined) order.shipment.trackingNumber = cleanText(trackingNumber, 120);
  if (trackingUrl !== undefined) order.shipment.trackingUrl = normalizeTrackingUrl(trackingUrl);

  const desiredOrderStatus = orderTargetForShipment[target] || null;
  if (desiredOrderStatus && order.status !== desiredOrderStatus) {
    if (!canTransitionOrderStatus(order.status, desiredOrderStatus)) {
      throw httpError(
        409,
        `El envío no puede pasar a "${target}" porque el pedido está en estado "${order.status}".`
      );
    }
  }

  const actor = cleanText(by, 60) || 'human';
  const now = new Date();
  const cleanNote = cleanText(note, 500);
  const previousShipmentStatus = current;

  order.shipment.status = target;
  if (!Array.isArray(order.shipment.events)) order.shipment.events = [];
  order.shipment.events.push({ status: target, at: now, by: actor, note: cleanNote });
  if (target === 'recogido' && !order.shipment.pickedUpAt) order.shipment.pickedUpAt = now;
  if (target === 'entregado') order.shipment.deliveredAt = now;

  if (desiredOrderStatus && order.status !== desiredOrderStatus) {
    order.status = desiredOrderStatus;
    if (!Array.isArray(order.statusHistory)) order.statusHistory = [];
    order.statusHistory.push({
      status: desiredOrderStatus,
      at: now,
      by: actor,
      note: cleanNote || `Envío: ${previousShipmentStatus} → ${target}.`,
    });
    if (desiredOrderStatus === 'entregado') order.deliveredAt = now;
    if (desiredOrderStatus === 'cancelado') order.cancelledAt = now;
  }

  await order.save();
  await pushTimelineForOrder({
    ownerId,
    order,
    text: `Pedido ${order.orderNumber}: envío "${target}".`,
    by: actor,
  });
  if (['entregado', 'devuelto', 'cancelado'].includes(target)) {
    await refreshCustomerStats({ ownerId, order });
  }
  return order;
};

// ─── Tracking / stats ────────────────────────────────────────────────────────

/** Customer-facing tracking requires matching order number AND phone. */
export const trackOrder = async ({ ownerId, orderNumber, phone } = {}) => {
  requireOwner(ownerId);
  const cleanNumber = cleanText(orderNumber, 40).toUpperCase();
  if (!cleanNumber) throw httpError(422, 'El número de pedido es obligatorio.');
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedPhone || !isValidPhone(normalizedPhone)) {
    throw httpError(422, 'El teléfono es obligatorio y debe ser válido.');
  }

  const order = await Order.findOne({
    ownerId,
    orderNumber: cleanNumber,
    'customer.phone': normalizedPhone,
  }).lean();
  if (!order) throw httpError(404, 'Pedido no encontrado. Verifica el número de pedido y el teléfono.');

  return buildTrackingView(order);
};

/**
 * Public tracking by unguessable token (sent to the customer in WhatsApp).
 * Returns only the privacy-safe tracking view, never address/phone/prices.
 */
export const trackOrderByToken = async ({ token } = {}) => {
  const clean = cleanText(token, 80);
  if (!/^[a-f0-9]{16,80}$/i.test(clean)) {
    throw httpError(404, 'Enlace de seguimiento no válido.');
  }
  const order = await Order.findOne({ trackingToken: clean }).lean();
  if (!order) throw httpError(404, 'Enlace de seguimiento no válido.');
  return buildTrackingView(order);
};

export const getOrderStats = async ({ ownerId } = {}) => {
  requireOwner(ownerId);
  const [counts, activeCount, revenueOrders] = await Promise.all([
    Promise.all(ORDER_STATUSES.map((status) => Order.countDocuments({ ownerId, status }))),
    Order.countDocuments({
      ownerId,
      status: { $nin: ['entregado', 'cancelado', 'devuelto'] },
    }),
    Order.find({ ownerId, status: { $nin: EXCLUDED_FROM_STATS_STATUSES } }).select('total').lean(),
  ]);
  const byStatus = {};
  ORDER_STATUSES.forEach((status, index) => {
    byStatus[status] = counts[index];
  });
  const total = counts.reduce((sum, count) => sum + count, 0);
  let revenueCents = 0;
  for (const order of revenueOrders) revenueCents += Math.round((Number(order.total) || 0) * 100);
  return {
    total,
    active: activeCount,
    byStatus,
    revenue: roundMoney(revenueCents / 100),
  };
};
