/**
 * src/services/leadOrderService.js
 * Progressive CRM lead-form extraction & automatic Order creation from DMs.
 * Enforces:
 * - Local (Maracaibo / San Francisco): requires Google Maps pin URL.
 * - National (rest of Venezuela): requires carrier (MRW, TEALCA, ZOOM, DOMESA, etc.).
 * - Required customer fields: product, name, phone, cedula.
 */

import Product from '../models/Product.js';
import Conversation from '../models/Conversation.js';
import { upsertCustomer } from './crmService.js';
import { createOrder } from './orderService.js';

const MAPS_URL_REGEX = /(https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.com\/maps)[^\s]+)/i;
const PHONE_REGEX = /(?:\+?58[\s-]?)?(0?4(?:12|14|24|16|26)[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2})/i;
const CEDULA_KEYWORD_REGEX = /(?:c[eé]dula|ci|c\.i\.|v-|e-)\s*:?\s*([VEve]?-?\s*[\d.]{6,11})/i;
const CEDULA_PLAIN_REGEX = /\b([VEve]?-?\d{1,2}\.?\d{3}\.?\d{3})\b/;

const CARRIERS = ['MRW', 'TEALCA', 'ZOOM', 'DOMESA', 'LIBERTY'];
const LOCAL_CITIES = ['maracaibo', 'san francisco'];
const NATIONAL_CITIES = [
  'caracas', 'valencia', 'barquisimeto', 'maracay', 'barinas', 'merida', 'mérida',
  'san cristobal', 'san cristóbal', 'puerto la cruz', 'lecheria', 'lechería',
  'maturin', 'maturín', 'ciudad guayana', 'puerto ordaz', 'san felix', 'san félix',
  'cumana', 'cumaná', 'coro', 'punto fijo', 'cabimas', 'ciudad ojeda', 'valera',
  'trujillo', 'guanare', 'acarigua', 'araure', 'san felipe', 'los teques',
  'guarenas', 'guatire', 'charallave', 'porlamar', 'margarita', 'el tigre',
  'anaco', 'upata', 'san fernando', 'calabozo', 'san juan de los morros', 'barcelona',
  'turmero', 'cagua', 'la victoria', 'carupano', 'carúpano', 'tovar', 'el vigia', 'el vigía',
];

const STOPWORDS = new Set(['el', 'la', 'los', 'las', 'un', 'una', 'de', 'del', 'para', 'con', 'por', 'en', 'y', 'o', 'quiero', 'me', 'interesa', 'precio', 'tienes']);

/**
 * Extract structured lead/order fields from an incoming user message
 * and merge them into the existing leadForm without overwriting already-confirmed fields.
 */
