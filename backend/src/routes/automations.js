/**
 * src/routes/automations.js
 * ManyChat-style per-post automation endpoints + Meta posts fetcher.
 *
 * GET    /api/automations/posts  → Fetch IG & FB posts from Meta Graph API
 * GET    /api/automations        → List configured post automations
 * POST   /api/automations        → Create/upsert automation for a post
 * PUT    /api/automations/:id    → Update automation
 * DELETE /api/automations/:id    → Delete automation
 */

import { Router } from 'express';
import { body, validationResult } from 'express-validator';
import Automation from '../models/Automation.js';
import BotConfig from '../models/BotConfig.js';
import User from '../models/User.js';
import { PLAN_LIMITS } from './admin.js';
import { getInstagramPosts, getFacebookPosts } from '../services/metaApi.js';
import { getTenantOwnerId } from '../utils/tenantContext.js';
import { normalizeWhatsAppNumber } from '../utils/whatsappNumber.js';

const router = Router();

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }
  next();
};

// Turns noisy Meta errors into actionable messages for the UI.
const describeMetaError = (platform, message = '') => {
  if (/impersonating a user's page|pages_read_engagement|permission/i.test(message)) {
    return `${platform}: Meta ya no tiene permisos sobre la Fanpage/Instagram conectada. Ve a Settings, pulsa "Reconectar cuenta" y deja marcadas TODAS las páginas de tus negocios; si desmarcas una, esa otra cuenta pierde el acceso.`;
  }
  if (/expired|session|validating access token/i.test(message)) {
    return `${platform}: la conexión con Meta expiró. Reconecta la cuenta en Settings.`;
  }
  return `${platform}: ${message}`;
};

const GRAPH_API_BASE = 'https://graph.facebook.com/v21.0';

const graphGetJson = async (url) => {
  const res = await fetch(url);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
};

const cleanGraphId = (value) =>
  value === undefined || value === null ? '' : String(value).trim();

// The richest field set first; if Meta rejects any subfield we try safer
// subsets instead of jumping straight to the minimal one.
const AD_CREATIVE_FIELD_SETS = [
  'id,name,creative{actor_id,object_story_spec{page_id,instagram_actor_id},effective_object_story_id,object_story_id,effective_instagram_media_id,effective_instagram_story_id,instagram_actor_id,instagram_permalink_url,thumbnail_url}',
  'id,name,creative{actor_id,object_story_spec{page_id,instagram_actor_id},effective_object_story_id,effective_instagram_media_id,thumbnail_url}',
  'id,name,creative{effective_object_story_id,effective_instagram_media_id,thumbnail_url}',
];

const fetchActiveAdsForAccount = async (adAccountId, token) => {
  let lastError = '';
  for (const fields of AD_CREATIVE_FIELD_SETS) {
    const ads = [];
    let after = '';
    let fieldSetAccepted = true;

    for (let page = 0; page < 5; page += 1) {
      const params = new URLSearchParams({
        effective_status: JSON.stringify(['ACTIVE']),
        fields,
        limit: '100',
        access_token: token,
      });
      if (after) params.set('after', after);

      const { ok, status, data } = await graphGetJson(
        `${GRAPH_API_BASE}/${encodeURIComponent(adAccountId)}/ads?${params.toString()}`
      );
      if (!ok || !Array.isArray(data?.data)) {
        lastError = data?.error?.message || `HTTP ${status}`;
        fieldSetAccepted = false;
        break;
      }

      ads.push(...data.data);
      const nextAfter = cleanGraphId(data?.paging?.cursors?.after);
      if (!data?.paging?.next || !nextAfter) break;
      after = nextAfter;
    }

    if (fieldSetAccepted) return { ads, error: '', fields };
    console.warn(
      `[Ads] ${adAccountId} rechazó conjunto de campos (${fields.slice(0, 48)}...): ${lastError}`
    );
  }

  return { ads: [], error: lastError || 'Meta rechazó la consulta de anuncios.', fields: '' };
};

const fetchInstagramMediaIds = async (igAccountId, token) => {
  const ids = new Set();
  let after = '';

  for (let page = 0; page < 4; page += 1) {
    const params = new URLSearchParams({ fields: 'id', limit: '100', access_token: token });
    if (after) params.set('after', after);

    const { ok, status, data } = await graphGetJson(
      `${GRAPH_API_BASE}/${encodeURIComponent(igAccountId)}/media?${params.toString()}`
    );
    if (!ok || !Array.isArray(data?.data)) {
      return { ids, error: data?.error?.message || `HTTP ${status}` };
    }

    for (const media of data.data) {
      if (media?.id) ids.add(String(media.id));
    }

    const nextAfter = cleanGraphId(data?.paging?.cursors?.after);
    if (!data?.paging?.next || !nextAfter) break;
    after = nextAfter;
  }

  return { ids, error: '' };
};

