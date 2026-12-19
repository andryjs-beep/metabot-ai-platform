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
import { handleIncomingWhatsAppWebhook } from '../services/whatsappService.js';

const router = Router();

// ─── GET /api/webhook — Meta Verification ─────────────────────────────────────
router.get('/', async (req, res) => {
  const mode = req.query['hub.mode'];
  const token = String(req.query['hub.verify_token'] || '');
  const challenge = req.query['hub.challenge'];

  if (mode !== 'subscribe' || !token) {
    console.warn('⚠️  Webhook verification failed — invalid token or mode');
    return res.status(403).json({ error: 'Verification failed' });
  }

  try {
    const configuredToken = process.env.META_VERIFY_TOKEN;
    const tenantTokenExists = configuredToken === token
      ? true
      : Boolean(await BotConfig.exists({ metaVerifyToken: token }));
    if (!tenantTokenExists) {
      console.warn('⚠️  Webhook verification failed — token is not configured');
      return res.status(403).json({ error: 'Verification failed' });
    }

    console.log('✅ Meta webhook verified successfully');
    // Meta requires the challenge as plain text, not JSON.
    return res.status(200).send(challenge);
  } catch (error) {
    console.error('❌ Could not check Meta webhook verify token:', error.message);
    return res.status(503).json({ error: 'Webhook verification temporarily unavailable' });
  }
});

// ─── POST /api/webhook — Incoming Events ──────────────────────────────────────
const getWebhookIdentityIds = (body) => [
  ...(Array.isArray(body?.entry) ? body.entry : []).flatMap((entry) => [
    entry?.id,
    ...(entry?.messaging || []).map((event) => event?.recipient?.id),
    ...(entry?.standby || []).map((event) => event?.recipient?.id),
    ...(entry?.changes || []).map((change) => change?.value?.recipient?.id),
  ]),
].filter(Boolean).map(String);

export const signatureMatchesSecret = (signature, rawBody, appSecret) => {
  if (!signature || !rawBody || !appSecret) return false;
  const expected = Buffer.from(
    `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`
  );
  const received = Buffer.from(String(signature));
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
};

export const verifyMetaSignature = async (req, body = req.body) => {
  const signature = req.headers['x-hub-signature-256'];
  if (!signature || typeof signature !== 'string' || !req.rawBody) return false;

  const globalSecret = process.env.META_APP_SECRET;
  if (globalSecret && signatureMatchesSecret(signature, req.rawBody, globalSecret)) {
    return true;
  }

  const globalSecretConfigured = Boolean(globalSecret);
  const secrets = new Set();
  const ids = [...new Set(getWebhookIdentityIds(body))];
  if (ids.length > 0) {
    const configs = await BotConfig.find({
      $or: [
        { metaPageId: { $in: ids } },
        { metaInstagramAccountId: { $in: ids } },
      ],
    })
      .select('metaAppSecret')
      .lean();
    for (const config of configs) {
      if (config.metaAppSecret) secrets.add(config.metaAppSecret);
    }
  }

  // Keep the legacy no-secret deployment behavior, but make the insecure
  // configuration visible rather than silently pretending HMAC was checked.
  if (secrets.size === 0) {
    if (globalSecretConfigured) return false;
    const tenantSecretConfigured = await BotConfig.exists({
      metaAppSecret: { $exists: true, $nin: ['', null] },
    });
    if (tenantSecretConfigured) return false;
    console.warn('⚠️ META_APP_SECRET is not configured; webhook signature validation is disabled.');
    return true;
  }

  return [...secrets].some((secret) =>
    signatureMatchesSecret(signature, req.rawBody, secret)
  );
};

