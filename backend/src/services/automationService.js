/**
 * src/services/automationService.js
 * Executes ManyChat-style per-post automations:
 * - Anti-spam rotating comment replies (up to 10 variations)
 * - Comment-to-DM flow with interactive button
 * - Postback handling when user clicks the button to receive catalog/link
 */

import Automation from '../models/Automation.js';
import Conversation from '../models/Conversation.js';
import { getTenantOwnerId } from '../utils/tenantContext.js';
import { retryAfterLegacyIndexRepair } from '../utils/legacyIndexes.js';
import {
  replyToInstagramComment,
  replyToFacebookComment,
  sendButtonDM,
  sendInstagramDM,
  sendFacebookDM,
} from './metaApi.js';

/**
 * Normalizes comment and keyword text so common typos still match:
 * - ignores case, accents and punctuation ("Catálogo" === "catalogo")
 * - collapses repeated letters ("Preciioooo" === "precio")
 */
export const normalizeKeywordText = (text = '') =>
  String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/([a-z])\1+/g, '$1')
    .trim();

/**
 * Look up the configured flow for a post for the active tenant, regardless of
 * its active state or keywords, so callers can tell "this post has a flow that
 * did not match" from "this post has no flow at all".
 */
export const findAutomationForPost = async (platform, postId) => {
  if (!postId) return null;

  const ownerId = getTenantOwnerId();
  return Automation.findOne({
    ...(ownerId && { ownerId }),
    platform,
    postId: String(postId),
  });
};

/**
 * True when the comment triggers the flow (any comment, or a keyword match).
 */
export const matchesAutomationTrigger = (automation, commentText = '') => {
  if (!automation) return false;
  if (automation.triggerType !== 'keywords') return true;

  const keywords = (automation.keywords || [])
    .map((kw) => normalizeKeywordText(kw))
    .filter(Boolean);
  if (keywords.length === 0) return true;

  const normalized = normalizeKeywordText(commentText);
  return keywords.some((kw) => normalized.includes(kw));
};

/**
 * Find an active automation matching a post and comment text.
 */
export const findMatchingAutomation = async (platform, postId, commentText = '') => {
  const automation = await findAutomationForPost(platform, postId);
  if (!automation || !automation.isActive) return null;
  if (!matchesAutomationTrigger(automation, commentText)) return null;
  return automation;
};

/**
 * Meta comments are plain text (no markdown). The AI sometimes answers with
 * **bold** markers; strip them so public comment replies look clean.
 */
