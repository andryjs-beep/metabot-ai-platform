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

const router = Router();

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }
  next();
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
      warnings.push(`Instagram: ${err.message}`);
    }
  }

  if (platform === 'all' || platform === 'facebook') {
    try {
      const fbPosts = await getFacebookPosts(20);
      results.push(...fbPosts);
    } catch (err) {
      warnings.push(`Facebook: ${err.message}`);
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

    const automations = await Automation.find(filter).sort({ updatedAt: -1 }).lean();
    res.json({ success: true, data: automations });
  } catch (error) {
    next(error);
  }
});

// ─── GET /ads — Fetch active Meta Ads & their post/media IDs ─────────────────
router.get('/ads', async (req, res) => {
  try {
    const config = await BotConfig.getSingleton();
    const token = config?.metaUserAccessToken;

    if (!token) {
      return res.status(400).json({
        success: false,
        error: 'Reconecta tu cuenta de Meta en Settings una vez para guardar el token de usuario con permiso ads_read.',
      });
    }

    const pageId = String(config?.metaPageId || '');
    const igAccountId = String(config?.metaInstagramAccountId || '');

    if (!pageId && !igAccountId) {
      return res.status(400).json({
        success: false,
        error:
          'Conecta primero tu Fanpage e Instagram en Settings para importar solo los anuncios de este negocio.',
      });
    }

    // IG media IDs that belong to the connected Instagram account. Used to
    // include Instagram ads while excluding ads from other businesses.
    const igMediaIds = new Set();
    if (igAccountId) {
      try {
        const mediaRes = await fetch(
          `https://graph.facebook.com/v21.0/${igAccountId}/media?fields=id&limit=100&access_token=${encodeURIComponent(
            token
          )}`
        );
        const mediaData = await mediaRes.json();
        if (mediaRes.ok && Array.isArray(mediaData?.data)) {
          for (const media of mediaData.data) igMediaIds.add(String(media.id));
        }
      } catch {
        // Non-critical: Facebook-page ads will still be filtered by pageId
      }
    }

    const accountsRes = await fetch(
      `https://graph.facebook.com/v21.0/me/adaccounts?fields=id,name,account_status&access_token=${encodeURIComponent(token)}`
    );
    const accountsData = await accountsRes.json();

    if (!accountsRes.ok || accountsData?.error) {
      const msg = accountsData?.error?.message || 'No se pudieron leer las cuentas publicitarias.';
      return res.status(400).json({
        success: false,
        error: `${msg} (Asegúrate de reconectar Meta en Settings para otorgar el permiso ads_read).`,
      });
    }

    const adAccounts = Array.isArray(accountsData?.data) ? accountsData.data : [];
    const activeAds = [];
    const seen = new Set();

    for (const acc of adAccounts.slice(0, 5)) {
      const adsUrl = `https://graph.facebook.com/v21.0/${acc.id}/ads?effective_status=${encodeURIComponent(
        '["ACTIVE"]'
      )}&fields=id,name,creative{effective_object_story_id,effective_instagram_media_id,thumbnail_url}&limit=25&access_token=${encodeURIComponent(
        token
      )}`;
      const adsRes = await fetch(adsUrl);
      const adsData = await adsRes.json();
      if (!adsRes.ok || !Array.isArray(adsData?.data)) continue;

      for (const ad of adsData.data) {
        const igMediaId = String(ad.creative?.effective_instagram_media_id || '');
        const storyId = String(ad.creative?.effective_object_story_id || '');
        const thumbnail = ad.creative?.thumbnail_url || null;

        const belongsToPage = Boolean(pageId) && storyId.startsWith(`${pageId}_`);
        const belongsToIg = Boolean(igAccountId) && igMediaIds.has(igMediaId);

        // Skip ads that belong to a different business/page.
        if (!belongsToPage && !belongsToIg) continue;

        const push = (postId, platform) => {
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

        if (belongsToPage) push(storyId, 'facebook');
        if (belongsToIg) push(igMediaId, 'instagram');
      }
    }

    res.json({ success: true, data: activeAds });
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
            dmFlow: dmFlow || {},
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
              postTitle: p.postTitle || `Post ${p.postId}`,
              postImageUrl: p.postImageUrl || null,
              isActive: flow.isActive ?? true,
              useAI: flow.useAI ?? true,
              triggerType: flow.triggerType || 'all',
              keywords: Array.isArray(flow.keywords) ? flow.keywords : [],
              commentReplies: cleanReplies,
              dmFlow: flow.dmFlow || {},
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
