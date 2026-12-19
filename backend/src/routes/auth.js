/**
 * src/routes/auth.js
 * Meta integration status, credential management, and Facebook/Instagram OAuth flow.
 *
 * GET  /api/auth/meta-config       → Returns which tokens & connected pages are configured (never secret values)
 * POST /api/auth/meta-config       → Save/update Meta credentials in BotConfig
 * GET  /api/auth/meta/login        → Generates Facebook Login OAuth URL for connecting Fanpages & Instagram
 * GET  /api/auth/meta/callback     → Handles OAuth callback, exchanges tokens, fetches Fanpages + IG accounts
 * POST /api/auth/meta/select-page  → Selects active Fanpage (and its linked Instagram account)
 * POST /api/auth/meta/disconnect   → Disconnects saved Fanpage & Instagram tokens
 */

import crypto from 'crypto';
import { Router } from 'express';
import { body, validationResult } from 'express-validator';
import BotConfig from '../models/BotConfig.js';
import User from '../models/User.js';
import { hashPassword, verifyPassword, signJwt } from '../utils/authToken.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { formatMetaGraphError, normalizeMetaGraphError } from '../utils/metaGraphError.js';
import {
  findLegacyTenantIndexes,
  repairLegacyTenantIndexes,
} from '../utils/legacyIndexes.js';

const router = Router();

const GRAPH_API_VERSION = 'v21.0';
const GRAPH_BASE_URL = `https://graph.facebook.com/${GRAPH_API_VERSION}`;
const OAUTH_DIALOG_URL = `https://www.facebook.com/${GRAPH_API_VERSION}/dialog/oauth`;

const metaFetch = (url, options = {}) =>
  fetch(url, {
    ...options,
    signal: options.signal || AbortSignal.timeout(12_000),
  });

// Scopes this app can request today. Every one of them has Standard access
// enabled, so Meta accepts them in the login dialog.
//
// ⚠ Requesting a scope the app does NOT have yet makes Facebook return
// "Invalid Scopes: <name>" and blocks the whole reconnect dialog, so a
// permission may only be added here after it shows Standard access in
// developers.facebook.com > App Review > Permissions and Features.
// pages_manage_engagement (Pages API: reply/moderate comments) was enabled
// with Standard access on 2026-12-19.
//
// META_EXTRA_OAUTH_SCOPES (comma separated) appends extra scopes at runtime
// for permissions enabled later, without a code change.
const BASE_OAUTH_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_engagement',
  'pages_manage_metadata',
  'pages_messaging',
  'instagram_basic',
  'instagram_manage_comments',
  'instagram_manage_messages',
  'ads_read',
];

const META_OAUTH_SCOPES = [
  ...new Set([
    ...BASE_OAUTH_SCOPES,
    ...String(process.env.META_EXTRA_OAUTH_SCOPES || '')
      .split(',')
      .map((scope) => scope.trim())
      .filter(Boolean),
  ]),
].join(',');

// In-memory store for short-lived OAuth state tokens (10 min TTL)
const oauthStates = new Map();

const pruneExpiredStates = () => {
  const now = Date.now();
  for (const [key, entry] of oauthStates.entries()) {
    if (now - entry.createdAt > 10 * 60 * 1000) {
      oauthStates.delete(key);
    }
  }
};