router.post('/', async (req, res) => {
  const body = req.body;
  let validSignature = false;
  try {
    validSignature = await verifyMetaSignature(req, body);
  } catch (error) {
    console.error('❌ Could not resolve tenant Meta secret for webhook signature:', error.message);
    return res.status(503).json({ success: false, error: 'Webhook validation temporarily unavailable' });
  }

  if (!validSignature) {
    console.warn(
      `⚠️ Rejected Meta webhook signature; object=${body?.object || 'unknown'}, entries=${body?.entry?.length || 0}`
    );
    return res.status(401).json({ success: false, error: 'Invalid webhook signature' });
  }

  // Acknowledge quickly to meet Meta's webhook deadline; downstream processing
  // is isolated and logs failures after this response.
  res.status(200).json({ received: true });
  setImmediate(() => processWebhookEvent(body));
});

const GRAPH_BASE_URL = 'https://graph.facebook.com/v21.0';

const pageIgCache = new Map();

const fetchActualPageIg = async (pageId, pageAccessToken) => {
  const cacheKey = `${pageId}:${String(pageAccessToken).slice(-16)}`;
  const cached = pageIgCache.get(cacheKey);
  if (
    cached &&
    Date.now() - cached.at < (cached.result.id ? 10 * 60 * 1000 : 60 * 1000)
  ) {
    return cached.result;
  }
  try {
    const params = new URLSearchParams({
      fields: 'instagram_business_account{id,username}',
      access_token: pageAccessToken,
    });
    const res = await fetch(
      `${GRAPH_BASE_URL}/${encodeURIComponent(pageId)}?${params.toString()}`,
      { signal: AbortSignal.timeout(8_000) }
    );
    const data = await res.json();
    const ig = res.ok ? data?.instagram_business_account : null;
    const result = ig?.id
      ? { id: String(ig.id), username: ig.username || '' }
      : { id: '', username: '' };
    pageIgCache.set(cacheKey, { at: Date.now(), result });
    return result;
  } catch (error) {
    console.warn(`⚠️ [Webhook] Could not verify IG link for Page ${pageId}: ${error.message}`);
    return { id: '', username: '' };
  }
};

/**
 * Last-resort recovery for very old configs that only stored a Page token.
 * A Page token returns its own Page from /me with instagram_business_account;
 * a user token does not expose that field, so this never claims a user.
 */
const discoverPageFromToken = async (pageAccessToken) => {
  try {
    const params = new URLSearchParams({
      fields: 'id,name,instagram_business_account{id,username}',
      access_token: pageAccessToken,
    });
    const res = await fetch(`${GRAPH_BASE_URL}/me?${params.toString()}`, {
      signal: AbortSignal.timeout(8_000),
    });
    const data = await res.json();
    if (res.ok && data?.id && data?.instagram_business_account?.id) {
      return {
        pageId: String(data.id),
        pageName: data.name || '',
        igId: String(data.instagram_business_account.id),
        igUsername: data.instagram_business_account.username || '',
      };
    }
  } catch (error) {
    console.warn(`⚠️ [Webhook] Legacy Page discovery failed: ${error.message}`);
  }
  return null;
};

const collectEntryIds = (entry) =>
  [
    entry?.id,
    ...(entry?.messaging || []).map((m) => m?.recipient?.id),
    ...(entry?.standby || []).map((m) => m?.recipient?.id),
    ...(entry?.changes || []).map((c) => c?.value?.recipient?.id),
  ].filter(Boolean);

/**
 * Postback taps are actions, not messages. Meta may include a `message.mid`
 * that belongs to the original button message, so deduplicating them by `mid`
 * can discard a real click. Use the postback's own sender/payload/timestamp.
 */
export const getMessagingEventDedupeId = (platform, event, tenantId = '') => {
  const tenantScope = String(tenantId || 'unscoped');
  if (event?.postback) {
    const senderId = event.sender?.id;
    const payload = event.postback?.payload;
    const clickIdentity = event.timestamp || event.postback?.mid || event.message?.mid;
    if (!senderId || !payload || !clickIdentity) return null;
    return `${platform}:${tenantScope}:pb:${senderId}:${payload}:${clickIdentity}`;
  }
  const mid = event?.message?.mid;
  return mid ? `${platform}:${tenantScope}:m:${mid}` : null;
};

