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
import Product from '../models/Product.js';
import { generateAIResponse } from './aiService.js';
import {
  findMatchingAutomation,
  executeCommentAutomation,
  tryHandleButtonClickMessage,
} from './automationService.js';
import {
  replyToInstagramComment,
  sendInstagramDM,
  getUserInfo,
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

// ─── Comment Handler ──────────────────────────────────────────────────────────

/**
 * Handle an incoming Instagram comment from the webhook.
 *
 * @param {object} webhookData - The parsed webhook entry/change object.
 */
export const handleIncomingComment = async (webhookData) => {
  try {
    const { value } = webhookData;
    if (!value) return;

    const commentId = value.id;
    const userId = value.from?.id || 'unknown';
    const userName = value.from?.username
      ? `@${value.from.username}`
      : value.from?.name || 'Instagram User';
    const text = value.text || '';
    const postId = value.media?.id || null;

    if (!commentId) return;
    // Ignore replies to existing comments (e.g. our own bot replies)
    if (value.parent_id) return;

    const config = await BotConfig.getSingleton();
    if (
      userId === config.metaInstagramAccountId ||
      userId === config.metaPageId ||
      userId === process.env.META_INSTAGRAM_ACCOUNT_ID
    ) {
      return;
    }

    const ownerId = getTenantOwnerId();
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

    // If this was already processed, skip
    if (savedMsg.replyStatus !== 'pending') return;

    // Check if there is a per-post ManyChat-style automation
    const automation = await findMatchingAutomation('instagram', postId, text);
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
        platform: 'instagram',
        aiReplyFallback: aiFallback,
      });

      if (commentReplyText) {
        await Message.findByIdAndUpdate(savedMsg._id, {
          aiReply: commentReplyText,
          replyStatus: 'sent',
          sentAt: new Date(),
        });
      }
      console.log(`✅ [IG Automation] Executed flow for post ${postId}`);
      return;
    }

    if (!config.autoReplyComments) return;

    // Generate AI reply
    const { reply } = await generateAIResponse(text, []);

    // Send the reply via Meta
    await replyToInstagramComment(commentId, reply);

    // Update the DB record
    await Message.findByIdAndUpdate(savedMsg._id, {
      aiReply: reply,
      replyStatus: 'sent',
      sentAt: new Date(),
    });

    console.log(`✅ [IG Comment] Replied to comment ${commentId}`);
  } catch (error) {
    console.error('❌ [IG Comment] Error handling comment:', error.message);
    // Best-effort: mark as failed if we have an ID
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
  try {
    const senderId = webhookData.sender?.id;
    const recipientId = webhookData.recipient?.id;
    const msgText = webhookData.message?.text || '';
    const timestamp = parseMetaTimestamp(webhookData.timestamp);
    const mediaUrl =
      webhookData.message?.attachments?.[0]?.payload?.url || null;

    if (!senderId) return;

    const config = await BotConfig.getSingleton();
    // Don't reply to our own outgoing messages (prevents infinite echo loops)
    if (
      senderId === config.metaInstagramAccountId ||
      senderId === config.metaPageId ||
      senderId === process.env.META_INSTAGRAM_ACCOUNT_ID
    ) {
      return;
    }

    // Handle button taps that Instagram delivers as text/quick_reply instead of postback
    const handledButton = await tryHandleButtonClickMessage(
      'instagram',
      senderId,
      msgText,
      webhookData.message?.quick_reply?.payload || ''
    );
    if (handledButton) return;

    // Try to fetch user info (non-critical)
    const userInfo = await getUserInfo(senderId, 'instagram');
    const userName = userInfo?.username
      ? `@${userInfo.username}`
      : userInfo?.name || 'Instagram User';
    const userProfilePic = userInfo?.profile_pic || null;

    const ownerId = getTenantOwnerId();
    // Find or create a conversation thread for this user. If a legacy
    // single-tenant unique index rejects the insert, drop it and retry once.
    const conversation = await retryAfterLegacyIndexRepair('IG DM', () =>
      Conversation.findOneAndUpdate(
        { ownerId, platform: 'instagram', userId: senderId },
        {
          $setOnInsert: {
            ownerId,
            platform: 'instagram',
            userId: senderId,
          },
          $set: {
            lastActivity: new Date(),
            lastUserInteractionAt: new Date(),
            isOpen: true,
            remarketingSent: false,
            ...(userName !== 'Instagram User' && { userName }),
            ...(userProfilePic && { userProfilePic }),
          },
        },
        { upsert: true, new: true }
      )
    );

    // Append the incoming user message to the history and persist it right
    // away so it is not lost if the AI request below fails.
    conversation.messages.push({
      role: 'user',
      content: msgText,
      mediaUrl,
      timestamp,
    });
    await conversation.save();

    if (!config.autoReplyDMs || conversation.aiPaused) {
      console.warn(
        `⏭️ [IG DM] Sin respuesta para ${config.businessName || config.ownerId} (${senderId}): ${
          !config.autoReplyDMs ? 'Auto-reply de DMs desactivado' : 'Conversación pausada por IA'
        }`
      );
      return;
    }

    // Build history (last 10 turns to stay within context window)
    const historyForAI = conversation.messages
      .slice(-11, -1) // exclude the message we just pushed
      .map((m) => ({ role: m.role, content: m.content }));

    const { reply } = await generateAIResponse(msgText, historyForAI);
    const replyText = reply;

    // Optional configurable delay before sending reply
    if (Number(config?.replyDelayValue) > 0) {
      const unitMs = config.replyDelayUnit === 'minutes' ? 60_000 : 1_000;
      const delayMs = Math.min(Number(config.replyDelayValue) * unitMs, 5 * 60_000);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    // Send reply to Instagram
    await sendInstagramDM(senderId, replyText);

    // Persist AI reply in conversation history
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

    console.log(`✅ [IG DM] Replied to user ${senderId}`);
  } catch (error) {
    console.error('❌ [IG DM] Error handling DM:', error.message);
  }
};
