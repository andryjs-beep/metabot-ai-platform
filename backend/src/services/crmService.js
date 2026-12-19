/**
 * src/services/crmService.js
 * Tenant-scoped CRM: customers, lead pipeline, notes/timeline and metrics.
 * Every query filters by ownerId; callers must pass the authenticated tenant.
 */

import Customer from '../models/Customer.js';
import Order from '../models/Order.js';
import { httpError, escapeRegex, isObjectIdString } from '../utils/serviceErrors.js';
import {
  LEAD_STAGES,
  isLeadStage,
  normalizeLeadStage,
  normalizePhone,
  isValidPhone,
  normalizeEmail,
  isValidEmail,
  normalizeDocType,
  normalizeChannels,
  mergeChannels,
} from '../utils/crmRules.js';
import { EXCLUDED_FROM_STATS_STATUSES, roundMoney } from '../utils/orderRules.js';

const TIMELINE_TYPES = ['nota', 'etapa', 'pedido', 'mensaje', 'sistema'];

const requireOwner = (ownerId) => {
  if (!ownerId) throw httpError(400, 'Se requiere el negocio (ownerId) para operar el CRM.');
};

const cleanText = (value, max = 2000) => String(value ?? '').trim().slice(0, max);

const sanitizeTags = (tags) => {
  const raw = Array.isArray(tags)
    ? tags
    : typeof tags === 'string'
      ? tags.split(',')
      : [];
  const seen = new Set();
  const result = [];
  for (const item of raw) {
    const tag = cleanText(item, 40);
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    result.push(tag);
    if (result.length >= 30) break;
  }
  return result;
};

/**
 * Validates and normalizes customer fields.
 * partial=false requires a name (create). partial=true only touches provided fields.
 */
const normalizeCustomerFields = (input = {}, { partial = false } = {}) => {
  const updates = {};

  if (input.name !== undefined) {
    const name = cleanText(input.name, 160);
    if (!name) throw httpError(422, 'El nombre del cliente es obligatorio.');
    updates.name = name;
  } else if (!partial) {
    throw httpError(422, 'El nombre del cliente es obligatorio.');
  }

  if (input.phone !== undefined) {
    const phone = normalizePhone(input.phone);
    if (phone && !isValidPhone(phone)) {
      throw httpError(422, 'El teléfono del cliente no es válido. Usa entre 7 y 15 dígitos.');
    }
    updates.phone = phone;
  }

  if (input.phoneAlt !== undefined) {
    const phoneAlt = normalizePhone(input.phoneAlt);
    if (phoneAlt && !isValidPhone(phoneAlt)) {
      throw httpError(422, 'El teléfono alternativo no es válido.');
    }
    updates.phoneAlt = phoneAlt;
  }

  if (input.email !== undefined) {
    const email = normalizeEmail(input.email);
    if (email && !isValidEmail(email)) {
      throw httpError(422, 'El correo del cliente no es válido.');
    }
    updates.email = email;
  }

  if (input.docType !== undefined) {
    const raw = cleanText(input.docType, 20);
    const docType = normalizeDocType(raw);
    if (raw && !docType) {
      throw httpError(422, 'Tipo de documento inválido. Usa cedula, rif, pasaporte u otro.');
    }
    updates.docType = docType;
  }

  if (input.docId !== undefined) updates.docId = cleanText(input.docId, 40);

  if (input.leadStage !== undefined) {
    const stage = normalizeLeadStage(input.leadStage);
    if (!stage) {
      throw httpError(422, `Etapa inválida. Usa una de: ${LEAD_STAGES.join(', ')}.`);
    }
    updates.leadStage = stage;
  }

  if (input.source !== undefined) updates.source = cleanText(input.source, 60) || 'manual';
  if (input.tags !== undefined) updates.tags = sanitizeTags(input.tags);
  if (input.notes !== undefined) updates.notes = cleanText(input.notes, 4000);

  return updates;
};

const findDuplicate = async ({ ownerId, phone, email, excludeId = null }) => {
  const or = [];
  if (phone) or.push({ phone });
  if (email) or.push({ email });
  if (!or.length) return null;
  const filter = { ownerId, $or: or };
  if (excludeId) filter._id = { $ne: excludeId };
  return Customer.findOne(filter);
};

