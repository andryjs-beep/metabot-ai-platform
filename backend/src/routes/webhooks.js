/**
 * src/routes/webhooks.js
 * Meta Webhook endpoint.
 *
 * GET  /api/webhook  → Verification challenge (one-time setup)
 * POST /api/webhook  → Receive real-time events from Instagram & Facebook
 *
 * IMPORTANT: Meta requires a 200 response within 20 seconds.
 * We respond immediately and process events asynchronously.
 */

import crypto from 'crypto';
import { Router } from 'express';
import BotConfig from '../models/BotConfig.js';
import { runWithTenant } from '../utils/tenantContext.js';
import { handleIncomingComment, handleIncomingDM } from '../services/instagramService.js';
import {
  handleIncomingComment as handleFBComment,
  handleIncomingDM as handleFBDM,
} from '../services/facebookService.js';
import { handlePostbackEvent } from '../services/automationService.js';

const router = Router();

// ─── GET /api/webhook — Meta Verification ─────────────────────────────────────
router.get('/', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === process.env.META_VERIFY_TOKEN) {
    console.log('✅ Meta webhook verified successfully');
    // Must return the challenge as plain text (not JSON)
    return res.status(200).send(challenge);
  }

  console.warn('⚠️  Webhook verification failed — invalid token or mode');
  return res.status(403).json({ error: 'Verification failed' });
});

// ─── POST /api/webhook — Incoming Events ──────────────────────────────────────
const verifyMetaSignature = (req) => {
  const appSecret = process.env.META_APP_SECRET;
  if (!appSecret) return true; // Skip only if META_APP_SECRET is not configured on server
  const signature = req.headers['x-hub-signature-256'];
  if (!signature || typeof signature !== 'string' || !req.rawBody) return false;
  const expected =
    'sha256=' + crypto.createHmac('sha256', appSecret).update(req.rawBody).digest('hex');
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
};

router.post('/', (req, res) => {
  if (!verifyMetaSignature(req)) {
    console.warn('⚠️  Rejected webhook with invalid X-Hub-Signature-256');
    return res.status(401).json({ success: false, error: 'Invalid webhook signature' });
  }

  const body = req.body;

  // Always acknowledge immediately so Meta doesn't retry
  res.status(200).json({ received: true });

  // Process events asynchronously (don't await — we already responded)
  setImmediate(() => processWebhookEvent(body));
});

const resolveTenantForEntry = async (_platform, entryId) => {
  const idStr = entryId ? String(entryId) : '';
  const configs = idStr
    ? await BotConfig.find({
        $or: [{ metaInstagramAccountId: idStr }, { metaPageId: idStr }],
      }).lean()
    : [];

  if (configs.length > 1) {
    // Never route to a random tenant: that would answer with the wrong
    // business/page. This only happens if the same page/IG was linked twice.
    console.error(
      `⚠️ [Webhook] La Fanpage/IG ${idStr} está vinculada a ${configs.length} cuentas de la plataforma (${configs
        .map((c) => c.ownerId)
        .join(', ')}). Evento omitido para evitar respuestas cruzadas.`
    );
    return null;
  }
  if (configs.length === 1) return configs[0];

  // Fallback only if a single tenant exists (legacy single-tenant setup)
  const count = await BotConfig.countDocuments();
  if (count === 1) {
    return BotConfig.findOne({}).lean();
  }
  return null;
};

// In-memory deduplication for webhook event IDs (prevents duplicate processing on Meta retries)
const seenEventIds = new Map();
const isDuplicateEvent = (id) => {
  if (!id) return false;
  const now = Date.now();
  if (seenEventIds.size > 2000) {
    for (const [k, ts] of seenEventIds.entries()) {
      if (now - ts > 10 * 60 * 1000) seenEventIds.delete(k);
    }
  }
  if (seenEventIds.has(id)) return true;
  seenEventIds.set(id, now);
  return false;
};

const isOwnAccount = (id, config, entryId) => {
  if (!id) return false;
  const s = String(id);
  return (
    s === String(entryId || '') ||
    (config?.metaInstagramAccountId && s === String(config.metaInstagramAccountId)) ||
    (config?.metaPageId && s === String(config.metaPageId))
  );
};

