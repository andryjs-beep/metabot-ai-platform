/**
 * src/routes/messages.js
 * Conversation (DM thread) management.
 *
 * GET    /api/messages/conversations             → List all conversations
 * GET    /api/messages/conversations/:id         → Full conversation + history
 * POST   /api/messages/conversations/:id/reply   → Send manual reply
 * POST   /api/messages/conversations/:id/ai-suggest → AI suggestion
 * POST   /api/messages/conversations/:id/catalog → Send catalog to user
 * DELETE /api/messages/conversations/:id         → Close / delete conversation
 */

import { Router } from 'express';
import { body, validationResult } from 'express-validator';
import multer from 'multer';
import Conversation from '../models/Conversation.js';
import BotConfig from '../models/BotConfig.js';
import Product from '../models/Product.js';
import { generateAIResponse } from '../services/aiService.js';
import { sendInstagramDM, sendFacebookDM } from '../services/metaApi.js';
import { sendWhatsAppMessage, sendWhatsAppMedia } from '../services/whatsappService.js';
import { uploadMediaBuffer } from '../services/cloudinaryService.js';
import { isWithin24hWindow, getWindowStatus } from '../services/remarketingService.js';

const router = Router();
const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 16 * 1024 * 1024 },
});

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }
  next();
};

/**
 * Send a text reply to a user based on the conversation's platform.
 */
const sendReply = async (conversation, text) => {
  if (!isWithin24hWindow(conversation)) {
    if (conversation.isOpen) {
      conversation.isOpen = false;
      await conversation.save();
    }
    const err = new Error('La ventana de 24 horas de Meta ha expirado. No se puede enviar el mensaje hasta que el usuario vuelva a interactuar.');
    err.status = 400;
    throw err;
  }
  if (conversation.platform === 'whatsapp') {
    return sendWhatsAppMessage(conversation.userId, text);
  }
  if (conversation.platform === 'instagram') {
    return sendInstagramDM(conversation.userId, text);
  }
  return sendFacebookDM(conversation.userId, text);
};

