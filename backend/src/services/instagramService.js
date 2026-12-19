/**
 * src/services/instagramService.js
 * Processes incoming Instagram webhook events (comments & DMs).
 * Orchestrates: DB persistence → AI generation → Meta reply.
 */

import BotConfig from '../models/BotConfig.js';
import Message from '../models/Message.js';
import Conversation from '../models/Conversation.js';
import { getTenantOwnerId } from '../utils/tenantContext.js';
import { retryAfterLegacyIndexRepair } from '../utils/legacyIndexes.js';
import { recordCommentOutcome } from '../utils/commentDiagnostics.js';
import { recordDmOutcome } from '../utils/dmDiagnostics.js';
import Product from '../models/Product.js';
import { generateAIResponse } from './aiService.js';
import { syncLeadAndMaybeCreateOrder, buildLeadPromptInstructions } from './leadOrderService.js';
import {
  findAutomationForComment,
  matchesAutomationTrigger,
  executeCommentAutomation,
  tryHandleButtonClickMessage,
  sanitizePublicReply,
} from './automationService.js';
import {
  replyToInstagramComment,
  sendInstagramDM,
  getUserInfo,
  getPostPreview,
} from './metaApi.js';

// Keywords that signal the user is asking about the product catalog
const CATALOG_KEYWORDS = [
  'precio', 'precios', 'catalogo', 'catálogo', 'productos', 'producto',
  'catalog', 'price', 'prices', 'product', 'products', 'comprar', 'buy',
  'tienda', 'shop', 'store', 'costo', 'cost',
];

/**
 * Check if a text contains catalog-related keywords.
 * @param {string} text
 * @returns {boolean}
 */
const hasCatalogIntent = (text) => {
  if (!text) return false;
  const lower = text.toLowerCase();
  return CATALOG_KEYWORDS.some((kw) => lower.includes(kw));
};

/**
 * True only when the sender is the Instagram account (or Page) of the active
 * tenant. The old single-tenant META_INSTAGRAM_ACCOUNT_ID environment variable
 * is intentionally NOT used here: it can still hold the ID of a different
 * Instagram account, and comparing against it silently drops real DMs/comments
 * from that account in a multi-tenant installation.
 */
const isOwnInstagramAccount = (id, config) => {
  if (!id) return false;
  const value = String(id);
  return Boolean(
    (config?.metaInstagramAccountId &&
      value === String(config.metaInstagramAccountId)) ||
      (config?.metaPageId && value === String(config.metaPageId))
  );
};

/**
 * Cache the commented post's preview (image, permalink, caption) on the saved
 * comment in the background. It never blocks the webhook reply: if Meta
 * rejects the lookup the comment is processed exactly as before.
 */
const attachPostPreview = (messageDocId, platform, postId) => {
  if (!messageDocId || !postId) return;
  getPostPreview(platform, postId)
    .then((preview) => {
      const updates = {};
      if (preview?.thumbnail) updates.postThumbnail = preview.thumbnail;
      if (preview?.permalink) updates.postPermalink = preview.permalink;
      if (preview?.caption) updates.postCaption = String(preview.caption).slice(0, 500);
      if (Object.keys(updates).length === 0) return null;
      return Message.updateOne({ _id: messageDocId }, { $set: updates });
    })
    .catch(() => {});
};

/**
 * Build a human-readable catalog summary from active products.
 * @returns {Promise<string>}
 */
const buildCatalogText = async () => {
  const ownerId = getTenantOwnerId();
  const products = await Product.find({ ...(ownerId && { ownerId }), isActive: true }).lean();
  if (!products.length) return 'No tenemos productos disponibles en este momento.';

  const lines = products.map((p, i) => {
    let line = `${i + 1}. *${p.name}*`;
    if (p.description) line += ` — ${p.description}`;
    if (p.price) line += ` | Precio: ${p.price} ${p.currency}`;
    if (p.link) line += ` | Más info: ${p.link}`;
    return line;
  });

  return `📦 *Nuestro Catálogo:*\n\n${lines.join('\n')}\n\n¿Te gustaría más información sobre algún producto?`;
};

