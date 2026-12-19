/**
 * src/services/metaApi.js
 * Thin wrapper around the Meta Graph API.
 * All calls use the PAGE_ACCESS_TOKEN from env (or DB override).
 */

import BotConfig from '../models/BotConfig.js';
import { getTenantOwnerId } from '../utils/tenantContext.js';
import { formatMetaGraphError, normalizeMetaGraphError } from '../utils/metaGraphError.js';

const GRAPH_API_VERSION = 'v21.0';
const BASE_URL = `https://graph.facebook.com/${GRAPH_API_VERSION}`;
// Profile lookups are cosmetic; keep them short so they never delay replies.
const PROFILE_TIMEOUT_MS = 5_000;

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

    const availablePage = (config.metaAvailablePages || []).find((page) =>
      (config.metaPageId && String(page.pageId) === String(config.metaPageId)) ||
      (config.metaPageAccessToken && page.pageAccessToken === config.metaPageAccessToken)
    );
    return {
      pageAccessToken:
        config.metaPageAccessToken || (!hasTenantContext && process.env.META_PAGE_ACCESS_TOKEN) || '',
      instagramAccountId:
        config.metaInstagramAccountId ||
        (!hasTenantContext && process.env.META_INSTAGRAM_ACCOUNT_ID) ||
        '',
      pageId: config.metaPageId || availablePage?.pageId || '',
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
  const query = new URLSearchParams({ access_token: resolvedToken });
  const url = `${BASE_URL}/${endpoint}?${query.toString()}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
  });

  const data = await response.json();

  if (!response.ok) {
    const graphError = normalizeMetaGraphError(data, response.status);
    graphError.endpoint = endpoint.split('/').map((part) => /^\d+$/.test(part) ? '<id>' : part).join('/');
    const err = new Error(`${formatMetaGraphError(graphError)} (endpoint=${graphError.endpoint})`);
    err.graphError = graphError;
    throw err;
  }

  return data;
};

/**
 * Generic GET helper for Graph API calls.
 */
const graphGet = async (
  endpoint,
  params = {},
  token,
  timeoutMs = 12_000
) => {
  const resolvedToken = await getToken(token);
  const qs = new URLSearchParams({
    access_token: resolvedToken,
    ...params,
  }).toString();

  const url = `${BASE_URL}/${endpoint}?${qs}`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json();

  if (!response.ok) {
    const graphError = normalizeMetaGraphError(data, response.status);
    graphError.endpoint = endpoint.split('/').map((part) => /^\d+$/.test(part) ? '<id>' : part).join('/');
    const err = new Error(`${formatMetaGraphError(graphError)} (endpoint=${graphError.endpoint})`);
    err.graphError = graphError;
    throw err;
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
  // Use the Page-scoped endpoint (works with the Page token on graph.facebook.com
  // for both Messenger and Instagram Messaging). Falling back to the IG account id
  // keeps compatibility with older configs that only stored that id.
  const credentials = await resolveMetaCredentials();
  const primary = credentials.pageId || credentials.instagramAccountId || (await getIgAccountId());
  const payload = {
    recipient: { id: recipientId },
    message: { text: message },
    messaging_type: 'RESPONSE',
  };

  try {
    return await graphPost(`${primary}/messages`, payload);
  } catch (error) {
    const fallback = credentials.instagramAccountId && credentials.instagramAccountId !== primary
      ? credentials.instagramAccountId
      : null;
    if (!fallback) throw error;
    console.warn(`⚠️ [IG DM] Reintentando con endpoint alterno tras error: ${error.message}`);
    return graphPost(`${fallback}/messages`, payload);
  }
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
export const buildButtonMessagePayload = (text, buttonText, payload) => {
  // Meta's button template is the documented interactive template for
  // Instagram Messaging. Quick Replies are documented for recipient.id sends;
  // they are not documented for Private Replies using recipient.comment_id.
  const buttonTitle = String(buttonText || '').trim().slice(0, 20);
  if (!buttonTitle) return { text };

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

export const selectInstagramButtonEndpointId = (recipient, { pageId = '', instagramAccountId = '' } = {}) => {
  if (recipient && typeof recipient === 'object' && recipient.comment_id) {
    return String(pageId || '');
  }
  // For direct DMs prefer the Page endpoint (Facebook Login / graph.facebook.com).
  // Fall back to the IG account id for configs that only have it.
  return String(pageId || instagramAccountId || '');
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
  const messagePayload = buildButtonMessagePayload(text, buttonText, payload);

  if (platform === 'instagram') {
    const credentials = await resolveMetaCredentials();
    const endpointId = selectInstagramButtonEndpointId(recipientObj, credentials);
    if (!endpointId) {
      throw new Error(
        recipientObj?.comment_id
          ? 'No hay una Fanpage conectada para enviar la respuesta privada al comentario.'
          : 'Conecta tu Instagram profesional en Settings para continuar.'
      );
    }

    // Meta's Instagram Private Replies API specifies /{PAGE_ID}/messages for
    // recipient.comment_id. Regular Instagram DMs continue using /{IG_ID}/messages.
    return graphPost(`${endpointId}/messages`, {
      recipient: recipientObj,
      message: messagePayload,
      messaging_type: 'RESPONSE',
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

// ─── Post Preview ────────────────────────────────────────────────────────────

/**
 * Fetch the preview (thumbnail, permalink, caption) of the post a comment was
 * left on. Best-effort: returns an empty object when Meta rejects the lookup,
 * so callers can always continue with the comment itself.
 *
 * @param {string} platform - 'instagram' | 'facebook'
 * @param {string} postId   - Instagram media id or Facebook post id
 */
export const getPostPreview = async (platform, postId) => {
  if (!postId) return {};
  const timeoutMs = 6_000;

  try {
    if (platform === 'instagram') {
      const data = await graphGet(
        String(postId),
        { fields: 'thumbnail_url,media_url,permalink,caption' },
        null,
        timeoutMs
      );
      return {
        thumbnail: data.thumbnail_url || data.media_url || null,
        permalink: data.permalink || null,
        caption: data.caption || '',
      };
    }

    const data = await graphGet(
      String(postId),
      { fields: 'full_picture,permalink_url,message' },
      null,
      timeoutMs
    );
    return {
      thumbnail: data.full_picture || null,
      permalink: data.permalink_url || null,
      caption: data.message || '',
    };
  } catch {
    return {};
  }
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
      return await graphGet(
        userId,
        { fields: 'name,profile_pic' },
        null,
        PROFILE_TIMEOUT_MS
      );
    } else {
      // Facebook — richer profile
      return await graphGet(
        userId,
        { fields: 'name,profile_pic,first_name,last_name' },
        null,
        PROFILE_TIMEOUT_MS
      );
    }
  } catch {
    // Non-critical — return a placeholder if the lookup fails
    return { name: 'Unknown User', profile_pic: null };
  }
};
