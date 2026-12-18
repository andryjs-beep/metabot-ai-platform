/**
 * src/services/facebookService.js
 * Processes incoming Facebook webhook events (comments & Messenger DMs).
 * Mirrors instagramService but uses Facebook-specific Meta API endpoints.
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
import {
  findAutomationForPost,
  matchesAutomationTrigger,
  executeCommentAutomation,
  tryHandleButtonClickMessage,
  sanitizePublicReply,
} from './automationService.js';
import {
  replyToFacebookComment,
  sendFacebookDM,
  getUserInfo,
} from './metaApi.js';

// Catalog intent keywords (same set as Instagram)
const CATALOG_KEYWORDS = [
  'precio', 'precios', 'catalogo', 'catálogo', 'productos', 'producto',
  'catalog', 'price', 'prices', 'product', 'products', 'comprar', 'buy',
  'tienda', 'shop', 'store', 'costo', 'cost',
];

const hasCatalogIntent = (text) => {
  if (!text) return false;
  const lower = text.toLowerCase();
  return CATALOG_KEYWORDS.some((kw) => lower.includes(kw));
};

/**
 * Build a human-readable product catalog summary.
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
 * Handle an incoming Facebook post comment from the webhook.
 *
 * @param {object} webhookData - Parsed webhook change value object.
 */
