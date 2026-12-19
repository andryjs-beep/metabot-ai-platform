/**
 * src/routes/comments.js
 * CRUD + reply management for Instagram/Facebook comments.
 *
 * GET    /api/comments              → List comments (paginated)
 * GET    /api/comments/:id          → Single comment
 * PUT    /api/comments/:id/reply    → Send manual reply
 * POST   /api/comments/:id/ai-reply → Get AI suggestion (don't send)
 * DELETE /api/comments/:id          → Remove from DB
 */

import { Router } from 'express';
import { body, query, validationResult } from 'express-validator';
import Message from '../models/Message.js';
import { generateAIResponse } from '../services/aiService.js';
import { replyToInstagramComment, replyToFacebookComment, getPostPreview } from '../services/metaApi.js';

const router = Router();

/** Validate express-validator results and short-circuit if errors exist. */
const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }
  next();
};

// ─── GET / ─────────────────────────────────────────────────────────────────────
router.get(
  '/',
  [
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
    query('platform').optional().isIn(['instagram', 'facebook']),
    query('status').optional().isIn(['pending', 'sent', 'failed', 'manual']),
  ],
  validate,
  async (req, res, next) => {
    try {
      const page = req.query.page || 1;
      const limit = req.query.limit || 20;
      const skip = (page - 1) * limit;

      const filter = { ownerId: req.user.id, type: 'comment' };
      if (req.query.platform) filter.platform = req.query.platform;
      if (req.query.status) filter.replyStatus = req.query.status;

      const [comments, total] = await Promise.all([
        Message.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        Message.countDocuments(filter),
      ]);

      res.json({
        success: true,
        data: comments,
        pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      });
    } catch (error) {
      next(error);
    }
  }
);

// ─── GET /:id/post-preview ────────────────────────────────────────────────────
// Returns (and caches) the commented post's image/permalink/caption. Comments
// received before the preview cache existed fetch it on first view.
router.get('/:id/post-preview', async (req, res, next) => {
  try {
    const comment = await Message.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!comment) return res.status(404).json({ success: false, error: 'Comment not found' });

    if (!comment.postThumbnail && comment.postId) {
      const preview = await getPostPreview(comment.platform, comment.postId);
      if (preview.thumbnail) comment.postThumbnail = preview.thumbnail;
      if (preview.permalink) comment.postPermalink = preview.permalink;
      if (preview.caption) comment.postCaption = String(preview.caption).slice(0, 500);
      if (preview.thumbnail || preview.permalink || preview.caption) {
        await comment.save();
      }
    }

    res.json({
      success: true,
      data: {
        thumbnail: comment.postThumbnail || null,
        permalink: comment.postPermalink || null,
        caption: comment.postCaption || '',
      },
    });
  } catch (error) {
    next(error);
  }
});

// ─── GET /:id ─────────────────────────────────────────────────────────────────
router.get('/:id', async (req, res, next) => {
  try {
    const comment = await Message.findOne({ _id: req.params.id, ownerId: req.user.id }).lean();
    if (!comment) return res.status(404).json({ success: false, error: 'Comment not found' });
    res.json({ success: true, data: comment });
  } catch (error) {
    next(error);
  }
});

// ─── PUT /:id/reply — Manual Reply ────────────────────────────────────────────
router.put(
  '/:id/reply',
  [body('message').trim().notEmpty().withMessage('Reply message is required')],
  validate,
  async (req, res, next) => {
    try {
      const comment = await Message.findOne({ _id: req.params.id, ownerId: req.user.id });
      if (!comment) return res.status(404).json({ success: false, error: 'Comment not found' });

      const { message } = req.body;

      // Send via Meta
      if (comment.platform === 'instagram') {
        await replyToInstagramComment(comment.messageId, message);
      } else {
        await replyToFacebookComment(comment.messageId, message);
      }

      // Update DB
      comment.aiReply = message;
      comment.replyStatus = 'manual';
      comment.replySource = 'human';
      comment.sentAt = new Date();
      await comment.save();

      res.json({ success: true, data: comment });
    } catch (error) {
      next(error);
    }
  }
);

// ─── POST /:id/ai-reply — AI Suggestion ───────────────────────────────────────
router.post('/:id/ai-reply', async (req, res, next) => {
  try {
    const comment = await Message.findOne({ _id: req.params.id, ownerId: req.user.id }).lean();
    if (!comment) return res.status(404).json({ success: false, error: 'Comment not found' });

    const { reply, modelUsed } = await generateAIResponse(comment.content, [], null, '', req.user.id);

    res.json({ success: true, data: { suggestion: reply, modelUsed } });
  } catch (error) {
    next(error);
  }
});

// ─── DELETE /:id ───────────────────────────────────────────────────────────────
router.delete('/:id', async (req, res, next) => {
  try {
    const deleted = await Message.findOneAndDelete({ _id: req.params.id, ownerId: req.user.id });
    if (!deleted) return res.status(404).json({ success: false, error: 'Comment not found' });
    res.json({ success: true, message: 'Comment deleted' });
  } catch (error) {
    next(error);
  }
});

export default router;
