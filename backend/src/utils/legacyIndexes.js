/**
 * Repairs single-tenant unique indexes that survived the multi-tenant migration.
 *
 * The first version of the platform created unique indexes without `ownerId`:
 *   - Conversation: { platform: 1, userId: 1 } unique  (platform_1_userId_1)
 *   - Message:      { messageId: 1 } unique           (messageId_1)
 * Mongoose creates new indexes automatically but never drops indexes that are
 * no longer in the schema. When those legacy indexes remain in MongoDB Atlas,
 * a sender who already has a conversation under one business (for example ADN
 * Textil) causes the upsert for another business (for example ADN Store VE) to
 * fail with E11000 duplicate key. Meta's webhook arrives, but the chat is never
 * saved or answered.
 */

import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';

const LEGACY_INDEXES = [
  {
    model: Conversation,
    label: 'Conversation',
    isLegacy: (idx) => {
      const keys = Object.keys(idx.key || {});
      return (
        idx.unique === true &&
        !keys.includes('ownerId') &&
        keys.length === 2 &&
        keys.includes('platform') &&
        keys.includes('userId')
      );
    },
  },
  {
    model: Message,
    label: 'Message',
    isLegacy: (idx) => {
      const keys = Object.keys(idx.key || {});
      return (
        idx.unique === true &&
        !keys.includes('ownerId') &&
        keys.length === 1 &&
        keys[0] === 'messageId'
      );
    },
  },
];

/** Lists legacy single-tenant unique indexes still present in MongoDB. */
export const findLegacyTenantIndexes = async () => {
  const found = [];
  for (const { model, label, isLegacy } of LEGACY_INDEXES) {
    try {
      const indexes = await model.collection.indexes();
      for (const idx of indexes) {
        if (isLegacy(idx)) found.push(`${label}.${idx.name}`);
      }
    } catch {
      // Collection may not exist yet; nothing to repair.
    }
  }
  return found;
};

/**
 * Drops legacy single-tenant unique indexes and makes sure the per-tenant
 * indexes defined in the schemas exist. Safe to call repeatedly.
 * Returns true when at least one legacy index was dropped.
 */
export const repairLegacyTenantIndexes = async () => {
  let repaired = false;
  for (const { model, label, isLegacy } of LEGACY_INDEXES) {
    try {
      const indexes = await model.collection.indexes();
      for (const idx of indexes) {
        if (!isLegacy(idx)) continue;
        try {
          await model.collection.dropIndex(idx.name);
          repaired = true;
          console.log(
            `🧹 [Índices] Eliminado índice de un solo negocio: ${label}.${idx.name}`
          );
        } catch (dropError) {
          // Another instance may have dropped it at the same time.
          if (dropError?.code !== 27 && dropError?.codeName !== 'IndexNotFound') {
            throw dropError;
          }
        }
      }
      await model.createIndexes();
    } catch (error) {
      console.warn(
        `⚠️ [Índices] No se pudieron reparar los índices de ${label}: ${error.message}`
      );
    }
  }
  return repaired;
};

/** True when a write was rejected by one of the legacy single-tenant indexes. */
export const isLegacyTenantIndexError = (error) => {
  if (Number(error?.code) !== 11000) return false;
  const message = String(error.message || '');
  // Example: "E11000 duplicate key error collection: db.conversations
  // index: platform_1_userId_1 dup key: ..." — compare the full index name so
  // the current compound index ownerId_1_platform_1_userId_1 never matches.
  const match = message.match(/index:\s*([^\s]+)/i);
  if (!match?.[1]) return false;
  const indexName = match[1].replace(/[.,;]+$/, '');
  return /^(platform_1_userId_1|userId_1_platform_1|messageId_1)$/i.test(indexName);
};

/**
 * Retries a DB operation once after dropping the legacy index that rejected
 * it. Useful as a runtime safety net when boot-time repair could not run.
 */
export const retryAfterLegacyIndexRepair = async (label, operation) => {
  try {
    return await operation();
  } catch (error) {
    if (Number(error?.code) !== 11000) throw error;
    if (isLegacyTenantIndexError(error)) {
      console.warn(
        `🩹 [${label}] Índice único de un solo negocio detectado; reparando y reintentando…`
      );
      await repairLegacyTenantIndexes();
    }
    // Retry once: after dropping a legacy index this saves the document; on a
    // concurrent upsert against the correct per-tenant index the document
    // already exists and the update succeeds instead of losing the message.
    return operation();
  }
};