/**
 * Tries to recover missing Meta identity fields for legacy configs so an
 * incoming webhook can still be routed to the right tenant instead of dropped.
 */
const recoverTenantIdentity = async (platform, idStr) => {
  try {
    if (platform === 'instagram') {
      // 1) IG ID present in the saved available-pages list of the active Page.
      const storedMatches = await BotConfig.find({
        'metaAvailablePages.instagramAccountId': idStr,
      }).lean();
      for (const c of storedMatches) {
        const page = (c.metaAvailablePages || []).find(
          (p) => String(p.instagramAccountId || '') === idStr
        );
        if (page && String(c.metaPageId || '') === String(page.pageId)) {
          const updates = {
            metaInstagramAccountId: idStr,
            ...(page.instagramUsername ? { metaInstagramUsername: page.instagramUsername } : {}),
          };
          await BotConfig.updateOne({ _id: c._id }, { $set: updates });
          console.log(
            `🩹 [Webhook] IG ${idStr} recuperado desde la lista de páginas de ${c.ownerId}`
          );
          return { ...c, ...updates };
        }
      }

      // 2) Verify the Instagram really linked to each connected Page. This
      // heals configs with a missing OR stale IG ID (for example after the
      // Instagram was changed/linked later), not only those with an empty ID.
      const connectedConfigs = await BotConfig.find({
        metaPageAccessToken: { $nin: ['', null] },
      })
        .select(
          '_id ownerId metaPageId metaPageName metaPageAccessToken metaInstagramAccountId metaInstagramUsername'
        )
        .limit(20)
        .lean();

      for (const c of connectedConfigs) {
        try {
          let pageId = String(c.metaPageId || '');
          let igId = '';
          let igUsername = '';
          let discovered = null;

          if (pageId) {
            const ig = await fetchActualPageIg(pageId, c.metaPageAccessToken);
            igId = ig.id;
            igUsername = ig.username;
          } else {
            discovered = await discoverPageFromToken(c.metaPageAccessToken);
            if (discovered) {
              pageId = discovered.pageId;
              igId = discovered.igId;
              igUsername = discovered.igUsername;
            }
          }

          if (igId && igId === idStr) {
            const updates = {
              metaInstagramAccountId: igId,
              ...(igUsername ? { metaInstagramUsername: igUsername } : {}),
              ...(discovered
                ? {
                    metaPageId: discovered.pageId,
                    metaPageName: discovered.pageName || c.metaPageName || '',
                  }
                : {}),
            };
            await BotConfig.updateOne({ _id: c._id }, { $set: updates });
            console.log(
              `🩹 [Webhook] IG ${idStr} verificado en la Fanpage ${pageId}; cuenta ${c.ownerId} corregida`
            );
            return { ...c, ...updates };
          }
        } catch (error) {
          console.warn(
            `⚠️ [Webhook] Could not verify IG identity for Page ${c.metaPageId || '(unknown)'} / tenant ${c.ownerId}: ${error.message}`
          );
        }
      }
      return null;
    }

    if (platform === 'page') {
      // Legacy config without metaPageId: recover it from the stored page list.
      const candidates = await BotConfig.find({
        'metaAvailablePages.pageId': idStr,
        $or: [
          { metaPageId: '' },
          { metaPageId: null },
          { metaPageId: { $exists: false } },
        ],
      }).lean();

      for (const c of candidates) {
        const page = (c.metaAvailablePages || []).find((p) => String(p.pageId) === idStr);
        if (!page) continue;
        if (
          page.pageAccessToken &&
          c.metaPageAccessToken &&
          String(page.pageAccessToken) !== String(c.metaPageAccessToken)
        ) {
          continue;
        }
        const updates = {
          metaPageId: idStr,
          metaPageName: page.pageName || c.metaPageName || '',
          ...(page.pageAccessToken ? { metaPageAccessToken: page.pageAccessToken } : {}),
          ...(page.instagramAccountId
            ? {
                metaInstagramAccountId: String(page.instagramAccountId),
                metaInstagramUsername: page.instagramUsername || '',
              }
            : {}),
        };
        await BotConfig.updateOne({ _id: c._id }, { $set: updates });
        console.log(`🩹 [Webhook] Fanpage ${idStr} recuperada para ${c.ownerId}`);
        return { ...c, ...updates };
      }
    }
    return null;
  } catch (error) {
    console.warn(`⚠️ [Webhook] Tenant identity recovery failed for ${platform}:${idStr}: ${error.message}`);
    return null;
  }
};