export const extractLeadFieldsFromMessage = async (text = '', existing = {}, ownerId = null) => {
  const lead = { ...(existing || {}) };
  const lower = String(text || '').toLowerCase();

  // 1. Google Maps Pin
  const mapsMatch = String(text || '').match(MAPS_URL_REGEX);
  if (mapsMatch?.[1]) {
    lead.mapsUrl = mapsMatch[1].trim();
  }

  // 2. Phone number
  const phoneMatch = String(text || '').match(PHONE_REGEX);
  if (phoneMatch?.[1]) {
    lead.phone = phoneMatch[1].replace(/[\s-]/g, '');
  }

  // 3. Cédula (with keyword or standalone V-12345678 / 12.345.678 / 7-8 digits)
  const cedulaMatch =
    String(text || '').match(CEDULA_KEYWORD_REGEX) ||
    (!phoneMatch ? String(text || '').match(CEDULA_PLAIN_REGEX) : null);
  if (cedulaMatch?.[1]) {
    lead.cedula = cedulaMatch[1].replace(/[\s.]/g, '').toUpperCase();
  }

  // 4. Local vs National City & Carrier
  for (const c of LOCAL_CITIES) {
    if (lower.includes(c)) {
      lead.city = c.replace(/\b\w/g, (ch) => ch.toUpperCase());
      lead.deliveryScope = 'local';
      break;
    }
  }
  if (!lead.deliveryScope || lead.deliveryScope !== 'local') {
    for (const c of NATIONAL_CITIES) {
      if (lower.includes(c)) {
        lead.city = c.replace(/\b\w/g, (ch) => ch.toUpperCase());
        lead.deliveryScope = 'national';
        break;
      }
    }
  }

  for (const carrier of CARRIERS) {
    if (lower.includes(carrier.toLowerCase())) {
      lead.carrier = carrier;
      lead.deliveryScope = 'national';
      break;
    }
  }

  // 5. Match active product name (exact or token-based fuzzy match)
  if (ownerId) {
    const products = await Product.find({ ownerId, isActive: true }).select('_id name price currency').lean();
    const msgTokens = lower
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !STOPWORDS.has(t));

    let bestProduct = null;
    let bestScore = 0;

    for (const p of products) {
      if (!p.name) continue;
      const pLower = p.name.toLowerCase();
      if (lower.includes(pLower) || (msgTokens.length >= 2 && pLower.includes(msgTokens.join(' ')))) {
        bestProduct = p;
        bestScore = 999;
        break;
      }
      const pTokens = pLower
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
      const overlap = msgTokens.filter((t) => pTokens.includes(t)).length;
      if (overlap >= 2 && overlap > bestScore) {
        bestScore = overlap;
        bestProduct = p;
      }
    }

    if (bestProduct) {
      lead.productId = String(bestProduct._id);
      lead.productName = bestProduct.name;
      if (bestProduct.price) lead.productPrice = bestProduct.price;
    }
  }

  return lead;
};

/**
 * Sync conversation user + leadForm to CRM Customer and auto-create Order when complete.
 */
export const syncLeadAndMaybeCreateOrder = async ({
  ownerId,
  conversation,
  platform,
  userId,
  userName,
  msgText,
}) => {
  if (!ownerId || !conversation) return null;

  const existingLead = conversation.metadata?.leadForm || {};
  const lead = await extractLeadFieldsFromMessage(msgText, existingLead, ownerId);
  if (!lead.name && userName && userName !== 'Unknown User') {
    lead.name = userName;
  }
  if (platform === 'whatsapp' && !lead.phone && userId) {
    lead.phone = String(userId).replace(/[^\d+]/g, '');
  }

  conversation.metadata = {
    ...(conversation.metadata || {}),
    leadForm: lead,
  };
  if (typeof conversation.markModified === 'function') {
    conversation.markModified('metadata');
  }

  // Persist atomically to MongoDB (callers like instagramService/facebookService use updateOne, not save)
  if (conversation._id) {
    await Conversation.updateOne(
      { _id: conversation._id },
      {
        $set: {
          'metadata.leadForm': lead,
          ...(lead.orderCreated ? { crmStatus: 'interested' } : {}),
        },
      }
    );
  }

  // Upsert CRM Customer
  try {
    await upsertCustomer({
      ownerId,
      input: {
        name: lead.name || userName || `${platform} User`,
        phone: lead.phone || '',
        documentId: lead.cedula || '',
        city: lead.city || '',
        platform,
        externalId: userId,
        notes: lead.mapsUrl ? `Pin Google Maps: ${lead.mapsUrl}` : undefined,
      },
      actor: 'ai',
    });
  } catch (err) {
    console.warn('[CRM] upsertCustomer warning:', err.message);
  }

  // Check if all required fields for an Order are present and not already created
  const hasBase = Boolean(lead.productName && lead.name && lead.phone && lead.cedula);
  const hasLocalAddress = lead.deliveryScope === 'local' && Boolean(lead.mapsUrl);
  const hasNationalAddress = lead.deliveryScope === 'national' && Boolean(lead.carrier);
  const isReadyForOrder = hasBase && (hasLocalAddress || hasNationalAddress);

  if (isReadyForOrder && !lead.orderCreated) {
    try {
      const orderRes = await createOrder({
        ownerId,
        createdBy: 'ai',
        allowCustomItems: true,
        idempotencyKey: `dm-${conversation._id}-${lead.productName}`,
        input: {
          customerName: lead.name,
          customerPhone: lead.phone,
          customerDocument: lead.cedula,
          zoneName: lead.city || (lead.deliveryScope === 'national' ? 'Envío Nacional' : 'Local'),
          deliveryType: lead.deliveryScope === 'local' ? 'delivery' : 'shipping',
          deliveryAddress: lead.mapsUrl || `${lead.carrier} - ${lead.city || 'Venezuela'}`,
          notes: `Pedido automático desde ${platform.toUpperCase()} DM. Cédula: ${lead.cedula}${
            lead.carrier ? ` | Transportadora: ${lead.carrier}` : ''
          }${lead.mapsUrl ? ` | Pin: ${lead.mapsUrl}` : ''}`,
          items: [
            {
              ...(lead.productId ? { productId: lead.productId } : {}),
              name: lead.productName,
              quantity: Number(lead.quantity) || 1,
              unitPrice: Number(lead.productPrice) || 0,
            },
          ],
        },
      });
      if (orderRes?.order) {
        lead.orderCreated = true;
        lead.orderId = String(orderRes.order._id);
        conversation.crmStatus = 'interested';
        conversation.metadata = { ...(conversation.metadata || {}), leadForm: lead };
      }
    } catch (err) {
      console.warn('[Order] Auto-create order warning:', err.message);
    }
  }

  // Persist atomically to MongoDB (callers like instagramService/facebookService use updateOne, not save)
  if (conversation._id) {
    await Conversation.updateOne(
      { _id: conversation._id },
      {
        $set: {
          'metadata.leadForm': lead,
          ...(lead.orderCreated ? { crmStatus: 'interested' } : {}),
        },
      }
    );
  }

  return lead;
};

