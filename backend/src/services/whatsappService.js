/**
 * src/services/whatsappService.js
 * WhatsApp Business Cloud API sender & incoming webhook processor.
 * Supports multi-tenant resolution by phone_number_id, 24h window tracking,
 * human handoff (aiPaused), CRM lead extraction, and AI auto-replies.
 */

import BotConfig from '../models/BotConfig.js';
import Conversation from '../models/Conversation.js';
import { generateAIResponse } from './aiService.js';
import { syncLeadAndMaybeCreateOrder, buildLeadPromptInstructions } from './leadOrderService.js';
import { runWithTenant } from '../utils/tenantContext.js';

const GRAPH_VERSION = 'v21.0';

/**
 * Send a text message via WhatsApp Cloud API.
 */
export const sendWhatsAppMessage = async (to, text, credentials = {}) => {
  const config =
    credentials.phoneNumberId && credentials.accessToken ? null : await BotConfig.getSingleton();

  const phoneNumberId =
    credentials.phoneNumberId ||
    config?.whatsappPhoneNumberId ||
    process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken =
    credentials.accessToken ||
    config?.whatsappAccessToken ||
    process.env.WHATSAPP_ACCESS_TOKEN;

  if (!phoneNumberId || !accessToken) {
    throw new Error(
      'Faltan credenciales de WhatsApp Cloud API (Phone Number ID o Access Token).'
    );
  }

  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: String(to).replace(/[^\d]/g, ''),
      type: 'text',
      text: { preview_url: true, body: String(text || '') },
    }),
  });

  const data = await res.json();
  if (!res.ok || data?.error) {
    throw new Error(data?.error?.message || `Error WhatsApp API (${res.status})`);
  }
  return data;
};

/**
 * Send an image, video, or audio/voice note via WhatsApp Cloud API.
 */
export const sendWhatsAppMedia = async (
  to,
  mediaUrl,
  mediaType = 'image',
  caption = '',
  credentials = {}
) => {
  const config =
    credentials.phoneNumberId && credentials.accessToken ? null : await BotConfig.getSingleton();

  const phoneNumberId =
    credentials.phoneNumberId ||
    config?.whatsappPhoneNumberId ||
    process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken =
    credentials.accessToken ||
    config?.whatsappAccessToken ||
    process.env.WHATSAPP_ACCESS_TOKEN;

  if (!phoneNumberId || !accessToken) {
    throw new Error('Faltan credenciales de WhatsApp Cloud API.');
  }

  const type = ['image', 'video', 'audio'].includes(mediaType) ? mediaType : 'image';
  const mediaPayload = { link: mediaUrl };
  if (caption && (type === 'image' || type === 'video')) {
    mediaPayload.caption = caption;
  }

  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: String(to).replace(/[^\d]/g, ''),
      type,
      [type]: mediaPayload,
    }),
  });

  const data = await res.json();
  if (!res.ok || data?.error) {
    throw new Error(data?.error?.message || `Error WhatsApp Media API (${res.status})`);
  }
  return data;
};

/**
 * Process an incoming `whatsapp_business_account` webhook entry.
 */
