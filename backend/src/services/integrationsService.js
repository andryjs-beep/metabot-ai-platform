/**
 * src/services/integrationsService.js
 * External provider integrations per tenant. The first integration is Drop
 * Panas: a secret webhook URL identifies the tenant, every incoming event is
 * verified with HMAC-SHA256 (when the tenant secret is configured) and stored
 * in WebhookEvent for processing.
 *
 * Format confirmed from https://app.dropanas.com/api/documentacion (Dec 2026):
 * - Payload keys are in Spanish: { evento, timestamp, sandbox, cuenta, datos }.
 * - Headers: X-DroPanas-Signature (HMAC-SHA256 hex of the raw body),
 *   X-DroPanas-Timestamp, X-DroPanas-Event, X-DroPanas-Delivery,
 *   X-DroPanas-Account.
 * - The provider retries up to 5 times on non-2xx, so we answer 2xx quickly.
 */

import crypto from 'crypto';
import BotConfig from '../models/BotConfig.js';
import WebhookEvent from '../models/WebhookEvent.js';
import { httpError, isObjectIdString } from '../utils/serviceErrors.js';

/** Events Drop Panas can deliver to the tenant webhook URL. */
export const DROPANAS_WEBHOOK_EVENTS = [
  'order.created',
  'order.status_changed',
  'order.delivered',
  'order.approved',
  'order.rejected',
  'order.guide_generated',
  'order.guide_failed',
  'order.queued',
  'order.queue_failed',
  'incident.created',
  'incident.resolved',
  'product.created',
  'product.updated',
  'product.stock_changed',
  'product.deleted',
  'product.image_failed',
];

const TOKEN_REGEX = /^[a-f0-9]{32,96}$/i;

const cleanText = (value, max = 200) => {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).trim().slice(0, max);
};

const firstClean = (values, max) => {
  for (const value of values) {
    const cleaned = cleanText(value, max);
    if (cleaned) return cleaned;
  }
  return '';
};

const generateToken = () => crypto.randomBytes(24).toString('hex');

const requireOwner = (ownerId) => {
  if (!ownerId || !isObjectIdString(String(ownerId))) {
    throw httpError(400, 'Se requiere el negocio (ownerId) para configurar integraciones.');
  }
};

/** HMAC-SHA256 hex of the raw request body, as specified by Drop Panas. */
export const signDropanasPayload = (rawBody, secret) => {
  const payload = Buffer.isBuffer(rawBody)
    ? rawBody
    : Buffer.from(String(rawBody ?? ''), 'utf8');
  return crypto.createHmac('sha256', String(secret)).update(payload).digest('hex');
};

/** Timing-safe check of X-DroPanas-Signature against the raw body. */
export const verifyDropanasSignature = ({ rawBody, signature, secret } = {}) => {
  if (!secret || !signature || rawBody === undefined || rawBody === null) return false;
  const expected = signDropanasPayload(rawBody, secret);
  const received = String(signature).trim().toLowerCase();
  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(received, 'utf8');
  return (
    expectedBuf.length === receivedBuf.length &&
    crypto.timingSafeEqual(expectedBuf, receivedBuf)
  );
};

const getHeader = (headers, name) => {
  if (!headers || typeof headers !== 'object') return '';
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    if (Array.isArray(value)) return value[0] ?? '';
    return value ?? '';
  }
  return '';
};

/**
 * Returns the tenant's Drop Panas webhook token, creating it on first use.
 * The token is the secret part of the URL: it authenticates the provider call
 * and resolves which business owns the event (no JWT is available on webhooks).
 */
export const getOrCreateDropanasWebhookToken = async ({ ownerId } = {}) => {
  requireOwner(ownerId);
  const config = await BotConfig.getForUser(ownerId);
  const current = config?.dropanasWebhookToken;
  if (current && TOKEN_REGEX.test(String(current))) return String(current);

  const token = generateToken();
  const updated = await BotConfig.findOneAndUpdate(
    {
      ownerId,
      $or: [
        { dropanasWebhookToken: '' },
        { dropanasWebhookToken: { $exists: false } },
        { dropanasWebhookToken: null },
      ],
    },
    { $set: { dropanasWebhookToken: token } },
    { new: true }
  );
  if (updated?.dropanasWebhookToken) return String(updated.dropanasWebhookToken);

  // Another request generated the token first: reuse the stored one.
  const latest = await BotConfig.getForUser(ownerId);
  return String(latest?.dropanasWebhookToken || '');
};