/**
 * Builds strict CRM/ERP memory instructions for the AI so it never re-asks
 * already-collected fields and enforces Venezuelan delivery rules.
 */
export const buildLeadPromptInstructions = (lead = {}) => {
  const known = [];
  if (lead.productName) known.push(`Producto: ${lead.productName}`);
  if (lead.name) known.push(`Nombre: ${lead.name}`);
  if (lead.phone) known.push(`Teléfono: ${lead.phone}`);
  if (lead.cedula) known.push(`Cédula: ${lead.cedula}`);
  if (lead.city) known.push(`Ciudad: ${lead.city}`);
  if (lead.deliveryScope) known.push(`Tipo envío: ${lead.deliveryScope === 'local' ? 'Local' : 'Nacional'}`);
  if (lead.mapsUrl) known.push(`Pin Google Maps: ${lead.mapsUrl}`);
  if (lead.carrier) known.push(`Transportadora: ${lead.carrier}`);
  if (lead.orderCreated) known.push(`Pedido registrado en sistema: SÍ (ID ${lead.orderId || ''})`);

  const knownBlock =
    known.length > 0
      ? `DATOS YA CONFIRMADOS DEL CLIENTE (NO vuelvas a preguntar por estos):\n- ${known.join('\n- ')}`
      : 'Aún no hay datos confirmados del cliente.';

  return `${knownBlock}\n\nREGLAS CRM PARA TOMAR PEDIDOS:\n1. Revisa el formulario de arriba y el historial: NUNCA preguntes un dato que el cliente ya dio.\n2. Datos obligatorios para cerrar pedido: producto, nombre, teléfono y cédula.\n3. Si el pedido es en Maracaibo o San Francisco (local), la dirección DEBE ser el enlace/pin de Google Maps compartido por el cliente.\n4. Si el pedido es nacional (fuera de Maracaibo/San Francisco), pregunta con qué transportadora desea el envío (MRW, TEALCA, ZOOM, DOMESA, etc.).`;
};
