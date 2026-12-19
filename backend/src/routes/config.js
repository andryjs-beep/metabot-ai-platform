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
import { generateAIResponse } from '../services/aiService.js';
import { extractLeadFieldsFromMessage, buildLeadPromptInstructions } from '../services/leadOrderService.js';
import Message from '../models/Message.js';
import Conversation from '../models/Conversation.js';
import Product from '../models/Product.js';
import Automation from '../models/Automation.js';

const router = Router();

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }
  next();
};

// ─── GET /activity — Real recent comments & DMs for Dashboard ─────────────────
router.get('/activity', async (req, res, next) => {
  try {
    const ownerId = req.user.id;
    const [recentComments, recentConvs] = await Promise.all([
      Message.find({ ownerId, type: 'comment' })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
      Conversation.find({ ownerId })
        .sort({ lastActivity: -1 })
        .limit(8)
        .lean(),
    ]);

    const items = [];
    for (const c of recentComments) {
      items.push({
        id: `c_${c._id}`,
        type: 'comment',
        platform: c.platform,
        user: c.userName || (c.platform === 'instagram' ? 'Instagram User' : 'Facebook User'),
        text: c.content || '',
        createdAt: c.createdAt,
      });
    }
    for (const conv of recentConvs) {
      const lastMsg = conv.messages?.[conv.messages.length - 1];
      items.push({
        id: `d_${conv._id}`,
        type: 'dm',
        platform: conv.platform,
        user: conv.userName || (conv.platform === 'instagram' ? 'Instagram User' : 'Facebook User'),
        text: lastMsg?.content || '(Sin mensajes)',
        createdAt: conv.lastActivity || conv.updatedAt,
      });
    }

    items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    res.json({ success: true, data: items.slice(0, 10) });
  } catch (error) {
    next(error);
  }
});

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
      automations,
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
      Automation.find({ ownerId }).select('stats').lean(),
    ]);

    const automationTriggers = automations.reduce((s, a) => s + (a.stats?.triggeredCount || 0), 0);
    const automationDmsSent = automations.reduce((s, a) => s + (a.stats?.dmSentCount || 0), 0);
    const buttonClicks = automations.reduce((s, a) => s + (a.stats?.buttonClickCount || 0), 0);

    res.json({
      success: true,
      data: {
        totalComments,
        totalConversations,
        totalProducts,
        repliesToday,
        pendingComments,
        openConversations,
        conversion: {
          automationTriggers,
          automationDmsSent,
          buttonClicks,
        },
        generatedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
});

// Strip sensitive token/API key fields before returning to client
const sanitizeConfigForClient = (configDoc) => {
  const safe = configDoc.toObject();
  const hasCustomGeminiKey = Boolean(safe.geminiApiKey);
  const hasCustomOpenaiKey = Boolean(safe.openaiApiKey);
  delete safe.metaPageAccessToken;
  delete safe.metaAppSecret;
  delete safe.metaVerifyToken;
  delete safe.geminiApiKey;
  delete safe.openaiApiKey;
  return {
    ...safe,
    geminiModel: safe.geminiModel || 'gemini-3.5-flash-lite',
    openaiModel: safe.openaiModel || 'gpt-4o-mini',
    hasCustomGeminiKey,
    hasCustomOpenaiKey,
    geminiApiKeyConfigured: Boolean(hasCustomGeminiKey || process.env.GEMINI_API_KEY),
    openaiApiKeyConfigured: Boolean(hasCustomOpenaiKey || process.env.OPENAI_API_KEY),
  };
};

// ─── GET / ─────────────────────────────────────────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const config = await BotConfig.getForUser(req.user.id);
    res.json({ success: true, data: sanitizeConfigForClient(config) });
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
    body('geminiModel').optional().isString(),
    body('openaiModel').optional().isString(),
    body('geminiApiKey').optional().isString(),
    body('openaiApiKey').optional().isString(),
    body('autoReplyComments').optional().isBoolean(),
    body('autoReplyDMs').optional().isBoolean(),
    body('replyDelayValue').optional().isFloat({ min: 0, max: 600 }),
    body('replyDelayUnit').optional().isIn(['seconds', 'minutes']),
    body('language').optional().isString().isLength({ min: 2, max: 10 }),
    body('aiAgentName').optional().isString().isLength({ max: 40 }),
    body('aiTone').optional().isIn(['cercano', 'profesional', 'alegre']),
    body('aiTreatment').optional().isIn(['tu', 'usted']),
    body('aiResponseLength').optional().isIn(['muy_corto', 'corto', 'detallado']),
    body('aiUseEmojis').optional().isIn(['no', 'pocos', 'si']),
    body('aiDataCollectionStyle').optional().isIn(['gradual', 'all_at_once']),
    body('whatsappPhoneNumberId').optional().isString(),
    body('whatsappBusinessAccountId').optional().isString(),
    body('whatsappAccessToken').optional().isString(),
    body('whatsappDisplayPhone').optional().isString(),
    body('whatsappAutoReply').optional().isBoolean(),
    body('adMappings').optional().isArray(),
    body('faqRules').optional().isArray(),
    body('businessName').optional().isString(),
    body('businessInfo').optional().isString(),
    body('exchangeRateBs').optional().isFloat({ min: 0 }),
    body('remarketingEnabled').optional().isBoolean(),
    body('remarketingDelayHours').optional().isFloat({ min: 0.5, max: 23 }),
    body('remarketingMessage').optional().isString(),
  ],
  validate,
  async (req, res, next) => {
    try {
      const allowedFields = [
        'systemPrompt', 'aiModel', 'geminiModel', 'openaiModel',
        'autoReplyComments', 'autoReplyDMs', 'replyDelayValue', 'replyDelayUnit',
        'language', 'aiAgentName', 'aiTone', 'aiTreatment', 'aiResponseLength',
        'aiUseEmojis', 'aiDataCollectionStyle', 'businessName', 'businessInfo',
        'exchangeRateBs', 'remarketingEnabled', 'remarketingDelayHours', 'remarketingMessage',
        'whatsappPhoneNumberId', 'whatsappBusinessAccountId', 'whatsappDisplayPhone', 'whatsappAutoReply',
        'adMappings', 'faqRules',
      ];
      if (typeof req.body.whatsappAccessToken === 'string' && req.body.whatsappAccessToken.trim()) {
        updates.whatsappAccessToken = req.body.whatsappAccessToken.trim();
      }

      const updates = {};
      for (const field of allowedFields) {
        if (req.body[field] !== undefined) updates[field] = req.body[field];
      }
      if (typeof req.body.geminiApiKey === 'string' && req.body.geminiApiKey.trim()) {
        updates.geminiApiKey = req.body.geminiApiKey.trim();
      }
      if (typeof req.body.openaiApiKey === 'string' && req.body.openaiApiKey.trim()) {
        updates.openaiApiKey = req.body.openaiApiKey.trim();
      }

      const config = await BotConfig.findOneAndUpdate(
        { ownerId: req.user.id },
        { $set: updates, $setOnInsert: { ownerId: req.user.id } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      res.json({ success: true, data: sanitizeConfigForClient(config) });
    } catch (error) {
      next(error);
    }
  }
);

router.post('/reset-usage', async (req, res, next) => {
  try {
    const config = await BotConfig.findOneAndUpdate(
      { ownerId: req.user.id },
      {
        $set: {
          'aiUsage.geminiInputTokens': 0,
          'aiUsage.geminiOutputTokens': 0,
          'aiUsage.geminiEstimatedCostUsd': 0,
          'aiUsage.openaiInputTokens': 0,
          'aiUsage.openaiOutputTokens': 0,
          'aiUsage.openaiEstimatedCostUsd': 0,
          'aiUsage.aiQuotaExhausted': false,
          'aiUsage.aiLastErrorProvider': '',
          'aiUsage.aiLastErrorMessage': '',
          'aiUsage.aiLastErrorAt': null,
          'aiUsage.aiQuotaExhaustedAt': null,
        },
      },
      { new: true }
    );
    res.json({ success: true, data: config ? sanitizeConfigForClient(config) : null });
  } catch (error) {
    next(error);
  }
});

// ─── POST /api/config/ai-simulator — Private sandbox to test AI + lead extraction ───
router.post(
  '/ai-simulator',
  [
    body('message').trim().notEmpty().withMessage('El mensaje es requerido'),
    body('history').optional().isArray(),
    body('leadForm').optional().isObject(),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { message, history = [], leadForm = {} } = req.body;
      const updatedLead = await extractLeadFieldsFromMessage(message, leadForm, req.user.id);
      const leadInstructions = buildLeadPromptInstructions(updatedLead);

      const { reply, modelUsed } = await generateAIResponse(
        message,
        history.slice(-10),
        null,
        leadInstructions,
        req.user.id
      );

      res.json({
        success: true,
        data: {
          reply,
          modelUsed,
          leadForm: updatedLead,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

// ─── POST /api/config/seed-faq-templates — Load starter FAQ & Objection templates ───
const STARTER_FAQ_TEMPLATES = [
  { category: 'business', title: 'Costo del envío', keywords: ['cuánto vale el envío', 'costo del envío', 'envío gratis', 'domicilio gratis'], answer: 'En Maracaibo y San Francisco tenemos delivery rápido. Para envíos nacionales trabajamos con MRW, TEALCA y ZOOM.' },
  { category: 'business', title: 'Garantía / Defectos', keywords: ['garantía', 'defecto', 'si sale malo', 'llega dañado', 'si falla'], answer: 'Todos nuestros productos tienen garantía contra defectos de fábrica. Si llega con algún detalle, te lo resolvemos directamente por este chat.' },
  { category: 'business', title: 'Si no estoy en casa', keywords: ['si no estoy', 'otra persona', 'lo puede recibir', 'portería'], answer: '¡Claro! Puede recibirlo cualquier persona de confianza en tu dirección o portería.' },
  { category: 'business', title: 'Llamada antes de llegar', keywords: ['me llaman antes', 'avisan antes', 'llaman al llegar'], answer: 'Sí, el repartidor se comunica contigo antes de llegar a la dirección.' },
  { category: 'business', title: 'Formas de pago', keywords: ['formas de pago', 'medios de pago', 'cómo se paga', 'pago móvil', 'transferencia', 'efectivo'], answer: 'Aceptamos Pago Móvil, transferencia bancaria, efectivo en divisas ($) y Zelle.' },
  { category: 'business', title: 'Contraentrega vs Anticipado', keywords: ['contraentrega', 'pago al recibir', 'pagar por adelantado'], answer: 'En Maracaibo y San Francisco puedes pagar al recibir (contraentrega). Para envíos nacionales el pago es previo al despacho.' },
  { category: 'business', title: 'Número de guía / Rastreo', keywords: ['mandan la guía', 'número de guía', 'rastreo', 'seguimiento'], answer: 'Apenas se despacha tu pedido por la transportadora, te enviamos el número de guía por aquí para que lo rastrees.' },
  { category: 'business', title: 'Cuándo despachan', keywords: ['despachan hoy', 'lo envían hoy', 'cuándo sale'], answer: 'Despachamos el mismo día o al siguiente día hábil apenas confirmes tu pedido.' },
  { category: 'business', title: 'Tiempo de entrega', keywords: ['cuánto tarda', 'cuánto se demora', 'cuándo llega'], answer: 'En Maracaibo/San Francisco llega el mismo día o al día siguiente. A nivel nacional tarda de 2 a 4 días hábiles.' },
  { category: 'business', title: 'Cobertura nacional / Agencia', keywords: ['hacen envíos', 'todo el país', 'oficina', 'recoger en oficina'], answer: 'Sí, enviamos a toda Venezuela por MRW, TEALCA o ZOOM, tanto a domicilio como a oficina.' },
  { category: 'business', title: 'Ventas al por mayor', keywords: ['al por mayor', 'mayorista', 'para revender', 'docena'], answer: 'Sí manejamos precios especiales al mayor. Indícanos cuántas unidades necesitas y te cotizamos.' },
  { category: 'objection', title: '¿Para qué piden mis datos?', keywords: ['para qué necesitan mis datos', 'no quiero dar mi cédula', 'tantos datos'], answer: 'Tus datos (nombre, teléfono, cédula y dirección/agencia) son únicamente para emitir la guía de envío a tu nombre de forma segura.' },
  { category: 'objection', title: 'No tengo dinero ahora', keywords: ['no tengo plata', 'cuando me paguen', 'quincena'], answer: '¡No te preocupes! Si estás en Maracaibo o San Francisco puedes pedir cuando cobres y pagas al recibir.' },
  { category: 'objection', title: 'Lo voy a pensar', keywords: ['lo voy a pensar', 'déjame pensarlo', 'luego te aviso'], answer: '¡Perfecto! Tómate tu tiempo. Cualquier duda sobre tallas, colores o envíos, por aquí estoy para ayudarte.' },
  { category: 'objection', title: 'Tasa del día / BCV', keywords: ['tasa', 'bcv', 'bolívares', 'bs'], answer: 'Trabajamos con la tasa del día configurada en nuestro sistema. Si deseas pagar en Bs., te indico el monto exacto al momento.' },
];

router.post('/seed-faq-templates', async (req, res, next) => {
  try {
    const config = await BotConfig.getForUser(req.user.id);
    const existingTitles = new Set((config.faqRules || []).map((r) => r.title.toLowerCase()));
    const toAdd = STARTER_FAQ_TEMPLATES.filter((t) => !existingTitles.has(t.title.toLowerCase()));
    if (toAdd.length > 0) {
      config.faqRules.push(...toAdd);
      await config.save();
    }
    res.json({ success: true, added: toAdd.length, data: config.faqRules });
  } catch (error) {
    next(error);
  }
});

export default router;
