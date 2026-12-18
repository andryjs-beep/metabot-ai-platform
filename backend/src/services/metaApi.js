/**
 * src/services/metaApi.js
 * Thin wrapper around the Meta Graph API.
 * All calls use the PAGE_ACCESS_TOKEN from env (or DB override).
 */

import BotConfig from '../models/BotConfig.js';
import { getTenantOwnerId } from '../utils/tenantContext.js';

const GRAPH_API_VERSION = 'v21.0';
const BASE_URL = `https://graph.facebook.com/${GRAPH_API_VERSION}`;

/**
 * Resolves Meta credentials from DB (connected via OAuth/Settings) first.
 * Environment variables are only used as a legacy fallback when there is no
 * tenant context, so one account can never inherit another account's page.
 */
const resolveMetaCredentials = async () => {
  const ownerId = getTenantOwnerId();
  const hasTenantContext = Boolean(ownerId);

  try {
    const config = hasTenantContext
      ? await BotConfig.getForUser(ownerId)
      : await BotConfig.getSingleton();

    if (hasTenantContext && (!config || String(config.ownerId) !== String(ownerId))) {
      return { pageAccessToken: '', instagramAccountId: '', pageId: '' };
    }

    return {
      pageAccessToken:
        config.metaPageAccessToken || (!hasTenantContext && process.env.META_PAGE_ACCESS_TOKEN) || '',
      instagramAccountId:
        config.metaInstagramAccountId ||
        (!hasTenantContext && process.env.META_INSTAGRAM_ACCOUNT_ID) ||
        '',
      pageId: config.metaPageId || '',
    };
  } catch {
    if (hasTenantContext) {
      return { pageAccessToken: '', instagramAccountId: '', pageId: '' };
    }
    return {
      pageAccessToken: process.env.META_PAGE_ACCESS_TOKEN || '',
      instagramAccountId: process.env.META_INSTAGRAM_ACCOUNT_ID || '',
      pageId: process.env.META_PAGE_ID || '',
    };
  }
};

const getToken = async (override = null) => {
  const token = override || (await resolveMetaCredentials()).pageAccessToken;
  if (!token) {
    throw new Error('Conecta tu Fanpage en Settings para continuar.');
  }
  return token;
};

const getIgAccountId = async () => {
  const { instagramAccountId } = await resolveMetaCredentials();
  if (!instagramAccountId) {
    throw new Error('Conecta tu Instagram profesional en Settings para continuar.');
  }
  return instagramAccountId;
};

/**
 * Generic POST helper for Graph API calls.
 */
