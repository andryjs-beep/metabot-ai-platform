/**
 * Pure business rules for orders, deliveries and shipments (no database access).
 * Keeping these functions pure makes totals, status transitions and dispatch
 * rules easy to test without MongoDB.
 */

export const ORDER_STATUSES = [
  'nuevo',
  'confirmado',
  'en_preparacion',
  'listo',
  'despachado',
  'en_transito',
  'en_ruta',
  'entregado',
  'cancelado',
  'devuelto',
];

export const PAYMENT_STATUSES = ['pendiente', 'pagado', 'contraentrega', 'rechazado'];

export const SHIPMENT_STATUSES = [
  'pendiente',
  'asignado',
  'recogido',
  'en_ruta',
  'en_transito',
  'entregado',
  'novedad',
  'devuelto',
  'cancelado',
];

export const DELIVERY_TYPES = ['local', 'nacional'];

export const ORDER_CHANNELS = ['instagram', 'facebook', 'whatsapp', 'web', 'manual', 'api'];

export const FINAL_ORDER_STATUSES = ['entregado', 'cancelado', 'devuelto'];

/** Statuses that do NOT count as sales in customer/order statistics. */
export const EXCLUDED_FROM_STATS_STATUSES = ['cancelado', 'devuelto'];

/** Allowed status changes for an order. Same-status is rejected separately. */
export const ORDER_STATUS_TRANSITIONS = {
  nuevo: ['confirmado', 'cancelado'],
  confirmado: ['en_preparacion', 'cancelado'],
  en_preparacion: ['listo', 'cancelado'],
  listo: ['despachado', 'entregado', 'cancelado'], // entregado from listo = pickup at store
  despachado: ['en_transito', 'en_ruta', 'entregado', 'devuelto', 'cancelado'],
  en_transito: ['entregado', 'devuelto'],
  en_ruta: ['entregado', 'devuelto'],
  entregado: [],
  cancelado: [],
  devuelto: [],
};

/** Allowed status changes for the embedded shipment (dispatch/tracking). */
export const SHIPMENT_STATUS_TRANSITIONS = {
  pendiente: ['asignado', 'recogido', 'cancelado'],
  asignado: ['recogido', 'en_ruta', 'en_transito', 'entregado', 'novedad', 'cancelado'],
  recogido: ['en_ruta', 'en_transito', 'entregado', 'novedad', 'devuelto'],
  en_ruta: ['entregado', 'novedad', 'devuelto'],
  en_transito: ['entregado', 'novedad', 'devuelto'],
  entregado: [],
  novedad: ['en_ruta', 'en_transito', 'entregado', 'devuelto'],
  devuelto: [],
  cancelado: [],
};

/**
 * Default delivery zones created on demand for every tenant. Fees start at 0
 * and needsConfig=true until the business sets its real rates in the dashboard.
 */
export const DEFAULT_ZONES = [
  {
    slug: 'maracaibo',
    name: 'Maracaibo',
    type: 'local',
    fee: 0,
    currency: 'USD',
    freeFromAmount: null,
    etaMinDays: 0,
    etaMaxDays: 1,
    coverage: 'Municipio Maracaibo, estado Zulia (sectores y parroquias por confirmar)',
    carriers: [],
    needsConfig: true,
    active: true,
    sortOrder: 1,
  },
  {
    slug: 'san-francisco',
    name: 'San Francisco',
    type: 'local',
    fee: 0,
    currency: 'USD',
    freeFromAmount: null,
    etaMinDays: 0,
    etaMaxDays: 1,
    coverage: 'Municipio San Francisco, estado Zulia (sectores por confirmar)',
    carriers: [],
    needsConfig: true,
    active: true,
    sortOrder: 2,
  },
  {
    slug: 'nacional',
    name: 'Nacional',
    type: 'nacional',
    fee: 0,
    currency: 'USD',
    freeFromAmount: null,
    etaMinDays: 2,
    etaMaxDays: 5,
    coverage: 'Toda Venezuela',
    carriers: ['Zoom', 'MRW', 'Tealca'],
    needsConfig: true,
    active: true,
    sortOrder: 3,
  },
];

/** Fresh copy so callers cannot mutate the defaults. */
export const getDefaultZones = () =>
  DEFAULT_ZONES.map((zone) => ({ ...zone, carriers: [...zone.carriers] }));

// ─── Money helpers (integer cents avoid floating point drift) ────────────────

export const toCents = (value) => Math.round((Number(value) + Number.EPSILON) * 100);

export const fromCents = (cents) => Math.round(Number(cents)) / 100;

export const roundMoney = (value) => fromCents(toCents(value));