// Public comment replies should be short and plain text (Meta comments do not
// render markdown). Applied whenever the AI answers a comment.
const COMMENT_AI_INSTRUCTIONS =
  'Estás respondiendo a un comentario público en redes sociales. Responde en 1 a 3 frases, claro y directo, sin formato markdown ni asteriscos.';

// ─── Comment Handler ──────────────────────────────────────────────────────────

/**
 * Handle an incoming Instagram comment from the webhook.
 *
 * @param {object} webhookData - The parsed webhook entry/change object.
 */
export const handleIncomingComment = async (webhookData) => {
  let config = null;
  let postId = '';
  let text = '';
  let savedCommentId = null;

  try {
    const { value } = webhookData;
    if (!value) return;

    const commentId = value.id;
    const userId = value.from?.id || 'unknown';
    const userName = value.from?.username
      ? `@${value.from.username}`
      : value.from?.name || 'Instagram User';
    text = value.text || '';
    postId = value.media?.id || '';

    if (!commentId) return;
    // Ignore replies to existing comments (e.g. our own bot replies)
    if (value.parent_id) return;

    const ownerId = getTenantOwnerId();
    if (!ownerId) throw new Error('Instagram comment webhook has no tenant context.');
    config = await BotConfig.getForUser(ownerId);
    if (isOwnInstagramAccount(userId, config)) {
      return;
    }

    // Persist the comment (upsert by ownerId + messageId to avoid duplicates)
    const savedMsg = await retryAfterLegacyIndexRepair('IG Comment', () =>
      Message.findOneAndUpdate(
        { ownerId, messageId: commentId },
        {
          $setOnInsert: {
            ownerId,
            platform: 'instagram',
            type: 'comment',
            messageId: commentId,
            postId: postId || null,
            userId,
            userName,
            content: text,
            replyStatus: 'pending',
          },
        },
        { upsert: true, new: true }
      )
    );

    // If this was already processed, skip
    if (savedMsg.replyStatus !== 'pending') return;
    savedCommentId = savedMsg._id;

    // Cache the post preview for the Comments page (best-effort, background).
    attachPostPreview(savedMsg._id, 'instagram', postId);

    // Resolve the flow that owns this comment: exact post flow first, then the
    // account-wide default flow (or the only active flow) so ads, dark posts
    // and newly published posts without their own flow keep working.
    const {
      automation: postAutomation,
      source: flowSource,
      activeFlowCount,
    } = await findAutomationForComment('instagram', postId, config, text);
    const isDefaultFlow = ['default', 'single', 'keyword-match', 'any-match'].includes(flowSource);
    const flowSourceLabel =
      flowSource === 'default'
        ? 'el flujo predeterminado de la cuenta'
        : flowSource === 'keyword-match'
          ? 'el flujo cuyas palabras clave coinciden con este comentario'
          : flowSource === 'any-match'
            ? 'el flujo activo configurado para cualquier comentario'
            : 'el único flujo activo de la cuenta';

    if (postAutomation && postAutomation.isActive !== false) {
      const triggerMatched = matchesAutomationTrigger(postAutomation, text);

      // A post-specific flow owns its comments even when the keyword does not
      // match. A default fallback flow does not own unrelated posts, so a
      // keyword miss lets the general AI setting answer below.
      if (!triggerMatched && !isDefaultFlow) {
        const keywords = (postAutomation.keywords || [])
          .map((k) => String(k).trim())
          .filter(Boolean);
        const note = `El flujo de esta publicación no se ejecutó porque el comentario no coincidió con sus palabras clave (${keywords.join(
          ', '
        )}). Revisa las palabras clave en Automations; no se respondió con la IA general para respetar el flujo.`;
        console.log(`⏭️ [IG Comment] ${note} post=${postId} texto="${text}"`);
        await recordCommentOutcome(config, {
          platform: 'instagram',
          postId,
          route: 'flow-keyword-miss',
          note,
          comment: text,
        });
        return;
      }

      if (triggerMatched) {
        let aiFallback = null;
        const hasFixedReplies = (postAutomation.commentReplies || []).some(
          (r) => r && String(r).trim()
        );
        if (!hasFixedReplies && postAutomation.useAI) {
          const { reply } = await generateAIResponse(text, [], null, COMMENT_AI_INSTRUCTIONS, ownerId);
          aiFallback = sanitizePublicReply(reply);
        }

        const { commentReplyText } = await executeCommentAutomation({
          automation: postAutomation,
          commentId,
          userId,
          userName,
          platform: 'instagram',
          aiReplyFallback: aiFallback,
        });

        if (commentReplyText) {
          await Message.findByIdAndUpdate(savedMsg._id, {
            aiReply: commentReplyText,
            replyStatus: 'sent',
            replySource: 'bot',
            sentAt: new Date(),
          });
        }

        const routeBase = aiFallback ? 'ai' : commentReplyText ? 'fixed' : 'no-public';
        const route = isDefaultFlow ? `flow-default-${routeBase}` : `flow-${routeBase}`;
        const sourcePrefix = isDefaultFlow
          ? `Se usó ${flowSourceLabel} porque esta publicación no tiene un flujo propio. `
          : '';
        const outcomeText = aiFallback
          ? 'La IA de la publicación respondió el comentario como respaldo porque el flujo no tiene respuestas fijas.'
          : commentReplyText
            ? 'Se respondió con una de las respuestas fijas configuradas.'
            : 'No hay respuestas fijas y la IA de la publicación está desactivada.';
        const note = `${sourcePrefix}Flujo ejecutado: ${outcomeText}`;
        console.log(`✅ [IG Automation] ${note} post=${postId}`);
        await recordCommentOutcome(config, {
          platform: 'instagram',
          postId,
          route,
          note,
          comment: text,
          reply: commentReplyText || '',
        });
        return;
      }
    }

    // Only posts WITHOUT an active flow (or a default flow whose keyword did
    // not match) fall through to the general AI reply.
    const pausedExactFlow =
      flowSource === 'post' && postAutomation && postAutomation.isActive === false;
    const defaultKeywordMiss = isDefaultFlow && postAutomation;
    const unavailableDefault = flowSource === 'default-unavailable';

    if (!config.autoReplyComments) {
      let note;
      if (pausedExactFlow) {
        note = 'El flujo de esta publicación está pausado y "Responder comentarios con IA" está desactivado: no se respondió.';
      } else if (defaultKeywordMiss) {
        note = `El comentario no coincidió con las palabras clave de ${flowSourceLabel} y "Responder comentarios con IA" está desactivado: no se respondió.`;
      } else if (unavailableDefault) {
        note = 'El flujo predeterminado de la cuenta está pausado o ya no existe, y "Responder comentarios con IA" está desactivado: no se respondió. Activa o elige otro flujo predeterminado en Automations.';
      } else if (activeFlowCount > 1) {
        note = 'Esta publicación no tiene un flujo propio y la cuenta tiene varios flujos activos sin un flujo predeterminado elegido, y "Responder comentarios con IA" está desactivado: no se respondió. Elige un flujo predeterminado en Automations.';
      } else {
        note = 'Esta publicación no tiene un flujo activo y "Responder comentarios con IA" está desactivado: no se respondió.';
      }
      console.log(`⏭️ [IG Comment] ${note} post=${postId || '(sin post)'}`);
      await recordCommentOutcome(config, {
        platform: 'instagram',
        postId,
        route: 'no-reply',
        note,
        comment: text,
      });
      return;
    }

    // Generate AI reply
    const { reply } = await generateAIResponse(text, [], null, COMMENT_AI_INSTRUCTIONS, ownerId);
    const cleanReply = sanitizePublicReply(reply);
    if (!cleanReply) {
      throw new Error('La IA no generó una respuesta para este comentario.');
    }

    // Send the reply via Meta
    await replyToInstagramComment(commentId, cleanReply);

    // Update the DB record
    await Message.findByIdAndUpdate(savedMsg._id, {
      aiReply: cleanReply,
      replyStatus: 'sent',
      replySource: 'bot',
      sentAt: new Date(),
    });

    let note;
    if (pausedExactFlow) {
      note = 'El flujo de esta publicación está pausado; respondió la IA general porque "Responder comentarios con IA" está activado. Activa el flujo en Automations para usar tus respuestas fijas.';
    } else if (defaultKeywordMiss) {
      note = `El comentario no coincidió con las palabras clave de ${flowSourceLabel}; respondió la IA general porque "Responder comentarios con IA" está activado.`;
    } else if (unavailableDefault) {
      note = 'El flujo predeterminado de la cuenta está pausado o ya no existe; respondió la IA general porque "Responder comentarios con IA" está activado. Activa o elige un flujo predeterminado en Automations.';
    } else if (activeFlowCount > 1) {
      note = 'Esta publicación no tiene un flujo propio y la cuenta tiene varios flujos activos sin un flujo predeterminado elegido; respondió la IA general porque "Responder comentarios con IA" está activado. Elige un flujo predeterminado en Automations para que también responda en anuncios y publicaciones nuevas.';
    } else {
      note = 'Esta publicación no tiene un flujo activo; respondió la IA general porque "Responder comentarios con IA" está activado. Configura un flujo predeterminado en Automations para responder anuncios y publicaciones sin flujo propio.';
    }
    console.log(`✅ [IG Comment] ${note} post=${postId || '(sin post)'}`);
    await recordCommentOutcome(config, {
      platform: 'instagram',
      postId,
      route: 'ai-general',
      note,
      comment: text,
      reply: cleanReply,
    });
  } catch (error) {
    console.error(
      `❌ [IG Comment page=${config?.metaPageId || 'unknown'} ig=${config?.metaInstagramAccountId || 'unknown'} tenant=${config?.ownerId || 'unknown'}] Error handling comment:`,
      error.message
    );
    if (savedCommentId) {
      await Message.updateOne(
        { _id: savedCommentId, replyStatus: 'pending' },
        { $set: { replyStatus: 'failed' } }
      ).catch(() => {});
    }
    await recordCommentOutcome(config, {
      platform: 'instagram',
      postId,
      route: 'error',
      note: `Error al procesar el comentario: ${error.message}`,
      comment: text,
    });
  }
};

