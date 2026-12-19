/**
 * src/services/automationService.js
 * Executes ManyChat-style per-post automations:
 * - Anti-spam rotating comment replies (up to 10 variations)
 * - Comment-to-DM flow with interactive button
 * - Postback handling when user clicks the button to receive catalog/link
 */

import Automation from '../models/Automation.js';
import BotConfig from '../models/BotConfig.js';
import Conversation from '../models/Conversation.js';
import { getTenantOwnerId } from '../utils/tenantContext.js';
import { retryAfterLegacyIndexRepair } from '../utils/legacyIndexes.js';
import { normalizeWhatsAppNumber } from '../utils/whatsappNumber.js';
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
 * Resolve the flow that should own an incoming comment.
 *
 * 1. Exact post flow: a flow saved for that post owns the comment, even when
 *    it is paused (callers inspect isActive and decide whether generic AI may
 *    answer).
 * 2. Account-wide default flow configured in Automations (works for ads, dark
 *    posts, newly published posts and comments without a media id).
 * 3. When no default is configured and the account has exactly ONE active flow
 *    for the platform, use it as an implicit default.
 * 4. When there are several active flows and no default, try a keyword match
 *    across them (safe only when exactly one flow matches the comment).
 */
export const findAutomationForComment = async (platform, postId, config = null, commentText = '') => {
  const ownerId = getTenantOwnerId();
  if (!ownerId) {
    return { automation: null, source: 'none', activeFlowCount: 0 };
  }

  const normalizedPostId = String(postId || '').trim();
  if (normalizedPostId) {
    const exact = await Automation.findOne({
      ownerId,
      platform,
      postId: normalizedPostId,
    });
    if (exact) {
      return { automation: exact, source: 'post', activeFlowCount: null };
    }
  }

  let tenantConfig = config;
  if (!tenantConfig) {
    try {
      tenantConfig = await BotConfig.findOne({ ownerId }).lean();
    } catch {
      tenantConfig = null;
    }
  }

  const configuredId = String(
    (platform === 'instagram'
      ? tenantConfig?.defaultInstagramAutomationId
      : tenantConfig?.defaultFacebookAutomationId) || ''
  ).trim();

  if (configuredId) {
    if (!/^[a-f0-9]{24}$/i.test(configuredId)) {
      return { automation: null, source: 'default-unavailable', activeFlowCount: null };
    }
    const configured = await Automation.findOne({
      _id: configuredId,
      ownerId,
      platform,
      isActive: true,
    });
    if (configured) {
      return { automation: configured, source: 'default', activeFlowCount: null };
    }
    // A broken or paused default must not silently fall back to a random flow.
    return { automation: null, source: 'default-unavailable', activeFlowCount: null };
  }

  const activeFlows = await Automation.find({
    ownerId,
    platform,
    isActive: true,
  });

  if (activeFlows.length === 1) {
    return {
      automation: activeFlows[0],
      source: 'single',
      activeFlowCount: 1,
    };
  }

  if (activeFlows.length > 1) {
    // Safe fallback: if exactly one active flow's keywords match this comment,
    // use it. This helps accounts with multiple flows but no default selected.
    const keywordMatches = activeFlows.filter(
      (flow) => flow?.triggerType === 'keywords' && matchesAutomationTrigger(flow, commentText)
    );
    if (keywordMatches.length === 1) {
      return {
        automation: keywordMatches[0],
        source: 'keyword-match',
        activeFlowCount: activeFlows.length,
      };
    }

    // Also support a single "any comment" flow among many keyword flows.
    const anyFlows = activeFlows.filter((flow) => flow?.triggerType !== 'keywords');
    if (anyFlows.length === 1 && keywordMatches.length === 0) {
      return {
        automation: anyFlows[0],
        source: 'any-match',
        activeFlowCount: activeFlows.length,
      };
    }
  }

  return {
    automation: null,
    source: 'none',
    activeFlowCount: activeFlows.length,
  };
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

/** Persist the last postback result so a button failure is visible without logs. */
const recordButtonOutcome = async (platform, title, outcome, note) => {
  const ownerId = getTenantOwnerId();
  if (!ownerId) return;
  try {
    await BotConfig.updateOne(
      { ownerId },
      {
        $set: {
          metaLastButtonAt: new Date(),
          metaLastButtonPlatform: platform,
          metaLastButtonTitle: String(title || '').slice(0, 100),
          metaLastButtonOutcome: outcome,
          metaLastButtonNote: String(note || '').slice(0, 400),
        },
      }
    );
  } catch (error) {
    console.warn(`⚠️ [${platform} Button] No se pudo guardar el diagnóstico: ${error.message}`);
  }
};

/**
 * Send the configured postback follow-up, WhatsApp number/link, and log it to
 * the tenant-owned Conversation.
 */
const sendAutomationFollowUp = async (automation, platform, senderId, buttonTitle = 'Ver más') => {
  let followUp = automation.dmFlow?.followUpMessage || '¡Aquí tienes la información!';
  const links = [];
  if (automation.dmFlow?.catalogUrl) links.push(automation.dmFlow.catalogUrl.trim());

  const whatsappNumber = normalizeWhatsAppNumber(automation.dmFlow?.whatsappNumber);
  if (whatsappNumber.length >= 8 && whatsappNumber.length <= 15) {
    followUp += `\n\nWhatsApp: +${whatsappNumber}`;
    links.push(`https://wa.me/${whatsappNumber}`);
  }
  for (const link of [...new Set(links)]) {
    if (link && !followUp.includes(link)) followUp += `\n\n🔗 ${link}`;
  }

  if (platform === 'instagram') {
    await sendInstagramDM(senderId, followUp);
  } else {
    await sendFacebookDM(senderId, followUp);
  }

  const ownerId = automation.ownerId || getTenantOwnerId();
  if (!ownerId) throw new Error('No hay tenant para guardar el seguimiento del botón.');

  await retryAfterLegacyIndexRepair('Automation Follow-up', () =>
    Conversation.findOneAndUpdate(
      { ownerId, platform, userId: senderId },
      {
        $setOnInsert: { ownerId, platform, userId: senderId, userName: `${platform} User` },
        $set: { lastActivity: new Date(), lastUserInteractionAt: new Date(), isOpen: true, remarketingSent: false },
        $push: {
          messages: {
            $each: [
              { role: 'user', content: `[Clic en botón: ${buttonTitle}]`, timestamp: new Date() },
              { role: 'assistant', content: followUp, timestamp: new Date() },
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

const processAutomationButtonClick = async (automationId, platform, senderId, buttonTitle) => {
  const ownerId = getTenantOwnerId();
  if (!ownerId) {
    await recordButtonOutcome(platform, buttonTitle, 'error', 'No se encontró el tenant de la cuenta que recibió el clic.');
    return false;
  }

  try {
    const automation = await Automation.findOne({
      _id: automationId,
      ownerId,
      platform,
    });
    if (!automation) {
      const note = `No se encontró el flujo ${automationId} para esta cuenta y plataforma.`;
      await recordButtonOutcome(platform, buttonTitle, 'flow_not_found', note);
      console.warn(`⚠️ [${platform} Button] ${note}`);
      return false;
    }

    await sendAutomationFollowUp(automation, platform, senderId, buttonTitle);
    await recordButtonOutcome(platform, buttonTitle, 'sent', 'Se envió el segundo DM del flujo.');
    return true;
  } catch (error) {
    await recordButtonOutcome(platform, buttonTitle, 'error', `No se completó el seguimiento después del clic: ${error.message}`);
    console.error(`❌ [${platform} Button] Falló el seguimiento: ${error.message}`);
    // Do not swallow the user's message when the flow could not be completed.
    // Returning false lets the DM handler store it and fall back to the AI.
    return false;
  }
};

/** Handle postback clicks delivered by Instagram/Facebook Messaging webhooks. */
export const handlePostbackEvent = async (messagingEvent, platform) => {
  const senderId = messagingEvent.sender?.id;
  const payload = messagingEvent.postback?.payload || '';
  const buttonTitle = messagingEvent.postback?.title || 'Ver más';

  if (!senderId) {
    await recordButtonOutcome(platform, buttonTitle, 'error', 'Meta envió un postback sin sender.id.');
    console.warn(`⚠️ [${platform} Postback] Evento sin sender.id.`);
    return false;
  }

  if (!payload.startsWith('AUTO_FLOW:')) {
    await recordButtonOutcome(
      platform,
      buttonTitle,
      'unrecognized',
      `Se recibió un postback no asociado a un flujo (payload: ${String(payload).slice(0, 120) || '(vacío)'}).`
    );
    console.info(
      `ℹ️ [${platform} Postback] Postback no reconocido; payload=${String(payload).slice(0, 120) || '(vacío)'}`
    );
    return true;
  }

  const automationId = payload.slice('AUTO_FLOW:'.length).trim();
  const maskedSender = String(senderId).slice(-5);
  console.info(
    `🔘 [${platform} Postback] Clic recibido; flow=${automationId}, sender=…${maskedSender}, title=${buttonTitle}`
  );
  await recordButtonOutcome(platform, buttonTitle, 'received', `Clic recibido para el flujo ${automationId}.`);
  return processAutomationButtonClick(automationId, platform, senderId, buttonTitle);
};

/**
 * Fallback for button taps Meta delivers as regular messages instead of
 * postbacks; compare normalized labels so missing accents/punctuation do not
 * turn the button title into a generic AI prompt.
 */
export const tryHandleButtonClickMessage = async (
  platform,
  senderId,
  msgText = '',
  quickReplyPayload = ''
) => {
  if (quickReplyPayload && quickReplyPayload.startsWith('AUTO_FLOW:')) {
    const automationId = quickReplyPayload.replace('AUTO_FLOW:', '').trim();
    return processAutomationButtonClick(automationId, platform, senderId, msgText || 'Botón');
  }

  const normalizedText = normalizeKeywordText(msgText);
  if (!normalizedText) return false;

  const ownerId = getTenantOwnerId();
  if (!ownerId) return false;

  try {
    const automations = await Automation.find({
      ownerId,
      platform,
      isActive: true,
      'dmFlow.enabled': true,
    });
    const matched = automations.find(
      (automation) =>
        automation.dmFlow?.buttonText &&
        normalizeKeywordText(automation.dmFlow.buttonText) === normalizedText
    );
    if (!matched) return false;

    return processAutomationButtonClick(
      matched._id,
      platform,
      senderId,
      msgText || matched.dmFlow.buttonText
    );
  } catch (error) {
    await recordButtonOutcome(platform, msgText, 'error', `Error reconociendo el botón: ${error.message}`);
    console.error(`❌ [${platform} ButtonFallback] Error:`, error.message);
    return false;
  }
};