export const computeLineTotal = (quantity, unitPrice) =>
  fromCents(toCents(unitPrice) * Number(quantity));

/**
 * Computes subtotal, delivery fee and total from validated items.
 * Free shipping applies when the subtotal reaches freeFromAmount.
 */
export const computeOrderTotals = ({ items = [], deliveryFee = 0, freeFromAmount = null } = {}) => {
  if (!Array.isArray(items)) throw new TypeError('items debe ser un arreglo.');
  let subtotalCents = 0;
  for (const item of items) {
    const quantity = Number(item?.quantity);
    const unitPrice = Number(item?.unitPrice);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new TypeError('Cada ítem debe tener una cantidad entera mayor a cero.');
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      throw new TypeError('Cada ítem debe tener un precio unitario válido.');
    }
    subtotalCents += toCents(unitPrice) * quantity;
  }

  let feeCents = Math.max(0, toCents(deliveryFee));
  const threshold = freeFromAmount === null || freeFromAmount === undefined || freeFromAmount === ''
    ? null
    : Number(freeFromAmount);
  const freeShippingApplied =
    threshold !== null && Number.isFinite(threshold) && threshold >= 0 && subtotalCents >= toCents(threshold);
  if (freeShippingApplied) feeCents = 0;

  const subtotal = fromCents(subtotalCents);
  const deliveryFeeFinal = fromCents(feeCents);
  return {
    subtotal,
    deliveryFee: deliveryFeeFinal,
    total: fromCents(subtotalCents + feeCents),
    freeShippingApplied,
  };
};

/** Quotes delivery for a zone document/object at a given subtotal. */
export const quoteDelivery = (zone, subtotal = 0) => {
  const safeSubtotal = Math.max(0, Number.isFinite(Number(subtotal)) ? Number(subtotal) : 0);
  const totals = computeOrderTotals({
    items: [{ quantity: 1, unitPrice: safeSubtotal }],
    deliveryFee: zone?.fee ?? 0,
    freeFromAmount: zone?.freeFromAmount ?? null,
  });
  return {
    zoneId: String(zone?._id || zone?.id || ''),
    zoneName: zone?.name || '',
    zoneSlug: zone?.slug || '',
    deliveryType: zone?.type || 'local',
    subtotal: totals.subtotal,
    deliveryFee: totals.deliveryFee,
    total: totals.total,
    freeShippingApplied: totals.freeShippingApplied,
    currency: String(zone?.currency || 'USD').toUpperCase(),
    etaMinDays: Number(zone?.etaMinDays ?? 0),
    etaMaxDays: Number(zone?.etaMaxDays ?? 0),
    coverage: zone?.coverage || '',
    carriers: Array.isArray(zone?.carriers) ? zone.carriers : [],
    needsConfig: Boolean(zone?.needsConfig),
  };
};

// ─── Statuses ────────────────────────────────────────────────────────────────

export const canTransitionOrderStatus = (from, to) =>
  Boolean(ORDER_STATUS_TRANSITIONS[from]?.includes(to));

export const canTransitionShipmentStatus = (from, to) =>
  Boolean(SHIPMENT_STATUS_TRANSITIONS[from]?.includes(to));

export const formatOrderNumber = (sequence) => {
  const value = Number(sequence);
  if (!Number.isInteger(value) || value <= 0) {
    throw new TypeError('sequence debe ser un entero positivo.');
  }
  return `PED-${String(value).padStart(6, '0')}`;
};

export const slugify = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export const isHttpUrl = (value) => {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

/**
 * Minimal public tracking view: never expose address, phone, customer name or
 * payment details. Only the order number, status and shipping milestones.
 */
export const buildTrackingView = (orderDoc) => {
  const order = typeof orderDoc?.toObject === 'function' ? orderDoc.toObject() : orderDoc || {};
  const shipment = order.shipment || {};
  const events = Array.isArray(shipment.events) ? shipment.events : [];
  const last = events.length ? events[events.length - 1] : null;
  return {
    orderNumber: order.orderNumber || '',
    status: order.status || 'nuevo',
    deliveryType: order.deliveryType || 'local',
    zoneName: order.zoneName || '',
    shipmentStatus: shipment.status || 'pendiente',
    carrier: shipment.carrier || '',
    trackingNumber: shipment.trackingNumber || '',
    trackingUrl: shipment.trackingUrl || '',
    lastEvent: last
      ? { status: last.status || '', at: last.at || null, note: last.note || '' }
      : null,
    dispatchedAt: order.dispatchedAt || null,
    deliveredAt: order.deliveredAt || null,
    updatedAt: order.updatedAt || null,
  };
};