/** Replaces the tenant token, invalidating the previous webhook URL. */
export const rotateDropanasWebhookToken = async ({ ownerId } = {}) => {
  requireOwner(ownerId);
  const token = generateToken();
  const updated = await BotConfig.findOneAndUpdate(
    { ownerId },
    { $set: { dropanasWebhookToken: token }, $setOnInsert: { ownerId } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return String(updated?.dropanasWebhookToken || token);
};

/** Builds the public webhook URL for a tenant token. */
export const buildDropanasWebhookUrl = ({ baseUrl, token } = {}) => {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+/i.test(base)) {
    throw httpError(400, 'La URL pública del backend no es válida.');
  }
  const cleanToken = cleanText(token, 96);
  if (!TOKEN_REGEX.test(cleanToken)) {
    throw httpError(400, 'El token del webhook no es válido.');
  }
  return `${base}/api/webhooks/dropanas/${cleanToken}`;
};

/**
 * Stores the per-webhook "Webhook Secret" shown once by Drop Panas when the
 * webhook is created. The secret is never returned by the API.
 */
export const setDropanasWebhookSecret = async ({ ownerId, secret } = {}) => {
  requireOwner(ownerId);
  const cleanSecret = typeof secret === 'string' ? secret.trim() : '';
  if (cleanSecret.length < 8 || cleanSecret.length > 512) {
    throw httpError(422, 'El secreto del webhook debe tener entre 8 y 512 caracteres.');
  }
  await BotConfig.findOneAndUpdate(
    { ownerId },
    {
      $set: { dropanasWebhookSecret: cleanSecret },
      $setOnInsert: { ownerId },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return { configured: true };
};

/** True when the tenant already stored its Drop Panas webhook secret. */
export const isDropanasWebhookSecretConfigured = async ({ ownerId } = {}) => {
  requireOwner(ownerId);
  const exists = await BotConfig.exists({
    ownerId,
    dropanasWebhookSecret: { $gt: '' },
  });
  return Boolean(exists);
};

const extractEventName = (body, headers) =>
  firstClean(
    [
      body?.evento,
      body?.event,
      body?.event_type,
      body?.type,
      body?.eventName,
      getHeader(headers, 'x-dropanas-event'),
      getHeader(headers, 'x-event-type'),
    ],
    120
  ) || 'desconocido';

/**
 * Only uses explicit delivery/event identifiers. Generic fields such as `id`
 * or `datos.id` are usually the order/product id and must not deduplicate
 * different events that refer to the same resource. Drop Panas sends the
 * delivery id in X-DroPanas-Delivery.
 */
const extractEventId = (body, headers) => {
  const fromHeader = firstClean(
    [
      getHeader(headers, 'x-dropanas-delivery'),
      getHeader(headers, 'x-dropanas-event-id'),
      getHeader(headers, 'x-webhook-id'),
      getHeader(headers, 'x-event-id'),
    ],
    160
  );
  if (fromHeader) return fromHeader;
  return firstClean(
    [
      body?.event_id,
      body?.eventId,
      body?.delivery_id,
      body?.deliveryId,
      body?.webhook_id,
      body?.webhook_event_id,
    ],
    160
  );
};

const extractAccountId = (body, headers) =>
  firstClean(
    [
      getHeader(headers, 'x-dropanas-account'),
      body?.cuenta?.id,
      body?.cuenta?.cuenta_id,
    ],
    120
  );

/**
 * Receives a Drop Panas webhook: resolves the tenant by token, validates the
 * HMAC signature when the tenant has configured its webhook secret, and stores
 * the raw event. Business processing (mapping events to orders/products) is
 * done separately. Unknown events are still stored so Drop Panas gets a 2xx.
 */
export const receiveDropanasEvent = async ({ token, body, rawBody, headers } = {}) => {
  const cleanToken = cleanText(token, 96);
  if (!TOKEN_REGEX.test(cleanToken)) throw httpError(404, 'Webhook no encontrado.');

  const config = await BotConfig.findOne({ dropanasWebhookToken: cleanToken })
    .select('ownerId dropanasWebhookSecret')
    .lean();
  if (!config?.ownerId) throw httpError(404, 'Webhook no encontrado.');

  const payload =
    body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const safeHeaders = headers && typeof headers === 'object' ? headers : {};
  const event = extractEventName(payload, safeHeaders);
  const eventId = extractEventId(payload, safeHeaders);
  const accountId = extractAccountId(payload, safeHeaders);

  const secret = cleanText(config.dropanasWebhookSecret, 512);
  const signature = cleanText(getHeader(safeHeaders, 'x-dropanas-signature'), 256);
  let signatureStatus = 'sin-secreto';
  if (secret) {
    if (!verifyDropanasSignature({ rawBody, signature, secret })) {
      throw httpError(401, 'Firma del webhook no válida.');
    }
    signatureStatus = 'validada';
  }

  try {
    const saved = await WebhookEvent.create({
      ownerId: config.ownerId,
      provider: 'dropanas',
      event,
      eventId,
      accountId,
      signatureStatus,
      payload,
      status: 'recibido',
    });
    return {
      received: true,
      duplicate: false,
      eventId: String(saved?._id || ''),
      event,
    };
  } catch (error) {
    if (error?.code === 11000 && eventId) {
      return { received: true, duplicate: true, eventId: '', event };
    }
    throw error;
  }
};

export const listDropanasEvents = async ({ ownerId, limit = 50 } = {}) => {
  requireOwner(ownerId);
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 50));
  return WebhookEvent.find({ ownerId, provider: 'dropanas' })
    .sort({ createdAt: -1 })
    .limit(safeLimit)
    .lean();
};