const duplicateError = (duplicate, phone, email) => {
  if (duplicate?.phone && phone && duplicate.phone === phone) {
    return httpError(409, 'Ya existe un cliente con ese teléfono.');
  }
  if (duplicate?.email && email && duplicate.email === email) {
    return httpError(409, 'Ya existe un cliente con ese correo.');
  }
  return httpError(409, 'Ya existe un cliente con ese teléfono o correo.');
};

export const listCustomers = async ({
  ownerId,
  search = '',
  leadStage = '',
  channel = '',
  tag = '',
  page = 1,
  limit = 20,
} = {}) => {
  requireOwner(ownerId);
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20));
  const filter = { ownerId };

  if (leadStage) {
    const stage = normalizeLeadStage(leadStage);
    if (!stage) throw httpError(422, `Etapa inválida. Usa una de: ${LEAD_STAGES.join(', ')}.`);
    filter.leadStage = stage;
  }
  if (channel) filter['channels.platform'] = String(channel).trim().toLowerCase();
  if (tag) filter.tags = cleanText(tag, 40);

  const term = cleanText(search, 120);
  if (term) {
    const rx = new RegExp(escapeRegex(term), 'i');
    const phoneDigits = normalizePhone(term);
    const or = [{ name: rx }, { email: rx }, { docId: rx }];
    if (phoneDigits) or.push({ phone: new RegExp(escapeRegex(phoneDigits), 'i') });
    filter.$or = or;
  }

  const [customers, total] = await Promise.all([
    Customer.find(filter).sort({ updatedAt: -1, createdAt: -1 }).skip((safePage - 1) * safeLimit).limit(safeLimit).lean(),
    Customer.countDocuments(filter),
  ]);

  return {
    data: customers,
    pagination: { page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) },
  };
};

export const getCustomer = async ({ ownerId, customerId }) => {
  requireOwner(ownerId);
  if (!isObjectIdString(String(customerId || ''))) throw httpError(404, 'Cliente no encontrado.');
  const customer = await Customer.findOne({ _id: customerId, ownerId });
  if (!customer) throw httpError(404, 'Cliente no encontrado.');
  return customer;
};

export const createCustomer = async ({ ownerId, input = {}, actor = 'human' } = {}) => {
  requireOwner(ownerId);
  const fields = normalizeCustomerFields(input, { partial: false });
  const channels = normalizeChannels(input.channels);
  if (channels.length) fields.channels = channels;

  const duplicate = await findDuplicate({ ownerId, phone: fields.phone, email: fields.email });
  if (duplicate) throw duplicateError(duplicate, fields.phone, fields.email);

  const createdBy = actor === 'bot' ? 'bot' : actor === 'api' ? 'api' : 'human';
  const doc = {
    ownerId,
    ...fields,
    source: fields.source || 'manual',
    createdBy,
    timeline: [
      {
        type: 'sistema',
        text: 'Cliente creado en el CRM.',
        at: new Date(),
        by: createdBy,
      },
    ],
  };

  try {
    return await Customer.create(doc);
  } catch (error) {
    if (error?.code === 11000) throw duplicateError(null, fields.phone, fields.email);
    throw error;
  }
};

export const updateCustomer = async ({
  ownerId,
  customerId,
  updates: input = {},
  actor = 'human',
} = {}) => {
  const customer = await getCustomer({ ownerId, customerId });
  const updates = normalizeCustomerFields(input, { partial: true });

  if (input.channels !== undefined) {
    const incoming = normalizeChannels(input.channels);
    updates.channels = mergeChannels(customer.channels, incoming);
  }

  if (updates.phone !== undefined || updates.email !== undefined) {
    const nextPhone = updates.phone !== undefined ? updates.phone : customer.phone;
    const nextEmail = updates.email !== undefined ? updates.email : customer.email;
    const duplicate = await findDuplicate({
      ownerId,
      phone: updates.phone !== undefined ? nextPhone : '',
      email: updates.email !== undefined ? nextEmail : '',
      excludeId: customer._id,
    });
    if (duplicate) throw duplicateError(duplicate, nextPhone, nextEmail);
  }

  const previousStage = customer.leadStage;
  Object.assign(customer, updates);

  if (updates.leadStage && updates.leadStage !== previousStage) {
    customer.timeline.push({
      type: 'etapa',
      text: `Etapa cambiada de "${previousStage}" a "${updates.leadStage}".`,
      at: new Date(),
      by: cleanText(actor, 60) || 'human',
    });
  }

  try {
    await customer.save();
  } catch (error) {
    if (error?.code === 11000) throw duplicateError(null, updates.phone, updates.email);
    throw error;
  }
  return customer;
};