// ─── DM Handler ───────────────────────────────────────────────────────────────

/**
 * Handle an incoming Instagram Direct Message from the webhook.
 *
 * @param {object} webhookData - The parsed messaging entry object.
 */
const parseMetaTimestamp = (ts) => {
  if (!ts) return new Date();
  const num = Number(ts);
  if (!Number.isFinite(num)) return new Date();
  const d = new Date(num > 1e12 ? num : num * 1000);
  return Number.isNaN(d.getTime()) ? new Date() : d;
};

export const handleIncomingDM = async (webhookData) => {
  let config = null;
  let senderId = '';
  let senderName = '';
  let stage = 'validar evento';

  try {
    senderId = webhookData.sender?.id;
    const msgText = webhookData.message?.text || '';
    const timestamp = parseMetaTimestamp(webhookData.timestamp);
    const mediaUrl =
      webhookData.message?.attachments?.[0]?.payload?.url || null;

    if (!senderId) return false;

    const ownerId = getTenantOwnerId();
    if (!ownerId) throw new Error('El webhook no tiene un tenant resuelto.');
    stage = 'cargar configuración del negocio';
    config = await BotConfig.getForUser(ownerId);
    if (!config || String(config.ownerId) !== String(ownerId)) {
      throw new Error('No se encontró el BotConfig del tenant que recibió el DM.');
    }
    // Only the active tenant's own account is an echo. Never compare against
    // the legacy META_INSTAGRAM_ACCOUNT_ID environment variable here: in a
    // multi-tenant install it may still hold a different account's ID and
    // would silently discard real DMs from that account.
    if (isOwnInstagramAccount(senderId, config)) {
      return true;
    }

    // Find or create the conversation and persist the inbound message in one
    // atomic operation, BEFORE the profile lookup, button flow or AI work. A
    // slow Meta profile request or AI failure can then never hide the DM from
    // Messages. If a legacy single-tenant unique index rejects the insert,
    // drop it and retry once.
    stage = 'guardar mensaje entrante';
    const conversation = await retryAfterLegacyIndexRepair('IG DM', () =>
      Conversation.findOneAndUpdate(
        { ownerId, platform: 'instagram', userId: senderId },
        {
          $setOnInsert: {
            ownerId,
            platform: 'instagram',
            userId: senderId,
            userName: 'Instagram User',
          },
          $set: {
            lastActivity: new Date(),
            lastUserInteractionAt: new Date(),
            isOpen: true,
            remarketingSent: false,
          },
          $push: {
            messages: {
              role: 'user',
              content: msgText,
              mediaUrl,
              timestamp,
            },
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      )
    );
    await recordDmOutcome(
      config,
      'instagram',
      'stored',
      'El DM entrante se guardó en Messages.',
      senderId
    );

    // Handle button taps that Instagram delivers as text/quick_reply instead
    // of postback. The inbound tap is already stored, so even if this flow
    // fails the message remains visible in Messages.
    stage = 'reconocer clic del flujo';
    const handledButton = await tryHandleButtonClickMessage(
      'instagram',
      senderId,
      msgText,
      webhookData.message?.quick_reply?.payload || ''
    );
    if (handledButton) return true;

    // Profile lookup is cosmetic and optional; it runs after the message is
    // already saved and is bounded by a short timeout inside getUserInfo.
    stage = 'obtener perfil del cliente';
    try {
      const userInfo = await getUserInfo(senderId, 'instagram');
      senderName = userInfo?.username
        ? `@${userInfo.username}`
        : userInfo?.name && userInfo.name !== 'Unknown User'
          ? userInfo.name
          : '';
      if (senderName) {
        const profileUpdates = { userName: senderName };
        if (userInfo?.profile_pic) profileUpdates.userProfilePic = userInfo.profile_pic;
        await Conversation.updateOne(
          { _id: conversation._id },
          { $set: profileUpdates }
        ).catch(() => {});
        conversation.userName = senderName;
        await recordDmOutcome(
          config,
          'instagram',
          'stored',
          'El DM entrante se guardó en Messages.',
          senderName
        );
      }
    } catch {
      // The profile is cosmetic; never block the inbox because of it.
    }

    if (!config.autoReplyDMs || conversation.aiPaused) {
      const note = !config.autoReplyDMs
        ? 'El DM se guardó, pero la respuesta automática está desactivada en Settings.'
        : 'El DM se guardó, pero la IA está pausada para esta conversación.';
      await recordDmOutcome(config, 'instagram', 'stored_no_reply', note, senderName || senderId);
      console.warn(`⏭️ [IG DM] ${note} (${senderId})`);
      return true;
    }

    // Build history (last 10 turns to stay within context window)
    stage = 'generar respuesta de IA';
    const historyForAI = conversation.messages
      .slice(-11, -1) // exclude the message we just pushed
      .map((m) => ({ role: m.role, content: m.content }));

    const leadForm = await syncLeadAndMaybeCreateOrder({
      ownerId,
      conversation,
      platform: 'instagram',
      userId: senderId,
      userName: conversation.userName,
      msgText,
    });
    const leadInstructions = buildLeadPromptInstructions(leadForm);

    const { reply } = await generateAIResponse(msgText, historyForAI, null, leadInstructions, ownerId);
    const replyText = reply;

    // Optional configurable delay before sending reply
    if (Number(config?.replyDelayValue) > 0) {
      const unitMs = config.replyDelayUnit === 'minutes' ? 60_000 : 1_000;
      const delayMs = Math.min(Number(config.replyDelayValue) * unitMs, 5 * 60_000);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    // Send reply to Instagram
    stage = 'enviar respuesta por Instagram';
    await sendInstagramDM(senderId, replyText);

    // Persist AI reply in conversation history atomically, so a concurrent
    // inbound message cannot be overwritten by a stale save() of this doc.
    stage = 'guardar respuesta en Messages';
    const now = new Date();
    await Conversation.updateOne(
      { _id: conversation._id },
      {
        $push: {
          messages: {
            role: 'assistant',
            content: replyText,
            timestamp: now,
          },
        },
        $set: {
          lastActivity: now,
          lastUserInteractionAt: now,
          isOpen: true,
          remarketingSent: false,
        },
      }
    );

    await recordDmOutcome(config, 'instagram', 'replied', 'DM guardado y respondido por Instagram.', senderName || senderId);
    console.log(`✅ [IG DM] Replied to user ${senderId}`);
    return true;
  } catch (error) {
    await recordDmOutcome(config, 'instagram', 'error', `${stage}: ${error.message}`, senderName || senderId);
    console.error(`❌ [IG DM] Error handling DM from ${senderId || 'unknown'} at ${stage}:`, error.message);
    return false;
  }
};