export const sanitizePublicReply = (text = '') =>
  String(text)
    .replace(/\r\n/g, '\n')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`{1,3}([^`]+)`{1,3}/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*\*\s+/gm, '• ')
    .replace(/\*\*/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/**
 * Pick the next rotating reply (up to 10) avoiding consecutive duplicates.
 */
export const pickNextCommentReply = async (automation) => {
  const replies = (automation.commentReplies || []).filter((r) => r && r.trim());
  if (replies.length === 0) return null;

  let nextIndex;
  if (replies.length === 1) {
    nextIndex = 0;
  } else {
    // Rotate sequentially with slight randomness to prevent Meta spam detection
    nextIndex = (automation.lastReplyIndex + 1) % replies.length;
  }

  automation.lastReplyIndex = nextIndex;
  return replies[nextIndex];
};

/**
 * Reply to comment (if configured) and trigger Comment-to-DM button flow.
 * Returns { commentReplyText, dmSent }.
 */
export const executeCommentAutomation = async ({
  automation,
  commentId,
  userId,
  userName,
  platform,
  aiReplyFallback = null,
}) => {
  let commentReplyText = await pickNextCommentReply(automation);
  if (!commentReplyText && automation.useAI && aiReplyFallback) {
    commentReplyText = aiReplyFallback;
  }

  // 1. Reply publicly to the comment
  if (commentReplyText) {
    if (platform === 'instagram') {
      await replyToInstagramComment(commentId, commentReplyText);
    } else {
      await replyToFacebookComment(commentId, commentReplyText);
    }
  }

  // 2. Send Comment-to-DM initial message + interactive button
  let dmSent = false;
  if (automation.dmFlow?.enabled && automation.dmFlow?.initialMessage) {
    const payload = `AUTO_FLOW:${automation._id}`;
    const text = automation.dmFlow.initialMessage;
    const buttonText = automation.dmFlow.buttonText || '';

    try {
      // Official Meta Private Reply using comment_id
      await sendButtonDM({ comment_id: commentId }, text, buttonText, payload, platform);
      dmSent = true;
    } catch (privateReplyErr) {
      // Fallback to direct userId if available
      if (userId && userId !== 'unknown') {
        await sendButtonDM(userId, text, buttonText, payload, platform);
        dmSent = true;
      } else {
        throw privateReplyErr;
      }
    }

    // Record in Conversation history if we have a userId
    if (dmSent && userId && userId !== 'unknown') {
      const ownerId = automation.ownerId || getTenantOwnerId();
      await retryAfterLegacyIndexRepair('Automation DM', () =>
        Conversation.findOneAndUpdate(
          { ownerId, platform, userId },
          {
            $setOnInsert: { ownerId, platform, userId, userName: userName || 'Usuario' },
            $set: { lastActivity: new Date(), lastUserInteractionAt: new Date(), isOpen: true, remarketingSent: false },
            $push: {
              messages: {
                role: 'assistant',
                content: buttonText ? `${text}\n[Botón: ${buttonText}]` : text,
                timestamp: new Date(),
              },
            },
          },
          { upsert: true }
        )
      );
    }
  }

  // Update stats
  automation.stats.triggeredCount += 1;
  if (dmSent) automation.stats.dmSentCount += 1;
  await automation.save();

  return { commentReplyText, dmSent };
};

/**
 * Send follow-up DM + catalogUrl for a matched automation and log to Conversation.
 */
const sendAutomationFollowUp = async (automation, platform, senderId, buttonTitle = 'Ver más') => {
  let followUp = automation.dmFlow?.followUpMessage || '¡Aquí tienes la información!';
  if (automation.dmFlow?.catalogUrl) {
    followUp += `\n\n🔗 ${automation.dmFlow.catalogUrl}`;
  }

  if (platform === 'instagram') {
    await sendInstagramDM(senderId, followUp);
  } else {
    await sendFacebookDM(senderId, followUp);
  }

  const ownerId = automation.ownerId || getTenantOwnerId();
  await retryAfterLegacyIndexRepair('Automation Follow-up', () =>
    Conversation.findOneAndUpdate(
      { ownerId, platform, userId: senderId },
      {
        $setOnInsert: { ownerId, platform, userId: senderId, userName: `${platform} User` },
        $set: { lastActivity: new Date(), lastUserInteractionAt: new Date(), isOpen: true, remarketingSent: false },
        $push: {
          messages: {
            $each: [
              {
                role: 'user',
                content: `[Clic en botón: ${buttonTitle}]`,
                timestamp: new Date(),
              },
              {
                role: 'assistant',
                content: followUp,
                timestamp: new Date(),
              },
            ],
          },
        },
      },
      { upsert: true }
    )
  );

  automation.stats.buttonClickCount += 1;
  await automation.save();
  console.log(`✅ [${platform.toUpperCase()} Follow-up] Sent for automation ${automation._id}`);
  return true;
};

/**
 * Handle interactive Postback button clicks from Instagram / Facebook Messenger.
 */
export const handlePostbackEvent = async (messagingEvent, platform) => {
  try {
    const senderId = messagingEvent.sender?.id;
    const payload = messagingEvent.postback?.payload || '';
    if (!senderId || !payload.startsWith('AUTO_FLOW:')) return false;

    const automationId = payload.replace('AUTO_FLOW:', '').trim();
    const automation = await Automation.findById(automationId);
    if (!automation) return false;

    return await sendAutomationFollowUp(
      automation,
      platform,
      senderId,
      messagingEvent.postback?.title || 'Ver más'
    );
  } catch (error) {
    console.error(`❌ [${platform} Postback] Error:`, error.message);
    return false;
  }
};

/**
 * Fallback for when Instagram/Facebook delivers a button tap as a regular message
 * (either via quick_reply payload or matching buttonText).
 */
export const tryHandleButtonClickMessage = async (
  platform,
  senderId,
  msgText = '',
  quickReplyPayload = ''
) => {
  try {
    if (quickReplyPayload && quickReplyPayload.startsWith('AUTO_FLOW:')) {
      const automationId = quickReplyPayload.replace('AUTO_FLOW:', '').trim();
      const automation = await Automation.findById(automationId);
      if (automation) {
        return await sendAutomationFollowUp(automation, platform, senderId, msgText || 'Botón');
      }
    }

    const cleanText = String(msgText || '').trim().toLowerCase();
    if (!cleanText) return false;

    const ownerId = getTenantOwnerId();
    const automations = await Automation.find({
      ...(ownerId && { ownerId }),
      platform,
      isActive: true,
      'dmFlow.enabled': true,
    });

    const matched = automations.find(
      (a) => a.dmFlow?.buttonText && a.dmFlow.buttonText.trim().toLowerCase() === cleanText
    );
    if (!matched) return false;

    return await sendAutomationFollowUp(matched, platform, senderId, msgText);
  } catch (error) {
    console.error(`❌ [${platform} ButtonFallback] Error:`, error.message);
    return false;
  }
};
