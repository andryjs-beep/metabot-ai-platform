/**
 * src/routes/config.js
 * Bot configuration management and dashboard statistics.
 *
 * GET  /api/config        → Get current BotConfig
 * PUT  /api/config        → Update BotConfig fields
 * GET  /api/config/stats  → Dashboard stats
 */

import { Router } from 'express';
import { body, validationResult } from 'express-validator';
import BotConfig from '../models/BotConfig.js';
import Message from '../models/Message.js';
import Conversation from '../models/Conversation.js';
import Product from '../models/Product.js';

const router = Router();

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }
  next();
};

// ─── GET /stats — MUST come before / to avoid confusion ──────────────────────
router.get('/stats', async (req, res, next) => {
  try {
    // Start of today (UTC)
    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);

    const ownerId = req.user.id;
    const [
      totalComments,
      totalConversations,
      totalProducts,
      repliesToday,
      pendingComments,
      openConversations,
    ] = await Promise.all([
      Message.countDocuments({ ownerId, type: 'comment' }),
      Conversation.countDocuments({ ownerId }),
      Product.countDocuments({ ownerId, isActive: true }),
      Message.countDocuments({
        ownerId,
        replyStatus: { $in: ['sent', 'manual'] },
        sentAt: { $gte: startOfToday },
      }),
      Message.countDocuments({ ownerId, replyStatus: 'pending' }),
      Conversation.countDocuments({ ownerId, isOpen: true }),
    ]);

    res.json({
      success: true,
      data: {
        totalComments,
        totalConversations,
        totalProducts,
        repliesToday,
        pendingComments,
        openConversations,
        generatedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
});

// ─── GET / ─────────────────────────────────────────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const config = await BotConfig.getForUser(req.user.id);

    // Strip sensitive token fields before returning
    const safeConfig = config.toObject();
    delete safeConfig.metaPageAccessToken;
    delete safeConfig.metaAppSecret;
    delete safeConfig.metaVerifyToken;

    res.json({ success: true, data: safeConfig });
  } catch (error) {
    next(error);
  }
});

// ─── PUT / ────────────────────────────────────────────────────────────────────
router.put(
  '/',
  [
    body('systemPrompt').optional().isString(),
    body('aiModel').optional().isIn(['gemini', 'openai']).withMessage('aiModel must be gemini or openai'),
    body('autoReplyComments').optional().isBoolean(),
    body('autoReplyDMs').optional().isBoolean(),
    body('language').optional().isString().isLength({ min: 2, max: 10 }),
    body('businessName').optional().isString(),
    body('businessInfo').optional().isString(),
  ],
  validate,
  async (req, res, next) => {
    try {
      const allowedFields = [
        'systemPrompt', 'aiModel', 'autoReplyComments',
        'autoReplyDMs', 'language', 'businessName', 'businessInfo',
      ];

      const updates = {};
      for (const field of allowedFields) {
        if (req.body[field] !== undefined) updates[field] = req.body[field];
      }

      const config = await BotConfig.findOneAndUpdate(
        { ownerId: req.user.id },
        { $set: updates, $setOnInsert: { ownerId: req.user.id } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      const safeConfig = config.toObject();
      delete safeConfig.metaPageAccessToken;
      delete safeConfig.metaAppSecret;
      delete safeConfig.metaVerifyToken;

      res.json({ success: true, data: safeConfig });
    } catch (error) {
      next(error);
    }
  }
);

export default router;