// Meta limits interactive button titles to 20 characters, so every flow saved
// from the API is normalized (the UI also enforces the same limit).
const normalizeDmFlow = (dmFlow) => {
  if (!dmFlow || typeof dmFlow !== 'object' || Array.isArray(dmFlow)) return {};
  const normalized = { ...dmFlow };
  if (normalized.buttonText !== undefined) {
    normalized.buttonText = String(normalized.buttonText ?? '').trim().slice(0, 20);
  }
  if (normalized.whatsappNumber !== undefined) {
    const rawNumber = String(normalized.whatsappNumber ?? '').trim();
    const digits = normalizeWhatsAppNumber(rawNumber);
    if (rawNumber && (digits.length < 8 || digits.length > 15)) {
      const error = new Error('El WhatsApp debe incluir el código de país y tener entre 8 y 15 dígitos.');
      error.status = 422;
      throw error;
    }
    normalized.whatsappNumber = digits;
  }
  return normalized;
};

// ─── GET /posts — Fetch live Instagram & Facebook posts ───────────────────────
router.get('/posts', async (req, res) => {
  const platform = req.query.platform || 'all';
  const results = [];
  const warnings = [];

  if (platform === 'all' || platform === 'instagram') {
    try {
      const igPosts = await getInstagramPosts(20);
      results.push(...igPosts);
    } catch (err) {
      warnings.push(describeMetaError('Instagram', err.message));
    }
  }

  if (platform === 'all' || platform === 'facebook') {
    try {
      const fbPosts = await getFacebookPosts(20);
      results.push(...fbPosts);
    } catch (err) {
      warnings.push(describeMetaError('Facebook', err.message));
    }
  }

  results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  res.json({
    success: true,
    data: results,
    warnings,
  });
});

// ─── GET / — List all saved automations ───────────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const filter = { ownerId: req.user.id };
    if (req.query.platform) filter.platform = req.query.platform;

    const [automations, config] = await Promise.all([
      Automation.find(filter).sort({ updatedAt: -1 }).lean(),
      BotConfig.getForUser(req.user.id),
    ]);
    res.json({
      success: true,
      data: automations,
      defaultFlows: {
        instagram: config.defaultInstagramAutomationId || '',
        facebook: config.defaultFacebookAutomationId || '',
      },
    });
  } catch (error) {
    next(error);
  }
});