const getBackendBaseUrl = (req) => {
  if (process.env.BACKEND_URL) {
    return process.env.BACKEND_URL.replace(/\/+$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  return `${proto}://${req.get('host')}`;
};

const getFrontendBaseUrl = (req) => {
  if (process.env.FRONTEND_URL) {
    return process.env.FRONTEND_URL.replace(/\/+$/, '');
  }
  const origin = req.get('origin');
  if (origin) return origin.replace(/\/+$/, '');
  return 'http://localhost:5173';
};

const sanitizePagesForClient = (pages = []) =>
  pages.map((p) => ({
    pageId: p.pageId,
    pageName: p.pageName,
    instagramAccountId: p.instagramAccountId || '',
    instagramUsername: p.instagramUsername || '',
  }));

/**
 * Finds another platform account that already owns the same Fanpage or Instagram.
 * A Meta page/IG can only be linked to one account of the platform at a time;
 * otherwise webhooks and ads get mixed between businesses.
 */
const findPageConflict = async (ownerId, { pageId, instagramAccountId } = {}) => {
  const or = [];
  if (pageId) or.push({ metaPageId: String(pageId) });
  if (instagramAccountId) or.push({ metaInstagramAccountId: String(instagramAccountId) });
  if (or.length === 0) return null;

  return BotConfig.findOne({
    ownerId: { $ne: ownerId },
    $or: or,
  })
    .select('ownerId metaPageId metaPageName metaInstagramAccountId metaInstagramUsername')
    .lean();
};

const describePageConflict = (conflict) => {
  const page = conflict?.metaPageName || conflict?.metaPageId || 'otra cuenta';
  const ig = conflict?.metaInstagramUsername
    ? `@${conflict.metaInstagramUsername}`
    : conflict?.metaInstagramAccountId || '';
  return `Esta Fanpage/Instagram ya está vinculada a otra cuenta de la plataforma (${page}${
    ig ? ` / ${ig}` : ''
  }). Cada Fanpage e Instagram solo puede usarse en una cuenta. Desconéctala allí o elige otro activo.`;
};

// Normalizes the /me/accounts response into the shape stored in BotConfig.
const mapGraphPages = (rawPages = []) =>
  rawPages.map((page) => ({
    pageId: page.id,
    pageName: page.name || 'Facebook Page',
    pageAccessToken: page.access_token || '',
    instagramAccountId: page.instagram_business_account?.id || '',
    instagramUsername: page.instagram_business_account?.username || '',
  }));

// Fetches the pages this authorization currently has access to. Used to get a
// fresh Page token when the user re-selects a page or reconnects.
const fetchGrantedPages = async (userAccessToken, limit = 100) => {
  if (!userAccessToken) return null;
  try {
    const params = new URLSearchParams({
      fields: 'id,name,access_token,instagram_business_account{id,username}',
      limit: String(limit),
      access_token: userAccessToken,
    });
    const res = await metaFetch(`${GRAPH_BASE_URL}/me/accounts?${params}`);
    const data = await res.json();
    if (!res.ok) {
      console.warn(`⚠️ [Meta /me/accounts] ${formatMetaGraphError(normalizeMetaGraphError(data, res.status))}`);
      return null;
    }
    const mapped = mapGraphPages(Array.isArray(data?.data) ? data.data : []);
    return await enrichPagesWithInstagram(mapped);
  } catch (err) {
    console.warn(`⚠️ [Meta /me/accounts] ${err.message}`);
    return null;
  }
};

/**
 * When any platform account authorizes Meta, the same Facebook login is used for
 * all of them. Refresh the Page tokens of the other accounts for every Page that
 * still appears in the authorization, and flag the ones that disappeared so the
 * UI can ask the user to reconnect without unchecking pages.
 */
const syncOtherTenantPages = async (currentOwnerId, grantedPages) => {
  try {
    const others = await BotConfig.find({
      ownerId: { $ne: currentOwnerId },
      metaPageId: { $nin: ['', null] },
    })
      .select('ownerId metaPageId metaPageName metaPageAccessToken metaInstagramAccountId metaAppId')
      .lean();

    for (const other of others) {
      const match = grantedPages.find((p) => String(p.pageId) === String(other.metaPageId));
      if (match) {
        const updates = {
          metaPageAccessToken: match.pageAccessToken,
          metaPageName: match.pageName,
          metaPageNeedsReconnect: false,
        };
        let matchIgId = match.instagramAccountId || '';
        let matchIgUsername = match.instagramUsername || '';
        if (!matchIgId) {
          const ig = await fetchPageInstagramAccount(match.pageId, match.pageAccessToken);
          if (ig.id) {
            matchIgId = ig.id;
            matchIgUsername = ig.username || '';
          }
        }
        if (matchIgId) {
          updates.metaInstagramAccountId = matchIgId;
          updates.metaInstagramUsername = matchIgUsername;
        }
        await BotConfig.updateOne({ _id: other._id }, { $set: updates });
        // Re-subscribe the app so webhooks keep arriving after the token refresh.
        if (match.pageAccessToken) {
          await subscribePageBestEffort(
            match.pageId,
            match.pageAccessToken,
            matchIgId,
            other.metaAppId || process.env.META_APP_ID || ''
          );
        }
        console.log(
          `🔗 [Meta OAuth] Token actualizado para la cuenta ${other.ownerId} (${match.pageName})`
        );
      } else {
        // The Page is not in this authorization. Only flag it if its stored
        // token really stopped working, to avoid false alarms.
        const accessError = await validatePageAccess(
          other.metaPageId,
          other.metaPageAccessToken
        );
        if (accessError) {
          await BotConfig.updateOne(
            { _id: other._id },
            { $set: { metaPageNeedsReconnect: true } }
          );
          console.warn(
            `⚠️ [Meta OAuth] La Fanpage ${other.metaPageId} (${other.metaPageName || 'sin nombre'}) de la cuenta ${other.ownerId} ya no tiene permisos. Esa cuenta debe reconectar manteniendo TODAS las páginas marcadas.`
          );
        }
      }
    }
  } catch (err) {
    console.warn(`⚠️ [Meta OAuth] No se pudieron sincronizar las demás cuentas: ${err.message}`);
  }
};

const pageAccessCache = new Map();

/**
 * Lightweight check that the stored Page token can still read the Page feed.
 * This is exactly the permission needed by posts, comments and automations, so
 * it detects revoked/expired connections before the user tries to use them.
 */
const validatePageAccess = async (pageId, pageAccessToken) => {
  if (!pageId || !pageAccessToken) return null;
  const cacheKey = `${pageId}:${pageAccessToken.slice(-16)}`;
  const cached = pageAccessCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.error;

  try {
    const res = await metaFetch(
      `${GRAPH_BASE_URL}/${pageId}/posts?limit=1&fields=id&access_token=${encodeURIComponent(
        pageAccessToken
      )}`
    );
    const data = await res.json();
    const error = res.ok
      ? null
      : formatMetaGraphError(
          normalizeMetaGraphError(data, res.status)
        ) || 'No se pudo validar el acceso a la Fanpage.';
    pageAccessCache.set(cacheKey, { at: Date.now(), error });
    return error;
  } catch {
    // Network hiccups should not mark a connection as broken.
    return null;
  }
};

const describePageAccessError = (error) => {
  if (!error) return null;
  if (/impersonating a user's page|pages_read_engagement|permission/i.test(error)) {
    return `Meta no permite esta operación con los permisos actuales. Revisa los permisos de la app y reconecta si corresponde. Detalle Graph API: ${error}`;
  }
  if (/expired|session|validating access token|code 190/i.test(error)) {
    return `La conexión con Meta puede haber expirado. Revisa la validez del token antes de reconectar. Detalle Graph API: ${error}`;
  }
  return `Meta reporta un problema con esta Fanpage: ${error}`;
};

// Scopes required to publish a reply to a Page comment (Pages API).
const REQUIRED_COMMENT_REPLY_SCOPES = ['pages_manage_engagement'];
const tokenScopeCache = new Map();

/**
 * Best-effort read of the scopes attached to the stored Page token via
 * /debug_token. Returns null when the app secret is missing or Meta does not
 * answer, so callers can stay silent instead of guessing.
 */
const getPageTokenScopes = async (pageAccessToken, appId, appSecret) => {
  if (!pageAccessToken || !appId || !appSecret) return null;
  const cacheKey = `${appId}:${pageAccessToken.slice(-16)}`;
  const cached = tokenScopeCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 15 * 60 * 1000) return cached.scopes;

  try {
    const params = new URLSearchParams({
      input_token: pageAccessToken,
      access_token: `${appId}|${appSecret}`,
    });
    const res = await metaFetch(`${GRAPH_BASE_URL}/debug_token?${params.toString()}`);
    const data = await res.json();
    const scopes = res.ok && Array.isArray(data?.data?.scopes) ? data.data.scopes : null;
    tokenScopeCache.set(cacheKey, { at: Date.now(), scopes });
    return scopes;
  } catch {
    return null;
  }
};

const describeMissingCommentScopes = async (pageAccessToken, appId, appSecret) => {
  const scopes = await getPageTokenScopes(pageAccessToken, appId, appSecret);
  if (!scopes) return null;
  const missing = REQUIRED_COMMENT_REPLY_SCOPES.filter((scope) => !scopes.includes(scope));
  if (missing.length === 0) return null;
  return `El token de esta Fanpage no incluye ${missing.join(
    ', '
  )}. Solo importa si Meta rechaza responder comentarios por permisos: en ese caso actívalo en developers.facebook.com > App Review > Permissions and Features y vuelve a conectar la cuenta.`;
};

/**
 * Legacy configs may have a Page token without metaPageId/metaInstagramAccountId
 * (they were connected through environment variables). Completing those fields
 * makes ownership visible to the conflict checks and keeps webhooks correctly
 * routed instead of treating the Page as unowned.
 */
const igLookupCache = new Map();

/**
 * Reads the Instagram professional account linked to a Facebook Page using the
 * Page token. Cached because Settings and webhook recovery call it often.
 */
const fetchPageInstagramAccount = async (
  pageId,
  pageAccessToken,
  { force = false } = {}
) => {
  if (!pageId || !pageAccessToken) {
    return { id: '', username: '', error: 'Falta la Fanpage o su token de acceso.' };
  }

  const cacheKey = `${pageId}:${String(pageAccessToken).slice(-16)}`;
  const cached = igLookupCache.get(cacheKey);
  if (
    !force &&
    cached &&
    Date.now() - cached.at < (cached.result.id ? 10 * 60 * 1000 : 60 * 1000)
  ) {
    return cached.result;
  }

  try {
    const params = new URLSearchParams({
      fields: 'instagram_business_account{id,username}',
      access_token: pageAccessToken,
    });
    const res = await metaFetch(
      `${GRAPH_BASE_URL}/${encodeURIComponent(pageId)}?${params.toString()}`
    );
    const data = await res.json();

    if (!res.ok) {
      const result = {
        id: '',
        username: '',
        error: formatMetaGraphError(normalizeMetaGraphError(data, res.status)),
      };
      igLookupCache.set(cacheKey, { at: Date.now(), result });
      return result;
    }

    const ig = data?.instagram_business_account;
    const result = {
      id: ig?.id ? String(ig.id) : '',
      username: ig?.username || '',
      error: ig?.id ? '' : 'La Fanpage no tiene una cuenta de Instagram profesional vinculada.',
    };
    igLookupCache.set(cacheKey, { at: Date.now(), result });
    return result;
  } catch (err) {
    return { id: '', username: '', error: err.message };
  }
};

/**
 * Fills the Instagram ID/username for pages returned by /me/accounts when
 * Meta did not include `instagram_business_account` (common with Business
 * Portfolios). The Page token can read this directly.
 */
const enrichPagesWithInstagram = async (pages = []) => {
  const targets = pages
    .filter((p) => p?.pageId && p?.pageAccessToken && !p.instagramAccountId)
    .slice(0, 10);
  await Promise.all(
    targets.map(async (p) => {
      const ig = await fetchPageInstagramAccount(p.pageId, p.pageAccessToken);
      if (ig.id) {
        p.instagramAccountId = ig.id;
        p.instagramUsername = ig.username || '';
      }
    })
  );
  return pages;
};

/**
 * Legacy configs may have a Page token without metaPageId/metaInstagramAccountId
 * (they were connected through environment variables). Completing those fields
 * makes ownership visible to the conflict checks and keeps webhooks correctly
 * routed instead of treating the Page as unowned.
 *
 * It also verifies the Instagram linked to the Page on every call (cached), so a
 * missing or outdated IG ID is repaired automatically.
 */
const hydrateMetaIdentity = async (config) => {
  if (!config?.metaPageAccessToken) return config;

  const updates = {};
  let pageId = config.metaPageId || '';

  if (!pageId) {
    // Recover the Page identity from the stored page list. Do not call /me with
    // an unknown token type: if it were a user token, /me would return the user
    // and we could wrongly claim their Facebook profile as the Page.
    const stored = (config.metaAvailablePages || []).find(
      (p) =>
        p.pageId &&
        p.pageAccessToken &&
        String(p.pageAccessToken) === String(config.metaPageAccessToken)
    );
    if (stored) {
      pageId = String(stored.pageId);
      updates.metaPageId = pageId;
      updates.metaPageName = stored.pageName || config.metaPageName || '';
    }
  }

  if (pageId) {
    // Always verify the real IG of the Page. This repairs legacy configs with an
    // empty ID and accounts whose Instagram was changed after connecting.
    const ig = await fetchPageInstagramAccount(pageId, config.metaPageAccessToken);
    if (ig.id) {
      if (String(ig.id) !== String(config.metaInstagramAccountId || '')) {
        updates.metaInstagramAccountId = ig.id;
      }
      if ((ig.username || '') !== String(config.metaInstagramUsername || '')) {
        updates.metaInstagramUsername = ig.username || '';
      }

      // Keep the stored page list in sync so the page selector and webhook
      // recovery use the same Instagram ID.
      const pages = config.metaAvailablePages || [];
      const idx = pages.findIndex((p) => String(p.pageId) === String(pageId));
      if (idx >= 0) {
        const current = pages[idx];
        if (
          String(current.instagramAccountId || '') !== String(ig.id) ||
          String(current.instagramUsername || '') !== String(ig.username || '')
        ) {
          const nextPages = pages.map((p, i) => {
            const obj = typeof p.toObject === 'function' ? p.toObject() : { ...p };
            if (i === idx) {
              obj.instagramAccountId = ig.id;
              obj.instagramUsername = ig.username || '';
            }
            return obj;
          });
          updates.metaAvailablePages = nextPages;
        }
      }
    }
  }

  if (Object.keys(updates).length > 0) {
    await BotConfig.updateOne({ _id: config._id }, { $set: updates });
    config.set(updates);
    console.log(
      `🩹 [Meta Config] Datos completados para ${config.ownerId}: pageId=${config.metaPageId}, IG=${
        config.metaInstagramAccountId || '-'
      }`
    );
  }

  return config;
};

const subscriptionCache = new Map();

const fieldsForConfiguredApp = (snapshot, appId) => {
  if (!snapshot?.ok) return [];
  const app = appId
    ? snapshot.apps.find((item) => String(item.id) === String(appId))
    : null;
  return app ? [...new Set(app.subscribed_fields || [])] : appId ? [] : snapshot.fields;
};

/**
 * Subscribe a Page/IG account to an explicit list of webhook fields.
 * Returns the Meta error instead of throwing so callers can retry with the
 * essential fields (messages/comments) when an optional one is rejected.
 */
const postSubscribedFields = async (objectId, accessToken, fields) => {
  try {
    const url = `${GRAPH_BASE_URL}/${encodeURIComponent(objectId)}/subscribed_apps`;
    const res = await metaFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscribed_fields: fields,
        access_token: accessToken,
      }),
    });
    const data = await res.json();
    if (res.ok) return { ok: true, error: '', errorDetails: null };
    const errorDetails = normalizeMetaGraphError(data, res.status);
    return {
      ok: false,
      error: formatMetaGraphError(errorDetails),
      errorDetails,
    };
  } catch (err) {
    return { ok: false, error: err.message, errorDetails: null };
  }
};

/**
 * Reads which apps are subscribed to a Page/IG and which webhook fields each
 * one has. Used to detect a connection that exists on paper but is not
 * actually receiving messages/comments from Meta.
 */
const readSubscribedApps = async (objectId, accessToken) => {
  try {
    const params = new URLSearchParams({ access_token: accessToken });
    const res = await metaFetch(
      `${GRAPH_BASE_URL}/${encodeURIComponent(objectId)}/subscribed_apps?${params.toString()}`
    );
    const data = await res.json();
    if (!res.ok) {
      const graphError = normalizeMetaGraphError(data, res.status);
      return {
        ok: false,
        fields: [],
        apps: [],
        error: formatMetaGraphError(graphError),
        errorDetails: graphError,
      };
    }
    const apps = Array.isArray(data.data) ? data.data : [];
    const fields = [...new Set(apps.flatMap((a) => a.subscribed_fields || []))];
    return { ok: true, fields, apps, error: '' };
  } catch (err) {
    return { ok: false, fields: [], apps: [], error: err.message };
  }
};

/**
 * Subscribes the Page (and its Instagram account when possible) to the app's
 * webhooks. Returns the actual subscribed fields so Settings can tell the user
 * whether `messages` (DMs) and `feed` (comments) are really active.
 */