const resolveTenantForEntry = async (platform, entryIds) => {
  const ids = [
    ...new Set(
      (Array.isArray(entryIds) ? entryIds : [entryIds])
        .filter(Boolean)
        .map((v) => String(v).trim())
        .filter(Boolean)
    ),
  ];
  if (ids.length === 0) return null;

  // Match one ID at a time, in priority order (entry.id first), so a secondary
  // recipient id can never create a false conflict between two tenants.
  for (const id of ids) {
    const configs = await BotConfig.find({
      $or: [{ metaInstagramAccountId: id }, { metaPageId: id }],
    }).lean();

    if (configs.length > 1) {
      // Never route to a random tenant: that would answer with the wrong
      // business/page. This only happens if the same page/IG was linked twice.
      console.error(
        `⚠️ [Webhook] La Fanpage/IG ${id} está vinculada a ${configs.length} cuentas de la plataforma (${configs
          .map((c) => c.ownerId)
          .join(', ')}). Evento omitido para evitar respuestas cruzadas.`
      );
      return null;
    }
    if (configs.length === 1) {
      const match = configs[0];
      // If the event matched only through the stored Instagram ID, make sure
      // that ID really belongs to the config's Page. A stale ID (for example
      // after the Instagram was changed) must not steal another account's DMs.
      const matchedByPage = String(match.metaPageId || '') === id;
      const matchedByIg = String(match.metaInstagramAccountId || '') === id;
      if (
        platform === 'instagram' &&
        matchedByIg &&
        !matchedByPage &&
        match.metaPageId &&
        match.metaPageAccessToken
      ) {
        const actualIg = await fetchActualPageIg(
          match.metaPageId,
          match.metaPageAccessToken
        );
        if (actualIg.id && actualIg.id !== id) {
          console.warn(
            `⚠️ [Webhook] La cuenta ${match.ownerId} tenía guardado el IG ${id}, pero su Fanpage ${match.metaPageId} está vinculada al IG ${actualIg.id}. Se buscará la cuenta correcta.`
          );
        } else {
          return match;
        }
      } else {
        return match;
      }
    }
  }

  // No direct match: try to heal missing identity fields on legacy configs.
  for (const id of ids) {
    const recovered = await recoverTenantIdentity(platform, id);
    if (recovered) return recovered;
  }

  // Fallback only if a single tenant exists (legacy single-tenant setup)
  const count = await BotConfig.countDocuments();
  if (count === 1) {
    return BotConfig.findOne({}).lean();
  }
  return null;
};

// In-memory deduplication for webhook event IDs (prevents duplicate processing on Meta retries)
const seenEventIds = new Map();
let lastEventPruneAt = 0;
const isDuplicateEvent = (id) => {
  if (!id) return false;
  const now = Date.now();
  if (seenEventIds.size > 0 && now - lastEventPruneAt > 60_000) {
    for (const [key, timestamp] of seenEventIds.entries()) {
      if (now - timestamp > 10 * 60 * 1000) seenEventIds.delete(key);
    }
    lastEventPruneAt = now;
  }
  if (seenEventIds.has(id)) return true;
  // Reserve while processing so simultaneous deliveries cannot both send the
  // same follow-up. Failed handlers release it for any later duplicate delivery.
  seenEventIds.set(id, now);
  return false;
};