export const handleIncomingComment = async (webhookData) => {
  let config = null;
  let postId = '';
  let text = '';

  try {
    const { value } = webhookData;
    if (!value) return;

    const commentId = value.comment_id || value.id;
    const userId = value.from?.id || 'unknown';
    const userName = value.from?.name || 'Facebook User';
    text = value.message || '';
    postId = value.post_id || '';

    if (!commentId) return;
    // Ignore edits, deletions, or replies to comments (prevents bot reply loops)
    if (value.verb && value.verb !== 'add') return;
    if (value.parent_id && value.parent_id !== postId) return;

    const ownerId = getTenantOwnerId();
    if (!ownerId) throw new Error('Facebook comment webhook has no tenant context.');
    config = await BotConfig.getForUser(ownerId);
    if (
      userId === config.metaPageId ||
      userId === config.metaInstagramAccountId
    ) {
      return;
    }

    // Upsert to avoid duplicates
    const savedMsg = await retryAfterLegacyIndexRepair('FB Comment', () =>
      Message.findOneAndUpdate(
        { ownerId, messageId: commentId },
        {
          $setOnInsert: {
            ownerId,
            platform: 'facebook',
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

    if (savedMsg.replyStatus !== 'pending') return;

    // Look up the post's flow WITHOUT the keyword filter first. An active flow
    // for this post owns the comment, so the generic AI auto-reply can never
    // hijack it (for example when keywords have typos like "Preciioooo").
    const postAutomation = await findAutomationForPost('facebook', postId);

    if (postAutomation && postAutomation.isActive !== false) {
      if (!matchesAutomationTrigger(postAutomation, text)) {
        const keywords = (postAutomation.keywords || [])
          .map((k) => String(k).trim())
          .filter(Boolean);
        const note = `El flujo de esta publicación no se ejecutó porque el comentario no coincidió con sus palabras clave (${keywords.join(
          ', '
        )}). Revisa las palabras clave en Automations; no se respondió con la IA general para respetar el flujo.`;
        console.log(`⏭️ [FB Comment] ${note} post=${postId} texto="${text}"`);
        await recordCommentOutcome(config, {
          platform: 'facebook',
          postId,
          route: 'flow-keyword-miss',
          note,
          comment: text,
        });
        return;
      }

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
        platform: 'facebook',
        aiReplyFallback: aiFallback,
      });

      if (commentReplyText) {
        await Message.findByIdAndUpdate(savedMsg._id, {
          aiReply: commentReplyText,
          replyStatus: 'sent',
          sentAt: new Date(),
        });
      }

      const route = aiFallback ? 'flow-ai' : commentReplyText ? 'flow-fixed' : 'flow-no-public';
      const note = aiFallback
        ? 'Flujo de la publicación ejecutado: no tenía respuestas fijas guardadas, así que la IA respondió el comentario como respaldo.'
        : commentReplyText
          ? 'Flujo de la publicación ejecutado: se respondió con una de las respuestas fijas configuradas.'
          : 'Flujo de la publicación ejecutado sin respuesta pública (no hay respuestas fijas y la IA de la publicación está desactivada).';
      console.log(`✅ [FB Automation] ${note} post=${postId}`);
      await recordCommentOutcome(config, {
        platform: 'facebook',
        postId,
        route,
        note,
        comment: text,
        reply: commentReplyText || '',
      });
      return;
    }

    // Only posts WITHOUT an active flow fall through to the general AI reply.
    if (!config.autoReplyComments) {
      const note = postAutomation
        ? 'El flujo de esta publicación está pausado y "Responder comentarios con IA" está desactivado: no se respondió.'
        : 'Esta publicación no tiene un flujo activo y "Responder comentarios con IA" está desactivado: no se respondió.';
      console.log(`⏭️ [FB Comment] ${note} post=${postId || '(sin post)'}`);
      await recordCommentOutcome(config, {
        platform: 'facebook',
        postId,
        route: 'no-reply',
        note,
        comment: text,
      });
      return;
    }

    const { reply } = await generateAIResponse(text, [], null, COMMENT_AI_INSTRUCTIONS, ownerId);
    const cleanReply = sanitizePublicReply(reply);

    await replyToFacebookComment(commentId, cleanReply);

    await Message.findByIdAndUpdate(savedMsg._id, {
      aiReply: cleanReply,
      replyStatus: 'sent',
      sentAt: new Date(),
    });

    const note = postAutomation
      ? 'El flujo de esta publicación está pausado; respondió la IA general porque "Responder comentarios con IA" está activado. Activa el flujo en Automations para usar tus respuestas fijas.'
      : 'Esta publicación no tiene un flujo activo; respondió la IA general porque "Responder comentarios con IA" está activado. Aplica un flujo a esta publicación en Automations si querías usar tus respuestas fijas.';
    console.log(`✅ [FB Comment] ${note} post=${postId || '(sin post)'}`);
    await recordCommentOutcome(config, {
      platform: 'facebook',
      postId,
      route: 'ai-general',
      note,
      comment: text,
      reply: cleanReply,
    });
  } catch (error) {
    console.error(
      `❌ [FB Comment page=${config?.metaPageId || 'unknown'} tenant=${config?.ownerId || 'unknown'}] Error handling comment:`,
      error.message
    );
    await recordCommentOutcome(config, {
      platform: 'facebook',
      postId,
      route: 'error',
      note: `Error al procesar el comentario: ${error.message}`,
      comment: text,
    });
  }
};

// ─── DM Handler ───────────────────────────────────────────────────────────────

/**
 * Handle an incoming Facebook Messenger message from the webhook.
 *
 * @param {object} webhookData - Parsed messaging entry object.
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
    // Don't reply to our own outgoing messages (prevents infinite echo loops).
    if (
      senderId === config.metaPageId ||
      senderId === config.metaInstagramAccountId
    ) {
      return true;
    }

    // Find or create the conversation and persist the inbound message in one
    // atomic operation, BEFORE the profile lookup, button flow or AI work. A
    // slow Meta profile request or AI failure can then never hide the DM from
    // Messages. If a legacy single-tenant unique index rejects the insert,
    // drop it and retry once.
    stage = 'guardar mensaje entrante';
    const conversation = await retryAfterLegacyIndexRepair('FB DM', () =>
      Conversation.findOneAndUpdate(
        { ownerId, platform: 'facebook', userId: senderId },
        {
          $setOnInsert: {
            ownerId,
            platform: 'facebook',
            userId: senderId,
            userName: 'Facebook User',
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
      'facebook',
      'stored',
      'El DM entrante se guardó en Messages.',
      senderId
    );

    // Handle button taps delivered as text/quick_reply instead of postback.
    // The inbound tap is already stored, so even if this flow fails the
    // message remains visible in Messages.
    stage = 'reconocer clic del flujo';
    const handledButton = await tryHandleButtonClickMessage(
      'facebook',
      senderId,
      msgText,
      webhookData.message?.quick_reply?.payload || ''
    );
    if (handledButton) return true;

    // Profile lookup is cosmetic and optional; it runs after the message is
    // already saved and is bounded by a short timeout inside getUserInfo.
    stage = 'obtener perfil del cliente';
    try {
      const userInfo = await getUserInfo(senderId, 'facebook');
      senderName =
        userInfo?.name && userInfo.name !== 'Unknown User'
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
          'facebook',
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
      await recordDmOutcome(config, 'facebook', 'stored_no_reply', note, senderName || senderId);
      console.warn(`⏭️ [FB DM] ${note} (${senderId})`);
      return true;
    }

    stage = 'generar respuesta de IA';
    const historyForAI = conversation.messages
      .slice(-11, -1)
      .map((m) => ({ role: m.role, content: m.content }));

    const { reply } = await generateAIResponse(msgText, historyForAI, null, '', ownerId);
    const replyText = reply;

    // Optional configurable delay before sending reply
    if (Number(config?.replyDelayValue) > 0) {
      const unitMs = config.replyDelayUnit === 'minutes' ? 60_000 : 1_000;
      const delayMs = Math.min(Number(config.replyDelayValue) * unitMs, 5 * 60_000);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    stage = 'enviar respuesta por Facebook';
    await sendFacebookDM(senderId, replyText);

    // Persist the AI reply atomically, so a concurrent inbound message cannot
    // be overwritten by a stale save() of this conversation document.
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

    await recordDmOutcome(config, 'facebook', 'replied', 'DM guardado y respondido por Facebook.', senderName || senderId);
    console.log(`✅ [FB DM] Replied to user ${senderId}`);
    return true;
  } catch (error) {
    await recordDmOutcome(config, 'facebook', 'error', `${stage}: ${error.message}`, senderName || senderId);
    console.error(`❌ [FB DM] Error handling DM from ${senderId || 'unknown'} at ${stage}:`, error.message);
    return false;
  }
};