const subscribePageBestEffort = async (
  pageId,
  pageAccessToken,
  igAccountId = '',
  appId = '',
  { force = false } = {}
) => {
  if (!pageId || !pageAccessToken) {
    return {
      pageOk: false,
      pageError: 'Falta la Fanpage o su token de acceso.',
      pageFields: [],
      pageFieldsBefore: [],
      pageFieldsBeforeError: '',
      pageFieldsError: '',
      pageFieldsErrorDetails: null,
      pageHasMessages: false,
      pageHasPostbacks: false,
      pageHasFeed: false,
      igOk: false,
      igError: '',
      igFields: [],
      igFieldsBefore: [],
      igFieldsBeforeError: '',
      igFieldsError: '',
      igFieldsErrorDetails: null,
      igHasMessages: false,
      igHasPostbacks: false,
    };
  }

  const cacheKey = `${pageId}:${String(pageAccessToken).slice(-16)}:${igAccountId || ''}:${appId || ''}`;
  const cached = subscriptionCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.at < 10 * 60 * 1000) {
    return cached.result;
  }

  const result = {
    pageOk: false,
    pageError: '',
    pageFields: [],
    pageFieldsBefore: [],
    pageFieldsBeforeError: '',
    pageFieldsError: '',
    pageFieldsErrorDetails: null,
    pageHasMessages: false,
    pageHasPostbacks: false,
    pageHasFeed: false,
    igOk: false,
    igError: '',
    igFields: [],
    igFieldsBefore: [],
    igFieldsBeforeError: '',
    igFieldsError: '',
    igFieldsErrorDetails: null,
    igHasMessages: false,
    igHasPostbacks: false,
  };

  const requiredPageFields = ['messages', 'messaging_postbacks', 'feed'];
  const pageBefore = await readSubscribedApps(pageId, pageAccessToken);
  result.pageFieldsBefore = fieldsForConfiguredApp(pageBefore, appId);
  result.pageFieldsBeforeError = pageBefore.error || '';
  const pageFieldsToKeep = [...new Set([...result.pageFieldsBefore, ...requiredPageFields])];

  if (!pageBefore.ok) {
    result.pageError = pageBefore.error;
    result.pageErrorDetails = pageBefore.errorDetails || null;
    result.pageFieldsError = pageBefore.error;
    result.pageFieldsErrorDetails = pageBefore.errorDetails || null;
  } else if (requiredPageFields.every((field) => result.pageFieldsBefore.includes(field))) {
    result.pageOk = true;
  } else {
    const pageAll = await postSubscribedFields(pageId, pageAccessToken, pageFieldsToKeep);
    if (pageAll.ok) {
      result.pageOk = true;
      console.log(`📡 [Meta Subscribe Page ${pageId}] ${pageFieldsToKeep.join(', ')}`);
    } else if (pageFieldsToKeep.includes('messaging_postbacks')) {
      // Meta may reject the optional messaging_postbacks field. Retry with the
      // essential fields so DMs/comments remain subscribed instead of leaving
      // the Page with no webhook at all.
      const pageBase = await postSubscribedFields(
        pageId,
        pageAccessToken,
        pageFieldsToKeep.filter((field) => field !== 'messaging_postbacks')
      );
      if (pageBase.ok) {
        result.pageOk = true;
        console.warn(
          `⚠️ [Meta Subscribe Page ${pageId}] Sin messaging_postbacks (${pageAll.error}); messages y feed sí quedaron activos.`
        );
      } else {
        result.pageError = pageBase.error || pageAll.error;
        result.pageErrorDetails = pageBase.errorDetails || pageAll.errorDetails || null;
        console.warn(`⚠️ [Meta Subscribe Page ${pageId}]`, result.pageError);
      }
    } else {
      result.pageError = pageAll.error;
      result.pageErrorDetails = pageAll.errorDetails || null;
      console.warn(`⚠️ [Meta Subscribe Page ${pageId}]`, result.pageError);
    }
  }

  const pageSubs = await readSubscribedApps(pageId, pageAccessToken);
  result.pageFieldsError = pageSubs.error;
  result.pageFieldsErrorDetails = pageSubs.errorDetails || null;
  if (pageSubs.ok) {
    result.pageFields = fieldsForConfiguredApp(pageSubs, appId);
    result.pageHasMessages = result.pageFields.includes('messages');
    result.pageHasPostbacks = result.pageFields.includes('messaging_postbacks');
    result.pageHasFeed = result.pageFields.includes('feed');
  }

  if (igAccountId) {
    const requiredIgFields = ['comments', 'messages', 'messaging_postbacks'];
    const igBefore = await readSubscribedApps(igAccountId, pageAccessToken);
    result.igFieldsBefore = fieldsForConfiguredApp(igBefore, appId);
    result.igFieldsBeforeError = igBefore.error || '';
    const igFieldsToKeep = [...new Set([...result.igFieldsBefore, ...requiredIgFields])];

    if (!igBefore.ok) {
      result.igError = igBefore.error;
      result.igErrorDetails = igBefore.errorDetails || null;
      result.igFieldsError = igBefore.error;
      result.igFieldsErrorDetails = igBefore.errorDetails || null;
    } else if (requiredIgFields.every((field) => result.igFieldsBefore.includes(field))) {
      result.igOk = true;
    } else {
      const igAll = await postSubscribedFields(igAccountId, pageAccessToken, igFieldsToKeep);
      if (igAll.ok) {
        result.igOk = true;
        console.log(
          `📡 [Meta Subscribe IG ${igAccountId}] ${igFieldsToKeep.join(', ')}`
        );
      } else if (igFieldsToKeep.includes('messaging_postbacks')) {
        // Keep comments/messages subscribed even if Meta rejects the optional
        // messaging_postbacks field for this IG account.
        const igBase = await postSubscribedFields(
          igAccountId,
          pageAccessToken,
          igFieldsToKeep.filter((field) => field !== 'messaging_postbacks')
        );
        if (igBase.ok) {
          result.igOk = true;
          console.warn(
            `⚠️ [Meta Subscribe IG ${igAccountId}] Sin messaging_postbacks (${igAll.error}); comments y messages sí quedaron activos.`
          );
        } else {
          result.igError = igBase.error || igAll.error;
          result.igErrorDetails = igBase.errorDetails || igAll.errorDetails || null;
          console.warn(`⚠️ [Meta Subscribe IG ${igAccountId}]`, result.igError);
        }
      } else {
        result.igError = igAll.error;
        result.igErrorDetails = igAll.errorDetails || null;
        console.warn(`⚠️ [Meta Subscribe IG ${igAccountId}]`, result.igError);
      }
    }

    const igSubs = await readSubscribedApps(igAccountId, pageAccessToken);
    result.igFieldsError = igSubs.error;
    result.igFieldsErrorDetails = igSubs.errorDetails || null;
    if (igSubs.ok) result.igFields = fieldsForConfiguredApp(igSubs, appId);
    result.igHasMessages = result.igFields.includes('messages');
    result.igHasPostbacks = result.igFields.includes('messaging_postbacks');
  }

  subscriptionCache.set(cacheKey, { at: Date.now(), result });
  return result;
};

/**
 * Reads the app-level webhook configuration from Meta (object "page" for
 * Facebook and "instagram" for Instagram). Needs the app access token
 * `appId|appSecret`; no user token is involved.
 */
const getAppWebhookSubscriptions = async (appId, appSecret) => {
  if (!appId || !appSecret) {
    return {
      ok: false,
      error: 'Falta el App ID o el App Secret de Meta en el servidor.',
      objects: {},
    };
  }

  try {
    const token = `${appId}|${appSecret}`;
    const res = await metaFetch(
      `${GRAPH_BASE_URL}/${encodeURIComponent(appId)}/subscriptions?access_token=${encodeURIComponent(
        token
      )}`
    );
    const data = await res.json();
    if (!res.ok) {
      const errorDetails = normalizeMetaGraphError(data, res.status);
      return {
        ok: false,
        error: formatMetaGraphError(errorDetails),
        errorDetails,
        objects: {},
      };
    }

    const objects = {};
    for (const entry of Array.isArray(data.data) ? data.data : []) {
      if (!entry?.object) continue;
      objects[entry.object] = {
        active: entry.active !== false,
        callbackUrl: entry.callback_url || '',
        fields: (entry.fields || []).map((f) => f.name).filter(Boolean),
      };
    }
    return { ok: true, error: '', objects };
  } catch (err) {
    return { ok: false, error: err.message, objects: {} };
  }
};

/**
 * Outcome of the last comment processed for this tenant (shown in Settings so
 * it is clear whether a flow or the general AI answered a comment).
 */
const toGraphDate = (epochSeconds) => {
  const seconds = Number(epochSeconds);
  return Number.isFinite(seconds) && seconds > 0
    ? new Date(seconds * 1000).toISOString()
    : null;
};

/**
 * Inspect token metadata server-side. The token and app secret are never
 * returned or logged; only validity, token class, expiry and granted scopes are.
 */
const inspectMetaToken = async (label, token, appId, appSecret) => {
  if (!token) return { configured: false, checked: false, label };
  if (!appId || !appSecret) {
    return {
      configured: true,
      checked: false,
      label,
      error: 'Falta App ID o App Secret para consultar debug_token.',
    };
  }

  try {
    const appToken = `${appId}|${appSecret}`;
    const params = new URLSearchParams({ input_token: token, access_token: appToken });
    const res = await metaFetch(`${GRAPH_BASE_URL}/debug_token?${params.toString()}`);
    const body = await res.json();
    if (!res.ok) {
      const errorDetails = normalizeMetaGraphError(body, res.status);
      return { configured: true, checked: true, label, errorDetails, error: formatMetaGraphError(errorDetails) };
    }

    const data = body?.data || {};
    return {
      configured: true,
      checked: true,
      label,
      isValid: data.is_valid === true,
      type: data.type || '',
      debugUserId: data.user_id ? String(data.user_id) : '',
      tokenAppId: data.app_id ? String(data.app_id) : '',
      appIdMatches: data.app_id ? String(data.app_id) === String(appId) : null,
      expiresAt: toGraphDate(data.expires_at),
      expiresNever: Number(data.expires_at) === 0,
      dataAccessExpiresAt: toGraphDate(data.data_access_expires_at),
      dataAccessNever: Number(data.data_access_expires_at) === 0,
      issuedAt: toGraphDate(data.issued_at),
      scopes: Array.isArray(data.scopes) ? data.scopes : [],
      granularScopes: Array.isArray(data.granular_scopes)
        ? data.granular_scopes.map((item) => ({
            scope: item.scope || '',
            targetIds: Array.isArray(item.target_ids) ? item.target_ids.map(String) : [],
          }))
        : [],
      errorDetails: data.error ? normalizeMetaGraphError({ error: data.error }) : null,
    };
  } catch (error) {
    return {
      configured: true,
      checked: false,
      label,
      error: error.message,
    };
  }
};

