/**
 * src/services/deliveryService.js
 * Configurable delivery zones per tenant (Maracaibo, San Francisco, Nacional...).
 * Default zones are created on demand with fee 0 and needsConfig=true so no
 * price is ever invented in code.
 */

import DeliveryZone from '../models/DeliveryZone.js';
import Order from '../models/Order.js';
import { httpError, escapeRegex, isObjectIdString } from '../utils/serviceErrors.js';
import {
  DEFAULT_ZONES,
  DELIVERY_TYPES,
  getDefaultZones,
  quoteDelivery,
  slugify,
} from '../utils/orderRules.js';

const requireOwner = (ownerId) => {
  if (!ownerId) throw httpError(400, 'Se requiere el negocio (ownerId) para operar zonas de entrega.');
};

const cleanText = (value, max = 500) => String(value ?? '').trim().slice(0, max);

const toBoolean = (value, field) => {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw httpError(422, `El campo ${field} debe ser verdadero o falso.`);
};

const toNonNegativeNumber = (value, field, { integer = false } = {}) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || (integer && !Number.isInteger(number))) {
    throw httpError(
      422,
      `${field} debe ser un número ${integer ? 'entero ' : ''}mayor o igual a 0.`
    );
  }
  return number;
};

const toStringArray = (value, field) => {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : null;
  if (!list) throw httpError(422, `${field} debe ser una lista de textos.`);
  const seen = new Set();
  const result = [];
  for (const item of list) {
    const clean = cleanText(item, 80);
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
    if (result.length >= 50) break;
  }
  return result;
};

const normalizeCurrency = (value) => {
  const currency = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw httpError(422, 'La moneda debe tener 3 letras, por ejemplo USD.');
  }
  return currency;
};

/**
 * Validates zone fields. partial=true keeps unspecified fields unchanged.
 * Exception: once the business edits any rate/coverage field, a seed zone stops
 * being marked needsConfig=true unless explicitly set.
 */
const normalizeZoneInput = (input = {}, { partial = false, existing = null } = {}) => {
  const updates = {};

  if (input.name !== undefined || !partial) {
    const name = cleanText(input.name, 120);
    if (!name) throw httpError(422, 'El nombre de la zona es obligatorio.');
    updates.name = name;
  }

  if (input.slug !== undefined || !partial || input.name !== undefined) {
    const source = input.slug !== undefined ? input.slug : updates.name || existing?.name || '';
    const slug = slugify(cleanText(source, 140));
    if (!slug) throw httpError(422, 'El identificador (slug) de la zona no es válido.');
    updates.slug = slug;
  }

  if (input.type !== undefined || !partial) {
    const type = cleanText(input.type || 'local', 20).toLowerCase();
    if (!DELIVERY_TYPES.includes(type)) {
      throw httpError(422, 'El tipo de zona debe ser "local" o "nacional".');
    }
    updates.type = type;
  }

  if (input.fee !== undefined || !partial) updates.fee = toNonNegativeNumber(input.fee ?? 0, 'fee');
  if (input.currency !== undefined || !partial) updates.currency = normalizeCurrency(input.currency ?? 'USD');

  if (input.freeFromAmount !== undefined || !partial) {
    const raw = input.freeFromAmount;
    updates.freeFromAmount = raw === null || raw === undefined || raw === ''
      ? null
      : toNonNegativeNumber(raw, 'freeFromAmount');
  }

  if (input.etaMinDays !== undefined || !partial) {
    updates.etaMinDays = toNonNegativeNumber(input.etaMinDays ?? 0, 'etaMinDays', { integer: true });
  }
  if (input.etaMaxDays !== undefined || !partial) {
    updates.etaMaxDays = toNonNegativeNumber(input.etaMaxDays ?? 0, 'etaMaxDays', { integer: true });
  }

  const nextEtaMin = updates.etaMinDays !== undefined ? updates.etaMinDays : existing?.etaMinDays ?? 0;
  const nextEtaMax = updates.etaMaxDays !== undefined ? updates.etaMaxDays : existing?.etaMaxDays ?? 0;
  if (nextEtaMax < nextEtaMin) {
    throw httpError(422, 'etaMaxDays no puede ser menor que etaMinDays.');
  }

  if (input.coverage !== undefined) updates.coverage = cleanText(input.coverage, 500);
  else if (!partial) updates.coverage = '';

  if (input.municipalities !== undefined) updates.municipalities = toStringArray(input.municipalities, 'municipalities');
  else if (!partial) updates.municipalities = [];

  if (input.carriers !== undefined) updates.carriers = toStringArray(input.carriers, 'carriers');
  else if (!partial) updates.carriers = [];

  if (input.notes !== undefined) updates.notes = cleanText(input.notes, 1000);
  else if (!partial) updates.notes = '';

  if (input.sortOrder !== undefined) {
    const sortOrder = Number(input.sortOrder);
    if (!Number.isFinite(sortOrder)) throw httpError(422, 'sortOrder debe ser un número.');
    updates.sortOrder = sortOrder;
  } else if (!partial) updates.sortOrder = 0;

  if (input.active !== undefined) updates.active = toBoolean(input.active, 'active');
  else if (!partial) updates.active = true;

  if (input.needsConfig !== undefined) {
    updates.needsConfig = toBoolean(input.needsConfig, 'needsConfig');
  } else if (!partial) {
    updates.needsConfig = false;
  } else {
    const configFields = [
      'fee',
      'freeFromAmount',
      'etaMinDays',
      'etaMaxDays',
      'coverage',
      'carriers',
      'municipalities',
      'type',
      'currency',
    ];
    if (configFields.some((field) => input[field] !== undefined)) updates.needsConfig = false;
  }

  return updates;
};

