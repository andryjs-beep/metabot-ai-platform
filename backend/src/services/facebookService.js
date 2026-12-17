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
import Product from '../models/Product.js';
import { generateAIResponse } from './aiService.js';
import {
  findMatchingAutomation,
  executeCommentAutomation,
  tryHandleButtonClickMessage,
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

// ─── Comment Handler ──────────────────────────────────────────────────────────

/**
 * Handle an incoming Facebook post comment from the webhook.
 *
 * @param {object} webhookData - Parsed webhook change value object.
 */
export const handleIncomingComment = async (webhookData) => {
  try {
    const { value } = webhookData;
    if (!value) return;

    const commentId = value.comment_id || value.id;
    const userId = value.from?.id || 'unknown';
    const userName = value.from?.name || 'Facebook User';
    const text = value.message || '';
    const postId = value.post_id || null;

    if (!commentId) return;
    // Ignore edits, deletions, or replies to comments (prevents bot reply loops)
    if (value.verb && value.verb !== 'add') return;
    if (value.parent_id && value.parent_id !== postId) return;

    const config = await BotConfig.getSingleton();
    if (
      userId === config.metaPageId ||
      userId === config.metaInstagramAccountId
    ) {
      return;
    }

    const ownerId = getTenantOwnerId();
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
            postId,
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

    // Check if there is a per-post ManyChat-style automation
    const automation = await findMatchingAutomation('facebook', postId, text);
    if (automation) {
      let aiFallback = null;
      if ((!automation.commentReplies || automation.commentReplies.length === 0) && automation.useAI) {
        const { reply } = await generateAIResponse(text, []);
        aiFallback = reply;
      }

      const { commentReplyText } = await executeCommentAutomation({
        automation,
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
      console.log(`✅ [FB Automation] Executed flow for post ${postId}`);
      return;
    }

    if (!config.autoReplyComments) return;

    const { reply } = await generateAIResponse(text, []);

    await replyToFacebookComment(commentId, reply);

    await Message.findByIdAndUpdate(savedMsg._id, {
      aiReply: reply,
      replyStatus: 'sent',
      sentAt: new Date(),
    });

    console.log(`✅ [FB Comment] Replied to comment ${commentId}`);
  } catch (error) {
    console.error('❌ [FB Comment] Error handling comment:', error.message);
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
  try {
    const senderId = webhookData.sender?.id;
    const msgText = webhookData.message?.text || '';
    const timestamp = parseMetaTimestamp(webhookData.timestamp);
    const mediaUrl =
      webhookData.message?.attachments?.[0]?.payload?.url || null;

    if (!senderId) return;

    const config = await BotConfig.getSingleton();
    // Don't reply to our own outgoing messages (prevents infinite echo loops)
    if (
      senderId === config.metaPageId ||
      senderId === config.metaInstagramAccountId
    ) {
      return;
    }

    // Handle button taps delivered as text/quick_reply instead of postback
    const handledButton = await tryHandleButtonClickMessage(
      'facebook',
      senderId,
      msgText,
      webhookData.message?.quick_reply?.payload || ''
    );
    if (handledButton) return;

    // Fetch user profile (best-effort)
    const userInfo = await getUserInfo(senderId, 'facebook');
    const userName = userInfo?.name || 'Facebook User';
    const userProfilePic = userInfo?.profile_pic || null;

    const ownerId = getTenantOwnerId();
    // Find or create conversation. If a legacy single-tenant unique index
    // rejects the insert, drop it and retry once.
    const conversation = await retryAfterLegacyIndexRepair('FB DM', () =>
      Conversation.findOneAndUpdate(
        { ownerId, platform: 'facebook', userId: senderId },
        {
          $setOnInsert: {
            ownerId,
            platform: 'facebook',
            userId: senderId,
          },
          $set: {
            lastActivity: new Date(),
            lastUserInteractionAt: new Date(),
            isOpen: true,
            remarketingSent: false,
            ...(userName !== 'Facebook User' && { userName }),
            ...(userProfilePic && { userProfilePic }),
          },
        },
        { upsert: true, new: true }
      )
    );

    // Append incoming message and persist it immediately so it is not lost
    // if the AI request below fails.
    conversation.messages.push({
      role: 'user',
      content: msgText,
      mediaUrl,
      timestamp,
    });
    await conversation.save();

    if (!config.autoReplyDMs || conversation.aiPaused) {
      console.warn(
        `⏭️ [FB DM] Sin respuesta para ${config.businessName || config.ownerId} (${senderId}): ${
          !config.autoReplyDMs ? 'Auto-reply de DMs desactivado' : 'Conversación pausada por IA'
        }`
      );
      return;
    }

    const historyForAI = conversation.messages
      .slice(-11, -1)
      .map((m) => ({ role: m.role, content: m.content }));

    const { reply } = await generateAIResponse(msgText, historyForAI);
    const replyText = reply;

    // Optional configurable delay before sending reply
    if (Number(config?.replyDelayValue) > 0) {
      const unitMs = config.replyDelayUnit === 'minutes' ? 60_000 : 1_000;
      const delayMs = Math.min(Number(config.replyDelayValue) * unitMs, 5 * 60_000);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    await sendFacebookDM(senderId, replyText);

    conversation.messages.push({
      role: 'assistant',
      content: replyText,
      timestamp: new Date(),
    });
    conversation.lastActivity = new Date();
    conversation.lastUserInteractionAt = new Date();
    conversation.isOpen = true;
    conversation.remarketingSent = false;
    await conversation.save();

    console.log(`✅ [FB DM] Replied to user ${senderId}`);
  } catch (error) {
    console.error('❌ [FB DM] Error handling DM:', error.message);
  }
};
