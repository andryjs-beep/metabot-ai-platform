/**
 * src/routes/auth.js
 * Meta integration status and credential management.
 *
 * GET  /api/auth/meta-config → Returns which tokens are configured (not values)
 * POST /api/auth/meta-config → Save/update Meta credentials in BotConfig
 */

import { Router } from 'express';
import { body, validationResult } from 'express-validator';
import BotConfig from '../models/BotConfig.js';

const router = Router();

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }
  next();
};

// ─── GET /meta-config ─────────────────────────────────────────────────────────
/**
 * Returns which credentials are configured — never the actual token values.
 * This is safe to expose to a logged-in admin dashboard.
 */
router.get('/meta-config', async (req, res, next) => {
  try {
    const config = await BotConfig.getSingleton();

    // Check env vars first, then fall back to DB-stored values
    const pageAccessToken =
      process.env.META_PAGE_ACCESS_TOKEN || config.metaPageAccessToken;
    const instagramAccountId =
      process.env.META_INSTAGRAM_ACCOUNT_ID || config.metaInstagramAccountId;
    const appId = process.env.META_APP_ID || config.metaAppId;
    const verifyToken = process.env.META_VERIFY_TOKEN || config.metaVerifyToken;

    res.json({
      success: true,
      data: {
        pageAccessToken: {
          configured: Boolean(pageAccessToken),
          source: process.env.META_PAGE_ACCESS_TOKEN ? 'env' : 'db',
        },
        instagramAccountId: {
          configured: Boolean(instagramAccountId),
          value: instagramAccountId || null, // safe to expose the ID (not a secret)
          source: process.env.META_INSTAGRAM_ACCOUNT_ID ? 'env' : 'db',
        },
        appId: {
          configured: Boolean(appId),
          value: appId || null,
          source: process.env.META_APP_ID ? 'env' : 'db',
        },
        verifyToken: {
          configured: Boolean(verifyToken),
          source: process.env.META_VERIFY_TOKEN ? 'env' : 'db',
        },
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
/**
 * Store Meta credentials in BotConfig (useful when env vars are not available).
 * In production you'd want authentication middleware protecting this route.
 */
router.post(
  '/meta-config',
  [
    body('pageAccessToken').optional().isString(),
    body('instagramAccountId').optional().isString(),
    body('appId').optional().isString(),
    body('verifyToken').optional().isString(),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { pageAccessToken, instagramAccountId, appId, verifyToken } = req.body;

      const updates = {};
      if (pageAccessToken !== undefined) updates.metaPageAccessToken = pageAccessToken;
      if (instagramAccountId !== undefined) updates.metaInstagramAccountId = instagramAccountId;
      if (appId !== undefined) updates.metaAppId = appId;
      if (verifyToken !== undefined) updates.metaVerifyToken = verifyToken;

      const config = await BotConfig.findOneAndUpdate(
        {},
        { $set: updates },
        { upsert: true, new: true }
      );

      res.json({
        success: true,
        message: 'Meta configuration saved',
        data: {
          pageAccessTokenSet: Boolean(config.metaPageAccessToken),
          instagramAccountIdSet: Boolean(config.metaInstagramAccountId),
          appIdSet: Boolean(config.metaAppId),
          verifyTokenSet: Boolean(config.metaVerifyToken),
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

export default router;