// ─── GET /ads — Fetch active Meta Ads & their post/media IDs ─────────────────
router.get('/ads', async (req, res) => {
  try {
    const ownerId = getTenantOwnerId();
    const config = ownerId
      ? await BotConfig.getForUser(ownerId)
      : await BotConfig.getSingleton();
    const token = config?.metaUserAccessToken;

    if (!token) {
      return res.status(400).json({
        success: false,
        reconnectRequired: true,
        error: 'Reconecta tu cuenta de Meta en Settings para guardar el token de usuario con permiso ads_read.',
      });
    }

    let pageId = cleanGraphId(config?.metaPageId);
    let igAccountId = cleanGraphId(config?.metaInstagramAccountId);
    const pageToken = cleanGraphId(config?.metaPageAccessToken);

    if (!pageId && !igAccountId) {
      return res.status(400).json({
        success: false,
        error:
          'Conecta primero tu Fanpage e Instagram en Settings para importar solo los anuncios de este negocio.',
      });
    }

    const warnings = [];
    const readToken = pageToken || token;

    // If the stored IG account id is missing, complete it from the connected
    // Page so Instagram ads can be matched too.
    if (pageId && !igAccountId) {
      try {
        const params = new URLSearchParams({
          fields: 'instagram_business_account{id,username}',
          access_token: readToken,
        });
        const { ok, data } = await graphGetJson(
          `${GRAPH_API_BASE}/${encodeURIComponent(pageId)}?${params.toString()}`
        );
        const ig = data?.instagram_business_account;
        if (ok && ig?.id) {
          igAccountId = cleanGraphId(ig.id);
          if (config?._id) {
            await BotConfig.updateOne(
              { _id: config._id },
              {
                $set: {
                  metaInstagramAccountId: igAccountId,
                  metaInstagramUsername: ig.username || '',
                },
              }
            );
          }
        }
      } catch {
        // Non-critical: page ads can still be matched below.
      }
    }

    // IG media IDs that belong to the connected Instagram account. Use the Page
    // token when available (user tokens are often not allowed to read IG media).
    const igMediaIds = new Set();
    if (igAccountId) {
      try {
        const { ids, error } = await fetchInstagramMediaIds(igAccountId, readToken);
        for (const id of ids) igMediaIds.add(id);
        if (error) warnings.push(`No se pudo leer el contenido de Instagram: ${error}`);
      } catch (err) {
        warnings.push(`No se pudo leer el contenido de Instagram: ${err.message}`);
      }
    }

    const accountsParams = new URLSearchParams({
      fields: 'id,name,account_status',
      limit: '100',
      access_token: token,
    });
    const accounts = await graphGetJson(
      `${GRAPH_API_BASE}/me/adaccounts?${accountsParams.toString()}`
    );
    const accountsData = accounts.data;

    if (!accounts.ok || accountsData?.error) {
      const msg = accountsData?.error?.message || 'No se pudieron leer las cuentas publicitarias.';
      console.warn(
        `[Ads] /me/adaccounts failed tenant=${ownerId || '-'} code=${accountsData?.error?.code || '-'}: ${msg}`
      );
      return res.status(400).json({
        success: false,
        reconnectRequired: true,
        error: `${msg} (Reconecta Meta en Settings con TODAS las páginas y permisos de anuncios marcados para renovar el token y otorgar ads_read).`,
      });
    }

    const adAccounts = Array.isArray(accountsData?.data) ? accountsData.data : [];
    const activeAds = [];
    const seen = new Set();
    let totalAdsSeen = 0;
    let adsWithoutOwnerData = 0;
    let adsFromOtherPageOrIg = 0;
    let reconnectRequired = false;
    const fieldsUsed = new Set();

    if (adAccounts.length === 0) {
      reconnectRequired = true;
      warnings.push(
        'El token de Meta no tiene acceso a ninguna cuenta publicitaria. Reconecta Meta otorgando acceso a anuncios.'
      );
    }

    for (const acc of adAccounts.slice(0, 25)) {
      const { ads, error, fields } = await fetchActiveAdsForAccount(acc.id, token);
      if (error) {
        if (/access token|session|password|expired|invalid|OAuth/i.test(error)) {
          reconnectRequired = true;
        }
        console.warn(`[Ads] No se pudieron leer anuncios de ${acc.id}: ${error}`);
        warnings.push(`Cuenta publicitaria ${acc.name || acc.id}: ${error}`);
        continue;
      }
      if (fields) fieldsUsed.add(fields);

      for (const ad of ads) {
        totalAdsSeen += 1;
        const creative = ad.creative || {};

        const actorIds = new Set(
          [creative.actor_id, creative.object_story_spec?.page_id, creative.page_id]
            .map(cleanGraphId)
            .filter(Boolean)
        );
        const igActorIds = new Set(
          [
            creative.instagram_actor_id,
            creative.instagram_user_id,
            creative.object_story_spec?.instagram_actor_id,
          ]
            .map(cleanGraphId)
            .filter(Boolean)
        );
        const storyIds = [creative.effective_object_story_id, creative.object_story_id]
          .map(cleanGraphId)
          .filter(Boolean);
        const adIgMediaIds = [
          creative.effective_instagram_media_id,
          creative.effective_instagram_story_id,
          creative.source_instagram_media_id,
          creative.object_instagram_media_id,
        ]
          .map(cleanGraphId)
          .filter(Boolean);
        const thumbnail = creative.thumbnail_url || null;

        if (
          actorIds.size === 0 &&
          igActorIds.size === 0 &&
          storyIds.length === 0 &&
          adIgMediaIds.length === 0
        ) {
          adsWithoutOwnerData += 1;
        }

        // Match by creative actor/page, story ID prefix, IG actor or known IG media.
        const belongsToPage =
          Boolean(pageId) &&
          (actorIds.has(pageId) ||
            storyIds.some((sid) => sid === pageId || sid.startsWith(`${pageId}_`)));

        const belongsToIg =
          Boolean(igAccountId) &&
          (igActorIds.has(igAccountId) ||
            actorIds.has(igAccountId) ||
            adIgMediaIds.some((mid) => igMediaIds.has(mid)));

        if (!belongsToPage && !belongsToIg) {
          adsFromOtherPageOrIg += 1;
          continue;
        }

        const pageStoryId = storyIds[0] || '';
        const igMediaId = adIgMediaIds[0] || '';

        const push = (postId, platform) => {
          if (!postId) return;
          const key = `${platform}:${postId}`;
          if (seen.has(key)) return;
          seen.add(key);
          activeAds.push({
            postId,
            platform,
            title: `[Anuncio] ${ad.name || postId}`,
            thumbnail,
            adId: ad.id,
          });
        };

        if (belongsToPage && pageStoryId) push(pageStoryId, 'facebook');
        if (belongsToIg && igMediaId) push(igMediaId, 'instagram');
      }
    }

    console.log(
      `[Ads] pageId=${pageId || '-'} igAccountId=${igAccountId || '-'} adAccounts=${adAccounts.length} ` +
        `adsSeen=${totalAdsSeen} matched=${activeAds.length} igMediaIds=${igMediaIds.size} ` +
        `noOwnerData=${adsWithoutOwnerData} otherOwner=${adsFromOtherPageOrIg} fieldSets=${fieldsUsed.size}`
    );

    if (totalAdsSeen === 0) {
      warnings.push(
        'No se encontraron anuncios activos en las cuentas publicitarias accesibles con este token.'
      );
    } else if (activeAds.length === 0) {
      let detail = ` Se revisaron ${totalAdsSeen} anuncio(s) activo(s).`;
      if (adsWithoutOwnerData > 0) {
        detail += ` ${adsWithoutOwnerData} no devolvieron datos de página/Instagram.`;
      }
      warnings.push(
        `Hay anuncios activos, pero ninguno pertenece a la Fanpage/Instagram conectada en esta cuenta. Verifica que hayas seleccionado la Página/IG correcta.${detail}`
      );
    }

    res.json({ success: true, data: activeAds, warnings, reconnectRequired });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'Error consultando anuncios activos de Meta.',
    });
  }
});