const inspectUserPermissions = async (userAccessToken) => {
  if (!userAccessToken) return { checked: false, granted: [], declined: [] };
  try {
    const params = new URLSearchParams({ access_token: userAccessToken });
    const res = await metaFetch(`${GRAPH_BASE_URL}/me/permissions?${params.toString()}`);
    const body = await res.json();
    if (!res.ok) {
      const errorDetails = normalizeMetaGraphError(body, res.status);
      return { checked: true, granted: [], declined: [], errorDetails, error: formatMetaGraphError(errorDetails) };
    }
    const permissions = Array.isArray(body?.data) ? body.data : [];
    return {
      checked: true,
      granted: permissions.filter((item) => item.status === 'granted').map((item) => item.permission),
      declined: permissions.filter((item) => item.status !== 'granted').map((item) => ({
        permission: item.permission,
        status: item.status || 'unknown',
      })),
    };
  } catch (error) {
    return { checked: false, granted: [], declined: [], error: error.message };
  }
};

const inspectAppRoles = async (appId, appSecret) => {
  if (!appId || !appSecret) return { checked: false, roles: [] };
  try {
    const appToken = `${appId}|${appSecret}`;
    const params = new URLSearchParams({ access_token: appToken });
    const res = await metaFetch(`${GRAPH_BASE_URL}/${encodeURIComponent(appId)}/roles?${params.toString()}`);
    const body = await res.json();
    if (!res.ok) {
      const errorDetails = normalizeMetaGraphError(body, res.status);
      return { checked: true, roles: [], error: formatMetaGraphError(errorDetails), errorDetails };
    }

    const roles = Array.isArray(body?.data) ? body.data : [];
    return {
      checked: true,
      roles: roles.map((item) => ({
        userId: String(item.user?.id || item.user || ''),
        role: item.role || '',
      })),
    };
  } catch (error) {
    return { checked: false, roles: [], error: error.message };
  }
};

const inspectTenantMetaTokens = async (config, appId, appSecret) => {
  const [userToken, pageToken, userPermissions, appRoles] = await Promise.all([
    inspectMetaToken('Facebook user token', config.metaUserAccessToken, appId, appSecret),
    inspectMetaToken('Page token', config.metaPageAccessToken, appId, appSecret),
    inspectUserPermissions(config.metaUserAccessToken),
    inspectAppRoles(appId, appSecret),
  ]);
  const appRoleMatch = userToken.debugUserId
    ? appRoles.roles.find((item) => item.userId === userToken.debugUserId)
    : null;
  const appRole = {
    checked: appRoles.checked && Boolean(userToken.debugUserId),
    hasRole: appRoleMatch ? true : appRoles.checked && userToken.debugUserId ? false : null,
    role: appRoleMatch?.role || '',
    ...(appRoles.error ? { error: appRoles.error } : {}),
    ...(appRoles.errorDetails ? { errorDetails: appRoles.errorDetails } : {}),
  };
  delete userToken.debugUserId;
  delete pageToken.debugUserId;

  return {
    appId: appId || null,
    userToken,
    pageToken,
    userPermissions,
    appRole,
    reviewNotice:
      'Meta exige App Review para usar la app con negocios/personas sin rol directo. La app debe estar publicada; debug_token no confirma el estado de App Review, pero se comprueba si el usuario que autorizó esta cuenta aparece en los roles de la app.',
  };
};