// ─── GET /conversations ────────────────────────────────────────────────────────
router.get('/conversations', async (req, res, next) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    const filter = { ownerId: req.user.id };
    if (req.query.platform) filter.platform = req.query.platform;
    if (req.query.isOpen !== undefined) filter.isOpen = req.query.isOpen === 'true';
    if (req.query.crmStatus) filter.crmStatus = req.query.crmStatus;

    const [conversations, total] = await Promise.all([
      Conversation.find(filter, '-messages') // exclude full history for list view
        .sort({ lastActivity: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Conversation.countDocuments(filter),
    ]);

    const enriched = conversations.map((c) => ({
      ...c,
      windowStatus: getWindowStatus(c),
    }));

    res.json({
      success: true,
      data: enriched,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (error) {
    next(error);
  }
});

// ─── GET /conversations/:id ───────────────────────────────────────────────────
router.get('/conversations/:id', async (req, res, next) => {
  try {
    const conversation = await Conversation.findOne({
      _id: req.params.id,
      ownerId: req.user.id,
    }).lean();
    if (!conversation) {
      return res.status(404).json({ success: false, error: 'Conversation not found' });
    }
    res.json({
      success: true,
      data: { ...conversation, windowStatus: getWindowStatus(conversation) },
    });
  } catch (error) {
    next(error);
  }
});

// ─── POST /conversations/resolve — Find or create a chat for a meta user ─────
// Used by the Comments page to jump into the DM thread of the person who
// commented, even if they never wrote a DM before.
router.post(
  '/conversations/resolve',
  [
    body('platform')
      .isIn(['instagram', 'facebook'])
      .withMessage('platform debe ser instagram o facebook'),
    body('userId').trim().notEmpty().withMessage('userId es requerido'),
    body('userName').optional().isString(),
  ],
  validate,
  async (req, res, next) => {
    try {
      const platform = req.body.platform;
      const userId = String(req.body.userId).trim();
      const userName = String(req.body.userName || '').trim();

      const conversation = await Conversation.findOneAndUpdate(
        { ownerId: req.user.id, platform, userId },
        {
          $setOnInsert: {
            ownerId: req.user.id,
            platform,
            userId,
            userName: userName || 'Usuario',
          },
          $set: { isOpen: true },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      res.json({ success: true, data: conversation });
    } catch (error) {
      next(error);
    }
  }
);

// ─── POST /conversations/:id/reply — Manual Reply ─────────────────────────────
router.post(
  '/conversations/:id/reply',
  [body('message').trim().notEmpty().withMessage('Message is required')],
  validate,
  async (req, res, next) => {
    try {
      const conversation = await Conversation.findOne({
        _id: req.params.id,
        ownerId: req.user.id,
      });
      if (!conversation) {
        return res.status(404).json({ success: false, error: 'Conversation not found' });
      }

      const { message } = req.body;

      // Send to Meta
      await sendReply(conversation, message);

      // Persist in history
      conversation.messages.push({
        role: 'assistant',
        content: message,
        timestamp: new Date(),
      });
      conversation.lastActivity = new Date();
      await conversation.save();

      res.json({ success: true, data: conversation });
    } catch (error) {
      next(error);
    }
  }
);

// ─── POST /conversations/:id/ai-suggest — AI Suggestion ──────────────────────
router.post('/conversations/:id/ai-suggest', async (req, res, next) => {
  try {
    const conversation = await Conversation.findOne({
      _id: req.params.id,
      ownerId: req.user.id,
    }).lean();
    if (!conversation) {
      return res.status(404).json({ success: false, error: 'Conversation not found' });
    }

    // Last user message
    const lastUserMsg = [...conversation.messages]
      .reverse()
      .find((m) => m.role === 'user');

    if (!lastUserMsg) {
      return res.status(400).json({ success: false, error: 'No user message found in conversation' });
    }

    // Build history excluding the last message
    const history = conversation.messages
      .slice(0, -1)
      .map((m) => ({ role: m.role, content: m.content }));

    const { reply, modelUsed } = await generateAIResponse(
      lastUserMsg.content,
      history,
      null,
      '',
      req.user.id
    );

    res.json({ success: true, data: { suggestion: reply, modelUsed } });
  } catch (error) {
    next(error);
  }
});

// ─── POST /conversations/:id/catalog — Send Catalog ──────────────────────────
router.post('/conversations/:id/catalog', async (req, res, next) => {
  try {
    const conversation = await Conversation.findOne({
      _id: req.params.id,
      ownerId: req.user.id,
    });
    if (!conversation) {
      return res.status(404).json({ success: false, error: 'Conversation not found' });
    }

    const products = await Product.find({ ownerId: req.user.id, isActive: true }).lean();
    if (!products.length) {
      return res.status(400).json({ success: false, error: 'No active products in catalog' });
    }

    const lines = products.map((p, i) => {
      let line = `${i + 1}. *${p.name}*`;
      if (p.description) line += ` — ${p.description}`;
      if (p.price) line += ` | Precio: ${p.price} ${p.currency}`;
      if (p.link) line += ` | Más info: ${p.link}`;
      return line;
    });

    const catalogText = `📦 *Nuestro Catálogo:*\n\n${lines.join('\n')}\n\n¿Te gustaría más información sobre algún producto?`;

    await sendReply(conversation, catalogText);

    conversation.messages.push({
      role: 'assistant',
      content: catalogText,
      timestamp: new Date(),
    });
    conversation.lastActivity = new Date();
    await conversation.save();

    res.json({ success: true, message: 'Catalog sent', data: conversation });
  } catch (error) {
    next(error);
  }
});

// ─── PUT /conversations/:id/crm — Update CRM status & AI pause ────────────────
router.put(
  '/conversations/:id/crm',
  [
    body('crmStatus').optional().isIn(['new', 'interested', 'paid', 'closed']),
    body('aiPaused').optional().isBoolean(),
  ],
  validate,
  async (req, res, next) => {
    try {
      const updates = {};
      if (req.body.crmStatus !== undefined) updates.crmStatus = req.body.crmStatus;
      if (req.body.aiPaused !== undefined) updates.aiPaused = Boolean(req.body.aiPaused);

      const conversation = await Conversation.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.user.id },
        { $set: updates },
        { new: true }
      ).lean();

      if (!conversation) {
        return res.status(404).json({ success: false, error: 'Conversation not found' });
      }

      res.json({ success: true, data: conversation });
    } catch (error) {
      next(error);
    }
  }
);

// ─── DELETE /conversations/:id — Close/Delete ─────────────────────────────────
router.delete('/conversations/:id', async (req, res, next) => {
  try {
    const conversation = await Conversation.findOne({
      _id: req.params.id,
      ownerId: req.user.id,
    });
    if (!conversation) {
      return res.status(404).json({ success: false, error: 'Conversation not found' });
    }

    // Soft-close by default; pass ?hard=true to fully delete
    if (req.query.hard === 'true') {
      await conversation.deleteOne();
      return res.json({ success: true, message: 'Conversation deleted' });
    }

    conversation.isOpen = false;
    await conversation.save();
    res.json({ success: true, message: 'Conversation closed', data: conversation });
  } catch (error) {
    next(error);
  }
});

// ─── POST /conversations/:id/notes — Save an internal team note ───────────────
router.post(
  '/conversations/:id/notes',
  [body('text').trim().notEmpty().withMessage('La nota no puede estar vacía')],
  validate,
  async (req, res, next) => {
    try {
      const conversation = await Conversation.findOne({
        _id: req.params.id,
        ownerId: req.user.id,
      });
      if (!conversation) {
        return res.status(404).json({ success: false, error: 'Conversation not found' });
      }

      conversation.messages.push({
        role: 'note',
        content: req.body.text,
        timestamp: new Date(),
      });
      await conversation.save();

      res.json({
        success: true,
        data: { ...conversation.toObject(), windowStatus: getWindowStatus(conversation) },
      });
    } catch (error) {
      next(error);
    }
  }
);

// ─── Quick Replies ('/') CRUD ─────────────────────────────────────────────────
router.get('/quick-replies', async (req, res, next) => {
  try {
    const config = await BotConfig.getForUser(req.user.id);
    res.json({ success: true, data: config.quickReplies || [] });
  } catch (error) {
    next(error);
  }
});

router.post(
  '/quick-replies',
  [
    body('title').trim().notEmpty().withMessage('El título es requerido'),
    body('text').trim().notEmpty().withMessage('El texto es requerido'),
  ],
  validate,
  async (req, res, next) => {
    try {
      const config = await BotConfig.getForUser(req.user.id);
      config.quickReplies.push({
        title: req.body.title,
        text: req.body.text,
      });
      await config.save();
      res.status(201).json({ success: true, data: config.quickReplies });
    } catch (error) {
      next(error);
    }
  }
);

router.delete('/quick-replies/:replyId', async (req, res, next) => {
  try {
    const config = await BotConfig.getForUser(req.user.id);
    config.quickReplies = (config.quickReplies || []).filter(
      (r) => String(r._id) !== String(req.params.replyId)
    );
    await config.save();
    res.json({ success: true, data: config.quickReplies });
  } catch (error) {
    next(error);
  }
});

// ─── Custom Labels (user-defined, none pre-created) ───────────────────────────
router.get('/labels', async (req, res, next) => {
  try {
    const config = await BotConfig.getForUser(req.user.id);
    res.json({ success: true, data: config.customLabels || [] });
  } catch (error) {
    next(error);
  }
});

router.post(
  '/labels',
  [
    body('name').trim().notEmpty().withMessage('El nombre de la etiqueta es requerido'),
    body('color').optional().isString(),
  ],
  validate,
  async (req, res, next) => {
    try {
      const config = await BotConfig.getForUser(req.user.id);
      const name = req.body.name.trim();
      const exists = (config.customLabels || []).some(
        (l) => l.name.toLowerCase() === name.toLowerCase()
      );
      if (exists) {
        return res.status(409).json({ success: false, error: 'Esa etiqueta ya existe.' });
      }
      config.customLabels.push({
        name,
        color: req.body.color || '#7c3aed',
      });
      await config.save();
      res.status(201).json({ success: true, data: config.customLabels });
    } catch (error) {
      next(error);
    }
  }
);

router.delete('/labels/:labelId', async (req, res, next) => {
  try {
    const config = await BotConfig.getForUser(req.user.id);
    config.customLabels = (config.customLabels || []).filter(
      (l) => String(l._id) !== String(req.params.labelId)
    );
    await config.save();
    res.json({ success: true, data: config.customLabels });
  } catch (error) {
    next(error);
  }
});

router.put(
  '/conversations/:id/labels',
  [body('labels').isArray().withMessage('labels debe ser un arreglo')],
  validate,
  async (req, res, next) => {
    try {
      const labels = req.body.labels.map((l) => String(l).trim()).filter(Boolean);
      const conversation = await Conversation.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.user.id },
        { $set: { labels } },
        { new: true }
      ).lean();
      if (!conversation) {
        return res.status(404).json({ success: false, error: 'Conversation not found' });
      }
      res.json({
        success: true,
        data: { ...conversation, windowStatus: getWindowStatus(conversation) },
      });
    } catch (error) {
      next(error);
    }
  }
);

// ─── POST /upload — Upload image, video, or audio/voice note to Cloudinary ───
router.post('/upload', mediaUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file?.buffer) {
      return res.status(400).json({ success: false, error: 'Archivo requerido' });
    }
    const uploaded = await uploadMediaBuffer(req.file.buffer, 'metabot-media');
    const mime = req.file.mimetype || '';
    const mediaType = mime.startsWith('video/')
      ? 'video'
      : mime.startsWith('audio/')
        ? 'audio'
        : 'image';

    res.json({
      success: true,
      data: {
        url: uploaded.url,
        mediaType,
      },
    });
  } catch (error) {
    next(error);
  }
});

