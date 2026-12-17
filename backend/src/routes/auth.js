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

const router = Router();

const GRAPH_API_VERSION = 'v21.0';
const GRAPH_BASE_URL = `https://graph.facebook.com/${GRAPH_API_VERSION}`;
const OAUTH_DIALOG_URL = `https://www.facebook.com/${GRAPH_API_VERSION}/dialog/oauth`;

const META_OAUTH_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_metadata',
  'pages_messaging',
  'instagram_basic',
  'instagram_manage_comments',
  'instagram_manage_messages',
  'ads_read',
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
    const res = await fetch(`${GRAPH_BASE_URL}/me/accounts?${params}`);
    const data = await res.json();
    if (!res.ok) {
      console.warn(`⚠️ [Meta /me/accounts] ${data?.error?.message || res.status}`);
      return null;
    }
    return mapGraphPages(Array.isArray(data?.data) ? data.data : []);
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
      .select('ownerId metaPageId metaPageName metaPageAccessToken metaInstagramAccountId')
      .lean();

    for (const other of others) {
      const match = grantedPages.find((p) => String(p.pageId) === String(other.metaPageId));
      if (match) {
        const updates = {
          metaPageAccessToken: match.pageAccessToken,
          metaPageName: match.pageName,
          metaPageNeedsReconnect: false,
        };
        if (match.instagramAccountId) {
          updates.metaInstagramAccountId = match.instagramAccountId;
          updates.metaInstagramUsername = match.instagramUsername;
        }
        await BotConfig.updateOne({ _id: other._id }, { $set: updates });
        // Re-subscribe the app so webhooks keep arriving after the token refresh.
        if (match.pageAccessToken) {
          await subscribePageBestEffort(
            match.pageId,
            match.pageAccessToken,
            match.instagramAccountId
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
    const res = await fetch(
      `${GRAPH_BASE_URL}/${pageId}/posts?limit=1&fields=id&access_token=${encodeURIComponent(
        pageAccessToken
      )}`
    );
    const data = await res.json();
    const error = res.ok ? null : data?.error?.message || 'No se pudo validar el acceso a la Fanpage.';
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
    return 'Meta ya no tiene permisos sobre esta Fanpage. Pulsa "Reconectar cuenta" y deja marcadas TODAS las páginas de tus negocios; si desmarcas una, esa otra cuenta pierde el acceso.';
  }
  if (/expired|session|validating access token/i.test(error)) {
    return 'La conexión con Meta expiró. Pulsa "Reconectar cuenta" para renovarla.';
  }
  return `Meta reporta un problema con esta Fanpage: ${error}`;
};

/**
 * Legacy configs may have a Page token without metaPageId/metaInstagramAccountId
 * (they were connected through environment variables). Completing those fields
 * makes ownership visible to the conflict checks and keeps webhooks correctly
 * routed instead of treating the Page as unowned.
 */
const igLookupCache = new Map();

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

  if (pageId && !config.metaInstagramAccountId) {
    const cacheKey = `${pageId}:${config.metaPageAccessToken.slice(-16)}`;
    const cached = igLookupCache.get(cacheKey);
    const recentlyChecked = cached && Date.now() - cached.at < 30 * 60 * 1000;

    // Reuse the IG found in the stored page list before calling Graph.
    const storedIg = (config.metaAvailablePages || []).find(
      (p) => p.pageId === pageId && p.instagramAccountId
    );
    if (storedIg) {
      updates.metaInstagramAccountId = storedIg.instagramAccountId;
      updates.metaInstagramUsername = storedIg.instagramUsername || '';
    } else if (!recentlyChecked) {
      try {
        const res = await fetch(
          `${GRAPH_BASE_URL}/${pageId}?fields=instagram_business_account{id,username}&access_token=${encodeURIComponent(
            config.metaPageAccessToken
          )}`
        );
        const data = await res.json();
        if (res.ok && data?.instagram_business_account?.id) {
          updates.metaInstagramAccountId = data.instagram_business_account.id;
          updates.metaInstagramUsername = data.instagram_business_account.username || '';
        }
      } catch {
        // Non-critical.
      } finally {
        igLookupCache.set(cacheKey, { at: Date.now() });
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

const subscribePageBestEffort = async (pageId, pageAccessToken, igAccountId = '') => {
  if (!pageId || !pageAccessToken) {
    return {
      pageOk: false,
      pageError: 'Falta la Fanpage o su token de acceso.',
      igOk: false,
      igError: '',
    };
  }

  const cacheKey = `${pageId}:${String(pageAccessToken).slice(-16)}:${igAccountId || ''}`;
  const cached = subscriptionCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) {
    return cached.result;
  }

  const result = { pageOk: false, pageError: '', igOk: false, igError: '' };

  try {
    const url = `${GRAPH_BASE_URL}/${pageId}/subscribed_apps`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscribed_fields: ['messages', 'messaging_postbacks', 'feed'],
        access_token: pageAccessToken,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      result.pageOk = true;
      console.log(`📡 [Meta Subscribe Page ${pageId}]`, data);
    } else {
      result.pageError = data?.error?.message || `HTTP ${res.status}`;
      console.warn(`⚠️ [Meta Subscribe Page ${pageId}]`, result.pageError);
    }
  } catch (err) {
    result.pageError = err.message;
    console.warn(`⚠️ [Meta Subscribe Page ${pageId}]`, err.message);
  }

  if (igAccountId) {
    try {
      const igUrl = `${GRAPH_BASE_URL}/${igAccountId}/subscribed_apps`;
      const igRes = await fetch(igUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscribed_fields: ['comments', 'messages'],
          access_token: pageAccessToken,
        }),
      });
      const igData = await igRes.json();
      if (igRes.ok) {
        result.igOk = true;
        console.log(`📡 [Meta Subscribe IG ${igAccountId}]`, igData);
      } else {
        result.igError = igData?.error?.message || `HTTP ${igRes.status}`;
        console.warn(`⚠️ [Meta Subscribe IG ${igAccountId}]`, result.igError);
      }
    } catch (err) {
      result.igError = err.message;
      console.warn(`⚠️ [Meta Subscribe IG ${igAccountId}]`, err.message);
    }
  }

  subscriptionCache.set(cacheKey, { at: Date.now(), result });
  return result;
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

    // Self-heal missing webhook subscriptions (e.g. an account whose Page/IG
    // was connected before the app subscribed it) and surface any failure.
    let webhookWarning = null;
    if (config.metaPageId && config.metaPageAccessToken) {
      const sub = await subscribePageBestEffort(
        config.metaPageId,
        config.metaPageAccessToken,
        config.metaInstagramAccountId
      );
      const errors = [];
      if (!sub.pageOk && sub.pageError) errors.push(`Fanpage: ${sub.pageError}`);
      if (config.metaInstagramAccountId && !sub.igOk && sub.igError) {
        errors.push(`Instagram: ${sub.igError}`);
      }
      if (errors.length > 0) {
        webhookWarning = `No se pudieron activar los webhooks de mensajes/comentarios (${errors.join(
          ' | '
        )}). Pulsa "Reconectar cuenta" dejando TODAS las páginas marcadas.`;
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
        webhookWarning,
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
    const shortTokenRes = await fetch(`${GRAPH_BASE_URL}/oauth/access_token?${tokenParams}`);
    const shortTokenData = await shortTokenRes.json();

    if (!shortTokenRes.ok || !shortTokenData.access_token) {
      return redirectWithError(
        shortTokenData?.error?.message || 'No se pudo obtener el token de acceso de Facebook.'
      );
    }

    // 2. Exchange for long-lived user access token
    const longTokenParams = new URLSearchParams({
      grant_type: 'fb_exchange_token',
      client_id: appId,
      client_secret: appSecret,
      fb_exchange_token: shortTokenData.access_token,
    });
    const longTokenRes = await fetch(`${GRAPH_BASE_URL}/oauth/access_token?${longTokenParams}`);
    const longTokenData = await longTokenRes.json();
    const userAccessToken = longTokenData?.access_token || shortTokenData.access_token;

    // 3. Fetch Fanpages and their linked Instagram Business accounts
    const accountsParams = new URLSearchParams({
      fields: 'id,name,access_token,instagram_business_account{id,username}',
      limit: '100',
      access_token: userAccessToken,
    });
    const pagesRes = await fetch(`${GRAPH_BASE_URL}/me/accounts?${accountsParams}`);
    const pagesData = await pagesRes.json();

    if (!pagesRes.ok) {
      return redirectWithError(
        pagesData?.error?.message || 'No se pudieron obtener tus Fanpages de Facebook.'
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
      const basicRes = await fetch(`${GRAPH_BASE_URL}/me/accounts?${basicParams}`);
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
        const debugRes = await fetch(debugUrl);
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
            const pRes = await fetch(pUrl);
            let pData = await pRes.json();

            if (!pRes.ok || !pData?.id) {
              // Retry without instagram_business_account field in case IG field caused the error
              const pBasicUrl = `${GRAPH_BASE_URL}/${pid}?fields=id,name,access_token&access_token=${encodeURIComponent(
                userAccessToken
              )}`;
              const pBasicRes = await fetch(pBasicUrl);
              const pBasicData = await pBasicRes.json();
              if (pBasicRes.ok && pBasicData?.id) {
                pData = pBasicData;
              } else if (pData?.error?.message) {
                debugDiagnostic += ` [Page ${pid}: ${pData.error.message}]`;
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
            const igRes = await fetch(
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
        const permRes = await fetch(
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
        selectedPage.instagramAccountId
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
          chosen.instagramAccountId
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