// ─── POST / — Upsert automation for a specific post ───────────────────────────
router.post(
  '/',
  [
    body('platform').isIn(['instagram', 'facebook']).withMessage('platform must be instagram or facebook'),
    body('postId').trim().notEmpty().withMessage('postId is required'),
    body('commentReplies')
      .optional()
      .isArray({ max: 10 })
      .withMessage('Máximo 10 respuestas de comentario permitidas'),
  ],
  validate,
  async (req, res, next) => {
    try {
      const {
        platform,
        postId,
        postCaption,
        postThumbnail,
        postPermalink,
        isActive,
        useAI,
        triggerType,
        keywords,
        commentReplies,
        dmFlow,
      } = req.body;

      const existing = await Automation.findOne({ ownerId: req.user.id, platform, postId }).lean();
      if (!existing && req.user.role !== 'admin') {
        const userDoc = await User.findById(req.user.id).select('plan').lean();
        const plan = userDoc?.plan || 'free';
        const limit = PLAN_LIMITS[plan]?.maxAutomations ?? 2;
        const currentCount = await Automation.countDocuments({ ownerId: req.user.id });
        if (currentCount >= limit) {
          return res.status(403).json({
            success: false,
            error: `Tu plan (${PLAN_LIMITS[plan]?.label || 'Gratis'}) permite máximo ${limit} automatizaciones. Actualiza tu plan para crear más.`,
          });
        }
      }

      const cleanReplies = Array.isArray(commentReplies)
        ? commentReplies.map((r) => String(r).trim()).filter(Boolean).slice(0, 10)
        : [];

      const automation = await Automation.findOneAndUpdate(
        { ownerId: req.user.id, platform, postId },
        {
          $set: {
            ownerId: req.user.id,
            postCaption: postCaption || '',
            postThumbnail: postThumbnail || null,
            postPermalink: postPermalink || null,
            isActive: isActive !== undefined ? Boolean(isActive) : true,
            useAI: useAI !== undefined ? Boolean(useAI) : true,
            triggerType: triggerType || 'all',
            keywords: Array.isArray(keywords) ? keywords.map((k) => k.trim()).filter(Boolean) : [],
            commentReplies: cleanReplies,
            dmFlow: normalizeDmFlow(dmFlow),
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      res.status(201).json({ success: true, data: automation });
    } catch (error) {
      next(error);
    }
  }
);

// ─── POST /bulk-apply — Apply a flow configuration to multiple posts/ads ──────
router.post(
  '/bulk-apply',
  [
    body('posts').isArray({ min: 1 }).withMessage('Selecciona al menos una publicación'),
    body('flow').isObject().withMessage('La configuración del flujo es requerida'),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { posts, flow } = req.body;
      const cleanReplies = Array.isArray(flow.commentReplies)
        ? flow.commentReplies.map((r) => String(r).trim()).filter(Boolean).slice(0, 10)
        : [];

      const results = [];
      for (const p of posts) {
        if (!p?.postId || !p?.platform) continue;
        const doc = await Automation.findOneAndUpdate(
          { ownerId: req.user.id, postId: String(p.postId).trim(), platform: p.platform },
          {
            $set: {
              postCaption: p.postCaption || p.postTitle || '',
              postThumbnail: p.postThumbnail || p.postImageUrl || null,
              postPermalink: p.postPermalink || null,
              isActive: flow.isActive ?? true,
              useAI: flow.useAI ?? true,
              triggerType: flow.triggerType || 'all',
              keywords: Array.isArray(flow.keywords) ? flow.keywords : [],
              commentReplies: cleanReplies,
              dmFlow: normalizeDmFlow(flow.dmFlow),
            },
            $setOnInsert: {
              ownerId: req.user.id,
              postId: String(p.postId).trim(),
              platform: p.platform,
            },
          },
          { upsert: true, new: true }
        );
        results.push(doc);
      }

      res.json({ success: true, count: results.length, data: results });
    } catch (error) {
      next(error);
    }
  }
);

// ─── PUT /default-flow — Choose the account-wide fallback flow ────────────────
// Applied to comments on ads, dark posts and publications without their own
// Automation. Must be declared before PUT /:id so Express does not treat
// "default-flow" as an automation id.
router.put(
  '/default-flow',
  [
    body('platform')
      .isIn(['instagram', 'facebook'])
      .withMessage('platform must be instagram or facebook'),
    body('automationId').optional({ nullable: true }).isString(),
  ],
  validate,
  async (req, res, next) => {
    try {
      const platform = req.body.platform;
      const automationId = String(req.body.automationId || '').trim();
      const field =
        platform === 'instagram'
          ? 'defaultInstagramAutomationId'
          : 'defaultFacebookAutomationId';

      if (automationId) {
        if (!/^[a-f0-9]{24}$/i.test(automationId)) {
          return res.status(422).json({
            success: false,
            error: 'El ID del flujo predeterminado no es válido.',
          });
        }
        const automation = await Automation.findOne({
          _id: automationId,
          ownerId: req.user.id,
          platform,
        }).lean();
        if (!automation) {
          return res.status(404).json({
            success: false,
            error: 'El flujo seleccionado no existe para esta cuenta y plataforma.',
          });
        }
      }

      await BotConfig.getForUser(req.user.id);
      await BotConfig.updateOne(
        { ownerId: req.user.id },
        { $set: { [field]: automationId } }
      );

      res.json({
        success: true,
        data: {
          platform,
          automationId,
          message: automationId
            ? 'Flujo predeterminado guardado.'
            : 'Flujo predeterminado eliminado; se usará automáticamente el único flujo activo si existe.',
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

// ─── PUT /:id — Update existing automation ────────────────────────────────────
router.put(
  '/:id',
  [
    body('commentReplies')
      .optional()
      .isArray({ max: 10 })
      .withMessage('Máximo 10 respuestas de comentario permitidas'),
  ],
  validate,
  async (req, res, next) => {
    try {
      const allowed = [
        'isActive',
        'useAI',
        'triggerType',
        'keywords',
        'commentReplies',
        'dmFlow',
      ];
      const updates = {};
      for (const field of allowed) {
        if (req.body[field] !== undefined) {
          updates[field] =
            field === 'commentReplies'
              ? req.body[field].map((r) => String(r).trim()).filter(Boolean).slice(0, 10)
              : field === 'dmFlow'
                ? normalizeDmFlow(req.body[field])
                : req.body[field];
        }
      }

      const automation = await Automation.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.user.id },
        { $set: updates },
        { new: true, runValidators: true }
      );

      if (!automation) {
        return res.status(404).json({ success: false, error: 'Automation not found' });
      }

      res.json({ success: true, data: automation });
    } catch (error) {
      next(error);
    }
  }
);

// ─── DELETE /:id ──────────────────────────────────────────────────────────────
router.delete('/:id', async (req, res, next) => {
  try {
    const deleted = await Automation.findOneAndDelete({ _id: req.params.id, ownerId: req.user.id });
    if (!deleted) {
      return res.status(404).json({ success: false, error: 'Automation not found' });
    }
    res.json({ success: true, message: 'Automation deleted' });
  } catch (error) {
    next(error);
  }
});

export default router;