const configureObjectAppWebhook = async ({
  object,
  requiredFields,
  appId,
  appSecret,
  callbackUrl,
  verifyToken,
  existing,
}) => {
  if (!appId || !appSecret || !callbackUrl) {
    return { attempted: false, ok: false, error: 'Faltan App ID, App Secret o URL de callback.' };
  }
  if (!verifyToken) {
    return { attempted: false, ok: false, error: 'Falta META_VERIFY_TOKEN o el Verify Token guardado en esta cuenta.' };
  }

  const beforeFields = existing?.fields || [];
  const missing = requiredFields.filter((field) => !beforeFields.includes(field));
  const normalizeUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
  const callbackMismatch = Boolean(
    existing?.callbackUrl &&
      normalizeUrl(existing.callbackUrl) !== normalizeUrl(callbackUrl)
  );
  if (!missing.length && existing?.active !== false && !callbackMismatch) {
    return { attempted: false, ok: true, fieldsBefore: beforeFields, fieldsAfter: beforeFields };
  }

  const fields = [...new Set([...beforeFields, ...requiredFields])];
  const params = new URLSearchParams({
    object,
    callback_url: callbackUrl,
    verify_token: verifyToken,
    fields: fields.join(','),
    include_values: 'true',
    access_token: `${appId}|${appSecret}`,
  });

  try {
    const res = await metaFetch(`${GRAPH_BASE_URL}/${encodeURIComponent(appId)}/subscriptions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    const body = await res.json();
    if (!res.ok) {
      const details = normalizeMetaGraphError(body, res.status);
      return { attempted: true, ok: false, error: formatMetaGraphError(details), errorDetails: details, fieldsBefore: beforeFields, fieldsAfter: beforeFields };
    }
    return { attempted: true, ok: true, fieldsBefore: beforeFields, fieldsAfter: fields };
  } catch (error) {
    return { attempted: true, ok: false, error: error.message, fieldsBefore: beforeFields, fieldsAfter: beforeFields };
  }
};

const buildLastCommentInfo = (config) => ({
  at: config.metaLastCommentAt || null,
  platform: config.metaLastCommentPlatform || '',
  postId: config.metaLastCommentPostId || '',
  route: config.metaLastCommentRoute || '',
  note: config.metaLastCommentNote || '',
  text: config.metaLastCommentText || '',
  reply: config.metaLastCommentReply || '',
});

const buildLastButtonInfo = (config) => ({
  at: config.metaLastButtonAt || null,
  platform: config.metaLastButtonPlatform || '',
  title: config.metaLastButtonTitle || '',
  outcome: config.metaLastButtonOutcome || '',
  note: config.metaLastButtonNote || '',
});

const buildLastDmInfo = (config) => ({
  at: config.metaLastDmAt || null,
  platform: config.metaLastDmPlatform || '',
  user: config.metaLastDmUser || '',
  outcome: config.metaLastDmOutcome || '',
  note: config.metaLastDmNote || '',
});

const buildLastMessagingInfo = (config) => ({
  at: config.metaLastMessagingAt || null,
  platform: config.metaLastMessagingPlatform || '',
  kind: config.metaLastMessagingKind || '',
  sender: config.metaLastMessagingSender || '',
  payload: config.metaLastMessagingPayload || '',
  note: config.metaLastMessagingNote || '',
});

const buildLastStandbyInfo = (config) => ({
  at: config.metaLastStandbyAt || null,
  platform: config.metaLastStandbyPlatform || '',
  kind: config.metaLastStandbyKind || '',
  entry: config.metaLastStandbyEntry || '',
  sender: config.metaLastStandbySender || '',
});

/**
 * Full connection check for Settings: verifies Page access, the Instagram
 * linked to the Page, the Page/IG/app webhook subscriptions and the last
 * webhook received. Also repairs what can be repaired automatically
 * (missing IG ID, webhook subscription).
 */
const diagnoseMetaConnection = async (req, config) => {
  const warnings = [];
  const notes = [];
  const repaired = [];

  // 0) Legacy single-tenant unique indexes block new chats for a sender who
  // already chats with another business (for example ADN Store VE vs ADN
  // Textil). Repair them here too so pressing "Revisar conexión" heals the DB.
  const legacyIndexesBefore = await findLegacyTenantIndexes();
  if (legacyIndexesBefore.length > 0) {
    const dropped = await repairLegacyTenantIndexes();
    if (dropped) {
      repaired.push(
        'Se eliminaron índices antiguos de la base de datos que impedían guardar un mismo cliente en dos negocios distintos.'
      );
    } else {
      warnings.push(
        `La base de datos todavía tiene índices antiguos (${legacyIndexesBefore.join(
          ', '
        )}) que pueden impedir que entren chats de clientes que ya escribieron al otro negocio. Reinicia el servicio en Render o revisa los permisos del usuario de MongoDB Atlas.`
      );
    }
  }

  const appId = config.metaAppId || process.env.META_APP_ID || '';
  const appSecret = config.metaAppSecret || process.env.META_APP_SECRET || '';

  const beforePageId = String(config.metaPageId || '');
  const beforeIgId = String(config.metaInstagramAccountId || '');

  await hydrateMetaIdentity(config);

  const pageId = String(config.metaPageId || '');
  const pageName = config.metaPageName || '';
  const pageToken = String(config.metaPageAccessToken || '');
  const storedIgId = String(config.metaInstagramAccountId || '');
  const storedIgUsername = config.metaInstagramUsername || '';

  if (String(config.metaPageId || '') !== beforePageId) {
    repaired.push('Se recuperó la Fanpage guardada en la configuración.');
  }
  if (String(config.metaInstagramAccountId || '') !== beforeIgId) {
    repaired.push(
      `Se actualizó el Instagram vinculado a ${
        config.metaInstagramUsername
          ? `@${config.metaInstagramUsername}`
          : beforeIgId || 'la Fanpage'
      }.`
    );
  }

  // 1) Page access
  let pageAccessError = null;
  if (!pageId || !pageToken) {
    warnings.push(
      'Esta cuenta no tiene una Fanpage conectada. Pulsa "Conectar con Facebook" y deja marcadas TODAS tus páginas.'
    );
  } else {
    const rawAccessError = await validatePageAccess(pageId, pageToken);
    if (rawAccessError) {
      pageAccessError = describePageAccessError(rawAccessError);
      warnings.push(pageAccessError);
    }
  }

  // 2) Instagram linked to the Page
  let igLookup = { id: '', username: '', error: '' };
  if (pageId && pageToken) {
    igLookup = await fetchPageInstagramAccount(pageId, pageToken, { force: true });
    if (igLookup.id && String(config.metaInstagramAccountId || '') !== igLookup.id) {
      const igUpdates = {
        metaInstagramAccountId: igLookup.id,
        metaInstagramUsername: igLookup.username || '',
      };
      await BotConfig.updateOne({ _id: config._id }, { $set: igUpdates });
      config.set(igUpdates);
      repaired.push(
        `Se actualizó el Instagram vinculado a ${
          igLookup.username ? `@${igLookup.username}` : igLookup.id
        }.`
      );
    }
    if (!igLookup.id) {
      warnings.push(
        igLookup.error && !/no tiene una cuenta de Instagram/i.test(igLookup.error)
          ? `No se pudo leer el Instagram vinculado a la Fanpage: ${igLookup.error}`
          : `La Fanpage "${pageName || pageId}" no tiene una cuenta de Instagram profesional vinculada. Entra a Meta Business Suite > Configuración > Cuentas de Instagram, vincúlala a esta Fanpage y vuelve a pulsar "Revisar conexión". Sin ese vínculo Meta no entrega los DMs de Instagram a la app.`
      );
    } else if (storedIgId && storedIgId !== igLookup.id) {
      notes.push(
        `El Instagram real de la Fanpage es @${igLookup.username || igLookup.id}; se corrigió el ID guardado anteriormente.`
      );
    }
  }

  // 3) Subscribe and read the actual webhook fields
  let sub = null;
  if (pageId && pageToken) {
    sub = await subscribePageBestEffort(
      pageId,
      pageToken,
      igLookup.id || storedIgId,
      appId,
      { force: true }
    );

    if (!sub.pageOk && sub.pageError) {
      warnings.push(`No se pudo activar el webhook de la Fanpage: ${sub.pageError}`);
    } else if (!sub.pageFieldsError && !sub.pageHasMessages) {
      warnings.push(
        'La Fanpage está conectada, pero no está suscrita al campo "messages" (DMs). Meta no enviará los mensajes de Instagram/Facebook hasta activarlo.'
      );
    }
    if (!sub.pageFieldsError && !sub.pageHasFeed) {
      notes.push(
        'La Fanpage no está suscrita al campo "feed"; los comentarios de Facebook podrían no llegar.'
      );
    }
    if (!sub.pageFieldsError && !sub.pageHasPostbacks) {
      notes.push('La Fanpage no muestra el campo "messaging_postbacks"; los clics en botones de Messenger pueden no llegar.');
    }
    if (sub.pageFieldsError) {
      notes.push(`No se pudieron leer los campos suscritos de la Fanpage: ${sub.pageFieldsError}`);
    }

    if (igLookup.id || storedIgId) {
      if (sub.igOk && !sub.igFieldsError && !sub.igFields.includes('comments')) {
        notes.push('La cuenta de Instagram no muestra el campo "comments" en su suscripción directa.');
      }
      if (!sub.igOk && sub.igError) {
        notes.push(
          `No se pudo suscribir la cuenta de Instagram directamente (${sub.igError}). Si la Fanpage sí está suscrita a "messages", los DMs de Instagram deberían llegar igual.`
        );
      }
      if (sub.igOk && !sub.igFieldsError && !sub.igHasMessages) {
        notes.push(
          'La cuenta de Instagram no muestra el campo "messages" en su suscripción directa.'
        );
      }
      if (sub.igOk && !sub.igFieldsError && !sub.igHasPostbacks) {
        notes.push(
          'La cuenta de Instagram no muestra "messaging_postbacks". Los clics en botones del flujo pueden no llegar; pulsa "Revisar conexión" para intentar suscribirlos.'
        );
      }
    }
  }

  // 4) App-level webhooks configured in the Meta App Dashboard
  const appWebhooks = await getAppWebhookSubscriptions(appId, appSecret);
  const tokenDiagnostics = await inspectTenantMetaTokens(config, appId, appSecret);
  for (const tokenInfo of [tokenDiagnostics.userToken, tokenDiagnostics.pageToken]) {
    if (tokenInfo.checked && tokenInfo.isValid === false) {
      warnings.push(`${tokenInfo.label}: Graph API informa que el token no es válido.`);
    }
    if (tokenInfo.checked && tokenInfo.appIdMatches === false) {
      warnings.push(`${tokenInfo.label}: el token pertenece a otro Meta App ID (${tokenInfo.tokenAppId}).`);
    }
    if (tokenInfo.error) notes.push(`${tokenInfo.label}: ${tokenInfo.error}`);
  }
  if (tokenDiagnostics.appRole.checked && tokenDiagnostics.appRole.hasRole === false) {
    notes.push('El usuario que autorizó esta conexión no aparece en los roles de la Meta App. Esto puede limitar webhooks si la app aún no tiene App Review/Advanced Access aprobado.');
  } else if (tokenDiagnostics.appRole.error) {
    notes.push(`No se pudo verificar el rol del usuario en la Meta App: ${tokenDiagnostics.appRole.error}`);
  }
  const expectedCallbackUrl = `${getBackendBaseUrl(req)}/api/webhook`;
  const normalizeUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
  const verifyToken = config.metaVerifyToken || process.env.META_VERIFY_TOKEN || '';
  const pageAppRepair = await configureObjectAppWebhook({
    object: 'page',
    requiredFields: ['messages', 'messaging_postbacks', 'feed'],
    appId,
    appSecret,
    callbackUrl: expectedCallbackUrl,
    verifyToken,
    existing: appWebhooks.objects?.page,
  });
  const instagramAppRepair = await configureObjectAppWebhook({
    object: 'instagram',
    requiredFields: ['comments', 'messages', 'messaging_postbacks'],
    appId,
    appSecret,
    callbackUrl: expectedCallbackUrl,
    verifyToken,
    existing: appWebhooks.objects?.instagram,
  });

  if (pageAppRepair.attempted) {
    if (pageAppRepair.ok) {
      repaired.push('Se reparó el webhook a nivel de app Meta para el objeto "page" conservando los campos existentes.');
    } else {
      warnings.push(`No se pudo reparar el webhook de app para "page": ${pageAppRepair.error}`);
    }
  }
  if (instagramAppRepair.attempted) {
    if (instagramAppRepair.ok) {
      repaired.push('Se reparó el webhook a nivel de app Meta para el objeto "instagram" (incluye messaging_postbacks).');
    } else {
      warnings.push(`No se pudo reparar el webhook de app para "instagram": ${instagramAppRepair.error}`);
    }
  }

  if (!appWebhooks.ok) {
    notes.push(`No se pudo verificar la configuración de webhooks de la app: ${appWebhooks.error}`);
  } else {
    for (const object of ['page', 'instagram']) {
      const entry = appWebhooks.objects[object];
      if (!entry) {
        warnings.push(
          `La app de Meta no tiene configurado el webhook para "${object}". En Meta for Developers > Webhooks agrega la URL ${expectedCallbackUrl} y suscribe los campos "messages" y (para page) "feed".`
        );
        continue;
      }
      if (!entry.active) {
        warnings.push(`El webhook de la app para "${object}" está desactivado en Meta.`);
      }
      if (
        entry.callbackUrl &&
        normalizeUrl(entry.callbackUrl) !== normalizeUrl(expectedCallbackUrl)
      ) {
        warnings.push(
          `La URL de webhook de la app para "${object}" es ${entry.callbackUrl}, pero este servidor espera ${expectedCallbackUrl}.`
        );
      }
      if (!entry.fields.includes('messages')) {
        notes.push(`La suscripción de la app para "${object}" no incluye el campo "messages".`);
      }
      if (object === 'instagram' && !entry.fields.includes('comments')) {
        notes.push('La suscripción de la app para Instagram no incluye el campo "comments".');
      }
      if (object === 'page' && !entry.fields.includes('feed')) {
        notes.push('La suscripción de la app para Page no incluye el campo "feed".');
      }
      if (object === 'instagram' && !entry.fields.includes('messaging_postbacks')) {
        notes.push('El webhook de Instagram de la app no incluye "messaging_postbacks"; Meta puede enviar el DM inicial sin notificar el clic del botón. Activa ese campo en Meta for Developers > Webhooks > Instagram.');
      }
    }
  }

  // 5) Last webhook received for this account
  if (!config.metaLastWebhookAt) {
    warnings.push(
      'Meta no ha enviado ningún evento a esta cuenta desde que se activó el diagnóstico. Si envías un DM y sigue apareciendo aquí, el webhook no está llegando a la app o está apuntando a otra Fanpage/Instagram.'
    );
  }

  return {
    ok: warnings.length === 0,
    page: {
      id: pageId || null,
      name: pageName || null,
      accessOk: Boolean(pageId && pageToken && !pageAccessError),
      accessError: pageAccessError,
    },
    instagram: {
      // A live lookup can fail temporarily; the saved, verified tenant identity
      // must remain visible rather than making ADN Store VE look disconnected.
      linked: Boolean(igLookup.id || storedIgId),
      linkedId: igLookup.id || storedIgId || null,
      linkedUsername: igLookup.username || storedIgUsername || null,
      storedId: storedIgId || null,
      storedUsername: storedIgUsername || null,
      lookupError: igLookup.id || storedIgId ? '' : igLookup.error || null,
    },
    pageWebhooks: sub
      ? {
          subscribed: sub.pageOk,
          hasMessages: sub.pageHasMessages,
          hasPostbacks: sub.pageHasPostbacks,
          hasFeed: sub.pageHasFeed,
          fieldsBeforeRepair: sub.pageFieldsBefore,
          fieldsBeforeRepairError: sub.pageFieldsBeforeError || null,
          fields: sub.pageFields,
          error: sub.pageError || sub.pageFieldsError || null,
          errorDetails: sub.pageErrorDetails || sub.pageFieldsErrorDetails || null,
        }
      : null,
    instagramWebhooks:
      sub && (igLookup.id || storedIgId)
        ? {
            subscribed: sub.igOk,
            hasMessages: sub.igHasMessages,
            hasPostbacks: sub.igHasPostbacks,
            fieldsBeforeRepair: sub.igFieldsBefore,
            fieldsBeforeRepairError: sub.igFieldsBeforeError || null,
            fields: sub.igFields,
            error: sub.igError || sub.igFieldsError || null,
            errorDetails: sub.igErrorDetails || sub.igFieldsErrorDetails || null,
          }
        : null,
    appWebhooks: {
      ok: appWebhooks.ok,
      error: appWebhooks.error || null,
      errorDetails: appWebhooks.errorDetails || null,
      expectedCallbackUrl,
      objects: appWebhooks.objects,
      pageRepair: pageAppRepair,
      instagramRepair: instagramAppRepair,
    },
    tokens: tokenDiagnostics,
    lastWebhookAt: config.metaLastWebhookAt || null,
    lastWebhookKind: config.metaLastWebhookKind || '',
    lastComment: buildLastCommentInfo(config),
    lastButton: buildLastButtonInfo(config),
    lastDm: buildLastDmInfo(config),
    lastMessaging: buildLastMessagingInfo(config),
    lastStandby: buildLastStandbyInfo(config),
    repaired,
    notes,
    warnings,
  };
};

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }
  next();
};

// ─── POST /register ───────────────────────────────────────────────────────────
router.post(
  '/register',
  [
    body('name').trim().notEmpty().withMessage('El nombre es obligatorio'),
    body('email').isEmail().normalizeEmail().withMessage('Correo inválido'),
    body('password')
      .isLength({ min: 6 })
      .withMessage('La contraseña debe tener al menos 6 caracteres'),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { name, email, password } = req.body;
      const existing = await User.findOne({ email }).lean();
      if (existing) {
        return res.status(409).json({
          success: false,
          error: 'Ya existe una cuenta registrada con ese correo.',
        });
      }

      const userCount = await User.countDocuments();
      const user = await User.create({
        name,
        email,
        passwordHash: hashPassword(password),
        role: userCount === 0 ? 'admin' : 'user',
      });

      await BotConfig.getForUser(user._id);

      const token = signJwt({ sub: String(user._id), role: user.role });

      res.status(201).json({
        success: true,
        data: {
          token,
          user: {
            id: String(user._id),
            name: user.name,
            email: user.email,
            role: user.role,
          },
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

// ─── POST /login ──────────────────────────────────────────────────────────────
router.post(
  '/login',
  [
    body('email').isEmail().normalizeEmail().withMessage('Correo inválido'),
    body('password').notEmpty().withMessage('Ingresa tu contraseña'),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { email, password } = req.body;
      const user = await User.findOne({ email });

      if (!user || !verifyPassword(password, user.passwordHash)) {
        return res.status(401).json({
          success: false,
          error: 'Correo o contraseña incorrectos.',
        });
      }

      if (!user.isActive) {
        return res.status(403).json({
          success: false,
          error: 'Esta cuenta está desactivada.',
        });
      }

      const token = signJwt({ sub: String(user._id), role: user.role });

      res.json({
        success: true,
        data: {
          token,
          user: {
            id: String(user._id),
            name: user.name,
            email: user.email,
            role: user.role,
          },
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

// ─── GET /me ──────────────────────────────────────────────────────────────────
router.get('/me', requireAuth, (req, res) => {
  res.json({ success: true, data: { user: req.user } });
});

// ─── GET /meta-config ─────────────────────────────────────────────────────────
router.get('/meta-config', requireAuth, async (req, res, next) => {
  try {
    const config = await BotConfig.getForUser(req.user.id);
    await hydrateMetaIdentity(config);

    // Page/IG status must reflect this account's own connection. Environment
    // credentials are only shown for a legacy single-tenant install, never when
    // multiple platform accounts exist (otherwise a second account appears connected).
    const tenantCount = await BotConfig.countDocuments();
    const useEnvFallback = tenantCount <= 1;
    const pageAccessToken =
      config.metaPageAccessToken || (useEnvFallback ? process.env.META_PAGE_ACCESS_TOKEN : '');
    const instagramAccountId =
      config.metaInstagramAccountId ||
      (useEnvFallback ? process.env.META_INSTAGRAM_ACCOUNT_ID : '');
    const appId = config.metaAppId || process.env.META_APP_ID;
    const appSecret = config.metaAppSecret || process.env.META_APP_SECRET;
    const verifyToken = config.metaVerifyToken || process.env.META_VERIFY_TOKEN;

    const conflict = await findPageConflict(req.user.id, {
      pageId: config.metaPageId,
      instagramAccountId: config.metaInstagramAccountId,
    });

    // Detect revoked/expired Page permissions so the user sees it in Settings
    // instead of discovering it later when posts or automations fail.
    const rawPageAccessError = await validatePageAccess(
      config.metaPageId,
      config.metaPageAccessToken
    );
    const pageAccessError = describePageAccessError(rawPageAccessError);

    // Warn when the stored Page token simply lacks the comment-reply scope,
    // which is the usual reason "responder comentario" does nothing in Meta.
    const commentReplyScopeWarning = await describeMissingCommentScopes(
      pageAccessToken,
      appId,
      appSecret
    );

    // Read the Instagram really linked to the Page (cached) so Settings can
    // show a clear warning when the Page exists but its IG is not connected.
    const pageIg =
      config.metaPageId && config.metaPageAccessToken
        ? await fetchPageInstagramAccount(config.metaPageId, config.metaPageAccessToken)
        : { id: '', username: '', error: '' };
    const instagramLinkWarning =
      config.metaPageId && config.metaPageAccessToken && !pageIg.id
        ? pageIg.error && !/no tiene una cuenta de Instagram/i.test(pageIg.error)
          ? `No se pudo confirmar el Instagram vinculado a esta Fanpage: ${pageIg.error}`
          : 'Esta Fanpage no tiene una cuenta de Instagram profesional vinculada. Vincúlala en Meta Business Suite > Configuración > Cuentas de Instagram para recibir y responder DMs de Instagram.'
        : null;

    // Self-heal missing webhook subscriptions (e.g. an account whose Page/IG
    // was connected before the app subscribed it) and surface any failure.
    let webhookWarning = null;
    const webhookNotes = [];
    if (config.metaPageId && config.metaPageAccessToken) {
      const sub = await subscribePageBestEffort(
        config.metaPageId,
        config.metaPageAccessToken,
        config.metaInstagramAccountId,
        appId
      );
      const errors = [];
      if (!sub.pageOk && sub.pageError) errors.push(`Fanpage: ${sub.pageError}`);
      else if (!sub.pageFieldsError && !sub.pageHasMessages) {
        errors.push('la Fanpage no está suscrita al campo "messages" (DMs)');
      }
      if (!sub.pageFieldsError && !sub.pageHasFeed) {
        webhookNotes.push(
          'La Fanpage no está suscrita al campo "feed"; los comentarios de Facebook podrían no llegar.'
        );
      }
      if (sub.pageFieldsError) {
        webhookNotes.push(
          `No se pudieron leer los campos suscritos de la Fanpage: ${sub.pageFieldsError}`
        );
      }
      if (config.metaInstagramAccountId && !sub.igOk && sub.igError) {
        webhookNotes.push(
          `No se pudo suscribir Instagram directamente (${sub.igError}); si la Fanpage está suscrita a "messages", los DMs de Instagram deberían llegar igual.`
        );
      } else if (config.metaInstagramAccountId && !sub.igFieldsError && !sub.igHasPostbacks) {
        webhookNotes.push(
          'Instagram no está suscrito a messaging_postbacks. Pulsa “Revisar conexión” y, si el campo sigue faltando, activa messaging_postbacks en Meta for Developers > Webhooks > Instagram.'
        );
      }
      if (errors.length > 0) {
        webhookWarning = `No se pudieron activar los webhooks de mensajes/comentarios (${errors.join(
          ' | '
        )}). Pulsa "Reconectar cuenta" dejando TODAS las páginas marcadas o usa "Revisar conexión".`;
      }
    }

    res.json({
      success: true,
      data: {
        pageAccessToken: {
          configured: Boolean(pageAccessToken),
          source: config.metaPageAccessToken ? 'db' : pageAccessToken ? 'env' : null,
        },
        instagramAccountId: {
          configured: Boolean(instagramAccountId),
          value: instagramAccountId || null,
          username: config.metaInstagramUsername || null,
          source: config.metaInstagramAccountId ? 'db' : instagramAccountId ? 'env' : null,
        },
        page: {
          configured: Boolean(config.metaPageId || pageAccessToken),
          id: config.metaPageId || null,
          name: config.metaPageName || null,
        },
        pageConflict: conflict ? describePageConflict(conflict) : null,
        pageAccessError,
        commentReplyScopeWarning,
        instagramLink: {
          linked: Boolean(pageIg.id),
          id: pageIg.id || null,
          username: pageIg.username || config.metaInstagramUsername || null,
          error: pageIg.error || null,
        },
        instagramLinkWarning,
        webhookWarning,
        webhookNotes,
        lastWebhookAt: config.metaLastWebhookAt || null,
        lastWebhookKind: config.metaLastWebhookKind || null,
        lastComment: buildLastCommentInfo(config),
        lastButton: buildLastButtonInfo(config),
        lastDm: buildLastDmInfo(config),
        lastMessaging: buildLastMessagingInfo(config),
        lastStandby: buildLastStandbyInfo(config),
        needsReconnect: Boolean(config.metaPageNeedsReconnect || pageAccessError),
        availablePages: sanitizePagesForClient(config.metaAvailablePages),
        appId: {
          configured: Boolean(appId),
          value: appId || null,
          source: config.metaAppId ? 'db' : 'env',
        },
        appSecret: {
          configured: Boolean(appSecret),
          source: config.metaAppSecret ? 'db' : 'env',
        },
        verifyToken: {
          configured: Boolean(verifyToken),
          source: config.metaVerifyToken ? 'db' : 'env',
        },
        oauthCallbackUrl: `${getBackendBaseUrl(req)}/api/auth/meta/callback`,
        geminiApiKey: { configured: Boolean(process.env.GEMINI_API_KEY), source: 'env' },
        openaiApiKey: { configured: Boolean(process.env.OPENAI_API_KEY), source: 'env' },
        cloudinary: {
          configured: Boolean(
            process.env.CLOUDINARY_CLOUD_NAME &&
              process.env.CLOUDINARY_API_KEY &&
              process.env.CLOUDINARY_API_SECRET
          ),
          source: 'env',
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

// ─── POST /meta/diagnose ──────────────────────────────────────────────────────
router.post('/meta/diagnose', requireAuth, async (req, res, next) => {
  try {
    const config = await BotConfig.getForUser(req.user.id);
    const diagnostic = await diagnoseMetaConnection(req, config);
    res.json({ success: true, data: diagnostic });
  } catch (error) {
    console.error(`❌ [Meta Diagnose] Falló el diagnóstico para tenant=${req.user?.id}:`, error.message);
    res.json({
      success: false,
      data: {
        ok: false,
        warnings: [`El diagnóstico interno falló antes de completar: ${error.message}`],
        notes: [],
        repaired: [],
        page: null,
        instagram: null,
        pageWebhooks: null,
        instagramWebhooks: null,
        appWebhooks: null,
        tokens: null,
        lastWebhookAt: null,
        lastWebhookKind: '',
        lastComment: null,
        lastButton: null,
        lastDm: null,
      },
    });
  }
});

// ─── POST /meta-config ────────────────────────────────────────────────────────
router.post(
  '/meta-config',
  requireAuth,
  [
    body('pageAccessToken').optional().isString(),
    body('instagramAccountId').optional().isString(),
    body('appId').optional().isString(),
    body('appSecret').optional().isString(),
    body('verifyToken').optional().isString(),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { pageAccessToken, instagramAccountId, appId, appSecret, verifyToken } = req.body;

      if (instagramAccountId !== undefined && String(instagramAccountId).trim()) {
        const current = await BotConfig.getForUser(req.user.id);
        const nextIgId = String(instagramAccountId).trim();
        if (nextIgId !== String(current.metaInstagramAccountId || '')) {
          const conflict = await findPageConflict(req.user.id, {
            instagramAccountId: nextIgId,
          });
          if (conflict) {
            return res.status(409).json({
              success: false,
              error: describePageConflict(conflict),
            });
          }
        }
      }

      const updates = {};
      if (pageAccessToken !== undefined) {
        updates.metaPageAccessToken = pageAccessToken;
        if (String(pageAccessToken).trim()) updates.metaPageNeedsReconnect = false;
      }
      if (instagramAccountId !== undefined) updates.metaInstagramAccountId = instagramAccountId;
      if (appId !== undefined) updates.metaAppId = appId;
      if (appSecret !== undefined) updates.metaAppSecret = appSecret;
      if (verifyToken !== undefined) updates.metaVerifyToken = verifyToken;

      const config = await BotConfig.findOneAndUpdate(
        { ownerId: req.user.id },
        { $set: updates, $setOnInsert: { ownerId: req.user.id } },
        { upsert: true, new: true }
      );

      res.json({
        success: true,
        message: 'Meta configuration saved',
        data: {
          pageAccessTokenSet: Boolean(config.metaPageAccessToken),
          instagramAccountIdSet: Boolean(config.metaInstagramAccountId),
          appIdSet: Boolean(config.metaAppId),
          appSecretSet: Boolean(config.metaAppSecret),
          verifyTokenSet: Boolean(config.metaVerifyToken),
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

// ─── GET /meta/login ──────────────────────────────────────────────────────────
router.get('/meta/login', requireAuth, async (req, res, next) => {
  try {
    pruneExpiredStates();
    const config = await BotConfig.getForUser(req.user.id);

    const appId = config.metaAppId || process.env.META_APP_ID;
    const appSecret = config.metaAppSecret || process.env.META_APP_SECRET;

    if (!appId || !appSecret) {
      return res.status(400).json({
        success: false,
        error:
          'La plataforma aún no tiene configurado META_APP_ID / META_APP_SECRET en el servidor.',
      });
    }

    const redirectUri = `${getBackendBaseUrl(req)}/api/auth/meta/callback`;
    const frontendUrl = getFrontendBaseUrl(req);
    const state = crypto.randomBytes(24).toString('hex');

    oauthStates.set(state, {
      createdAt: Date.now(),
      ownerId: req.user.id,
      redirectUri,
      frontendUrl,
      preferredPageId: String(req.query.pageId || ''),
    });

    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: redirectUri,
      state,
      scope: META_OAUTH_SCOPES,
      response_type: 'code',
    });

    // Re-asking for permissions is only needed when there is no working
    // connection. On a normal reconnect it reopens the page-selection dialog,
    // where unchecking a page would revoke access for the other platform
    // account that shares the same Facebook login.
    const forceReauth =
      req.query.rerequest === '1' ||
      !config.metaPageAccessToken ||
      Boolean(config.metaPageNeedsReconnect);
    if (forceReauth) params.set('auth_type', 'rerequest');

    const authUrl = `${OAUTH_DIALOG_URL}?${params.toString()}`;

    if (req.query.redirect === '1') {
      return res.redirect(authUrl);
    }

    res.json({
      success: true,
      data: { authUrl, redirectUri },
    });
  } catch (error) {
    next(error);
  }
});

// ─── GET /meta/callback ───────────────────────────────────────────────────────
router.get('/meta/callback', async (req, res) => {
  const { code, state, error, error_description: errorDescription } = req.query;
  const stateEntry = state ? oauthStates.get(state) : null;
  if (state) oauthStates.delete(state);

  const frontendUrl = stateEntry?.frontendUrl || getFrontendBaseUrl(req);
  const redirectWithError = (msg) =>
    res.redirect(`${frontendUrl}/settings?meta_error=${encodeURIComponent(msg)}`);

  if (error) {
    return redirectWithError(errorDescription || error);
  }

  if (!code || !stateEntry) {
    return redirectWithError('Sesión de inicio de sesión inválida o expirada. Intenta nuevamente.');
  }

  try {
    const config = await BotConfig.getForUser(stateEntry.ownerId);
    const appId = config.metaAppId || process.env.META_APP_ID;
    const appSecret = config.metaAppSecret || process.env.META_APP_SECRET;

    if (!appId || !appSecret) {
      return redirectWithError('Faltan Meta App ID o Meta App Secret en el servidor.');
    }

    // 1. Exchange authorization code for short-lived user access token
    const tokenParams = new URLSearchParams({
      client_id: appId,
      redirect_uri: stateEntry.redirectUri,
      client_secret: appSecret,
      code: String(code),
    });
    const shortTokenRes = await metaFetch(`${GRAPH_BASE_URL}/oauth/access_token?${tokenParams}`);
    const shortTokenData = await shortTokenRes.json();

    if (!shortTokenRes.ok || !shortTokenData.access_token) {
      return redirectWithError(
        shortTokenData?.error
          ? formatMetaGraphError(normalizeMetaGraphError(shortTokenData, shortTokenRes.status))
          : 'No se pudo obtener el token de acceso de Facebook.'
      );
    }

    // 2. Exchange for long-lived user access token
    const longTokenParams = new URLSearchParams({
      grant_type: 'fb_exchange_token',
      client_id: appId,
      client_secret: appSecret,
      fb_exchange_token: shortTokenData.access_token,
    });
    const longTokenRes = await metaFetch(`${GRAPH_BASE_URL}/oauth/access_token?${longTokenParams}`);
    const longTokenData = await longTokenRes.json();
    if (!longTokenRes.ok || !longTokenData?.access_token) {
      return redirectWithError(
        longTokenData?.error
          ? `Meta no pudo emitir un token de larga duración: ${formatMetaGraphError(normalizeMetaGraphError(longTokenData, longTokenRes.status))}`
          : 'Meta no emitió un token de larga duración. No se guardó el token temporal para evitar una conexión que expire en poco tiempo.'
      );
    }
    const userAccessToken = longTokenData.access_token;

    // 3. Fetch Fanpages and their linked Instagram Business accounts
    const accountsParams = new URLSearchParams({
      fields: 'id,name,access_token,instagram_business_account{id,username}',
      limit: '100',
      access_token: userAccessToken,
    });
    const pagesRes = await metaFetch(`${GRAPH_BASE_URL}/me/accounts?${accountsParams}`);
    const pagesData = await pagesRes.json();

    if (!pagesRes.ok) {
      return redirectWithError(
        pagesData?.error
          ? formatMetaGraphError(normalizeMetaGraphError(pagesData, pagesRes.status))
          : 'No se pudieron obtener tus Fanpages de Facebook.'
      );
    }

    let rawPages = pagesData.data || [];

    // Fallback 1: retry /me/accounts without instagram_business_account in case IG fields blocked the query
    if (rawPages.length === 0) {
      const basicParams = new URLSearchParams({
        fields: 'id,name,access_token',
        limit: '100',
        access_token: userAccessToken,
      });
      const basicRes = await metaFetch(`${GRAPH_BASE_URL}/me/accounts?${basicParams}`);
      const basicData = await basicRes.json();
      if (basicRes.ok && Array.isArray(basicData.data)) {
        rawPages = basicData.data;
      }
    }

    // Fallback 2: extract authorized page IDs from /debug_token granular_scopes (handles Business Portfolio / NPE pages)
    let debugDiagnostic = '';
    if (rawPages.length === 0) {
      try {
        const appToken = `${appId}|${appSecret}`;
        const debugUrl = `${GRAPH_BASE_URL}/debug_token?input_token=${encodeURIComponent(
          userAccessToken
        )}&access_token=${encodeURIComponent(appToken)}`;
        const debugRes = await metaFetch(debugUrl);
        const debugData = await debugRes.json();
        const granular = debugData?.data?.granular_scopes || [];
        const pageIds = [
          ...new Set(
            granular
              .filter((g) => g.scope?.startsWith('pages_') && Array.isArray(g.target_ids))
              .flatMap((g) => g.target_ids)
          ),
        ];

        if (pageIds.length > 0) {
          for (const pid of pageIds) {
            const pUrl = `${GRAPH_BASE_URL}/${pid}?fields=id,name,access_token,instagram_business_account{id,username}&access_token=${encodeURIComponent(
              userAccessToken
            )}`;
            const pRes = await metaFetch(pUrl);
            let pData = await pRes.json();

            if (!pRes.ok || !pData?.id) {
              // Retry without instagram_business_account field in case IG field caused the error
              const pBasicUrl = `${GRAPH_BASE_URL}/${pid}?fields=id,name,access_token&access_token=${encodeURIComponent(
                userAccessToken
              )}`;
              const pBasicRes = await metaFetch(pBasicUrl);
              const pBasicData = await pBasicRes.json();
              if (pBasicRes.ok && pBasicData?.id) {
                pData = pBasicData;
              } else if (pData?.error?.message) {
                debugDiagnostic += ` [Page ${pid}: ${formatMetaGraphError(normalizeMetaGraphError(pData, pRes.status))}]`;
              }
            }

            if (pData?.id) {
              // Never use the user token as a Page token: it triggers
              // "must be granted before impersonating a user's page".
              rawPages.push(pData);
            }
          }
        } else {
          debugDiagnostic = ' [Sin target_ids en granular_scopes]';
        }

        // Attach IG ID from granular_scopes if page didn't return instagram_business_account
        const igIds = [
          ...new Set(
            granular
              .filter((g) => g.scope?.startsWith('instagram_') && Array.isArray(g.target_ids))
              .flatMap((g) => g.target_ids)
          ),
        ];
        if (rawPages.length === 1 && !rawPages[0].instagram_business_account?.id && igIds.length > 0) {
          try {
            const igRes = await metaFetch(
              `${GRAPH_BASE_URL}/${igIds[0]}?fields=id,username&access_token=${encodeURIComponent(
                userAccessToken
              )}`
            );
            const igData = await igRes.json();
            if (igRes.ok && igData?.id) {
              rawPages[0].instagram_business_account = {
                id: igData.id,
                username: igData.username || '',
              };
            }
          } catch {
            // ignore IG lookup fallback error
          }
        }
      } catch (dbgErr) {
        debugDiagnostic = ` [debug_token: ${dbgErr.message}]`;
      }
    }

    const detectedPages = mapGraphPages(rawPages);

    if (detectedPages.length === 0) {
      let permSummary = '';
      try {
        const permRes = await metaFetch(
          `${GRAPH_BASE_URL}/me/permissions?access_token=${encodeURIComponent(userAccessToken)}`
        );
        const permData = await permRes.json();
        const granted = (permData.data || [])
          .filter((p) => p.status === 'granted')
          .map((p) => p.permission);
        const declined = (permData.data || [])
          .filter((p) => p.status !== 'granted')
          .map((p) => p.permission);
        permSummary = ` (Permisos otorgados: ${granted.join(', ') || 'ninguno'}${
          declined.length ? ` | Denegados: ${declined.join(', ')}` : ''
        }${debugDiagnostic})`;
      } catch {
        permSummary = debugDiagnostic;
      }
      return redirectWithError(
        `No se encontraron Fanpages en tu cuenta. Asegúrate de marcar al menos una Página al iniciar sesión.${permSummary}`
      );
    }

    // Only keep pages with a real Page access token. The user token is not a
    // valid substitute: Meta rejects it with "impersonating a user's page".
    const pages = detectedPages.filter((p) => p.pageAccessToken);
    if (pages.length === 0) {
      return redirectWithError(
        'Meta detectó tus Fanpages pero no entregó un token de Página. Vuelve a conectar y asegúrate de marcar tus Páginas y aceptar todos los permisos (pages_show_list, pages_read_engagement y pages_manage_metadata).'
      );
    }

    // Some Business Portfolios do not return instagram_business_account in
    // /me/accounts. Ask each Page directly so Instagram is linked and
    // subscribable from the start (otherwise IG DMs cannot be routed).
    await enrichPagesWithInstagram(pages);

    // 4. Link the page/IG to this platform account only if it is not already
    //    linked to another account. All businesses can share the same Facebook
    //    login, but each Fanpage/Instagram must belong to a single account.
    const currentConfig = await BotConfig.getForUser(stateEntry.ownerId);
    // Recover the Page this account already had (legacy configs) before choosing.
    await hydrateMetaIdentity(currentConfig);

    // A reconnect must never switch this account to a different Page because
    // its own Page was unchecked in the Facebook dialog. Keep the connection
    // untouched and ask the user to retry including all their Pages.
    const currentPageId = String(currentConfig.metaPageId || '');
    if (currentPageId && !pages.some((p) => String(p.pageId) === currentPageId)) {
      await syncOtherTenantPages(stateEntry.ownerId, pages);
      return redirectWithError(
        'Meta no devolvió tu Fanpage actual. Vuelve a pulsar "Reconectar cuenta" y deja marcada tu Fanpage (y las de tus otros negocios). No se cambió nada en esta cuenta.'
      );
    }

    // Complete legacy configs that only had a Page token, so their Page can be
    // recognized as owned and is not stolen by the account being connected.
    const allConfigs = await BotConfig.find({}).select(
      '_id ownerId metaPageId metaPageAccessToken metaAvailablePages'
    );
    for (const c of allConfigs) {
      if (String(c.ownerId) !== String(stateEntry.ownerId) && !c.metaPageId && c.metaPageAccessToken) {
        await hydrateMetaIdentity(c);
      }
    }

    const conflicts = await BotConfig.find({
      ownerId: { $ne: stateEntry.ownerId },
      $or: [
        { metaPageId: { $in: pages.map((p) => p.pageId) } },
        {
          metaInstagramAccountId: {
            $in: pages.map((p) => p.instagramAccountId).filter(Boolean),
          },
        },
      ],
    })
      .select('metaPageId metaInstagramAccountId metaPageName metaInstagramUsername')
      .lean();

    const occupiedPageIds = new Set(
      conflicts.map((c) => String(c.metaPageId || '')).filter(Boolean)
    );
    const occupiedIgIds = new Set(
      conflicts.map((c) => String(c.metaInstagramAccountId || '')).filter(Boolean)
    );

    const isFree = (p) =>
      !occupiedPageIds.has(String(p.pageId)) &&
      (!p.instagramAccountId || !occupiedIgIds.has(String(p.instagramAccountId)));

    const freePages = pages.filter(isFree);
    const preferredPageId = String(stateEntry.preferredPageId || '');
    const selectedPage =
      (preferredPageId && freePages.find((p) => p.pageId === preferredPageId)) ||
      freePages.find((p) => p.pageId === currentPageId) ||
      freePages.find((p) => p.instagramAccountId) ||
      freePages[0];

    if (!selectedPage) {
      // Keep the existing connection untouched; only refresh the user token and
      // the detected page list so the user can free a page in the other account.
      await BotConfig.findOneAndUpdate(
        { ownerId: stateEntry.ownerId },
        {
          $set: { metaAvailablePages: pages, metaUserAccessToken: userAccessToken },
          $setOnInsert: { ownerId: stateEntry.ownerId },
        },
        { upsert: true, new: true }
      );
      await syncOtherTenantPages(stateEntry.ownerId, pages);
      return redirectWithError(
        'Todas las Fanpages detectadas ya están vinculadas a otra cuenta de la plataforma. Desconéctalas en la otra cuenta o elige una página libre.'
      );
    }

    if (!selectedPage.instagramAccountId && selectedPage.pageAccessToken) {
      const ig = await fetchPageInstagramAccount(
        selectedPage.pageId,
        selectedPage.pageAccessToken
      );
      if (ig.id) {
        selectedPage.instagramAccountId = ig.id;
        selectedPage.instagramUsername = ig.username || '';
      }
    }

    await BotConfig.findOneAndUpdate(
      { ownerId: stateEntry.ownerId },
      {
        $set: {
          metaAvailablePages: pages,
          metaPageId: selectedPage.pageId,
          metaPageName: selectedPage.pageName,
          metaUserAccessToken: userAccessToken,
          metaPageAccessToken: selectedPage.pageAccessToken,
          metaInstagramAccountId: selectedPage.instagramAccountId,
          metaInstagramUsername: selectedPage.instagramUsername,
          metaPageNeedsReconnect: false,
        },
        $setOnInsert: { ownerId: stateEntry.ownerId },
      },
      { upsert: true, new: true }
    );

    // Keep the other platform accounts alive: they share the same Facebook
    // login, so refresh their Page tokens with this authorization.
    await syncOtherTenantPages(stateEntry.ownerId, pages);

    console.log(
      `🔗 [Meta OAuth] Cuenta ${stateEntry.ownerId}: Fanpage ${selectedPage.pageName} (${selectedPage.pageId}), IG ${
        selectedPage.instagramAccountId || '-'
      }`
    );

    if (selectedPage.pageAccessToken) {
      await subscribePageBestEffort(
        selectedPage.pageId,
        selectedPage.pageAccessToken,
        selectedPage.instagramAccountId,
        appId
      );
    }

    return res.redirect(`${frontendUrl}/settings?meta_connected=1&pages=${pages.length}`);
  } catch (err) {
    return redirectWithError(err.message || 'Error inesperado conectando con Meta.');
  }
});

// ─── POST /meta/select-page ───────────────────────────────────────────────────
router.post(
  '/meta/select-page',
  requireAuth,
  [body('pageId').isString().notEmpty()],
  validate,
  async (req, res, next) => {
    try {
      const { pageId } = req.body;
      const config = await BotConfig.getForUser(req.user.id);

      let availablePages = config.metaAvailablePages || [];
      let chosen = availablePages.find((p) => p.pageId === pageId);

      // Refresh Page tokens from Meta so a stale/revoked token is never reused.
      if (config.metaUserAccessToken) {
        const freshPages = await fetchGrantedPages(config.metaUserAccessToken);
        if (Array.isArray(freshPages) && freshPages.length > 0) {
          availablePages = freshPages;
          const freshChosen = freshPages.find((p) => p.pageId === pageId);
          if (freshChosen) {
            chosen = freshChosen;
          } else {
            return res.status(409).json({
              success: false,
              error:
                'Meta ya no tiene acceso a esa Fanpage. Pulsa "Reconectar cuenta" y deja marcadas TODAS las páginas de tus negocios.',
            });
          }
        }
      }

      if (!chosen) {
        return res.status(404).json({
          success: false,
          error: 'No se encontró esa Fanpage. Vuelve a conectar con Facebook.',
        });
      }

      if (!chosen.instagramAccountId && chosen.pageAccessToken) {
        const ig = await fetchPageInstagramAccount(chosen.pageId, chosen.pageAccessToken);
        if (ig.id) {
          chosen.instagramAccountId = ig.id;
          chosen.instagramUsername = ig.username || '';
        }
      }

      const conflict = await findPageConflict(req.user.id, {
        pageId: chosen.pageId,
        instagramAccountId: chosen.instagramAccountId,
      });
      if (conflict) {
        return res.status(409).json({
          success: false,
          error: describePageConflict(conflict),
        });
      }

      await BotConfig.findOneAndUpdate(
        { ownerId: req.user.id },
        {
          $set: {
            metaAvailablePages: availablePages,
            metaPageId: chosen.pageId,
            metaPageName: chosen.pageName,
            metaPageAccessToken: chosen.pageAccessToken,
            metaInstagramAccountId: chosen.instagramAccountId || '',
            metaInstagramUsername: chosen.instagramUsername || '',
            metaPageNeedsReconnect: false,
          },
        },
        { new: true }
      );

      if (chosen.pageAccessToken) {
        await subscribePageBestEffort(
          chosen.pageId,
          chosen.pageAccessToken,
          chosen.instagramAccountId,
          config.metaAppId || process.env.META_APP_ID || ''
        );
      }

      res.json({
        success: true,
        message: `Fanpage "${chosen.pageName}" activada`,
        data: {
          pageId: chosen.pageId,
          pageName: chosen.pageName,
          instagramAccountId: chosen.instagramAccountId || null,
          instagramUsername: chosen.instagramUsername || null,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

// ─── POST /meta/disconnect ────────────────────────────────────────────────────
router.post('/meta/disconnect', requireAuth, async (req, res, next) => {
  try {
    await BotConfig.findOneAndUpdate(
      { ownerId: req.user.id },
      {
        $set: {
          metaPageId: '',
          metaPageName: '',
          metaPageAccessToken: '',
          metaInstagramAccountId: '',
          metaInstagramUsername: '',
          metaAvailablePages: [],
          metaPageNeedsReconnect: false,
        },
      },
      { upsert: true }
    );

    res.json({ success: true, message: 'Meta account disconnected' });
  } catch (error) {
    next(error);
  }
});

export default router;
