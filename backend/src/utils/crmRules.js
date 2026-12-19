/**
 * Pure rules for the CRM module (customers, lead stages, contact normalization).
 */

import { normalizeWhatsAppNumber } from './whatsappNumber.js';

export const LEAD_STAGES = [
  'nuevo',
  'contactado',
  'calificado',
  'propuesta',
  'negociacion',
  'ganado',
  'perdido',
];

export const CUSTOMER_CHANNEL_PLATFORMS = [
  'instagram',
  'facebook',
  'whatsapp',
  'web',
  'manual',
  'api',
];

export const DOC_TYPES = ['cedula', 'rif', 'pasaporte', 'otro'];

/** Legacy Conversation.crmStatus values mapped to the CRM pipeline. */
const LEGACY_STAGE_ALIASES = {
  new: 'nuevo',
  interested: 'contactado',
  paid: 'ganado',
  closed: 'perdido',
};

export const isLeadStage = (value) => LEAD_STAGES.includes(value);

export const normalizeLeadStage = (value) => {
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase();
  if (isLeadStage(clean)) return clean;
  return LEGACY_STAGE_ALIASES[clean] || null;
};

/**
 * Digits-only phone for the CRM. Venezuelan mobile numbers entered in local
 * format (0414-1234567 / 0424...) are stored in international format so they
 * match the same customer across WhatsApp, Instagram and manual orders.
 */
export const normalizePhone = (value) => {
  const digits = normalizeWhatsAppNumber(String(value ?? '').trim());
  if (/^0(412|414|416|424|426)\d{7}$/.test(digits)) return `58${digits.slice(1)}`;
  return digits;
};

export const isValidPhone = (value) => {
  const digits = normalizePhone(value);
  return digits.length >= 7 && digits.length <= 15;
};

export const normalizeEmail = (value) => String(value ?? '').trim().toLowerCase();

export const isValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(value));

export const normalizeDocType = (value) => {
  const clean = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  return DOC_TYPES.includes(clean) ? clean : '';
};

/**
 * Normalizes channel identities: [{ platform, userId, username }].
 * Invalid entries are dropped and duplicates (same platform+userId) collapse.
 */
export const normalizeChannels = (channels = []) => {
  const seen = new Set();
  const result = [];
  for (const raw of Array.isArray(channels) ? channels : []) {
    if (!raw || typeof raw !== 'object') continue;
    const platform = String(raw.platform || '').trim().toLowerCase();
    const userId = String(raw.userId || '').trim();
    if (!CUSTOMER_CHANNEL_PLATFORMS.includes(platform) || !userId) continue;
    const key = `${platform}:${userId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      platform,
      userId,
      username: String(raw.username || '').trim(),
    });
  }
  return result;
};

/** Merges stored channels with new ones, keeping usernames up to date. */
export const mergeChannels = (existing = [], incoming = []) => {
  const base = normalizeChannels(existing);
  const extra = normalizeChannels(incoming);
  const byKey = new Map(base.map((channel) => [`${channel.platform}:${channel.userId}`, channel]));
  for (const channel of extra) {
    const key = `${channel.platform}:${channel.userId}`;
    const previous = byKey.get(key);
    if (!previous) {
      byKey.set(key, channel);
    } else if (channel.username) {
      byKey.set(key, { ...previous, username: channel.username });
    }
  }
  return [...byKey.values()];
};