const duplicateSlugError = () =>
  httpError(409, 'Ya existe una zona de entrega con ese identificador (slug) en este negocio.');

/** Creates the default zones that do not exist yet and returns all tenant zones. */
export const ensureDefaultZones = async (ownerId) => {
  requireOwner(ownerId);
  const defaults = getDefaultZones();
  await DeliveryZone.bulkWrite(
    defaults.map((zone) => ({
      updateOne: {
        filter: { ownerId, slug: zone.slug },
        update: { $setOnInsert: { ...zone, ownerId } },
        upsert: true,
      },
    }))
  );
  return DeliveryZone.find({ ownerId }).sort({ sortOrder: 1, createdAt: 1 }).lean();
};

export const listZones = async ({ ownerId, includeInactive = false } = {}) => {
  const zones = await ensureDefaultZones(ownerId);
  return includeInactive ? zones : zones.filter((zone) => zone.active !== false);
};

export const getZone = async ({ ownerId, zoneId } = {}) => {
  requireOwner(ownerId);
  if (!isObjectIdString(String(zoneId || ''))) throw httpError(404, 'Zona de entrega no encontrada.');
  const zone = await DeliveryZone.findOne({ _id: zoneId, ownerId });
  if (!zone) throw httpError(404, 'Zona de entrega no encontrada.');
  return zone;
};

/**
 * Resolves an active zone by id, slug or name for the active tenant.
 * Accepts ObjectId values as well as plain strings (Mongoose casts).
 */
export const resolveZone = async ({
  ownerId,
  zoneId = null,
  zoneSlug = '',
  zoneName = '',
  activeOnly = true,
} = {}) => {
  requireOwner(ownerId);
  const filter = { ownerId };
  if (activeOnly) filter.active = true;

  if (zoneId) {
    if (!isObjectIdString(String(zoneId))) throw httpError(422, 'El identificador de zona no es válido.');
    filter._id = zoneId;
  } else if (cleanText(zoneSlug, 140)) {
    await ensureDefaultZones(ownerId);
    filter.slug = slugify(zoneSlug);
  } else if (cleanText(zoneName, 140)) {
    await ensureDefaultZones(ownerId);
    filter.name = new RegExp(`^${escapeRegex(cleanText(zoneName, 140))}$`, 'i');
  } else {
    throw httpError(422, 'Debes indicar la zona de entrega (zoneId, zoneSlug o zoneName).');
  }

  const zone = await DeliveryZone.findOne(filter);
  if (!zone) throw httpError(422, 'Zona de entrega no encontrada o inactiva.');
  return zone;
};

export const quoteDeliveryFor = async ({
  ownerId,
  zoneId = null,
  zoneSlug = '',
  zoneName = '',
  subtotal = 0,
} = {}) => {
  const zone = await resolveZone({ ownerId, zoneId, zoneSlug, zoneName });
  const amount = Number(subtotal);
  if (!Number.isFinite(amount) || amount < 0) {
    throw httpError(422, 'El subtotal para cotizar debe ser un número mayor o igual a 0.');
  }
  return quoteDelivery(zone, amount);
};

export const createZone = async ({ ownerId, input = {} } = {}) => {
  requireOwner(ownerId);
  const fields = normalizeZoneInput(input, { partial: false });
  const existing = await DeliveryZone.findOne({ ownerId, slug: fields.slug });
  if (existing) throw duplicateSlugError();

  try {
    return await DeliveryZone.create({ ownerId, ...fields });
  } catch (error) {
    if (error?.code === 11000) throw duplicateSlugError();
    throw error;
  }
};

export const updateZone = async ({ ownerId, zoneId, updates: input = {} } = {}) => {
  const zone = await getZone({ ownerId, zoneId });
  const updates = normalizeZoneInput(input, { partial: true, existing: zone });

  if (updates.slug && updates.slug !== zone.slug) {
    const duplicate = await DeliveryZone.findOne({
      ownerId,
      slug: updates.slug,
      _id: { $ne: zone._id },
    });
    if (duplicate) throw duplicateSlugError();
  }

  Object.assign(zone, updates);
  try {
    await zone.save();
  } catch (error) {
    if (error?.code === 11000) throw duplicateSlugError();
    throw error;
  }
  return zone;
};

export const deleteZone = async ({ ownerId, zoneId } = {}) => {
  const zone = await getZone({ ownerId, zoneId });
  const openOrders = await Order.countDocuments({
    ownerId,
    zoneId: zone._id,
    status: { $nin: ['entregado', 'cancelado', 'devuelto'] },
  });
  if (openOrders > 0) {
    throw httpError(
      409,
      'No se puede eliminar la zona porque tiene pedidos abiertos. Desactívala en su lugar.'
    );
  }
  await zone.deleteOne();
  return { deleted: true };
};

export const DELIVERY_ZONE_DEFAULTS = DEFAULT_ZONES;