export const addCustomerNote = async ({
  ownerId,
  customerId,
  text,
  by = 'human',
} = {}) => {
  const customer = await getCustomer({ ownerId, customerId });
  const clean = cleanText(text, 2000);
  if (!clean) throw httpError(422, 'La nota no puede estar vacía.');
  customer.timeline.push({ type: 'nota', text: clean, at: new Date(), by: cleanText(by, 60) || 'human' });
  await customer.save();
  return customer;
};

export const addTimelineEvent = async ({
  ownerId,
  customerId,
  type = 'sistema',
  text,
  by = 'human',
  refId = null,
} = {}) => {
  if (!ownerId || !isObjectIdString(String(customerId || ''))) return null;
  const clean = cleanText(text, 2000);
  if (!clean) return null;
  const safeType = TIMELINE_TYPES.includes(type) ? type : 'sistema';
  return Customer.updateOne(
    { _id: customerId, ownerId },
    {
      $push: {
        timeline: {
          $each: [{ type: safeType, text: clean, at: new Date(), by: cleanText(by, 60) || 'human', refId }],
          $slice: -250,
        },
      },
    }
  );
};

export const deleteCustomer = async ({ ownerId, customerId } = {}) => {
  const customer = await getCustomer({ ownerId, customerId });
  const ordersCount = await Order.countDocuments({ ownerId, customerId: customer._id });
  if (ordersCount > 0) {
    throw httpError(
      409,
      'No se puede eliminar un cliente con pedidos registrados. Puedes marcarlo como "perdido" o agregar una nota.'
    );
  }
  await customer.deleteOne();
  return { deleted: true };
};

export const recomputeCustomerStats = async ({ ownerId, customerId } = {}) => {
  if (!ownerId || !isObjectIdString(String(customerId || ''))) return null;
  const orders = await Order.find({
    ownerId,
    customerId,
    status: { $nin: EXCLUDED_FROM_STATS_STATUSES },
  })
    .select('total createdAt')
    .lean();

  let totalCents = 0;
  let lastOrderAt = null;
  for (const order of orders) {
    totalCents += Math.round((Number(order.total) || 0) * 100);
    const date = order.createdAt ? new Date(order.createdAt) : null;
    if (date && (!lastOrderAt || date > lastOrderAt)) lastOrderAt = date;
  }

  const stats = {
    ordersCount: orders.length,
    totalSpent: roundMoney(totalCents / 100),
    lastOrderAt,
  };
  await Customer.updateOne({ _id: customerId, ownerId }, { $set: stats });
  return stats;
};

export const getCustomerOrders = async ({ ownerId, customerId, limit = 50 } = {}) => {
  const customer = await getCustomer({ ownerId, customerId });
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 50));
  return Order.find({ ownerId, customerId: customer._id })
    .sort({ createdAt: -1 })
    .limit(safeLimit)
    .lean();
};

/**
 * Creates or updates a customer from an order/chat identity.
 * Existing records are matched by explicit id, phone, email or channel identity.
 * Non-empty incoming fields update the existing record; channels are merged.
 */