const releaseEvent = (id) => {
  if (id) seenEventIds.delete(id);
};

const messagingChangeFields = new Set(['messages', 'messaging_postbacks']);

/**
 * Instagram and Facebook can deliver messaging callbacks in entry.messaging;
 * some Meta products also represent them under entry.changes. Normalize both
 * formats so a postback is not silently discarded based on its envelope.
 */
export const extractMessagingEventsFromChange = (change) => {
  if (!messagingChangeFields.has(change?.field) || !change?.value) return [];
  const values = Array.isArray(change.value) ? change.value : [change.value];
  return values.flatMap((value) => {
    if (!value || typeof value !== 'object') return [];
    if (Array.isArray(value.messaging)) return value.messaging;
    if (Array.isArray(value.messages)) return value.messages;
    if (value.postback || value.message) return [value];
    return [];
  });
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

const describeMessagingEvent = (event) => {
  if (event?.postback) return 'postback';
  if (event?.message?.quick_reply) return 'quick_reply';
  if (event?.message?.is_echo || event?.message?.is_self) return 'echo';
  if (event?.message?.admin_text || event?.message?.handoff_reason) return 'handoff';
  if (event?.message) return 'message';
  if (event?.pass_thread_control) return 'pass_thread_control';
  if (event?.take_thread_control) return 'take_thread_control';
  if (event?.request_thread_control) return 'request_thread_control';
  if (event?.read) return 'read';
  if (event?.delivery) return 'delivery';
  if (event?.reaction) return 'reaction';
  return 'unknown';
};

const recordMessagingEventDiagnostics = async (config, platform, event, kind) => {
  if (!config?._id) return;
  const senderId = event?.sender?.id;
  const payload = event?.postback?.payload || event?.message?.quick_reply?.payload || '';
  await BotConfig.updateOne(
    { _id: config._id },
    {
      $set: {
        metaLastMessagingAt: new Date(),
        metaLastMessagingPlatform: platform,
        metaLastMessagingKind: kind,
        metaLastMessagingSender: senderId ? `…${String(senderId).slice(-5)}` : '',
        metaLastMessagingPayload: String(payload).slice(0, 120),
        metaLastMessagingNote:
          kind === 'standby'
            ? 'Meta envió el evento por el canal standby; otra app puede tener el control del hilo.'
            : 'Evento de mensajería recibido y clasificado por el webhook.',
      },
    }
  ).catch((error) => {
    console.warn(`⚠️ [${platform} Webhook] Could not persist messaging diagnostic: ${error.message}`);
  });
};

const logStandbyEvents = async (platform, entry, config) => {
  for (const event of entry?.standby || []) {
    const sender = event?.sender?.id ? `…${String(event.sender.id).slice(-5)}` : 'unknown';
    const kind = describeMessagingEvent(event);
    console.warn(
      `📥 [${platform} Webhook] standby event received and intentionally not answered; kind=${kind}, entry=${entry?.id || 'unknown'}, sender=${sender}`
    );
    if (config?._id) {
      await BotConfig.updateOne(
        { _id: config._id },
        {
          $set: {
            metaLastStandbyAt: new Date(),
            metaLastStandbyPlatform: platform,
            metaLastStandbyKind: kind,
            metaLastStandbyEntry: String(entry?.id || '').slice(0, 100),
            metaLastStandbySender: sender,
          },
        }
      ).catch((error) => {
        console.warn(`⚠️ [${platform} Webhook] Could not persist standby diagnostic: ${error.message}`);
      });
      await recordMessagingEventDiagnostics(config, platform, event, 'standby');
    }
  }
};

export const processMessagingEvent = async ({
  event,
  platform,
  config,
  entryId,
  handleDM,
  handlePostback = handlePostbackEvent,
}) => {
  if (!event) return;

  const senderId = event.sender?.id;
  if (isOwnAccount(senderId, config, entryId)) return;
  if (event.message?.is_echo || event.message?.is_self) return;
  if (event.message?.admin_text || event.message?.handoff_reason) {
    console.info(
      `ℹ️ [${platform} Webhook] Handoff context received; not treated as a customer DM (entry=${entryId || 'unknown'}).`
    );
    return;
  }
  if (event.message?.is_deleted || event.message?.is_unsupported) {
    console.info(
      `ℹ️ [${platform} Webhook] ${event.message.is_deleted ? 'deleted' : 'unsupported'} message ignored (entry=${entryId || 'unknown'}).`
    );
    return;
  }

  const dedupeId = getMessagingEventDedupeId(platform === 'instagram' ? 'ig' : 'fb', event, config.ownerId);
  if (dedupeId && isDuplicateEvent(dedupeId)) {
    console.info(`↩️ [${platform} Webhook] Evento duplicado ignorado (${describeMessagingEvent(event)}).`);
    return;
  }

  const eventKind = describeMessagingEvent(event);
  const maskedSender = senderId ? `…${String(senderId).slice(-5)}` : 'unknown';
  await recordMessagingEventDiagnostics(config, platform, event, eventKind);
  console.info(`📨 [${platform} Webhook] ${eventKind} recibido; sender=${maskedSender}.`);

  try {
    let processed = true;
    if (event.postback) {
      processed = await handlePostback(event, platform);
    } else if (event.message) {
      processed = await handleDM(event);
    } else {
      // Delivery/read/reaction notifications are not DM work and are safely ignored.
      return;
    }

    if (dedupeId && processed === false) {
      releaseEvent(dedupeId);
      console.warn(`⚠️ [${platform} Webhook] ${eventKind} no procesado; se libera el dedupe para permitir reintento.`);
    }
  } catch (error) {
    releaseEvent(dedupeId);
    console.error(
      `❌ [${platform} Webhook] Error procesando ${eventKind} de sender=${maskedSender}:`,
      error.message
    );
  }
};

/**
 * Human-readable summary of what a webhook entry actually contained, so
 * Settings can show "DM de Instagram" instead of only "Instagram".
 */
const describeWebhookEntry = (platform, entry) => {
  const label = platform === 'instagram' ? 'Instagram' : 'Facebook';
  const kinds = [];
  for (const change of entry.changes || []) {
    if (change.field === 'comments') kinds.push('Comentario');
    else if (change.field === 'messages') kinds.push('Mensaje');
    else if (change.field === 'messaging_postbacks') kinds.push('Botón');
    else if (change.field === 'feed') {
      kinds.push(change.value?.item === 'comment' ? 'Comentario' : 'Publicación');
    }
  }
  for (const event of entry.messaging || []) {
    kinds.push(describeMessagingEvent(event));
  }
  for (const event of entry.standby || []) {
    kinds.push(`Standby:${describeMessagingEvent(event)}`);
  }
  const unique = [...new Set(kinds)];
  return unique.length ? `${unique.join('/')} de ${label}` : `Evento de ${label}`;
};

/**
 * Route the webhook payload to the correct service handler.
 * @param {object} body - Parsed JSON body from Meta
 */
const processWebhookEvent = async (body) => {
  try {
    if (!body || !body.object) {
      console.warn('⚠️ Webhook payload has no object; event ignored.');
      return;
    }
    console.log(`📩 Webhook received: object=${body.object}, entries=${body.entry?.length || 0}`);

    if (!['instagram', 'page', 'whatsapp_business_account'].includes(body.object)) {
      console.warn(`⚠️ Unsupported Meta webhook object=${body.object}; no handler is registered.`);
      return;
    }

    // ── WhatsApp Business Cloud API ──────────────────────────────────────────
    if (body.object === 'whatsapp_business_account') {
      for (const entry of body.entry || []) {
        await handleIncomingWhatsAppWebhook(entry);
      }
      return;
    }

    // ── Instagram ────────────────────────────────────────────────────────────
    if (body.object === 'instagram') {
      for (const entry of body.entry || []) {
        const entryIds = collectEntryIds(entry);
        let config;
        try {
          config = await resolveTenantForEntry('instagram', entryIds);
        } catch (error) {
          console.error(`❌ [Instagram Webhook entry=${entry?.id || 'unknown'}] Tenant lookup failed:`, error.message);
          continue;
        }
        if (!config) {
          console.warn(
            `⚠️  No tenant found for Instagram entry IDs=${entryIds.join(', ') || entry?.id || 'unknown'}`
          );
          continue;
        }
        console.log(
          `🔍 [IG entry=${entry.id}] changes=${(entry.changes || []).map((c) => c.field).join(',') || 'none'} messaging=${entry.messaging?.length || 0} standby=${entry.standby?.length || 0} tenant=${config.ownerId}`
        );
        await BotConfig.updateOne(
          { _id: config._id },
          {
            $set: {
              metaLastWebhookAt: new Date(),
              metaLastWebhookKind: describeWebhookEntry('instagram', entry),
            },
          }
        ).catch((error) => {
          console.warn(`⚠️ [IG Webhook entry=${entry.id}] Could not persist webhook diagnostic: ${error.message}`);
        });

        await runWithTenant({ ownerId: config.ownerId, config }, async () => {
          // Instagram comments and messaging callbacks may arrive in changes[].
          for (const change of entry.changes || []) {
            if (change.field === 'comments') {
              const cid = change.value?.id || change.value?.comment_id;
              if (!cid) {
                console.warn(`⚠️ [Instagram Webhook entry=${entry.id}] Comment event has no comment id.`);
                continue;
              }
              if (isOwnAccount(change.value?.from?.id, config, entry.id)) continue;
              if (isDuplicateEvent(`ig_c:${config.ownerId}:${cid}`)) continue;
              console.info(`💬 [Instagram Webhook] Comentario recibido; entry=${entry.id}, comment=${cid}, tenant=${config.ownerId}.`);
              try {
                await handleIncomingComment(change);
              } catch (error) {
                console.error(`❌ [Instagram Webhook] Error procesando comentario ${cid || 'unknown'}:`, error.message);
              }
            }
            for (const messagingEvent of extractMessagingEventsFromChange(change)) {
              await processMessagingEvent({
                event: messagingEvent,
                platform: 'instagram',
                config,
                entryId: entry.id,
                handleDM: handleIncomingDM,
              });
            }
          }

          // Standard Instagram DMs and button postbacks use entry.messaging[].
          for (const messagingEvent of entry.messaging || []) {
            await processMessagingEvent({
              event: messagingEvent,
              platform: 'instagram',
              config,
              entryId: entry.id,
              handleDM: handleIncomingDM,
            });
          }
          // Some IG setups deliver button clicks to standby when another app has
          // thread control. Process ONLY our own automation postbacks so the
          // follow-up is not lost; other standby events remain observation-only.
          for (const standbyEvent of entry.standby || []) {
            const standbyPayload = standbyEvent?.postback?.payload || standbyEvent?.message?.quick_reply?.payload || '';
            if (String(standbyPayload).startsWith('AUTO_FLOW:')) {
              console.warn(`⚠️ [Instagram Webhook] Procesando postback AUTO_FLOW recibido en standby (posible handover activo).`);
              await processMessagingEvent({
                event: standbyEvent,
                platform: 'instagram',
                config,
                entryId: entry.id,
                handleDM: handleIncomingDM,
              });
            }
          }
          await logStandbyEvents('Instagram', entry, config);
        });
      }
    }

    // ── Facebook Page ────────────────────────────────────────────────────────
    if (body.object === 'page') {
      for (const entry of body.entry || []) {
        const entryIds = collectEntryIds(entry);
        let config;
        try {
          config = await resolveTenantForEntry('page', entryIds);
        } catch (error) {
          console.error(`❌ [Page Webhook entry=${entry?.id || 'unknown'}] Tenant lookup failed:`, error.message);
          continue;
        }
        if (!config) {
          console.warn(
            `⚠️  No tenant found for Facebook Page entry IDs=${entryIds.join(', ') || entry?.id || 'unknown'}`
          );
          continue;
        }
        console.log(
          `🔍 [Page entry=${entry.id}] changes=${(entry.changes || []).map((c) => c.field).join(',') || 'none'} messaging=${entry.messaging?.length || 0} standby=${entry.standby?.length || 0} tenant=${config.ownerId}`
        );
        await BotConfig.updateOne(
          { _id: config._id },
          {
            $set: {
              metaLastWebhookAt: new Date(),
              metaLastWebhookKind: describeWebhookEntry('facebook', entry),
            },
          }
        ).catch((error) => {
          console.warn(`⚠️ [Page Webhook entry=${entry.id}] Could not persist webhook diagnostic: ${error.message}`);
        });

        await runWithTenant({ ownerId: config.ownerId, config }, async () => {
          // Facebook comments and messaging callbacks may arrive in changes[].
          for (const change of entry.changes || []) {
            const isFeedComment =
              change.field === 'feed' &&
              (change.value?.item === 'comment' ||
                (Boolean(change.value?.comment_id) && change.value?.verb === 'add'));
            if (isFeedComment) {
              const cid = change.value?.comment_id || change.value?.id;
              if (!cid) {
                console.warn(`⚠️ [Page Webhook entry=${entry.id}] Comment event has no comment id.`);
                continue;
              }
              if (isOwnAccount(change.value?.from?.id, config, entry.id)) continue;
              if (isDuplicateEvent(`fb_c:${config.ownerId}:${cid}`)) continue;
              console.info(`💬 [Facebook Webhook] Comentario recibido; entry=${entry.id}, comment=${cid}, tenant=${config.ownerId}.`);
              try {
                await handleFBComment(change);
              } catch (error) {
                console.error(
                  `❌ [Facebook Webhook page=${entry.id} tenant=${config.ownerId}] Error procesando comentario ${cid || 'unknown'}:`,
                  error.message
                );
              }
            }
            for (const messagingEvent of extractMessagingEventsFromChange(change)) {
              await processMessagingEvent({
                event: messagingEvent,
                platform: 'facebook',
                config,
                entryId: entry.id,
                handleDM: handleFBDM,
              });
            }
          }

          // Facebook Messenger DMs and button postbacks use entry.messaging[].
          for (const messagingEvent of entry.messaging || []) {
            await processMessagingEvent({
              event: messagingEvent,
              platform: 'facebook',
              config,
              entryId: entry.id,
              handleDM: handleFBDM,
            });
          }
          // Same standby fallback for Facebook button clicks.
          for (const standbyEvent of entry.standby || []) {
            const standbyPayload = standbyEvent?.postback?.payload || standbyEvent?.message?.quick_reply?.payload || '';
            if (String(standbyPayload).startsWith('AUTO_FLOW:')) {
              console.warn(`⚠️ [Facebook Webhook] Procesando postback AUTO_FLOW recibido en standby (posible handover activo).`);
              await processMessagingEvent({
                event: standbyEvent,
                platform: 'facebook',
                config,
                entryId: entry.id,
                handleDM: handleFBDM,
              });
            }
          }
          await logStandbyEvents('Facebook', entry, config);
        });
      }
    }
  } catch (error) {
    console.error('❌ Error processing webhook event:', error.message);
  }
};

export default router;