// ─── POST /conversations/:id/media — Send media attachment to user ───────────
router.post(
  '/conversations/:id/media',
  [
    body('mediaUrl').trim().notEmpty().withMessage('mediaUrl es requerido'),
    body('mediaType').optional().isIn(['image', 'video', 'audio']),
    body('caption').optional().isString(),
  ],
  validate,
  async (req, res, next) => {
    try {
      const conversation = await Conversation.findOne({
        _id: req.params.id,
        ownerId: req.user.id,
      });
      if (!conversation) {
        return res.status(404).json({ success: false, error: 'Conversation not found' });
      }
      if (!isWithin24hWindow(conversation)) {
        return res.status(400).json({
          success: false,
          error: 'La ventana de 24 horas ha expirado.',
        });
      }

      const { mediaUrl, mediaType = 'image', caption = '' } = req.body;

      if (conversation.platform === 'whatsapp') {
        await sendWhatsAppMedia(conversation.userId, mediaUrl, mediaType, caption);
      } else {
        const label =
          mediaType === 'audio' ? '🎤 Nota de voz' : mediaType === 'video' ? '🎥 Video' : '🖼️ Imagen';
        const text = caption ? `${caption}\n${label}: ${mediaUrl}` : `${label}: ${mediaUrl}`;
        await sendReply(conversation, text);
      }

      const labelText =
        caption ||
        (mediaType === 'audio' ? '🎤 Nota de voz' : mediaType === 'video' ? '🎥 Video' : '🖼️ Imagen');

      conversation.messages.push({
        role: 'assistant',
        content: labelText,
        mediaUrl,
        timestamp: new Date(),
      });
      conversation.lastActivity = new Date();
      await conversation.save();

      res.json({
        success: true,
        data: { ...conversation.toObject(), windowStatus: getWindowStatus(conversation) },
      });
    } catch (error) {
      next(error);
    }
  }
);

export default router;