export const handleIncomingWhatsAppWebhook = async (entry = {}) => {
  const changes = Array.isArray(entry.changes) ? entry.changes : [];

  for (const change of changes) {
    if (change.field !== 'messages') continue;
    const value = change.value || {};
    const phoneNumberId = value.metadata?.phone_number_id;
    const messages = Array.isArray(value.messages) ? value.messages : [];
    const contacts = Array.isArray(value.contacts) ? value.contacts : [];

    if (!phoneNumberId || messages.length === 0) continue;

    // Resolve tenant by whatsappPhoneNumberId
    const config = await BotConfig.findOne({ whatsappPhoneNumberId: String(phoneNumberId) });
    if (!config) {
      console.warn(`[WhatsApp] No tenant found for phone_number_id=${phoneNumberId}`);
      continue;
    }

    const ownerId = config.ownerId;

    await runWithTenant(ownerId, async () => {
      for (const msg of messages) {
        const senderId = String(msg.from || '').trim();
        if (!senderId) continue;

        const contactProfile = contacts.find((c) => c.wa_id === senderId);
        const userName = contactProfile?.profile?.name || `+${senderId}`;

        // Extract text from text, button, or interactive reply
        let msgText = '';
        if (msg.type === 'text') {
          msgText = msg.text?.body || '';
        } else if (msg.type === 'button') {
          msgText = msg.button?.text || '';
        } else if (msg.type === 'interactive') {
          msgText =
            msg.interactive?.button_reply?.title ||
            msg.interactive?.list_reply?.title ||
            '';
        } else if (msg.type === 'image') {
          msgText = msg.image?.caption || '[Imagen recibida]';
        } else if (msg.type === 'audio') {
          msgText = '[Nota de voz recibida]';
        } else if (msg.type === 'location') {
          const lat = msg.location?.latitude;
          const lng = msg.location?.longitude;
          if (lat && lng) {
            msgText = `https://www.google.com/maps?q=${lat},${lng}`;
          }
        }

        if (!msgText) continue;

        const conversation = await Conversation.findOneAndUpdate(
          { ownerId, platform: 'whatsapp', userId: senderId },
          {
            $setOnInsert: { ownerId, platform: 'whatsapp', userId: senderId, userName },
            $set: {
              userName,
              lastActivity: new Date(),
              lastUserInteractionAt: new Date(),
              isOpen: true,
              remarketingSent: false,
            },
            $push: {
              messages: {
                role: 'user',
                content: msgText,
                timestamp: new Date(),
              },
            },
          },
          { upsert: true, new: true }
        );

        // Detect Meta Click-to-WhatsApp Ad referral (ad_id)
        const adId = msg.referral?.source_id || msg.referral?.ad_id || '';
        let adLeadPrefill = {};
        if (adId && Array.isArray(config.adMappings)) {
          const mapping = config.adMappings.find((m) => String(m.adId) === String(adId));
          if (mapping) {
            adLeadPrefill = {
              adId: String(adId),
              adName: mapping.adName || `Anuncio ${adId}`,
              ...(mapping.productId ? { productId: mapping.productId } : {}),
              ...(mapping.productName ? { productName: mapping.productName } : {}),
            };
          }
        }

        // Sync CRM customer & extract progressive order form
        if (Object.keys(adLeadPrefill).length > 0) {
          conversation.metadata = {
            ...(conversation.metadata || {}),
            leadForm: { ...(conversation.metadata?.leadForm || {}), ...adLeadPrefill },
          };
        }
        const leadForm = await syncLeadAndMaybeCreateOrder({
          ownerId,
          conversation,
          platform: 'whatsapp',
          userId: senderId,
          userName,
          msgText,
        });

        // Respect human handoff or disabled auto-reply
        if (conversation.aiPaused || config.whatsappAutoReply === false) {
          await conversation.save();
          continue;
        }

        const historyForAI = (conversation.messages || [])
          .slice(-11, -1)
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .map((m) => ({ role: m.role, content: m.content }));

        const leadInstructions = buildLeadPromptInstructions(leadForm);
        const { reply } = await generateAIResponse(msgText, historyForAI, null, leadInstructions, ownerId);

        // Optional human-like delay
        if (Number(config.replyDelayValue) > 0) {
          const unitMs = config.replyDelayUnit === 'minutes' ? 60_000 : 1_000;
          const delayMs = Math.min(Number(config.replyDelayValue) * unitMs, 5 * 60_000);
          await new Promise((r) => setTimeout(r, delayMs));
        }

        await sendWhatsAppMessage(senderId, reply, {
          phoneNumberId: config.whatsappPhoneNumberId,
          accessToken: config.whatsappAccessToken,
        });

        conversation.messages.push({
          role: 'assistant',
          content: reply,
          timestamp: new Date(),
        });
        conversation.lastActivity = new Date();
        await conversation.save();
      }
    });
  }
};