/**
 * Route the webhook payload to the correct service handler.
 * @param {object} body - Parsed JSON body from Meta
 */
const processWebhookEvent = async (body) => {
  try {
    if (!body || !body.object) return;
    console.log(`📩 Webhook received: object=${body.object}, entries=${body.entry?.length || 0}`);

    // ── Instagram ────────────────────────────────────────────────────────────
    if (body.object === 'instagram') {
      for (const entry of body.entry || []) {
        const config = await resolveTenantForEntry('instagram', entry.id);
        if (!config) {
          console.warn(`⚠️  No tenant found for Instagram entry.id=${entry.id}`);
          continue;
        }
        console.log(
          `🔍 [IG entry=${entry.id}] changes=${(entry.changes || []).map((c) => c.field).join(',') || 'none'} messaging=${entry.messaging?.length || 0}`
        );

        await runWithTenant({ ownerId: config.ownerId, config }, async () => {
          // Instagram Comments & Messages delivered via "changes" array
          for (const change of entry.changes || []) {
            if (change.field === 'comments') {
              const cid = change.value?.id;
              if (isDuplicateEvent(`ig_c:${cid}`)) continue;
              if (isOwnAccount(change.value?.from?.id, config, entry.id)) continue;
              await handleIncomingComment(change);
            } else if (change.field === 'messages' && change.value) {
              const msgEvent = change.value;
              const mid = msgEvent.message?.mid;
              if (mid && isDuplicateEvent(`ig_m:${mid}`)) continue;
              if (isOwnAccount(msgEvent.sender?.id, config, entry.id)) continue;
              if (msgEvent.postback) {
                await handlePostbackEvent(msgEvent, 'instagram');
              } else if (msgEvent.message && !msgEvent.message.is_echo) {
                await handleIncomingDM(msgEvent);
              }
            }
          }

          // Instagram DMs & Postback button clicks delivered via "messaging" array
          for (const messagingEvent of entry.messaging || []) {
            const mid = messagingEvent.message?.mid;
            if (mid && isDuplicateEvent(`ig_m:${mid}`)) continue;
            if (isOwnAccount(messagingEvent.sender?.id, config, entry.id)) continue;
            if (messagingEvent.postback) {
              await handlePostbackEvent(messagingEvent, 'instagram');
            } else if (messagingEvent.message && !messagingEvent.message.is_echo) {
              await handleIncomingDM(messagingEvent);
            }
          }
        });
      }
    }

    // ── Facebook Page ────────────────────────────────────────────────────────
    if (body.object === 'page') {
      for (const entry of body.entry || []) {
        const config = await resolveTenantForEntry('page', entry.id);
        if (!config) {
          console.warn(`⚠️  No tenant found for Facebook Page entry.id=${entry.id}`);
          continue;
        }

        await runWithTenant({ ownerId: config.ownerId, config }, async () => {
          // Facebook Comments
          for (const change of entry.changes || []) {
            if (change.field === 'feed' && change.value?.item === 'comment') {
              const cid = change.value?.comment_id || change.value?.id;
              if (isDuplicateEvent(`fb_c:${cid}`)) continue;
              if (isOwnAccount(change.value?.from?.id, config, entry.id)) continue;
              await handleFBComment(change);
            }
          }

          // Facebook Messenger DMs & Postback button clicks
          for (const messagingEvent of entry.messaging || []) {
            const mid = messagingEvent.message?.mid;
            if (mid && isDuplicateEvent(`fb_m:${mid}`)) continue;
            if (isOwnAccount(messagingEvent.sender?.id, config, entry.id)) continue;
            if (messagingEvent.postback) {
              await handlePostbackEvent(messagingEvent, 'facebook');
            } else if (messagingEvent.message && !messagingEvent.message.is_echo) {
              await handleFBDM(messagingEvent);
            }
          }
        });
      }
    }
  } catch (error) {
    console.error('❌ Error processing webhook event:', error.message);
  }
};

export default router;