const graphPost = async (endpoint, body, token) => {
  const resolvedToken = await getToken(token);
  const url = `${BASE_URL}/${endpoint}?access_token=${resolvedToken}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const data = await response.json();

  if (!response.ok) {
    const errMsg = data?.error?.message || `Graph API error on ${endpoint}`;
    throw new Error(errMsg);
  }

  return data;
};

/**
 * Generic GET helper for Graph API calls.
 */
const graphGet = async (endpoint, params = {}, token) => {
  const resolvedToken = await getToken(token);
  const qs = new URLSearchParams({
    access_token: resolvedToken,
    ...params,
  }).toString();

  const url = `${BASE_URL}/${endpoint}?${qs}`;
  const response = await fetch(url);
  const data = await response.json();

  if (!response.ok) {
    const errMsg = data?.error?.message || `Graph API error on ${endpoint}`;
    throw new Error(errMsg);
  }

  return data;
};

// ─── Instagram ─────────────────────────────────────────────────────────────────

/**
 * Send a text DM to an Instagram user.
 * Uses the Instagram Messaging API (requires instagram_manage_messages permission).
 *
 * @param {string} recipientId  - Instagram-scoped user ID (IGSID).
 * @param {string} message      - Text message to send.
 */
export const sendInstagramDM = async (recipientId, message) => {
  const igAccountId = await getIgAccountId();

  return graphPost(`${igAccountId}/messages`, {
    recipient: { id: recipientId },
    message: { text: message },
  });
};

/**
 * Send an image DM to an Instagram user.
 *
 * @param {string} recipientId  - Instagram-scoped user ID (IGSID).
 * @param {string} imageUrl     - Publicly accessible image URL.
 */
export const sendInstagramImageDM = async (recipientId, imageUrl) => {
  const igAccountId = await getIgAccountId();

  return graphPost(`${igAccountId}/messages`, {
    recipient: { id: recipientId },
    message: {
      attachment: {
        type: 'image',
        payload: { url: imageUrl, is_reusable: true },
      },
    },
  });
};

/**
 * Reply to a public Instagram comment.
 *
 * @param {string} commentId  - The Instagram comment ID to reply to.
 * @param {string} message    - Reply text.
 */
export const replyToInstagramComment = async (commentId, message) => {
  return graphPost(`${commentId}/replies`, { message });
};

// ─── Facebook ──────────────────────────────────────────────────────────────────

/**
 * Send a text DM via Facebook Messenger.
 *
 * @param {string} recipientId  - Facebook Page-scoped user ID (PSID).
 * @param {string} message      - Text message to send.
 */
export const sendFacebookDM = async (recipientId, message) => {
  return graphPost('me/messages', {
    recipient: { id: recipientId },
    message: { text: message },
    messaging_type: 'RESPONSE',
  });
};

/**
 * Reply to a public Facebook comment.
 *
 * @param {string} commentId  - The Facebook comment ID to reply to.
 * @param {string} message    - Reply text.
 */
export const replyToFacebookComment = async (commentId, message) => {
  return graphPost(`${commentId}/comments`, { message });
};

/**
 * Send a DM with an interactive Postback button (ManyChat-style).
 * Accepts either a user ID string or a `{ comment_id }` recipient for Private Replies.
 *
 * @param {string|object} recipient   - User ID string or `{ comment_id: '...' }`
 * @param {string} text               - Message body text
 * @param {string} buttonText         - Label on the clickable button (Meta allows max 20 chars)
 * @param {string} payload            - Postback payload returned when user clicks
 * @param {string} platform           - 'instagram' | 'facebook'
 */
export const buildButtonMessagePayload = (text, buttonText, payload, platform = 'instagram') => {
  // Meta truncates/rejects titles longer than 20 characters. Automation schema
  // also enforces this, but keep the API boundary safe for legacy records.
  const buttonTitle = String(buttonText || '').trim().slice(0, 20);
  if (!buttonTitle) return { text };

  if (platform === 'instagram') {
    // Instagram quick replies emit a normal `messages` webhook with the payload
    // in message.quick_reply. This is more reliable for comment private replies
    // than relying on a separate messaging_postbacks subscription.
    return {
      text,
      quick_replies: [
        {
          content_type: 'text',
          title: buttonTitle,
          payload,
        },
      ],
    };
  }

  return {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'button',
        text,
        buttons: [
          {
            type: 'postback',
            title: buttonTitle,
            payload,
          },
        ],
      },
    },
  };
};

export const sendButtonDM = async (
  recipient,
  text,
  buttonText,
  payload,
  platform = 'instagram'
) => {
  const recipientObj =
    typeof recipient === 'string' ? { id: recipient } : recipient;
  const messagePayload = buildButtonMessagePayload(text, buttonText, payload, platform);

  if (platform === 'instagram') {
    const igAccountId = await getIgAccountId();
    return graphPost(`${igAccountId}/messages`, {
      recipient: recipientObj,
      message: messagePayload,
    });
  }

  return graphPost('me/messages', {
    recipient: recipientObj,
    message: messagePayload,
    messaging_type: 'RESPONSE',
  });
};

// ─── Posts Listing ────────────────────────────────────────────────────────────

/**
 * Fetch recent Instagram media posts from the connected IG Business account.
 * @param {number} limit
 */
export const getInstagramPosts = async (limit = 20) => {
  const igAccountId = await getIgAccountId();

  const data = await graphGet(`${igAccountId}/media`, {
    fields: 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp',
    limit: String(limit),
  });

  return (data.data || []).map((p) => ({
    postId: p.id,
    platform: 'instagram',
    caption: p.caption || '(Sin descripción)',
    thumbnail: p.thumbnail_url || p.media_url || null,
    permalink: p.permalink || null,
    createdAt: p.timestamp,
  }));
};

/**
 * Fetch recent Facebook Page posts.
 * @param {number} limit
 */
export const getFacebookPosts = async (limit = 20) => {
  const { pageId } = await resolveMetaCredentials();
  // Prefer the explicit Page endpoint: "me/posts" only works when "me" is the
  // Page, which is not the case if a user token was stored by mistake.
  const endpoint = pageId ? `${pageId}/posts` : 'me/posts';
  const data = await graphGet(endpoint, {
    fields: 'id,message,full_picture,permalink_url,created_time',
    limit: String(limit),
  });

  return (data.data || []).map((p) => ({
    postId: p.id,
    platform: 'facebook',
    caption: p.message || '(Publicación sin texto)',
    thumbnail: p.full_picture || null,
    permalink: p.permalink_url || null,
    createdAt: p.created_time,
  }));
};

// ─── User Info ─────────────────────────────────────────────────────────────────

/**
 * Fetch basic user profile info from Meta.
 * Note: Available fields differ between Instagram and Facebook.
 *
 * @param {string} userId     - The Meta user ID.
 * @param {string} platform   - 'instagram' | 'facebook'.
 */
export const getUserInfo = async (userId, platform = 'facebook') => {
  try {
    if (platform === 'instagram') {
      // Instagram Basic Display / Messaging API — limited fields
      return await graphGet(userId, { fields: 'name,profile_pic' });
    } else {
      // Facebook — richer profile
      return await graphGet(userId, { fields: 'name,profile_pic,first_name,last_name' });
    }
  } catch {
    // Non-critical — return a placeholder if the lookup fails
    return { name: 'Unknown User', profile_pic: null };
  }
};
