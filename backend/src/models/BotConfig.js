/**
 * src/models/BotConfig.js
 * Singleton configuration document for the bot.
 * Use BotConfig.getSingleton() to always get/create the one config.
 */

import mongoose from 'mongoose';
import { getTenantOwnerId } from '../utils/tenantContext.js';

const botConfigSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    // The base system prompt injected into every AI conversation
    systemPrompt: {
      type: String,
      default:
        'Eres un asistente de ventas amable y profesional. Responde de forma clara y concisa. Usa únicamente la información de este negocio y su catálogo. No inventes productos, precios, disponibilidad, políticas ni condiciones; si falta un dato, pregunta o indica que lo confirmarás.',
    },

    // Which AI provider to use
    aiModel: {
      type: String,
      enum: ['gemini', 'openai'],
      default: 'gemini',
    },

    // Specific model & per-user API keys
    geminiModel: {
      type: String,
      default: 'gemini-3.5-flash-lite',
    },
    openaiModel: {
      type: String,
      default: 'gpt-4o-mini',
    },
    geminiApiKey: {
      type: String,
      default: '',
    },
    openaiApiKey: {
      type: String,
      default: '',
    },

    // Auto-reply to Instagram/Facebook comments
    autoReplyComments: {
      type: Boolean,
      default: false,
    },

    // Auto-reply to Instagram/Facebook DMs
    autoReplyDMs: {
      type: Boolean,
      default: true,
    },

    // Configurable delay before sending DM replies
    replyDelayValue: {
      type: Number,
      default: 0,
      min: 0,
    },
    replyDelayUnit: {
      type: String,
      enum: ['seconds', 'minutes'],
      default: 'seconds',
    },

    // Response language hint for the AI
    language: {
      type: String,
      default: 'es',
    },

    // Quick AI Sales Agent personality controls
    aiAgentName: {
      type: String,
      default: '',
    },
    aiTone: {
      type: String,
      enum: ['cercano', 'profesional', 'alegre'],
      default: 'cercano',
    },
    aiTreatment: {
      type: String,
      enum: ['tu', 'usted'],
      default: 'tu',
    },
    aiResponseLength: {
      type: String,
      enum: ['muy_corto', 'corto', 'detallado'],
      default: 'corto',
    },
    aiUseEmojis: {
      type: String,
      enum: ['no', 'pocos', 'si'],
      default: 'pocos',
    },
    aiDataCollectionStyle: {
      type: String,
      enum: ['gradual', 'all_at_once'],
      default: 'gradual',
    },

    // Business display name (injected into system prompt)
    businessName: {
      type: String,
      default: '',
    },

    // Additional business context for the AI (hours, policies, etc.)
    businessInfo: {
      type: String,
      default: '',
    },

    // Daily exchange rate (Bs. per 1 USD) for Venezuela
    exchangeRateBs: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Remarketing within Meta's 24-hour messaging window
    remarketingEnabled: {
      type: Boolean,
      default: false,
    },
    remarketingDelayHours: {
      type: Number,
      default: 2,
      min: 0.5,
      max: 23,
    },
    remarketingMessage: {
      type: String,
      default:
        '¡Hola! 👋 ¿Pudiste ver nuestro catálogo? Si tienes alguna duda con tallas, precios o envíos, escríbenos por aquí y con gusto te ayudamos.',
    },

    // Quick replies ('/') with dynamic variables like {{nombre}}, {{pedido}}
    quickReplies: {
      type: [
        new mongoose.Schema(
          {
            title: { type: String, required: true, trim: true },
            text: { type: String, required: true, trim: true },
          },
          { _id: true }
        ),
      ],
      default: [],
    },

    // User-defined custom labels (no pre-created labels)
    customLabels: {
      type: [
        new mongoose.Schema(
          {
            name: { type: String, required: true, trim: true },
            color: { type: String, default: '#7c3aed' },
          },
          { _id: true }
        ),
      ],
      default: [],
    },

    // Meta Ads attribution: map Ad ID -> Product so WA/IG/FB agents know what the lead came for
    adMappings: {
      type: [
        new mongoose.Schema(
          {
            adId: { type: String, required: true, trim: true },
            adName: { type: String, default: '' },
            platform: { type: String, enum: ['all', 'whatsapp', 'instagram', 'facebook'], default: 'all' },
            productId: { type: String, default: '' },
            productName: { type: String, default: '' },
          },
          { _id: true }
        ),
      ],
      default: [],
    },

    // Structured FAQ & Objection rules (Global or per-product)
    faqRules: {
      type: [
        new mongoose.Schema(
          {
            category: { type: String, enum: ['business', 'objection'], default: 'business' },
            title: { type: String, required: true, trim: true },
            keywords: { type: [String], default: [] },
            answer: { type: String, required: true, trim: true },
            productId: { type: String, default: '' }, // empty = Global
          },
          { _id: true }
        ),
      ],
      default: [],
    },

    // AI API usage & quota/balance alert tracking
    aiUsage: {
      geminiInputTokens: { type: Number, default: 0 },
      geminiOutputTokens: { type: Number, default: 0 },
      geminiEstimatedCostUsd: { type: Number, default: 0 },
      openaiInputTokens: { type: Number, default: 0 },
      openaiOutputTokens: { type: Number, default: 0 },
      openaiEstimatedCostUsd: { type: Number, default: 0 },
      aiQuotaExhausted: { type: Boolean, default: false },
      aiLastErrorProvider: { type: String, default: '' },
      aiLastErrorMessage: { type: String, default: '' },
      aiLastErrorAt: { type: Date, default: null },
      aiQuotaExhaustedAt: { type: Date, default: null },
    },

    // Meta credentials stored in DB (page access token, etc.)
    metaUserAccessToken: { type: String, default: '' },
    metaPageAccessToken: { type: String, default: '' },
    // WhatsApp Business Cloud API credentials
    whatsappPhoneNumberId: { type: String, default: '' },
    whatsappBusinessAccountId: { type: String, default: '' },
    whatsappAccessToken: { type: String, default: '' },
    whatsappDisplayPhone: { type: String, default: '' },
    whatsappAutoReply: { type: Boolean, default: true },
    metaInstagramAccountId: { type: String, default: '' },
    metaInstagramUsername: { type: String, default: '' },
    metaPageId: { type: String, default: '' },
    metaPageName: { type: String, default: '' },
    // Secret token of the tenant's Drop Panas webhook URL
    // (/api/webhooks/dropanas/:token). Generated on first use; rotating it
    // invalidates the previous URL. Empty means "not generated yet".
    dropanasWebhookToken: { type: String, default: '', trim: true },
    // Per-webhook HMAC-SHA256 secret shown once by Drop Panas when creating the
    // webhook ("Webhook Secret"). Used to verify X-DroPanas-Signature. Never
    // returned by the API; empty means signatures are not enforced yet.
    dropanasWebhookSecret: { type: String, default: '', trim: true },
    // Account-wide fallback flow for comments on posts/ads that have no
    // post-specific Automation (for example dark ads or newly published posts).
    defaultInstagramAutomationId: { type: String, default: '' },
    defaultFacebookAutomationId: { type: String, default: '' },
    // True when Meta stopped granting access to the stored Page (for example
    // because it was unchecked during another account's OAuth dialog).
    metaPageNeedsReconnect: { type: Boolean, default: false },
    // Last webhook event received for this tenant (useful to diagnose silent
    // accounts whose Page/IG is no longer subscribed).
    metaLastWebhookAt: { type: Date, default: null },
    metaLastWebhookKind: { type: String, default: '' },
    // Outcome of the last comment processed (flow fixed reply, AI reply,
    // keyword mismatch, skipped...), shown in Settings diagnostics.
    metaLastCommentAt: { type: Date, default: null },
    metaLastCommentPlatform: { type: String, default: '' },
    metaLastCommentPostId: { type: String, default: '' },
    metaLastCommentRoute: { type: String, default: '' },
    metaLastCommentNote: { type: String, default: '' },
    metaLastCommentText: { type: String, default: '' },
    metaLastCommentReply: { type: String, default: '' },
    // Outcome of the last comment-flow button click (postback), to distinguish
    // a missing Meta webhook from a rejected follow-up message.
    metaLastButtonAt: { type: Date, default: null },
    metaLastButtonPlatform: { type: String, default: '' },
    metaLastButtonTitle: { type: String, default: '' },
    metaLastButtonOutcome: { type: String, default: '' },
    metaLastButtonNote: { type: String, default: '' },
    // Last inbound DM processing result, to distinguish a webhook delivery
    // issue from a conversation persistence or AI response failure.
    metaLastDmAt: { type: Date, default: null },
    metaLastDmPlatform: { type: String, default: '' },
    metaLastDmUser: { type: String, default: '' },
    metaLastDmOutcome: { type: String, default: '' },
    metaLastDmNote: { type: String, default: '' },
    // Raw messaging routing diagnostics (PII-safe: sender/payload are masked or truncated).
    metaLastMessagingAt: { type: Date, default: null },
    metaLastMessagingPlatform: { type: String, default: '' },
    metaLastMessagingKind: { type: String, default: '' },
    metaLastMessagingSender: { type: String, default: '' },
    metaLastMessagingPayload: { type: String, default: '' },
    metaLastMessagingNote: { type: String, default: '' },
    metaLastStandbyAt: { type: Date, default: null },
    metaLastStandbyPlatform: { type: String, default: '' },
    metaLastStandbyKind: { type: String, default: '' },
    metaLastStandbyEntry: { type: String, default: '' },
    metaLastStandbySender: { type: String, default: '' },
    metaAppId: { type: String, default: '' },
    metaAppSecret: { type: String, default: '' },
    metaVerifyToken: { type: String, default: '' },
    metaAvailablePages: {
      type: [
        new mongoose.Schema(
          {
            pageId: { type: String, required: true },
            pageName: { type: String, default: '' },
            pageAccessToken: { type: String, default: '' },
            instagramAccountId: { type: String, default: '' },
            instagramUsername: { type: String, default: '' },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

botConfigSchema.index(
  { dropanasWebhookToken: 1 },
  {
    unique: true,
    partialFilterExpression: { dropanasWebhookToken: { $gt: '' } },
    name: 'dropanas_webhook_token_unique',
  }
);

/**
 * Returns the BotConfig document for a specific user, creating it with defaults if missing.
 */
botConfigSchema.statics.getForUser = async function (ownerId) {
  if (!ownerId) {
    throw new Error('ownerId is required to load BotConfig');
  }
  return this.findOneAndUpdate(
    { ownerId },
    { $setOnInsert: { ownerId } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
};

/**
 * Context-aware helper: resolves the active tenant's BotConfig when inside a request/webhook.
 * Outside a tenant scope it only works in a legacy single-tenant setup; with multiple
 * accounts it throws instead of silently returning an arbitrary tenant's config.
 */
botConfigSchema.statics.getSingleton = async function () {
  const ownerId = getTenantOwnerId();
  if (ownerId) {
    return this.getForUser(ownerId);
  }

  const count = await this.countDocuments();
  if (count === 0) return new this({});
  if (count === 1) return this.findOne({});

  throw new Error(
    'BotConfig.getSingleton() fue llamado sin contexto de tenant y existen varias cuentas. Usa BotConfig.getForUser(ownerId).'
  );
};

const BotConfig = mongoose.model('BotConfig', botConfigSchema);
export default BotConfig;
