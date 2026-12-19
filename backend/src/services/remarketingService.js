/**
 * src/services/remarketingService.js
 * Enforces Meta's 24-hour messaging window and runs automated remarketing
 * follow-ups within the allowed window.
 */

import Conversation from '../models/Conversation.js';
import BotConfig from '../models/BotConfig.js';
import { sendInstagramDM, sendFacebookDM } from './metaApi.js';
import { sendWhatsAppMessage } from './whatsappService.js';
import { runWithTenant } from '../utils/tenantContext.js';

export const WINDOW_24H_MS = 24 * 60 * 60 * 1000;
const REMARKETING_INTERVAL_MS = 15 * 60 * 1000; // every 15 minutes

/**
 * Returns the reference timestamp for the 24-hour window.
 */
export function getInteractionTimestamp(conversation) {
  return conversation?.lastUserInteractionAt || conversation?.lastActivity || null;
}

/**
 * Returns true if the conversation is still within Meta's 24-hour messaging window.
 */
export function isWithin24hWindow(conversation, now = new Date()) {
  const ref = getInteractionTimestamp(conversation);
  if (!ref) return false;
  return now.getTime() - new Date(ref).getTime() < WINDOW_24H_MS;
}

/**
 * Returns structured 24-hour window status for UI/API responses.
 */
export function getWindowStatus(conversation, now = new Date()) {
  const ref = getInteractionTimestamp(conversation);
  if (!ref) {
    return { isWindowOpen: false, expiresAt: null, remainingMs: 0 };
  }
  const expiresAtMs = new Date(ref).getTime() + WINDOW_24H_MS;
  const remainingMs = Math.max(0, expiresAtMs - now.getTime());
  return {
    isWindowOpen: remainingMs > 0,
    expiresAt: new Date(expiresAtMs),
    remainingMs,
  };
}

/**
 * Closes expired conversations (>24h since last user interaction) and sends
 * configured remarketing messages to eligible open conversations.
 */
export async function processRemarketingAndWindow() {
  const now = new Date();
  const cutoff24h = new Date(now.getTime() - WINDOW_24H_MS);

  try {
    // 1. Auto-close conversations whose 24-hour window has expired
    const closeResult = await Conversation.updateMany(
      {
        isOpen: true,
        $or: [
          { lastUserInteractionAt: { $ne: null, $lte: cutoff24h } },
          { lastUserInteractionAt: null, lastActivity: { $lte: cutoff24h } },
        ],
      },
      { $set: { isOpen: false } }
    );

    if (closeResult.modifiedCount > 0) {
      console.log(`[Window24h] Closed ${closeResult.modifiedCount} expired conversation(s).`);
    }

    // 2. Run remarketing for each tenant with remarketingEnabled = true
    const configs = await BotConfig.find({
      remarketingEnabled: true,
      remarketingMessage: { $nin: [null, ''] },
    });

    for (const config of configs) {
      const delayHours = Number(config.remarketingDelayHours) || 2;
      const delayMs = delayHours * 60 * 60 * 1000;
      const minElapsedCutoff = new Date(now.getTime() - delayMs);
      // Safety buffer: do not send remarketing if < 1 hour remains in the 24h window
      const maxElapsedCutoff = new Date(now.getTime() - 23 * 60 * 60 * 1000);

      if (minElapsedCutoff <= maxElapsedCutoff) continue;

      const candidates = await Conversation.find({
        ownerId: config.ownerId,
        isOpen: true,
        remarketingSent: { $ne: true },
        aiPaused: { $ne: true },
        crmStatus: { $nin: ['paid', 'closed'] },
        platform: { $in: ['instagram', 'facebook', 'whatsapp'] },
        lastUserInteractionAt: {
          $lte: minElapsedCutoff,
          $gt: maxElapsedCutoff,
        },
      }).limit(25);

      for (const conv of candidates) {
        const lastMsg = conv.messages?.[conv.messages.length - 1];
        // Only remarket if the bot/agent spoke last and the user hasn't replied
        if (!lastMsg || lastMsg.role !== 'assistant') continue;

        try {
          await runWithTenant({ ownerId: config.ownerId, config }, async () => {
            if (conv.platform === 'whatsapp') {
              await sendWhatsAppMessage(conv.userId, config.remarketingMessage);
            } else if (conv.platform === 'instagram') {
              await sendInstagramDM(conv.userId, config.remarketingMessage);
            } else if (conv.platform === 'facebook') {
              await sendFacebookDM(conv.userId, config.remarketingMessage);
            }
          });

          conv.messages.push({
            role: 'assistant',
            content: config.remarketingMessage,
            timestamp: new Date(),
          });
          conv.lastActivity = new Date();
          conv.remarketingSent = true;
          conv.remarketingSentAt = new Date();
          await conv.save();

          console.log(`[Remarketing] Sent follow-up to ${conv.platform}:${conv.userId}`);
        } catch (err) {
          console.error(`[Remarketing] Failed for ${conv.platform}:${conv.userId}:`, err.message);
        }
      }
    }
  } catch (err) {
    console.error('[Remarketing] Scheduler error:', err.message);
  }
}

let schedulerStarted = false;

export function startRemarketingScheduler() {
  if (schedulerStarted) return;
  schedulerStarted = true;

  // Initial run 30s after boot, then every 15 minutes
  setTimeout(() => {
    processRemarketingAndWindow();
  }, 30 * 1000);

  setInterval(() => {
    processRemarketingAndWindow();
  }, REMARKETING_INTERVAL_MS);

  console.log('[Remarketing] 24h window & remarketing scheduler started (15m interval).');
}