export const upsertCustomer = async ({
  ownerId,
  customerId = null,
  input = {},
  channel = null,
  channels = [],
  actor = 'human',
  timelineEvent = null,
} = {}) => {
  requireOwner(ownerId);
  const extraChannels = [
    ...(Array.isArray(channels) ? channels : []),
    ...(channel ? [channel] : []),
    ...(Array.isArray(input.channels) ? input.channels : []),
  ];
  const incomingChannels = normalizeChannels(extraChannels);

  const phone = input.phone !== undefined ? normalizePhone(input.phone) : '';
  if (input.phone !== undefined && phone && !isValidPhone(phone)) {
    throw httpError(422, 'El teléfono del cliente no es válido.');
  }
  const email = input.email !== undefined ? normalizeEmail(input.email) : '';
  if (input.email !== undefined && email && !isValidEmail(email)) {
    throw httpError(422, 'El correo del cliente no es válido.');
  }
  const name = cleanText(input.name, 160);

  let existing = null;
  if (customerId && isObjectIdString(String(customerId))) {
    existing = await Customer.findOne({ _id: customerId, ownerId });
    if (!existing) throw httpError(404, 'Cliente no encontrado.');
  }

  if (!existing) {
    const or = [];
    if (phone && isValidPhone(phone)) or.push({ phone });
    if (email && isValidEmail(email)) or.push({ email });
    for (const ch of incomingChannels) {
      or.push({ channels: { $elemMatch: { platform: ch.platform, userId: ch.userId } } });
    }
    if (or.length) existing = await Customer.findOne({ ownerId, $or: or });
  }

  const by = actor === 'bot' ? 'bot' : actor === 'api' ? 'api' : 'human';
  const event = timelineEvent && cleanText(timelineEvent.text, 2000)
    ? {
        type: TIMELINE_TYPES.includes(timelineEvent.type) ? timelineEvent.type : 'sistema',
        text: cleanText(timelineEvent.text, 2000),
        at: new Date(),
        by,
        refId: timelineEvent.refId || null,
      }
    : null;

  if (existing) {
    if (name) existing.name = name;
    if (phone && isValidPhone(phone)) existing.phone = phone;
    if (input.phoneAlt !== undefined) {
      const phoneAlt = normalizePhone(input.phoneAlt);
      if (phoneAlt && isValidPhone(phoneAlt)) existing.phoneAlt = phoneAlt;
    }
    if (email && isValidEmail(email)) existing.email = email;
    if (input.docType !== undefined) {
      const rawDocType = cleanText(input.docType, 20);
      const docType = normalizeDocType(rawDocType);
      if (rawDocType && !docType) throw httpError(422, 'Tipo de documento inválido.');
      if (docType) existing.docType = docType;
    }
    if (input.docId !== undefined && cleanText(input.docId, 40)) {
      existing.docId = cleanText(input.docId, 40);
    }
    if (input.leadStage !== undefined) {
      const stage = normalizeLeadStage(input.leadStage);
      if (!stage) throw httpError(422, 'Etapa de cliente inválida.');
      existing.leadStage = stage;
    }
    if (input.tags !== undefined) existing.tags = sanitizeTags([...(existing.tags || []), ...sanitizeTags(input.tags)]);
    if (incomingChannels.length) existing.channels = mergeChannels(existing.channels, incomingChannels);
    if (event) existing.timeline.push(event);

    try {
      await existing.save();
    } catch (error) {
      if (error?.code === 11000) throw duplicateError(null, existing.phone, existing.email);
      throw error;
    }
    return existing;
  }

  const doc = {
    ownerId,
    name: name || incomingChannels[0]?.username || 'Cliente',
    phone: phone && isValidPhone(phone) ? phone : '',
    phoneAlt: input.phoneAlt !== undefined ? normalizePhone(input.phoneAlt) : '',
    email: email && isValidEmail(email) ? email : '',
    docType: normalizeDocType(input.docType),
    docId: cleanText(input.docId, 40),
    channels: incomingChannels,
    leadStage: (() => {
      if (input.leadStage === undefined) return 'nuevo';
      const stage = normalizeLeadStage(input.leadStage);
      if (!stage) throw httpError(422, 'Etapa de cliente inválida.');
      return stage;
    })(),
    source: cleanText(input.source, 60) || channel?.platform || 'manual',
    tags: sanitizeTags(input.tags),
    notes: cleanText(input.notes, 4000),
    createdBy: by,
    timeline: [
      { type: 'sistema', text: 'Cliente creado automáticamente.', at: new Date(), by },
      ...(event ? [event] : []),
    ],
  };

  try {
    return await Customer.create(doc);
  } catch (error) {
    if (error?.code === 11000) throw duplicateError(null, phone, email);
    throw error;
  }
};

export const getCrmStats = async ({ ownerId } = {}) => {
  requireOwner(ownerId);
  const counts = await Promise.all(
    LEAD_STAGES.map((stage) => Customer.countDocuments({ ownerId, leadStage: stage }))
  );
  const byStage = {};
  LEAD_STAGES.forEach((stage, index) => {
    byStage[stage] = counts[index];
  });
  const total = counts.reduce((sum, count) => sum + count, 0);
  const won = byStage.ganado;
  return {
    total,
    byStage,
    won,
    conversionRate: total ? Math.round((won / total) * 10000) / 100 : 0,
  };
};
